/**
 * Matriz órgãos públicos por centros.
 *
 * Quatro SVGs numa grade CSS: canto, cabeçalho de colunas (fixo no topo), rótulos de linhas
 * (fixos à esquerda) e corpo. A rolagem acontece só dentro do quadro da matriz e os dois
 * cabeçalhos continuam visíveis. Passar o cursor sobre uma célula acende linha e coluna;
 * clicar abre o inspetor.
 *
 * Células: rampa de luminosidade do lago (medida declarada, do papel ao azul) pela força do
 * papel do órgão. Ipê (COLORS.person) marca só a célula selecionada.
 */
import * as d3 from "d3";
import {
  COLORS,
  CONFIDENCE_LABELS,
  byId,
  escapeHTML,
  fetchJSON,
  formatInt,
  getProgramStyle,
  getTooltip,
  legendSwatch,
  matchesProgram,
  renderProgramLegend,
  renderUnverifiedBanner,
  stateHTML,
  truncate,
} from "../common";
import { openCenterDossier } from "../dossier";
import { getState, setState } from "../state";
import type { MatrixCell, MatrixCenter, MatrixData, Summary } from "../types";
import { initWorkbench, observeSize, wireDossierButtons } from "../workbench";

const SYMBOLS = {
  circle: d3.symbolCircle,
  square: d3.symbolSquare,
  triangle: d3.symbolTriangle,
  diamond: d3.symbolDiamond,
} as const;

/** Posição de cada papel na rampa (1 = mais forte). */
const ROLE_RAMP: Record<string, number> = {
  demandante: 1,
  "co-financiador": 0.72,
  parceiro: 0.5,
  "a classificar": 0.28,
};
const PROGRAM_ORDER: Record<string, number> = { CCD: 0, CEPID: 1, CPA: 2, CPE: 2 };

interface Row {
  partner_id: string;
  acronym: string;
  name: string;
  count: number;
}

const wb = initWorkbench();
wb.hud({});
const tip = getTooltip();
const chart = byId<HTMLDivElement>("matrix-chart");
const searchInput = byId<HTMLInputElement>("matrix-search");
const programSelect = byId<HTMLSelectElement>("matrix-program");
const callSelect = byId<HTMLSelectElement>("matrix-call");
const minSelect = byId<HTMLSelectElement>("matrix-min-centers");
const sortSelect = byId<HTMLSelectElement>("matrix-sort");

let data: MatrixData | null = null;
let groupMode: "grouped" | "individual" = "grouped";
let selectedKey = "";
let clearSelection: () => void = () => {};

const cellKey = (c: MatrixCell) => `${c.partner_id}|${c.center_id}`;

function roleColor(role: string): string {
  const t = ROLE_RAMP[role] ?? ROLE_RAMP["a classificar"] ?? 0.28;
  // Os tokens são oklch: a mistura fica a cargo do CSS
  return `color-mix(in oklab, ${COLORS.instrument} ${Math.round(t * 100)}%, ${COLORS.sheet})`;
}

function renderLegend(): void {
  const el = document.getElementById("matrix-legend");
  if (!el) return;
  el.innerHTML = [
    ...Object.keys(ROLE_RAMP).map((role) => legendSwatch(roleColor(role), role, { bar: true })),
    legendSwatch(COLORS.ink2, "Tracejado: a confirmar", { dashed: true }),
    legendSwatch(COLORS.accent, "Seleção atual", { outline: true }),
  ].join("");
}

function showCell(cell: MatrixCell): void {
  const probs = (cell.problems ?? [])
    .map(
      (p) =>
        `<li><strong>${escapeHTML(p.label)}</strong>${p.sdg ? ` <span class="detail-meta">(ODS ${escapeHTML(String(p.sdg).replace(/;/g, ", "))})</span>` : ""}</li>`
    )
    .join("");
  const sub = cell.sub_partners?.length
    ? `<h3>Órgãos vinculados</h3><p>${escapeHTML(cell.sub_partners.join(", "))}</p>`
    : "";
  const body = wb.openInspector(`
    <p class="detail-meta">${escapeHTML(cell.partner_name || cell.partner_acronym)}</p>
    <h2>${escapeHTML(cell.partner_acronym)} e ${escapeHTML(cell.center_acronym)}</h2>
    <p>${escapeHTML(cell.center_name)}</p>
    <dl class="kv">
      <dt>Papel</dt><dd><span class="tag">${escapeHTML(cell.role)}</span></dd>
      <dt>Programa</dt><dd>${escapeHTML(cell.program)}${cell.call_year ? `, chamada <span class="mono">${escapeHTML(cell.call_year)}</span>` : ""}</dd>
      <dt>Confiança</dt><dd>${escapeHTML(CONFIDENCE_LABELS[cell.confidence] ?? cell.confidence)}</dd>
    </dl>
    ${sub}
    <h3>Problemas públicos declarados</h3>
    <ul>${probs || "<li>Nenhum problema público associado separadamente.</li>"}</ul>
    <h3>Evidência</h3>
    <p class="detail-meta">${escapeHTML(cell.evidence || "Sem evidência registrada.")}</p>
    <div class="wb-actions">
      <button type="button" class="btn-link" data-dossier="${escapeHTML(cell.center_id)}">Abrir dossiê de ${escapeHTML(cell.center_acronym)}</button>
    </div>`);
  wireDossierButtons(body);
}

