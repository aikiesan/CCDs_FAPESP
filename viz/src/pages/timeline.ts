/**
 * Linha do tempo: centros vigentes por ano (empilhados por programa) e o cronograma de cada
 * centro.
 *
 * Arrastar no gráfico anual recorta uma janela de anos: o cronograma mostra só os centros
 * vigentes na janela e aproxima o eixo nela. O eixo de anos do cronograma fica fixo no topo
 * enquanto as linhas rolam. Clicar numa barra abre o inspetor do centro.
 */
import * as d3 from "d3";
import {
  COLORS,
  NIPE_CENTER_IDS,
  STATUS_LABELS,
  byId,
  escapeHTML,
  fetchJSON,
  formatInt,
  getProgramStyle,
  getTooltip,
  legendSwatch,
  matchesProgram,
  renderUnverifiedBanner,
  stateHTML,
  truncate,
} from "../common";
import { getState, setState } from "../state";
import type { Summary, TimelineCenter, TimelineData, YearlyActive } from "../types";
import { initWorkbench, observeSize, wireDossierButtons } from "../workbench";

interface Item extends TimelineCenter {
  startVal: number;
  endVal: number;
}

const YEAR_MARKERS = [
  { year: 2026, label: "2026, levantamento" },
  { year: 2027, label: "2027, FICA-SP" },
];
const STACK_KEYS = ["CEPID", "CPA", "CCD", "other"] as const;
const PROGRAM_LABELS: Record<string, string> = { CCD: "CCD", CEPID: "CEPID", CPA: "CPA e CPE", other: "Outro" };

const wb = initWorkbench();
const tip = getTooltip();
const yearlyEl = byId<HTMLDivElement>("chart-yearly");
const ganttEl = byId<HTMLDivElement>("chart-gantt");
const searchInput = byId<HTMLInputElement>("tl-search");
const scopeSelect = byId<HTMLSelectElement>("tl-scope");
const sortSelect = byId<HTMLSelectElement>("tl-sort");
const windowLabel = byId<HTMLParagraphElement>("tl-window-label");
const windowClear = byId<HTMLButtonElement>("tl-window-clear");

let data: TimelineData | null = null;
let items: Item[] = [];
let yearWindow: [number, number] | null = null;
let selectedId = "";

const hud = wb.hud({ fit: { label: "Todos os anos", onFit: () => setWindow(null) } });

function parseYearFrac(date: string, fallback: number | null, isEnd: boolean): number | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(date || "");
  if (m) return Number(m[1]) + (Number(m[2]) - 1) / 12;
  if (fallback) return isEnd ? Number(fallback) + 0.99 : Number(fallback);
  return null;
}

function renderLegends(): void {
  const prog = document.getElementById("program-legend");
  if (prog) {
    prog.innerHTML = ["CCD", "CEPID", "CPA", "other"]
      .map((k) => legendSwatch(getProgramStyle(k).color, PROGRAM_LABELS[k] ?? k, { bar: true }))
      .join("");
  }
  const gantt = document.getElementById("gantt-legend");
  if (gantt) {
    gantt.innerHTML = [
      legendSwatch(COLORS.markSoft, "Concluído, esmaecido", { bar: true }),
      legendSwatch(COLORS.ink, "Caso NIPE", { outline: true }),
      legendSwatch(COLORS.person, "Selecionado", { bar: true }),
    ].join("");
  }
}

/* ---------- Gráfico anual com recorte por arraste ---------- */

