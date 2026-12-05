"""Importadores idempotentes de papéis institucionais e territórios municipais dos CCDs."""

from __future__ import annotations

import csv
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

from nexus.config import SP_MUNICIPALITY_NAMES, Paths

DEFAULT_ROLES_CSV = (
    Path("research") / "2026-12-ccd-editais-demandantes" / "center_partners_roles.csv"
)
DEFAULT_TERRITORIES_CSV = (
    Path("research") / "2026-12-ccd-territorios" / "center_territories_extra.csv"
)
DEFAULT_TERRITORIES_LOTE2_CSV = (
    Path("research") / "2026-12-ccd-territorios-lote2" / "center_territories_lote2.csv"
)
DEFAULT_ENRICHMENT_CSV = (
    Path("research") / "2026-12-ccd-demandantes-lote2" / "center_enrichment_49.csv"
)

DEFAULT_PROBLEMS_LOTE3_CSV = (
    Path("research") / "2026-12-ccd-problemas-territorios-lote3" / "center_problems_lote3.csv"
)
DEFAULT_TERRITORIES_LOTE3_CSV = (
    Path("research")
    / "2026-12-ccd-problemas-territorios-lote3"
    / "center_territories_lote3.csv"
)
DEFAULT_OUTPUTS_CSV = (
    Path("research") / "2026-12-ccd-colaboracoes-entregas" / "center_policy_outputs.csv"
)
DEFAULT_OUTPUTS_REPORT = Path("research") / "2026-12-ccd-colaboracoes-entregas.md"
DEFAULT_URLS_CSV = (
    Path("research") / "2026-12-ccd-urls-verificadas" / "center_urls_verified.csv"
)

ROLE_SOURCE_ID = "src_ccd_editais_roles"
OUTPUTS_SOURCE_ID = "src_ccd_policy_outputs"
TERRITORY_SOURCE_ID = "src_ccd_territorios_extra"
TERRITORY_LOTE2_SOURCE_ID = "src_ccd_territorios_lote2"
ENRICHMENT_SOURCE_ID = "src_ccd_enrichment_49"
PROBLEMS_LOTE3_SOURCE_ID = "src_ccd_problemas_lote3"
URLS_SOURCE_ID = "src_ccd_urls_verificadas"
TERRITORY_LOTE3_SOURCE_ID = "src_ccd_territorios_lote3"

# Metadados de cada lote de enriquecimento (problemas públicos, ODS, URLs e papéis).
_ENRICHMENT_BATCHES: dict[str, dict[str, str]] = {
    ENRICHMENT_SOURCE_ID: {
        "label": "lote 2",
        "title": "Enriquecimento temático, ODS, URLs e aprofundamento de demandantes (49 CCDs)",
        "publisher": "Pesquisa documental oficial (portal CCD / BV FAPESP / Agência FAPESP)",
        "raw_path": "research/2026-12-ccd-demandantes-lote2/center_enrichment_49.csv",
        "notes": (
            "Consolidação de problemas públicos, códigos ODS, URLs oficiais e papéis "
            "governamentais confirmados sob salvaguarda ADR 0004."
        ),
    },
    PROBLEMS_LOTE3_SOURCE_ID: {
        "label": "lote 3",
        "title": "Problemas públicos e ODS dos 46 CCDs ainda sem problema codificado (lote 3)",
        "publisher": "Portal oficial ccd.fapesp.br (descrições e títulos, snapshot 2026-12-03)",
        "raw_path": (
            "research/2026-12-ccd-problemas-territorios-lote3/center_problems_lote3.csv"
        ),
        "notes": (
            "25 problemas resumidos das descrições oficiais (confirmed) e 21 a partir apenas "
            "do título oficial da 5ª chamada, ainda sem descrição publicada (to_verify). "
            "ODS atribuídos por curadoria."
        ),
    },
}

_BOILERPLATE_ENRICHMENT_EVIDENCES = {
    "processo e descricao localizados no portal oficial ccd.",
}

_NON_PUBLIC_PARTNER_TYPES = {
    "universidade",
    "empresa",
    "organização da sociedade civil",
}

_NON_PUBLIC_PARTNER_LEVELS = {
    "privado",
    "sociedade civil",
}

_ROLE_RANK = {
    "a classificar": 0,
    "parceiro": 1,
    "co-financiador": 2,
    "demandante": 3,
}

_CONF_RANK = {
    "to_verify": 1,
    "probable": 2,
    "confirmed": 3,
}

_TERRITORY_CONF_MAP = {
    "alta": "confirmed",
    "media": "probable",
    "média": "probable",
    "baixa": "to_verify",
    "confirmed": "confirmed",
    "probable": "probable",
    "to_verify": "to_verify",
}

_VALID_ACTIVITIES = {"campo", "piloto", "parceria", "dados", "sede"}

# Centros fora do catálogo oficial de 115 CCDs (ou linhas agregadas de edital).
_SKIP_CENTERS = {
    "ccd-2025-org",
    "ivis",
    "ninda",
}

