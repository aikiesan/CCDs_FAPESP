"""Testes dos importadores de papéis institucionais e territórios municipais."""

from __future__ import annotations

import csv
import shutil
from pathlib import Path

from nexus.collect.ccd_enrichment import (
    OUTPUTS_SOURCE_ID,
    PROBLEMS_LOTE3_SOURCE_ID,
    import_ccd_enrichment,
    import_ccd_outputs,
    import_ccd_roles,
    import_ccd_territories,
    import_ccd_urls,
)
from nexus.config import SP_MUNICIPALITY_COORDS, SP_MUNICIPALITY_NAMES, Paths


def _tmp_paths(tmp_path: Path) -> Paths:
    root = Paths.from_root().root
    shutil.copytree(root / "data" / "tables", tmp_path / "data" / "tables")
    shutil.copy2(root / "data" / "datapackage.json", tmp_path / "data" / "datapackage.json")
    return Paths.from_root(tmp_path)


def _write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> Path:
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    return path


def _read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def test_sp_municipalities_reference_covers_all_645() -> None:
    assert len(SP_MUNICIPALITY_NAMES) == 645
    assert len(SP_MUNICIPALITY_COORDS) == 645
    assert SP_MUNICIPALITY_NAMES["3550308"] == "São Paulo"
    assert SP_MUNICIPALITY_NAMES["3509502"] == "Campinas"
    assert "3541307" in SP_MUNICIPALITY_NAMES  # Presidente Epitácio


