/**
 * Matriz condensada Almanac: secretarias-mãe × 11 eixos oficiais do portal CCD (ou × chamadas).
 *
 * Projetada para caber inteira na viewport sem rolagem horizontal nem vertical no recorte
 * padrão (Principais 14 secretarias × 11 eixos). Clicar em qualquer célula, secretaria ou
 * eixo abre a gaveta deslizante do inspetor à direita com todos os centros da interseção,
 * papéis institucionais, evidências e problemas públicos declarados.
 */
import {
  COLORS,
  CONFIDENCE_LABELS,
  byId,
  escapeHTML,
  fetchJSON,
  formatInt,
  getTooltip,
  legendSwatch,
  renderProgramGlyphSVG,
  renderUnverifiedBanner,
  stateHTML,
  truncate,
} from "../common";
import { getState } from "../state";
import type { MatrixCell, MatrixData, MatrixPartner, Summary, ThemesData } from "../types";
import { initWorkbench, wireDossierButtons } from "../workbench";

type AxisMode = "axis" | "call";

interface ColumnDef {
  id: string;
  label: string;
  shortLabel: string;
}

interface RowDef {
  partner_id: string;
  acronym: string;
  name: string;
  level: string;
  totalCenters: number;
}

const ROLE_ORDER: Record<string, number> = {
  demandante: 0,
  "co-financiador": 1,
  parceiro: 2,
  "a classificar": 3,
};

const LEVEL_SHORT: Record<string, string> = {
  estadual: "SP",
  federal: "FED",
  municipal: "MUN",
  privado: "PRIV",
  "sociedade civil": "OSC",
};

const SHORT_AXIS_LABELS: Record<string, string> = {
  ccd_saude: "Saúde",
  ccd_gestao_publica: "Gestão pública",
  ccd_meio_ambiente: "Meio ambiente",
  ccd_cidades_sustentaveis: "Cidades",
  ccd_agropecuaria: "Agro",
  ccd_transicao_energetica: "Energia",
  ccd_inclusao: "Inclusão",
  ccd_educacao: "Educação",
  ccd_seguranca_alimentar: "Alimentos",
  ccd_seguranca_publica: "Segurança",
  ccd_industria_4_0: "Indústria 4.0",
};

const CALL_COLUMNS: ColumnDef[] = [
  { id: "2019", label: "Chamada 2019", shortLabel: "2019" },
  { id: "2021", label: "Chamada 2021", shortLabel: "2021" },
  { id: "2023", label: "Chamada 2023", shortLabel: "2023" },
  { id: "2024", label: "Chamada 2024", shortLabel: "2024" },
  { id: "2025", label: "Chamada 2025", shortLabel: "2025" },
  { id: "other", label: "CEPID, CPA e outros", shortLabel: "CEPID / CPA" },
];

const wb = initWorkbench();
const tip = getTooltip();
const chart = byId<HTMLDivElement>("matrix-chart");
const roleSelect = byId<HTMLSelectElement>("matrix-role");
const levelSelect = byId<HTMLSelectElement>("matrix-level");
const limitSelect = byId<HTMLSelectElement>("matrix-limit");
const searchInput = byId<HTMLInputElement>("matrix-search");

let matrixData: MatrixData | null = null;
let axisColumns: ColumnDef[] = [];
let centerAxes = new Map<string, string[]>();
let axisMode: AxisMode = "axis";
let selected: { kind: "cell" | "row" | "col"; id: string } | null = null;

function cleanAxisLabel(label: string): string {
  return label.replace(/\s*\(eixo do portal CCD\)\s*$/i, "").trim();
}

function heatClass(count: number): string {
  if (count <= 0) return "cm-0";
  if (count === 1) return "cm-1";
  if (count <= 3) return "cm-2";
  if (count <= 7) return "cm-3";
  return "cm-4";
}