# Mapeamento explícito de siglas/rótulos de pesquisa para center_id canônico.
# Aplicado antes da busca por processo para corrigir inconsistências do CSV de origem
# (ex.: CCD-IAMAI grafado com processo do CEIPE no lote documental).
_CENTER_OVERRIDES = {
    "ccd-iamai": "ccd_iamai",
    "nutec": "nutera",
    "psma": "ccd_radioligantes_psma",
    "centro-imunobiologicos": "cerdi",
    "pescado": "pescado_para_saude",
    "pescado para saude": "pescado_para_saude",
    "citros-cafe-cana": "crop",
    "biota-sintese": "biota_sintese",
    "conhecimento-ao-vivo": "ccd_conhecimento_ao_vivo",
    "cshac": "ccd_seguranca_hidrica_e_alimentar",
    "ccd-xeno": "ccd_xenotransplante",
    "cts-cevap": "ccd_biofarmacos",
    "cct": "cdt",
    "inlab.inova": "inovahc",
    "inovahc/inlab.inova": "inovahc",
    "ccd-piscicultura": "ccd_sanidade_na_piscicultura",
    "ccd piscicultura": "ccd_sanidade_na_piscicultura",
    "ccd-circula": "ccd_circula",
    "ccd-sanidade-animal": "ccd_sanidade_animal",
    "fgv-cidades": "fgv_cidades",
    "pite-saude": "pites",
    "pites": "pites",
    "cepisip": "cepil",
    "ccd-his-sp": "ccd_his_sp",
    "ccd-carbono-neutro": "ccd_carbono_neutro",
    "cid-sp": "cid_sp_emergencias",
    "ccd-educacao-basica": "ccd_educacao_basica",
    "acomodacao-sustentavel": "ccd_crescimento_urbano",
    "ccd crescimento urbano": "ccd_crescimento_urbano",
    "crescimento urbano": "ccd_crescimento_urbano",
    "gda-zika": "gda_zika",
    "ceipe": "ccd_politicas_educacionais",
    "observatorio-regional-saude": "ccd_cuidados_paliativos",
    "ccd-hidrovias-urbanas": "ccd_hidrovias_urbanas",
    "ccd-biodiv-agricola": "ccd_biodiversidade_agricola",
    "ccd-cenas-abertas": "cenas_abertas",
    "ccd-sistemas-hidroviarios": "hidrosis",
    "bioforti": "bfs",
    "ccd-beccs": "ccd_captura_de_co2",
    "ccd beccs": "ccd_captura_de_co2",
    "ccd-cidades-inundacoes": "ccd_cidades_resilientes",
    "ccd-saude-mental-musica": "ccd_saude_mental_musica",
    "ccd-reciclagem-pavimentos": "ccd_infraestrutura_rodoviaria",
    "ccd-resiliencia-agricola": "ccd_resiliencia_agricola",
    "mam (ipt)": "mam",
    "pbis (ital)": "pbis",
    "cacau-360": "cacau_360",
    "aro-hcfmusp": "aro_hcfmusp",
    "cia-gp": "cia_gp",
    "ccd-iaedu": "ccd_iaedu",
    "cp2b": "cp2b",
    "cpten": "cpten",
    "cistem": "cistem",
    "saneaclima": "saneaclima",
    "cirue": "cirue",
}

# Tokens ignorados conforme ADR 0004 (fomento, empresas privadas, universidades ou genéricos).
_SKIP_PARTNERS = {
    "",
    "fapesp",
    "siemens",
    "iee-usp",
    "pit",
    "municipios",
}

_PARTNER_ALIASES = {
    "sssp": "ses",
    "ssp-sp": "ssp",
    "saasp": "saa",
    "saa-sp": "saa",
    "sima": "semil",
    "sdpd": "sedpcd",
    "seds": "sds",
    "secult": "sceic",
    "gov-sp-vg": "vice_gov_sp",
    "gab-vg": "vice_gov_sp",
    "casa-militar": "casa_militar_sp",
    "defesa-civil": "casa_militar_sp",
    "casa-civil": "casa_civil_sp",
    "sefaz-sp": "sefaz_sp",
    "sp-parcerias": "sp_parcerias",
    "pmsjc": "pm_sao_jose_dos_campos",
    "campinas": "pm_campinas",
    "smvma-campinas": "pm_campinas",
    "sme-campinas": "pm_campinas",
    "sme-rio claro": "pm_rio_claro",
    "conchal": "pm_conchal",
    "em-sorocaba": "agem_sorocaba",
    "em-campinas": "agemcamp",
    "fundacao butantan": "butantan",
    "der": "der_sp",
    "pge": "pge_sp",
    "cge": "cge_sp",
}


