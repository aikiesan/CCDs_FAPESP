"""Cálculo das redes derivada potencial, real e de lacunas entre centros FAPESP."""

from __future__ import annotations

import itertools
import math
from pathlib import Path
from typing import Any

import duckdb
import networkx as nx
import pandas as pd

from nexus.config import (
    DEFAULT_POTENTIAL_WEIGHTS,
    GAP_PRIORITY_MAX_REAL,
    GAP_PRIORITY_MIN_POTENTIAL,
    REAL_SATURATION_TAU,
    Paths,
)
from nexus.export import export_all


def jaccard_set(a: set[str], b: set[str]) -> float:
    """Calcula o índice de Jaccard simples entre dois conjuntos."""
    union = a | b
    if not union:
        return 0.0
    return len(a & b) / len(union)


def weighted_jaccard(weights_a: dict[str, float], weights_b: dict[str, float]) -> float:
    """Calcula o índice de Jaccard ponderado entre dois dicionários de pesos não negativos."""
    keys = set(weights_a) | set(weights_b)
    if not keys:
        return 0.0
    numerator = sum(min(weights_a.get(k, 0.0), weights_b.get(k, 0.0)) for k in keys)
    denominator = sum(max(weights_a.get(k, 0.0), weights_b.get(k, 0.0)) for k in keys)
    if denominator <= 0.0:
        return 0.0
    return numerator / denominator


def _load_csv(path: Path) -> pd.DataFrame:
    if not path.exists():
        return pd.DataFrame()
    return pd.read_csv(path, dtype=str).fillna("")


def _parse_center_list(raw: str) -> list[str]:
    return [item.strip() for item in raw.replace(",", ";").split(";") if item.strip()]


