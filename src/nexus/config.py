"""Configurações centrais de caminhos, pesos de rede e coordenadas de referência."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path


def find_repo_root(start: Path | None = None) -> Path:
    """Localiza a raiz do repositório a partir de `data/datapackage.json` ou `pyproject.toml`."""
    origin = (start or Path(__file__).resolve()).resolve()
    for candidate in [origin, *origin.parents]:
        if (candidate / "data" / "datapackage.json").exists():
            return candidate
        if (candidate / "pyproject.toml").exists():
            return candidate
    return Path.cwd()


@dataclass(frozen=True)
class Paths:
    """Caminhos padrão derivados da raiz do repositório."""

    root: Path
    data_dir: Path
    tables_dir: Path
    raw_dir: Path
    manifest_path: Path
    derived_dir: Path
    reference_dir: Path
    datapackage_path: Path
    duckdb_path: Path
    gpkg_path: Path
    viz_dir: Path
    viz_data_dir: Path

    @classmethod
    def from_root(cls, root: Path | None = None) -> Paths:
        repo = (root or find_repo_root()).resolve()
        data_dir = repo / "data"
        viz_dir = repo / "viz"
        return cls(
            root=repo,
            data_dir=data_dir,
            tables_dir=data_dir / "tables",
            raw_dir=data_dir / "raw",
            manifest_path=data_dir / "raw" / "MANIFEST.csv",
            derived_dir=data_dir / "derived",
            reference_dir=data_dir / "reference",
            datapackage_path=data_dir / "datapackage.json",
            duckdb_path=data_dir / "nexus.duckdb",
            gpkg_path=data_dir / "nexus.gpkg",
            viz_dir=viz_dir,
            viz_data_dir=viz_dir / "data",
        )


DEFAULT_POTENTIAL_WEIGHTS = {
    "theme": 0.50,
    "territory": 0.30,
    "partner": 0.20,
}

REAL_SATURATION_TAU = 3.0
GAP_PRIORITY_MIN_POTENTIAL = 0.25
GAP_PRIORITY_MAX_REAL = 0.25

FAPESP_OPENALEX_FUNDER_ID = "F4320320997"
REPO_URL = "https://github.com/aikiesan/CCDs_FAPESP"

# Centróides de contingência (lon, lat em WGS84) para municípios paulistas sem polígono local.
_FALLBACK_COORDS: dict[str, tuple[float, float]] = {
    "3509502": (-47.0608, -22.9056),  # Campinas
    "3550308": (-46.6333, -23.5505),  # São Paulo
    "3548906": (-47.8911, -22.0175),  # São Carlos
    "3543402": (-47.8103, -21.1775),  # Ribeirão Preto
    "3549904": (-45.8872, -23.1791),  # São José dos Campos
    "3538709": (-47.6492, -22.7253),  # Piracicaba
    "3506003": (-49.0606, -22.3147),  # Bauru
    "3507506": (-48.4450, -22.8858),  # Botucatu
    "3503208": (-48.1758, -21.7944),  # Araraquara
    "3541406": (-51.3889, -22.1256),  # Presidente Prudente
    "3549805": (-49.3794, -20.8197),  # São José do Rio Preto
    "3552205": (-47.4581, -23.5017),  # Sorocaba
    # Fonte: kelvins/municipios-brasileiros (consulta em 2026-12-03).
    "3506508": (-50.3432, -21.2910),  # Birigui
    "3539301": (-47.4257, -21.9960),  # Pirassununga
    "3540002": (-50.1760, -22.1070),  # Pompéia
    "3555000": (-50.5191, -21.9335),  # Tupã
    "3543907": (-47.5546, -22.3984),  # Rio Claro
    # Municípios sede adicionais identificados nos exports da BV FAPESP (IBGE).
    "3508009": (-48.5958, -23.7977),  # Buri
    "3524303": (-48.3100, -21.2500),  # Jaboticabal
    "3526902": (-47.4100, -22.5700),  # Limeira
    "3533403": (-47.2960, -22.7780),  # Nova Odessa
    "3546702": (-47.5300, -22.4570),  # Santa Gertrudes
    "3547809": (-46.5317, -23.6564),  # Santo André
    "3548807": (-46.5721, -23.6064),  # São Caetano do Sul
}

_FALLBACK_NAMES: dict[str, str] = {
    "3509502": "Campinas",
    "3550308": "São Paulo",
    "3548906": "São Carlos",
    "3543402": "Ribeirão Preto",
    "3549904": "São José dos Campos",
    "3538709": "Piracicaba",
    "3506003": "Bauru",
    "3507506": "Botucatu",
    "3503208": "Araraquara",
    "3541406": "Presidente Prudente",
    "3549805": "São José do Rio Preto",
    "3552205": "Sorocaba",
    "3506508": "Birigui",
    "3539301": "Pirassununga",
    "3540002": "Pompéia",
    "3555000": "Tupã",
    "3543907": "Rio Claro",
    "3508009": "Buri",
    "3524303": "Jaboticabal",
    "3526902": "Limeira",
    "3533403": "Nova Odessa",
    "3546702": "Santa Gertrudes",
    "3547809": "Santo André",
    "3548807": "São Caetano do Sul",
}


def _load_sp_municipalities() -> tuple[dict[str, tuple[float, float]], dict[str, str]]:
    """Carrega os 645 municípios paulistas de `data/reference/sp_municipalities.csv`."""
    coords = dict(_FALLBACK_COORDS)
    names = dict(_FALLBACK_NAMES)
    csv_path = find_repo_root() / "data" / "reference" / "sp_municipalities.csv"
    if not csv_path.exists():
        return coords, names
    with csv_path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            code = (row.get("ibge_code") or "").strip()
            name = (row.get("name") or "").strip()
            lon_raw = (row.get("lon") or "").strip()
            lat_raw = (row.get("lat") or "").strip()
            if code and name:
                names[code] = name
                if lon_raw and lat_raw:
                    coords[code] = (float(lon_raw), float(lat_raw))
    return coords, names


SP_MUNICIPALITY_COORDS, SP_MUNICIPALITY_NAMES = _load_sp_municipalities()