function renderLegend(): void {
  const el = document.getElementById("matrix-legend");
  if (!el) return;
  const step = (pct: number) => `color-mix(in oklab, ${COLORS.instrument} ${pct}%, ${COLORS.sheet})`;
  el.innerHTML = [
    legendSwatch(step(14), "1 centro", { bar: true }),
    legendSwatch(step(30), "2 a 3", { bar: true }),
    legendSwatch(step(54), "4 a 7", { bar: true }),
    legendSwatch(step(82), "8 ou mais", { bar: true }),
    `<span class="legend-item"><span class="legend-swatch dot" style="background:${COLORS.person}"></span><span>Inclui demandante</span></span>`,
    legendSwatch(COLORS.accent, "Seleção atual", { outline: true }),
  ].join("");
}

function matchesLevel(level: string, filter: string): boolean {
  const norm = (level || "").toLowerCase();
  if (!filter) return true;
  if (filter === "publico") return norm === "estadual" || norm === "municipal" || norm === "federal";
  return norm === filter;
}

function colKeysFor(cell: MatrixCell): string[] {
  if (axisMode === "call") {
    const yr = String(cell.call_year || "").trim();
    return CALL_COLUMNS.some((c) => c.id === yr) ? [yr] : ["other"];
  }
  const axes = centerAxes.get(cell.center_id);
  return axes && axes.length ? axes : ["non_ccd"];
}

function formatCellListHTML(items: MatrixCell[]): string {
  const sorted = [...items].sort((a, b) => {
    const ra = ROLE_ORDER[a.role] ?? 9;
    const rb = ROLE_ORDER[b.role] ?? 9;
    if (ra !== rb) return ra - rb;
    return a.center_acronym.localeCompare(b.center_acronym, "pt-BR");
  });
  return `<ul class="cm-inspector-list">${sorted
    .map((c) => {
      const conf = CONFIDENCE_LABELS[c.confidence] ?? c.confidence;
      const confCls = c.confidence === "confirmed" ? "tag tag-confirmed" : c.confidence === "to_verify" ? "tag tag-verify" : "tag";
      const subs = c.sub_partners?.length ? `<p class="detail-meta">Via ${escapeHTML(c.sub_partners.join(", "))}</p>` : "";
      const probs = c.problems?.length
        ? `<p class="detail-meta">Problema: ${escapeHTML(c.problems.map((p) => p.label).join("; "))}</p>`
        : "";
      const ev = c.evidence ? `<p class="detail-meta">${escapeHTML(truncate(c.evidence, 150))}</p>` : "";
      return `<li class="cm-inspector-item">
        <div class="cm-inspector-item-head">
          <button type="button" class="clickable-chip" data-dossier="${escapeHTML(c.center_id)}" title="${escapeHTML(c.center_name)}">
            ${renderProgramGlyphSVG(c.program, 11)} <strong>${escapeHTML(c.center_acronym)}</strong>
          </button>
          <span class="inline-list">
            <span class="tag">${escapeHTML(c.role)}</span>
            <span class="${confCls}">${escapeHTML(conf)}</span>
          </span>
        </div>
        ${subs}${probs}${ev}
      </li>`;
    })
    .join("")}</ul>`;
}

