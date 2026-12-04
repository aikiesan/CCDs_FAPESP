"""Testes do importador do portal oficial dos CCDs (ccd.fapesp.br)."""

from __future__ import annotations

import shutil
from pathlib import Path

import pandas as pd
import pytest

from nexus.collect.ccd_portal import (
    BODIES,
    EXPECTED_PER_CALL,
    PARTNER_RULES,
    extract_acronym,
    import_ccd_portal,
    latest_raw,
    match_partner,
    parse_portal,
    split_partner_item,
)
from nexus.collect.deep_research import import_deep_research
from nexus.config import Paths

FIXTURE = """
<h2>Conheça os 115 Centros</h2>
<button class="accordion">Agropecuária</button><div class="panel">
<button class="subaccordion"><div class="descAccordion">Adapta - Centro de Bovinos</div></button>
<div class="subpanel"><p><strong>Pesquisador responsável:</strong> Fulana de Tal<br>
<strong>Instituição-sede:</strong> Instituto de Zootecnia / SAASP<br>
<strong>Processo FAPESP:</strong> 2026/04601-9<br>
<strong>Instituição parceira:</strong> SAA</p></div>
<button class="subaccordion"><div class="descAccordion">Centro de Aquicultura (AQUA)</div></button>
<div class="subpanel"><p><strong>Pesquisadora responsável:</strong> Beltrana<br>
<strong>Instituição-sede:</strong> Instituto de Pesca<br>
<strong>Processo FAPESP:</strong> 24/00880-5<br>
<strong>Site:</strong> <a href="https://exemplo.org/aqua">exemplo</a></p>
<p>O Centro desenvolve aquicultura integrada.</p>
<p><strong>Instituições parceiras:</strong></p>
<p>&bull; Instituto Agronômico de Campinas/IAC/SAASP</p>
<p>&bull; Universidade de São Paulo (USP)</p>
<p>&bull; Prefeitura Municipal de Cordeirópolis/PMC, Prefeitura Municipal de Rio Claro/PMRC</p>
</div>
</div>
<button class="accordion">Meio ambiente</button><div class="panel">
<button class="subaccordion"><div class="descAccordion">Adapta - Centro de Bovinos</div></button>
<div class="subpanel"><p><strong>Processo FAPESP:</strong> 2026/04601-9</p></div>
</div>
<h1>Notícias</h1>
"""


def test_parse_portal_merges_categories_and_reads_fields() -> None:
    centers = {c.title: c for c in parse_portal(FIXTURE)}
    assert len(centers) == 2
    adapta = centers["Adapta - Centro de Bovinos"]
    assert adapta.categories == ["Agropecuária", "Meio ambiente"]
    assert adapta.coordinator == "Fulana de Tal"
    assert adapta.process == "2026/04601-9"
    assert adapta.call_year == 2025
    assert adapta.partner_format == "curto"
    assert adapta.partners == ["SAA"]
    aqua = centers["Centro de Aquicultura (AQUA)"]
    assert aqua.coordinator == "Beltrana"
    assert aqua.process == "2024/00880-5"
    assert aqua.call_year == 2023
    assert aqua.site == "https://exemplo.org/aqua"
    assert aqua.partner_format == "lista"
    assert aqua.partners == [
        "Instituto Agronômico de Campinas/IAC/SAASP",
        "Universidade de São Paulo (USP)",
        "Prefeitura Municipal de Cordeirópolis/PMC",
        "Prefeitura Municipal de Rio Claro/PMRC",
    ]
    assert "aquicultura integrada" in aqua.description