function activeFilters(): number {
  return (
    Number(Boolean(searchInput.value.trim())) +
    Number(Boolean(programSelect.value)) +
    Number(Boolean(callSelect.value)) +
    Number(minSelect.value !== "2")
  );
}

function draw(): void {
  if (!data) return;
  const keepScroll = { left: chart.scrollLeft, top: chart.scrollTop };
  tip.hide();

  const grouped = groupMode === "grouped" && data.secretariat_groups;
  const rawCells = grouped ? (data.secretariat_groups?.grouped_cells ?? []) : data.cells;
  const basePartners = grouped ? (data.secretariat_groups?.root_partners ?? []) : data.partners;
  const partnerLookup = new Map(basePartners.map((p) => [p.partner_id, p]));
  const centerLookup = new Map(data.centers.map((c) => [c.center_id, c]));

  const program = programSelect.value;
  const call = callSelect.value;
  const minCenters = Number(minSelect.value || 1);
  const q = searchInput.value.trim().toLowerCase();

  let filtered = rawCells.filter(
    (c) => matchesProgram(c.program, program) && (!call || String(c.call_year || "") === call)
  );
  if (q) {
    filtered = filtered.filter((c) =>
      [c.partner_acronym, c.partner_name, c.root_acronym ?? "", c.center_acronym, c.center_name]
        .some((s) => s.toLowerCase().includes(q))
    );
  }

  const partnerCenters = new Map<string, Set<string>>();
  for (const c of filtered) {
    const set = partnerCenters.get(c.partner_id) ?? new Set<string>();
    set.add(c.center_id);
    partnerCenters.set(c.partner_id, set);
  }
  const rows: Row[] = [...partnerCenters.entries()]
    .filter(([, set]) => set.size >= minCenters)
    .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
    .map(([pid, set]) => {
      const info = partnerLookup.get(pid);
      return { partner_id: pid, acronym: info?.acronym || info?.name || pid, name: info?.name || pid, count: set.size };
    });
  const rowIds = new Set(rows.map((r) => r.partner_id));
  const cells = filtered.filter((c) => rowIds.has(c.partner_id));

  const perCenter = d3.rollup(cells, (v) => v.length, (c) => c.center_id);
  const centers: MatrixCenter[] = [...perCenter.keys()].map(
    (id) =>
      centerLookup.get(id) ?? {
        center_id: id,
        acronym: id,
        name: id,
        program: "other",
        call_year: "",
        host_unit: "",
        confidence: "to_verify",
      }
  );
  const alpha = (a: MatrixCenter, b: MatrixCenter) => a.acronym.localeCompare(b.acronym, "pt-BR");
  const sort = sortSelect.value;
  centers.sort((a, b) => {
    if (sort === "partners") return (perCenter.get(b.center_id) ?? 0) - (perCenter.get(a.center_id) ?? 0) || alpha(a, b);
    if (sort === "alpha") return alpha(a, b);
    return (PROGRAM_ORDER[a.program] ?? 9) - (PROGRAM_ORDER[b.program] ?? 9) || alpha(a, b);
  });

  wb.setCounter(`${formatInt(rows.length)} órgãos, ${formatInt(centers.length)} centros, ${formatInt(cells.length)} vínculos`);
  wb.setFilterBadge(activeFilters());

  if (!rows.length || !centers.length) {
    chart.innerHTML = stateHTML(
      "empty",
      "Nenhum vínculo para estes filtros. Limpe a busca, troque a chamada ou inclua órgãos com 1 centro."
    );
    clearSelection = () => {};
    return;
  }

  // Dimensões: as colunas ocupam a largura disponível, entre 22 e 40px
  const leftW = 184;
  const topH = 118;
  const avail = Math.max(200, chart.clientWidth - leftW - 16);
  const cellW = Math.max(22, Math.min(40, Math.floor(avail / centers.length)));
  const cellH = 26;
  const bodyW = centers.length * cellW + 12;
  const bodyH = rows.length * cellH + 8;

  const x = d3.scaleBand<string>().domain(centers.map((c) => c.center_id)).range([0, centers.length * cellW]).padding(0.1);
  const y = d3.scaleBand<string>().domain(rows.map((r) => r.partner_id)).range([4, 4 + rows.length * cellH]).padding(0.14);
  const C = {
    ink: COLORS.ink,
    ink2: COLORS.ink2,
    muted: COLORS.muted,
    accent: COLORS.accent,
    paper: COLORS.paper,
    sheet: COLORS.sheet,
    hover: COLORS.markSoft,
  };

  chart.innerHTML = "";
  const grid = d3
    .select(chart)
    .append("div")
    .attr("class", "matrix-grid")
    .style("grid-template-columns", `${leftW}px ${bodyW}px`)
    .style("grid-template-rows", `${topH}px ${bodyH}px`)
    .attr("role", "group")
    .attr("aria-label", `Matriz de ${rows.length} órgãos por ${centers.length} centros`);

  const corner = grid.append("svg").attr("class", "matrix-corner").attr("width", leftW).attr("height", topH);
  corner
    .append("text")
    .attr("x", leftW - 12)
    .attr("y", topH - 12)
    .attr("text-anchor", "end")
    .attr("fill", C.muted)
    .text(grouped ? "Secretaria (centros)" : "Órgão (centros)");

  const colsSvg = grid.append("svg").attr("class", "matrix-cols").attr("width", bodyW).attr("height", topH);
  const rowsSvg = grid.append("svg").attr("class", "matrix-rows").attr("width", leftW).attr("height", bodyH);
  const body = grid.append("svg").attr("class", "matrix-body").attr("width", bodyW).attr("height", bodyH);

  // Faixas alternadas e cruz de destaque
  body
    .append("g")
    .selectAll("rect")
    .data(rows)
    .join("rect")
    .attr("x", 0)
    .attr("y", (d) => (y(d.partner_id) ?? 0) - (y.step() - y.bandwidth()) / 2)
    .attr("width", centers.length * cellW)
    .attr("height", y.step())
    .attr("fill", (_, i) => (i % 2 === 0 ? C.paper : C.sheet));
  const crossRow = body.append("rect").attr("fill", C.hover).attr("opacity", 0).attr("pointer-events", "none");
  const crossCol = body.append("rect").attr("fill", C.hover).attr("opacity", 0).attr("pointer-events", "none");

  const colG = colsSvg
    .selectAll<SVGGElement, MatrixCenter>("g")
    .data(centers)
    .join("g")
    .attr("class", "matrix-col-label")
    .attr("transform", (d) => `translate(${(x(d.center_id) ?? 0) + x.bandwidth() / 2},${topH - 12})`)
    .attr("tabindex", 0)
    .attr("role", "button")
    .attr("aria-label", (d) => `Abrir dossiê de ${d.acronym}`)
    .on("click", (_, d) => void openCenterDossier(d.center_id))
    .on("keydown", (event: KeyboardEvent, d) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        void openCenterDossier(d.center_id);
      }
    });
  colG
    .append("path")
    .attr("transform", "translate(0,2)")
    .attr("d", (d) => d3.symbol().type(SYMBOLS[getProgramStyle(d.program).shape]).size(36)() ?? "")
    .attr("fill", (d) => getProgramStyle(d.program).color);
  colG
    .append("text")
    .attr("transform", "translate(3,-7) rotate(-52)")
    .attr("font-size", 11)
    .attr("fill", C.ink2)
    .text((d) => truncate(d.acronym, 18));
  colG.append("title").text((d) => d.name);

  const rowG = rowsSvg
    .selectAll<SVGGElement, Row>("g")
    .data(rows)
    .join("g")
    .attr("class", "matrix-row-label")
    .attr("transform", (d) => `translate(${leftW - 12},${(y(d.partner_id) ?? 0) + y.bandwidth() / 2})`);
  const rowText = rowG.append("text").attr("dy", "0.35em").attr("text-anchor", "end").attr("font-size", 12).attr("fill", C.ink2);
  rowText.append("tspan").text((d) => truncate(d.acronym, 18));
  rowText.append("tspan").attr("dx", 6).attr("fill", C.muted).attr("class", "mono").text((d) => d.count);
  rowG.append("title").text((d) => d.name);

  const restStroke = (d: MatrixCell) => (d.confidence === "confirmed" ? "none" : C.ink2);
  const cellRects = body
    .append("g")
    .selectAll<SVGRectElement, MatrixCell>("rect")
    .data(cells)
    .join("rect")
    .attr("class", "matrix-cell")
    .attr("x", (d) => x(d.center_id) ?? 0)
    .attr("y", (d) => y(d.partner_id) ?? 0)
    .attr("width", x.bandwidth())
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .style("fill", (d) => roleColor(d.role))
    .attr("tabindex", 0)
    .attr("role", "button")
    .attr("aria-label", (d) => `${d.partner_acronym} e ${d.center_acronym}, papel ${d.role}`);

  const paint = () => {
    cellRects
      .attr("stroke", (d) => (cellKey(d) === selectedKey ? C.accent : restStroke(d)))
      .attr("stroke-width", (d) => (cellKey(d) === selectedKey ? 2.5 : 1))
      .attr("stroke-dasharray", (d) => (cellKey(d) === selectedKey || d.confidence === "confirmed" ? null : "2 2"));
    cellRects.filter((d) => cellKey(d) === selectedKey).raise();
  };

  const cross = (d: MatrixCell | null) => {
    if (!d) {
      crossRow.attr("opacity", 0);
      crossCol.attr("opacity", 0);
      rowG.classed("is-hot", false);
      colG.classed("is-hot", false);
      return;
    }
    crossRow
      .attr("x", 0)
      .attr("y", (y(d.partner_id) ?? 0) - (y.step() - y.bandwidth()) / 2)
      .attr("width", centers.length * cellW)
      .attr("height", y.step())
      .attr("opacity", 0.55);
    crossCol
      .attr("x", (x(d.center_id) ?? 0) - (x.step() - x.bandwidth()) / 2)
      .attr("y", 0)
      .attr("width", x.step())
      .attr("height", bodyH)
      .attr("opacity", 0.55);
    rowG.classed("is-hot", (r) => r.partner_id === d.partner_id);
    colG.classed("is-hot", (c) => c.center_id === d.center_id);
  };

  const select = (d: MatrixCell) => {
    selectedKey = cellKey(d);
    paint();
    showCell(d);
  };

  cellRects
    .on("pointerenter focus", (event: PointerEvent | FocusEvent, d) => {
      cross(d);
      if ("clientX" in event) {
        tip.show(
          `<strong>${escapeHTML(d.partner_acronym)} e ${escapeHTML(d.center_acronym)}</strong><br/>Papel: ${escapeHTML(d.role)}`,
          event
        );
      }
    })
    .on("pointermove", (event: PointerEvent, d) =>
      tip.show(
        `<strong>${escapeHTML(d.partner_acronym)} e ${escapeHTML(d.center_acronym)}</strong><br/>Papel: ${escapeHTML(d.role)}`,
        event
      )
    )
    .on("pointerleave blur", () => {
      tip.hide();
      cross(null);
    })
    .on("click", (event: MouseEvent, d) => {
      event.stopPropagation();
      select(d);
    })
    .on("keydown", (event: KeyboardEvent, d) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select(d);
      }
    });

  body.on("click", () => {
    if (selectedKey) wb.closeInspector();
  });

  clearSelection = () => {
    selectedKey = "";
    paint();
  };
  paint();
  chart.scrollLeft = keepScroll.left;
  chart.scrollTop = keepScroll.top;
}

