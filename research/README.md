# Pesquisas Documentais (`research/`)

Este diretório armazena sínteses e levantamentos de pesquisa documental em formato Markdown, sempre acompanhados de URLs oficiais e referências verificáveis.

## Lotes

| Lote | Relatório | Tabelas brutas | Importação |
|---|---|---|---|
| 2026-12 deep research inicial (prompt 02) | [`2026-12-deep-research-inicial.md`](2026-12-deep-research-inicial.md) | [`2026-12-deep-research-inicial/`](2026-12-deep-research-inicial/) | `uv run nexus import deep-research` (ver [ADR 0003](../docs/decisions/0003-importacao-deep-research.md)) |
| 2026-12 portal CCD (ccd.fapesp.br, 115 centros) | — | [`2026-12-ccd-portal/`](2026-12-ccd-portal/) (retrato gerado pelo importador) | `uv run nexus import ccd-portal` (ver [ADR 0004](../docs/decisions/0004-importacao-portal-ccd.md)) |

As tabelas brutas de cada lote ficam como foram entregues. Correções vão para o importador, nunca para os arquivos do lote. O retrato do portal CCD é a exceção: é regenerado pelo importador a partir da página salva em `data/raw/`, que não é versionada.

## Convenções

- Nomeie arquivos com data e tema, por exemplo: `2026-12-deep-research-inicial.md`.
- Classifique afirmações conforme o nível de evidência (`confirmed`, `probable`, `to_verify`) antes de promovê-las para `data/tables/*.csv`.
- Nunca registre informações confidenciais da proposta FICA-SP aqui; material estratégico interno pertence exclusivamente a `_privado/`.
