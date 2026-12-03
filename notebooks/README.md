# Notebooks de Exploração

Este diretório reúne notebooks exploratórios em **Python** e **R / Quarto (`.qmd`)** para análises complementares sobre `data/nexus.duckdb`, `data/nexus.gpkg` e `data/derived/*.csv`.

## Diretrizes

- Leia preferencialmente de `data/nexus.duckdb` ou `data/tables/*.csv` sem duplicar dados manualmente.
- Não inclua dados pessoais privados ou saídas de `_privado/` nos notebooks nem nos outputs renderizados.
- Execute `uv run nexus build` e `uv run nexus networks` antes de rodar notebooks que dependam das tabelas derivadas.