function drawYearly(yearly: YearlyActive[]): void {
  yearlyEl.innerHTML = "";
  if (!yearly.length) {
    yearlyEl.innerHTML = stateHTML("empty", "Sem contagem anual de vigências nos dados.");
    return;
  }
  const width = Math.max(320, yearlyEl.clientWidth - 32);
  const height = Math.max(150, Math.min(220, Math.round(window.innerHeight * 0.22)));
  const margin = { top: 34, right: 16, bottom: 26, left: 40 };

  const svg = d3
    .select(yearlyEl)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("height", height)
    .attr("role", "img")
    .attr("aria-label", "Centros vigentes por ano, empilhados por modalidade. Arraste para recortar uma janela de anos.");

  const years = yearly.map((d) => d.year);
  const x = d3.scaleBand<number>().domain(years).range([margin.left, width - margin.right]).padding(0.18);
  const y = d3
    .scaleLinear()
    .domain([0, d3.max(yearly, (d) => d.total) || 1])
    .nice()
    .range([height - margin.bottom, margin.top]);

  svg
    .append("g")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(4).tickSize(-(width - margin.left - margin.right)))
    .call((g) => g.select(".domain").remove())
    .call((g) => g.selectAll(".tick line").attr("stroke", COLORS.rule));
  const every = Math.max(1, Math.ceil((years.length * 34) / width));
  svg
    .append("g")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).tickValues(years.filter((yr) => Math.abs(yr - 1) % Math.max(2, every) === 0)));

  const stacked = d3.stack<YearlyActive>().keys(STACK_KEYS)(yearly);
  for (const layer of stacked) {
    svg
      .append("g")
      .selectAll("rect")
      .data(layer)
      .join("rect")
      .attr("x", (d) => x(d.data.year) ?? 0)
      .attr("y", (d) => y(d[1]))
      .attr("width", x.bandwidth())
      .attr("height", (d) => Math.max(0, y(d[0]) - y(d[1])))
      .attr("fill", getProgramStyle(layer.key).color);
  }

  YEAR_MARKERS.forEach(({ year, label }, i) => {
    const xPos = x(year);
    if (xPos === undefined) return;
    const cx = xPos + x.bandwidth() / 2;
    const ly = i === 0 ? 12 : 26;
    svg.append("line").attr("x1", cx).attr("x2", cx).attr("y1", ly + 4).attr("y2", height - margin.bottom)
      .attr("stroke", COLORS.ink2).attr("stroke-dasharray", "3 3").attr("pointer-events", "none");
    svg.append("text").attr("x", i === 0 ? cx - 6 : cx + 6).attr("y", ly).attr("text-anchor", i === 0 ? "end" : "start")
      .attr("font-size", 11).attr("fill", COLORS.ink2).attr("pointer-events", "none").text(label);
  });

  // Recorte de anos: a seleção encaixa nos limites das barras
  const yearAt = (px: number): number => {
    const step = x.step();
    const idx = Math.max(0, Math.min(years.length - 1, Math.floor((px - margin.left + (step * x.paddingOuter())) / step)));
    return years[idx] ?? years[0] ?? 0;
  };
  const edges = (w: [number, number]): [number, number] => [
    (x(w[0]) ?? margin.left) - (x.step() - x.bandwidth()) / 2,
    (x(w[1]) ?? width - margin.right) + x.bandwidth() + (x.step() - x.bandwidth()) / 2,
  ];

  const brush = d3
    .brushX()
    .extent([
      [margin.left, margin.top - 6],
      [width - margin.right, height - margin.bottom],
    ])
    .on("brush", (event: d3.D3BrushEvent<unknown>) => {
      const sel = event.selection as [number, number] | null;
      if (!sel || !event.sourceEvent) return;
      const a = yearAt(sel[0]);
      const b = yearAt(sel[1] - 1);
      showTip(a, b, event.sourceEvent as MouseEvent);
    })
    .on("end", (event: d3.D3BrushEvent<unknown>) => {
      if (!event.sourceEvent) return;
      tip.hide();
      const sel = event.selection as [number, number] | null;
      if (!sel) {
        setWindow(null);
        return;
      }
      const w: [number, number] = [yearAt(sel[0]), yearAt(sel[1] - 1)];
      gBrush.transition().duration(150).call(brush.move, edges(w));
      setWindow(w, false);
    });

  const byYear = new Map(yearly.map((d) => [d.year, d]));
  const showTip = (a: number, b: number, ev: MouseEvent) => {
    if (a === b) {
      const d = byYear.get(a);
      if (!d) return;
      tip.show(
        `<strong>${a}: <span class="mono">${formatInt(d.total)}</span> vigentes</strong><br/>CCD <span class="mono">${formatInt(d.CCD)}</span>, CEPID <span class="mono">${formatInt(d.CEPID)}</span>, CPA <span class="mono">${formatInt(d.CPA)}</span>, outro <span class="mono">${formatInt(d.other)}</span>`,
        ev
      );
    } else {
      tip.show(`<strong>${a} a ${b}</strong><br/>Solte para recortar o cronograma`, ev);
    }
  };

  const gBrush = svg.append("g").attr("class", "tl-brush").call(brush);
  gBrush
    .select(".overlay")
    .on("mousemove.tip", (event: MouseEvent) => {
      const [mx] = d3.pointer(event, svg.node());
      const yr = yearAt(mx);
      showTip(yr, yr, event);
    })
    .on("mouseleave.tip", () => tip.hide());
  if (yearWindow) gBrush.call(brush.move, edges(yearWindow));
}

