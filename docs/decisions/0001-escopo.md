# ADR 0001: Escopo do Projeto e Caso Aplicado NIPE/Unicamp

- **Status**: Aceito
- **Data**: 2026-12-03

## Contexto

A proposta FICA-SP (submissão em 2027-02-26) parte da hipótese de que os centros de pesquisa financiados pela FAPESP herdam o recorte setorial dos órgãos estaduais que os demandaram, atuando sobre territórios e problemas públicos sobrepostos sem mecanismos sistemáticos de comunicação entre si.

## Decisão

1. O repositório **CCDs_FAPESP** cobrirá centros financiados pela FAPESP nas modalidades **CCD**, **CEPID**, **CPE/CPA** e arranjos correlatos (`other`), priorizando centros vigentes e criados entre 2019 e 2026.
2. A modelagem separa explicitamente três camadas analíticas:
   - matriz **secretaria/parceiro × centro × problema público**;
   - **rede potencial** (temas, territórios municipais e parceiros públicos em comum);
   - **rede real** (coautorias, pesquisadores compartilhados e projetos conjuntos).
3. O caso aplicado inicial é o ecossistema do **NIPE/Unicamp**, iniciando com os centros **CP2b**, **CEP**, **CePIL** e a iniciativa de planejamento energético integrado (**CPPLEI**, nome e modalidade a confirmar).
4. Toda informação sem fonte primária confirmada é registrada com campos vazios (quando não confirmada) e `confidence = to_verify`, evitando preenchimento especulativo.

## Consequências

- O escopo permite iniciar com uma semente pequena e verificável (4 centros do NIPE) e expandir incrementalmente via PRs à medida que o inventário estadual avançar.
- As visualizações devem sinalizar claramente registros ainda em estado `to_verify`.