def compute_networks(
    paths: Paths | None = None,
    w_theme: float = DEFAULT_POTENTIAL_WEIGHTS["theme"],
    w_territory: float = DEFAULT_POTENTIAL_WEIGHTS["territory"],
    w_partner: float = DEFAULT_POTENTIAL_WEIGHTS["partner"],
    tau_real: float = REAL_SATURATION_TAU,
    min_potential_gap: float = GAP_PRIORITY_MIN_POTENTIAL,
    max_real_gap: float = GAP_PRIORITY_MAX_REAL,
    refresh_exports: bool = True,
    territory_exclude: tuple[str, ...] = ("sede",),
) -> dict[str, pd.DataFrame]:
    """Calcula `edges_potential`, `edges_real` e `edges_gap` e salva em `data/derived/`.

    Vínculos territoriais do tipo `sede` são ignorados por padrão: compartilhar a cidade-sede
    indica co-localização institucional, não atuação sobre o mesmo território.
    """
    cfg = paths or Paths.from_root()
    total_w = w_theme + w_territory + w_partner
    if total_w <= 0:
        raise ValueError("A soma dos pesos de rede potencial deve ser positiva.")
    wt_theme = w_theme / total_w
    wt_territory = w_territory / total_w
    wt_partner = w_partner / total_w

    centers_df = _load_csv(cfg.tables_dir / "centers.csv")
    center_themes_df = _load_csv(cfg.tables_dir / "center_themes.csv")
    center_territories_df = _load_csv(cfg.tables_dir / "center_territories.csv")
    center_partners_df = _load_csv(cfg.tables_dir / "center_partners.csv")
    center_people_df = _load_csv(cfg.tables_dir / "center_people.csv")
    output_centers_df = _load_csv(cfg.tables_dir / "output_centers.csv")
    joint_projects_df = _load_csv(cfg.tables_dir / "joint_projects.csv")

    center_ids = sorted(centers_df["center_id"].tolist()) if not centers_df.empty else []

    theme_map: dict[str, dict[str, float]] = {cid: {} for cid in center_ids}
    for _, row in center_themes_df.iterrows():
        cid = row["center_id"]
        if cid in theme_map:
            theme_map[cid][row["theme_id"]] = float(row["weight"]) if row["weight"] else 1.0

    territory_map: dict[str, set[str]] = {cid: set() for cid in center_ids}
    for _, row in center_territories_df.iterrows():
        cid = row["center_id"]
        if cid in territory_map and row["activity_type"] not in territory_exclude:
            territory_map[cid].add(row["ibge_code"])

    partner_map: dict[str, set[str]] = {cid: set() for cid in center_ids}
    for _, row in center_partners_df.iterrows():
        cid = row["center_id"]
        if cid in partner_map:
            partner_map[cid].add(row["partner_id"])

    people_map: dict[str, set[str]] = {cid: set() for cid in center_ids}
    for _, row in center_people_df.iterrows():
        cid = row["center_id"]
        if cid in people_map:
            people_map[cid].add(row["person_id"])

    outputs_map: dict[str, set[str]] = {cid: set() for cid in center_ids}
    for _, row in output_centers_df.iterrows():
        cid = row["center_id"]
        if cid in outputs_map:
            outputs_map[cid].add(row["output_id"])

    joint_pair_counts: dict[tuple[str, str], int] = {}
    for _, row in joint_projects_df.iterrows():
        involved = sorted(set(_parse_center_list(row["centers"])) & set(center_ids))
        for u, v in itertools.combinations(involved, 2):
            joint_pair_counts[(u, v)] = joint_pair_counts.get((u, v), 0) + 1

    g_potential = nx.Graph()
    g_real = nx.Graph()
    g_potential.add_nodes_from(center_ids)
    g_real.add_nodes_from(center_ids)

    pot_rows: list[dict[str, Any]] = []
    real_rows: list[dict[str, Any]] = []
    gap_rows: list[dict[str, Any]] = []

    for u, v in itertools.combinations(center_ids, 2):
        s_theme = weighted_jaccard(theme_map[u], theme_map[v])
        s_territory = jaccard_set(territory_map[u], territory_map[v])
        s_partner = jaccard_set(partner_map[u], partner_map[v])
        potential_score = wt_theme * s_theme + wt_territory * s_territory + wt_partner * s_partner

        shared_themes = sorted(set(theme_map[u]) & set(theme_map[v]))
        shared_muni = sorted(territory_map[u] & territory_map[v])
        shared_partners = sorted(partner_map[u] & partner_map[v])

        if potential_score > 0.0:
            g_potential.add_edge(u, v, weight=potential_score)
            pot_rows.append(
                {
                    "source": u,
                    "target": v,
                    "weight": round(potential_score, 4),
                    "theme_jaccard": round(s_theme, 4),
                    "territory_jaccard": round(s_territory, 4),
                    "partner_jaccard": round(s_partner, 4),
                    "shared_themes": ";".join(shared_themes),
                    "shared_municipalities": ";".join(shared_muni),
                    "shared_partners": ";".join(shared_partners),
                }
            )

        coauthored = len(outputs_map[u] & outputs_map[v])
        shared_people = len(people_map[u] & people_map[v])
        joint_projects = joint_pair_counts.get((u, v), 0)
        raw_real = coauthored + shared_people + joint_projects
        real_score = 1.0 - math.exp(-raw_real / tau_real) if raw_real > 0 else 0.0

        if raw_real > 0:
            g_real.add_edge(u, v, weight=real_score)
            real_rows.append(
                {
                    "source": u,
                    "target": v,
                    "weight": round(real_score, 4),
                    "coauthored_outputs": coauthored,
                    "shared_people": shared_people,
                    "joint_projects": joint_projects,
                    "raw_count": raw_real,
                }
            )

        gap_score = potential_score * (1.0 - real_score)
        if potential_score > 0.0:
            is_priority = potential_score >= min_potential_gap and real_score <= max_real_gap
            gap_rows.append(
                {
                    "source": u,
                    "target": v,
                    "gap_score": round(gap_score, 4),
                    "potential_weight": round(potential_score, 4),
                    "real_weight": round(real_score, 4),
                    "is_priority_gap": is_priority,
                    "shared_themes": ";".join(shared_themes),
                    "shared_municipalities": ";".join(shared_muni),
                    "shared_partners": ";".join(shared_partners),
                }
            )

    pot_cols = [
        "source",
        "target",
        "weight",
        "theme_jaccard",
        "territory_jaccard",
        "partner_jaccard",
        "shared_themes",
        "shared_municipalities",
        "shared_partners",
    ]
    real_cols = [
        "source",
        "target",
        "weight",
        "coauthored_outputs",
        "shared_people",
        "joint_projects",
        "raw_count",
    ]
    gap_cols = [
        "source",
        "target",
        "gap_score",
        "potential_weight",
        "real_weight",
        "is_priority_gap",
        "shared_themes",
        "shared_municipalities",
        "shared_partners",
    ]

    df_pot = pd.DataFrame(pot_rows, columns=pot_cols)
    df_real = pd.DataFrame(real_rows, columns=real_cols)
    df_gap = pd.DataFrame(gap_rows, columns=gap_cols)
    if not df_gap.empty:
        df_gap = df_gap.sort_values("gap_score", ascending=False).reset_index(drop=True)

    cfg.derived_dir.mkdir(parents=True, exist_ok=True)
    df_pot.to_csv(cfg.derived_dir / "edges_potential.csv", index=False, lineterminator="\n")
    df_real.to_csv(cfg.derived_dir / "edges_real.csv", index=False, lineterminator="\n")
    df_gap.to_csv(cfg.derived_dir / "edges_gap.csv", index=False, lineterminator="\n")

    if cfg.duckdb_path.exists():
        con = duckdb.connect(str(cfg.duckdb_path))
        try:
            con.register("df_pot", df_pot)
            con.register("df_real", df_real)
            con.register("df_gap", df_gap)
            con.execute("CREATE OR REPLACE TABLE edges_potential AS SELECT * FROM df_pot")
            con.execute("CREATE OR REPLACE TABLE edges_real AS SELECT * FROM df_real")
            con.execute("CREATE OR REPLACE TABLE edges_gap AS SELECT * FROM df_gap")
        finally:
            con.close()

    if refresh_exports:
        export_all(cfg)

    return {
        "edges_potential": df_pot,
        "edges_real": df_real,
        "edges_gap": df_gap,
    }
