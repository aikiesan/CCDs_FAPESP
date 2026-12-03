# Prompt 1: estruturar o repositório CCDs_FAPESP (rodar no Claude Code)

> Cole este texto numa sessão do Claude Code com acesso ao GitHub (`gh` autenticado na conta `aikiesan`).

---

## Contexto

Sou Lucas Nakamura Cerejo, pós-doutorando FAPESP no NIPE/Unicamp, vinculado ao CP2b (sempre escrito "CP2b", com b minúsculo). Estou preparando uma proposta FICA-SP (prazo de submissão: 26/02/2027).

A hipótese de partida é que os centros de pesquisa financiados pela FAPESP herdam o recorte setorial dos órgãos do governo estadual que os demandaram. Por isso, atuam sobre os mesmos territórios sem se comunicar. São eles:
- Centros de Ciência para o Desenvolvimento (CCD);
- Centros de Pesquisa, Inovação e Difusão (CEPID);
- Centros de Pesquisa em Engenharia / Centros de Pesquisa Aplicada (CPE/CPA);
- outros centros FAPESP.

Quero um repositório para **levantar, organizar, visualizar e estudar** essas interconexões. Ele deve ser alimentado aos poucos e mostrar a situação atual e o modelo vigente.

A análise tem três camadas:
1. **Matriz secretaria × centro × problema público**: de qual órgão cada centro nasceu e qual problema público ele ataca.
2. **Rede potencial** entre centros: temas, territórios (municípios) e parceiros públicos em comum.
3. **Rede real** entre centros: coautorias, pessoas compartilhadas e projetos conjuntos (Biblioteca Virtual da FAPESP, OpenAlex, Lattes).

**Lacuna = sinergia potencial alta com colaboração real baixa.** O caso aplicado é o NIPE/Unicamp: CP2b, CEP, CePIL e o centro de pesquisa ligado ao planejamento energético. Confirme o nome e a modalidade desse último, pois não sei se é "CPPLEI" ou outro.

## Tarefa

O repositório **já existe e é público**: https://github.com/aikiesan/CCDs_FAPESP. A cópia local fica em `A:\CCDs_FAPESP` e já contém `prompts/`, `_privado/` e um `.gitignore` que exclui `_privado/`. **Preserve essas pastas e as linhas existentes do `.gitignore`** (acrescente as suas, nunca sobrescreva), e nunca faça commit de nada em `_privado/`. Trabalhe a partir dessa pasta: inicialize o git apontando para o remoto se ainda não houver `.git` e estruture-o com a pasta, o modelo de dados e o pipeline mínimo descritos abaixo. Como está vazio, faça o primeiro commit em `main` só com README, LICENSE e .gitignore. O restante vai numa branch `feat/scaffold`, com PR para `main`.

**Como o repositório é público:**
- dados de pessoas só profissionais e já públicos (nome, ORCID, Lattes, papel no centro), sem e-mail pessoal, telefone ou CPF;
- `data/raw/` fica fora do git (só o `MANIFEST.csv` é versionado), para não republicar páginas de terceiros;
- nenhum segredo ou chave no código; o e-mail do OpenAlex vem de variável de ambiente.

### 1. Estrutura de pastas

```
CCDs_FAPESP/
├── README.md                 # propósito, pergunta, como alimentar, como visualizar (pt-BR)
├── CONTRIBUTING.md           # Conventional Commits, fluxo de dados, checklist de PR
├── CITATION.cff
├── LICENSE                   # código MIT
├── LICENSE-DATA              # dados CC BY 4.0
├── pyproject.toml            # Python ≥3.11, uv; deps: duckdb, pandas, frictionless, httpx, networkx, pyproj, geopandas
├── .github/
│   ├── workflows/validate.yml    # valida o datapackage a cada push/PR
│   ├── workflows/pages.yml       # publica viz/ no GitHub Pages
│   └── pull_request_template.md
├── commitlint.config.js
├── data/
│   ├── datapackage.json      # schema Frictionless de todas as tabelas (fonte da verdade)
│   ├── tables/               # CSVs versionados, um por entidade (ver modelo abaixo)
│   ├── raw/                  # páginas e exportações brutas (gitignored, exceto manifest)
│   ├── raw/MANIFEST.csv      # url, retrieved_at, sha256, path
│   └── reference/            # codebooks e taxonomias (temas, problemas públicos, ODS, secretarias SP)
├── src/nexus/
│   ├── collect/              # coletores: bv_fapesp.py, openalex.py, center_sites.py, sp_gov.py
│   ├── build.py              # CSV → DuckDB (data/nexus.duckdb) e GeoPackage
│   ├── networks.py           # rede potencial, rede real, lacunas
│   └── export.py             # JSONs leves para a visualização
├── notebooks/                # exploração (Python e R/Quarto)
├── research/                 # saídas de deep research em markdown, com fontes
├── docs/
│   ├── method.md             # definições operacionais de sinergia, colaboração e lacuna
│   ├── decisions/            # ADRs (0001-escopo.md, 0002-modelo-de-dados.md…)
│   └── glossary.md           # CCD, CEPID, CPE/CPA, BV FAPESP, intersetorialidade…
└── viz/                      # site estático (HTML + D3/MapLibre, sem build complexo)
    ├── index.html            # painel: contagens, filtros por programa/secretaria/instituição
    ├── matrix.html           # matriz secretaria × centro × problema público
    ├── network.html          # rede potencial × real, arestas de lacuna destacadas
    └── map.html              # municípios de atuação por centro (sobreposição territorial)
```