def test_import_ccd_roles_precedence_overrides_and_skips(tmp_path: Path) -> None:
    cfg = _tmp_paths(tmp_path)

    # Garante cenário explícito: seduc em ccd_iamai como 'a classificar' e
    # saa em ccd_agro_smart (ou cp2b) como 'demandante' já existente.
    cp_path = cfg.tables_dir / "center_partners.csv"
    existing_cp = _read_csv(cp_path)
    filtered_cp = [
        r
        for r in existing_cp
        if not (
            (r["center_id"] == "ccd_iamai" and r["partner_id"] == "seduc")
            or (r["center_id"] == "cp2b" and r["partner_id"] == "saa")
            or (r["center_id"] == "ccd_politicas_educacionais" and r["partner_id"] == "seduc")
        )
    ]
    filtered_cp.append(
        {
            "center_id": "ccd_iamai",
            "partner_id": "seduc",
            "role": "a classificar",
            "evidence": "Portal CCD",
            "source_id": "src_ccd_portal",
            "confidence": "confirmed",
        }
    )
    filtered_cp.append(
        {
            "center_id": "cp2b",
            "partner_id": "saa",
            "role": "demandante",
            "evidence": "Demanda original",
            "source_id": "src_ccd_portal",
            "confidence": "confirmed",
        }
    )
    _write_csv(cp_path, list(existing_cp[0].keys()), filtered_cp)

    csv_file = _write_csv(
        tmp_path / "roles.csv",
        [
            "center_acronym",
            "fapesp_process",
            "call_year",
            "partner_acronym",
            "partner_name",
            "role",
            "call_challenge_line",
            "evidence",
            "source_url",
            "confidence",
        ],
        [
            # Deve usar override CCD-IAMAI -> ccd_iamai (e não 2024/01101-0 de CEIPE)
            {
                "center_acronym": "CCD-IAMAI",
                "fapesp_process": "2024/01101-0",
                "call_year": "2024",
                "partner_acronym": "SEDUC",
                "partner_name": "Secretaria da Educação",
                "role": "demandante",
                "call_challenge_line": "Tema Educação",
                "evidence": "Edital 2024",
                "source_url": "https://fapesp.br",
                "confidence": "confirmed",
            },
            # Não deve rebaixar demandante existente em cp2b/saa
            {
                "center_acronym": "CP2b",
                "fapesp_process": "2024/01112-1",
                "call_year": "2023",
                "partner_acronym": "SAA",
                "partner_name": "Secretaria de Agricultura",
                "role": "parceiro",
                "call_challenge_line": "Tema Agro",
                "evidence": "Parceria",
                "source_url": "https://fapesp.br",
                "confidence": "probable",
            },
            # Deve ser preservada como SDE distinta de SCTI
            {
                "center_acronym": "CPTEn",
                "fapesp_process": "2021/11380-5",
                "call_year": "2021",
                "partner_acronym": "SDE",
                "partner_name": "Secretaria de Desenvolvimento Econômico",
                "role": "demandante",
                "call_challenge_line": "Energia",
                "evidence": "Decreto 69.333/2025",
                "source_url": "https://fapesp.br",
                "confidence": "confirmed",
            },
            # Linhas ignoradas (fora do catálogo de 115 CCDs / fomento / privado)
            {
                "center_acronym": "CCD-2025-ORG",
                "fapesp_process": "",
                "call_year": "2025",
                "partner_acronym": "SES",
                "partner_name": "Saúde",
                "role": "demandante",
                "call_challenge_line": "Linha",
                "evidence": "Chamada",
                "source_url": "",
                "confidence": "confirmed",
            },
            {
                "center_acronym": "IViS",
                "fapesp_process": "2020/07050-7",
                "call_year": "2019",
                "partner_acronym": "SES",
                "partner_name": "Saúde",
                "role": "demandante",
                "call_challenge_line": "",
                "evidence": "Fora do catálogo ativo",
                "source_url": "",
                "confidence": "probable",
            },
            {
                "center_acronym": "MAM (IPT)",
                "fapesp_process": "2020/06984-6",
                "call_year": "2019",
                "partner_acronym": "FAPESP",
                "partner_name": "FAPESP",
                "role": "co-financiador",
                "call_challenge_line": "",
                "evidence": "Fomento",
                "source_url": "",
                "confidence": "confirmed",
            },
            {
                "center_acronym": "InovaHC",
                "fapesp_process": "2021/11905-0",
                "call_year": "2021",
                "partner_acronym": "SIEMENS",
                "partner_name": "Siemens",
                "role": "parceiro",
                "call_challenge_line": "",
                "evidence": "Privado",
                "source_url": "",
                "confidence": "confirmed",
            },
        ],
    )

    stats1 = import_ccd_roles(cfg, csv_path=csv_file)
    assert stats1["skipped"] == 5  # cp2b lower role + 4 skipped lines

    cp_after = _read_csv(cp_path)
    iamai_seduc = [
        r for r in cp_after if r["center_id"] == "ccd_iamai" and r["partner_id"] == "seduc"
    ]
    assert len(iamai_seduc) == 1
    assert iamai_seduc[0]["role"] == "demandante"

    # Override impediu contaminação em CEIPE (ccd_politicas_educacionais)
    ceipe_seduc = [
        r
        for r in cp_after
        if r["center_id"] == "ccd_politicas_educacionais" and r["partner_id"] == "seduc"
    ]
    assert ceipe_seduc == []

    cp2b_saa = [r for r in cp_after if r["center_id"] == "cp2b" and r["partner_id"] == "saa"]
    assert len(cp2b_saa) == 1
    assert cp2b_saa[0]["role"] == "demandante"

    cpten_sde = [r for r in cp_after if r["center_id"] == "cpten" and r["partner_id"] == "sde"]
    assert len(cpten_sde) == 1
    assert cpten_sde[0]["role"] == "demandante"

    # Idempotência
    snapshot_before = cp_path.read_text(encoding="utf-8")
    stats2 = import_ccd_roles(cfg, csv_path=csv_file)
    assert stats2["inserted"] == 0
    assert stats2["upgraded"] == 0
    assert stats2["updated"] == 0
    assert cp_path.read_text(encoding="utf-8") == snapshot_before


