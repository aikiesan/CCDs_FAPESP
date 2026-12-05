"""Importa as tabelas do deep research (prompt 02) para o modelo de `data/tables/`.

As tabelas brutas ficam versionadas em `research/<lote>/` exatamente como foram entregues.
Este módulo as normaliza (identificadores, enumerações, fontes e níveis de evidência) e
faz *merge* por chave primária com as tabelas curadas, de modo que:

- reexecutar o importador produz o mesmo resultado (idempotente);
- registros curados que o deep research não cobre são preservados;
- em `centers`, um campo vazio no deep research não apaga um valor já curado;
- em `center_partners`, um papel já classificado (ex.: `demandante`) não é rebaixado
  para `a classificar` pelo deep research, que não distingue papéis.

Valores-sentinela do relatório ("não localizado", placeholders de CPA) viram campo vazio.
As decisões de mapeamento estão documentadas em `docs/decisions/0003-importacao-deep-research.md`.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd

from nexus.config import Paths

DEFAULT_BATCH = "2026-12-deep-research-inicial"
REPORT_SOURCE_ID = "src_deep_research_2026_12"

CONFIDENCE_MAP = {
    "confirmado": "confirmed",
    "provável": "probable",
    "provavel": "probable",
    "parcialmente confirmado": "probable",
    # Linhas de CPA vieram com status de vigência em vez de nível de evidência.
    "vigente; datas conforme ficha": "probable",
    "a verificar": "to_verify",
}

PROGRAM_MAP = {
    "CCD": "CCD",
    "CEPID/RIDC": "CEPID",
    "CEPID": "CEPID",
    # FAPESP passou a chamar os antigos CPE de Centros de Pesquisa Aplicada (CPA).
    "CPA/CPE": "CPA",
    "CPA": "CPA",
    "CPE": "CPE",
}

PLACEHOLDERS = {
    "",
    "não localizado",
    "nao localizado",
    "a verificar",
    "dados específicos a verificar",
    "vigência não localizada",
    "problema aplicado conforme missão publicada",
    "brasil ou são paulo",
    "2019-2026",
}

# Identificadores já usados nas sementes do NIPE ou siglas que não viram slug legível.
CENTER_ID_OVERRIDES = {
    "CePIL/CePISIP": "cepil",
    "BioForti na Saúde (BFS)": "bfs",
    "CCD-AD/SemeAr": "ccd_ad_semear",
}
ACRONYM_OVERRIDES = {"BioForti na Saúde (BFS)": "BFS"}

# Problemas declarados dos centros NIPE que já têm código no codebook semente.
PROBLEM_ID_OVERRIDES = {
    "cp2b": "prob_residuos_biogas",
    "cepil": "prob_iluminacao_publica",
    "cpplei": "prob_planejamento_energetico",
}

# Informações que o relatório traz em texto corrido, mas não nas tabelas.
CENTER_FIELD_OVERRIDES: dict[str, dict[str, Any]] = {
    "cpten": {"end_date": "2027-05-31", "end_year": 2027},
    "cpplei": {"status": "planned"},
    "cp2b": {
        "fapesp_process": "",
        "process_note": (
            "Processo 2024/01112-1 aparece em registros vinculados; "
            "auxílio principal não localizado."
        ),
    },
}

UNIVERSITIES = {"Unicamp", "USP", "Unesp", "UFSCar", "UFABC", "UNIFESP"}


@dataclass(frozen=True)
class PartnerSpec:
    partner_id: str
    name: str
    acronym: str
    type: str
    level: str
    current_name: str = ""
    former_names: str = ""
    note: str = ""


# Normalização curada dos 48 nomes de parceiros do deep research (o arquivo bruto tem
# duplicatas, grafias variantes e tipos incorretos, ex.: IPA como "empresa").
PARTNERS: dict[str, PartnerSpec] = {}


def _p(names: list[str], spec: PartnerSpec) -> None:
    for name in names:
        PARTNERS[name] = spec


_p(
    ["SEMIL"],
    PartnerSpec(
        "semil",
        "Secretaria de Meio Ambiente, Infraestrutura e Logística do Estado de São Paulo",
        "SEMIL",
        "secretaria",
        "estadual",
        "Secretaria de Meio Ambiente, Infraestrutura e Logística do Estado de São Paulo",
        "Secretaria de Infraestrutura e Meio Ambiente (SIMA)",
    ),
)
_p(
    ["SEMIL / Subsecretaria de Logística e Transporte"],
    PartnerSpec(
        "semil",
        "Secretaria de Meio Ambiente, Infraestrutura e Logística do Estado de São Paulo",
        "SEMIL",
        "secretaria",
        "estadual",
        "Secretaria de Meio Ambiente, Infraestrutura e Logística do Estado de São Paulo",
        "Secretaria de Infraestrutura e Meio Ambiente (SIMA)",
        note="Fonte cita a Subsecretaria de Logística e Transporte da SEMIL.",
    ),
)
_p(
    ["Secretaria de Agricultura e Abastecimento"],
    PartnerSpec(
        "saa",
        "Secretaria de Agricultura e Abastecimento do Estado de São Paulo",
        "SAA",
        "secretaria",
        "estadual",
        "Secretaria de Agricultura e Abastecimento do Estado de São Paulo",
    ),
)
_p(
    ["Secretaria da Saúde do Estado de São Paulo"],
    PartnerSpec(
        "ses", "Secretaria de Estado da Saúde de São Paulo", "SES", "secretaria", "estadual"
    ),
)
_p(
    ["Secretaria da Saúde"],
    PartnerSpec(
        "ses",
        "Secretaria de Estado da Saúde de São Paulo",
        "SES",
        "secretaria",
        "estadual",
        note="Fonte diz apenas 'Secretaria da Saúde'; esfera estadual presumida, a verificar.",
    ),
)
_p(
    ["Secretaria da Segurança Pública de São Paulo", "Secretaria da Segurança Pública"],
    PartnerSpec(
        "ssp",
        "Secretaria da Segurança Pública do Estado de São Paulo",
        "SSP",
        "secretaria",
        "estadual",
    ),
)
_p(
    ["Secretaria de Desenvolvimento Social"],
    PartnerSpec(
        "sds",
        "Secretaria de Desenvolvimento Social do Estado de São Paulo",
        "SDS",
        "secretaria",
        "estadual",
        note="Fonte não explicita a esfera; estadual presumida, a verificar.",
    ),
)
_p(
    ["Prefeitura de São Paulo"],
    PartnerSpec("pmsp", "Prefeitura do Município de São Paulo", "PMSP", "prefeitura", "municipal"),
)
_p(
    ["Instituto Butantan / Fundação Butantan"],
    PartnerSpec(
        "butantan",
        "Instituto Butantan",
        "Butantan",
        "instituto de pesquisa",
        "estadual",
        note="Fonte agrupa Instituto Butantan e Fundação Butantan.",
    ),
)
_p(
    ["Instituto de Pesquisas Ambientais"],
    PartnerSpec(
        "ipa", "Instituto de Pesquisas Ambientais", "IPA", "instituto de pesquisa", "estadual"
    ),
)
_p(
    ["Fundação Florestal"],
    PartnerSpec("ff", "Fundação Florestal do Estado de São Paulo", "FF", "fundação", "estadual"),
)
_p(
    ["CETESB"],
    PartnerSpec(
        "cetesb", "Companhia Ambiental do Estado de São Paulo", "CETESB", "agência", "estadual"
    ),
)
_p(
    ["IPT"],
    PartnerSpec(
        "ipt",
        "Instituto de Pesquisas Tecnológicas do Estado de São Paulo",
        "IPT",
        "instituto de pesquisa",
        "estadual",
    ),
)
_p(
    ["UNESP"],
    PartnerSpec("unesp", "Universidade Estadual Paulista", "Unesp", "universidade", "estadual"),
)
_p(
    ["SABESP"],
    PartnerSpec(
        "sabesp",
        "Companhia de Saneamento Básico do Estado de São Paulo",
        "SABESP",
        "empresa",
        "privado",
        note="Desestatizada em 2024; o deep research a classificou como órgão público.",
    ),
)
_p(
    ["EMBRAPA", "Embrapa"],
    PartnerSpec(
        "embrapa", "Empresa Brasileira de Pesquisa Agropecuária", "Embrapa", "empresa", "federal"
    ),
)
_p(
    ["MAPA"],
    PartnerSpec("mapa", "Ministério da Agricultura e Pecuária", "MAPA", "ministério", "federal"),
)
_p(["Ministério da Saúde"], PartnerSpec("ms", "Ministério da Saúde", "MS", "ministério", "federal"))
_p(
    ["ANVISA"],
    PartnerSpec(
        "anvisa", "Agência Nacional de Vigilância Sanitária", "ANVISA", "agência", "federal"
    ),
)
_p(
    ["Ministério das Cidades"],
    PartnerSpec("mcid", "Ministério das Cidades", "MCID", "ministério", "federal"),
)
_p(
    ["IBGE"],
    PartnerSpec(
        "ibge", "Instituto Brasileiro de Geografia e Estatística", "IBGE", "fundação", "federal"
    ),
)
_p(
    ["MCTI"],
    PartnerSpec(
        "mcti", "Ministério da Ciência, Tecnologia e Inovação", "MCTI", "ministério", "federal"
    ),
)
_p(
    ["MCTI / Rede Clima"],
    PartnerSpec(
        "mcti",
        "Ministério da Ciência, Tecnologia e Inovação",
        "MCTI",
        "ministério",
        "federal",
        note="Fonte cita a Rede Clima do MCTI.",
    ),
)
_p(
    ["CEMADEN"],
    PartnerSpec(
        "cemaden",
        "Centro Nacional de Monitoramento e Alertas de Desastres Naturais",
        "CEMADEN",
        "instituto de pesquisa",
        "federal",
    ),
)
_p(
    ["IPEN"],
    PartnerSpec(
        "ipen",
        "Instituto de Pesquisas Energéticas e Nucleares",
        "IPEN",
        "instituto de pesquisa",
        "federal",
    ),
)
_p(
    ["Unifal"],
    PartnerSpec("unifal", "Universidade Federal de Alfenas", "Unifal", "universidade", "federal"),
)
_p(
    ["Embrapii"],
    PartnerSpec(
        "embrapii",
        "Empresa Brasileira de Pesquisa e Inovação Industrial",
        "Embrapii",
        "outro",
        "federal",
    ),
)
_p(
    ["UNMP"],
    PartnerSpec(
        "unmp",
        "União Nacional por Moradia Popular",
        "UNMP",
        "organização da sociedade civil",
        "sociedade civil",
    ),
)
_p(
    ["SENAI-CIMATEC"],
    PartnerSpec("senai_cimatec", "SENAI CIMATEC", "SENAI CIMATEC", "outro", "privado"),
)
_p(
    ["SENAI"],
    PartnerSpec(
        "senai", "Serviço Nacional de Aprendizagem Industrial", "SENAI", "outro", "privado"
    ),
)
_p(
    ["ABCIP"],
    PartnerSpec(
        "abcip",
        "Associação Brasileira das Concessionárias de Iluminação Pública",
        "ABCIP",
        "outro",
        "privado",
    ),
)
_p(
    ["BG E&P Brasil / Shell"],
    PartnerSpec(
        "shell",
        "Shell",
        "Shell",
        "empresa",
        "privado",
        note="Fonte cita BG E&P Brasil, incorporada pela Shell.",
    ),
)
for _name, _pid in [
    ("IBM", "ibm"),
    ("GSK", "gsk"),
    ("Braskem", "braskem"),
    ("Shell", "shell"),
    ("Equinor", "equinor"),
    ("Embraer", "embraer"),
    ("Ericsson", "ericsson"),
    ("Koppert Biological Systems", "koppert"),
    ("Comgas", "comgas"),
    ("Copercana", "copercana"),
    ("CPFL", "cpfl"),
    ("Eletrobras", "eletrobras"),
]:
    _p([_name], PartnerSpec(_pid, _name, _name, "empresa", "privado"))


# Municípios identificáveis no texto de território (códigos conferidos na API de
# localidades do IBGE em 2026-12-03). Escopos estaduais/regionais ficam em
# centers.territorial_scope.
TERRITORY_RULES: dict[str, list[tuple[str, str, str]]] = {
    # center_id: [(ibge_code, activity_type, evidence)]
    "cenas_abertas": [("3550308", "campo", "Escopo declarado: Município de São Paulo")],
    "cistem": [("3506508", "piloto", "Escopo declarado: municípios paulistas; Birigui")],
    "bfs": [
        ("3540002", "campo", "Escopo declarado: São Paulo; Pompéia/Tupã"),
        ("3555000", "campo", "Escopo declarado: São Paulo; Pompéia/Tupã"),
    ],
    "ccd_shqv": [("3548906", "campo", "Escopo declarado: São Carlos")],
    "cehigera": [("3539301", "campo", "Escopo declarado: Pirassununga e região")],
    # CEPIDs: a cidade citada é a da sede, não território de atuação.
    "cbg": [("3509502", "sede", "Escopo publicado: Campinas; redes")],
    "cancerthera": [("3509502", "sede", "Escopo publicado: Campinas e SP")],
    "ccarbon": [("3538709", "sede", "Escopo publicado: Piracicaba; Brasil")],
    "crisquam": [("3509502", "sede", "Escopo publicado: Campinas; SP")],
    "cbioclima": [("3543907", "sede", "Escopo publicado: Rio Claro; Brasil")],
    "cemol": [("3509502", "sede", "Escopo publicado: Campinas; Brasil")],
}

MUNICIPALITY_NAMES = {
    "3550308": "São Paulo",
    "3506508": "Birigui",
    "3540002": "Pompéia",
    "3555000": "Tupã",
    "3548906": "São Carlos",
    "3539301": "Pirassununga",
    "3509502": "Campinas",
    "3538709": "Piracicaba",
    "3543907": "Rio Claro",
}

SOURCE_IDS = {
    "S01": "src_ccd_portal",
    "S02": "src_ccd_catalogo_2026",
    "S03": "src_ccd_resultado_2025",
    "S04": "src_cepid_portal",
    "S05": "src_cpa_portal",
    "S06": "src_bv_fapesp",
    "S07": "src_nipe_portal",
    "S08": "src_decreto_67435_2023",
    "S09": "src_ppa_2024_2027",
    "S10": "src_openalex_awards",
}

# URLs citadas linha a linha que não estão na lista S01–S10 do relatório.
EXTRA_SOURCES = [
    {
        "source_id": "src_nipe_cp2b",
        "url": "https://www.nipe.unicamp.br/cp2b/sobre/",
        "title": "CP2b: página institucional (Sobre)",
        "publisher": "NIPE/Unicamp",
    },
    {
        "source_id": "src_bv_cepisip",
        "url": "https://bv.fapesp.br/pt/auxilios/116238/centro-paulista-de-inovacao-em-servicos-de-iluminacao-publica-cepisip-eficiencia-da-gestao-e-desempe/",
        "title": "CePISIP: ficha do auxílio na Biblioteca Virtual FAPESP",
        "publisher": "FAPESP",
    },
    {
        "source_id": "src_unicamp_faepex_2026_09",
        "url": "https://prp.unicamp.br/en/arquivo/uploads/conselho-faepex-30-09-2026-informes/",
        "title": "Conselho FAEPEX: informes de 2026-09-30",
        "publisher": "Pró-Reitoria de Pesquisa/Unicamp",
    },
]


def slugify(value: str) -> str:
    """Gera identificador snake_case ASCII a partir de um texto."""
    value = value.replace("²", "2")
    norm = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", "_", norm.lower()).strip("_")


def clean(value: Any) -> str:
    """Remove espaços e transforma valores-sentinela do relatório em vazio."""
    text = "" if value is None or (isinstance(value, float) and pd.isna(value)) else str(value)
    text = text.strip()
    return "" if text.lower() in PLACEHOLDERS else text


def map_confidence(status: str) -> str:
    key = status.strip().lower()
    if key not in CONFIDENCE_MAP:
        raise ValueError(f"Status de verificação desconhecido no deep research: {status!r}")
    return CONFIDENCE_MAP[key]


def center_id_for(acronym: str) -> str:
    return CENTER_ID_OVERRIDES.get(acronym) or slugify(acronym)


def normalize_process(raw: str) -> str:
    """Normaliza números de processo FAPESP para AAAA/NNNNN-D; vazio se não reconhecido."""
    found = re.findall(r"\b(\d{2}|\d{4})/(\d{5})-(\d)\b", raw)
    out = []
    for year, num, dig in found:
        full_year = year if len(year) == 4 else f"20{year}"
        out.append(f"{full_year}/{num}-{dig}")
    return "; ".join(out)


def parse_period(raw: str) -> dict[str, Any]:
    """Extrai datas/anos de campos como '01/02/2025 a 31/01/2030', '2023-2028' ou 'até 2028'."""
    raw = raw.strip()
    dates = re.findall(r"(\d{2})/(\d{2})/(\d{4})", raw)
    if len(dates) == 2:
        (d1, m1, y1), (d2, m2, y2) = dates
        return {
            "start_date": f"{y1}-{m1}-{d1}",
            "end_date": f"{y2}-{m2}-{d2}",
            "start_year": int(y1),
            "end_year": int(y2),
        }
    span = re.fullmatch(r"(\d{4})\s*-\s*(\d{4})", raw)
    if span:
        return {"start_year": int(span.group(1)), "end_year": int(span.group(2))}
    until = re.fullmatch(r"até (\d{4})", raw)
    if until:
        return {"end_year": int(until.group(1))}
    return {}


def split_host(raw: str) -> tuple[str, str]:
    """Separa instituição e unidade (ex.: 'Unicamp / NIPE', 'IEA/USP')."""
    raw = clean(raw)
    if not raw or "/" not in raw:
        return raw, ""
    parts = [p.strip() for p in raw.split("/") if p.strip()]
    if all(p in UNIVERSITIES for p in parts):
        return "; ".join(parts), ""
    if parts[0] in UNIVERSITIES:
        return parts[0], " / ".join(parts[1:])
    if parts[-1] in UNIVERSITIES:
        return parts[-1], " / ".join(parts[:-1])
    return raw, ""


def derive_status(program: str, start_year: int | None, end_year: int | None) -> str:
    today_year = 2026
    if end_year is not None:
        return "active" if end_year >= today_year else "ended"
    if program == "CEPID":
        return "active"  # listados na página de centros ativos
    if start_year is not None and start_year >= 2024:
        return "active"
    return "unknown"


class SourceResolver:
    """Converte URLs citadas nas linhas em `source_id` da tabela `sources`."""

    def __init__(self, raw_sources: pd.DataFrame) -> None:
        self.by_url: dict[str, str] = {}
        for _, row in raw_sources.iterrows():
            self.by_url[row["url"].rstrip("/")] = SOURCE_IDS[row["source_id"]]
        for extra in EXTRA_SOURCES:
            self.by_url[extra["url"].rstrip("/")] = extra["source_id"]

    def resolve(self, urls: str, program: str = "") -> str:
        first = urls.split(";")[0].strip().rstrip("/")
        if program == "CEPID" and first == "https://ccd.fapesp.br":
            return "src_cepid_portal"
        if first not in self.by_url:
            raise KeyError(f"URL de fonte sem source_id mapeado: {first}")
        return self.by_url[first]


def _schema_fields(paths: Paths, resource: str) -> list[str]:
    pkg = json.loads(paths.datapackage_path.read_text(encoding="utf-8"))
    for res in pkg["resources"]:
        if res["name"] == resource:
            return [f["name"] for f in res["schema"]["fields"]]
    raise KeyError(resource)


def _primary_key(paths: Paths, resource: str) -> list[str]:
    pkg = json.loads(paths.datapackage_path.read_text(encoding="utf-8"))
    for res in pkg["resources"]:
        if res["name"] == resource:
            pk = res["schema"]["primaryKey"]
            return pk if isinstance(pk, list) else [pk]
    raise KeyError(resource)


def _read(path: Path) -> pd.DataFrame:
    return pd.read_csv(path, dtype=str, keep_default_na=False) if path.exists() else pd.DataFrame()


def _merge(
    paths: Paths,
    resource: str,
    new_rows: list[dict[str, Any]],
    mode: str = "replace",
) -> pd.DataFrame:
    """Faz upsert por chave primária e grava a tabela na ordem de campos do schema.

    `mode`: `replace` (linha nova substitui), `fill` (campos não vazios da linha nova
    substituem; vazios preservam o curado) ou `keep` (linha existente é preservada).
    """
    fields = _schema_fields(paths, resource)
    pk = _primary_key(paths, resource)
    path = paths.tables_dir / f"{resource}.csv"
    existing = _read(path)
    records: dict[tuple[str, ...], dict[str, str]] = {}
    order: list[tuple[str, ...]] = []
    for _, row in existing.iterrows():
        rec = {f: str(row.get(f, "")) for f in fields}
        key = tuple(rec[k] for k in pk)
        records[key] = rec
        order.append(key)
    for row in new_rows:
        rec = {f: "" if row.get(f) is None else str(row.get(f, "")) for f in fields}
        key = tuple(rec[k] for k in pk)
        if key in records:
            if mode == "keep":
                continue
            if mode == "fill":
                merged = dict(records[key])
                merged.update({k: v for k, v in rec.items() if v != ""})
                records[key] = merged
            else:
                records[key] = rec
        else:
            records[key] = rec
            order.append(key)
    df = pd.DataFrame([records[k] for k in order], columns=fields)
    df.to_csv(path, index=False, lineterminator="\n")
    return df


def build_rows(batch_dir: Path, existing_partners: pd.DataFrame | None = None) -> dict[str, list]:
    """Transforma as tabelas brutas do lote em linhas no formato de `data/tables/`."""

    def read(name: str) -> pd.DataFrame:
        return pd.read_csv(batch_dir / f"{name}.csv", dtype=str, keep_default_na=False)

    raw_centers = read("centers")
    raw_sources = read("sources")
    raw_cp = read("center_partners")
    raw_prob = read("center_problems")
    raw_refs = read("references")
    resolver = SourceResolver(raw_sources)

    out: dict[str, list] = {
        k: []
        for k in [
            "sources",
            "centers",
            "public_partners",
            "center_partners",
            "public_problems",
            "center_problems",
            "municipalities",
            "center_territories",
            "references",
        ]
    }

    # sources
    for _, s in raw_sources.iterrows():
        out["sources"].append(
            {
                "source_id": SOURCE_IDS[s["source_id"]],
                "url": s["url"],
                "title": s["source_name"],
                "publisher": "",
                "retrieved_at": "",
                "raw_path": f"research/{batch_dir.name}/sources.csv",
                "notes": f"{s['source_type']}; sustenta: {s['supports']}. Citada no deep research "
                "de 2026-12; data de acesso não registrada pelo relatório.",
            }
        )
    for extra in EXTRA_SOURCES:
        out["sources"].append(
            {
                **extra,
                "retrieved_at": "",
                "raw_path": f"research/{batch_dir.name}/",
                "notes": "URL citada linha a linha no deep research de 2026-12.",
            }
        )
    out["sources"].append(
        {
            "source_id": REPORT_SOURCE_ID,
            "url": f"https://github.com/aikiesan/CCDs_FAPESP/blob/main/research/{batch_dir.name}.md",
            "title": "Deep research inicial: centros FAPESP e coordenação de políticas (2019–2026)",
            "publisher": "CCDs_FAPESP",
            "retrieved_at": "2026-12-03",
            "raw_path": f"research/{batch_dir.name}/",
            "notes": "Relatório gerado pelo prompt 02; base das tabelas importadas por "
            "`nexus import deep-research`.",
        }
    )

    # centers
    # `official_url` às vezes é página de listagem (portal CPA, resultado de chamada) ou o
    # próprio documento-fonte; só fica como URL do centro se for exclusiva e não for fonte.
    url_counts = raw_centers["official_url"].str.strip().value_counts()
    program_by_acr: dict[str, str] = {}
    for _, c in raw_centers.iterrows():
        acr = c["acronym"].strip()
        cid = center_id_for(acr)
        program = PROGRAM_MAP[c["modality"].strip()]
        program_by_acr[acr] = program
        period = parse_period(c["planned_duration"])
        if "start_year" not in period:
            year = re.fullmatch(r"\d{4}", c["start_year_or_date"].strip())
            if year:
                period["start_year"] = int(year.group(0))
        override = dict(CENTER_FIELD_OVERRIDES.get(cid, {}))
        process_note = override.pop("process_note", "")
        period.update({k: v for k, v in override.items() if k in {"end_date", "end_year"}})
        institution, unit = split_host(c["host_institution"])
        topics = clean(c["main_topics"])
        problem = clean(c["public_problem"])
        duration = clean(c["planned_duration"])
        summary_parts = []
        if topics:
            summary_parts.append(f"Temas: {topics}.")
        if problem and problem != topics:
            summary_parts.append(f"Problema público declarado: {problem}.")
        if duration and not period.get("start_date"):
            summary_parts.append(f"Duração prevista: {duration}.")
        if process_note:
            summary_parts.append(process_note)
        url = c["official_url"].strip()
        if not url.startswith("http") or url_counts[url] > 1 or url.rstrip("/") in resolver.by_url:
            url = ""
        out["centers"].append(
            {
                "center_id": cid,
                "acronym": ACRONYM_OVERRIDES.get(acr, acr),
                "name": c["full_name"].strip(),
                "program": program,
                "host_institution": institution,
                "host_unit": unit,
                "city": "",
                "start_date": period.get("start_date", ""),
                "end_date": period.get("end_date", ""),
                "start_year": period.get("start_year", ""),
                "end_year": period.get("end_year", ""),
                "status": override.get("status")
                or derive_status(program, period.get("start_year"), period.get("end_year")),
                "fapesp_process": override.get(
                    "fapesp_process", normalize_process(c["fapesp_process"])
                ),
                "url": url,
                "coordinator": clean(c["coordinator"]),
                "summary": " ".join(summary_parts),
                "territorial_scope": clean(c["territories"]),
                "source_id": resolver.resolve(c["source_urls"], program),
                "confidence": map_confidence(c["status"]),
            }
        )

    # public_partners + center_partners
    curated_pairs: set[tuple[str, str]] = set()
    if existing_partners is not None and not existing_partners.empty:
        for _, r in existing_partners.iterrows():
            if r["role"] != "a classificar":
                curated_pairs.add((r["center_id"], r["partner_id"]))
    seen_partners: dict[str, PartnerSpec] = {}
    seen_pairs: set[tuple[str, str]] = set()
    for _, cp in raw_cp.iterrows():
        name = cp["partner_name"].strip()
        if name not in PARTNERS:
            raise KeyError(f"Parceiro sem normalização curada: {name!r}")
        spec = PARTNERS[name]
        seen_partners.setdefault(spec.partner_id, spec)
        acr = cp["center_acronym"].strip()
        cid = center_id_for(acr)
        pair = (cid, spec.partner_id)
        if pair in curated_pairs or pair in seen_pairs:
            continue
        seen_pairs.add(pair)
        evidence = (
            f"Listado como '{name}' no deep research 2026-12; papel (demandante, "
            "co-financiador ou parceiro) não diferenciado na fonte."
        )
        if spec.note:
            evidence += f" {spec.note}"
        out["center_partners"].append(
            {
                "center_id": cid,
                "partner_id": spec.partner_id,
                "role": "a classificar",
                "evidence": evidence,
                "source_id": resolver.resolve(cp["source_url"], program_by_acr.get(acr, "")),
                "confidence": map_confidence(cp["status"]),
            }
        )
    for spec in seen_partners.values():
        out["public_partners"].append(
            {
                "partner_id": spec.partner_id,
                "name": spec.name,
                "acronym": spec.acronym,
                "type": spec.type,
                "level": spec.level,
                "current_name": spec.current_name,
                "former_names": spec.former_names,
                "source_id": REPORT_SOURCE_ID,
                "confidence": "probable",
            }
        )

    # public_problems + center_problems (CEPID: o campo repete temas, não um problema)
    for _, pr in raw_prob.iterrows():
        acr = pr["center_acronym"].strip()
        program = program_by_acr.get(acr, "")
        label = clean(pr["public_problem"])
        if not label or program == "CEPID":
            continue
        cid = center_id_for(acr)
        problem_id = PROBLEM_ID_OVERRIDES.get(cid) or f"prob_{slugify(label)[:48].rstrip('_')}"
        conf = map_confidence(pr["status"])
        src = resolver.resolve(pr["source_url"], program)
        if cid not in PROBLEM_ID_OVERRIDES:
            out["public_problems"].append(
                {
                    "problem_id": problem_id,
                    "label": label,
                    "domain": "",
                    "sdg": "",
                    "sp_ppa_program": "",
                    "source_id": src,
                    "confidence": conf,
                }
            )
        out["center_problems"].append(
            {
                "center_id": cid,
                "problem_id": problem_id,
                "evidence": f"Problema declarado no deep research 2026-12: {label}",
                "source_id": src,
                "confidence": conf,
            }
        )

    # municipalities + center_territories
    center_conf = {r["center_id"]: (r["source_id"], r["confidence"]) for r in out["centers"]}
    used_codes: set[str] = set()
    for cid, rules in TERRITORY_RULES.items():
        if cid not in center_conf:
            raise KeyError(f"Regra territorial para centro inexistente: {cid}")
        src, conf = center_conf[cid]
        for code, activity, evidence in rules:
            used_codes.add(code)
            out["center_territories"].append(
                {
                    "center_id": cid,
                    "ibge_code": code,
                    "activity_type": activity,
                    "evidence": evidence,
                    "source_id": src,
                    "confidence": conf,
                }
            )
    for code in sorted(used_codes):
        out["municipalities"].append(
            {
                "ibge_code": code,
                "name": MUNICIPALITY_NAMES[code],
                "source_id": "src_ibge_codigos",
                "confidence": "confirmed",
            }
        )

    # references
    for _, ref in raw_refs.iterrows():
        doi_match = re.search(r"10\.\d{4,9}/[^\s,;]+?(?=\.?(?:\s|$))", ref["citation_abnt"])
        doi = doi_match.group(0) if doi_match else ""
        if not doi and "doi.org/" in ref["url"]:
            doi = ref["url"].split("doi.org/", 1)[1]
        out["references"].append(
            {
                "ref_id": slugify(ref["author_year"]),
                "author_year": ref["author_year"],
                "citation_abnt": ref["citation_abnt"],
                "doi": doi,
                "url": ref["url"],
                "theme": ref["theme"],
                "source_id": REPORT_SOURCE_ID,
                "confidence": map_confidence(ref["status"]),
            }
        )
    return out


# Campos em que o portal oficial (ccd.fapesp.br) ou a BV FAPESP prevalecem sobre o
# deep research. Com `mode="fill"`, valor vazio preserva o que já está na tabela.
PORTAL_OFFICIAL_FIELDS = (
    "name",
    "fapesp_process",
    "coordinator",
    "url",
    "source_id",
    "confidence",
    "start_date",
    "end_date",
    "start_year",
    "end_year",
    "status",
    "city",
    "host_institution",
    "host_unit",
    "summary",
)


def _protect_portal_fields(rows: list[dict[str, Any]], existing: pd.DataFrame) -> None:
    if existing.empty:
        return
    official_mask = (existing["source_id"] == "src_ccd_portal") | (
        existing["source_id"].str.startswith("src_bv_fapesp_")
    )
    official_by_id = existing.loc[official_mask].set_index("center_id").to_dict("index")
    for row in rows:
        cur = official_by_id.get(row["center_id"])
        if not cur:
            continue
        for field in PORTAL_OFFICIAL_FIELDS:
            if str(cur.get(field, "")).strip():
                row[field] = ""


PROTECTED_SOURCES = {
    "src_ccd_portal",
    "src_ccd_editais_roles",
    "src_ccd_territorios_extra",
    "src_ccd_territorios_lote2",
    "src_ccd_enrichment_49",
    "src_ccd_policy_outputs",
    "src_ccd_problemas_lote3",
    "src_ccd_territorios_lote3",
    "src_ccd_urls_verificadas",
}


def _drop_portal_rows(
    rows: list[dict[str, Any]], existing: pd.DataFrame, key: list[str]
) -> list[dict[str, Any]]:
    """Descarta linhas cuja chave já foi registrada por fontes oficiais ou de enriquecimento."""
    if existing.empty:
        return rows
    portal = existing[existing["source_id"].isin(PROTECTED_SOURCES)]
    taken = {tuple(r[k] for k in key) for _, r in portal.iterrows()}
    return [r for r in rows if tuple(str(r[k]) for k in key) not in taken]


def import_deep_research(paths: Paths | None = None, batch: str = DEFAULT_BATCH) -> dict[str, int]:
    """Importa um lote de `research/<batch>/` para `data/tables/` (upsert idempotente)."""
    cfg = paths or Paths.from_root()
    batch_dir = cfg.root / "research" / batch
    if not batch_dir.is_dir():
        raise FileNotFoundError(f"Lote de deep research não encontrado: {batch_dir}")
    existing_partners = _read(cfg.tables_dir / "center_partners.csv")
    rows = build_rows(batch_dir, existing_partners)
    _protect_portal_fields(rows["centers"], _read(cfg.tables_dir / "centers.csv"))
    rows["public_partners"] = _drop_portal_rows(
        rows["public_partners"], _read(cfg.tables_dir / "public_partners.csv"), ["partner_id"]
    )
    rows["center_partners"] = _drop_portal_rows(
        rows["center_partners"], existing_partners, ["center_id", "partner_id"]
    )
    rows["center_territories"] = _drop_portal_rows(
        rows["center_territories"],
        _read(cfg.tables_dir / "center_territories.csv"),
        ["center_id", "ibge_code", "activity_type"],
    )
    rows["public_problems"] = _drop_portal_rows(
        rows["public_problems"],
        _read(cfg.tables_dir / "public_problems.csv"),
        ["problem_id"],
    )
    rows["center_problems"] = _drop_portal_rows(
        rows["center_problems"],
        _read(cfg.tables_dir / "center_problems.csv"),
        ["center_id", "problem_id"],
    )
    modes = {
        "centers": "fill",
        "sources": "keep",
        "municipalities": "keep",
        "public_problems": "fill",
    }
    counts: dict[str, int] = {}
    for resource in [
        "sources",
        "public_partners",
        "public_problems",
        "municipalities",
        "centers",
        "center_partners",
        "center_problems",
        "center_territories",
        "references",
    ]:
        df = _merge(cfg, resource, rows[resource], mode=modes.get(resource, "replace"))
        counts[resource] = int(len(df))
    return counts