/* ---------- Cronograma ---------- */

function visibleItems(): Item[] {
  const q = searchInput.value.trim().toLowerCase();
  const scope = scopeSelect.value;
  let list = items;
  if (scope === "nipe") list = list.filter((c) => NIPE_CENTER_IDS.has(c.center_id));
  else if (scope !== "all") list = list.filter((c) => matchesProgram(c.program, scope));
  if (q) {
    list = list.filter((c) => `${c.acronym} ${c.name} ${c.fapesp_process} ${c.coordinator}`.toLowerCase().includes(q));
  }
  if (yearWindow) {
    const [a, b] = yearWindow;
    list = list.filter((c) => c.startVal < b + 1 && c.endVal >= a);
  }
  const sort = sortSelect.value;
  return [...list].sort((a, b) => {
    if (sort === "end") return a.endVal - b.endVal || a.acronym.localeCompare(b.acronym);
    if (sort === "researchers") return (b.total_researchers || 0) - (a.total_researchers || 0);
    if (sort === "program") return a.program.localeCompare(b.program) || a.startVal - b.startVal;
    return a.startVal - b.startVal || a.acronym.localeCompare(b.acronym);
  });
}

function showCenter(c: Item): void {
  const span = `${c.start_date || c.start_year || c.call_year || "?"} a ${c.end_date || c.end_year || "?"}`;
  const body = wb.openInspector(`
    <p class="detail-meta">${escapeHTML(getProgramStyle(c.program).label)}${c.call_year ? `, chamada ${escapeHTML(c.call_year)}` : ""}</p>
    <h2>${escapeHTML(c.acronym)}</h2>
    <p>${escapeHTML(c.name)}</p>
    <dl class="kv">
      <dt>Vigência</dt><dd class="mono">${escapeHTML(span)}</dd>
      <dt>Situação</dt><dd>${escapeHTML(STATUS_LABELS[c.status] ?? c.status)}</dd>
      <dt>Pesquisadores na BV</dt><dd class="mono">${formatInt(c.total_researchers)}</dd>
      <dt>Bolsas vinculadas</dt><dd class="mono">${formatInt(c.linked_fellowships)}</dd>
      <dt>Processo FAPESP</dt><dd class="mono">${escapeHTML(c.fapesp_process || "Não localizado")}</dd>
    </dl>
    <p class="detail-meta">${escapeHTML([c.host_institution, c.host_unit, c.city].filter(Boolean).join(", ") || "Sede não informada")}</p>
    ${c.coordinator ? `<p class="detail-meta">Coordenação: ${escapeHTML(c.coordinator)}</p>` : ""}
    <div class="wb-actions">
      <button type="button" class="btn-link" data-dossier="${escapeHTML(c.center_id)}">Abrir dossiê</button>
      <a class="btn-secondary" href="network.html?center=${encodeURIComponent(c.center_id)}">Abrir a rede do centro</a>
    </div>`);
  wireDossierButtons(body);
}

let paintSelection: () => void = () => {};

