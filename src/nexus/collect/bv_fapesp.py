"""Importador dos arquivos oficiais exportados da Biblioteca Virtual da FAPESP.

Processa em streaming os quatro arquivos brutos da BV FAPESP armazenados em
`data/raw/bv_fapesp/` (gitignored):

- `auxilios_em_andamento.csv`
- `auxilios_concluidos.csv`
- `bolsas_no_brasil_em_andamento.csv`
- `bolsas_no_brasil_concluidas.csv`

Particularidade conhecida dos arquivos da BV FAPESP: o cabeçalho possui 30 rótulos,
enquanto cada registro válido possui 33 colunas (índices `0..32`), seguido de
linhas finais de metadados (`>>> Biblioteca Virtual da FAPESP`). Decisões em
`docs/decisions/0005-importacao-bv-fapesp.md`.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from nexus.config import SP_MUNICIPALITY_NAMES, Paths

BV_BASE_URL = "https://bv.fapesp.br/"

RAW_FILES = {
    "auxilios_andamento": (
        "auxilios_em_andamento.csv",
        "src_bv_fapesp_auxilios_andamento",
        "BV FAPESP — Auxílios em andamento",
    ),
    "auxilios_concluidos": (
        "auxilios_concluidos.csv",
        "src_bv_fapesp_auxilios_concluidos",
        "BV FAPESP — Auxílios concluídos",
    ),
    "bolsas_andamento": (
        "bolsas_no_brasil_em_andamento.csv",
        "src_bv_fapesp_bolsas_andamento",
        "BV FAPESP — Bolsas no Brasil em andamento",
    ),
    "bolsas_concluidas": (
        "bolsas_no_brasil_concluidas.csv",
        "src_bv_fapesp_bolsas_concluidas",
        "BV FAPESP — Bolsas no Brasil concluídas",
    ),
}

TARGET_MODALITIES: dict[str, str] = {
    "Auxílio à Pesquisa - Centros de Ciência para o Desenvolvimento": "CCD",
    "Auxílio à Pesquisa - Núcleos de Pesquisa Orientada a Problemas em São Paulo": "CCD",
    (
        "Auxílio à Pesquisa - Programa BIOTA - "
        "Núcleos de Pesquisa Orientada a Problemas em São Paulo"
    ): "CCD",
    "Auxílio à Pesquisa - Centros de Pesquisa, Inovação e Difusão - CEPIDs": "CEPID",
    "Auxílio à Pesquisa - Programa Centros de Pesquisa Aplicada": "CPA",
    "Auxílio à Pesquisa - Programa eScience e Data Science - Centros de Pesquisa Aplicada": "CPA",
    "Auxílio à Pesquisa - Programa BIOEN - Centros de Pesquisa Aplicada": "CPA",
    "Auxílio à Pesquisa - Centros Internacionais de Pesquisa": "other",
}

PROCESS_TO_CENTER_OVERRIDES: dict[str, str] = {
    "2024/01112-1": "cp2b",
    "2024/01110-9": "cepil",
    "2021/05251-8": "cep",
    "2021/11380-5": "cpten",
}

INSTITUTION_ABBREVS: dict[str, str] = {
    "universidade estadual de campinas": "Unicamp",
    "universidade de sao paulo": "USP",
    "universidade estadual paulista": "Unesp",
    "universidade federal de sao carlos": "UFSCar",
    "universidade federal do abc": "UFABC",
    "universidade federal de sao paulo": "UNIFESP",
    "fundacao getulio vargas": "FGV",
    "instituto butantan": "Instituto Butantan",
    "instituto agronomico": "IAC",
    "instituto de tecnologia de alimentos": "ITAL",
    "instituto de pesca": "Instituto de Pesca",
    "instituto de zootecnia": "Instituto de Zootecnia",
    "instituto de pesquisas tecnologicas": "IPT",
    "instituto tecnologico de aeronautica": "ITA",
    "centro nacional de pesquisa em energia e materiais": "CNPEM",
    "empresa brasileira de pesquisa agropecuaria": "Embrapa",
}

MONTH_MAP = {
    "jan": "01",
    "fev": "02",
    "feb": "02",
    "mar": "03",
    "abr": "04",
    "apr": "04",
    "mai": "05",
    "may": "05",
    "jun": "06",
    "jul": "07",
    "ago": "08",
    "aug": "08",
    "set": "09",
    "sep": "09",
    "out": "10",
    "oct": "10",
    "nov": "11",
    "dez": "12",
    "dec": "12",
}

COL_PROCESS = 0
COL_TITLE_PT = 1
COL_TITLE_EN = 2
COL_BENEFICIARY = 3
COL_INSTITUTION = 4
COL_CITY = 5
COL_PI = 9
COL_PRINCIPAL_ATUAIS = 10
COL_PRINCIPAL_ULTIMOS = 11
COL_PRINCIPAL_ANTERIORES = 12
COL_ASSOCIATED = 13
COL_MODALITY = 18
COL_GRAND_AREA = 19
COL_AREA = 20
COL_SUBJECTS = 22
COL_START_DATE = 23
COL_END_DATE = 24
COL_LINKED = 32
EXPECTED_ROW_LEN = 33


def _strip_accents(text: str) -> str:
    return "".join(
        ch for ch in unicodedata.normalize("NFD", text) if unicodedata.category(ch) != "Mn"
    )


def _slugify(text: str) -> str:
    cleaned = _strip_accents(text).lower()
    return re.sub(r"[^a-z0-9]+", "_", cleaned).strip("_")


def normalize_process_id(raw: str) -> str:
    """Converte número de processo BV FAPESP `AA/NNNNN-D` em `AAAA/NNNNN-D`."""
    value = raw.strip()
    match = re.fullmatch(r"(\d{2})/(\d{5}-\d)", value)
    if match:
        yy = int(match.group(1))
        century = "20" if yy <= 35 else "19"
        return f"{century}{match.group(1)}/{match.group(2)}"
    return value


def _split_processes(raw: str) -> list[str]:
    if not raw or not raw.strip():
        return []
    return [normalize_process_id(p) for p in re.split(r"[;,]", raw) if p.strip()]


def _split_names(raw: str, sep_hint: str = "comma") -> list[str]:
    if not raw or not raw.strip():
        return []
    text = raw.strip()
    if sep_hint == "dash" or (" - " in text and "," not in text):
        parts = text.split(" - ")
    elif ";" in text:
        parts = text.split(";")
    else:
        parts = text.split(",")
    return [re.sub(r"\s+", " ", p).strip() for p in parts if p.strip()]


def _parse_institution(raw: str) -> tuple[str, str]:
    """Extrai `(instituição, unidade)` de strings como `Universidade ... (UNICAMP). NIPE`."""
    text = re.sub(r"\s+", " ", raw).strip()
    if not text:
        return "", ""
    parts = [p.strip() for p in text.split(". ", 1)]
    inst_raw = parts[0].rstrip(".")
    unit_raw = parts[1].strip() if len(parts) > 1 else ""

    inst_norm = _strip_accents(inst_raw).lower()
    host_institution = inst_raw
    for prefix, short in INSTITUTION_ABBREVS.items():
        if prefix in inst_norm:
            host_institution = short
            break
    else:
        paren = re.search(r"\(([A-Z0-9À-Ü/-]{2,15})\)\s*$", inst_raw)
        if paren:
            host_institution = paren.group(1)

    unit_paren = re.search(r"\(([A-Za-z0-9À-Ü/-]{2,18})\)\s*$", unit_raw)
    host_unit = unit_paren.group(1) if unit_paren else unit_raw
    return host_institution, host_unit


def _extract_acronym(title: str, fallback_proc: str) -> str:
    """Extrai sigla provável do título oficial ou retorna o número do processo."""
    # Padrão "SIGLA - Nome" ou "SIGLA: Nome"
    lead = re.match(r"^([A-Za-z0-9À-Ü²+-]{2,20})\s*[-–:]\s+", title)
    if lead:
        cand = lead.group(1).strip()
        if cand.upper() not in {"CENTRO", "NUCLEO", "NÚCLEO", "PROGRAMA"}:
            return cand
    # Padrão "Nome - SIGLA" ou "Nome (SIGLA)"
    trail = re.search(r"\(([A-Za-z0-9À-Ü²+-]{2,20})\)\s*$", title)
    if trail:
        return trail.group(1).strip()
    dash_trail = re.search(r"\s+[-–]\s+([A-Z0-9À-Ü]{2,15})(?::|$)", title)
    if dash_trail:
        return dash_trail.group(1).strip()
    return f"FAPESP {fallback_proc}"


def _file_sha256_and_date(path: Path) -> tuple[str, str]:
    """Calcula SHA-256 em blocos e extrai data de atualização do rodapé BV FAPESP."""
    h = hashlib.sha256()
    tail = b""
    with path.open("rb") as handle:
        while chunk := handle.read(1024 * 1024):
            h.update(chunk)
            tail = (tail + chunk)[-2048:]

    footer = tail.decode("utf-8", errors="ignore")
    date_match = re.search(r"Dados atualizados em:\s*(\d{2})/([A-Za-z]{3})/(\d{4})", footer)
    if date_match:
        day, mon, year = date_match.groups()
        mon_num = MONTH_MAP.get(mon.lower())
        if mon_num:
            return h.hexdigest(), f"{year}-{mon_num}-{day}"
    return h.hexdigest(), datetime.now(UTC).strftime("%Y-%m-%d")


def _schema_fields(cfg: Paths, resource_name: str) -> list[str]:
    pkg = json.loads(cfg.datapackage_path.read_text(encoding="utf-8"))
    for res in pkg["resources"]:
        if res["name"] == resource_name:
            return [f["name"] for f in res["schema"]["fields"]]
    raise KeyError(f"Recurso ausente no datapackage.json: {resource_name}")


def _read_table(path: Path, columns: list[str]) -> pd.DataFrame:
    if not path.exists():
        return pd.DataFrame(columns=columns)
    df = pd.read_csv(path, dtype=str).fillna("")
    for col in columns:
        if col not in df.columns:
            df[col] = ""
    return df[columns]


def _write_table(df: pd.DataFrame, path: Path, columns: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    for col in columns:
        if col not in df.columns:
            df[col] = ""
    df[columns].to_csv(path, index=False, lineterminator="\n")


def _upsert_manifest(manifest_path: Path, entries: list[dict[str, str]]) -> None:
    fields = ["url", "retrieved_at", "sha256", "path"]
    existing = _read_table(manifest_path, fields)
    # Normaliza caminhos gravados com prefixo `data/raw/` para caminhos relativos
    if not existing.empty:
        existing["path"] = existing["path"].str.replace(r"^data/raw/", "", regex=True)
    incoming = pd.DataFrame(entries, columns=fields)
    combined = pd.concat([existing, incoming], ignore_index=True)
    combined = combined.drop_duplicates(subset=["path"], keep="last").reset_index(drop=True)
    _write_table(combined, manifest_path, fields)


def _upsert_sources(sources_path: Path, columns: list[str], rows: list[dict[str, str]]) -> None:
    existing = _read_table(sources_path, columns)
    incoming = pd.DataFrame(rows, columns=columns)
    combined = pd.concat([existing, incoming], ignore_index=True)
    combined = combined.drop_duplicates(subset=["source_id"], keep="last").reset_index(drop=True)
    _write_table(combined, sources_path, columns)


def _iter_bv_rows(path: Path):
    """Itera apenas linhas válidas de 33 colunas de um export BV FAPESP."""
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle, delimiter=";")
        next(reader, None)  # cabeçalho com 30 rótulos
        for row in reader:
            if len(row) != EXPECTED_ROW_LEN:
                continue
            yield row


def _build_city_lookup() -> dict[str, tuple[str, str]]:
    lookup: dict[str, tuple[str, str]] = {}
    for ibge_code, name in SP_MUNICIPALITY_NAMES.items():
        lookup[_slugify(name)] = (ibge_code, name)
    return lookup


def import_bv_fapesp(
    paths: Paths | None = None,
    raw_dir: Path | None = None,
    include_fellows: bool = False,
    min_year: int = 2019,
) -> dict[str, Any]:
    """Importa centros, temas, pesquisadores e portfólio a partir dos CSVs da BV FAPESP."""
    cfg = paths or Paths.from_root()
    bv_dir = raw_dir or (cfg.raw_dir / "bv_fapesp")
    if not bv_dir.exists():
        raise FileNotFoundError(
            f"Pasta da BV FAPESP não encontrada: {bv_dir}. "
            "Coloque os CSVs em data/raw/bv_fapesp/ antes de importar."
        )

    manifest_entries: list[dict[str, str]] = []
    source_rows: list[dict[str, str]] = []
    available_files: dict[str, tuple[Path, str, str]] = {}

    for key, (filename, source_id, title) in RAW_FILES.items():
        fpath = bv_dir / filename
        if not fpath.exists():
            continue
        digest, updated_date = _file_sha256_and_date(fpath)
        try:
            rel_path = fpath.relative_to(cfg.raw_dir).as_posix()
        except ValueError:
            rel_path = f"bv_fapesp/{filename}"
        manifest_entries.append(
            {
                "url": BV_BASE_URL,
                "retrieved_at": updated_date,
                "sha256": digest,
                "path": rel_path,
            }
        )
        source_rows.append(
            {
                "source_id": source_id,
                "url": BV_BASE_URL,
                "title": title,
                "publisher": "FAPESP — Biblioteca Virtual",
                "retrieved_at": updated_date,
                "raw_path": rel_path,
                "notes": f"Exportação oficial BV FAPESP ({filename}); atualizado em {updated_date}",
            }
        )
        available_files[key] = (fpath, source_id, updated_date)

    ccd_filtered = bv_dir / "ccds_em_andamento_2026-12-03.csv"
    if ccd_filtered.exists():
        digest_ccd, updated_ccd = _file_sha256_and_date(ccd_filtered)
        manifest_entries.append(
            {
                "url": "https://bv.fapesp.br/63211",
                "retrieved_at": updated_ccd if updated_ccd else "2026-12-03",
                "sha256": digest_ccd,
                "path": "bv_fapesp/ccds_em_andamento_2026-12-03.csv",
            }
        )

    if not available_files:
        raise FileNotFoundError(f"Nenhum CSV oficial da BV FAPESP encontrado em {bv_dir}.")

    _upsert_manifest(cfg.manifest_path, manifest_entries)
    sources_cols = _schema_fields(cfg, "sources")
    _upsert_sources(cfg.tables_dir / "sources.csv", sources_cols, source_rows)

    centers_cols = _schema_fields(cfg, "centers")
    centers_df = _read_table(cfg.tables_dir / "centers.csv", centers_cols)

    # Índice de centros existentes por processo normalizado e por título normalizado -> center_id
    proc_to_existing: dict[str, str] = {}
    title_to_existing: dict[str, str] = {}
    existing_by_id: dict[str, dict[str, str]] = {}
    for _, row in centers_df.iterrows():
        rec = row.to_dict()
        cid = rec["center_id"]
        existing_by_id[cid] = rec
        for p in _split_processes(rec["fapesp_process"]):
            proc_to_existing[p] = cid
        clean_t = re.sub(r"\s*\([^)]*\)\s*$", "", rec["name"]).strip()
        if clean_t:
            title_to_existing[_slugify(clean_t)] = cid
        title_to_existing[_slugify(rec["name"])] = cid
    for proc, cid in PROCESS_TO_CENTER_OVERRIDES.items():
        if cid in existing_by_id:
            proc_to_existing[proc] = cid

    city_lookup = _build_city_lookup()
    used_ids = set(existing_by_id.keys())

    # Coleta registros de centros dos arquivos de auxílios
    center_grants: list[tuple[str, str, list[str]]] = []
    grant_sources = [
        ("auxilios_andamento", "active"),
        ("auxilios_concluidos", "ended"),
    ]
    for grant_key, status_val in grant_sources:
        if grant_key not in available_files:
            continue
        fpath, source_id, _ = available_files[grant_key]
        for row in _iter_bv_rows(fpath):
            mod = row[COL_MODALITY].strip()
            if mod not in TARGET_MODALITIES:
                continue
            start_d = row[COL_START_DATE].strip()
            end_d = row[COL_END_DATE].strip()
            if status_val == "ended":
                start_y = int(start_d[:4]) if len(start_d) >= 4 and start_d[:4].isdigit() else 0
                end_y = int(end_d[:4]) if len(end_d) >= 4 and end_d[:4].isdigit() else 0
                if start_y < min_year and end_y < min_year:
                    continue
            center_grants.append((status_val, source_id, row))

    # Mapeia processos dos centros importados para contar vínculos derivados depois
    process_to_center_id: dict[str, str] = {}
    linked_child_to_centers: dict[str, set[str]] = defaultdict(set)
    center_dates: dict[str, tuple[str, str]] = {}

    themes_cols = _schema_fields(cfg, "themes")
    ct_cols = _schema_fields(cfg, "center_themes")
    people_cols = _schema_fields(cfg, "people")
    cp_cols = _schema_fields(cfg, "center_people")
    muni_cols = _schema_fields(cfg, "municipalities")
    terr_cols = _schema_fields(cfg, "center_territories")

    new_themes: dict[str, dict[str, str]] = {}
    new_center_themes: dict[tuple[str, str], dict[str, str]] = {}
    new_people: dict[str, dict[str, str]] = {}
    new_center_people: dict[tuple[str, str, str], dict[str, str]] = {}
    new_munis: dict[str, dict[str, str]] = {}
    new_territories: dict[tuple[str, str, str], dict[str, str]] = {}

    centers_matched = 0
    centers_created = 0

    for status_val, source_id, row in center_grants:
        proc = normalize_process_id(row[COL_PROCESS])
        raw_title = row[COL_TITLE_PT].strip() or row[COL_TITLE_EN].strip()
        title = re.sub(r"\s+", " ", raw_title).strip() or f"Centro FAPESP {proc}"
        program = TARGET_MODALITIES[row[COL_MODALITY].strip()]
        host_inst, host_unit = _parse_institution(row[COL_INSTITUTION])
        city = row[COL_CITY].strip()
        start_d = row[COL_START_DATE].strip()
        end_d = row[COL_END_DATE].strip()
        start_y = start_d[:4] if len(start_d) >= 4 else ""
        end_y = end_d[:4] if len(end_d) >= 4 else ""
        pi_name = re.sub(r"\s+", " ", row[COL_PI]).strip()

        cid = title_to_existing.get(_slugify(title)) or proc_to_existing.get(proc)
        if cid and cid in existing_by_id:
            centers_matched += 1
            rec = existing_by_id[cid]
            if cid == "cp2b":
                rec["acronym"] = "CP2b"
            if title and not rec["name"]:
                rec["name"] = title
                if rec["acronym"].startswith("FAPESP "):
                    rec["acronym"] = _extract_acronym(title, proc)
            if not rec["fapesp_process"]:
                rec["fapesp_process"] = proc
            elif proc not in _split_processes(rec["fapesp_process"]):
                # Corrige processos truncados ou duplicados no portal (ex.: 2024/0109-7 e CIRUE)
                if cid in {"ccd_crescimento_urbano", "cirue"}:
                    rec["fapesp_process"] = proc
                else:
                    rec["fapesp_process"] = f"{rec['fapesp_process']}; {proc}"
            elif cid == "cirue" and rec["fapesp_process"] != proc:
                rec["fapesp_process"] = proc

            # Se o centro tiver processo ativo e concluído, prioriza o ativo para vigência/status.
            if status_val == "active" or rec["status"] in {"", "unknown", "planned"}:
                if start_d:
                    rec["start_date"] = start_d
                    rec["start_year"] = start_y
                if end_d:
                    rec["end_date"] = end_d
                    rec["end_year"] = end_y
                rec["status"] = status_val
            if pi_name:
                rec["coordinator"] = pi_name
            if city and not rec["city"]:
                rec["city"] = city
            if host_inst and not rec["host_institution"]:
                rec["host_institution"] = host_inst
            if host_unit and not rec["host_unit"]:
                rec["host_unit"] = host_unit
            rec["source_id"] = source_id
            rec["confidence"] = "confirmed"
        else:
            acronym = _extract_acronym(title, proc)
            base_slug = _slugify(acronym)
            if not base_slug or base_slug.startswith("fapesp_"):
                base_slug = f"bv_{_slugify(proc)}"
            cid = base_slug
            if cid in used_ids:
                cid = f"{base_slug}_{_slugify(proc)}"
            used_ids.add(cid)
            proc_to_existing[proc] = cid
            centers_created += 1

            subjects_preview = "; ".join(
                s.strip() for s in row[COL_SUBJECTS].split(":") if s.strip()
            )
            area_parts = [p for p in [row[COL_GRAND_AREA].strip(), row[COL_AREA].strip()] if p]
            summary_bits = []
            if subjects_preview:
                summary_bits.append(f"Assuntos BV FAPESP: {subjects_preview}.")
            if area_parts:
                summary_bits.append(f"Área: {' / '.join(area_parts)}.")

            existing_by_id[cid] = {
                "center_id": cid,
                "acronym": acronym,
                "name": title,
                "program": program,
                "host_institution": host_inst,
                "host_unit": host_unit,
                "city": city,
                "start_date": start_d,
                "end_date": end_d,
                "start_year": start_y,
                "end_year": end_y,
                "call_year": "",
                "status": status_val,
                "fapesp_process": proc,
                "url": "",
                "coordinator": pi_name,
                "summary": " ".join(summary_bits),
                "territorial_scope": "",
                "source_id": source_id,
                "confidence": "confirmed",
            }

        process_to_center_id[proc] = cid
        center_dates[cid] = (start_d, end_d)
        for child_proc in _split_processes(row[COL_LINKED]):
            linked_child_to_centers[child_proc].add(cid)

        # Temas oficiais (Assuntos)
        for subj in row[COL_SUBJECTS].split(":"):
            label = re.sub(r"\s+", " ", subj).strip()
            if not label:
                continue
            tid = f"bv_{_slugify(label)}"
            if not tid or tid == "bv_":
                continue
            new_themes[tid] = {
                "theme_id": tid,
                "label": label,
                "parent_id": "",
                "source_id": source_id,
                "confidence": "confirmed",
            }
            new_center_themes[(cid, tid)] = {
                "center_id": cid,
                "theme_id": tid,
                "weight": "1.0",
                "source_id": source_id,
                "confidence": "confirmed",
            }

        # Pesquisadores públicos (responsável, principais atuais/últimos/anteriores, associados)
        role_batches = [
            (pi_name, "pesquisador_responsavel", "single"),
            (row[COL_PRINCIPAL_ATUAIS], "pesquisador_principal", "comma"),
            (row[COL_PRINCIPAL_ULTIMOS], "pesquisador_principal", "comma"),
            (row[COL_PRINCIPAL_ANTERIORES], "pesquisador_principal_anterior", "comma"),
            (row[COL_ASSOCIATED], "pesquisador_associado", "dash"),
        ]
        for raw_names, role_name, mode in role_batches:
            names = [raw_names] if (mode == "single" and raw_names) else _split_names(
                raw_names, sep_hint=mode
            )
            for pname in names:
                pid = _slugify(pname)
                if not pid:
                    continue
                if pid not in new_people:
                    new_people[pid] = {
                        "person_id": pid,
                        "name": pname,
                        "orcid": "",
                        "lattes_id": "",
                        "openalex_id": "",
                        "source_id": source_id,
                        "confidence": "confirmed",
                    }
                new_center_people[(cid, pid, role_name)] = {
                    "center_id": cid,
                    "person_id": pid,
                    "role": role_name,
                    "start": start_d,
                    "end": end_d,
                    "source_id": source_id,
                    "confidence": "confirmed",
                }

        # Município sede em SP (quando reconhecido com código IBGE)
        if city:
            city_key = _slugify(city)
            if city_key in city_lookup:
                ibge_code, canonical_city = city_lookup[city_key]
                new_munis[ibge_code] = {
                    "ibge_code": ibge_code,
                    "name": canonical_city,
                    "source_id": "src_ibge_codigos",
                    "confidence": "confirmed",
                }
                new_territories[(cid, ibge_code, "sede")] = {
                    "center_id": cid,
                    "ibge_code": ibge_code,
                    "activity_type": "sede",
                    "evidence": f"Cidade-sede oficial na BV FAPESP ({proc})",
                    "source_id": source_id,
                    "confidence": "confirmed",
                }

    # Portfólio de bolsas e auxílios vinculados por centro
    portfolio: dict[str, dict[str, int]] = defaultdict(
        lambda: {
            "linked_fellowships_active": 0,
            "linked_fellowships_ended": 0,
            "linked_subgrants_active": 0,
            "linked_subgrants_ended": 0,
        }
    )

    for sub_key, status_val in [("auxilios_andamento", "active"), ("auxilios_concluidos", "ended")]:
        if sub_key not in available_files:
            continue
        fpath, _, _ = available_files[sub_key]
        field = "linked_subgrants_active" if status_val == "active" else "linked_subgrants_ended"
        for row in _iter_bv_rows(fpath):
            proc = normalize_process_id(row[COL_PROCESS])
            if proc in process_to_center_id:
                continue
            matched = set(linked_child_to_centers.get(proc, set()))
            for vp in _split_processes(row[COL_LINKED]):
                if vp in process_to_center_id:
                    matched.add(process_to_center_id[vp])
            for cid in matched:
                portfolio[cid][field] += 1

    for bol_key, status_val in [("bolsas_andamento", "active"), ("bolsas_concluidas", "ended")]:
        if bol_key not in available_files:
            continue
        fpath, source_id, _ = available_files[bol_key]
        field = (
            "linked_fellowships_active" if status_val == "active" else "linked_fellowships_ended"
        )
        for row in _iter_bv_rows(fpath):
            proc = normalize_process_id(row[COL_PROCESS])
            matched = set(linked_child_to_centers.get(proc, set()))
            for vp in _split_processes(row[COL_LINKED]):
                if vp in process_to_center_id:
                    matched.add(process_to_center_id[vp])
            if not matched:
                continue
            for cid in matched:
                portfolio[cid][field] += 1
            if include_fellows:
                start_d = row[COL_START_DATE].strip()
                end_d = row[COL_END_DATE].strip()
                for raw_name, role_name in [
                    (row[COL_BENEFICIARY], "bolsista"),
                    (row[COL_PI], "supervisor_bolsa"),
                ]:
                    pname = re.sub(r"\s+", " ", raw_name).strip()
                    pid = _slugify(pname)
                    if not pid:
                        continue
                    if pid not in new_people:
                        new_people[pid] = {
                            "person_id": pid,
                            "name": pname,
                            "orcid": "",
                            "lattes_id": "",
                            "openalex_id": "",
                            "source_id": source_id,
                            "confidence": "confirmed",
                        }
                    for cid in matched:
                        new_center_people[(cid, pid, role_name)] = {
                            "center_id": cid,
                            "person_id": pid,
                            "role": role_name,
                            "start": start_d,
                            "end": end_d,
                            "source_id": source_id,
                            "confidence": "confirmed",
                        }

    # Grava tabelas curadas preservando registros existentes não cobertos pela BV FAPESP
    out_centers = pd.DataFrame(list(existing_by_id.values()), columns=centers_cols)
    _write_table(out_centers, cfg.tables_dir / "centers.csv", centers_cols)

    existing_themes = _read_table(cfg.tables_dir / "themes.csv", themes_cols)
    merged_themes = pd.concat(
        [existing_themes, pd.DataFrame(list(new_themes.values()), columns=themes_cols)],
        ignore_index=True,
    ).drop_duplicates(subset=["theme_id"], keep="first")
    _write_table(merged_themes, cfg.tables_dir / "themes.csv", themes_cols)

    existing_ct = _read_table(cfg.tables_dir / "center_themes.csv", ct_cols)
    merged_ct = pd.concat(
        [existing_ct, pd.DataFrame(list(new_center_themes.values()), columns=ct_cols)],
        ignore_index=True,
    ).drop_duplicates(subset=["center_id", "theme_id"], keep="first")
    _write_table(merged_ct, cfg.tables_dir / "center_themes.csv", ct_cols)

    existing_people = _read_table(cfg.tables_dir / "people.csv", people_cols)
    merged_people = pd.concat(
        [existing_people, pd.DataFrame(list(new_people.values()), columns=people_cols)],
        ignore_index=True,
    ).drop_duplicates(subset=["person_id"], keep="first")
    _write_table(merged_people, cfg.tables_dir / "people.csv", people_cols)

    existing_cp = _read_table(cfg.tables_dir / "center_people.csv", cp_cols)
    merged_cp = pd.concat(
        [existing_cp, pd.DataFrame(list(new_center_people.values()), columns=cp_cols)],
        ignore_index=True,
    ).drop_duplicates(subset=["center_id", "person_id", "role"], keep="last")
    _write_table(merged_cp, cfg.tables_dir / "center_people.csv", cp_cols)

    existing_munis = _read_table(cfg.tables_dir / "municipalities.csv", muni_cols)
    merged_munis = pd.concat(
        [existing_munis, pd.DataFrame(list(new_munis.values()), columns=muni_cols)],
        ignore_index=True,
    ).drop_duplicates(subset=["ibge_code"], keep="first")
    _write_table(merged_munis, cfg.tables_dir / "municipalities.csv", muni_cols)

    existing_terr = _read_table(cfg.tables_dir / "center_territories.csv", terr_cols)
    merged_terr = pd.concat(
        [existing_terr, pd.DataFrame(list(new_territories.values()), columns=terr_cols)],
        ignore_index=True,
    ).drop_duplicates(subset=["center_id", "ibge_code", "activity_type"], keep="last")
    _write_table(merged_terr, cfg.tables_dir / "center_territories.csv", terr_cols)

    # Grava resumo derivado de portfólio por centro
    researcher_counts: dict[str, set[str]] = defaultdict(set)
    for _, row in merged_cp.iterrows():
        researcher_counts[row["center_id"]].add(row["person_id"])

    portfolio_rows = []
    for cid, rec in sorted(existing_by_id.items()):
        p_stats = portfolio[cid]
        portfolio_rows.append(
            {
                "center_id": cid,
                "acronym": rec["acronym"],
                "program": rec["program"],
                "fapesp_process": rec["fapesp_process"],
                "linked_fellowships_active": p_stats["linked_fellowships_active"],
                "linked_fellowships_ended": p_stats["linked_fellowships_ended"],
                "linked_subgrants_active": p_stats["linked_subgrants_active"],
                "linked_subgrants_ended": p_stats["linked_subgrants_ended"],
                "total_researchers": len(researcher_counts[cid]),
            }
        )
    cfg.derived_dir.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(portfolio_rows).to_csv(
        cfg.derived_dir / "bv_center_portfolio.csv", index=False, lineterminator="\n"
    )

    return {
        "files_processed": sorted(available_files.keys()),
        "centers_matched": centers_matched,
        "centers_created": centers_created,
        "total_centers": len(out_centers),
        "themes_total": len(merged_themes),
        "center_themes_total": len(merged_ct),
        "people_total": len(merged_people),
        "center_people_total": len(merged_cp),
        "linked_fellowships_total": sum(
            p["linked_fellowships_active"] + p["linked_fellowships_ended"]
            for p in portfolio.values()
        ),
        "linked_subgrants_total": sum(
            p["linked_subgrants_active"] + p["linked_subgrants_ended"]
            for p in portfolio.values()
        ),
    }


def collect_bv_fapesp(paths: Paths | None = None) -> dict[str, Any]:
    """Compatibilidade com `nexus collect bv-fapesp`: importa dumps locais em data/raw/bv_fapesp."""
    return import_bv_fapesp(paths=paths)
