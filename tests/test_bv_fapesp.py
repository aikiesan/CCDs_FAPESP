"""Testes unitários para o importador dos exports oficiais da BV FAPESP."""

from __future__ import annotations

import csv
import shutil
from pathlib import Path

import pandas as pd

from nexus.build import validate_datapackage
from nexus.collect.bv_fapesp import import_bv_fapesp, normalize_process_id
from nexus.config import Paths
from nexus.networks import compute_networks


def _make_bv_row(
    process_id: str,
    title: str,
    modality: str,
    pi: str,
    principals: str = "",
    principals_ultimos: str = "",
    associated: str = "",
    subjects: str = "Biogás:Políticas públicas",
    start_date: str = "2024-07-01",
    end_date: str = "2029-06-30",
    city: str = "Campinas",
    institution: str = "Universidade Estadual de Campinas (UNICAMP). NIPE",
    beneficiary: str = "",
    linked: str = "",
) -> list[str]:
    row = [""] * 33
    row[0] = process_id
    row[1] = title
    row[3] = beneficiary or pi
    row[4] = institution
    row[5] = city
    row[9] = pi
    row[10] = principals
    row[11] = principals_ultimos
    row[13] = associated
    row[18] = modality
    row[19] = "Interdisciplinar"
    row[22] = subjects
    row[23] = start_date
    row[24] = end_date
    row[32] = linked
    return row


