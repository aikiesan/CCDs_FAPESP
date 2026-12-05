"""Interface de linha de comando (`nexus`) para o pipeline CCDs_FAPESP."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path

from nexus.build import build_all, validate_datapackage
from nexus.collect.bv_fapesp import collect_bv_fapesp, import_bv_fapesp
from nexus.collect.ccd_enrichment import (
    import_ccd_enrichment,
    import_ccd_outputs,
    import_ccd_roles,
    import_ccd_territories,
    import_ccd_urls,
)
from nexus.collect.ccd_portal import import_ccd_portal
from nexus.collect.center_sites import collect_center_sites
from nexus.collect.deep_research import DEFAULT_BATCH, import_deep_research
from nexus.collect.openalex import collect_openalex
from nexus.collect.sp_gov import collect_sp_gov
from nexus.config import DEFAULT_POTENTIAL_WEIGHTS, Paths
from nexus.export import export_all
from nexus.networks import compute_networks
from nexus.postgres import load_postgres


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="nexus",
        description="Pipeline de dados, redes e visualização do repositório CCDs_FAPESP.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("validate", help="Valida data/datapackage.json via Frictionless.")
    sub.add_parser("build", help="Valida dados, gera DuckDB, GeoPackage e JSONs em viz/data/.")
    sub.add_parser("export", help="Reexporta apenas os JSONs leves em viz/data/.")

    net_p = sub.add_parser("networks", help="Calcula rede potencial, rede real e lacunas.")
    net_p.add_argument(
        "--w-theme", type=float, default=DEFAULT_POTENTIAL_WEIGHTS["theme"], help="Peso de temas."
    )
    net_p.add_argument(
        "--w-territory",
        type=float,
        default=DEFAULT_POTENTIAL_WEIGHTS["territory"],
        help="Peso de municípios.",
    )
    net_p.add_argument(
        "--w-partner",
        type=float,
        default=DEFAULT_POTENTIAL_WEIGHTS["partner"],
        help="Peso de parceiros públicos.",
    )

    col_p = sub.add_parser("collect", help="Executa coletores de fontes externas.")
    col_sub = col_p.add_subparsers(dest="source", required=True)

    oa_p = col_sub.add_parser("openalex", help="Coleta publicações FAPESP via OpenAlex.")
    oa_p.add_argument("--center", default=None, help="Filtra um center_id específico.")
    oa_p.add_argument("--dry-run", action="store_true", help="Apenas inspeciona os alvos.")

    col_sub.add_parser(
        "bv-fapesp",
        help="Importa dumps locais da BV FAPESP em data/raw/bv_fapesp/.",
    )
    col_sub.add_parser("center-sites", help="Esqueleto do coletor de sites dos centros.")
    col_sub.add_parser("sp-gov", help="Esqueleto do coletor de documentos do Governo de SP.")

    imp_p = sub.add_parser("import", help="Importa lotes de pesquisa para data/tables/.")
    imp_sub = imp_p.add_subparsers(dest="source", required=True)
    dr_p = imp_sub.add_parser(
        "deep-research", help="Normaliza as tabelas de research/<lote>/ (upsert idempotente)."
    )
    dr_p.add_argument("--batch", default=DEFAULT_BATCH, help="Pasta do lote em research/.")
    cp_p = imp_sub.add_parser(
        "ccd-portal",
        help="Importa o inventário oficial de ccd.fapesp.br salvo em data/raw/ccd_portal/.",
    )
    cp_p.add_argument("--html", default=None, help="Página salva (padrão: a mais recente).")
    bv_p = imp_sub.add_parser(
        "bv-fapesp",
        help="Importa os CSVs oficiais da BV FAPESP salvos em data/raw/bv_fapesp/.",
    )
    bv_p.add_argument("--raw-dir", default=None, help="Diretório com os CSVs da BV FAPESP.")
    bv_p.add_argument(
        "--include-fellows",
        action="store_true",
        help="Inclui bolsistas e supervisores vinculados em people/center_people.",
    )
    roles_p = imp_sub.add_parser(
        "ccd-roles",
        help="Importa papéis documentais de editais para data/tables/center_partners.csv.",
    )
    roles_p.add_argument("--csv", default=None, help="CSV de papéis (opcional).")
    terr_p = imp_sub.add_parser(
        "ccd-territories",
        help="Importa territórios municipais para data/tables/center_territories.csv.",
    )
    terr_p.add_argument("--csv", default=None, help="CSV de territórios (opcional).")
    terr_p.add_argument("--source-id", default=None, help="source_id explícito do lote (opcional).")
    enr_p = imp_sub.add_parser(
        "ccd-enrichment",
        help="Importa problemas públicos, ODS, URLs e papéis validados (ADR 0004).",
    )
    enr_p.add_argument("--csv", default=None, help="CSV de enriquecimento (opcional).")
    enr_p.add_argument("--source-id", default=None, help="source_id explícito do lote (opcional).")
    out_p = imp_sub.add_parser(
        "ccd-outputs",
        help="Importa entregas de políticas públicas para outputs/output_centers.",
    )
    out_p.add_argument("--csv", default=None, help="CSV de entregas (opcional).")
    urls_p = imp_sub.add_parser(
        "ccd-urls",
        help="Preenche URLs oficiais verificadas em data/tables/centers.csv.",
    )
    urls_p.add_argument("--csv", default=None, help="CSV de URLs verificadas (opcional).")
    load_p = sub.add_parser("load", help="Carrega as tabelas num banco externo.")
    load_sub = load_p.add_subparsers(dest="target", required=True)
    pg_p = load_sub.add_parser(
        "postgres", help="Recria os schemas nexus/derived no PostGIS (docker-compose.yml)."
    )
    pg_p.add_argument("--dsn", default=None, help="DSN (padrão: NEXUS_PG_DSN ou POSTGRES_*).")
    pg_p.add_argument("--no-derived", action="store_true", help="Não carrega data/derived/.")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    paths = Paths.from_root()

    if args.command == "validate":
        result = validate_datapackage(paths)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    if args.command == "build":
        result = build_all(paths)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    if args.command == "export":
        exported = export_all(paths)
        print(json.dumps({k: str(v) for k, v in exported.items()}, ensure_ascii=False, indent=2))
        return 0

    if args.command == "networks":
        tables = compute_networks(
            paths=paths,
            w_theme=args.w_theme,
            w_territory=args.w_territory,
            w_partner=args.w_partner,
        )
        summary = {name: int(len(df)) for name, df in tables.items()}
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0

    if args.command == "collect":
        if args.source == "openalex":
            result = collect_openalex(paths=paths, center_filter=args.center, dry_run=args.dry_run)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.source == "bv-fapesp":
            result = collect_bv_fapesp(paths)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        elif args.source == "center-sites":
            collect_center_sites(paths)
        elif args.source == "sp-gov":
            collect_sp_gov(paths)

    if args.command == "import" and args.source == "deep-research":
        counts = import_deep_research(paths=paths, batch=args.batch)
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    if args.command == "import" and args.source == "ccd-portal":
        counts = import_ccd_portal(paths=paths, html_path=args.html)
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    if args.command == "import" and args.source == "bv-fapesp":
        counts = import_bv_fapesp(
            paths=paths,
            raw_dir=Path(args.raw_dir) if args.raw_dir else None,
            include_fellows=args.include_fellows,
        )
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    if args.command == "import" and args.source == "ccd-roles":
        counts = import_ccd_roles(
            paths=paths, csv_path=Path(args.csv) if args.csv else None
        )
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    if args.command == "import" and args.source == "ccd-territories":
        counts = import_ccd_territories(
            paths=paths,
            csv_path=Path(args.csv) if args.csv else None,
            source_id=args.source_id,
        )
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    if args.command == "import" and args.source == "ccd-enrichment":
        counts = import_ccd_enrichment(
            paths=paths,
            csv_path=Path(args.csv) if args.csv else None,
            source_id=args.source_id,
        )
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    if args.command == "import" and args.source == "ccd-outputs":
        counts = import_ccd_outputs(
            paths=paths, csv_path=Path(args.csv) if args.csv else None
        )
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    if args.command == "import" and args.source == "ccd-urls":
        counts = import_ccd_urls(paths=paths, csv_path=Path(args.csv) if args.csv else None)
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    if args.command == "load" and args.target == "postgres":
        counts = load_postgres(paths=paths, dsn=args.dsn, include_derived=not args.no_derived)
        print(json.dumps(counts, ensure_ascii=False, indent=2))
        return 0

    return 1


if __name__ == "__main__":
    sys.exit(main())
