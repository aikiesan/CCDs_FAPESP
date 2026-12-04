"""Testes de integridade do datapackage Frictionless e regras editoriais."""

from __future__ import annotations

import json

import pandas as pd

from nexus.build import validate_datapackage
from nexus.config import Paths


def test_datapackage_is_valid() -> None:
    paths = Paths.from_root()
    result = validate_datapackage(paths)
    assert result["valid"] is True
    assert result["resources"] == 16


def test_every_data_table_has_source_id_and_confidence() -> None:
    paths = Paths.from_root()
    pkg = json.loads(paths.datapackage_path.read_text(encoding="utf-8"))
    for resource in pkg["resources"]:
        name = resource["name"]
        field_names = [f["name"] for f in resource["schema"]["fields"]]
        if name == "sources":
            assert "source_id" in field_names
        else:
            assert "source_id" in field_names, f"{name} deve conter source_id"
            assert "confidence" in field_names, f"{name} deve conter confidence"


def test_cp2b_spelling_and_nipe_centers_present() -> None:
    paths = Paths.from_root()
    centers = pd.read_csv(paths.tables_dir / "centers.csv", dtype=str).fillna("")
    acronyms = centers["acronym"].tolist()
    assert "CP2b" in acronyms
    assert "CP2B" not in acronyms
    assert {"cp2b", "cep", "cepil", "cpplei", "cpten"} <= set(centers["center_id"])
    assert centers["center_id"].is_unique


def test_no_sentinel_values_in_structured_fields() -> None:
    paths = Paths.from_root()
    centers = pd.read_csv(paths.tables_dir / "centers.csv", dtype=str).fillna("")
    for field in ["coordinator", "fapesp_process", "host_institution", "url"]:
        values = centers[field].str.lower()
        assert not values.str.contains("não localizado|a verificar").any(), field
