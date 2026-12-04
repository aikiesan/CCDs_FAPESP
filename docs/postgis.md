# Banco PostGIS local (Docker)

O PostGIS é opcional. Use-o para consultar as tabelas com SQL, conectar QGIS, Metabase ou DBeaver, ou dividir o banco com outras pessoas na mesma máquina.

A fonte da verdade continua sendo `data/datapackage.json` + `data/tables/*.csv`. O banco é um espelho descartável: cada carga apaga e recria os schemas.

## Subir e carregar

```bash
cp .env.example .env            # opcional: usuário, senha e porta
docker compose up -d postgis    # PostGIS 16 / 3.4, só em 127.0.0.1
uv run nexus build              # garante tabelas válidas
uv run nexus networks           # gera data/derived/*.csv
uv run --group postgres nexus load postgres
```

Conexão padrão: `postgresql://nexus:nexus@localhost:5432/nexus`. Para usar outra:

- defina `NEXUS_PG_DSN`, as variáveis `POSTGRES_*` (no ambiente ou no `.env`), ou
- passe `--dsn` ao comando.

Os dados ficam no volume Docker `nexus_pgdata`.

- `docker compose stop postgis` para o contêiner e mantém o volume.
- `docker compose down -v` apaga o volume.

## O que é criado

| Objeto | Conteúdo |
|---|---|
| `nexus.<tabela>` | Os 16 recursos do datapackage. Tipos, `NOT NULL`, `CHECK` dos domínios, chaves primárias e as 28 chaves estrangeiras vêm do schema Frictionless. Se um CSV viola o schema, a carga falha. |
| `nexus.municipalities.geom` | Ponto em SIRGAS 2000 (EPSG:4674), com índice GiST. |
| `derived.*` | `edges_potential`, `edges_real`, `edges_gap` e `bv_center_portfolio`, quando `data/derived/` existe. Use `--no-derived` para pular. |
| `nexus.v_partner_root` | Cada parceiro associado ao órgão raiz pela cadeia de `parent_id` (ex.: IAC → SAA). |
| `nexus.v_center_secretariat` | Vínculos centro–parceiro agregados pela secretaria-mãe. |
| `nexus.v_secretariat_summary` | Por secretaria/órgão raiz: centros, centros em que é `demandante` e CCDs. |
| `nexus.v_municipality_centers` | Municípios com geometria e contagem de centros (camada para SIG). |

## Exemplos

```sql
-- Secretarias com mais centros
SELECT * FROM nexus.v_secretariat_summary ORDER BY centers DESC LIMIT 10;

-- Lacunas prioritárias com os nomes dos centros
SELECT g.source, a.acronym, g.target, b.acronym, g.gap_score, g.shared_partners
FROM derived.edges_gap g
JOIN nexus.centers a ON a.center_id = g.source
JOIN nexus.centers b ON b.center_id = g.target
WHERE g.is_priority_gap
ORDER BY g.gap_score DESC LIMIT 20;
```

## Dados brutos da BV FAPESP

Os quatro exports da BV FAPESP (~744 MB em `data/raw/bv_fapesp/`) não são carregados. O banco recebe só o que o importador já curou em `data/tables/`. Para consultar os ~300 mil processos brutos, o próximo passo seria um schema `raw` alimentado pelo próprio importador.
