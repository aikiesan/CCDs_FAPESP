# ADR 0003: Importação do deep research inicial (2026-12)

- **Status**: Aceito
- **Data**: 2026-12-03

## Contexto

O prompt 02 gerou um relatório e sete tabelas (`centers`, `public_partners`, `center_partners`, `center_problems`, `center_territories`, `sources`, `references`) com 70 centros CCD, CEPID/RIDC e CPA/CPE. As tabelas não seguem o modelo de `data/tables/`: não têm identificadores, usam status em português, citam URLs em vez de `source_id` e trazem defeitos conhecidos:

- `official_url` deslocado em quatro CCDs de 2019 (o campo contém "São Paulo");
- linhas CEPID citando o portal CCD como fonte;
- linhas CPA com placeholders ("Problema aplicado conforme missão publicada", "Brasil ou São Paulo", início "2019-2026") e status de vigência no lugar de nível de evidência;
- relação centro–parceiro sempre "parceiro ou demandante conforme fonte";
- nomes de parceiros duplicados ou com grafias variantes e tipos incorretos (ex.: IPA como empresa; SABESP como órgão público).

## Decisão

1. **Lote preservado**: relatório em `research/2026-12-deep-research-inicial.md`; tabelas brutas em `research/2026-12-deep-research-inicial/`, sem edição.
2. **Importador reprodutível**: `uv run nexus import deep-research` (`src/nexus/collect/deep_research.py`) normaliza e faz upsert por chave primária. É idempotente; preserva linhas curadas que o lote não cobre; em `centers`, campo vazio no lote não apaga valor curado (consequência: o importador preenche, mas não limpa; para desfazer um valor importado, restaure a tabela do git e reimporte); em `sources` e `municipalities`, linha existente prevalece.
3. **Mapeamentos**:
   - evidência: `confirmado` → `confirmed`; `provável` e `parcialmente confirmado` → `probable`; `a verificar` → `to_verify`; `vigente; datas conforme ficha` (CPA) → `probable`;
   - programa: `CEPID/RIDC` → `CEPID`; `CPA/CPE` → `CPA` (nome atual da modalidade);
   - `center_id`: slug da sigla, mantendo `cp2b`, `cep`, `cepil`, `cpplei`;
   - processos FAPESP normalizados para `AAAA/NNNNN-D`; o processo 2024/01112-1 do CP2b fica só no resumo, porque o relatório não o confirma como auxílio principal;
   - `url` do centro só quando exclusiva e diferente das páginas-fonte (descarta portais e listas de resultado);
   - status de ciclo de vida derivado de `end_year` (≥ 2026 → `active`), CEPIDs listados como ativos → `active`, CCDs de 2024+ → `active`, demais → `unknown`; CPPLEI → `planned`; CPTEn até 2027-05-31 (texto do relatório).
4. **Extensões do schema** (`data/datapackage.json`):
   - `centers`: `start_year` (ano de início ou, na falta da data contratual, ano da chamada), `end_year`, `territorial_scope` (escopo declarado em texto livre);
   - `public_partners.type`: + `ministério`, `fundação`, `instituto de pesquisa`, `universidade`, `organização da sociedade civil`; `level`: + `privado`, `sociedade civil`;
   - `center_partners.role`: + `a classificar` (o lote não distingue demandante de parceiro). Papéis já curados (ex.: `cpplei`–`semil` como `demandante`) não são rebaixados;
   - `center_territories.activity_type`: + `sede`; as sementes NIPE (Campinas) passam de `dados` a `sede`;
   - nova tabela `references` (21 referências, DOI extraído da citação quando presente).
5. **Território**: só entram em `center_territories` municípios nomeados explicitamente, com códigos conferidos na API de localidades do IBGE. Cidades de CEPID são registradas como `sede`. Escopos estaduais e regionais ficam em `centers.territorial_scope`.
6. **Rede potencial**: vínculos `sede` são excluídos da similaridade territorial (`compute_networks(territory_exclude=("sede",))`).
7. **Problemas públicos**: um registro por problema declarado (CCD e NIPE), sem domínio ou ODS, pendente da codificação da Issue #5. O campo de problema dos CEPIDs repete os temas e não foi importado.
8. **Temas**: `main_topics` foi para o resumo do centro; `center_themes` continua só com as sementes NIPE até a taxonomia da Issue #5.

## Consequências

- O inventário passa de 4 para 70 centros (28 CCD, 17 CEPID, 25 CPA); 38 `confirmed`, 26 `probable`, 6 `to_verify`.
- Sem temas para 66 centros, a rede potencial depende de parceiros e territórios compartilhados (40 arestas). Os escores serão comparáveis entre centros só depois da codificação temática.
- 53 vínculos centro–parceiro estão como `a classificar`. Diferenciar demandante de parceiro é a próxima verificação crítica para a hipótese do projeto.
