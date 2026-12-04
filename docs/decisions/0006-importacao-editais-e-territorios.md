# ADR 0006 — Importação de papéis de editais, territórios municipais e entregas dos CCDs

- **Status:** Aceito
- **Data:** 2026-12-04
- **Autores:** Equipe CCDs_FAPESP

## Contexto

Com a importação inicial do portal oficial (`ccd.fapesp.br`, ADR 0004), todos os 115 CCDs foram inventariados, mas persistiram duas lacunas centrais para a hipótese de pesquisa (sobreposição e sinergia entre políticas públicas):

1. **Papéis institucionais incompletos:** 222 vínculos em `center_partners.csv` permaneciam como `a classificar`, sem distinguir qual secretaria/órgão originou a demanda (`demandante`), co-financiou ou atuou como `parceiro` nas chamadas de 2019, 2021, 2023, 2024 e 2025/2026.
2. **Sub-representação territorial:** `center_territories.csv` registrava majoritariamente o município-sede (`sede`), deixando de capturar atuação em campo, projetos-piloto, parcerias municipais e bases locais de dados (apenas 5 CCDs possuíam territórios não-sede).

Duas pesquisas documentais baseadas em fontes oficiais foram consolidadas e versionadas em `research/`:

- `research/2026-12-ccd-editais-demandantes.md` e `research/2026-12-ccd-editais-demandantes/center_partners_roles.csv` (113 relações).
- `research/2026-12-ccd-territorios.md` e `research/2026-12-ccd-territorios/center_territories_extra.csv` (92 registros municipais não-sede em 13 CCDs prioritários, abrangendo 73 municípios paulistas).

## Decisões

1. **Preservação do catálogo oficial de 115 CCDs (`test_tables_match_official_counts_per_call`):**
   - Registros do lote documental para `IViS` (`2020/07050-7`) e `NInDA` (`2020/06899-9`), ausentes do catálogo ativo de 115 centros do portal oficial, bem como linhas agregadas de chamada (`CCD-2025-ORG`), não criam novos registros em `centers.csv`.
   - Mantém-se a grafia canônica `CP2b` (com `b` minúsculo).

2. **Regras de filtragem e mapeamento de parceiros públicos (coerentes com ADR 0004):**
   - Mantém-se a exclusão de fomento (`FAPESP`), empresas privadas (`SIEMENS`), unidades universitárias (`IEE-USP`), parques tecnológicos (`PIT`) e menções genéricas sem ente identificável (`municípios` ou sigla vazia).
   - Em conformidade com os decretos de reorganização administrativa paulista (Decretos nº 64.059/2019, nº 67.435/2023 e nº 69.333/2025), `SIMA` resolve para `semil` (sucessora institucional), enquanto `SDE` (`sde`) é preservada de forma independente de `SCTI` (`scti`).
   - Vínculos múltiplos separados por `;` são desmembrados atomicamente.

3. **Precedência monotônica de papéis e idempotência (`import ccd-roles`):**
   - Hierarquia estrita: `demandante` (3) > `co-financiador` (2) > `parceiro` (1) > `a classificar` (0).
   - Quando um vínculo já existente como `a classificar` (ou papel inferior) recebe classificação superior em `(center_id, partner_id)`, o registro inferior é substituído pelo papel promovido.
   - Papéis superiores existentes (como `demandante`) nunca são rebaixados por novas linhas de menor precedência; graus de confiança seguem `confirmed` > `probable` > `to_verify`.
   - Mapeamentos explícitos por sigla são aplicados antes da busca por número de processo para prevenir erros pontuais do arquivo de pesquisa (ex.: `CCD-IAMAI` atribuído ao processo de `CEIPE`).

4. **Referência municipal completa de São Paulo e territórios não-sede (`import ccd-territories`):**
   - Criado `data/reference/sp_municipalities.csv` com todos os 645 municípios paulistas (código IBGE 7 dígitos e centroide WGS84 via API do IBGE + base `kelvins/municipios-brasileiros`), carregado dinamicamente em `nexus.config`.
   - Todos os municípios referenciados são incluídos em `municipalities.csv` com `source_id = src_ibge_codigos`.
   - Valores qualitativos de confiança (`alta`/`média`) são normalizados para o enum do `datapackage.json` (`confirmed`/`probable`), preservando integralmente todos os registros `sede` pré-existentes.

5. **Territórios — lote 2 (`research/2026-12-ccd-territorios-lote2`):**
   - `center_territories_lote2.csv` (66 registros, 18 CCDs de saúde, agropecuária, inclusão e urbano) é importado pelo mesmo `import ccd-territories`, com `source_id = src_ccd_territorios_lote2` detectado pelo nome do arquivo (ou `--source-id`).
   - As regras do item 4 valem sem alteração: municípios resolvidos pela referência IBGE, `activity_type` restrito a `campo`/`piloto`/`parceria`/`dados`/`sede` e evidências mescladas sem duplicar texto.