def test_import_ccd_territories_resolves_ibge_and_preserves_sede(tmp_path: Path) -> None:
    cfg = _tmp_paths(tmp_path)
    terr_path = cfg.tables_dir / "center_territories.csv"
    sede_before = [r for r in _read_csv(terr_path) if r["activity_type"] == "sede"]

    csv_file = _write_csv(
        tmp_path / "territories.csv",
        [
            "center_acronym",
            "fapesp_process",
            "municipality_name",
            "activity_type",
            "territorial_scope",
            "evidence",
            "source_url",
            "confidence",
        ],
        [
            {
                "center_acronym": "CP2b",
                "fapesp_process": "24/01112-1",
                "municipality_name": "Presidente Epitácio",
                "activity_type": "campo",
                "territorial_scope": "Oeste Paulista",
                "evidence": "Projeto piloto de biogás em Pontal/Oeste.",
                "source_url": "https://cp2b.br",
                "confidence": "alta",
            },
            {
                "center_acronym": "CIRUE",
                "fapesp_process": "25/07022-7 (também 2025/07142-2)",
                "municipality_name": "Santos",
                "activity_type": "piloto",
                "territorial_scope": "Baixada Santista",
                "evidence": "Piloto em drenagem costeira.",
                "source_url": "https://cirue.br",
                "confidence": "média",
            },
        ],
    )

    stats1 = import_ccd_territories(cfg, csv_path=csv_file)
    assert stats1["inserted"] == 2
    assert stats1["municipalities_added"] >= 1

    terr_after = _read_csv(terr_path)
    sede_after = [r for r in terr_after if r["activity_type"] == "sede"]
    assert sede_after == sede_before

    epitacio = [
        r
        for r in terr_after
        if r["center_id"] == "cp2b"
        and r["ibge_code"] == "3541307"
        and r["activity_type"] == "campo"
    ]
    assert len(epitacio) == 1
    assert epitacio[0]["confidence"] == "confirmed"

    cirue_santos = [
        r
        for r in terr_after
        if r["center_id"] == "cirue"
        and r["ibge_code"] == "3548500"
        and r["activity_type"] == "piloto"
    ]
    assert len(cirue_santos) == 1
    assert cirue_santos[0]["confidence"] == "probable"

    # Idempotência
    snapshot_before = terr_path.read_text(encoding="utf-8")
    stats2 = import_ccd_territories(cfg, csv_path=csv_file)
    assert stats2["inserted"] == 0
    assert stats2["updated"] == 0
    assert stats2["municipalities_added"] == 0
    assert terr_path.read_text(encoding="utf-8") == snapshot_before


def test_import_ccd_territories_normalizes_hyphenated_municipality(tmp_path: Path) -> None:
    cfg = _tmp_paths(tmp_path)
    terr_path = cfg.tables_dir / "center_territories.csv"
    existing_terrs = _read_csv(terr_path)
    cleaned_terrs = [
        r
        for r in existing_terrs
        if not (
            r["center_id"] == "conecta_sp"
            and r["ibge_code"] == "3530706"
            and r["activity_type"] == "parceria"
        )
    ]
    _write_csv(terr_path, list(existing_terrs[0].keys()), cleaned_terrs)

    csv_file = _write_csv(
        tmp_path / "center_territories_lote2.csv",
        [
            "center_acronym",
            "fapesp_process",
            "municipality_name",
            "activity_type",
            "territorial_scope",
            "evidence",
            "source_url",
            "confidence",
        ],
        [
            {
                "center_acronym": "ConeCta-SP",
                "fapesp_process": "2021/11794-4",
                "municipality_name": "Mogi-Guaçu",
                "activity_type": "parceria",
                "territorial_scope": "Município de início das oficinas do DRS 14.",
                "evidence": "A linha do tempo nomeia Mogi-Guaçu.",
                "source_url": "https://fosp.saude.sp.gov.br/conecta-sp/linha-do-tempo/",
                "confidence": "alta",
            }
        ],
    )

    stats = import_ccd_territories(cfg, csv_path=csv_file)
    assert stats["inserted"] == 1

    rows = _read_csv(cfg.tables_dir / "center_territories.csv")
    match = [
        r
        for r in rows
        if r["center_id"] == "conecta_sp"
        and r["ibge_code"] == "3530706"
        and r["activity_type"] == "parceria"
    ]
    assert len(match) == 1
    assert match[0]["source_id"] == "src_ccd_territorios_lote2"
    assert match[0]["confidence"] == "confirmed"


