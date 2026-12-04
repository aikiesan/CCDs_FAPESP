# ADR 0004: Portal CCD como fonte oficial do inventário de CCDs

- **Status**: Aceito
- **Data**: 2026-12-03

## Contexto

O deep research (ADR 0003) trouxe 28 CCDs, com contagens por chamada divergentes entre fontes. O portal https://ccd.fapesp.br/ lista os 115 centros por eixo temático, com processo FAPESP, pesquisador responsável, instituição-sede, site e instituições parceiras. A página /sobre dá a contagem oficial de propostas selecionadas: 2019: 10, 2021: 19, 2023: 20, 2024: 34, 2025: 32.

O portal tem anomalias:

- 2025/07142-2 aparece em dois centros (Hidrovias Urbanas e CIRUE);
- 2026/04962-1 aparece em dois centros (Sustenta Saúde e PROCARNE 60+; o deep research dá 2026/04980-0 ao PROCARNE);
- "2024/0109-7" (Crescimento Urbano) está malformado;
- "24/00880-5" (GDA-Zika) traz o ano com dois dígitos;
- um centro aparece em vários eixos (153 blocos para 115 centros).

## Decisão

1. **Coleta**: a página e /sobre ficam em `data/raw/ccd_portal/` (gitignored), com SHA-256 em `data/raw/MANIFEST.csv`. O retrato normalizado é versionado em `research/2026-12-ccd-portal/`:
   - `centros.csv`: um centro por linha, com alertas;
   - `parceiros.csv`: cada menção a parceiro, com o `partner_id` atribuído ou vazio.
2. **Importador**: `uv run nexus import ccd-portal` (`src/nexus/collect/ccd_portal.py`).
   - Idempotente e independente da ordem: reexecutar o deep research depois não desfaz os campos oficiais.
   - Falha se a contagem por chamada divergir de /sobre.
3. **Chamada**: novo campo `centers.call_year`, derivado do ano do processo:
   - 2020 → chamada 2019;
   - 2021–2023 → chamada 2021;
   - 2024 → 2023;
   - 2025 → 2024;
   - 2026 → 2025.
4. **Pareamento** com centros existentes, nesta ordem:
   1. título fixado (CP2b, CPPLEI, PROCARNE 60+);
   2. nome idêntico;
   3. processo não repetido.

   Os 28 CCDs do deep research foram pareados. Os 87 novos recebem `center_id` a partir da sigla do título ou de um rótulo curto curado (`SHORT_LABELS`).
5. **Campos oficiais**: o portal prevalece em nome, processo, pesquisador responsável, URL, `source_id` e `confidence`. Resumo, datas, sede e escopo do deep research são preservados.
   - Processo repetido no portal: mantém-se o processo curado, quando existe.
   - Processo repetido ou malformado: o centro fica `probable`.
6. **Parceiros públicos**: só órgãos públicos ganham `partner_id`. Isso inclui:
   - secretarias e órgãos centrais do Estado;
   - institutos, autarquias, fundações e empresas estaduais;
   - prefeituras, às quais vão as secretarias municipais;
   - órgãos federais.

   Universidades, empresas, organizações civis e instituições estrangeiras ficam só em `parceiros.csv`. O mapeamento é uma lista ordenada de regras (`PARTNER_RULES`) sobre o texto sem acentos; unidades vinculadas vêm antes das secretarias.
7. **Hierarquia**: novo campo `public_partners.parent_id` (chave estrangeira para a própria tabela). Exemplos:
   - IAC, IZ, IB, Ital → SAA;
   - CETESB, IPA, FF, DAEE → SEMIL;
   - Butantan, Adolfo Lutz, HCs → SES;
   - Embrapa → MAPA;
   - CEMADEN, INPE → MCTI.

   Permite agregar a matriz por secretaria.
8. **Papel**: no formato curto da chamada 2025 ("Instituição parceira: SES"), o órgão citado é o proponente do desafio. Recebe `demandante` com `probable`. Os demais vínculos ficam `a classificar` com `confirmed`. Papel já classificado nunca é rebaixado.
9. **Temas**: os 11 eixos do portal viram temas `ccd_<eixo>` (peso 1,0) em `themes`/`center_themes`. A taxonomia NIPE continua em paralelo.

## Consequências

- Inventário: 157 centros (115 CCD, 25 CPA, 17 CEPID). A contagem de CCDs por chamada confere com /sobre.
- 611 menções a parceiros, das quais 263 resolvidas para 76 órgãos públicos novos ou existentes (116 em `public_partners`). Há 289 vínculos centro–órgão: 40 `demandante`, 247 `a classificar`, 2 `parceiro`.
- Órgãos estaduais com mais CCDs (contando vinculadas pela secretaria-mãe): SES 24, SAA 22, SEMIL 20, SEDPcD 12. 14 CCDs não citam órgão estadual.
- A rede potencial passa a ter cobertura temática para todos os CCDs. Pares no mesmo eixo e com a mesma secretaria demandante atingem potencial 0,7. A similaridade temática mistura duas taxonomias até a codificação da Issue #5.
- Ainda não feito:
  - prefeituras parceiras ainda não geram `center_territories` (próximo passo para a camada territorial);
  - a instituição-sede, quando é órgão estadual (ex.: Instituto de Zootecnia, Butantan), não vira vínculo em `center_partners`.