def _write_bv_csv(path: Path, rows: list[list[str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    header_30 = [f"Col{i}" for i in range(30)]
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle, delimiter=";")
        writer.writerow(header_30)
        for row in rows:
            writer.writerow(row)
        writer.writerow([])
        writer.writerow([">>> Biblioteca Virtual da FAPESP"])
        writer.writerow(["Dados atualizados em: 30/Nov/2026"])
        writer.writerow(["URL: https://bv.fapesp.br/"])


def _seed_workspace(tmp_path: Path) -> Paths:
    src = Paths.from_root()
    tmp_data = tmp_path / "data"
    shutil.copytree(src.tables_dir, tmp_data / "tables")
    shutil.copy2(src.datapackage_path, tmp_data / "datapackage.json")
    # Garante tabelas vazias de pessoas/temas para isolar o teste da carga completa local
    for name in ["people", "center_people", "themes", "center_themes"]:
        df = pd.read_csv(tmp_data / "tables" / f"{name}.csv", dtype=str)
        df.iloc[0:0].to_csv(tmp_data / "tables" / f"{name}.csv", index=False)
    (tmp_data / "raw" / "bv_fapesp").mkdir(parents=True, exist_ok=True)
    pd.DataFrame(columns=["url", "retrieved_at", "sha256", "path"]).to_csv(
        tmp_data / "raw" / "MANIFEST.csv", index=False
    )
    return Paths.from_root(tmp_path)


def test_normalize_process_id() -> None:
    assert normalize_process_id("24/01112-1") == "2024/01112-1"
    assert normalize_process_id("98/06889-8") == "1998/06889-8"
    assert normalize_process_id("2021/11380-5") == "2021/11380-5"


def test_import_bv_fapesp_updates_centers_people_themes_and_is_idempotent(tmp_path: Path) -> None:
    cfg = _seed_workspace(tmp_path)
    bv_dir = cfg.raw_dir / "bv_fapesp"

    _write_bv_csv(
        bv_dir / "auxilios_em_andamento.csv",
        [
            _make_bv_row(
                "24/01112-1",
                "Centro Paulista de Estudos em Biogás e Bioprodutos - CP2B",
                "Auxílio à Pesquisa - Centros de Ciência para o Desenvolvimento",
                pi="Bruna de Souza Moraes",
                principals="Carla Kazue Nakao Cavaliero, Rubens Augusto Camargo Lamparelli",
                associated="Maria Silva - João Santos",
                subjects="Biogás:Políticas públicas",
                start_date="2025-02-01",
                end_date="2030-01-31",
                linked="25/04416-4",
            ),
            _make_bv_row(
                "21/11380-5",
                "CPTEn - Centro Paulista de Estudos da Transição Energética",
                "Auxílio à Pesquisa - Centros de Ciência para o Desenvolvimento",
                pi="Luiz Carlos Pereira da Silva",
                principals="Carla Kazue Nakao Cavaliero",
                associated="Maria Silva - Pedro Lima",
                subjects="Transição energética:Políticas públicas",
                start_date="2022-06-01",
                end_date="2027-05-31",
            ),
            _make_bv_row(
                "25/99999-0",
                "Projeto Regular Isolado",
                "Auxílio à Pesquisa - Regular",
                pi="Pesquisador Qualquer",
            ),
        ],
    )
    _write_bv_csv(
        bv_dir / "auxilios_concluidos.csv",
        [
            _make_bv_row(
                "13/07375-0",
                "CeMEAI - Centro de Ciências Matemáticas Aplicadas à Indústria",
                "Auxílio à Pesquisa - Centros de Pesquisa, Inovação e Difusão - CEPIDs",
                pi="José Alberto Cuminato",
                principals_ultimos="Pesquisador Ultimo Exemplo",
                city="São Carlos",
                institution="Universidade de São Paulo (USP). ICMC",
                start_date="2013-07-01",
                end_date="2024-06-30",
                subjects="Ciência de dados:Matemática aplicada",
            ),
            _make_bv_row(
                "01/00001-0",
                "CEPID Antigo Pré-2019",
                "Auxílio à Pesquisa - Centros de Pesquisa, Inovação e Difusão - CEPIDs",
                pi="Pesquisador Antigo",
                start_date="2001-01-01",
                end_date="2012-12-31",
            ),
        ],
    )
    _write_bv_csv(
        bv_dir / "bolsas_no_brasil_em_andamento.csv",
        [
            _make_bv_row(
                "25/04416-4",
                "Bolsa ligada ao CP2b",
                "Bolsas no Brasil - Doutorado",
                pi="Bruna de Souza Moraes",
                beneficiary="Bolsista Exemplo",
                linked="24/01112-1",
            )
        ],
    )

    first = import_bv_fapesp(paths=cfg)
    second = import_bv_fapesp(paths=cfg)
    assert first["total_centers"] == second["total_centers"]
    assert first["people_total"] == second["people_total"]
    assert first["center_people_total"] == second["center_people_total"]

    assert validate_datapackage(cfg)["valid"] is True

    centers = pd.read_csv(cfg.tables_dir / "centers.csv", dtype=str).fillna("")
    cp2b = centers[centers["center_id"] == "cp2b"].iloc[0]
    assert cp2b["acronym"] == "CP2b"
    assert cp2b["fapesp_process"] == "2024/01112-1"
    assert cp2b["confidence"] == "confirmed"
    assert "cemeai" in set(centers["center_id"])
    assert "bv_01_00001_0" not in set(centers["center_id"])
    assert "bv_25_99999_0" not in set(centers["center_id"])

    # Rede real deve ligar cp2b e cpten pelos pesquisadores compartilhados (Carla e Maria Silva)
    nets = compute_networks(paths=cfg, refresh_exports=False)
    real = nets["edges_real"]
    pair = real[(real["source"] == "cp2b") & (real["target"] == "cpten")].iloc[0]
    assert pair["shared_people"] == 2

    portfolio = pd.read_csv(cfg.derived_dir / "bv_center_portfolio.csv", dtype=str).fillna("")
    cp2b_port = portfolio[portfolio["center_id"] == "cp2b"].iloc[0]
    assert int(cp2b_port["linked_fellowships_active"]) == 1

    cp = pd.read_csv(cfg.tables_dir / "center_people.csv", dtype=str).fillna("")
    assert (
        (cp["center_id"] == "cemeai")
        & (cp["person_id"] == "pesquisador_ultimo_exemplo")
        & (cp["role"] == "pesquisador_principal")
    ).any()
