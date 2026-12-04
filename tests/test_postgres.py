"""Testes da geração de DDL para o PostGIS (sem banco: a carga real fica para o uso local)."""

from __future__ import annotations

import json
from pathlib import Path

from nexus.config import Paths
from nexus.postgres import foreign_key_ddl, resolve_dsn, table_ddl


def _resource(name: str) -> dict:
    pkg = json.loads(Paths.from_root().datapackage_path.read_text(encoding="utf-8"))
    return next(r for r in pkg["resources"] if r["name"] == name)


def test_table_ddl_maps_types_constraints_and_primary_key() -> None:
    ddl = table_ddl(_resource("centers"))
    assert ddl.startswith('CREATE TABLE nexus."centers"')
    assert '"center_id" text NOT NULL' in ddl
    assert '"start_year" bigint' in ddl
    assert '"start_date" date' in ddl
    assert "CHECK (\"program\" IN ('CCD', 'CEPID', 'CPE', 'CPA', 'other'))" in ddl
    assert 'PRIMARY KEY ("center_id")' in ddl
    territories = table_ddl(_resource("center_territories"))
    assert "CHECK (\"ibge_code\" ~ '^[0-9]{7}$')" in territories


def test_foreign_keys_include_self_reference() -> None:
    stmts = foreign_key_ddl(_resource("public_partners"))
    assert any(
        'FOREIGN KEY ("parent_id") REFERENCES nexus."public_partners" ("partner_id")' in s
        for s in stmts
    )
    assert any('REFERENCES nexus."sources" ("source_id")' in s for s in stmts)


def test_resolve_dsn_precedence(tmp_path: Path, monkeypatch) -> None:
    (tmp_path / "data").mkdir()
    (tmp_path / ".env").write_text("POSTGRES_PASSWORD=segredo\nPOSTGRES_PORT=5433\n")
    cfg = Paths.from_root(tmp_path)
    for var in ["NEXUS_PG_DSN", "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_PORT"]:
        monkeypatch.delenv(var, raising=False)
    assert resolve_dsn(cfg) == "postgresql://nexus:segredo@localhost:5433/nexus"
    monkeypatch.setenv("NEXUS_PG_DSN", "postgresql://a:b@h:1/d")
    assert resolve_dsn(cfg) == "postgresql://a:b@h:1/d"
    assert resolve_dsn(cfg, "postgresql://x@y/z") == "postgresql://x@y/z"