def test_acronyms_and_partner_splitting() -> None:
    assert extract_acronym("Centro Avançado de Pesquisa Smart B100 (CCD-SB100)") == "CCD-SB100"
    assert extract_acronym("Adapta - Centro de Ciência para o Desenvolvimento") == "Adapta"
    assert extract_acronym("Centro de Tecnologia em Arbovírus - CeTA") == "CeTA"
    assert extract_acronym("CF-MED: Validação Clínica de Biossensores") == "CF-MED"
    assert extract_acronym("Centro de Ciência para o Desenvolvimento Carbono Neutro") == ""
    assert split_partner_item("SEMIL e SGGD") == ["SEMIL", "SGGD"]
    assert split_partner_item("SEDUC e Tribunal de Contas do Estado") == [
        "SEDUC",
        "Tribunal de Contas do Estado",
    ]
    assert split_partner_item("Secretaria de Agricultura e Abastecimento SP") == [
        "Secretaria de Agricultura e Abastecimento SP"
    ]


def test_partner_rules_map_institutes_before_secretariats() -> None:
    assert match_partner("Instituto Agronômico de Campinas/IAC/SAASP") == "iac"
    assert (
        match_partner("Secretaria Estadual de Agricultura e Abastecimento de São Paulo/SAASP")
        == "saa"
    )
    assert match_partner("Companhia Ambiental do Estado de São Paulo/CETESB/SIMA") == "cetesb"
    assert (
        match_partner("Laboratório Federal de Defesa Agropecuária em São Paulo (LFDA/SP-MAPA)")
        == "mapa"
    )
    assert match_partner("Embrapa Meio Ambiente/CNPMA/EMBRAPA") == "embrapa"
    assert match_partner("Secretaria do Verde e Meio Ambiente de São Paulo (SVMA)") == "pmsp"
    assert match_partner("SDPD") == "sedpcd"
    assert match_partner("Universidade de São Paulo (USP)") == ""
    assert match_partner("Braskem S.A.") == ""
    assert {pid for _, pid in PARTNER_RULES} <= set(BODIES)
    for body in BODIES.values():
        assert not body.parent_id or body.parent_id in BODIES


def _raw_or_skip() -> Path:
    try:
        return latest_raw(Paths.from_root())
    except FileNotFoundError:
        pytest.skip("página do portal não está em data/raw/ccd_portal/ (gitignored)")


def _tmp_repo(tmp_path: Path, raw: Path) -> tuple[Paths, Path]:
    root = Paths.from_root().root
    shutil.copytree(root / "data" / "tables", tmp_path / "data" / "tables")
    shutil.copy2(root / "data" / "datapackage.json", tmp_path / "data" / "datapackage.json")
    shutil.copytree(
        root / "research" / "2026-12-deep-research-inicial",
        tmp_path / "research" / "2026-12-deep-research-inicial",
    )
    raw_dir = tmp_path / "data" / "raw" / "ccd_portal"
    raw_dir.mkdir(parents=True)
    shutil.copy2(raw, raw_dir / raw.name)
    return Paths.from_root(tmp_path), raw_dir / raw.name


def test_import_is_idempotent_and_order_independent(tmp_path: Path) -> None:
    cfg, raw = _tmp_repo(tmp_path, _raw_or_skip())
    import_ccd_portal(cfg, raw)
    first = {p.name: p.read_text(encoding="utf-8") for p in cfg.tables_dir.glob("*.csv")}
    import_ccd_portal(cfg, raw)
    import_deep_research(cfg)
    second = {p.name: p.read_text(encoding="utf-8") for p in cfg.tables_dir.glob("*.csv")}
    assert first == second


def test_tables_match_official_counts_per_call() -> None:
    centers = pd.read_csv(Paths.from_root().tables_dir / "centers.csv", dtype=str).fillna("")
    ccd = centers[centers["program"] == "CCD"]
    counts = ccd["call_year"].astype(int).value_counts().to_dict()
    assert counts == EXPECTED_PER_CALL
    cp2b = centers.set_index("center_id").loc["cp2b"]
    assert cp2b["fapesp_process"] == "2024/01112-1"
    cpplei = centers.set_index("center_id").loc["cpplei"]
    assert cpplei["fapesp_process"] == "2026/05010-4"
