"""Coletor funcional da API OpenAlex para produções vinculadas a processos FAPESP."""

from __future__ import annotations

import json
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pandas as pd

from nexus.collect.policy import PoliteSession
from nexus.config import FAPESP_OPENALEX_FUNDER_ID, REPO_URL, Paths

OPENALEX_WORKS_URL = "https://api.openalex.org/works"


def build_user_agent(email: str | None = None) -> str:
    """Constrói o cabeçalho User-Agent conforme o polite pool do OpenAlex."""
    resolved = (email if email is not None else os.environ.get("OPENALEX_EMAIL", "")).strip()
    if resolved:
        return f"CCDs_FAPESP/0.1 ({REPO_URL}; mailto:{resolved})"
    return f"CCDs_FAPESP/0.1 ({REPO_URL})"


def _slugify(value: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "_", value).strip("_").lower()


def _normalize_openalex_id(raw_id: str | None) -> str:
    if not raw_id:
        return ""
    return raw_id.rstrip("/").split("/")[-1]


def _normalize_doi(raw_doi: str | None) -> str:
    if not raw_doi:
        return ""
    return raw_doi.replace("https://doi.org/", "").replace("http://doi.org/", "").strip()


def _upsert_csv(path: Path, new_rows: list[dict[str, Any]], key_cols: list[str]) -> int:
    if not new_rows:
        return 0
    existing = pd.read_csv(path, dtype=str).fillna("") if path.exists() else pd.DataFrame()
    incoming = pd.DataFrame(new_rows, dtype=str).fillna("")
    if existing.empty:
        combined = incoming
    else:
        for col in existing.columns:
            if col not in incoming.columns:
                incoming[col] = ""
        combined = pd.concat([existing, incoming[existing.columns]], ignore_index=True)
    combined = combined.drop_duplicates(subset=key_cols, keep="last").reset_index(drop=True)
    combined.to_csv(path, index=False, lineterminator="\n")
    return len(incoming)


def collect_openalex(
    paths: Paths | None = None,
    center_filter: str | None = None,
    dry_run: bool = False,
    email: str | None = None,
    client: httpx.Client | None = None,
    min_delay_seconds: float = 0.25,
) -> dict[str, Any]:
    """Consulta o OpenAlex pelos processos FAPESP cadastrados em centers.csv."""
    cfg = paths or Paths.from_root()
    resolved_email = (email if email is not None else os.environ.get("OPENALEX_EMAIL", "")).strip()
    user_agent = build_user_agent(resolved_email)

    warnings: list[str] = []
    if not resolved_email:
        warnings.append(
            "Variável de ambiente OPENALEX_EMAIL não definida; "
            "requisições não entrarão no polite pool do OpenAlex."
        )

    centers_df = pd.read_csv(cfg.tables_dir / "centers.csv", dtype=str).fillna("")
    if center_filter:
        centers_df = centers_df[centers_df["center_id"] == center_filter]

    targets = centers_df[centers_df["fapesp_process"].str.strip() != ""]
    if targets.empty:
        return {
            "centers_queried": 0,
            "works_found": 0,
            "links_written": 0,
            "warnings": warnings + ["Nenhum centro com fapesp_process preenchido em centers.csv."],
        }

    today = datetime.now(UTC).strftime("%Y-%m-%d")
    sources_rows: list[dict[str, Any]] = []
    output_rows: list[dict[str, Any]] = []
    link_rows: list[dict[str, Any]] = []
    centers_queried = 0

    with PoliteSession(
        raw_dir=cfg.raw_dir,
        manifest_path=cfg.manifest_path,
        user_agent=user_agent,
        min_delay_seconds=min_delay_seconds,
        respect_robots=False,  # API REST pública com polite pool explícito
        client=client,
    ) as session:
        for _, center in targets.iterrows():
            center_id = center["center_id"].strip()
            process_id = center["fapesp_process"].strip()
            centers_queried += 1

            cursor = "*"
            page = 1
            while cursor:
                filter_expr = (
                    f"grants.funder:{FAPESP_OPENALEX_FUNDER_ID},grants.award_id:{process_id}"
                )
                params: dict[str, str] = {
                    "filter": filter_expr,
                    "per-page": "200",
                    "cursor": cursor,
                }
                if resolved_email:
                    params["mailto"] = resolved_email

                if dry_run:
                    cursor = ""
                    continue

                rel_path = f"openalex/{_slugify(center_id)}_{_slugify(process_id)}_p{page}.json"
                raw_bytes, _ = session.fetch_and_cache(
                    OPENALEX_WORKS_URL,
                    rel_path=rel_path,
                    params=params,
                )
                payload = json.loads(raw_bytes.decode("utf-8"))
                results = payload.get("results", [])

                source_id = f"src_openalex_{_slugify(process_id)}"
                sources_rows.append(
                    {
                        "source_id": source_id,
                        "url": f"{OPENALEX_WORKS_URL}?filter={filter_expr}",
                        "title": f"Consulta OpenAlex para processo FAPESP {process_id}",
                        "publisher": "OpenAlex",
                        "retrieved_at": today,
                        "raw_path": rel_path,
                        "notes": "Coleta automatizada via grants.award_id",
                    }
                )

                for work in results:
                    oa_id = _normalize_openalex_id(work.get("id"))
                    if not oa_id:
                        continue
                    output_id = f"oa_{oa_id.lower()}"
                    title = (work.get("display_name") or work.get("title") or "").strip()
                    if not title:
                        title = f"Obra OpenAlex {oa_id}"
                    pub_year = work.get("publication_year")
                    output_rows.append(
                        {
                            "output_id": output_id,
                            "doi": _normalize_doi(work.get("doi")),
                            "openalex_id": oa_id,
                            "title": title,
                            "year": str(pub_year) if pub_year is not None else "",
                            "type": (work.get("type") or "").strip(),
                            "source_id": source_id,
                            "confidence": "probable",
                        }
                    )
                    link_rows.append(
                        {
                            "output_id": output_id,
                            "center_id": center_id,
                            "link_method": "award_id",
                            "source_id": source_id,
                            "confidence": "probable",
                        }
                    )

                next_cursor = (payload.get("meta") or {}).get("next_cursor")
                if not results or not next_cursor:
                    cursor = ""
                else:
                    cursor = str(next_cursor)
                    page += 1

    if not dry_run:
        _upsert_csv(cfg.tables_dir / "sources.csv", sources_rows, ["source_id"])
        _upsert_csv(cfg.tables_dir / "outputs.csv", output_rows, ["output_id"])
        _upsert_csv(
            cfg.tables_dir / "output_centers.csv",
            link_rows,
            ["output_id", "center_id", "link_method"],
        )

    return {
        "centers_queried": centers_queried,
        "works_found": len(output_rows),
        "links_written": len(link_rows),
        "dry_run": dry_run,
        "warnings": warnings,
    }
