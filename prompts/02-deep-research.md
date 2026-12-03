# Prompt 2: deep research inicial (rodar com Pesquisa / Research ativado)

> Cole este texto numa nova conversa com a pesquisa aprofundada ligada. O resultado vai para `research/2026-12-deep-research-inicial.md` no repositório https://github.com/aikiesan/CCDs_FAPESP, e as tabelas para `data/tables/`.

---

## Quem sou e para quê

Sou pesquisador de pós-doutorado no NIPE/Unicamp e estou montando uma proposta FICA-SP sobre **interconexões entre os centros de pesquisa financiados pela FAPESP**. A hipótese é que esses centros:
- nascem de demandas de órgãos do governo do Estado de São Paulo;
- herdam o recorte setorial desses órgãos;
- atuam sobre os mesmos territórios sem se comunicar.

Preciso de um **inventário verificável da situação atual** e da literatura que sustenta a hipótese.

## Parte A: inventário dos centros FAPESP

Levante **todos** os centros de pesquisa apoiados pela FAPESP nas modalidades abaixo, priorizando os vigentes e os criados de 2019 a 2026:

1. **Centros de Ciência para o Desenvolvimento (CCD)**: todas as chamadas, temas e centros selecionados.
2. **Centros de Pesquisa, Inovação e Difusão (CEPID)**: a geração vigente.
3. **Centros de Pesquisa em Engenharia / Centros de Pesquisa Aplicada (CPE/CPA)**, com parceiros empresariais ou públicos.
4. Outros arranjos de centro da FAPESP que existirem, por exemplo, centros ligados a programas estratégicos.

Para **cada centro**, preencha:

| Campo | Observação |
|---|---|
| sigla e nome completo | |
| modalidade | CCD, CEPID, CPE/CPA ou outra |
| instituição sede e unidade | ex.: Unicamp/NIPE |
| ano de início e duração prevista | |
| número do processo FAPESP | se público |
| coordenador | |
| órgão público parceiro ou demandante | secretaria, agência ou autarquia estadual; ou empresa, no caso de CPE/CPA |
| problema público declarado | uma frase |
| temas principais | até 5 |
| municípios ou regiões de atuação declarados | se houver |
| URL oficial | |
| URL da fonte de cada informação | |

**Prioridade máxima**: os centros sediados ou ligados ao **NIPE/Unicamp**:
- CP2b (Centro Paulista de Estudos em Biogás e Bioprodutos; escreva "CP2b");
- CEP (Centro de Engenharia da Plasticultura);
- CePIL (Centro Paulista de Inovação em Iluminação Pública);
- o centro de **planejamento energético integrado** com início previsto para fevereiro de 2027. Eu o chamo de CPPLEI, mas **confirme o nome oficial e a modalidade**;
- o **CPTEn** (Centro Paulista de Estudos da Transição Energética), que é um CCD sediado na Unicamp. Verifique se tem relação com o NIPE.

## Parte B: o lado do governo

1. A estrutura atual de secretarias do Governo do Estado de São Paulo, com as mudanças de nome desde 2019. Ex.: a pasta de meio ambiente, infraestrutura e logística.
2. Para cada CCD, qual secretaria ou órgão participou da concepção ou da chamada, segundo os documentos da FAPESP.
3. Programas do PPA-SP 2024–2027 que correspondem aos problemas públicos dos centros, quando a correspondência for clara.

## Parte C: fontes de dados para a rede real

Avalie a viabilidade e o melhor método de cada fonte para medir **colaboração real** entre centros:
- **Biblioteca Virtual da FAPESP**: processos vinculados, auxílios e bolsas por centro. Existe exportação ou API?
- **OpenAlex**: dá para filtrar trabalhos por financiador FAPESP e número de processo (award id)? Qual é a cobertura para processos brasileiros?
- **Lattes, ORCID e sites dos centros**: listas de pesquisadores associados.
- **Projetos conjuntos e eventos compartilhados**.

Indique as limitações de cada fonte: cobertura, defasagem e restrições de uso.

## Parte D: literatura

Encontre de 15 a 25 referências centrais, com DOI quando houver, sobre:
1. **Intersetorialidade** e *joined-up government*, *policy coordination*, *silos* na administração pública. Inclua literatura brasileira.
2. **Centros de pesquisa orientados a missão ou problema** e avaliação de programas de centros (ex.: avaliações dos CEPIDs, *mission-oriented innovation policy*).
3. **Redes de colaboração científica**: coautoria, *research center networks*, métricas de lacuna entre colaboração potencial e real.
4. **Infraestrutura de dados espaciais e inteligência territorial** para apoio à decisão pública.
5. **Justiça energética distributiva** e transição energética no território, para o caso do NIPE.

Para cada referência: citação ABNT, uma frase sobre o que ela sustenta no meu argumento e o link.

## Regras de verificação

- **Não invente** número de processo, data, coordenador, parceiro ou município. Se não encontrar, escreva "não localizado".
- Marque cada linha como **confirmado** (fonte oficial da FAPESP, do centro ou do governo), **provável** (notícia ou fonte secundária) ou **a verificar**.
- Prefira fontes oficiais: fapesp.br, bv.fapesp.br, agencia.fapesp.br, sites dos centros e sp.gov.br.
- Registre onde fontes discordarem.
- Datas no formato AAAA-MM-DD. Números no padrão brasileiro no texto.

## Formato da entrega

1. **Relatório em português** (acadêmico, impessoal, citações autor-data ABNT) com:
   - um resumo de uma página;
   - o panorama por modalidade;
   - a relação entre centros e secretarias;
   - o caso NIPE;
   - a avaliação das fontes de dados;
   - a literatura;
   - as lacunas de informação.
2. **Tabelas prontas para CSV**, com cabeçalhos em inglês snake_case e estes nomes:
   - `centers`
   - `public_partners`
   - `center_partners`
   - `center_problems`
   - `center_territories`
   - `sources`
   - `references` (literatura)
3. **Lista de perguntas abertas** para eu verificar diretamente com a FAPESP ou com os coordenadores.
