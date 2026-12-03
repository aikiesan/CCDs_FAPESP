"""Validação Frictionless, carga em DuckDB, geração de GeoPackage e exportação JSON."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import duckdb
import geopandas as gpd
import pandas as pd
from frictionless import Package
from shapely.geometry import Point

from nexus.config import SP_MUNICIPALITY_COORDS, Paths
from nexus.export import export_all


class DataPackageValidationError(RuntimeError):
    """Erro levantado quando o datapackage Frictionless falha na validação."""


def validate_datapackage(paths: Paths | None = None) -> dict[str, Any]:
    """Valida todas as tabelas contra `data/datapackage.json` usando Frictionless."""
    cfg = paths or Paths.from_root()
    package = Package(str(cfg.datapackage_path))
    report = package.validate()
    if not report.valid:
        messages = []
        for task in report.tasks:
            for error in task.errors:
                messages.append(f"[{task.name}] {error.title}: {error.message}")
        detail = "\n".join(messages) if messages else "Erro desconhecido de validação Frictionless."
        raise DataPackageValidationError(f"Falha ao validar datapackage.json:\n{detail}")
    return {
        "valid": True,
        "resources": len(package.resources),
        "tasks": len(report.tasks),
    }


def _load_tables_into_duckdb(cfg: Paths) -> list[str]:
    loaded: list[str] = []
    con = duckdb.connect(str(cfg.duckdb_path))
    try:
        for csv_path in sorted(cfg.tables_dir.glob("*.csv")):
            table_name = csv_path.stem
            df = pd.read_csv(csv_path, dtype=str).fillna("")
            con.register("tmp_df", df)
            con.execute(f'CREATE OR REPLACE TABLE "{table_name}" AS SELECT * FROM tmp_df')
            loaded.append(table_name)

        if cfg.derived_dir.exists():
            for csv_path in sorted(cfg.derived_dir.glob("*.csv")):
                table_name = csv_path.stem
                df = pd.read_csv(csv_path).fillna("")
                con.register("tmp_derived", df)
                con.execute(f'CREATE OR REPLACE TABLE "{table_name}" AS SELECT * FROM tmp_derived')
                loaded.append(table_name)
    finally:
        con.close()
    return loaded


def _build_geopackage(cfg: Paths) -> Path:
    muni_df = pd.read_csv(cfg.tables_dir / "municipalities.csv", dtype=str).fillna("")
    terr_df = pd.read_csv(cfg.tables_dir / "center_territories.csv", dtype=str).fillna("")

    rows: list[dict[str, Any]] = []
    geometries: list[Point] = []
    for _, row in muni_df.iterrows():
        code = row["ibge_code"]
        coords = SP_MUNICIPALITY_COORDS.get(code)
        if coords is None:
            continue
        matched = terr_df[terr_df["ibge_code"] == code] if not terr_df.empty else pd.DataFrame()
        center_ids = sorted(matched["center_id"].unique().tolist()) if not matched.empty else []
        rows.append(
            {
                "ibge_code": code,
                "name": row["name"],
                "center_count": len(center_ids),
                "center_ids": ";".join(center_ids),
                "confidence": row["confidence"],
            }
        )
        geometries.append(Point(coords[0], coords[1]))

    if not rows:
        gdf = gpd.GeoDataFrame(
            {"ibge_code": [], "name": [], "center_count": [], "center_ids": [], "confidence": []},
            geometry=[],
            crs="EPSG:4326",
        )
    else:
        gdf = gpd.GeoDataFrame(rows, geometry=geometries, crs="EPSG:4326")

    gdf_sirgas = gdf.to_crs("EPSG:4674")
    gdf_sirgas.to_file(cfg.gpkg_path, layer="municipalities", driver="GPKG")
    return cfg.gpkg_path


def build_all(paths: Paths | None = None) -> dict[str, Any]:
    """Executa validação Frictionless, DuckDB, GeoPackage e exportação JSON."""
    cfg = paths or Paths.from_root()
    validation = validate_datapackage(cfg)
    loaded_tables = _load_tables_into_duckdb(cfg)
    gpkg_path = _build_geopackage(cfg)
    exported = export_all(cfg)
    return {
        "validation": validation,
        "duckdb_path": str(cfg.duckdb_path),
        "tables_loaded": loaded_tables,
        "gpkg_path": str(gpkg_path),
        "exported_json": {k: str(v) for k, v in exported.items()},
    }