def test_import_ccd_enrichment_filters_universities_and_enriches_problems_urls(
    tmp_path: Path,
) -> None:
    cfg = _tmp_paths(tmp_path)

    # Limpa cenários-alvo para testar promoção, inserção de problema e preenchimento de URL.
    cp_path = cfg.tables_dir / "center_partners.csv"
    cp_rows = [
        r
        for r in _read_csv(cp_path)
        if not (
            (r["center_id"] == "ccas_fgv" and r["partner_id"] == "ssp")
            or (r["center_id"] == "ccd_crescimento_urbano" and r["partner_id"] == "sduh")
        )
    ]
    cp_rows.extend(
        [
            {
                "center_id": "ccas_fgv",
                "partner_id": "ssp",
                "role": "a classificar",
                "evidence": "Portal CCD",
                "source_id": "src_ccd_portal",
                "confidence": "confirmed",
            },
            {
                "center_id": "ccd_crescimento_urbano",
                "partner_id": "sduh",
                "role": "parceiro",
                "evidence": "Edital",
                "source_id": "src_ccd_editais_roles",
                "confidence": "confirmed",
            },
        ]
    )
    _write_csv(cp_path, list(cp_rows[0].keys()), cp_rows)

    centers_path = cfg.tables_dir / "centers.csv"
    centers_rows = _read_csv(centers_path)
    for c in centers_rows:
        if c["center_id"] == "ccd_crescimento_urbano":
            c["url"] = ""
    _write_csv(centers_path, list(centers_rows[0].keys()), centers_rows)

    cprob_path = cfg.tables_dir / "center_problems.csv"
    cprob_rows = [r for r in _read_csv(cprob_path) if r["center_id"] != "ccd_crescimento_urbano"]
    _write_csv(cprob_path, list(cprob_rows[0].keys()), cprob_rows)

    pprob_path = cfg.tables_dir / "public_problems.csv"
    pprob_rows = [
        r for r in _read_csv(pprob_path) if r["problem_id"] != "prob_ccd_crescimento_urbano"
    ]
    for p in pprob_rows:
        if p["problem_id"] in {
            r["problem_id"] for r in cprob_rows if r["center_id"] == "ccas_fgv"
        }:
            p["sdg"] = ""
    _write_csv(pprob_path, list(pprob_rows[0].keys()), pprob_rows)

    csv_file = _write_csv(
        tmp_path / "enrichment.csv",
        [
            "center_acronym",
            "fapesp_process",
            "call_year",
            "demandante_acronym",
            "demandante_name",
            "role",
            "public_problem",
            "sdg_codes",
            "official_url",
            "evidence",
            "source_url",
            "confidence",
        ],
        [
            # Deve promover ssp em ccas_fgv para demandante e enriquecer ODS do problema existente.
            {
                "center_acronym": "CCAS-FGV",
                "fapesp_process": "2020/07019-2",
                "call_year": "2019",
                "demandante_acronym": "SSP-SP",
                "demandante_name": "Secretaria da Segurança Pública do Estado de São Paulo",
                "role": "demandante",
                "public_problem": "Desafios de segurança pública.",
                "sdg_codes": "16",
                "official_url": "https://ccas.fgv.br/",
                "evidence": "Agência FAPESP registra SSP-SP como formuladora do problema.",
                "source_url": "https://agencia.fapesp.br/40331",
                "confidence": "confirmed",
            },
            # Deve promover sduh para co-financiador, criar novo problema e preencher URL vazia.
            {
                "center_acronym": "CCD Crescimento Urbano",
                "fapesp_process": "2024/01097-2",
                "call_year": "2023",
                "demandante_acronym": "SDUH",
                "demandante_name": "Secretaria de Desenvolvimento Urbano e Habitação",
                "role": "co-financiador",
                "public_problem": "Acomodação sustentável do crescimento urbano até 2040.",
                "sdg_codes": "11",
                "official_url": "https://ccd.fapesp.br/crescimento-urbano",
                "evidence": "Oportunidade FAPESP confirma co-financiamento da SDUH.",
                "source_url": "https://www.fapesp.br/oportunidades/7504/",
                "confidence": "confirmed",
            },
            # ADR 0004: unidade universitária / evidência genérica não entra em center_partners.
            {
                "center_acronym": "BIOTA Síntese",
                "fapesp_process": "2020/06694-8",
                "call_year": "2019",
                "demandante_acronym": "IEA-USP",
                "demandante_name": "Instituto de Estudos Avançados da USP",
                "role": "demandante",
                "public_problem": "Soluções baseadas na natureza.",
                "sdg_codes": "15;2;3",
                "official_url": "https://ccd.fapesp.br/",
                "evidence": "Processo e descrição localizados no portal oficial CCD.",
                "source_url": "https://ccd.fapesp.br/",
                "confidence": "confirmed",
            },
        ],
    )

    stats1 = import_ccd_enrichment(cfg, csv_path=csv_file)
    assert stats1["roles_upgraded"] == 2
    assert stats1["roles_skipped_guard"] == 1
    assert stats1["problems_inserted"] == 1
    assert stats1["problems_sdg_enriched"] >= 1
    assert stats1["urls_filled"] == 1

    cp_after = _read_csv(cp_path)
    ccas_ssp = [r for r in cp_after if r["center_id"] == "ccas_fgv" and r["partner_id"] == "ssp"]
    assert len(ccas_ssp) == 1 and ccas_ssp[0]["role"] == "demandante"

    urb_sduh = [
        r
        for r in cp_after
        if r["center_id"] == "ccd_crescimento_urbano" and r["partner_id"] == "sduh"
    ]
    assert len(urb_sduh) == 1 and urb_sduh[0]["role"] == "co-financiador"

    centers_after = {r["center_id"]: r for r in _read_csv(centers_path)}
    assert centers_after["ccd_crescimento_urbano"]["url"] == "https://ccd.fapesp.br/crescimento-urbano"

    # Idempotência
    snap_cp = cp_path.read_text(encoding="utf-8")
    snap_pr = pprob_path.read_text(encoding="utf-8")
    snap_cpr = cprob_path.read_text(encoding="utf-8")
    stats2 = import_ccd_enrichment(cfg, csv_path=csv_file)
    assert stats2["roles_inserted"] == 0
    assert stats2["roles_upgraded"] == 0
    assert stats2["roles_updated"] == 0
    assert stats2["problems_inserted"] == 0
    assert stats2["problems_sdg_enriched"] == 0
    assert stats2["urls_filled"] == 0
    assert cp_path.read_text(encoding="utf-8") == snap_cp
    assert pprob_path.read_text(encoding="utf-8") == snap_pr
    assert cprob_path.read_text(encoding="utf-8") == snap_cpr