function summarizeRoles(items: MatrixCell[]): string {
  const counts = new Map<string, number>();
  for (const it of items) counts.set(it.role, (counts.get(it.role) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => (ROLE_ORDER[a[0]] ?? 9) - (ROLE_ORDER[b[0]] ?? 9))
    .map(([role, n]) => `${formatInt(n)} ${role}`)
    .join(", ");
}

function openCellInspector(row: RowDef, col: ColumnDef, items: MatrixCell[]): void {
  const body = wb.openInspector(`
    <p class="detail-meta">${escapeHTML(row.name)}</p>
    <h2>${escapeHTML(row.acronym)} · ${escapeHTML(col.label)}</h2>
    <dl class="kv">
      <dt>Centros distintos</dt><dd>${formatInt(items.length)}</dd>
      <dt>Papéis</dt><dd>${escapeHTML(summarizeRoles(items))}</dd>
    </dl>
    <h3>Centros nesta interseção</h3>
    ${formatCellListHTML(items)}`);
  wireDossierButtons(body);
}

function openRowInspector(row: RowDef, items: MatrixCell[]): void {
  const unique = new Map<string, MatrixCell>();
  for (const it of items) {
    const prev = unique.get(it.center_id);
    if (!prev || (ROLE_ORDER[it.role] ?? 9) < (ROLE_ORDER[prev.role] ?? 9)) unique.set(it.center_id, it);
  }
  const list = [...unique.values()];
  const body = wb.openInspector(`
    <p class="detail-meta">Esfera ${escapeHTML(row.level || "não informada")}</p>
    <h2>${escapeHTML(row.acronym)}</h2>
    <p>${escapeHTML(row.name)}</p>
    <dl class="kv">
      <dt>Centros vinculados</dt><dd>${formatInt(list.length)}</dd>
      <dt>Papéis</dt><dd>${escapeHTML(summarizeRoles(list))}</dd>
    </dl>
    <h3>Todos os centros no recorte</h3>
    ${formatCellListHTML(list)}`);
  wireDossierButtons(body);
}

function openColInspector(col: ColumnDef, rows: RowDef[], buckets: Map<string, MatrixCell[]>): void {
  const unique = new Map<string, MatrixCell>();
  const secCounts: { acronym: string; count: number }[] = [];
  for (const r of rows) {
    const items = buckets.get(`${r.partner_id}|${col.id}`) ?? [];
    if (!items.length) continue;
    secCounts.push({ acronym: r.acronym, count: items.length });
    for (const it of items) {
      const prev = unique.get(it.center_id);
      if (!prev || (ROLE_ORDER[it.role] ?? 9) < (ROLE_ORDER[prev.role] ?? 9)) unique.set(it.center_id, it);
    }
  }
  secCounts.sort((a, b) => b.count - a.count);
  const secTags = secCounts
    .map((s) => `<span class="tag">${escapeHTML(s.acronym)}&nbsp;<span class="mono">${formatInt(s.count)}</span></span>`)
    .join("");
  const list = [...unique.values()];
  const body = wb.openInspector(`
    <p class="detail-meta">${axisMode === "axis" ? "Eixo temático do portal CCD" : "Chamada / modalidade"}</p>
    <h2>${escapeHTML(col.label)}</h2>
    <dl class="kv">
      <dt>Centros distintos</dt><dd>${formatInt(list.length)}</dd>
      <dt>Órgãos presentes</dt><dd>${formatInt(secCounts.length)}</dd>
    </dl>
    <h3>Órgãos nesta coluna</h3>
    <div class="inline-list">${secTags}</div>
    <h3>Centros vinculados</h3>
    ${formatCellListHTML(list)}`);
  wireDossierButtons(body);
}

function paintSelection(): void {
  chart.querySelectorAll(".is-selected").forEach((el) => el.classList.remove("is-selected"));
  if (!selected) return;
  if (selected.kind === "cell") {
    chart.querySelector(`.cm-cell[data-key="${CSS.escape(selected.id)}"]`)?.classList.add("is-selected");
  } else if (selected.kind === "row") {
    chart.querySelector(`.cm-row-btn[data-row="${CSS.escape(selected.id)}"]`)?.classList.add("is-selected");
  } else {
    chart.querySelector(`.cm-col-btn[data-col="${CSS.escape(selected.id)}"]`)?.classList.add("is-selected");
  }
}

function render(): void {
  if (!matrixData) return;
  const roleFilter = roleSelect.value;
  const levelFilter = levelSelect.value;
  const limitVal = limitSelect.value;
  const query = searchInput.value.trim().toLowerCase();

  const grouped = matrixData.secretariat_groups;
  const partnerList: MatrixPartner[] = grouped?.root_partners ?? matrixData.partners;
  const partnerById = new Map(partnerList.map((p) => [p.partner_id, p]));
  const rawCells: MatrixCell[] = grouped?.grouped_cells ?? matrixData.cells;

  const filteredCells = rawCells.filter((cell) => {
    const pid = cell.root_partner_id || cell.partner_id;
    const p = partnerById.get(pid);
    if (!p || !matchesLevel(p.level, levelFilter)) return false;
    if (roleFilter && cell.role !== roleFilter) return false;
    if (query) {
      const hay = `${p.acronym} ${p.name} ${cell.center_acronym} ${cell.center_name} ${(cell.sub_partners ?? []).join(" ")}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (!filteredCells.length) {
    wb.setCounter("0 órgãos · 0 centros");
    chart.innerHTML = stateHTML("empty", "Nenhum vínculo corresponde aos filtros atuais.");
    wb.closeInspector();
    return;
  }

  // Constrói linhas (secretarias ordenadas por nº de centros distintos no recorte)
  const cellsByRow = new Map<string, MatrixCell[]>();
  const distinctByRow = new Map<string, Set<string>>();
  for (const c of filteredCells) {
    const pid = c.root_partner_id || c.partner_id;
    const arr = cellsByRow.get(pid) ?? [];
    arr.push(c);
    cellsByRow.set(pid, arr);
    const set = distinctByRow.get(pid) ?? new Set<string>();
    set.add(c.center_id);
    distinctByRow.set(pid, set);
  }

  let rows: RowDef[] = [...distinctByRow.entries()]
    .map(([pid, set]) => {
      const p = partnerById.get(pid);
      return {
        partner_id: pid,
        acronym: p?.acronym || p?.name || pid,
        name: p?.name || pid,
        level: p?.level || "",
        totalCenters: set.size,
      };
    })
    .sort((a, b) => b.totalCenters - a.totalCenters || a.acronym.localeCompare(b.acronym, "pt-BR"));

  const totalMatchingRows = rows.length;
  if (limitVal !== "all") {
    const cap = Number(limitVal) || 14;
    rows = rows.slice(0, cap);
  }
  const visibleRowIds = new Set(rows.map((r) => r.partner_id));

  // Constrói colunas e interseções
  const buckets = new Map<string, Map<string, MatrixCell>>();
  const colDistinct = new Map<string, Set<string>>();
  const visibleDistinctCenters = new Set<string>();

  for (const cell of filteredCells) {
    const pid = cell.root_partner_id || cell.partner_id;
    if (!visibleRowIds.has(pid)) continue;
    visibleDistinctCenters.add(cell.center_id);
    for (const colId of colKeysFor(cell)) {
      const key = `${pid}|${colId}`;
      const bucket = buckets.get(key) ?? new Map<string, MatrixCell>();
      const prev = bucket.get(cell.center_id);
      if (!prev || (ROLE_ORDER[cell.role] ?? 9) < (ROLE_ORDER[prev.role] ?? 9)) {
        bucket.set(cell.center_id, cell);
      }
      buckets.set(key, bucket);
      const cset = colDistinct.get(colId) ?? new Set<string>();
      cset.add(cell.center_id);
      colDistinct.set(colId, cset);
    }
  }

  let cols: ColumnDef[];
  if (axisMode === "call") {
    cols = CALL_COLUMNS.filter((c) => c.id !== "other" || (colDistinct.get("other")?.size ?? 0) > 0);
  } else {
    cols = [...axisColumns];
    if ((colDistinct.get("non_ccd")?.size ?? 0) > 0) {
      cols.push({ id: "non_ccd", label: "CEPID, CPA e sem eixo CCD", shortLabel: "CEPID / CPA" });
    }
  }

  const bucketArrays = new Map<string, MatrixCell[]>();
  for (const [k, map] of buckets) bucketArrays.set(k, [...map.values()]);

  const colWord = axisMode === "axis" ? "eixos" : "colunas";
  const capNote = totalMatchingRows > rows.length ? ` (de ${formatInt(totalMatchingRows)})` : "";
  wb.setCounter(`${formatInt(rows.length)} órgãos${capNote} × ${formatInt(cols.length)} ${colWord} · ${formatInt(visibleDistinctCenters.size)} centros`);

  const headCols = cols
    .map((c) => {
      const n = colDistinct.get(c.id)?.size ?? 0;
      return `<th><button type="button" class="cm-col-btn" data-col="${escapeHTML(c.id)}" title="${escapeHTML(c.label)}: ${formatInt(n)} centros"><span>${escapeHTML(c.shortLabel)}</span><span class="cm-col-n">${formatInt(n)}</span></button></th>`;
    })
    .join("");

  const bodyRows = rows
    .map((r) => {
      const lvl = LEVEL_SHORT[r.level.toLowerCase()] ?? "";
      const tds = cols
        .map((c) => {
          const key = `${r.partner_id}|${c.id}`;
          const items = bucketArrays.get(key) ?? [];
          const n = items.length;
          if (!n) {
            return `<td><span class="cm-cell cm-0" aria-hidden="true">·</span></td>`;
          }
          const hasDemand = items.some((it) => it.role === "demandante");
          const dot = hasDemand ? `<span class="cm-demand-dot" aria-hidden="true"></span>` : "";
          return `<td><button type="button" class="cm-cell ${heatClass(n)}" data-key="${escapeHTML(key)}" data-row="${escapeHTML(r.partner_id)}" data-col="${escapeHTML(c.id)}" aria-label="${escapeHTML(r.acronym)} em ${escapeHTML(c.label)}: ${formatInt(n)} centros">${formatInt(n)}${dot}</button></td>`;
        })
        .join("");
      return `<tr data-row="${escapeHTML(r.partner_id)}">
        <th><button type="button" class="cm-row-btn" data-row="${escapeHTML(r.partner_id)}" title="${escapeHTML(r.name)}"><span class="cm-row-label">${escapeHTML(truncate(r.acronym, 22))}</span>${lvl ? `<span class="cm-row-level">${escapeHTML(lvl)}</span>` : ""}</button></th>
        ${tds}
        <td class="cm-total-cell">${formatInt(r.totalCenters)}</td>
      </tr>`;
    })
    .join("");

  chart.innerHTML = `<div class="cmatrix-sheet">
    <table class="cmatrix" role="grid" aria-label="Matriz condensada de secretarias por ${axisMode === "axis" ? "eixo temático" : "chamada"}">
      <thead>
        <tr>
          <th class="cm-corner">Secretaria / órgão</th>
          ${headCols}
          <th class="cm-total-col">Total</th>
        </tr>
      </thead>
      <tbody>${bodyRows}</tbody>
    </table>
  </div>`;

  const rowMap = new Map(rows.map((r) => [r.partner_id, r]));
  const colMap = new Map(cols.map((c) => [c.id, c]));

  const setHot = (rowId: string | null, colId: string | null) => {
    chart.querySelectorAll(".is-hot").forEach((el) => el.classList.remove("is-hot"));
    if (rowId) chart.querySelector(`tr[data-row="${CSS.escape(rowId)}"]`)?.classList.add("is-hot");
    if (colId) chart.querySelector(`.cm-col-btn[data-col="${CSS.escape(colId)}"]`)?.classList.add("is-hot");
  };

  chart.querySelectorAll<HTMLButtonElement>(".cm-cell[data-key]").forEach((btn) => {
    const key = btn.dataset["key"] ?? "";
    const rowId = btn.dataset["row"] ?? "";
    const colId = btn.dataset["col"] ?? "";
    const row = rowMap.get(rowId);
    const col = colMap.get(colId);
    const items = bucketArrays.get(key) ?? [];
    if (!row || !col) return;

    btn.addEventListener("pointerenter", () => setHot(rowId, colId));
    btn.addEventListener("pointermove", (e) => {
      tip.show(
        `<strong>${escapeHTML(row.acronym)} · ${escapeHTML(col.label)}</strong><br/>` +
          `<span class="mono">${formatInt(items.length)}</span> ${items.length === 1 ? "centro" : "centros"} (${escapeHTML(summarizeRoles(items))})`,
        e
      );
    });
    btn.addEventListener("pointerleave", () => {
      setHot(null, null);
      tip.hide();
    });
    btn.addEventListener("click", () => {
      selected = { kind: "cell", id: key };
      paintSelection();
      openCellInspector(row, col, items);
    });
  });

  chart.querySelectorAll<HTMLButtonElement>(".cm-row-btn").forEach((btn) => {
    const rowId = btn.dataset["row"] ?? "";
    const row = rowMap.get(rowId);
    if (!row) return;
    btn.addEventListener("pointerenter", () => setHot(rowId, null));
    btn.addEventListener("pointerleave", () => setHot(null, null));
    btn.addEventListener("click", () => {
      selected = { kind: "row", id: rowId };
      paintSelection();
      openRowInspector(row, cellsByRow.get(rowId) ?? []);
    });
  });

  chart.querySelectorAll<HTMLButtonElement>(".cm-col-btn").forEach((btn) => {
    const colId = btn.dataset["col"] ?? "";
    const col = colMap.get(colId);
    if (!col) return;
    btn.addEventListener("pointerenter", () => setHot(null, colId));
    btn.addEventListener("pointerleave", () => setHot(null, null));
    btn.addEventListener("click", () => {
      selected = { kind: "col", id: colId };
      paintSelection();
      openColInspector(col, rows, bucketArrays);
    });
  });

  paintSelection();
}

wb.onInspectorClose(() => {
  selected = null;
  paintSelection();
});

async function init(): Promise<void> {
  renderLegend();
  const [summary, mat, themes] = await Promise.all([
    fetchJSON<Summary>("data/summary.json"),
    fetchJSON<MatrixData>("data/matrix.json"),
    fetchJSON<ThemesData>("data/themes.json"),
  ]);
  matrixData = mat;
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);

  axisColumns = (themes.portal_axes ?? []).map((ax) => ({
    id: ax.theme_id,
    label: cleanAxisLabel(ax.label),
    shortLabel: SHORT_AXIS_LABELS[ax.theme_id] ?? cleanAxisLabel(ax.label),
  }));
  centerAxes = new Map<string, string[]>();
  for (const ax of themes.portal_axes ?? []) {
    for (const cid of ax.center_ids ?? []) {
      const list = centerAxes.get(cid) ?? [];
      list.push(ax.theme_id);
      centerAxes.set(cid, list);
    }
  }

  const st = getState();
  if (st.center) searchInput.value = st.center;

  document.querySelectorAll<HTMLButtonElement>("[data-axis]").forEach((btn) => {
    btn.addEventListener("click", () => {
      axisMode = btn.dataset["axis"] === "call" ? "call" : "axis";
      document.querySelectorAll<HTMLButtonElement>("[data-axis]").forEach((b) =>
        b.setAttribute("aria-pressed", String(b === btn))
      );
      selected = null;
      wb.closeInspector();
      render();
    });
  });

  [roleSelect, levelSelect, limitSelect].forEach((el) =>
    el.addEventListener("change", () => {
      selected = null;
      wb.closeInspector();
      render();
    })
  );
  searchInput.addEventListener("input", () => {
    selected = null;
    wb.closeInspector();
    render();
  });
  byId("matrix-reset").addEventListener("click", () => {
    roleSelect.value = "";
    levelSelect.value = "publico";
    limitSelect.value = "14";
    searchInput.value = "";
    selected = null;
    wb.closeInspector();
    render();
  });

  render();
}

init().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  chart.innerHTML = stateHTML("error", `Não foi possível carregar os dados da matriz: ${msg}`);
});
