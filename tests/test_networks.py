"""Testes unitários para o cálculo de rede potencial, rede real e lacunas."""

from __future__ import annotations

import shutil
from pathlib import Path

import pandas as pd

from nexus.config import Paths
from nexus.networks import compute_networks, jaccard_set, weighted_jaccard


def test_jaccard_helpers() -> None:
    assert jaccard_set({"a", "b"}, {"b", "c"}) == 1 / 3
    assert jaccard_set(set(), set()) == 0.0
    assert weighted_jaccard({"t1": 1.0, "t2": 0.5}, {"t1": 0.5, "t3": 1.0}) == 0.5 / 2.5
    assert weighted_jaccard({}, {}) == 0.0


def test_repo_networks_are_consistent() -> None:
    paths = Paths.from_root()
    tables = compute_networks(paths=paths, refresh_exports=False)
    assert not tables["edges_potential"].empty
    assert not tables["edges_real"].empty
    assert not tables["edges_gap"].empty
    assert (
        tables["edges_gap"]["gap_score"] <= tables["edges_gap"]["potential_weight"] + 1e-9
    ).all()


def test_real_collaboration_reduces_gap_score(tmp_path: Path) -> None:
    src_data = Paths.from_root().data_dir
    tmp_data = tmp_path / "data"
    shutil.copytree(src_data / "tables", tmp_data / "tables")
    shutil.copy2(src_data / "datapackage.json", tmp_data / "datapackage.json")
    (tmp_data / "raw").mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_data / "raw" / "MANIFEST.csv", tmp_data / "raw" / "MANIFEST.csv")

    # Isola a camada real para testar exatamente o efeito de 1 publicação conjunta
    for name in ["center_people", "output_centers", "joint_projects"]:
        df = pd.read_csv(tmp_data / "tables" / f"{name}.csv", dtype=str)
        df.iloc[0:0].to_csv(tmp_data / "tables" / f"{name}.csv", index=False)

    pd.DataFrame(
        [
            {
                "output_id": "oa_w1",
                "doi": "10.1000/test1",
                "openalex_id": "W1",
                "title": "Artigo Conjunto",
                "year": "2025",
                "type": "article",
                "source_id": "src_project_brief",
                "confidence": "probable",
            }
        ]
    ).to_csv(tmp_data / "tables" / "outputs.csv", index=False)
    pd.DataFrame(
        [
            {
                "output_id": "oa_w1",
                "center_id": "cp2b",
                "link_method": "award_id",
                "source_id": "src_project_brief",
                "confidence": "probable",
            },
            {
                "output_id": "oa_w1",
                "center_id": "cepil",
                "link_method": "award_id",
                "source_id": "src_project_brief",
                "confidence": "probable",
            },
        ]
    ).to_csv(tmp_data / "tables" / "output_centers.csv", index=False)

    cfg = Paths.from_root(tmp_path)
    tables = compute_networks(paths=cfg, refresh_exports=False)
    real_df = tables["edges_real"]
    assert len(real_df) == 1
    assert set([real_df.iloc[0]["source"], real_df.iloc[0]["target"]]) == {"cepil", "cp2b"}
    assert real_df.iloc[0]["coauthored_outputs"] == 1
    assert real_df.iloc[0]["weight"] > 0.0

    gap_pair = tables["edges_gap"][
        (tables["edges_gap"]["source"] == "cepil") & (tables["edges_gap"]["target"] == "cp2b")
    ].iloc[0]
    assert gap_pair["gap_score"] < gap_pair["potential_weight"]