_OUTPUT_FIELDS = [
    "center_acronym",
    "fapesp_process",
    "output_title",
    "output_type",
    "year",
    "target_public_body",
    "territorial_scope",
    "evidence",
    "source_url",
    "confidence",
]


def test_import_ccd_outputs_normalizes_year_resolves_and_is_idempotent(tmp_path: Path) -> None:
    cfg = _tmp_paths(tmp_path)
    for name in ("outputs.csv", "output_centers.csv"):
        header = (cfg.tables_dir / name).read_text(encoding="utf-8").splitlines()[0]
        _write_csv(cfg.tables_dir / name, header.split(","), [])
    centers_before = {r["center_id"]: r for r in _read_csv(cfg.tables_dir / "centers.csv")}

    src = _write_csv(
        tmp_path / "outputs.csv",
        _OUTPUT_FIELDS,
        [
            {
                "center_acronym": "CCD Crescimento Urbano",
                # Processo truncado no lote; a sigla resolve antes da busca por processo.
                "fapesp_process": "2024/0109-7",
                "output_title": "Metodologia de simulação de crescimento sustentável",
                "output_type": "plano_politica",
                "year": "2024-2029",
                "source_url": "https://ccd.fapesp.br/",
                "confidence": "probable",
            },
            {
                "center_acronym": "Nutera",
                "fapesp_process": "2020/07055-9",
                "output_title": "Fábrica de produtos celulares para terapia celular",
                "output_type": "sistema_implantado",
                "year": "2022",
                "source_url": "https://agencia.fapesp.br/noticia/1",
                "confidence": "confirmed",
            },
        ],
    )
    report = tmp_path / "missing-report.md"

    first = import_ccd_outputs(cfg, csv_path=src, report_path=report)
    assert first["inserted"] == 2
    assert first["centers_with_outputs"] == 2

    outputs = {r["output_id"]: r for r in _read_csv(cfg.tables_dir / "outputs.csv")}
    crescimento = outputs["out_ccd_crescimento_urbano_metodologia_de_simulacao_de"]
    assert crescimento["year"] == "2024"
    assert crescimento["type"] == "plano_politica"
    assert crescimento["source_id"] == OUTPUTS_SOURCE_ID
    assert crescimento["doi"] == "" and crescimento["openalex_id"] == ""

    links = _read_csv(cfg.tables_dir / "output_centers.csv")
    assert {(r["output_id"], r["center_id"], r["link_method"]) for r in links} == {
        (
            "out_ccd_crescimento_urbano_metodologia_de_simulacao_de",
            "ccd_crescimento_urbano",
            "award_id",
        ),
        ("out_nutera_fabrica_de_produtos_celulares", "nutera", "award_id"),
    }

    sources = {r["source_id"] for r in _read_csv(cfg.tables_dir / "sources.csv")}
    assert OUTPUTS_SOURCE_ID in sources

    # Portal raiz e notícias não preenchem centers.url; call_year nunca muda.
    centers_after = {r["center_id"]: r for r in _read_csv(cfg.tables_dir / "centers.csv")}
    for cid in ("ccd_crescimento_urbano", "nutera"):
        assert centers_after[cid]["call_year"] == centers_before[cid]["call_year"]
        assert centers_after[cid]["url"] == centers_before[cid]["url"]

    snapshot = {
        name: (cfg.tables_dir / name).read_bytes()
        for name in ("outputs.csv", "output_centers.csv", "centers.csv", "sources.csv")
    }
    second = import_ccd_outputs(cfg, csv_path=src, report_path=report)
    assert (second["inserted"], second["updated"], second["removed"], second["urls_filled"]) == (
        0,
        0,
        0,
        0,
    )
    for name, content in snapshot.items():
        assert (cfg.tables_dir / name).read_bytes() == content


