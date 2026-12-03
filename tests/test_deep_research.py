"""Testes do importador do deep research (normalização e idempotência)."""

from __future__ import annotations

import shutil
from pathlib import Path

import pandas as pd

from nexus.collect.deep_research import (
    PARTNERS,
    center_id_for,
    clean,
    import_deep_research,
    map_confidence,
    normalize_process,
    parse_period,
    split_host,
)
from nexus.config import Paths

BATCH = "2026-12-deep-research-inicial"


def test_normalizers() -> None:
    assert normalize_process("24/01110-9") == "2024/01110-9"
    assert normalize_process("2015/50040-4; 2020/13139-0") == "2015/50040-4; 2020/13139-0"
    assert normalize_process("não localizado") == ""
    assert parse_period("01/02/2025 a 31/01/2030") == {
        "start_date": "2025-02-01",
        "end_date": "2030-01-31",
        "start_year": 2025,
        "end_year": 2030,
    }
    assert parse_period("2023-2028") == {"start_year": 2023, "end_year": 2028}
    assert parse_period("até 2028") == {"end_year": 2028}
    assert parse_period("até 5 anos") == {}
    assert split_host("Unicamp / NIPE") == ("Unicamp", "NIPE")
    assert split_host("IEA/USP") == ("USP", "IEA")
    assert split_host("Unicamp/USP/UFSCar") == ("Unicamp; USP; UFSCar", "")
    assert split_host("Instituto de Pesca / SAASP") == ("Instituto de Pesca / SAASP", "")
    assert clean("não localizado") == ""
    assert map_confidence("parcialmente confirmado") == "probable"
    assert center_id_for("CePIL/CePISIP") == "cepil"
    assert center_id_for("CeM²P") == "cem2p"


def test_every_raw_partner_has_curated_mapping() -> None:
    raw = pd.read_csv(
        Paths.from_root().root / "research" / BATCH / "center_partners.csv", dtype=str
    )
    assert set(raw["partner_name"].str.strip()) <= set(PARTNERS)


def _tmp_repo(tmp_path: Path) -> Paths:
    root = Paths.from_root().root
    shutil.copytree(root / "data" / "tables", tmp_path / "data" / "tables")
    shutil.copy2(root / "data" / "datapackage.json", tmp_path / "data" / "datapackage.json")
    shutil.copytree(root / "research" / BATCH, tmp_path / "research" / BATCH)
    return Paths.from_root(tmp_path)


def test_import_is_idempotent(tmp_path: Path) -> None:
    cfg = _tmp_repo(tmp_path)
    import_deep_research(cfg)
    first = {p.name: p.read_text(encoding="utf-8") for p in cfg.tables_dir.glob("*.csv")}
    import_deep_research(cfg)
    second = {p.name: p.read_text(encoding="utf-8") for p in cfg.tables_dir.glob("*.csv")}
    assert first == second


def test_import_keeps_curated_partner_roles(tmp_path: Path) -> None:
    cfg = _tmp_repo(tmp_path)
    import_deep_research(cfg)
    cp = pd.read_csv(cfg.tables_dir / "center_partners.csv", dtype=str).fillna("")
    cpplei_semil = cp[(cp["center_id"] == "cpplei") & (cp["partner_id"] == "semil")]
    assert cpplei_semil["role"].tolist() == ["demandante"]