### 2. Modelo de dados (CSV + `datapackage.json`)

Regras gerais:
- Toda tabela tem `source_id` (chave para `sources`) e `confidence` (`confirmed` | `probable` | `to_verify`).
- Nenhuma linha entra sem fonte.
- Identificadores em inglês snake_case; textos de conteúdo em português.

| Tabela | Campos principais |
|---|---|
| `centers` | center_id, acronym, name, program (CCD, CEPID, CPE, CPA, other), host_institution, host_unit, city, start_date, end_date, status, fapesp_process, url, coordinator, summary |
| `public_partners` | partner_id, name, acronym, type (secretaria, agência, autarquia, prefeitura, empresa, outro), level (estadual, municipal, federal), current_name, former_names |
| `center_partners` | center_id, partner_id, role (demandante, co-financiador, parceiro), evidence |
| `public_problems` | problem_id, label, domain, sdg, sp_ppa_program (programa do PPA-SP, se houver) |
| `center_problems` | center_id, problem_id, evidence |
| `themes` | theme_id, label, parent_id (taxonomia controlada em `reference/`) |
| `center_themes` | center_id, theme_id, weight |
| `municipalities` | ibge_code, name, (geometria vem do IBGE no build, não versionada como CSV) |
| `center_territories` | center_id, ibge_code, activity_type (campo, piloto, parceria, dados), evidence |
| `people` | person_id, name, orcid, lattes_id, openalex_id (só dados profissionais públicos) |
| `center_people` | center_id, person_id, role, start, end |
| `outputs` | output_id, doi, openalex_id, title, year, type |
| `output_centers` | output_id, center_id, link_method (acknowledgement, award_id, author_affiliation) |
| `joint_projects` | project_id, fapesp_process, title, centers (lista) |
| `sources` | source_id, url, title, publisher, retrieved_at, raw_path, notes |

Arestas **derivadas** (geradas por `networks.py`, não editadas à mão):
- `edges_potential`: similaridade de temas (Jaccard), municípios em comum e mesmo parceiro público, com pesos configuráveis em `docs/method.md`.
- `edges_real`: coautorias, pessoas compartilhadas e projetos conjuntos.
- `edges_gap`: alto potencial e baixa colaboração real.

### 3. Pipeline mínimo funcionando

- `uv run nexus build`: valida o datapackage, carrega em DuckDB e exporta JSONs para `viz/data/`.
- `uv run nexus networks`: calcula as três redes e salva em `data/derived/`.
- Coletor **OpenAlex** funcional: busca trabalhos com financiamento FAPESP filtrando pelo número de processo de cada centro e grava em `outputs`/`output_centers`. Respeitar o polite pool: e-mail no User-Agent.
- Coletores de BV FAPESP e sites dos centros: apenas o esqueleto com TODO e a política de coleta (respeitar robots.txt, atraso entre requisições, cache em `raw/`).
- **Semente de dados**: os quatro centros do NIPE (CP2b, CEP, CePIL e o centro de planejamento energético), com `confidence: to_verify` onde não houver fonte confirmada. Não invente processos, datas nem coordenadores: deixe vazio e marque `to_verify`.

### 4. Visualização (GitHub Pages)

Site estático, sem framework pesado. Diretrizes:
- **Uma figura, uma mensagem.**
- Cor só quando carrega informação; paleta amigável a daltônicos; mesma codificação de cores em todas as páginas.
- Uma forma por programa (CCD, CEPID, CPE/CPA).
- Sem bordas pesadas, sem texto pequeno, tipografia consistente.
- Estética sóbria, sem cara de template ("anti AI slop").

As páginas:
- `network.html`: grafo force-directed com alternância "potencial | real | lacunas".
- `matrix.html`: heatmap secretaria × centro.
- `map.html`: municípios de SP coloridos pelo número de centros atuando.

### 5. Convenções obrigatórias

- **Commits e título do PR** em Conventional Commits, em inglês: `<tipo>(<escopo>): <descrição no imperativo>`, minúscula após os dois-pontos, sem ponto final, até 72 caracteres.
  - Tipos: feat, fix, perf, refactor, docs, test, build, ci, chore.
  - Escopos: data, schema, collect, build, networks, viz, docs, ci.
- **Sem nomes de comida** em branches, commits, PRs ou milestones.
- **Corpo do PR**: o que foi feito, o impacto nos dados (tabelas e campos), como testar e capturas do site.
- **Issues iniciais** abertas com `gh issue create`:
  1. levantar todos os CCDs (2019–2026);
  2. levantar os CEPIDs vigentes;
  3. levantar os CPE/CPA;
  4. mapear a secretaria de origem de cada centro;
  5. definir a taxonomia de temas e de problemas públicos;
  6. coletar publicações via OpenAlex;
  7. mapear os municípios de atuação;
  8. confirmar o nome e a modalidade do centro de planejamento energético do NIPE.
- **Milestones**: `v0.1 inventory`, `v0.2 networks`, `v0.3 nipe-case`, `v1.0 proposal-ready` (até 20/02/2027).

### 6. Ao terminar

Mostre a árvore final, o link do PR, a lista de issues e o comando para rodar o site localmente. Não faça merge sem a minha revisão.
