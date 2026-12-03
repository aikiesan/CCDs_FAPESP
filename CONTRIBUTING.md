# Guia de Contribuição

Obrigado pelo interesse em contribuir para o repositório **CCDs_FAPESP**. Este projeto é público e documenta centros de pesquisa apoiados pela FAPESP, suas relações com órgãos públicos do Estado de São Paulo, territórios de atuação e redes de colaboração.

## Regras de dados e privacidade

1. **Toda linha exige fonte**: nenhuma entrada em `data/tables/*.csv` pode ser adicionada sem um `source_id` válido (registrado em `data/tables/sources.csv`) e um valor em `confidence` (`confirmed`, `probable` ou `to_verify`).
2. **Sem dados inventados**: se processo FAPESP, data, coordenador ou município não tiver fonte verificada, deixe o campo vazio e marque `confidence` como `to_verify`.
3. **Somente dados públicos e profissionais**: para `people.csv` e `center_people.csv`, utilize apenas dados profissionais já públicos (nome, ORCID, Lattes, papel no centro). **Nunca** inclua e-mail pessoal, telefone, CPF ou documentos internos.
4. **`data/raw/` não é versionado**: arquivos brutos coletados ficam localmente em `data/raw/` (ignorados pelo git), exceto `data/raw/MANIFEST.csv`, que registra `url,retrieved_at,sha256,path`.
5. **Segredos**: nunca adicione chaves de API, senhas ou endereços pessoais no código. O coletor OpenAlex lê `OPENALEX_EMAIL` exclusivamente de variável de ambiente.
6. **Grafia oficial**: escreva **CP2b** sempre com `b` minúsculo.

## Fluxo de dados

1. Edite ou adicione registros em `data/tables/*.csv` (identificadores em inglês `snake_case`; conteúdos descritivos em português).
2. Caso utilize novas fontes, adicione-as primeiro em `data/tables/sources.csv`.
3. Valide o modelo e reconstrua os artefatos locais:
   ```bash
   uv run nexus build
   uv run nexus networks
   uv run pytest
   ```
4. Verifique se `viz/` renderiza corretamente com os novos dados (`uv run python -m http.server 8000 -d viz`).

## Convenção de commits e Pull Requests

Todos os commits e títulos de PR devem seguir **Conventional Commits** em inglês:

```text
<tipo>(<escopo>): <descrição no imperativo>
```

- **Minúscula** após os dois-pontos, **sem ponto final**, máximo de **72 caracteres**.
- **Tipos permitidos**: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`.
- **Escopos permitidos**: `data`, `schema`, `collect`, `build`, `networks`, `viz`, `docs`, `ci`.
- Não utilize nomes de comida em branches, commits, PRs ou milestones.

## Checklist de PR

- [ ] Alterações restritas ao escopo do PR (nada de `_privado/` ou arquivos temporários).
- [ ] Toda nova linha de dados possui `source_id` válido e `confidence`.
- [ ] `uv run nexus build` e `uv run nexus networks` executam sem erros.
- [ ] `uv run pytest` passa integralmente.
- [ ] Título do PR segue Conventional Commits (≤ 72 caracteres, inglês, imperativo).
