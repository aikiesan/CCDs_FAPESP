"""Interface de linha de comando (`nexus`) para o pipeline CCDs_FAPESP."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence

from nexus.build import build_all, validate_datapackage
from nexus.collect.bv_fapesp import collect_bv_fapesp
from nexus.collect.center_sites import collect_center_sites
from nexus.collect.openalex import collect_openalex
from nexus.collect.sp_gov import collect_sp_gov
from nexus.config import DEFAULT_POTENTIAL_WEIGHTS, Paths
from nexus.export import export_all
from nexus.networks import compute_networks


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

    col_sub.add_parser("bv-fapesp", help="Esqueleto do coletor da BV FAPESP.")
    col_sub.add_parser("center-sites", help="Esqueleto do coletor de sites dos centros.")
    col_sub.add_parser("sp-gov", help="Esqueleto do coletor de documentos do Governo de SP.")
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
            collect_bv_fapesp(paths)
        elif args.source == "center-sites":
            collect_center_sites(paths)
        elif args.source == "sp-gov":
            collect_sp_gov(paths)

    return 1


if __name__ == "__main__":
    sys.exit(main())