def test_import_ccd_urls_fills_empty_and_preserves_existing(tmp_path: Path) -> None:
    cfg = _tmp_paths(tmp_path)
    centers_path = cfg.tables_dir / "centers.csv"
    rows = _read_csv(centers_path)
    for r in rows:
        if r["center_id"] == "ccd_sb100":
            r["url"] = ""
        if r["center_id"] == "cp2b":
            r["url"] = "https://www.nipe.unicamp.br/cp2b/"
    _write_csv(centers_path, list(rows[0].keys()), rows)

    csv_file = _write_csv(
        tmp_path / "urls.csv",
        [
            "center_id",
            "acronym",
            "fapesp_process",
            "call_year",
            "official_url",
            "url_kind",
            "verification_method",
            "verified_at",
        ],
        [
            {
                "center_id": "ccd_sb100",
                "acronym": "CCD-SB100",
                "fapesp_process": "2024/00985-1",
                "call_year": "2023",
                "official_url": "https://sb100.org.br/",
                "url_kind": "site_proprio",
                "verification_method": "HTTP 200",
                "verified_at": "2026-12-04",
            },
            {
                "center_id": "cp2b",
                "acronym": "CP2b",
                "fapesp_process": "2024/01112-1",
                "call_year": "2023",
                "official_url": "https://cp2b.unicamp.br/",
                "url_kind": "site_proprio",
                "verification_method": "HTTP 200",
                "verified_at": "2026-12-04",
            },
            {
                "center_id": "ia4gov",
                "acronym": "IA4GOV",
                "fapesp_process": "2025/07198-8",
                "call_year": "2024",
                "official_url": "https://ccd.fapesp.br/",
                "url_kind": "fapesp_root",
                "verification_method": "generic",
                "verified_at": "2026-12-04",
            },
        ],
    )

    stats1 = import_ccd_urls(cfg, csv_path=csv_file)
    assert stats1["urls_filled"] == 1
    assert stats1["skipped_existing"] == 1
    assert stats1["skipped_invalid"] == 1

    after = {r["center_id"]: r for r in _read_csv(centers_path)}
    assert after["ccd_sb100"]["url"] == "https://sb100.org.br/"
    assert after["cp2b"]["url"] == "https://www.nipe.unicamp.br/cp2b/"

    # Idempotência
    snap = centers_path.read_text(encoding="utf-8")
    stats2 = import_ccd_urls(cfg, csv_path=csv_file)
    assert stats2["urls_filled"] == 0
    assert centers_path.read_text(encoding="utf-8") == snap