function syncURL(): void {
  setState({ program: programSelect.value });
}

wb.onInspectorClose(() => clearSelection());

let lastWidth = 0;
observeSize(chart, ({ width }) => {
  if (!data || Math.abs(width - lastWidth) < 24) return;
  lastWidth = width;
  draw();
});

async function init(): Promise<void> {
  renderLegend();
  renderProgramLegend(document.getElementById("program-legend"));
  const [summary, matrix] = await Promise.all([
    fetchJSON<Summary>("data/summary.json"),
    fetchJSON<MatrixData>("data/matrix.json"),
  ]);
  data = matrix;
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);

  programSelect.value = getState().program;

  document.querySelectorAll<HTMLButtonElement>(".wb-modes button[data-group]").forEach((btn) => {
    btn.addEventListener("click", () => {
      groupMode = btn.dataset["group"] === "individual" ? "individual" : "grouped";
      document
        .querySelectorAll<HTMLButtonElement>(".wb-modes button[data-group]")
        .forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      wb.closeInspector();
      draw();
    });
  });

  programSelect.addEventListener("change", () => {
    syncURL();
    draw();
  });
  for (const el of [callSelect, minSelect, sortSelect]) el.addEventListener("change", draw);
  let timer = 0;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(draw, 120);
  });
  byId("matrix-reset").addEventListener("click", () => {
    searchInput.value = "";
    programSelect.value = "";
    callSelect.value = "";
    minSelect.value = "2";
    sortSelect.value = "program";
    syncURL();
    draw();
  });

  lastWidth = chart.clientWidth;
  draw();
}

init().catch((err: unknown) => {
  console.error(err);
  chart.innerHTML = stateHTML(
    "error",
    `Não foi possível carregar a matriz (${err instanceof Error ? err.message : String(err)}). Recarregue a página ou confira se data/matrix.json foi gerado.`
  );
});
