"""Exportação de arquivos JSON leves para o atlas visual estático em viz/data/."""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from nexus.config import SP_MUNICIPALITY_COORDS, Paths

ROLE_PRIORITY = {
    "demandante": 0,
    "co-financiador": 1,
    "parceiro": 2,
    "a classificar": 3,
}
NIPE_CENTER_IDS = {"cp2b", "cep", "cepil", "cpplei", "cpten"}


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


def _safe_int(value: Any, default: int = 0) -> int:
    try:
        text = str(value).strip()
        if not text:
            return default
        return int(float(text))
    except (TypeError, ValueError):
        return default


def _resolve_root_partner_id(
    partner_id: str,
    partners_lookup: dict[str, dict[str, Any]],
) -> str:
    seen: set[str] = set()
    cur = partner_id
    while cur and cur not in seen:
        seen.add(cur)
        parent = str(partners_lookup.get(cur, {}).get("parent_id", "")).strip()
        if not parent or parent not in partners_lookup:
            return cur
        cur = parent
    return partner_id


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
    is_nipe = work["source"].isin(NIPE_CENTER_IDS) | work["target"].isin(NIPE_CENTER_IDS)
    filtered = work[(work["_score"] >= min_score) | is_nipe].sort_values(
        "_score", ascending=False
    )
    if len(filtered) > limit:
        top = filtered.head(limit)
        nipe_extra = filtered[is_nipe.loc[filtered.index]]
        filtered = pd.concat([top, nipe_extra]).drop_duplicates(subset=["source", "target"])
    return filtered.drop(columns=["_score"]).to_dict("records")


def _build_neighbor_maps(
    edges_real: pd.DataFrame,
    edges_gap: pd.DataFrame,
    centers_lookup: dict[str, dict[str, Any]],
) -> tuple[dict[str, list[dict[str, Any]]], dict[str, list[dict[str, Any]]]]:
    real_neighbors: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if not edges_real.empty:
        for _, row in edges_real.iterrows():
            u = str(row["source"])
            v = str(row["target"])
            shared_p = _safe_int(row.get("shared_people", 0))
            coauth = _safe_int(row.get("coauthored_outputs", 0))
            joint = _safe_int(row.get("joint_projects", 0))
            weight = float(row.get("weight", 0.0))
            for a, b in [(u, v), (v, u)]:
                info = centers_lookup.get(b, {})
                real_neighbors[a].append(
                    {
                        "center_id": b,
                        "acronym": info.get("acronym", b),
                        "program": info.get("program", "other"),
                        "weight": round(weight, 4),
                        "shared_people": shared_p,
                        "coauthored_outputs": coauth,
                        "joint_projects": joint,
                    }
                )
        for cid in real_neighbors:
            real_neighbors[cid].sort(
                key=lambda x: (-x["shared_people"], -x["weight"], x["acronym"])
            )
            real_neighbors[cid] = real_neighbors[cid][:8]

    gap_neighbors: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if not edges_gap.empty:
        for _, row in edges_gap.iterrows():
            u = str(row["source"])
            v = str(row["target"])
            gap_score = float(row.get("gap_score", 0.0))
            pot_w = float(row.get("potential_weight", 0.0))
            real_w = float(row.get("real_weight", 0.0))
            if gap_score <= 0:
                continue
            for a, b in [(u, v), (v, u)]:
                info = centers_lookup.get(b, {})
                gap_neighbors[a].append(
                    {
                        "center_id": b,
                        "acronym": info.get("acronym", b),
                        "program": info.get("program", "other"),
                        "gap_score": round(gap_score, 4),
                        "potential_weight": round(pot_w, 4),
                        "real_weight": round(real_w, 4),
                        "shared_themes": str(row.get("shared_themes", "")),
                        "shared_partners": str(row.get("shared_partners", "")),
                    }
                )
        for cid in gap_neighbors:
            gap_neighbors[cid].sort(key=lambda x: (-x["gap_score"], x["acronym"]))
            gap_neighbors[cid] = gap_neighbors[cid][:8]

    return real_neighbors, gap_neighbors


def _build_outputs_by_center(
    outputs_df: pd.DataFrame, output_centers_df: pd.DataFrame
) -> dict[str, list[dict[str, Any]]]:
    """Entregas de cada centro, do ano mais recente ao mais antigo e por título."""
    by_center: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if outputs_df.empty or output_centers_df.empty:
        return by_center
    lookup = outputs_df.set_index("output_id").to_dict("index")
    for _, link in output_centers_df.iterrows():
        out = lookup.get(link["output_id"])
        if out is None:
            continue
        year = _safe_int(out.get("year", ""), default=0)
        entry = {
            "output_id": link["output_id"],
            "title": out.get("title", ""),
            "type": out.get("type", ""),
            "year": year or None,
            "confidence": out.get("confidence", ""),
        }
        items = by_center[str(link["center_id"])]
        if not any(item["output_id"] == entry["output_id"] for item in items):
            items.append(entry)
    for items in by_center.values():
        items.sort(key=lambda item: (-(item["year"] or 0), item["title"]))
    return by_center


