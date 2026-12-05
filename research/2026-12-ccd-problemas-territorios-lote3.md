# CCDs FAPESP — problemas públicos, ODS e territórios (lote 3, 04/12/2026)

## Síntese

Este lote cobre os **46 CCDs que ainda não tinham problema público codificado** e os **37 CCDs das chamadas 2023 e 2024 que só tinham o município-sede** em `center_territories`.

- `center_problems_lote3.csv`: 46 problemas públicos.
  - **25 `confirmed`**: resumidos da descrição oficial de cada centro no portal `ccd.fapesp.br` (chamadas 2019 e 2024).
  - **21 `to_verify`**: centros da 5ª chamada (processos 2026/xxxxx-x, resultado anunciado em 18/09/2026). Para eles o portal publica apenas título, coordenação, processo e demandante, sem descrição. O problema foi inferido do título oficial e deve ser revisto quando houver descrição pública.
- `center_territories_lote3.csv`: 11 registros em 7 CCDs.
  - Prefeituras, secretarias municipais e órgãos regionais citados como parceiros no portal oficial.
  - A unidade de campo do Aquaintegra em Votuporanga, segundo a Agência FAPESP.
  - A sede do CePEX em Bauru, segundo a BV FAPESP e a imprensa regional.

Os códigos ODS são **atribuição curatorial** feita a partir da descrição ou do título. Eles não constam das fontes oficiais. Um centro ficou sem ODS (CONVERGE), porque o título não permite inferência segura. A grafia **CP2b** é preservada em todo o projeto.

## Método

1. **Universo.** Os CCDs sem linha em `center_problems.csv` (46 de 115) e os CCDs com `call_year` 2023 ou 2024 cujos territórios eram apenas `sede` (37) foram listados a partir de `data/tables/`.
2. **Fonte oficial.**
   - A página consolidada do portal (`data/raw/ccd_portal/ccd_portal_2026-12-03.html`) foi segmentada por centro.
   - Nos blocos de cada centro foram procurados os nomes dos 645 municípios paulistas.
   - Os acertos foram revisados um a um.
3. **Busca na web.**
   - *5ª chamada:* nem o anúncio da Agência FAPESP (59226), nem o folder CCD 2026, nem buscas pelas siglas trouxeram descrições dos centros. Eles seguem `to_verify`.
   - *Chamadas 2023/2024:* foram feitas buscas para CEMPAS, CEPA, CePEX, Aquaintegra e Captura de CO2. Só Aquaintegra e CePEX trouxeram município específico.

## Critérios de território

Valem os critérios da ADR 0006:

- **Contam:** prefeituras, secretarias municipais, órgãos públicos regionais (diretorias de ensino, agências metropolitanas) e unidades de campo explicitamente citadas.
- **Não contam:**
  - *Campi e faculdades parceiras* (por exemplo, ESALQ em Piracicaba, UFSCar em São Carlos, FCT/Unesp em Presidente Prudente): são instituições de pesquisa, não territórios de atuação.
  - *Empresas e associações privadas* (BRK Ambiental Rio Claro, Associação Sorocabana de Atividades para Deficientes Visuais).
  - *Coincidências de nome:* pessoas (Barbosa, Cardoso, Santos), "Registro" como substantivo e "Luiz de Queiroz".
- **Descartes por sobreposição de blocos no portal:**
  - A Prefeitura de Campinas aparece no bloco do CCD Hidrovias Urbanas por sobreposição com o CCD Saúde Hidrossanitária, que é a instituição que a lista.
  - O texto do CTAIE se repete no bloco seguinte, do CMEPP.
  - Nenhum dos dois foi atribuído ao centro errado.

## Territórios incluídos

| CCD | Município | Atividade | Evidência | Confiança |
|---|---|---|---|---|
| CCD HIS SP | Campinas | parceria | Agência Metropolitana de Campinas parceira (portal) | probable |
| CTAIE | Campinas | parceria | Secretaria Municipal de Educação de Campinas; ações com a rede municipal (portal) | confirmed |
| CPODV | Sorocaba | parceria | Diretoria de Ensino de Sorocaba parceira (portal) | probable |
| IntegraSanca | São Carlos | dados | Integração de dados da Prefeitura de São Carlos (portal) | confirmed |
| CCD Esporte Paralímpico | Campinas, Leme, Vinhedo, Itatiba, Valinhos | parceria | Prefeituras e secretarias municipais parceiras (portal) | confirmed |
| Aquaintegra | Votuporanga | campo | Instituto de Pesca em Votuporanga (Agência FAPESP) | probable |
| CePEX | Bauru | sede | IPMet/Unesp em Bauru (BV FAPESP e imprensa regional) | probable |

Os outros 30 CCDs das chamadas 2023/2024 seguem só com a sede. As páginas oficiais não citam município de atuação além das instituições de pesquisa parceiras.

## Limitações

- A ausência de território ou de descrição **não prova** inexistência. Ela reflete apenas o que as fontes oficiais publicavam em 03–04/12/2026.
- Os 21 problemas `to_verify` da 5ª chamada devem ser revistos quando o portal publicar as descrições. O importador é idempotente e atualiza a confiança quando a nova linha for mais forte.
- A sede do CePEX vem de imprensa regional, com o registro da BV FAPESP como apoio; por isso é `probable`.

## Fontes

- Portal CCD FAPESP: https://ccd.fapesp.br/ (snapshot em `data/raw/ccd_portal/ccd_portal_2026-12-03.html`)
- Agência FAPESP, 32 novos CCDs (5ª chamada): https://agencia.fapesp.br/fapesp-anuncia-32-novos-centros-de-ciencia-para-o-desenvolvimento/59226
- Agência FAPESP, pós-doutorado no Aquaintegra: https://agencia.fapesp.br/pos-doutorado-em-aquicultura-integrada-em-centro-de-ciencia-para-o-desenvolvimento/57541
- BV FAPESP, CePEX: https://bv.fapesp.br/en/auxilios/118665/cepex-sao-paulo-data-integration-center-for-monitoring-extreme-events
- Diário do Litoral, sede do CePEX em Bauru: https://www.diariodolitoral.com.br/cotidiano/unesp-tera-radar-dos-radares-e-uso-de-ia-na-previsao-de-eventos/
