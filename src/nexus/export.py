"""Exportação de arquivos JSON leves para o site estático em viz/data/."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from nexus.config import SP_MUNICIPALITY_COORDS, Paths


def _read_table(path: Path) -> pd.DataFrame:
    if not path.exists():
        return pd.DataFrame()
    return pd.read_csv(path, dtype=str).fillna("")


def _read_derived(path: Path) -> pd.DataFrame:
    if not path.exists():
        return pd.DataFrame()
    return pd.read_csv(path).fillna("")


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def export_all(paths: Paths | None = None) -> dict[str, Path]:
    """Gera summary.json, centers.json, matrix.json, network.json e map.json em viz/data/."""
    cfg = paths or Paths.from_root()
    tables = {
        name: _read_table(cfg.tables_dir / f"{name}.csv")
        for name in [
            "centers",
            "public_partners",
            "center_partners",
            "public_problems",
            "center_problems",
            "themes",
            "center_themes",
            "municipalities",
            "center_territories",
            "people",
            "center_people",
            "outputs",
            "output_centers",
            "joint_projects",
            "sources",
        ]
    }

    centers_df = tables["centers"]
    partners_df = tables["public_partners"]
    center_partners_df = tables["center_partners"]
    problems_df = tables["public_problems"]
    center_problems_df = tables["center_problems"]
    themes_df = tables["themes"]
    center_themes_df = tables["center_themes"]
    muni_df = tables["municipalities"]
    territories_df = tables["center_territories"]

    partners_lookup = (
        partners_df.set_index("partner_id").to_dict("index") if not partners_df.empty else {}
    )
    problems_lookup = (
        problems_df.set_index("problem_id").to_dict("index") if not problems_df.empty else {}
    )
    themes_lookup = themes_df.set_index("theme_id").to_dict("index") if not themes_df.empty else {}
    muni_lookup = muni_df.set_index("ibge_code").to_dict("index") if not muni_df.empty else {}
    centers_lookup = (
        centers_df.set_index("center_id").to_dict("index") if not centers_df.empty else {}
    )

    # 1. centers.json
    centers_records: list[dict[str, Any]] = []
    for _, row in centers_df.iterrows():
        cid = row["center_id"]
        c_partners = (
            center_partners_df[center_partners_df["center_id"] == cid]
            if not center_partners_df.empty
            else pd.DataFrame()
        )
        c_problems = (
            center_problems_df[center_problems_df["center_id"] == cid]
            if not center_problems_df.empty
            else pd.DataFrame()
        )
        c_themes = (
            center_themes_df[center_themes_df["center_id"] == cid]
            if not center_themes_df.empty
            else pd.DataFrame()
        )
        c_terr = (
            territories_df[territories_df["center_id"] == cid]
            if not territories_df.empty
            else pd.DataFrame()
        )

        record = row.to_dict()
        record["partners"] = [
            {
                "partner_id": p["partner_id"],
                "acronym": partners_lookup.get(p["partner_id"], {}).get("acronym", p["partner_id"]),
                "name": partners_lookup.get(p["partner_id"], {}).get("name", p["partner_id"]),
                "role": p["role"],
                "evidence": p["evidence"],
                "confidence": p["confidence"],
            }
            for _, p in c_partners.iterrows()
        ]
        record["problems"] = [
            {
                "problem_id": pr["problem_id"],
                "label": problems_lookup.get(pr["problem_id"], {}).get("label", pr["problem_id"]),
                "domain": problems_lookup.get(pr["problem_id"], {}).get("domain", ""),
                "sdg": problems_lookup.get(pr["problem_id"], {}).get("sdg", ""),
                "evidence": pr["evidence"],
                "confidence": pr["confidence"],
            }
            for _, pr in c_problems.iterrows()
        ]
        record["themes"] = [
            {
                "theme_id": th["theme_id"],
                "label": themes_lookup.get(th["theme_id"], {}).get("label", th["theme_id"]),
                "weight": float(th["weight"]) if th["weight"] != "" else 1.0,
            }
            for _, th in c_themes.iterrows()
        ]
        record["territories"] = [
            {
                "ibge_code": tr["ibge_code"],
                "name": muni_lookup.get(tr["ibge_code"], {}).get("name", tr["ibge_code"]),
                "activity_type": tr["activity_type"],
            }
            for _, tr in c_terr.iterrows()
        ]
        centers_records.append(record)

    # 2. matrix.json (secretaria/parceiro x centro x problema público)
    matrix_cells: list[dict[str, Any]] = []
    for _, cp in center_partners_df.iterrows():
        cid = cp["center_id"]
        pid = cp["partner_id"]
        c_info = centers_lookup.get(cid, {})
        p_info = partners_lookup.get(pid, {})
        c_probs = (
            center_problems_df[center_problems_df["center_id"] == cid]
            if not center_problems_df.empty
            else pd.DataFrame()
        )
        probs_list = [
            {
                "problem_id": pr["problem_id"],
                "label": problems_lookup.get(pr["problem_id"], {}).get("label", pr["problem_id"]),
                "domain": problems_lookup.get(pr["problem_id"], {}).get("domain", ""),
                "sdg": problems_lookup.get(pr["problem_id"], {}).get("sdg", ""),
            }
            for _, pr in c_probs.iterrows()
        ]
        matrix_cells.append(
            {
                "center_id": cid,
                "center_acronym": c_info.get("acronym", cid),
                "center_name": c_info.get("name", cid),
                "program": c_info.get("program", "other"),
                "partner_id": pid,
                "partner_acronym": p_info.get("acronym", pid),
                "partner_name": p_info.get("name", pid),
                "partner_type": p_info.get("type", ""),
                "role": cp["role"],
                "evidence": cp["evidence"],
                "confidence": cp["confidence"],
                "problems": probs_list,
            }
        )

    linked_cids = (
        set(center_partners_df["center_id"].tolist()) if not center_partners_df.empty else set()
    )
    linked_pids = (
        set(center_partners_df["partner_id"].tolist()) if not center_partners_df.empty else set()
    )
    matrix_partners_df = (
        partners_df[partners_df["partner_id"].isin(linked_pids)]
        if not partners_df.empty
        else partners_df
    )
    matrix_centers_df = (
        centers_df[centers_df["center_id"].isin(linked_cids)]
        if not centers_df.empty
        else centers_df
    )

    matrix_payload = {
        "partners": matrix_partners_df.to_dict("records"),
        "centers": [
            {
                "center_id": r["center_id"],
                "acronym": r["acronym"],
                "name": r["name"],
                "program": r["program"],
                "host_unit": r["host_unit"],
                "confidence": r["confidence"],
            }
            for _, r in matrix_centers_df.iterrows()
        ],
        "problems": problems_df.to_dict("records"),
        "cells": matrix_cells,
    }

    # 3. network.json (mantém todas as arestas reais e filtra ruído mínimo em potencial/lacunas)
    edges_pot = _read_derived(cfg.derived_dir / "edges_potential.csv")
    edges_real = _read_derived(cfg.derived_dir / "edges_real.csv")
    edges_gap = _read_derived(cfg.derived_dir / "edges_gap.csv")

    nipe_ids = {"cp2b", "cep", "cepil", "cpplei", "cpten"}

    def _trim_edges(
        df: pd.DataFrame,
        score_col: str,
        min_score: float = 0.05,
        limit: int = 1500,
    ) -> list[dict[str, Any]]:
        if df.empty or score_col not in df.columns:
            return []
        work = df.copy()
        work["_score"] = pd.to_numeric(work[score_col], errors="coerce").fillna(0.0)
        is_nipe = work["source"].isin(nipe_ids) | work["target"].isin(nipe_ids)
        filtered = work[(work["_score"] >= min_score) | is_nipe].sort_values(
            "_score", ascending=False
        )
        if len(filtered) > limit:
            top = filtered.head(limit)
            nipe_extra = filtered[is_nipe]
            filtered = pd.concat([top, nipe_extra]).drop_duplicates(subset=["source", "target"])
        return filtered.drop(columns=["_score"]).to_dict("records")

    nodes_payload = [
        {
            "id": r["center_id"],
            "acronym": r["acronym"],
            "name": r["name"],
            "program": r["program"],
            "host_institution": r["host_institution"],
            "host_unit": r["host_unit"],
            "status": r["status"],
            "confidence": r["confidence"],
        }
        for _, r in centers_df.iterrows()
    ]
    network_payload = {
        "nodes": nodes_payload,
        "potential": _trim_edges(edges_pot, "weight"),
        "real": edges_real.to_dict("records") if not edges_real.empty else [],
        "gap": _trim_edges(edges_gap, "gap_score"),
    }

    # 4. map.json (GeoJSON WGS84)
    features: list[dict[str, Any]] = []
    if not muni_df.empty:
        for _, muni in muni_df.iterrows():
            code = muni["ibge_code"]
            coords = SP_MUNICIPALITY_COORDS.get(code)
            if coords is None:
                continue
            m_terr = (
                territories_df[territories_df["ibge_code"] == code]
                if not territories_df.empty
                else pd.DataFrame()
            )
            center_ids = sorted(m_terr["center_id"].unique().tolist()) if not m_terr.empty else []
            acting_centers = [
                {
                    "center_id": cid,
                    "acronym": centers_lookup.get(cid, {}).get("acronym", cid),
                    "program": centers_lookup.get(cid, {}).get("program", "other"),
                    "activity_types": sorted(
                        m_terr[m_terr["center_id"] == cid]["activity_type"].unique().tolist()
                    ),
                    "confidence": centers_lookup.get(cid, {}).get("confidence", "to_verify"),
                }
                for cid in center_ids
            ]
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "ibge_code": code,
                        "name": muni["name"],
                        "center_count": len(acting_centers),
                        "centers": acting_centers,
                        "confidence": muni["confidence"],
                    },
                    "geometry": {
                        "type": "Point",
                        "coordinates": [coords[0], coords[1]],
                    },
                }
            )
    map_payload = {"type": "FeatureCollection", "features": features}

    # 5. summary.json
    by_program = centers_df["program"].value_counts().to_dict() if not centers_df.empty else {}
    by_confidence = (
        centers_df["confidence"].value_counts().to_dict() if not centers_df.empty else {}
    )
    priority_gaps = (
        int(edges_gap["is_priority_gap"].astype(str).str.lower().isin(["true", "1"]).sum())
        if not edges_gap.empty and "is_priority_gap" in edges_gap.columns
        else 0
    )
    summary_payload = {
        "generated_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "has_unverified_records": any(
            not df.empty and "confidence" in df.columns and (df["confidence"] == "to_verify").any()
            for df in tables.values()
        ),
        "counts": {
            "centers": int(len(centers_df)),
            "public_partners": int(len(partners_df)),
            "public_problems": int(len(problems_df)),
            "themes": int(len(themes_df)),
            "municipalities": int(len(muni_df)),
            "people": int(len(tables["people"])),
            "outputs": int(len(tables["outputs"])),
            "joint_projects": int(len(tables["joint_projects"])),
            "potential_edges": int(len(edges_pot)),
            "real_edges": int(len(edges_real)),
            "gap_edges": int(len(edges_gap)),
            "priority_gap_edges": priority_gaps,
        },
        "by_program": by_program,
        "by_confidence": by_confidence,
    }

    written = {
        "summary": cfg.viz_data_dir / "summary.json",
        "centers": cfg.viz_data_dir / "centers.json",
        "matrix": cfg.viz_data_dir / "matrix.json",
        "network": cfg.viz_data_dir / "network.json",
        "map": cfg.viz_data_dir / "map.json",
    }
    _write_json(written["summary"], summary_payload)
    _write_json(written["centers"], centers_records)
    _write_json(written["matrix"], matrix_payload)
    _write_json(written["network"], network_payload)
    _write_json(written["map"], map_payload)
    return written
