# Redes sociais oficiais dos CCDs FAPESP (2019–2026)

## Metodologia e achado principal
1. Varredura automatizada (HTTP) nos **79 sites oficiais verificados** dos CCDs em `data/tables/centers.csv` + portais complementares (ex.: `cp2b.unicamp.br`, `fosp.saude.sp.gov.br/conecta-sp/`, `pescadoparasaude.org`), extraindo links de primeira parte (`instagram.com`, `linkedin.com`, `youtube.com`, `facebook.com`, `x.com`, `linktr.ee`).
2. Buscas complementares via Google Search para os principais CCDs das chamadas 2019–2024 e verificação HTTP dos canais de YouTube localizados.
3. **Filtro de higiene:** perfis genéricos da FAPESP, Governo de SP, reitorias universitárias (USP, Unicamp, Unesp, FGV, UFABC) e playlists globais do programa CCD (`PLPdNbZy8nSthxPuBXifoSDlFOTmT4Ja5w`) foram excluídos para evitar falsos positivos.

**Achado empírico:** apenas uma parcela pequena dos CCDs mantém perfis próprios e ativos em redes sociais (**10 centros** com contas dedicadas ao centro + **3 centros** que divulgam oficialmente via conta do laboratório/unidade-sede, totalizando **24 perfis verificados em 13 CCDs**). A grande maioria divulga resultados por meio das assessorias das instituições-sede, da Agência FAPESP e da BV FAPESP.

## Perfis verificados por centro

| CCD | Chamada | Escopo | Plataforma | URL |
|---|---:|---|---|---|
| **CP2b** | 2023 | `centro` | Instagram | https://www.instagram.com/centro_biogas_cp2b/ |
| **CP2b** | 2023 | `centro` | YouTube | https://www.youtube.com/@CP2B_Biog%C3%A1s |
| **CePIL/CePISIP** | 2023 | `centro` | Instagram | https://www.instagram.com/cepil_unicamp/ |
| **CePIL/CePISIP** | 2023 | `centro` | LinkedIn | https://www.linkedin.com/company/cepil-unicamp/ |
| **CePIL/CePISIP** | 2023 | `centro` | YouTube | https://www.youtube.com/@cepilunicamp |
| **CePIL/CePISIP** | 2023 | `centro` | Facebook | https://www.facebook.com/people/Cepil-unicamp/61573565612160/ |
| **CPTEn** | 2021 | `centro` | Instagram | https://www.instagram.com/cpten.unicamp/ |
| **CPTEn** | 2021 | `centro` | LinkedIn | https://www.linkedin.com/company/cpten/ |
| **CPTEn** | 2021 | `centro` | Facebook | https://www.facebook.com/profile.php?id=100090449616727 |
| **CCD Circula** | 2021 | `centro` | Instagram | https://www.instagram.com/ccd.circula/ |
| **CCD Circula** | 2021 | `centro` | LinkedIn | https://www.linkedin.com/company/ccd-circula/ |
| **CCD Circula** | 2021 | `centro` | YouTube | https://www.youtube.com/@CCDCircula |
| **CROP** | 2019 | `centro` | LinkedIn | https://www.linkedin.com/company/ccd-crop-iac/ |
| **FGV Cidades** | 2021 | `centro` | Instagram | https://www.instagram.com/fgvcidades/ |
| **FGV Cidades** | 2021 | `centro` | LinkedIn | https://www.linkedin.com/company/fgvcidades/ |
| **CEUCI** | 2021 | `centro` | YouTube | https://www.youtube.com/channel/UCWAmi1O8nQJmv9lj-v2_Axw |
| **ConeCta-SP** | 2021 | `centro` | Instagram | https://www.instagram.com/controlecancersp/ |
| **ConeCta-SP** | 2021 | `centro` | YouTube | https://www.youtube.com/playlist?list=PLhqddiwkQPDC6n6vrjRhX0SGwWR1eNA7B |
| **Pescado para Saúde** | 2019 | `centro` | YouTube | https://www.youtube.com/@PescadoparaSa%C3%BAde |
| **CEHIGERA** | 2024 | `centro` | YouTube | https://www.youtube.com/@cehigera |
| **CDT** | 2021 | `unidade_sede` | Instagram | https://www.instagram.com/lab.hemostasia/ |
| **CDT** | 2021 | `unidade_sede` | YouTube | https://www.youtube.com/channel/UC8VAweRdKHQqqdeD1rBOzDA |
| **Nutera** | 2019 | `unidade_sede` | Linktree | https://linktr.ee/terapiacelular |
| **CCD Biofármacos** | 2021 | `unidade_sede` | YouTube | https://www.youtube.com/channel/UCL_wegnarKv9rXEklROZRqQ |

## Observações
- O CSV correspondente está em `research/2026-12-ccd-redes-sociais/center_social_links.csv`.
- Em `pescado_para_saude`, a busca também localizou o domínio próprio complementar `https://pescadoparasaude.org/` (além da página no Instituto de Pesca já registrada em `centers.csv`).
- Perfis que não puderam ser verificados por link de primeira parte (ou que pertencem apenas à instituição-sede geral como USP/Unicamp/Butantan/FAPESP) não foram inseridos para manter rigor documental.
