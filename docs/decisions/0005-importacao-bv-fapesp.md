# ADR 0005: Importação dos arquivos oficiais da Biblioteca Virtual da FAPESP

- **Status**: Aceito
- **Data**: 2026-12-03

## Contexto

Foram obtidos quatro arquivos CSV oficiais exportados da Biblioteca Virtual da FAPESP (`bv.fapesp.br`, atualizados em 2026-11-30), totalizando ~744 MB e ~300 mil registros de auxílios e bolsas (`auxilios_em_andamento.csv`, `auxilios_concluidos.csv`, `bolsas_no_brasil_em_andamento.csv`, `bolsas_no_brasil_concluidas.csv`).

A inspeção empírica revelou particularidades estruturais nesses exports:
1. O cabeçalho dos dumps gerais declara 30 colunas, mas todas as linhas válidas de dados possuem **33 campos** (índices `0..32`, separados por `;`), pois colunas de pesquisadores e resumo em inglês ficam deslocadas; o export filtrado dos 72 CCDs vigentes (`bv.fapesp.br/63211`, arquivado em `data/raw/bv_fapesp/ccds_em_andamento_2026-12-03.csv`) confirma os 33 nomes exatos, incluindo:
   - `col[10]`: `Pesquisadores Principais (Atuais)`
   - `col[11]`: `Pesquisadores Principais (Últimos)` (preenchido em 30 centros concluídos)
   - `col[12]`: `Pesquisadores Principais (Anteriores)`
   - `col[13]`: `Pesquisadores Associados`
2. As últimas linhas contêm rodapé institucional (`>>> Biblioteca Virtual da FAPESP`, data de atualização e URL);
3. A chamada inicial dos CCDs de 2019 aparece na BV FAPESP sob a modalidade `Núcleos de Pesquisa Orientada a Problemas em São Paulo` (incluindo `BIOTA - Núcleos de Pesquisa Orientada a Problemas em São Paulo`);
4. O processo `2024/01112-1` consta oficialmente como auxílio principal do **CP2b** (Centro Paulista de Estudos em Biogás e Bioprodutos) na modalidade CCD, com vigência de `2025-02-01` a `2030-01-31` e coordenação de Bruna de Souza Moraes.

## Decisão

1. **Armazenamento bruto fora do Git**: os quatro CSVs ficam em `data/raw/bv_fapesp/` (ignorado pelo `.gitignore`), com hashes SHA-256 e datas de extração versionados em `data/raw/MANIFEST.csv`.
2. **Importador em streaming**: `uv run nexus import bv-fapesp` (`src/nexus/collect/bv_fapesp.py`) lê os arquivos linha a linha validando exatamente 33 campos, descartando rodapés e normalizando processos `AA/NNNNN-D` para `AAAA/NNNNN-D`.
3. **Modalidades importadas** (todos em andamento + concluídos com início ou término ≥ 2019):
   - `CCD`: Centros de Ciência para o Desenvolvimento e Núcleos de Pesquisa Orientada a Problemas em São Paulo (incluindo BIOTA);
   - `CEPID`: Centros de Pesquisa, Inovação e Difusão - CEPIDs;
   - `CPA`: Programa Centros de Pesquisa Aplicada (incluindo eScience e BIOEN);
   - `other`: Centros Internacionais de Pesquisa.
4. **Enriquecimento das tabelas curadas**:
   - `centers.csv`: confirma processo, vigência, status (`active` / `ended`), coordenador e sede (`confidence = confirmed`), preservando siglas curadas (incluindo `CP2b` com `b` minúsculo), URLs e resumos já documentados;
   - `themes.csv` e `center_themes.csv`: incorpora os assuntos oficiais da BV FAPESP (`col[22]`, separados por `:`) com prefixo `bv_`, preservando a taxonomia curada existente;
   - `people.csv` e `center_people.csv`: registra exclusivamente nomes públicos de pesquisadores responsáveis, principais e associados (`col[9]`, `col[10]`, `col[12]`, `col[13]`), permitindo construir a camada de **colaboração real por pesquisadores compartilhados**;
   - `data/derived/bv_center_portfolio.csv`: contabiliza bolsas e auxílios vinculados a cada centro a partir dos ~300 mil processos exportados (sem inflar `center_people` por padrão; opcional via `--include-fellows`).

## Consequências

- A rede real (`edges_real`) deixa de estar vazia e passa a refletir co-participação verificável de pesquisadores entre centros FAPESP.
- A cobertura temática (`center_themes`) passa a abranger todo o conjunto de centros importados da BV FAPESP, tornando os escores de similaridade potencial comparáveis em escala estadual.