function drawGantt(): void {
  const keepTop = ganttEl.scrollTop;
  const list = visibleItems();
  byId("tl-count").textContent = formatInt(list.length);
  wb.setCounter(
    `${formatInt(list.length)} centros${yearWindow ? `, ${yearWindow[0]} a ${yearWindow[1]}` : ""}`
  );
  wb.setFilterBadge(
    Number(Boolean(searchInput.value.trim())) + Number(scopeSelect.value !== "all") + Number(Boolean(yearWindow))
  );

  ganttEl.innerHTML = "";
  if (!list.length) {
    ganttEl.innerHTML = stateHTML("empty", "Nenhum centro vigente neste recorte. Amplie a janela de anos ou limpe a busca.");
    paintSelection = () => {};
    return;
  }

  const width = Math.max(320, ganttEl.clientWidth);
  const rowH = 22;
  const axisH = 26;
  const margin = { right: 20, left: Math.min(196, Math.round(width * 0.3)) };
  const height = list.length * rowH + 12;

  const domain: [number, number] = yearWindow
    ? [yearWindow[0], yearWindow[1] + 1]
    : [Math.floor(d3.min(list, (d) => d.startVal) ?? 2000), Math.ceil(d3.max(list, (d) => d.endVal) ?? 2030)];
  const x = d3.scaleLinear().domain(domain).range([margin.left, width - margin.right]);
  const y = d3.scaleBand<string>().domain(list.map((d) => d.center_id)).range([6, 6 + list.length * rowH]).padding(0.24);
  const ticks = Math.max(3, Math.min(domain[1] - domain[0], Math.round((width - margin.left) / 70)));

  const axisSvg = d3.select(ganttEl).append("svg").attr("class", "gantt-axis").attr("width", width).attr("height", axisH);
  axisSvg
    .append("g")
    .attr("transform", `translate(0,${axisH - 2})`)
    .call(d3.axisTop(x).ticks(ticks).tickFormat(d3.format("d")));

  const svg = d3
    .select(ganttEl)
    .append("svg")
    .attr("width", width)
    .attr("height", height)
    .attr("role", "img")
    .attr("aria-label", "Cronograma contratual de cada centro");

  const clipId = "gantt-clip";
  svg.append("clipPath").attr("id", clipId).append("rect")
    .attr("x", margin.left).attr("y", 0).attr("width", width - margin.left - margin.right).attr("height", height);

  const grid = svg.append("g").attr("pointer-events", "none");
  for (const t of x.ticks(ticks)) {
    grid.append("line").attr("x1", x(t)).attr("x2", x(t)).attr("y1", 0).attr("y2", height).attr("stroke", COLORS.rule);
  }
  for (const { year } of YEAR_MARKERS) {
    if (year >= domain[0] && year <= domain[1]) {
      grid.append("line").attr("x1", x(year)).attr("x2", x(year)).attr("y1", 0).attr("y2", height)
        .attr("stroke", COLORS.ink2).attr("stroke-dasharray", "3 3");
    }
  }

  const isNipe = (d: Item) => NIPE_CENTER_IDS.has(d.center_id);
  const barFill = (d: Item) => (d.center_id === selectedId ? COLORS.person : getProgramStyle(d.program).color);
  const barOpacity = (d: Item) => (d.center_id === selectedId ? 1 : d.status === "ended" ? 0.4 : 1);
  const labelFill = (d: Item) => (d.center_id === selectedId ? COLORS.personText : isNipe(d) ? COLORS.ink : COLORS.ink2);

  const select = (d: Item) => {
    selectedId = d.center_id;
    paintSelection();
    setState({ center: d.center_id });
    showCenter(d);
  };

  const rows = svg
    .append("g")
    .selectAll<SVGGElement, Item>("g")
    .data(list)
    .join("g")
    .attr("class", "gantt-row")
    .attr("tabindex", 0)
    .attr("role", "button")
    .attr("aria-label", (d) => `${d.acronym}, ${d.start_year ?? "?"} a ${d.end_year ?? "?"}`)
    .on("click", (event: MouseEvent, d) => {
      event.stopPropagation();
      select(d);
    })
    .on("keydown", (event: KeyboardEvent, d) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select(d);
      }
    })
    .on("pointermove", (event: PointerEvent, d) => {
      const span = `${d.start_date || d.start_year || d.call_year} a ${d.end_date || d.end_year || "?"}`;
      tip.show(
        `<strong>${escapeHTML(d.acronym)}</strong> (${escapeHTML(d.program)})<br/><span class="mono">${escapeHTML(span)}</span>, ${escapeHTML(STATUS_LABELS[d.status] ?? d.status)}<br/><span class="mono">${formatInt(d.total_researchers)}</span> pesquisadores`,
        event
      );
    })
    .on("pointerleave", () => tip.hide());

  rows
    .append("rect")
    .attr("x", 0)
    .attr("y", (d) => (y(d.center_id) ?? 0) - (y.step() - y.bandwidth()) / 2)
    .attr("width", width)
    .attr("height", y.step())
    .attr("fill", "transparent");

  const labels = rows
    .append("text")
    .attr("x", margin.left - 8)
    .attr("y", (d) => (y(d.center_id) ?? 0) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .attr("font-size", 11.5)
    .attr("font-weight", (d) => (isNipe(d) ? 500 : 400))
    .text((d) => truncate(d.acronym, Math.max(10, Math.round(margin.left / 8))));

  const bars = rows
    .append("rect")
    .attr("clip-path", `url(#${clipId})`)
    .attr("x", (d) => x(d.startVal))
    .attr("y", (d) => y(d.center_id) ?? 0)
    .attr("width", (d) => Math.max(4, x(d.endVal) - x(d.startVal)))
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .attr("stroke", (d) => (isNipe(d) ? COLORS.ink : "none"))
    .attr("stroke-width", 1.2);

  paintSelection = () => {
    bars.attr("fill", barFill).attr("fill-opacity", barOpacity);
    labels.attr("fill", labelFill);
  };
  paintSelection();

  svg.on("click", () => {
    if (selectedId) wb.closeInspector();
  });
  ganttEl.scrollTop = keepTop;
}

