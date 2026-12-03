## O que foi feito

<!-- Descreva de forma objetiva as alterações realizadas neste PR. -->

## Impacto nos dados (tabelas e campos)

<!-- Liste tabelas em data/tables/, campos ou schemas em data/datapackage.json afetados. Caso não haja impacto nos dados, indique "Sem alteração no modelo de dados". -->

## Como testar

```bash
uv sync
uv run nexus build
uv run nexus networks
uv run pytest
uv run python -m http.server 8000 -d viz
```

## Capturas do site

<!-- Anexe capturas ou descreva o comportamento verificado em index.html, matrix.html, network.html e map.html. -->

## Checklist

- [ ] Nenhum arquivo de `_privado/` ou dado bruto não autorizado foi incluído.
- [ ] Nenhum dado pessoal privado (e-mail pessoal, telefone, CPF) ou segredo foi incluído.
- [ ] Toda linha adicionada em `data/tables/*.csv` possui `source_id` e `confidence`.
- [ ] `uv run nexus build`, `uv run nexus networks` e `uv run pytest` passaram.
- [ ] Título do PR segue Conventional Commits (`<tipo>(<escopo>): <descrição>`, ≤ 72 caracteres).
