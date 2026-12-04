# CCDs_FAPESP — Rede de Centros de Pesquisa FAPESP e Recortes Setoriais

Repositório aberto para **levantar, organizar, visualizar e estudar** as interconexões entre centros de pesquisa apoiados pela FAPESP no Estado de São Paulo (CCD, CEPID, CPE/CPA e modalidades correlatas), com foco inicial no caso aplicado do NIPE/Unicamp (CP2b, CEP, CePIL e iniciativa de planejamento energético integrado), no contexto da preparação de proposta FICA-SP.

## Pergunta e hipótese central

Os centros de pesquisa financiados pela FAPESP tendem a herdar o recorte setorial das secretarias e órgãos estaduais que os demandaram. Como consequência, diferentes centros frequentemente atuam sobre os mesmos problemas públicos e territórios paulistas sem articulação efetiva entre si.

A análise organiza-se em três camadas:

1. **Matriz secretaria × centro × problema público**: de qual órgão estadual ou parceiro cada centro nasceu e qual problema público ataca.
2. **Rede potencial** (`edges_potential`): aproximação estrutural entre centros por temas em comum (similaridade de Jaccard), municípios de atuação compartilhados e parceiros públicos em comum.
3. **Rede real** (`edges_real`): vínculos observáveis de colaboração por coautorias científicas, pessoas compartilhadas e projetos conjuntos (Biblioteca Virtual da FAPESP, OpenAlex, Lattes/ORCID).

**Lacuna (`edges_gap`)**: pares de centros com **alta sinergia potencial** e **baixa colaboração real**.

## Estrutura do repositório

```text
CCDs_FAPESP/
├── data/
│   ├── datapackage.json      # Schema Frictionless (fonte da verdade)
│   ├── tables/               # CSVs normalizados e versionados
│   ├── reference/            # Codebooks e taxonomias controladas
│   ├── raw/                  # Páginas e respostas brutas (gitignored, exceto MANIFEST.csv)
│   └── derived/              # Redes calculadas (geradas via CLI)
├── src/nexus/
│   ├── collect/              # Coletores (OpenAlex funcional; esqueletos BV FAPESP, sites, gov SP)
│   ├── build.py              # Validação Frictionless + DuckDB + GeoPackage + exportação
│   ├── networks.py           # Cálculo de rede potencial, rede real e lacunas
│   └── export.py             # Exportação de JSONs leves para viz/data/
├── docs/                     # Metodologia, glossário e ADRs
├── notebooks/                # Exploração em Python e R/Quarto
├── research/                 # Sínteses de pesquisa documental com fontes
└── viz/                      # Site estático (HTML + CSS + D3/MapLibre)
```

## Modelo de dados e governança

- **Fonte da verdade**: [`data/datapackage.json`](data/datapackage.json) descreve todas as 16 tabelas em `data/tables/`, seus tipos, chaves primárias, chaves estrangeiras e domínios controlados.
- **Rastreabilidade obrigatória**: toda linha de dados referencia um `source_id` válido em `sources.csv` e declara um nível de confiança (`confirmed`, `probable` ou `to_verify`).
- **Dados públicos e privacidade**: apenas informações profissionais e já públicas sobre pesquisadores (nome, ORCID, Lattes, papel no centro). Sem e-mails pessoais, telefones ou CPF. O e-mail para o *polite pool* do OpenAlex deve ser fornecido pela variável de ambiente `OPENALEX_EMAIL`.
- **Dados brutos (`data/raw/`)**: mantidos fora do controle de versão; apenas `data/raw/MANIFEST.csv` (URL, data de coleta, SHA-256 e caminho local) é versionado.

## Como instalar e executar o pipeline

Requer Python `>=3.11` e [`uv`](https://docs.astral.sh/uv/).

```bash
# 1. Instalar dependências
uv sync

# 2. (Opcional) Reimportar o lote de deep research de research/ para data/tables/
uv run nexus import deep-research

# 3. (Opcional) Reimportar o inventário oficial dos 115 CCDs de ccd.fapesp.br
#    Requer a página salva em data/raw/ccd_portal/ccd_portal_AAAA-MM-DD.html
#    (e, para o MANIFEST, ccd_sobre_AAAA-MM-DD.html); ver ADR 0004.
uv run nexus import ccd-portal

# 4. Validar o datapackage, gerar data/nexus.duckdb, data/nexus.gpkg e viz/data/*.json
uv run nexus build

# 5. Calcular rede potencial, rede real e lacunas (gera data/derived/*.csv e atualiza viz/data/)
uv run nexus networks

# 6. Coletar publicações via OpenAlex (polite pool via variável de ambiente)
# PowerShell: $env:OPENALEX_EMAIL="seu.email@instituicao.br"
# Bash: export OPENALEX_EMAIL="seu.email@instituicao.br"
uv run nexus collect openalex
```

## Banco PostGIS local (opcional)

Para consultar os dados com SQL ou SIG, há um PostGIS em Docker (`docker-compose.yml`), recriado a partir do datapackage:

```bash
docker compose up -d postgis
uv run --group postgres nexus load postgres
```

Detalhes, visões analíticas e exemplos em [`docs/postgis.md`](docs/postgis.md).

## Como visualizar o site localmente

O diretório `viz/` é um site estático compatível com GitHub Pages. O código das páginas é TypeScript em `viz/src/` (modo estrito), empacotado com esbuild em `viz/js/`, que fica versionado: o site abre sem nenhuma etapa de build, e o CI confere que `viz/js/` corresponde ao código-fonte.

Ao alterar `viz/src/`, recompile e versione `viz/js/` junto (Node.js 22 ou mais recente):

```bash
cd viz
npm ci
npm run typecheck   # tsc --noEmit, sem erros
npm run build       # gera viz/js/
npm run watch       # opcional: recompila a cada alteração, com sourcemaps
```

As cinco vistas analíticas (matriz, redes, linha do tempo, mapa e temas) são bancadas de exploração: a partir de 960 px de largura a página não rola e a roda do mouse só aproxima o gráfico; filtros e inspetor são gavetas laterais; Esc fecha o inspetor, F reenquadra e `/` busca um centro. Em telas menores tudo empilha, a página rola normalmente e o zoom pede Ctrl + roda ou dois dedos.

Com Docker Desktop, o serviço `viz` serve o diretório com nginx em <http://localhost:8080> (porta em `VIZ_PORT`); edições em `viz/` aparecem ao recarregar a página:

```bash
docker compose up -d viz
```

Sem Docker:

```bash
uv run python -m http.server 8000 -d viz
```

Acesse `http://localhost:8000` no navegador para explorar o painel (`index.html`), a matriz secretaria × centro (`matrix.html`), o grafo de redes (`network.html`), a linha do tempo (`timeline.html`), o mapa territorial (`map.html`) e os temas (`themes.html`).

## Licenças

- **Código**: [MIT](LICENSE)
- **Dados e documentação**: [CC BY 4.0](LICENSE-DATA)

Veja [CONTRIBUTING.md](CONTRIBUTING.md) para diretrizes de contribuição, commits e pull requests.