function scrollToSelected(): void {
  const idx = visibleItems().findIndex((c) => c.center_id === selectedId);
  if (idx >= 0) ganttEl.scrollTop = Math.max(0, idx * 22 - ganttEl.clientHeight / 3);
}

function setWindow(w: [number, number] | null, redrawYearly = true): void {
  yearWindow = w;
  windowLabel.textContent = w
    ? `De ${w[0]} a ${w[1]}. O cronograma mostra só os centros vigentes nesses anos.`
    : "Todos os anos. Arraste no gráfico anual para recortar.";
  windowClear.disabled = !w;
  hud.setFitEnabled(Boolean(w));
  if (redrawYearly && data) drawYearly(data.yearly_active);
  drawGantt();
}

function syncScopeURL(): void {
  const s = scopeSelect.value;
  setState({ program: ["CCD", "CEPID", "CPA"].includes(s) ? s : "", focus: s === "nipe" ? "nipe" : "" });
}

wb.onInspectorClose(() => {
  selectedId = "";
  paintSelection();
  setState({ center: "" });
});

let lastWidth = 0;
observeSize(wb.canvas, ({ width }) => {
  if (!data || Math.abs(width - lastWidth) < 16) return;
  lastWidth = width;
  drawYearly(data.yearly_active);
  drawGantt();
});

async function init(): Promise<void> {
  renderLegends();
  const [summary, tl] = await Promise.all([
    fetchJSON<Summary>("data/summary.json"),
    fetchJSON<TimelineData>("data/timeline.json"),
  ]);
  data = tl;
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  items = tl.centers.flatMap((c) => {
    const startVal = parseYearFrac(c.start_date, c.start_year ?? c.call_year, false);
    if (startVal === null) return [];
    const endVal = parseYearFrac(c.end_date, c.end_year, true) ?? startVal + 5;
    return [{ ...c, startVal, endVal }];
  });

  const st = getState();
  if (st.focus === "nipe") scopeSelect.value = "nipe";
  else if (st.program) scopeSelect.value = st.program;

  hud.setFitEnabled(false);
  lastWidth = wb.canvas.clientWidth;
  drawYearly(tl.yearly_active);
  drawGantt();

  const deep = st.center ? items.find((c) => c.center_id === st.center) : undefined;
  if (deep) {
    if (!visibleItems().some((c) => c.center_id === deep.center_id)) {
      scopeSelect.value = "all";
      drawGantt();
    }
    selectedId = deep.center_id;
    paintSelection();
    showCenter(deep);
    requestAnimationFrame(scrollToSelected);
  }

  let timer = 0;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(drawGantt, 120);
  });
  scopeSelect.addEventListener("change", () => {
    syncScopeURL();
    drawGantt();
  });
  sortSelect.addEventListener("change", drawGantt);
  windowClear.addEventListener("click", () => setWindow(null));
  byId("tl-reset").addEventListener("click", () => {
    searchInput.value = "";
    scopeSelect.value = "all";
    sortSelect.value = "start";
    syncScopeURL();
    setWindow(null);
  });
}

init().catch((err: unknown) => {
  console.error(err);
  const msg = stateHTML(
    "error",
    `Não foi possível carregar a linha do tempo (${err instanceof Error ? err.message : String(err)}).`
  );
  yearlyEl.innerHTML = msg;
  ganttEl.innerHTML = msg;
});
