"""Carga das tabelas do repositório num PostGIS local (ver `docker-compose.yml`).

O banco é um espelho descartável: a fonte da verdade continua sendo
`data/datapackage.json` + `data/tables/*.csv`. A cada carga o schema é recriado:

- `nexus.<tabela>`: uma tabela por recurso do datapackage, com tipos, NOT NULL, CHECK dos
  domínios controlados, chave primária e chaves estrangeiras derivados do schema Frictionless;
- `nexus.municipalities.geom`: ponto em SIRGAS 2000 (EPSG:4674) a partir das coordenadas
  de referência de `nexus.config`;
- `derived.<arquivo>`: as redes e o portfólio de `data/derived/*.csv` (quando existirem);
- visões analíticas (`nexus.v_*`), por exemplo a agregação de parceiros pela secretaria-mãe.

`psycopg` fica no grupo opcional `postgres` (`uv run --group postgres nexus load postgres`).
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import pandas as pd

from nexus.config import SP_MUNICIPALITY_COORDS, Paths

SCHEMA = "nexus"
DERIVED_SCHEMA = "derived"

TYPE_MAP = {
    "string": "text",
    "integer": "bigint",
    "number": "double precision",
    "boolean": "boolean",
    "date": "date",
    "datetime": "timestamptz",
    "year": "integer",
}

VIEWS = {
    "v_partner_root": """
        CREATE VIEW {s}.v_partner_root AS
        WITH RECURSIVE chain AS (
            SELECT partner_id, partner_id AS root_id, parent_id, 0 AS depth
            FROM {s}.public_partners
            UNION ALL
            SELECT c.partner_id, p.partner_id, p.parent_id, c.depth + 1
            FROM chain c JOIN {s}.public_partners p ON p.partner_id = c.parent_id
            WHERE c.depth < 10
        )
        SELECT DISTINCT ON (partner_id) partner_id, root_id
        FROM chain ORDER BY partner_id, depth DESC
    """,
    "v_center_secretariat": """
        CREATE VIEW {s}.v_center_secretariat AS
        SELECT cp.center_id, c.acronym, c.program, c.call_year,
               r.root_id AS secretariat_id, root.name AS secretariat_name, root.level,
               cp.partner_id, cp.role, cp.confidence
        FROM {s}.center_partners cp
        JOIN {s}.centers c USING (center_id)
        JOIN {s}.v_partner_root r USING (partner_id)
        JOIN {s}.public_partners root ON root.partner_id = r.root_id
    """,
    "v_secretariat_summary": """
        CREATE VIEW {s}.v_secretariat_summary AS
        SELECT secretariat_id, secretariat_name, level,
               count(DISTINCT center_id) AS centers,
               count(DISTINCT center_id) FILTER (WHERE role = 'demandante') AS as_demandante,
               count(DISTINCT center_id) FILTER (WHERE program = 'CCD') AS ccd_centers
        FROM {s}.v_center_secretariat
        GROUP BY secretariat_id, secretariat_name, level
    """,
    "v_municipality_centers": """
        CREATE VIEW {s}.v_municipality_centers AS
        SELECT m.ibge_code, m.name, m.geom,
               count(DISTINCT t.center_id) AS centers,
               string_agg(DISTINCT t.center_id, ';') AS center_ids
        FROM {s}.municipalities m
        LEFT JOIN {s}.center_territories t USING (ibge_code)
        GROUP BY m.ibge_code, m.name, m.geom
    """,
}


# --------------------------------------------------------------------------------------
# Conexão
# --------------------------------------------------------------------------------------


def _read_dotenv(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        out[key.strip()] = value.strip().strip('"').strip("'")
    return out


def resolve_dsn(paths: Paths, dsn: str | None = None) -> str:
    """DSN explícita > NEXUS_PG_DSN > variáveis POSTGRES_* (ambiente ou .env) > padrão local."""
    if dsn:
        return dsn
    env = {**_read_dotenv(paths.root / ".env"), **os.environ}
    if env.get("NEXUS_PG_DSN"):
        return env["NEXUS_PG_DSN"]
    user = env.get("POSTGRES_USER", "nexus")
    password = env.get("POSTGRES_PASSWORD", "nexus")
    host = env.get("POSTGRES_HOST", "localhost")
    port = env.get("POSTGRES_PORT", "5432")
    db = env.get("POSTGRES_DB", "nexus")
    return f"postgresql://{user}:{password}@{host}:{port}/{db}"


# --------------------------------------------------------------------------------------
# DDL a partir do datapackage
# --------------------------------------------------------------------------------------


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _lit(value: Any) -> str:
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int | float):
        return repr(value)
    return "'" + str(value).replace("'", "''") + "'"


def table_ddl(resource: dict[str, Any], schema: str = SCHEMA) -> str:
    """CREATE TABLE com tipos, NOT NULL, CHECK e chave primária (FKs vêm depois da carga)."""
    table = f"{schema}.{_q(resource['name'])}"
    cols: list[str] = []
    for f in resource["schema"]["fields"]:
        name = _q(f["name"])
        sql_type = TYPE_MAP.get(f.get("type", "string"), "text")
        parts = [name, sql_type]
        cons = f.get("constraints", {})
        if cons.get("required"):
            parts.append("NOT NULL")
        if "enum" in cons:
            parts.append(f"CHECK ({name} IN ({', '.join(_lit(v) for v in cons['enum'])}))")
        if "minimum" in cons:
            parts.append(f"CHECK ({name} >= {_lit(cons['minimum'])})")
        if "maximum" in cons:
            parts.append(f"CHECK ({name} <= {_lit(cons['maximum'])})")
        if "pattern" in cons:
            parts.append(f"CHECK ({name} ~ {_lit(cons['pattern'])})")
        cols.append(" ".join(parts))
    pk = resource["schema"].get("primaryKey")
    if pk:
        pk = [pk] if isinstance(pk, str) else pk
        cols.append(f"PRIMARY KEY ({', '.join(_q(k) for k in pk)})")
    comment = ""
    if resource.get("description") or resource.get("title"):
        text = resource.get("title") or resource.get("description")
        comment = f";\nCOMMENT ON TABLE {table} IS {_lit(text)}"
    return f"CREATE TABLE {table} (\n  " + ",\n  ".join(cols) + "\n)" + comment


def foreign_key_ddl(resource: dict[str, Any], schema: str = SCHEMA) -> list[str]:
    out = []
    for i, fk in enumerate(resource["schema"].get("foreignKeys") or []):
        fields = fk["fields"] if isinstance(fk["fields"], list) else [fk["fields"]]
        ref = fk["reference"]
        ref_fields = ref["fields"] if isinstance(ref["fields"], list) else [ref["fields"]]
        ref_table = ref.get("resource") or resource["name"]  # "" = autorreferência
        name = _q(f"fk_{resource['name']}_{i}")
        out.append(
            f"ALTER TABLE {schema}.{_q(resource['name'])} ADD CONSTRAINT {name} "
            f"FOREIGN KEY ({', '.join(_q(f) for f in fields)}) "
            f"REFERENCES {schema}.{_q(ref_table)} ({', '.join(_q(f) for f in ref_fields)})"
        )
    return out


def _pandas_sql_type(series: pd.Series) -> str:
    if pd.api.types.is_bool_dtype(series):
        return "boolean"
    if pd.api.types.is_integer_dtype(series):
        return "bigint"
    if pd.api.types.is_float_dtype(series):
        return "double precision"
    return "text"


# --------------------------------------------------------------------------------------
# Carga
# --------------------------------------------------------------------------------------


def _copy_csv(cur: Any, table: str, csv_path: Path) -> int:
    """COPY do CSV; campo vazio sem aspas vira NULL (é como o pipeline grava os CSVs)."""
    header = csv_path.read_text(encoding="utf-8").splitlines()[0]
    columns = ", ".join(_q(c) for c in header.split(","))
    sql = f"COPY {table} ({columns}) FROM STDIN WITH (FORMAT csv, HEADER true)"
    with cur.copy(sql) as copy, csv_path.open("rb") as fh:
        while chunk := fh.read(1 << 20):
            copy.write(chunk)
    cur.execute(f"SELECT count(*) FROM {table}")
    return int(cur.fetchone()[0])


def load_postgres(
    paths: Paths | None = None, dsn: str | None = None, include_derived: bool = True
) -> dict[str, Any]:
    """Recria os schemas `nexus` e `derived` e carrega tabelas, geometrias e visões."""
    try:
        import psycopg
    except ImportError as exc:  # pragma: no cover - depende do grupo opcional
        raise RuntimeError(
            "psycopg não instalado. Use: uv run --group postgres nexus load postgres"
        ) from exc

    cfg = paths or Paths.from_root()
    pkg = json.loads(cfg.datapackage_path.read_text(encoding="utf-8"))
    resources = pkg["resources"]
    counts: dict[str, int] = {}

    with psycopg.connect(resolve_dsn(cfg, dsn)) as conn, conn.cursor() as cur:
        cur.execute("CREATE EXTENSION IF NOT EXISTS postgis")
        for schema in (SCHEMA, DERIVED_SCHEMA):
            cur.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE")
            cur.execute(f"CREATE SCHEMA {schema}")
        cur.execute(
            f"COMMENT ON SCHEMA {SCHEMA} IS "
            + _lit(f"Espelho de data/datapackage.json ({pkg.get('name', '')}); recriado pelo nexus")
        )

        for res in resources:
            cur.execute(table_ddl(res))
            csv_path = cfg.data_dir / res["path"]
            counts[res["name"]] = _copy_csv(cur, f"{SCHEMA}.{_q(res['name'])}", csv_path)
        for res in resources:
            for stmt in foreign_key_ddl(res):
                cur.execute(stmt)

        cur.execute(f"ALTER TABLE {SCHEMA}.municipalities ADD COLUMN geom geometry(Point, 4674)")
        cur.execute(f"SELECT ibge_code FROM {SCHEMA}.municipalities")
        located = 0
        for (code,) in cur.fetchall():
            coords = SP_MUNICIPALITY_COORDS.get(code)
            if coords is None:
                continue
            cur.execute(
                f"UPDATE {SCHEMA}.municipalities SET geom = "
                "ST_SetSRID(ST_MakePoint(%s, %s), 4674) WHERE ibge_code = %s",
                (coords[0], coords[1], code),
            )
            located += 1
        cur.execute(f"CREATE INDEX ON {SCHEMA}.municipalities USING gist (geom)")
        counts["municipalities_with_geom"] = located

        for stmt in VIEWS.values():
            cur.execute(stmt.format(s=SCHEMA))

        if include_derived and cfg.derived_dir.is_dir():
            for csv_path in sorted(cfg.derived_dir.glob("*.csv")):
                df = pd.read_csv(csv_path, nrows=5000)
                name = _q(csv_path.stem)
                cols = ", ".join(f"{_q(c)} {_pandas_sql_type(df[c])}" for c in df.columns)
                cur.execute(f"CREATE TABLE {DERIVED_SCHEMA}.{name} ({cols})")
                counts[f"{DERIVED_SCHEMA}.{csv_path.stem}"] = _copy_csv(
                    cur, f"{DERIVED_SCHEMA}.{name}", csv_path
                )

        conn.commit()
        cur.execute("ANALYZE")
    return counts
