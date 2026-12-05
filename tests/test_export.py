"""Testes unitários para exportação dos 7 arquivos JSON do atlas visual."""

from __future__ import annotations

import csv
import json
import shutil
from pathlib import Path

from nexus.config import Paths
from nexus.export import export_all


def _count_rows(path: Path) -> int:
    with path.open(encoding="utf-8", newline="") as handle:
        return sum(1 for _ in csv.DictReader(handle))


def test_export_all_writes_seven_enriched_json_files(tmp_path: Path) -> None:
    src = Paths.from_root()
    tmp_data = tmp_path / "data"
    shutil.copytree(src.tables_dir, tmp_data / "tables")
    shutil.copytree(src.derived_dir, tmp_data / "derived")
    shutil.copy2(src.datapackage_path, tmp_data / "datapackage.json")

    cfg = Paths.from_root(tmp_path)
    written = export_all(cfg)

    expected_keys = {"summary", "centers", "matrix", "network", "map", "timeline", "themes"}
    assert set(written) == expected_keys
    for path in written.values():
        assert path.exists()

    summary = json.loads(written["summary"].read_text(encoding="utf-8"))
    assert summary["counts"]["centers"] >= 200
    assert "portfolio_totals" in summary
    assert summary["portfolio_totals"]["fellowships_total"] > 0
    assert len(summary["top_secretariats"]) > 0

    centers = json.loads(written["centers"].read_text(encoding="utf-8"))
    cp2b = next(c for c in centers if c["center_id"] == "cp2b")
    assert cp2b["acronym"] == "CP2b"
    assert cp2b["portfolio"]["total_researchers"] > 0
    assert len(cp2b["top_real_neighbors"]) > 0

    assert summary["counts"]["outputs"] == _count_rows(src.tables_dir / "outputs.csv") == 16
    assert summary["counts"]["public_problems"] == _count_rows(
        src.tables_dir / "public_problems.csv"
    )
    assert cp2b["outputs"] == []
    pescado = next(c for c in centers if c["center_id"] == "pescado_para_saude")
    assert [o["title"][:6] for o in pescado["outputs"]] == ["Cartil", "Manual", "Turma "]
    assert set(pescado["outputs"][0]) == {"output_id", "title", "type", "year", "confidence"}
    crescimento = next(c for c in centers if c["center_id"] == "ccd_crescimento_urbano")
    assert crescimento["outputs"][0]["year"] == 2024
    years = [o["year"] for c in centers for o in c["outputs"]]
    assert len(years) == 16 and all(isinstance(y, int) for y in years)
    for c in centers:
        assert [o["year"] for o in c["outputs"]] == sorted(
            (o["year"] for o in c["outputs"]), reverse=True
        )

    matrix = json.loads(written["matrix"].read_text(encoding="utf-8"))
    assert "secretariat_groups" in matrix
    assert len(matrix["secretariat_groups"]["root_partners"]) > 0
    assert len(matrix["secretariat_groups"]["grouped_cells"]) > 0

    timeline = json.loads(written["timeline"].read_text(encoding="utf-8"))
    assert len(timeline["yearly_active"]) > 0
    assert len(timeline["ccd_calls"]) == 5

    themes = json.loads(written["themes"].read_text(encoding="utf-8"))
    assert len(themes["portal_axes"]) == 11
    assert len(themes["bv_subjects"]) > 0
    assert len(themes["all_themes"]) >= 500