def export_all(paths: Paths | None = None) -> dict[str, Path]:
    """Gera summary, centers, matrix, network, map, timeline e themes em viz/data/."""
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

    edges_pot = _read_derived(cfg.derived_dir / "edges_potential.csv")
    edges_real = _read_derived(cfg.derived_dir / "edges_real.csv")
    edges_gap = _read_derived(cfg.derived_dir / "edges_gap.csv")
    portfolio_df = _read_derived(cfg.derived_dir / "bv_center_portfolio.csv")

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

    root_map: dict[str, str] = {
        pid: _resolve_root_partner_id(pid, partners_lookup) for pid in partners_lookup
    }

    portfolio_lookup: dict[str, dict[str, int]] = {}
    if not portfolio_df.empty and "center_id" in portfolio_df.columns:
        for _, row in portfolio_df.iterrows():
            portfolio_lookup[str(row["center_id"])] = {
                "total_researchers": _safe_int(row.get("total_researchers", 0)),
                "linked_fellowships_active": _safe_int(row.get("linked_fellowships_active", 0)),
                "linked_fellowships_ended": _safe_int(row.get("linked_fellowships_ended", 0)),
                "linked_subgrants_active": _safe_int(row.get("linked_subgrants_active", 0)),
                "linked_subgrants_ended": _safe_int(row.get("linked_subgrants_ended", 0)),
            }

    # Contagem de pesquisadores por centro via center_people caso portfolio_df não exista
    people_by_center: dict[str, set[str]] = defaultdict(set)
    if not tables["center_people"].empty:
        for _, row in tables["center_people"].iterrows():
            people_by_center[str(row["center_id"])].add(str(row["person_id"]))

    outputs_by_center = _build_outputs_by_center(tables["outputs"], tables["output_centers"])

    real_neighbors, gap_neighbors = _build_neighbor_maps(edges_real, edges_gap, centers_lookup)
    real_degree: Counter[str] = Counter()
    if not edges_real.empty:
        for _, row in edges_real.iterrows():
            real_degree[str(row["source"])] += 1
            real_degree[str(row["target"])] += 1

    # 1. centers.json
    centers_records: list[dict[str, Any]] = []
    center_roots_map: dict[str, list[dict[str, str]]] = {}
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
        partners_list = []
        roots_seen: dict[str, dict[str, str]] = {}
        for _, p in c_partners.iterrows():
            pid = p["partner_id"]
            p_info = partners_lookup.get(pid, {})
            root_id = root_map.get(pid, pid)
            r_info = partners_lookup.get(root_id, p_info)
            root_acr = r_info.get("acronym") or r_info.get("name") or root_id
            roots_seen[root_id] = {
                "partner_id": root_id,
                "acronym": root_acr,
                "name": r_info.get("name", root_acr),
            }
            partners_list.append(
                {
                    "partner_id": pid,
                    "root_partner_id": root_id,
                    "root_acronym": root_acr,
                    "acronym": p_info.get("acronym") or p_info.get("name") or pid,
                    "name": p_info.get("name", pid),
                    "role": p["role"],
                    "evidence": p["evidence"],
                    "confidence": p["confidence"],
                }
            )
        record["partners"] = partners_list
        root_list = sorted(roots_seen.values(), key=lambda x: x["acronym"])
        record["root_secretariats"] = root_list
        center_roots_map[cid] = root_list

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
        record["outputs"] = outputs_by_center.get(cid, [])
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
        p_stats = portfolio_lookup.get(
            cid,
            {
                "total_researchers": len(people_by_center.get(cid, set())),
                "linked_fellowships_active": 0,
                "linked_fellowships_ended": 0,
                "linked_subgrants_active": 0,
                "linked_subgrants_ended": 0,
            },
        )
        record["portfolio"] = p_stats
        record["real_degree"] = int(real_degree.get(cid, 0))
        record["top_real_neighbors"] = real_neighbors.get(cid, [])
        record["top_gap_neighbors"] = gap_neighbors.get(cid, [])
        centers_records.append(record)

    # 2. matrix.json (secretaria/parceiro x centro x problema público, individual e agrupado)
    matrix_cells: list[dict[str, Any]] = []
    grouped_bucket: dict[tuple[str, str], dict[str, Any]] = {}

    for _, cp in center_partners_df.iterrows():
        cid = cp["center_id"]
        pid = cp["partner_id"]
        c_info = centers_lookup.get(cid, {})
        p_info = partners_lookup.get(pid, {})
        root_id = root_map.get(pid, pid)
        r_info = partners_lookup.get(root_id, p_info)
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
        cell = {
            "center_id": cid,
            "center_acronym": c_info.get("acronym", cid),
            "center_name": c_info.get("name", cid),
            "program": c_info.get("program", "other"),
            "call_year": c_info.get("call_year", ""),
            "partner_id": pid,
            "partner_acronym": p_info.get("acronym") or p_info.get("name") or pid,
            "partner_name": p_info.get("name", pid),
            "partner_type": p_info.get("type", ""),
            "root_partner_id": root_id,
            "root_acronym": r_info.get("acronym") or r_info.get("name") or root_id,
            "role": cp["role"],
            "evidence": cp["evidence"],
            "confidence": cp["confidence"],
            "problems": probs_list,
        }
        matrix_cells.append(cell)

        key = (root_id, cid)
        existing_grp = grouped_bucket.get(key)
        p_label = p_info.get("acronym") or p_info.get("name") or pid
        if existing_grp is None:
            grouped_bucket[key] = {
                "center_id": cid,
                "center_acronym": c_info.get("acronym", cid),
                "center_name": c_info.get("name", cid),
                "program": c_info.get("program", "other"),
                "call_year": c_info.get("call_year", ""),
                "partner_id": root_id,
                "partner_acronym": r_info.get("acronym") or r_info.get("name") or root_id,
                "partner_name": r_info.get("name", root_id),
                "partner_type": r_info.get("type", ""),
                "role": cp["role"],
                "evidence": cp["evidence"],
                "confidence": cp["confidence"],
                "problems": probs_list,
                "sub_partners": [p_label],
            }
        else:
            if p_label not in existing_grp["sub_partners"]:
                existing_grp["sub_partners"].append(p_label)
            if ROLE_PRIORITY.get(cp["role"], 9) < ROLE_PRIORITY.get(existing_grp["role"], 9):
                existing_grp["role"] = cp["role"]
            if cp["evidence"] and cp["evidence"] not in existing_grp["evidence"]:
                existing_grp["evidence"] = f"{existing_grp['evidence']} | {cp['evidence']}"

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

    # Secretarias-mãe ordenadas por número de centros distintos
    root_center_counts: dict[str, set[str]] = defaultdict(set)
    for _, cid in grouped_bucket:
        root_center_counts[_].add(cid)

    root_partners_list = []
    for root_id, cids_set in sorted(
        root_center_counts.items(), key=lambda item: (-len(item[1]), item[0])
    ):
        r_info = partners_lookup.get(root_id, {})
        root_partners_list.append(
            {
                "partner_id": root_id,
                "acronym": r_info.get("acronym") or r_info.get("name") or root_id,
                "name": r_info.get("name", root_id),
                "type": r_info.get("type", ""),
                "level": r_info.get("level", ""),
                "center_count": len(cids_set),
            }
        )

    matrix_payload = {
        "partners": matrix_partners_df.to_dict("records"),
        "centers": [
            {
                "center_id": r["center_id"],
                "acronym": r["acronym"],
                "name": r["name"],
                "program": r["program"],
                "call_year": r.get("call_year", ""),
                "host_unit": r["host_unit"],
                "confidence": r["confidence"],
            }
            for _, r in matrix_centers_df.iterrows()
        ],
        "problems": problems_df.to_dict("records"),
        "cells": matrix_cells,
        "secretariat_groups": {
            "root_partners": root_partners_list,
            "grouped_cells": list(grouped_bucket.values()),
        },
    }

    # 3. network.json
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
            "total_researchers": portfolio_lookup.get(r["center_id"], {}).get(
                "total_researchers", len(people_by_center.get(r["center_id"], set()))
            ),
            "real_degree": int(real_degree.get(r["center_id"], 0)),
        }
        for _, r in centers_df.iterrows()
    ]
    network_payload = {
        "nodes": nodes_payload,
        "potential": _trim_edges(edges_pot, "weight"),
        "real": edges_real.to_dict("records") if not edges_real.empty else [],
        "gap": _trim_edges(edges_gap, "gap_score"),
    }

    # 4. map.json (GeoJSON WGS84 enriquecido com sedes vs atuação territorial)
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
            sede_ids: set[str] = set()
            atuacao_ids: set[str] = set()
            acting_centers = []
            researchers_sum = 0
            fellowships_sum = 0

            for cid in center_ids:
                acts = sorted(m_terr[m_terr["center_id"] == cid]["activity_type"].unique().tolist())
                if "sede" in acts:
                    sede_ids.add(cid)
                if any(a != "sede" for a in acts):
                    atuacao_ids.add(cid)
                c_info = centers_lookup.get(cid, {})
                p_stats = portfolio_lookup.get(cid, {})
                c_res = p_stats.get("total_researchers", len(people_by_center.get(cid, set())))
                c_fel = p_stats.get("linked_fellowships_active", 0) + p_stats.get(
                    "linked_fellowships_ended", 0
                )
                researchers_sum += c_res
                fellowships_sum += c_fel
                acting_centers.append(
                    {
                        "center_id": cid,
                        "acronym": c_info.get("acronym", cid),
                        "name": c_info.get("name", cid),
                        "program": c_info.get("program", "other"),
                        "activity_types": acts,
                        "coordinator": c_info.get("coordinator", ""),
                        "fapesp_process": c_info.get("fapesp_process", ""),
                        "total_researchers": c_res,
                        "confidence": c_info.get("confidence", "to_verify"),
                    }
                )
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "ibge_code": code,
                        "name": muni["name"],
                        "center_count": len(acting_centers),
                        "sede_count": len(sede_ids),
                        "atuacao_count": len(atuacao_ids),
                        "researchers_sum": researchers_sum,
                        "fellowships_sum": fellowships_sum,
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

    # 5. timeline.json
    timeline_centers: list[dict[str, Any]] = []
    years_present: list[int] = []
    call_year_counts: Counter[str] = Counter()
    for _, r in centers_df.iterrows():
        cid = r["center_id"]
        sy = _safe_int(r.get("start_year", ""))
        ey = _safe_int(r.get("end_year", ""))
        cy = r.get("call_year", "").strip()
        if r.get("program") == "CCD" and cy:
            call_year_counts[cy] += 1
        if sy > 0:
            years_present.append(sy)
        if ey > 0:
            years_present.append(ey)
        p_stats = portfolio_lookup.get(cid, {})
        timeline_centers.append(
            {
                "center_id": cid,
                "acronym": r["acronym"],
                "name": r["name"],
                "program": r["program"],
                "status": r["status"],
                "call_year": _safe_int(cy) if cy else None,
                "start_year": sy if sy > 0 else None,
                "end_year": ey if ey > 0 else None,
                "start_date": r.get("start_date", ""),
                "end_date": r.get("end_date", ""),
                "host_institution": r.get("host_institution", ""),
                "host_unit": r.get("host_unit", ""),
                "city": r.get("city", ""),
                "fapesp_process": r.get("fapesp_process", ""),
                "coordinator": r.get("coordinator", ""),
                "total_researchers": p_stats.get(
                    "total_researchers", len(people_by_center.get(cid, set()))
                ),
                "linked_fellowships": p_stats.get("linked_fellowships_active", 0)
                + p_stats.get("linked_fellowships_ended", 0),
                "confidence": r["confidence"],
            }
        )

    min_yr = min(years_present) if years_present else 2013
    max_yr = max(years_present) if years_present else 2035
    yearly_active = []
    for yr in range(min_yr, max_yr + 1):
        counts_yr = {"CCD": 0, "CEPID": 0, "CPA": 0, "other": 0}
        for tc in timeline_centers:
            s = tc["start_year"] or tc["call_year"]
            e = tc["end_year"] or (s + 5 if s else None)
            if s and e and s <= yr <= e:
                prog = tc["program"] if tc["program"] in counts_yr else "other"
                counts_yr[prog] += 1
        yearly_active.append(
            {
                "year": yr,
                **counts_yr,
                "total": sum(counts_yr.values()),
            }
        )
    ccd_calls = [
        {"call_year": int(k), "count": int(v)}
        for k, v in sorted(call_year_counts.items(), key=lambda x: int(x[0]))
    ]
    timeline_payload = {
        "centers": timeline_centers,
        "yearly_active": yearly_active,
        "ccd_calls": ccd_calls,
    }

    # 6. themes.json
    theme_centers: dict[str, set[str]] = defaultdict(set)
    center_theme_ids: dict[str, list[str]] = defaultdict(list)
    if not center_themes_df.empty:
        for _, row in center_themes_df.iterrows():
            tid = str(row["theme_id"])
            cid = str(row["center_id"])
            theme_centers[tid].add(cid)
            center_theme_ids[cid].append(tid)

    all_themes_list: list[dict[str, Any]] = []
    portal_axes: list[dict[str, Any]] = []
    bv_subjects: list[dict[str, Any]] = []

    for _, th in themes_df.iterrows():
        tid = str(th["theme_id"])
        label = str(th["label"])
        cids = sorted(theme_centers.get(tid, set()))
        by_prog: Counter[str] = Counter()
        sec_counts: Counter[str] = Counter()
        for cid in cids:
            by_prog[centers_lookup.get(cid, {}).get("program", "other")] += 1
            for rt in center_roots_map.get(cid, []):
                sec_counts[rt["acronym"]] += 1

        group = (
            "portal"
            if tid.startswith("ccd_")
            else "bv"
            if tid.startswith("bv_")
            else "curated"
        )
        item = {
            "theme_id": tid,
            "label": label,
            "group": group,
            "center_count": len(cids),
            "by_program": dict(by_prog),
            "secretariat_count": len(sec_counts),
            "secretariats": [
                {"acronym": k, "count": v}
                for k, v in sec_counts.most_common(12)
            ],
            "center_ids": cids,
        }
        all_themes_list.append(item)
        if group == "portal":
            portal_axes.append(item)
        elif group == "bv":
            bv_subjects.append(item)

    portal_axes.sort(key=lambda x: (-x["center_count"], x["label"]))
    bv_subjects.sort(key=lambda x: (-x["center_count"], x["label"]))
    all_themes_list.sort(key=lambda x: (-x["center_count"], x["label"]))

    cooccur: Counter[tuple[str, str]] = Counter()
    for tids in center_theme_ids.values():
        uniq = sorted(set(tids))
        for i in range(len(uniq)):
            for j in range(i + 1, len(uniq)):
                cooccur[(uniq[i], uniq[j])] += 1

    cooccurrence = [
        {
            "source": u,
            "target": v,
            "source_label": themes_lookup.get(u, {}).get("label", u),
            "target_label": themes_lookup.get(v, {}).get("label", v),
            "shared_centers": cnt,
        }
        for (u, v), cnt in cooccur.most_common(80)
    ]
    themes_payload = {
        "portal_axes": portal_axes,
        "bv_subjects": bv_subjects[:45],
        "all_themes": all_themes_list,
        "cooccurrence": cooccurrence,
    }

    # 7. summary.json
    by_program = centers_df["program"].value_counts().to_dict() if not centers_df.empty else {}
    by_confidence = (
        centers_df["confidence"].value_counts().to_dict() if not centers_df.empty else {}
    )
    by_status = centers_df["status"].value_counts().to_dict() if not centers_df.empty else {}
    priority_gaps = (
        int(edges_gap["is_priority_gap"].astype(str).str.lower().isin(["true", "1"]).sum())
        if not edges_gap.empty and "is_priority_gap" in edges_gap.columns
        else 0
    )
    total_fellowships_active = sum(
        p["linked_fellowships_active"] for p in portfolio_lookup.values()
    )
    total_fellowships_ended = sum(
        p["linked_fellowships_ended"] for p in portfolio_lookup.values()
    )
    total_subgrants = sum(
        p["linked_subgrants_active"] + p["linked_subgrants_ended"]
        for p in portfolio_lookup.values()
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
            "root_secretariats": int(len(root_partners_list)),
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
        "portfolio_totals": {
            "researchers": int(len(tables["people"])),
            "fellowships_active": total_fellowships_active,
            "fellowships_ended": total_fellowships_ended,
            "fellowships_total": total_fellowships_active + total_fellowships_ended,
            "subgrants_total": total_subgrants,
        },
        "by_program": by_program,
        "by_confidence": by_confidence,
        "by_status": by_status,
        "ccd_calls": ccd_calls,
        "top_secretariats": root_partners_list[:12],
    }

    written = {
        "summary": cfg.viz_data_dir / "summary.json",
        "centers": cfg.viz_data_dir / "centers.json",
        "matrix": cfg.viz_data_dir / "matrix.json",
        "network": cfg.viz_data_dir / "network.json",
        "map": cfg.viz_data_dir / "map.json",
        "timeline": cfg.viz_data_dir / "timeline.json",
        "themes": cfg.viz_data_dir / "themes.json",
    }
    _write_json(written["summary"], summary_payload)
    _write_json(written["centers"], centers_records)
    _write_json(written["matrix"], matrix_payload)
    _write_json(written["network"], network_payload)
    _write_json(written["map"], map_payload)
    _write_json(written["timeline"], timeline_payload)
    _write_json(written["themes"], themes_payload)
    return written
