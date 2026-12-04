"""Testes unitários para o coletor OpenAlex com cliente HTTP simulado."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import httpx
import pandas as pd
import pytest

from nexus.collect.openalex import build_user_agent, collect_openalex
from nexus.config import Paths


def test_user_agent_uses_env_email(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENALEX_EMAIL", "pesquisa@instituicao.example")
    ua = build_user_agent()
    assert "mailto:pesquisa@instituicao.example" in ua

    monkeypatch.delenv("OPENALEX_EMAIL", raising=False)
    ua_no_email = build_user_agent()
    assert "mailto:" not in ua_no_email


def test_collect_openalex_parses_works_and_writes_manifest(tmp_path: Path) -> None:
    src_data = Paths.from_root().data_dir
    tmp_data = tmp_path / "data"
    shutil.copytree(src_data / "tables", tmp_data / "tables")
    shutil.copy2(src_data / "datapackage.json", tmp_data / "datapackage.json")
    (tmp_data / "raw").mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_data / "raw" / "MANIFEST.csv", tmp_data / "raw" / "MANIFEST.csv")

    centers_path = tmp_data / "tables" / "centers.csv"
    centers = pd.read_csv(centers_path, dtype=str).fillna("")
    centers.loc[centers["center_id"] == "cp2b", "fapesp_process"] = "2020/00000-0"
    centers.to_csv(centers_path, index=False)

    captured_headers: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_headers.append(request.headers.get("User-Agent", ""))
        filter_param = request.url.params.get("filter", "")
        assert "grants.funder:F4320320997" in filter_param
        assert "grants.award_id:2020/00000-0" in filter_param
        assert request.url.params.get("mailto") == "coleta@instituicao.example"
        payload = {
            "meta": {"count": 1, "next_cursor": None},
            "results": [
                {
                    "id": "https://openalex.org/W123456789",
                    "doi": "https://doi.org/10.1234/example",
                    "display_name": "Biogas systems in Sao Paulo",
                    "publication_year": 2024,
                    "type": "article",
                }
            ],
        }
        return httpx.Response(200, text=json.dumps(payload))

    transport = httpx.MockTransport(handler)
    cfg = Paths.from_root(tmp_path)
    with httpx.Client(
        transport=transport,
        headers={"User-Agent": build_user_agent("coleta@instituicao.example")},
    ) as mock_client:
        summary = collect_openalex(
            paths=cfg,
            center_filter="cp2b",
            email="coleta@instituicao.example",
            client=mock_client,
            min_delay_seconds=0.0,
        )

    assert summary["centers_queried"] == 1
    assert summary["works_found"] == 1
    assert summary["links_written"] == 1
    assert any("mailto:coleta@instituicao.example" in ua for ua in captured_headers)

    all_outputs = pd.read_csv(tmp_data / "tables" / "outputs.csv", dtype=str).fillna("")
    # A coleta acrescenta obras do OpenAlex sem apagar entregas curadas de outras fontes.
    outputs = all_outputs[all_outputs["openalex_id"] != ""].reset_index(drop=True)
    assert len(outputs) == 1
    assert (all_outputs["source_id"] == "src_ccd_policy_outputs").sum() == len(all_outputs) - 1
    assert outputs.iloc[0]["openalex_id"] == "W123456789"
    assert outputs.iloc[0]["doi"] == "10.1234/example"

    links = pd.read_csv(tmp_data / "tables" / "output_centers.csv", dtype=str).fillna("")
    links = links[links["output_id"] == outputs.iloc[0]["output_id"]].reset_index(drop=True)
    assert len(links) == 1
    assert links.iloc[0]["center_id"] == "cp2b"
    assert links.iloc[0]["link_method"] == "award_id"

    manifest = pd.read_csv(tmp_data / "raw" / "MANIFEST.csv", dtype=str).fillna("")
    manifest = manifest[manifest["path"].str.startswith("openalex/")]
    assert len(manifest) == 1
    assert (tmp_data / "raw" / manifest.iloc[0]["path"]).exists()