6. **Demandantes, problemas públicos e ODS — lote 2 (`research/2026-12-ccd-demandantes-lote2`, `import ccd-enrichment`):**
   - `center_enrichment_49.csv` (49 CCDs) alimenta `public_problems`/`center_problems` (um problema `prob_<center_id>` por centro ainda sem problema declarado), completa `sdg` vazio com códigos ODS normalizados (`3;11;13`) e preenche `centers.url` apenas quando vazio.
   - **Salvaguarda ADR 0004:** universidades, empresas, organizações da sociedade civil e parceiros de nível privado nunca são promovidos a `demandante`; linhas cuja evidência é o texto genérico do portal (“processo e descrição localizados no portal oficial CCD”) também não alteram papéis. Só órgãos públicos reconhecidos em `public_partners.csv`, com evidência documental específica, entram ou sobem de papel, sempre pela precedência monotônica do item 3.
   - **`call_year` oficial preservado:** o relatório do lote aponta a chamada de 2023 para o `CCDEP` (`2023/18026-8`), mas o importador nunca altera `call_year`; o valor do portal oficial permanece, para manter a contagem por chamada validada em `tests/test_ccd_portal.py::test_tables_match_official_counts_per_call`. A divergência fica registrada no relatório para revisão manual.

7. **Entregas de políticas públicas e colaborações — `research/2026-12-ccd-colaboracoes-entregas` (`import ccd-outputs`):**
   - `center_policy_outputs.csv` (16 entregas em 13 CCDs: 10 `confirmed`, 6 `probable`) popula `outputs.csv` e `output_centers.csv` com `source_id = src_ccd_policy_outputs`, registrada em `sources.csv` e protegida em `deep_research.PROTECTED_SOURCES`.
   - `output_id` determinístico (`out_<center_id>_<primeiras palavras do título>`); `doi` e `openalex_id` vazios; `type` preserva o vocabulário do lote (`sistema_implantado`, `plataforma_dados`, `nota_tecnica`, `protocolo_norma`, `capacitacao_gestores`, `plano_politica`).
   - `outputs.year` é inteiro no `datapackage.json`: intervalos (`2021-2026`, `2024-2029`, `2026-2031`) guardam o ano inicial. O vínculo em `output_centers` usa `link_method = award_id` (o processo FAPESP do centro), valor já aceito pelo enum.
   - A importação reconstrói todas as linhas da própria fonte a cada execução: é idempotente e remove entregas que saírem do CSV curado.
   - A sigla resolve antes do processo: `CCD Crescimento Urbano` traz o processo truncado `2024/0109-7` e `CIRUE` usa `2025/07142-2`, que no catálogo pertence a outro centro.
   - URLs específicas da seção “URLs oficiais” do relatório (e páginas próprias citadas no CSV) só preenchem `centers.url` vazio; a raiz `https://ccd.fapesp.br/`, notícias da Agência FAPESP e perfis em redes sociais são ignorados.
   - **Evidência negativa:** `center_joint_projects.csv` tem apenas o cabeçalho. A busca em 5 clusters (40 CCDs) não localizou projeto, evento, plataforma ou convênio conjunto CCD–CCD; parceiro, sede ou tema em comum não contam como colaboração. `joint_projects.csv` continua vazio e a ausência é tratada como `to_verify`, não como inexistência.

8. **Problemas públicos, ODS e territórios — lote 3 (`research/2026-12-ccd-problemas-territorios-lote3`):**
   - `center_problems_lote3.csv` completa os 46 CCDs sem problema codificado pelo mesmo `import ccd-enrichment`, com `source_id = src_ccd_problemas_lote3` (detectado pelo nome do arquivo ou por `--source-id`).
     - 25 problemas resumem a descrição oficial do portal (`confirmed`).
     - 21 centros da 5ª chamada só têm título e demandante publicados: o problema é inferido do título e fica `to_verify` até haver descrição.
     - Os códigos ODS deste lote são atribuição curatorial, registrada nas notas da fonte.
   - `center_territories_lote3.csv` (`src_ccd_territorios_lote3`) acrescenta 11 registros em 7 CCDs das chamadas 2023/2024:
     - Contam apenas prefeituras, secretarias municipais, órgãos públicos regionais e unidades de campo explicitamente citados.
     - Não contam campi universitários parceiros, empresas, associações ou coincidências de nome.
     - Acertos causados por sobreposição de blocos no HTML do portal são descartados.

9. **URLs oficiais verificadas e redes sociais (`research/2026-12-ccd-urls-verificadas`, `research/2026-12-ccd-redes-sociais`):**
   - `import ccd-urls` (`src_ccd_urls_verificadas`) preenche `centers.url` apenas quando vazio, com páginas verificadas por HTTP (portal `ccd.fapesp.br/<centro>` ou site próprio). Nunca sobrescreve um link já curado.
   - `center_social_links.csv` inventaria 24 perfis institucionais em 13 CCDs e marca com `account_scope` as contas da unidade-sede. Por ora fica só em `research/`, sem tabela no `datapackage.json`.

## Consequências

- Os comandos `uv run nexus import ccd-roles`, `ccd-territories`, `ccd-enrichment` e `ccd-outputs` podem ser executados repetidamente de forma idempotente antes de `uv run nexus build` e `uv run nexus networks`.
- O Atlas passa a exibir, no dossiê de cada centro, as entregas de políticas públicas e os códigos ODS dos problemas públicos declarados.
- A rede potencial (`edges_potential`) e a visualização territorial passam a refletir os municípios de atuação efetiva e os órgãos demandantes reais das chamadas de 2019 a 2025/2026.