def test_import_ccd_enrichment_lote3_uses_its_own_source_and_is_idempotent(
    tmp_path: Path,
) -> None:
    cfg = _tmp_paths(tmp_path)
    cp_path = cfg.tables_dir / "center_problems.csv"
    links = [r for r in _read_csv(cp_path) if r["center_id"] != "lappi_gove"]
    _write_csv(cp_path, list(links[0].keys()), links)
    pp_path = cfg.tables_dir / "public_problems.csv"
    problems = [r for r in _read_csv(pp_path) if r["problem_id"] != "prob_lappi_gove"]
    _write_csv(pp_path, list(problems[0].keys()), problems)

    src_dir = tmp_path / "research" / "2026-12-ccd-problemas-territorios-lote3"
    src_dir.mkdir(parents=True)
    fields = [
        "center_acronym",
        "fapesp_process",
        "call_year",
        "demandante_acronym",
        "demandante_name",
        "role",
        "public_problem",
        "sdg_codes",
        "official_url",
        "evidence",
        "source_url",
        "confidence",
    ]
    src = _write_csv(
        src_dir / "center_problems_lote3.csv",
        fields,
        [
            {
                "center_acronym": "LAPPI-GOVE",
                "fapesp_process": "2026/04948-9",
                "call_year": "2025",
                "public_problem": "Governança energética municipal",
                "sdg_codes": "11;7",
                "evidence": "Apenas título oficial no portal.",
                "confidence": "to_verify",
            }
        ],
    )

    first = import_ccd_enrichment(cfg, csv_path=src)
    assert first["problems_inserted"] == 1
    assert first["roles_skipped_guard"] == 1

    link = next(r for r in _read_csv(cp_path) if r["center_id"] == "lappi_gove")
    assert link["source_id"] == PROBLEMS_LOTE3_SOURCE_ID
    assert link["evidence"].startswith("Problema público consolidado (lote 3)")
    problem = next(r for r in _read_csv(pp_path) if r["problem_id"] == link["problem_id"])
    assert problem["sdg"] == "7;11"
    assert problem["confidence"] == "to_verify"
    sources = {r["source_id"] for r in _read_csv(cfg.tables_dir / "sources.csv")}
    assert PROBLEMS_LOTE3_SOURCE_ID in sources

    second = import_ccd_enrichment(cfg, csv_path=src)
    assert second["problems_inserted"] == 0
