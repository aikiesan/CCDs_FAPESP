# ADR 0002: Modelo de Dados em CSV + Frictionless, DuckDB e Política Pública

- **Status**: Aceito
- **Data**: 2026-12-03

## Contexto

O repositório é **público** e será alimentado gradualmente por pesquisa documental, coletores automatizados (OpenAlex, BV FAPESP, sites institucionais) e revisão humana via Git/PRs. Precisamos de um formato legível em diffs do Git, validável automaticamente em CI e eficiente para consultas analíticas e geoespaciais.

## Decisão

1. **CSVs versionados como camada primária de curadoria**: todas as 15 entidades residem em `data/tables/*.csv` (UTF-8), com identificadores em inglês `snake_case` e textos de conteúdo em português.
2. **Schema Frictionless como fonte da verdade**: `data/datapackage.json` especifica tipos, chaves primárias, chaves estrangeiras e enumerações controladas. Nenhuma build é aceita sem passar por `frictionless.validate`.
3. **Rastreabilidade obrigatória**: todas as 14 tabelas de dados possuem `source_id` (FK para `sources.csv`) e `confidence` (`confirmed` | `probable` | `to_verify`).
4. **Camada analítica derivada fora de versionamento de texto**: `nexus build` materializa `data/nexus.duckdb` e `data/nexus.gpkg`, e `nexus networks` grava `data/derived/*.csv` e atualiza os JSONs leves em `viz/data/`.
5. **Governança de dados públicos e privacidade**:
   - `_privado/` permanece estritamente fora do git;
   - `data/raw/` não é versionado (apenas `data/raw/MANIFEST.csv` entra no git) para evitar republicação indevida de páginas de terceiros;
   - `people.csv` aceita apenas atributos profissionais públicos (`name`, `orcid`, `lattes_id`, `openalex_id`), sem e-mail pessoal, telefone ou CPF;
   - credenciais/contatos de API (ex.: `OPENALEX_EMAIL`) vêm exclusivamente de variáveis de ambiente.

## Consequências

- Diffs de contribuição de dados são facilmente revisáveis em PRs no GitHub.
- O pipeline local e o CI garantem integridade referencial antes de qualquer publicação no GitHub Pages.