def _norm(text: str) -> str:
    """Remove acentos, reduz para minúsculas e colapsa espaços."""
    cleaned = unicodedata.normalize("NFKD", text or "")
    cleaned = "".join(ch for ch in cleaned if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", cleaned.strip().lower())


def _norm_municipality(text: str) -> str:
    """Normaliza nome de município tratando hífens como espaços (ex.: Mogi-Guaçu -> mogi guacu)."""
    return re.sub(r"[-\s]+", " ", _norm(text)).strip()


def _schema_fields(paths: Paths, resource_name: str) -> list[str]:
    """Lê a lista exata de colunas definida em `data/datapackage.json`."""
    pkg = json.loads(paths.datapackage_path.read_text(encoding="utf-8"))
    for res in pkg["resources"]:
        if res["name"] == resource_name:
            return [field["name"] for field in res["schema"]["fields"]]
    raise KeyError(f"Recurso não encontrado no datapackage.json: {resource_name}")


def _read_csv(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def _write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        writer = csv.DictWriter(
            handle, fieldnames=fieldnames, extrasaction="ignore", lineterminator="\n"
        )
        writer.writeheader()
        for row in rows:
            writer.writerow({col: row.get(col, "") for col in fieldnames})


def _ensure_source(
    sources: list[dict[str, str]],
    source_id: str,
    title: str,
    publisher: str,
    raw_path: str,
    notes: str,
) -> None:
    """Registra ou atualiza metadados da fonte em `sources.csv`."""
    entry = {
        "source_id": source_id,
        "url": "",
        "title": title,
        "publisher": publisher,
        "retrieved_at": "2026-12-04",
        "raw_path": raw_path,
        "notes": notes,
    }
    for existing in sources:
        if existing.get("source_id") == source_id:
            existing.update(entry)
            return
    sources.append(entry)


def _normalize_process(raw_process: str) -> str:
    """Normaliza processos `YY/NNNNN-D` ou anotados para `YYYY/NNNNN-D`."""
    match = re.search(r"\b(\d{2}|\d{4})/(\d{5}-\d)\b", raw_process or "")
    if not match:
        return (raw_process or "").strip()
    year, suffix = match.groups()
    if len(year) == 2:
        year = f"20{year}"
    return f"{year}/{suffix}"


def _build_center_index(
    centers: list[dict[str, str]],
) -> tuple[dict[str, str], dict[str, str], set[str]]:
    by_proc: dict[str, str] = {}
    by_acro: dict[str, str] = {}
    ids: set[str] = set()
    for row in centers:
        cid = row["center_id"].strip()
        ids.add(cid)
        proc = _normalize_process(row.get("fapesp_process", ""))
        if proc:
            by_proc[proc] = cid
        acro = _norm(row.get("acronym", ""))
        if acro:
            by_acro[acro] = cid
    return by_proc, by_acro, ids


def _resolve_center_id(
    acronym: str,
    fapesp_process: str,
    by_proc: dict[str, str],
    by_acro: dict[str, str],
    valid_ids: set[str],
) -> str | None:
    acro_key = _norm(acronym)
    if acro_key in _SKIP_CENTERS:
        return None
    override = _CENTER_OVERRIDES.get(acro_key)
    if override:
        return override if override in valid_ids else None
    proc = _normalize_process(fapesp_process)
    if proc and proc in by_proc:
        return by_proc[proc]
    if acro_key in by_acro:
        return by_acro[acro_key]
    slug = re.sub(r"[^a-z0-9]+", "_", acro_key).strip("_")
    if slug in valid_ids:
        return slug
    return None


def _ensure_sde_partner(partners: list[dict[str, str]]) -> None:
    """Garante `sde` como parceiro distinto de `scti` (Decreto 69.333/2025)."""
    if any(row.get("partner_id") == "sde" for row in partners):
        return
    partners.append(
        {
            "partner_id": "sde",
            "name": "Secretaria de Desenvolvimento Econômico do Estado de São Paulo",
            "acronym": "SDE",
            "type": "secretaria estadual",
            "level": "estadual",
            "parent_id": "",
            "current_name": "Secretaria de Desenvolvimento Econômico do Estado de São Paulo",
            "former_names": "",
            "source_id": ROLE_SOURCE_ID,
            "confidence": "confirmed",
        }
    )


def _resolve_partner_ids(
    raw_token: str,
    by_acro: dict[str, str],
    valid_ids: set[str],
) -> list[str]:
    resolved: list[str] = []
    for part in (raw_token or "").split(";"):
        token_key = _norm(part)
        if token_key in _SKIP_PARTNERS:
            continue
        pid = _PARTNER_ALIASES.get(token_key)
        if not pid:
            pid = by_acro.get(token_key)
        if not pid and token_key in valid_ids:
            pid = token_key
        if not pid:
            raise ValueError(f"Parceiro público sem mapeamento para partner_id: {part!r}")
        if pid not in resolved:
            resolved.append(pid)
    return resolved


def _max_confidence(left: str, right: str) -> str:
    return left if _CONF_RANK.get(left, 0) >= _CONF_RANK.get(right, 0) else right


def _build_role_evidence(row: dict[str, str]) -> str:
    line = (row.get("call_challenge_line") or "").strip()
    evidence = (row.get("evidence") or "").strip()
    if line and line not in evidence:
        return f"{line} — {evidence}" if evidence else line
    return evidence


def import_ccd_roles(paths: Paths, csv_path: Path | None = None) -> dict[str, int]:
    """Importa papéis documentais de `center_partners_roles.csv` para `center_partners.csv`."""
    src_csv = csv_path or (paths.root / DEFAULT_ROLES_CSV)
    input_rows = _read_csv(src_csv)
    if not input_rows:
        raise FileNotFoundError(f"CSV de papéis não encontrado ou vazio: {src_csv}")

    sources = _read_csv(paths.tables_dir / "sources.csv")
    centers = _read_csv(paths.tables_dir / "centers.csv")
    partners = _read_csv(paths.tables_dir / "public_partners.csv")
    center_partners = _read_csv(paths.tables_dir / "center_partners.csv")

    _ensure_source(
        sources,
        ROLE_SOURCE_ID,
        title="Editais e demandantes dos CCDs FAPESP (2019–2026)",
        publisher="Pesquisa documental oficial (FAPESP / Imprensa Oficial SP)",
        raw_path="research/2026-12-ccd-editais-demandantes/center_partners_roles.csv",
        notes=(
            "Consolidação documental de papéis institucionais "
            "(demandante, co-financiador, parceiro) por edital."
        ),
    )
    _ensure_sde_partner(partners)

    by_proc, by_acro, valid_cids = _build_center_index(centers)
    partner_by_acro = {
        _norm(row["acronym"]): row["partner_id"].strip()
        for row in partners
        if (row.get("acronym") or "").strip()
    }
    valid_pids = {row["partner_id"].strip() for row in partners}

    stats = {
        "rows_read": len(input_rows),
        "inserted": 0,
        "upgraded": 0,
        "updated": 0,
        "skipped": 0,
    }

    by_pair: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    for cp in center_partners:
        by_pair[(cp["center_id"], cp["partner_id"])].append(cp)

    for row in input_rows:
        cid = _resolve_center_id(
            row.get("center_acronym", ""),
            row.get("fapesp_process", ""),
            by_proc,
            by_acro,
            valid_cids,
        )
        if not cid:
            stats["skipped"] += 1
            continue

        pids = _resolve_partner_ids(row.get("partner_acronym", ""), partner_by_acro, valid_pids)
        if not pids:
            stats["skipped"] += 1
            continue

        new_role = row["role"].strip()
        if new_role not in _ROLE_RANK:
            raise ValueError(f"Papel inválido no CSV: {new_role!r}")
        new_conf = row["confidence"].strip()
        if new_conf not in _CONF_RANK:
            raise ValueError(f"Confiança inválida no CSV: {new_conf!r}")
        evidence = _build_role_evidence(row)

        for pid in pids:
            pair = (cid, pid)
            existing_rows = by_pair[pair]
            new_rank = _ROLE_RANK[new_role]

            if not existing_rows:
                rec = {
                    "center_id": cid,
                    "partner_id": pid,
                    "role": new_role,
                    "evidence": evidence,
                    "source_id": ROLE_SOURCE_ID,
                    "confidence": new_conf,
                }
                existing_rows.append(rec)
                stats["inserted"] += 1
                continue

            exact = next((r for r in existing_rows if r["role"] == new_role), None)
            max_existing_rank = max(_ROLE_RANK.get(r["role"], 0) for r in existing_rows)

            if max_existing_rank > new_rank:
                # Nunca rebaixar papel mais forte (ex.: demandante já confirmado).
                stats["skipped"] += 1
                continue

            # Remove papéis mais fracos (ex.: 'a classificar') ao promover o vínculo.
            lower_rows = [r for r in existing_rows if _ROLE_RANK.get(r["role"], 0) < new_rank]
            if lower_rows:
                by_pair[pair] = [r for r in existing_rows if r not in lower_rows]
                rec = {
                    "center_id": cid,
                    "partner_id": pid,
                    "role": new_role,
                    "evidence": evidence,
                    "source_id": ROLE_SOURCE_ID,
                    "confidence": new_conf,
                }
                by_pair[pair].append(rec)
                stats["upgraded"] += 1
            elif exact is not None:
                prev_conf = exact.get("confidence", "to_verify")
                merged_conf = _max_confidence(prev_conf, new_conf)
                can_refresh = _CONF_RANK.get(new_conf, 0) >= _CONF_RANK.get(prev_conf, 0)
                changed = exact.get("confidence") != merged_conf or (
                    can_refresh
                    and (
                        exact.get("evidence") != evidence
                        or exact.get("source_id") != ROLE_SOURCE_ID
                    )
                )
                if changed:
                    exact["confidence"] = merged_conf
                    if can_refresh:
                        if evidence:
                            exact["evidence"] = evidence
                        exact["source_id"] = ROLE_SOURCE_ID
                    stats["updated"] += 1

    flat_cp = [rec for rows in by_pair.values() for rec in rows]
    flat_cp.sort(key=lambda r: (r["center_id"], r["partner_id"], -_ROLE_RANK.get(r["role"], 0)))

    _write_csv(paths.tables_dir / "sources.csv", _schema_fields(paths, "sources"), sources)
    _write_csv(
        paths.tables_dir / "public_partners.csv",
        _schema_fields(paths, "public_partners"),
        partners,
    )
    _write_csv(
        paths.tables_dir / "center_partners.csv",
        _schema_fields(paths, "center_partners"),
        flat_cp,
    )
    stats["total_center_partners"] = len(flat_cp)
    return stats


def _merge_evidence(current: str, incoming: str) -> str:
    if not incoming or incoming in current:
        return current
    if not current:
        return incoming
    return f"{current} | {incoming}"


def import_ccd_territories(
    paths: Paths,
    csv_path: Path | None = None,
    source_id: str | None = None,
) -> dict[str, int]:
    """Importa territórios municipais de CSVs curados para `center_territories.csv`."""
    src_csv = csv_path or (paths.root / DEFAULT_TERRITORIES_CSV)
    input_rows = _read_csv(src_csv)
    if not input_rows:
        raise FileNotFoundError(f"CSV de territórios não encontrado ou vazio: {src_csv}")

    if source_id:
        active_source_id = source_id
    elif src_csv.name == DEFAULT_TERRITORIES_LOTE2_CSV.name:
        active_source_id = TERRITORY_LOTE2_SOURCE_ID
    elif src_csv.name == DEFAULT_TERRITORIES_LOTE3_CSV.name:
        active_source_id = TERRITORY_LOTE3_SOURCE_ID
    else:
        active_source_id = TERRITORY_SOURCE_ID

    sources = _read_csv(paths.tables_dir / "sources.csv")
    centers = _read_csv(paths.tables_dir / "centers.csv")
    municipalities = _read_csv(paths.tables_dir / "municipalities.csv")
    territories = _read_csv(paths.tables_dir / "center_territories.csv")

    if active_source_id == TERRITORY_LOTE2_SOURCE_ID:
        _ensure_source(
            sources,
            active_source_id,
            title="Territórios municipais dos CCDs — lote 2 (saúde, agro, inclusão e urbano)",
            publisher="Pesquisa documental oficial (portais CCD / BV FAPESP / notícias oficiais)",
            raw_path="research/2026-12-ccd-territorios-lote2/center_territories_lote2.csv",
            notes=(
                "Cobertura territorial municipal lote 2 (campo, piloto, parceria, dados) "
                "para 18 CCDs."
            ),
        )
    elif active_source_id == TERRITORY_LOTE3_SOURCE_ID:
        _ensure_source(
            sources,
            active_source_id,
            title="Territórios municipais dos CCDs das chamadas 2023/2024 — lote 3",
            publisher="Portal oficial ccd.fapesp.br (snapshot 2026-12-03) e Agência FAPESP",
            raw_path=(
                "research/2026-12-ccd-problemas-territorios-lote3/center_territories_lote3.csv"
            ),
            notes=(
                "Prefeituras, secretarias municipais e unidades de campo citadas nas páginas "
                "oficiais dos CCDs que só tinham a sede registrada."
            ),
        )
    else:
        _ensure_source(
            sources,
            active_source_id,
            title="Territórios municipais explicitamente evidenciados dos CCDs prioritários",
            publisher="Pesquisa documental oficial (portais CCD / BV FAPESP / notícias oficiais)",
            raw_path="research/2026-12-ccd-territorios/center_territories_extra.csv",
            notes=(
                "Cobertura territorial municipal (campo, piloto, parceria, dados) "
                "para CCDs prioritários."
            ),
        )

    by_proc, by_acro, valid_cids = _build_center_index(centers)
    ibge_by_name = {
        _norm_municipality(name): code for code, name in SP_MUNICIPALITY_NAMES.items()
    }
    mun_by_code = {row["ibge_code"].strip(): row for row in municipalities}
    terr_by_pk = {
        (row["center_id"].strip(), row["ibge_code"].strip(), row["activity_type"].strip()): row
        for row in territories
    }

    stats = {
        "rows_read": len(input_rows),
        "inserted": 0,
        "updated": 0,
        "municipalities_added": 0,
    }

    pending: dict[tuple[str, str, str], dict[str, str]] = {}
    for row in input_rows:
        cid = _resolve_center_id(
            row.get("center_acronym", ""),
            row.get("fapesp_process", ""),
            by_proc,
            by_acro,
            valid_cids,
        )
        if not cid:
            raise ValueError(
                f"Centro não encontrado para território: "
                f"{row.get('center_acronym')!r} / {row.get('fapesp_process')!r}"
            )

        mun_name = (row.get("municipality_name") or "").strip()
        ibge_code = ibge_by_name.get(_norm_municipality(mun_name))
        if not ibge_code:
            raise ValueError(f"Município paulista sem código IBGE: {mun_name!r}")

        if ibge_code not in mun_by_code:
            mun_rec = {
                "ibge_code": ibge_code,
                "name": SP_MUNICIPALITY_NAMES[ibge_code],
                "source_id": "src_ibge_codigos",
                "confidence": "confirmed",
            }
            mun_by_code[ibge_code] = mun_rec
            stats["municipalities_added"] += 1

        activity = (row.get("activity_type") or "").strip()
        if activity not in _VALID_ACTIVITIES:
            raise ValueError(f"activity_type inválido: {activity!r}")

        raw_conf = _norm(row.get("confidence", ""))
        conf = _TERRITORY_CONF_MAP.get(raw_conf)
        if not conf:
            raise ValueError(f"Confiança inválida em território: {row.get('confidence')!r}")

        scope = (row.get("territorial_scope") or "").strip()
        ev_text = (row.get("evidence") or "").strip()
        evidence = f"[{scope}] {ev_text}".strip() if scope else ev_text

        pk = (cid, ibge_code, activity)
        if pk in pending:
            pending[pk]["confidence"] = _max_confidence(pending[pk]["confidence"], conf)
            pending[pk]["evidence"] = _merge_evidence(pending[pk]["evidence"], evidence)
        else:
            pending[pk] = {
                "center_id": cid,
                "ibge_code": ibge_code,
                "activity_type": activity,
                "evidence": evidence,
                "source_id": active_source_id,
                "confidence": conf,
            }

    for pk, incoming in pending.items():
        existing = terr_by_pk.get(pk)
        if existing is None:
            terr_by_pk[pk] = incoming
            stats["inserted"] += 1
        else:
            merged_conf = _max_confidence(
                existing.get("confidence", "to_verify"), incoming["confidence"]
            )
            if existing.get("source_id") == active_source_id:
                merged_evidence = incoming["evidence"] or existing.get("evidence", "")
            else:
                merged_evidence = _merge_evidence(
                    existing.get("evidence", ""), incoming["evidence"]
                )
            changed = (
                existing.get("confidence") != merged_conf
                or existing.get("evidence") != merged_evidence
            )
            if changed:
                existing["confidence"] = merged_conf
                existing["evidence"] = merged_evidence
                stats["updated"] += 1

    sorted_muns = sorted(mun_by_code.values(), key=lambda r: r["ibge_code"])
    sorted_terrs = sorted(
        terr_by_pk.values(),
        key=lambda r: (r["center_id"], r["ibge_code"], r["activity_type"]),
    )

    _write_csv(paths.tables_dir / "sources.csv", _schema_fields(paths, "sources"), sources)
    _write_csv(
        paths.tables_dir / "municipalities.csv",
        _schema_fields(paths, "municipalities"),
        sorted_muns,
    )
    _write_csv(
        paths.tables_dir / "center_territories.csv",
        _schema_fields(paths, "center_territories"),
        sorted_terrs,
    )
    stats["total_territories"] = len(sorted_terrs)
    stats["total_municipalities"] = len(sorted_muns)
    return stats


def _clean_sdg_codes(raw_sdg: str) -> str:
    """Normaliza códigos ODS separados por ponto e vírgula (ex.: '3;10;9' -> '3;9;10')."""
    codes: list[int] = []
    for part in re.split(r"[;,\s]+", (raw_sdg or "").strip()):
        if part.isdigit():
            num = int(part)
            if 1 <= num <= 17 and num not in codes:
                codes.append(num)
    codes.sort()
    return ";".join(str(code) for code in codes)


def _is_specific_center_url(url: str) -> bool:
    cleaned = (url or "").strip()
    if not cleaned.startswith(("http://", "https://")):
        return False
    return cleaned.rstrip("/").lower() != "https://ccd.fapesp.br"


def import_ccd_enrichment(
    paths: Paths,
    csv_path: Path | None = None,
    source_id: str | None = None,
) -> dict[str, int]:
    """Importa problemas públicos, ODS, URLs oficiais e papéis validados (ADR 0004).

    Por salvaguarda da ADR 0004, linhas cujo `demandante_acronym` apenas repete a
    instituição-sede/universidade com evidência genérica do portal não são promovidas
    em `center_partners.csv`; apenas órgãos públicos reconhecidos com evidência
    documental específica atualizam papéis institucionais.
    """
    src_csv = csv_path or (paths.root / DEFAULT_ENRICHMENT_CSV)
    input_rows = _read_csv(src_csv)
    if not input_rows:
        raise FileNotFoundError(f"CSV de enriquecimento não encontrado ou vazio: {src_csv}")

    sources = _read_csv(paths.tables_dir / "sources.csv")
    centers = _read_csv(paths.tables_dir / "centers.csv")
    partners = _read_csv(paths.tables_dir / "public_partners.csv")
    center_partners = _read_csv(paths.tables_dir / "center_partners.csv")
    public_problems = _read_csv(paths.tables_dir / "public_problems.csv")
    center_problems = _read_csv(paths.tables_dir / "center_problems.csv")

    if source_id:
        active_source_id = source_id
    elif src_csv.name == DEFAULT_PROBLEMS_LOTE3_CSV.name:
        active_source_id = PROBLEMS_LOTE3_SOURCE_ID
    else:
        active_source_id = ENRICHMENT_SOURCE_ID
    batch = _ENRICHMENT_BATCHES.get(active_source_id)
    if batch is None:
        raise ValueError(f"Lote de enriquecimento desconhecido: {active_source_id!r}")
    _ensure_source(
        sources,
        active_source_id,
        title=batch["title"],
        publisher=batch["publisher"],
        raw_path=batch["raw_path"],
        notes=batch["notes"],
    )

    by_proc, by_acro, valid_cids = _build_center_index(centers)
    center_by_id = {row["center_id"].strip(): row for row in centers}

    public_partner_by_acro: dict[str, str] = {}
    valid_public_pids: set[str] = set()
    for row in partners:
        pid = row["partner_id"].strip()
        if (
            row.get("type", "").strip() in _NON_PUBLIC_PARTNER_TYPES
            or row.get("level", "").strip() in _NON_PUBLIC_PARTNER_LEVELS
        ):
            continue
        valid_public_pids.add(pid)
        acro = _norm(row.get("acronym", ""))
        if acro:
            public_partner_by_acro[acro] = pid

    by_pair: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    for cp in center_partners:
        by_pair[(cp["center_id"], cp["partner_id"])].append(cp)

    prob_by_id = {row["problem_id"].strip(): row for row in public_problems}
    cprob_by_cid: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in center_problems:
        cprob_by_cid[row["center_id"].strip()].append(row)

    stats = {
        "rows_read": len(input_rows),
        "roles_inserted": 0,
        "roles_upgraded": 0,
        "roles_updated": 0,
        "roles_skipped_guard": 0,
        "problems_inserted": 0,
        "problems_sdg_enriched": 0,
        "urls_filled": 0,
    }

    for row in input_rows:
        cid = _resolve_center_id(
            row.get("center_acronym", ""),
            row.get("fapesp_process", ""),
            by_proc,
            by_acro,
            valid_cids,
        )
        if not cid:
            raise ValueError(
                f"Centro não encontrado no enriquecimento: "
                f"{row.get('center_acronym')!r} / {row.get('fapesp_process')!r}"
            )

        conf = (row.get("confidence") or "").strip()
        if conf not in _CONF_RANK:
            raise ValueError(f"Confiança inválida no enriquecimento: {conf!r}")

        evidence = (row.get("evidence") or "").strip()
        is_boilerplate = _norm(evidence) in _BOILERPLATE_ENRICHMENT_EVIDENCES

        # 1) URLs oficiais (apenas preenche quando vazio, sem sobrescrever nem alterar call_year).
        official_url = (row.get("official_url") or "").strip()
        center_row = center_by_id[cid]
        if _is_specific_center_url(official_url) and not center_row.get("url", "").strip():
            center_row["url"] = official_url
            stats["urls_filled"] += 1

        # 2) Problemas públicos e códigos ODS.
        problem_label = (row.get("public_problem") or "").strip()
        sdg_codes = _clean_sdg_codes(row.get("sdg_codes", ""))
        if problem_label:
            existing_links = cprob_by_cid.get(cid, [])
            if existing_links:
                if sdg_codes:
                    for link in existing_links:
                        prob_rec = prob_by_id.get(link["problem_id"].strip())
                        if prob_rec is not None and not prob_rec.get("sdg", "").strip():
                            prob_rec["sdg"] = sdg_codes
                            stats["problems_sdg_enriched"] += 1
            else:
                prob_id = f"prob_{cid}"
                if prob_id not in prob_by_id:
                    prob_rec = {
                        "problem_id": prob_id,
                        "label": problem_label,
                        "domain": "",
                        "sdg": sdg_codes,
                        "sp_ppa_program": "",
                        "source_id": active_source_id,
                        "confidence": conf,
                    }
                    prob_by_id[prob_id] = prob_rec
                    public_problems.append(prob_rec)
                link_rec = {
                    "center_id": cid,
                    "problem_id": prob_id,
                    "evidence": f"Problema público consolidado ({batch['label']}): {problem_label}",
                    "source_id": active_source_id,
                    "confidence": conf,
                }
                cprob_by_cid[cid].append(link_rec)
                center_problems.append(link_rec)
                stats["problems_inserted"] += 1

        # 3) Papéis de órgãos públicos (estritamente sob ADR 0004 e evidência não genérica).
        raw_partner = (row.get("demandante_acronym") or "").strip()
        new_role = (row.get("role") or "").strip()
        if not raw_partner or is_boilerplate or new_role not in _ROLE_RANK:
            stats["roles_skipped_guard"] += 1
            continue

        resolved_pids: list[str] = []
        for part in raw_partner.split(";"):
            token_key = _norm(part)
            if token_key in _SKIP_PARTNERS:
                continue
            pid = _PARTNER_ALIASES.get(token_key) or public_partner_by_acro.get(token_key)
            if not pid and token_key in valid_public_pids:
                pid = token_key
            if pid and pid in valid_public_pids and pid not in resolved_pids:
                resolved_pids.append(pid)

        if not resolved_pids:
            stats["roles_skipped_guard"] += 1
            continue

        for pid in resolved_pids:
            pair = (cid, pid)
            existing_rows = by_pair[pair]
            new_rank = _ROLE_RANK[new_role]

            if not existing_rows:
                by_pair[pair].append(
                    {
                        "center_id": cid,
                        "partner_id": pid,
                        "role": new_role,
                        "evidence": evidence,
                        "source_id": active_source_id,
                        "confidence": conf,
                    }
                )
                stats["roles_inserted"] += 1
                continue

            exact = next((r for r in existing_rows if r["role"] == new_role), None)
            max_existing_rank = max(_ROLE_RANK.get(r["role"], 0) for r in existing_rows)

            if max_existing_rank > new_rank:
                stats["roles_skipped_guard"] += 1
                continue

            lower_rows = [r for r in existing_rows if _ROLE_RANK.get(r["role"], 0) < new_rank]
            if lower_rows:
                by_pair[pair] = [r for r in existing_rows if r not in lower_rows]
                by_pair[pair].append(
                    {
                        "center_id": cid,
                        "partner_id": pid,
                        "role": new_role,
                        "evidence": evidence,
                        "source_id": active_source_id,
                        "confidence": conf,
                    }
                )
                stats["roles_upgraded"] += 1
            elif exact is not None:
                prev_conf = exact.get("confidence", "to_verify")
                merged_conf = _max_confidence(prev_conf, conf)
                can_refresh = _CONF_RANK.get(conf, 0) >= _CONF_RANK.get(prev_conf, 0)
                changed = exact.get("confidence") != merged_conf or (
                    can_refresh
                    and (
                        exact.get("evidence") != evidence
                        or exact.get("source_id") != active_source_id
                    )
                )
                if changed:
                    exact["confidence"] = merged_conf
                    if can_refresh:
                        if evidence:
                            exact["evidence"] = evidence
                        exact["source_id"] = active_source_id
                    stats["roles_updated"] += 1

    flat_cp = [rec for rows in by_pair.values() for rec in rows]
    flat_cp.sort(key=lambda r: (r["center_id"], r["partner_id"], -_ROLE_RANK.get(r["role"], 0)))

    _write_csv(paths.tables_dir / "sources.csv", _schema_fields(paths, "sources"), sources)
    _write_csv(paths.tables_dir / "centers.csv", _schema_fields(paths, "centers"), centers)
    _write_csv(
        paths.tables_dir / "center_partners.csv",
        _schema_fields(paths, "center_partners"),
        flat_cp,
    )
    _write_csv(
        paths.tables_dir / "public_problems.csv",
        _schema_fields(paths, "public_problems"),
        public_problems,
    )
    _write_csv(
        paths.tables_dir / "center_problems.csv",
        _schema_fields(paths, "center_problems"),
        center_problems,
    )
    stats["total_center_partners"] = len(flat_cp)
    stats["total_center_problems"] = len(center_problems)
    return stats


# Hosts que nunca valem como página própria de um centro.
_NON_CENTER_URL_HOSTS = ("agencia.fapesp.br", "linkedin.com")

_OUTPUT_SLUG_WORDS = 4
_OUTPUT_SLUG_MAX = 40


def _output_year(raw_year: str) -> str:
    """Ano inicial inteiro de um ano simples ou intervalo (ex.: '2024-2029' -> '2024')."""
    match = re.match(r"^\s*(\d{4})", raw_year or "")
    return match.group(1) if match else ""


def _output_slug(title: str) -> str:
    """Slug curto e estável a partir das primeiras palavras do título."""
    words = re.findall(r"[a-z0-9]+", _norm(title))
    slug = "_".join(words[:_OUTPUT_SLUG_WORDS])
    return slug[:_OUTPUT_SLUG_MAX].rstrip("_") or "entrega"


def _is_center_page(url: str) -> bool:
    """URL específica do centro: não é a raiz do portal CCD nem notícia/rede social."""
    if not _is_specific_center_url(url):
        return False
    lowered = url.lower()
    return not any(host in lowered for host in _NON_CENTER_URL_HOSTS)


def _report_center_urls(report_path: Path) -> list[tuple[str, str, str]]:
    """Lê `Nome — processo — URL` da seção de URLs oficiais do relatório do lote."""
    if not report_path.exists():
        return []
    text = report_path.read_text(encoding="utf-8")
    match = re.search(r"^## URLs oficiais[^\n]*\n(.*?)(?=^## |\Z)", text, re.S | re.M)
    if not match:
        return []
    entries: list[tuple[str, str, str]] = []
    for chunk in match.group(1).split(";"):
        parts = [p.strip() for p in chunk.strip().split(" — ")]
        if len(parts) == 3 and parts[2].startswith(("http://", "https://")):
            entries.append((parts[0], parts[1], parts[2].rstrip(".")))
    return entries


def import_ccd_outputs(
    paths: Paths,
    csv_path: Path | None = None,
    report_path: Path | None = None,
) -> dict[str, int]:
    """Importa entregas de políticas públicas para `outputs.csv` e `output_centers.csv`.

    Idempotente: as linhas da fonte `src_ccd_policy_outputs` são reconstruídas a cada
    execução a partir do CSV curado, com `output_id` determinístico. Anos em intervalo
    (`2024-2029`) guardam o ano inicial, já que `outputs.year` é inteiro. As URLs
    específicas dos centros (relatório do lote e páginas próprias citadas no CSV) só
    preenchem `centers.url` vazio; nada mais em `centers.csv` muda (nem `call_year`).
    """
    src_csv = csv_path or (paths.root / DEFAULT_OUTPUTS_CSV)
    input_rows = _read_csv(src_csv)
    if not input_rows:
        raise FileNotFoundError(f"CSV de entregas não encontrado ou vazio: {src_csv}")
    report = report_path or (paths.root / DEFAULT_OUTPUTS_REPORT)

    sources = _read_csv(paths.tables_dir / "sources.csv")
    centers = _read_csv(paths.tables_dir / "centers.csv")
    outputs = _read_csv(paths.tables_dir / "outputs.csv")
    output_centers = _read_csv(paths.tables_dir / "output_centers.csv")

    _ensure_source(
        sources,
        OUTPUTS_SOURCE_ID,
        title="Entregas de políticas públicas e colaborações entre CCDs (lote 2026-12)",
        publisher="Pesquisa documental oficial (portal CCD / BV FAPESP / sites dos centros)",
        raw_path="research/2026-12-ccd-colaboracoes-entregas/center_policy_outputs.csv",
        notes=(
            "Entregas concretas a órgãos públicos (confirmed/probable). Nenhum projeto "
            "conjunto CCD–CCD localizado em 5 clusters (evidência negativa, to_verify)."
        ),
    )

    by_proc, by_acro, valid_cids = _build_center_index(centers)
    center_by_id = {row["center_id"].strip(): row for row in centers}

    new_outputs: dict[str, dict[str, str]] = {}
    new_links: list[dict[str, str]] = []
    stats = {"rows_read": len(input_rows), "urls_filled": 0}

    for row in input_rows:
        cid = _resolve_center_id(
            row.get("center_acronym", ""),
            row.get("fapesp_process", ""),
            by_proc,
            by_acro,
            valid_cids,
        )
        if not cid:
            raise ValueError(
                f"Centro não encontrado para entrega: "
                f"{row.get('center_acronym')!r} / {row.get('fapesp_process')!r}"
            )
        conf = (row.get("confidence") or "").strip()
        if conf not in _CONF_RANK:
            raise ValueError(f"Confiança inválida em entrega: {conf!r}")
        title = (row.get("output_title") or "").strip()
        if not title:
            raise ValueError(f"Entrega sem título para {cid}")

        base_id = f"out_{cid}_{_output_slug(title)}"
        output_id = base_id
        suffix = 2
        while output_id in new_outputs:
            output_id = f"{base_id}_{suffix}"
            suffix += 1

        new_outputs[output_id] = {
            "output_id": output_id,
            "doi": "",
            "openalex_id": "",
            "title": title,
            "year": _output_year(row.get("year", "")),
            "type": (row.get("output_type") or "").strip(),
            "source_id": OUTPUTS_SOURCE_ID,
            "confidence": conf,
        }
        new_links.append(
            {
                "output_id": output_id,
                "center_id": cid,
                "link_method": "award_id",
                "source_id": OUTPUTS_SOURCE_ID,
                "confidence": conf,
            }
        )

        source_url = (row.get("source_url") or "").strip()
        center_row = center_by_id[cid]
        if _is_center_page(source_url) and not center_row.get("url", "").strip():
            center_row["url"] = source_url
            stats["urls_filled"] += 1

    for name, process, url in _report_center_urls(report):
        cid = _resolve_center_id(name, process, by_proc, by_acro, valid_cids)
        if not cid or not _is_center_page(url):
            continue
        center_row = center_by_id[cid]
        if not center_row.get("url", "").strip():
            center_row["url"] = url
            stats["urls_filled"] += 1

    kept_outputs = [r for r in outputs if r.get("source_id") != OUTPUTS_SOURCE_ID]
    old_outputs = {
        r["output_id"]: r for r in outputs if r.get("source_id") == OUTPUTS_SOURCE_ID
    }
    stats["inserted"] = sum(1 for oid in new_outputs if oid not in old_outputs)
    stats["updated"] = sum(
        1
        for oid, rec in new_outputs.items()
        if oid in old_outputs
        and any(old_outputs[oid].get(k, "") != v for k, v in rec.items())
    )
    stats["removed"] = sum(1 for oid in old_outputs if oid not in new_outputs)

    all_outputs = sorted(kept_outputs + list(new_outputs.values()), key=lambda r: r["output_id"])
    kept_links = [r for r in output_centers if r.get("source_id") != OUTPUTS_SOURCE_ID]
    all_links = sorted(
        kept_links + new_links,
        key=lambda r: (r["output_id"], r["center_id"], r["link_method"]),
    )

    _write_csv(paths.tables_dir / "sources.csv", _schema_fields(paths, "sources"), sources)
    _write_csv(paths.tables_dir / "centers.csv", _schema_fields(paths, "centers"), centers)
    _write_csv(paths.tables_dir / "outputs.csv", _schema_fields(paths, "outputs"), all_outputs)
    _write_csv(
        paths.tables_dir / "output_centers.csv",
        _schema_fields(paths, "output_centers"),
        all_links,
    )
    stats["total_outputs"] = len(all_outputs)
    stats["total_output_centers"] = len(all_links)
    stats["centers_with_outputs"] = len({r["center_id"] for r in new_links})
    return stats


def import_ccd_urls(paths: Paths, csv_path: Path | None = None) -> dict[str, int]:
    """Preenche `centers.csv["url"]` vazio com URLs oficiais verificadas (idempotente)."""
    src_csv = csv_path or (paths.root / DEFAULT_URLS_CSV)
    input_rows = _read_csv(src_csv)
    if not input_rows:
        raise FileNotFoundError(f"CSV de URLs verificadas não encontrado ou vazio: {src_csv}")

    sources = _read_csv(paths.tables_dir / "sources.csv")
    centers = _read_csv(paths.tables_dir / "centers.csv")

    _ensure_source(
        sources,
        URLS_SOURCE_ID,
        title="URLs oficiais verificadas de CCDs (portais próprios, sedes e ccd.fapesp.br)",
        publisher="Verificação HTTP ao vivo + busca oficial (FAPESP / USP / Unicamp / Unesp)",
        raw_path="research/2026-12-ccd-urls-verificadas/center_urls_verified.csv",
        notes=(
            "Lote de URLs oficiais específicas verificadas ao vivo para preencher lacunas "
            "em centers.csv sem sobrescrever links já curados."
        ),
    )

    by_proc, by_acro, valid_cids = _build_center_index(centers)
    center_by_id = {row["center_id"].strip(): row for row in centers}

    stats = {
        "rows_read": len(input_rows),
        "urls_filled": 0,
        "skipped_existing": 0,
        "skipped_invalid": 0,
    }

    for row in input_rows:
        explicit_cid = (row.get("center_id") or "").strip()
        cid = (
            explicit_cid
            if explicit_cid in valid_cids
            else _resolve_center_id(
                row.get("acronym", ""),
                row.get("fapesp_process", ""),
                by_proc,
                by_acro,
                valid_cids,
            )
        )
        if not cid:
            raise ValueError(
                f"Centro não encontrado para URL verificada: "
                f"{row.get('center_id')!r} / {row.get('acronym')!r}"
            )
        url = (row.get("official_url") or "").strip()
        if not _is_specific_center_url(url):
            stats["skipped_invalid"] += 1
            continue
        cur = center_by_id[cid].get("url", "").strip()
        if cur:
            stats["skipped_existing"] += 1
            continue
        center_by_id[cid]["url"] = url
        stats["urls_filled"] += 1

    _write_csv(paths.tables_dir / "sources.csv", _schema_fields(paths, "sources"), sources)
    _write_csv(paths.tables_dir / "centers.csv", _schema_fields(paths, "centers"), centers)
    stats["total_ccd_with_url"] = sum(
        1 for row in centers if row.get("program") == "CCD" and row.get("url", "").strip()
    )
    return stats
