# Metodologia Operacional: Sinergia Potencial, Colaboração Real e Lacunas

Este documento define as regras operacionais implementadas por `src/nexus/networks.py` para construir as três redes analíticas do repositório **CCDs_FAPESP** a partir das tabelas curadas em `data/tables/`.

## 1. Rede Potencial (`edges_potential`)

Para cada par não ordenado de centros $(i, j)$, calculam-se três componentes de sobreposição no intervalo $[0, 1]$:

1. **Similaridade temática ($S_{\text{tema}}$)**:
   Quando há pesos em `center_themes`, aplica-se o índice de Jaccard ponderado entre os vetores de temas $T_i$ e $T_j$:

   $$S_{\text{tema}}(i, j) = \frac{\sum_{t} \min(w_{i,t}, w_{j,t})}{\sum_{t} \max(w_{i,t}, w_{j,t})}$$

   Caso ambos os conjuntos de temas sejam vazios, $S_{\text{tema}}(i, j) = 0$.

   Os CCDs recebem os eixos do portal ccd.fapesp.br como temas `ccd_<eixo>` com peso 1,0 (ADR 0004). Até a codificação temática única, esses eixos convivem com a taxonomia inicial do NIPE.

2. **Sobreposição territorial ($S_{\text{território}}$)**:
   Calculada como o índice de Jaccard simples dos conjuntos de códigos IBGE (`ibge_code`) em `center_territories`:

   $$S_{\text{território}}(i, j) = \frac{|M_i \cap M_j|}{|M_i \cup M_j|}$$

   Vínculos com `activity_type = sede` ficam fora de $M_i$: compartilhar a cidade-sede indica co-localização institucional, não atuação sobre o mesmo território (ADR 0003).

3. **Parceiros públicos em comum ($S_{\text{parceiro}}$)**:
   Calculada como o índice de Jaccard simples dos conjuntos de `partner_id` em `center_partners` (o órgão citado, não a secretaria-mãe; a hierarquia fica em `public_partners.parent_id`):

   $$S_{\text{parceiro}}(i, j) = \frac{|P_i \cap P_j|}{|P_i \cup P_j|}$$

O escore agregado de potencial é uma média ponderada configurável:

$$\text{potential}(i, j) = w_{\text{tema}} \cdot S_{\text{tema}}(i, j) + w_{\text{território}} \cdot S_{\text{território}}(i, j) + w_{\text{parceiro}} \cdot S_{\text{parceiro}}(i, j)$$

**Pesos padrão** (normalizados se a soma divergir de $1{,}0$):
- $w_{\text{tema}} = 0{,}50$
- $w_{\text{território}} = 0{,}30$
- $w_{\text{parceiro}} = 0{,}20$

Os pesos podem ser ajustados via CLI: `uv run nexus networks --w-theme 0.5 --w-territory 0.3 --w-partner 0.2`.

## 2. Rede Real (`edges_real`)

Para cada par de centros $(i, j)$, contabilizam-se três evidências observáveis de colaboração efetiva:

1. **Produções compartilhadas ($k_{\text{outputs}}$)**: quantidade de `output_id` distintos em `output_centers` vinculados simultaneamente a $i$ e $j$ (coautorias, duplo financiamento ou dupla afiliação).
2. **Pessoas compartilhadas ($k_{\text{pessoas}}$)**: quantidade de `person_id` distintos em `center_people` vinculados tanto a $i$ quanto a $j$.
3. **Projetos conjuntos ($k_{\text{projetos}}$)**: quantidade de `project_id` em `joint_projects` que listam ambos os centros $i$ e $j$.

A contagem bruta combinada é:

$$k_{\text{real}}(i, j) = k_{\text{outputs}}(i, j) + k_{\text{pessoas}}(i, j) + k_{\text{projetos}}(i, j)$$

Para mapear $k_{\text{real}} \in [0, \infty)$ para um escore contínuo em $[0, 1)$, utiliza-se saturação exponencial com parâmetro de escala $\tau = 3{,}0$:

$$\text{real}(i, j) = 1 - \exp\!\left(-\frac{k_{\text{real}}(i, j)}{\tau}\right)$$

Quando não há evidências registradas ($k_{\text{real}} = 0$), $\text{real}(i, j) = 0$.

## 3. Rede de Lacunas (`edges_gap`)

A lacuna operacional entre um par $(i, j)$ mede o quanto de sinergia potencial permanece sem contrapartida de colaboração observada:

$$\text{gap}(i, j) = \text{potential}(i, j) \times \bigl(1 - \text{real}(i, j)\bigr)$$

Um par é sinalizado como **lacuna prioritária** (`is_priority_gap = true`) quando atende simultaneamente aos critérios padrão:
- $\text{potential}(i, j) \ge 0{,}25$
- $\text{real}(i, j) \le 0{,}25$

## 4. Rastreabilidade, Confiança e Limitações

- **Confiança (`confidence`)**: registros marcados como `to_verify` permanecem no cálculo exploratório para evitar omissão de centros em levantamento, mas são explicitamente sinalizados na visualização e nos arquivos exportados.
- **Limitações conhecidas**:
  - Cobertura de `grants.award_id` no OpenAlex varia conforme a padronização do número de processo nos agradecimentos dos periódicos.
  - Municípios de atuação dependem da declaração pública nos sites dos centros ou processos da BV FAPESP.
  - A ausência de aresta real pode refletir tanto ausência efetiva de colaboração quanto lacuna de coleta (a ser reduzida nas etapas de preenchimento das tabelas `people`, `outputs` e `joint_projects`).
