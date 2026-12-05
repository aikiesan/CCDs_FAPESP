/**
 * Linha do tempo editorial (estilo data_BEPE + Almanac, zero caixas com scroll interno):
 *   1. Painel de 4 indicadores temporais (2026, pico simultâneo, vencimentos 2026–2027, horizonte 2030+);
 *   2. Série anual de centros vigentes (2013–2035), clicável por ano;
 *   3. Faixas agregadas por onda / chamada (CEPID, CPA/CPE e CCD 2019–2025), clicáveis por onda;
 *   4. Calendário de encerramentos por ano lado a lado com o recorte NIPE/Unicamp (5 centros).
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
} from "../common";
import { getState, setState } from "../state";
import type { Summary, TimelineCenter, TimelineData } from "../types";
import { initWorkbench, wireDossierButtons } from "../workbench";

interface TimedCenter extends TimelineCenter {
  startVal: number;
  endVal: number;
  endYearNum: number;
}

interface CohortDef {
  id: string;
  label: string;
  program: string;
  centers: TimedCenter[];
}

const YEAR_MIN = 2013;
const YEAR_MAX = 2035;
const YEAR_MARKERS = [
  { year: 2026, label: "2026" },
  { year: 2027, label: "2027 (FICA-SP)" },
];
const STACK_KEYS = ["CEPID", "CPA", "CCD", "other"] as const;
const PROGRAM_LABELS: Record<string, string> = {
  CCD: "CCD",
  CEPID: "CEPID",
  CPA: "CPA e CPE",
  other: "Outro",
};
const NIPE_ORDER = ["cp2b", "cepil", "cep", "cpplei", "cpten"];

const wb = initWorkbench();
const tip = getTooltip();
const kpiEl = byId<HTMLDivElement>("tl-kpis");
const yearlyEl = byId<HTMLDivElement>("chart-yearly");
const cohortsEl = byId<HTMLDivElement>("chart-cohorts");
const endingsEl = byId<HTMLDivElement>("chart-endings");
const nipeEl = byId<HTMLDivElement>("chart-nipe");
const scopeSelect = byId<HTMLSelectElement>("tl-scope");
const searchInput = byId<HTMLInputElement>("tl-search");
const searchList = byId<HTMLDataListElement>("tl-centers-list");

let rawData: TimelineData | null = null;
let allTimed: TimedCenter[] = [];
let selectedKey = "";

function parseYearFrac(date: string, fallback: number | null, isEnd: boolean): number | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(date || "");
  if (m) return Number(m[1]) + (Number(m[2]) - 1) / 12;
  if (fallback) return isEnd ? Number(fallback) + 0.92 : Number(fallback);
  return null;
}

function programBucket(p: string): (typeof STACK_KEYS)[number] {
  if (p === "CCD") return "CCD";
  if (p === "CEPID") return "CEPID";
  if (p === "CPA" || p === "CPE") return "CPA";
  return "other";
}

function isActiveInYear(c: TimedCenter, year: number): boolean {
  const s = Math.floor(c.startVal);
  const e = Math.floor(c.endVal);
  return s <= year && e >= year;
}

function periodText(c: TimelineCenter): string {
  if (c.start_date || c.end_date) return `${c.start_date || "?"} a ${c.end_date || "?"}`;
  if (c.start_year || c.end_year) return `${c.start_year || "?"} a ${c.end_year || "?"}`;
  return "Vigência não informada";
}

function renderLegend(): void {
  const el = document.getElementById("program-legend");
  if (!el) return;
  el.innerHTML = STACK_KEYS.map((k) => legendSwatch(getProgramStyle(k).color, PROGRAM_LABELS[k] ?? k, { bar: true })).join("");
}

function openCenterListInspector(title: string, subtitle: string, centers: TimelineCenter[]): void {
  const sorted = [...centers].sort((a, b) => {
    const ea = Number(a.end_year || 9999);
    const eb = Number(b.end_year || 9999);
    if (ea !== eb) return ea - eb;
    return a.acronym.localeCompare(b.acronym, "pt-BR");
  });
  const byProg = new Map<string, number>();
  for (const c of sorted) byProg.set(c.program, (byProg.get(c.program) ?? 0) + 1);
  const progTags = [...byProg.entries()]
    .map(([p, n]) => `<span class="tag">${escapeHTML(p)}&nbsp;<span class="mono">${formatInt(n)}</span></span>`)
    .join("");

  const listHTML = sorted
    .map((c) => {
      const st = STATUS_LABELS[c.status] ?? (c.status || "n/d");
      return `<li class="cm-inspector-item">
        <div class="cm-inspector-item-head">
          <button type="button" class="clickable-chip" data-dossier="${escapeHTML(c.center_id)}" title="${escapeHTML(c.name)}">
            <strong>${escapeHTML(c.acronym)}</strong>
          </button>
          <span class="inline-list">
            <span class="tag">${escapeHTML(c.program)}</span>
            <span class="tag mono">${escapeHTML(String(c.start_year || "?"))}–${escapeHTML(String(c.end_year || "?"))}</span>
          </span>
        </div>
        <p class="detail-meta">${escapeHTML(c.host_institution || "Sede n/d")} · ${escapeHTML(st)}</p>
      </li>`;
    })
    .join("");

  const body = wb.openInspector(`
    <p class="detail-meta">${escapeHTML(subtitle)}</p>
    <h2>${escapeHTML(title)}</h2>
    <dl class="kv">
      <dt>Centros no grupo</dt><dd>${formatInt(sorted.length)}</dd>
    </dl>
    <div class="inline-list">${progTags}</div>
    <h3>Centros (ordenados por término)</h3>
    <ul class="cm-inspector-list">${listHTML}</ul>`);
  wireDossierButtons(body);
}

function openSingleCenterInspector(c: TimelineCenter): void {
  const body = wb.openInspector(`
    <p class="detail-meta">${escapeHTML(c.program)}${c.call_year ? ` · Chamada ${escapeHTML(String(c.call_year))}` : ""}</p>
    <h2>${escapeHTML(c.acronym)}</h2>
    <p>${escapeHTML(c.name)}</p>
    <dl class="kv">
      <dt>Vigência</dt><dd>${escapeHTML(periodText(c))}</dd>
      <dt>Status</dt><dd>${escapeHTML(STATUS_LABELS[c.status] ?? c.status)}</dd>
      <dt>Sede</dt><dd>${escapeHTML(c.host_institution || "n/d")}</dd>
      <dt>Processo FAPESP</dt><dd>${escapeHTML(c.fapesp_process || "n/d")}</dd>
      <dt>Pesquisadores</dt><dd>${formatInt(c.total_researchers)}</dd>
      <dt>Bolsas</dt><dd>${formatInt(c.linked_fellowships)}</dd>
    </dl>
    <div class="wb-actions">
      <button type="button" class="btn-secondary" data-dossier="${escapeHTML(c.center_id)}">Abrir dossiê completo</button>
    </div>`);
  wireDossierButtons(body);
}

function scopedTimed(): TimedCenter[] {
  const scope = scopeSelect.value;
  return allTimed.filter((c) => {
    if (scope === "nipe") return NIPE_CENTER_IDS.has(c.center_id);
    if (scope !== "all") return matchesProgram(c.program, scope);
    return true;
  });
}

function renderKPIs(items: TimedCenter[]): void {
  const active2026 = items.filter((c) => isActiveInYear(c, 2026));
  const ccd2026 = active2026.filter((c) => c.program === "CCD").length;
  let peakYear = 2026;
  let peakCount = 0;
  for (let y = YEAR_MIN; y <= YEAR_MAX; y += 1) {
    const n = items.filter((c) => isActiveInYear(c, y)).length;
    if (n > peakCount) {
      peakCount = n;
      peakYear = y;
    }
  }
  const ending2627 = items.filter((c) => c.endYearNum === 2026 || c.endYearNum === 2027).length;
  const active2030 = items.filter((c) => c.endYearNum >= 2030).length;
  const maxYear = d3.max(items, (d) => d.endYearNum) ?? 2030;

  const cards = [
    {
      cls: "kpi-infra",
      label: "Vigentes em 2026",
      value: formatInt(active2026.length),
      note: `${formatInt(ccd2026)} CCDs ativos neste ano`,
    },
    {
      cls: "kpi-biomass",
      label: `Pico simultâneo (${peakYear})`,
      value: formatInt(peakCount),
      note: "Máximo de centros operando no mesmo ano",
    },
    {
      cls: "kpi-gap",
      label: "Encerram em 2026–2027",
      value: formatInt(ending2627),
      note: "Janela crítica de transição e renovação",
    },
    {
      cls: "",
      label: "Com vigência até 2030+",
      value: formatInt(active2030),
      note: `Horizonte contratual vai até ${maxYear}`,
    },
  ];
  kpiEl.innerHTML = cards
    .map(
      (c) => `
      <div class="kpi-card ${c.cls}">
        <div class="kpi-label">${escapeHTML(c.label)}</div>
        <div class="kpi-value">${c.value}</div>
        <div class="kpi-note">${escapeHTML(c.note)}</div>
      </div>`
    )
    .join("");
}

function drawYearly(items: TimedCenter[]): void {
  yearlyEl.innerHTML = "";
  if (!items.length) {
    yearlyEl.innerHTML = stateHTML("empty", "Sem centros com vigência neste recorte.");
    return;
  }

  const years = d3.range(YEAR_MIN, YEAR_MAX + 1);
  const rows = years.map((year) => {
    const active = items.filter((c) => isActiveInYear(c, year));
    const rec: Record<string, number> = { year, total: active.length, CCD: 0, CEPID: 0, CPA: 0, other: 0 };
    for (const c of active) {
      const k = programBucket(c.program);
      rec[k] = (rec[k] ?? 0) + 1;
    }
    return { year, active, rec };
  });

  const width = 1120;
  const height = 250;
  const margin = { top: 26, right: 20, bottom: 32, left: 42 };
  const svg = d3
    .select(yearlyEl)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", "Centros vigentes por ano de 2013 a 2035");

  const x = d3.scaleBand<number>().domain(years).range([margin.left, width - margin.right]).padding(0.2);
  const maxY = Math.max(1, d3.max(rows, (r) => r.rec["total"] ?? 0) ?? 1);
  const y = d3.scaleLinear().domain([0, maxY]).nice().range([height - margin.bottom, margin.top]);

  // Grades horizontais
  svg
    .append("g")
    .selectAll("line")
    .data(y.ticks(4))
    .join("line")
    .attr("x1", margin.left)
    .attr("x2", width - margin.right)
    .attr("y1", (d) => y(d))
    .attr("y2", (d) => y(d))
    .attr("stroke", COLORS.rule);

  const stack = d3.stack<Record<string, number>>().keys([...STACK_KEYS]);
  const series = stack(rows.map((r) => r.rec));

  svg
    .append("g")
    .selectAll("g")
    .data(series)
    .join("g")
    .attr("fill", (d) => getProgramStyle(d.key).color)
    .selectAll("rect")
    .data((d) => d)
    .join("rect")
    .attr("x", (d) => x(d.data["year"] ?? YEAR_MIN) ?? 0)
    .attr("y", (d) => y(d[1]))
    .attr("width", x.bandwidth())
    .attr("height", (d) => Math.max(0, y(d[0]) - y(d[1])));

  // Marcos 2026 e 2027
  for (const m of YEAR_MARKERS) {
    const xm = (x(m.year) ?? 0) + x.bandwidth() / 2;
    svg
      .append("line")
      .attr("x1", xm)
      .attr("x2", xm)
      .attr("y1", margin.top - 8)
      .attr("y2", height - margin.bottom)
      .attr("stroke", COLORS.ink)
      .attr("stroke-dasharray", "3 3")
      .attr("stroke-width", 1.2);
    svg
      .append("text")
      .attr("x", m.year === 2026 ? xm - 4 : xm + 4)
      .attr("y", margin.top - 12)
      .attr("text-anchor", m.year === 2026 ? "end" : "start")
      .attr("font-size", 11)
      .style("fill", COLORS.ink)
      .text(m.label);
  }

  // Totais acima das barras
  svg
    .append("g")
    .selectAll("text")
    .data(rows.filter((r) => (r.rec["total"] ?? 0) > 0))
    .join("text")
    .attr("class", "value-label")
    .attr("x", (d) => (x(d.year) ?? 0) + x.bandwidth() / 2)
    .attr("y", (d) => y(d.rec["total"] ?? 0) - 5)
    .attr("text-anchor", "middle")
    .attr("font-size", 10.5)
    .style("fill", (d) => (selectedKey === `year:${d.year}` ? COLORS.accent : COLORS.ink2))
    .text((d) => formatInt(d.rec["total"] ?? 0));

  // Camada clicável por ano
  svg
    .append("g")
    .selectAll<SVGRectElement, (typeof rows)[number]>("rect")
    .data(rows)
    .join("rect")
    .attr("class", "tl-bar")
    .attr("x", (d) => x(d.year) ?? 0)
    .attr("y", margin.top)
    .attr("width", x.bandwidth())
    .attr("height", height - margin.top - margin.bottom)
    .attr("fill", (d) => (selectedKey === `year:${d.year}` ? COLORS.accent : "transparent"))
    .attr("fill-opacity", (d) => (selectedKey === `year:${d.year}` ? 0.14 : 0))
    .attr("stroke", (d) => (selectedKey === `year:${d.year}` ? COLORS.accent : "none"))
    .attr("stroke-width", 1.5)
    .on("pointermove", (e: PointerEvent, d) => {
      tip.show(
        `<strong>${d.year}</strong><br/><span class="mono">${formatInt(d.active.length)}</span> centros vigentes ` +
          `(CCD: ${formatInt(d.rec["CCD"])}, CEPID: ${formatInt(d.rec["CEPID"])}, CPA: ${formatInt(d.rec["CPA"])})`,
        e
      );
    })
    .on("pointerleave", () => tip.hide())
    .on("click", (_, d) => {
      if (!d.active.length) return;
      selectedKey = `year:${d.year}`;
      drawYearly(items);
      openCenterListInspector(`Vigentes em ${d.year}`, "Série anual de centros ativos", d.active);
    });

  svg
    .append("g")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).tickValues(years.filter((y0) => y0 % 2 === 1 || y0 === 2026 || y0 === 2035)).tickFormat(String));
  svg.append("g").attr("transform", `translate(${margin.left},0)`).call(d3.axisLeft(y).ticks(4).tickFormat((d) => formatInt(d)));
}

function buildCohorts(items: TimedCenter[]): CohortDef[] {
  const cohorts: CohortDef[] = [];
  const cepids = items.filter((c) => c.program === "CEPID");
  if (cepids.length) cohorts.push({ id: "CEPID", label: "CEPID", program: "CEPID", centers: cepids });

  const cpas = items.filter((c) => c.program === "CPA" || c.program === "CPE");
  if (cpas.length) cohorts.push({ id: "CPA", label: "CPA e CPE", program: "CPA", centers: cpas });

  for (const yr of [2019, 2021, 2023, 2024, 2025]) {
    const group = items.filter((c) => c.program === "CCD" && Number(c.call_year) === yr);
    if (group.length) cohorts.push({ id: `CCD-${yr}`, label: `CCD · Chamada ${yr}`, program: "CCD", centers: group });
  }
  return cohorts;
}

function drawCohorts(items: TimedCenter[]): void {
  cohortsEl.innerHTML = "";
  const cohorts = buildCohorts(items);
  if (!cohorts.length) {
    cohortsEl.innerHTML = stateHTML("empty", "Sem ondas de contratação neste recorte.");
    return;
  }

  const width = 1120;
  const rowH = 38;
  const margin = { top: 22, right: 170, bottom: 28, left: 156 };
  const height = margin.top + margin.bottom + cohorts.length * rowH;

  const svg = d3
    .select(cohortsEl)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", "Janelas de vigência por modalidade e chamada CCD");

  const x = d3.scaleLinear().domain([YEAR_MIN, YEAR_MAX + 1]).range([margin.left, width - margin.right]);
  const y = d3.scaleBand<string>().domain(cohorts.map((c) => c.id)).range([margin.top, height - margin.bottom]).padding(0.26);

  // Grades verticais de anos
  for (let yr = YEAR_MIN; yr <= YEAR_MAX; yr += 2) {
    svg
      .append("line")
      .attr("x1", x(yr))
      .attr("x2", x(yr))
      .attr("y1", margin.top)
      .attr("y2", height - margin.bottom)
      .attr("stroke", COLORS.rule);
  }
  for (const m of YEAR_MARKERS) {
    svg
      .append("line")
      .attr("x1", x(m.year))
      .attr("x2", x(m.year))
      .attr("y1", margin.top - 6)
      .attr("y2", height - margin.bottom)
      .attr("stroke", COLORS.ink)
      .attr("stroke-dasharray", "3 3")
      .attr("stroke-width", 1.2);
  }

  const rowG = svg
    .append("g")
    .selectAll<SVGGElement, CohortDef>("g")
    .data(cohorts)
    .join("g")
    .attr("class", "tl-cohort-row")
    .attr("transform", (d) => `translate(0,${y(d.id) ?? 0})`);

  const bw = y.bandwidth();

  // Hit area
  rowG
    .append("rect")
    .attr("x", 0)
    .attr("y", -4)
    .attr("width", width)
    .attr("height", bw + 8)
    .attr("fill", (d) => (selectedKey === `cohort:${d.id}` ? COLORS.accentSoft : "transparent"));

  // Rótulo da onda
  rowG
    .append("text")
    .attr("x", margin.left - 12)
    .attr("y", bw / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .style("fill", (d) => (selectedKey === `cohort:${d.id}` ? COLORS.accent : COLORS.ink))
    .style("font-family", "var(--font-display)")
    .style("font-weight", "500")
    .text((d) => d.label);

  rowG.each(function (d) {
    const g = d3.select(this);
    const starts = d.centers.map((c) => c.startVal).sort(d3.ascending);
    const ends = d.centers.map((c) => c.endVal).sort(d3.ascending);
    const minS = starts[0] ?? YEAR_MIN;
    const maxE = ends[ends.length - 1] ?? YEAR_MAX;
    const q1S = d3.quantile(starts, 0.25) ?? minS;
    const q3E = d3.quantile(ends, 0.75) ?? maxE;
    const color = selectedKey === `cohort:${d.id}` ? COLORS.accent : getProgramStyle(d.program).color;

    // Faixa total (min a max)
    g.append("line")
      .attr("x1", x(minS))
      .attr("x2", x(maxE))
      .attr("y1", bw / 2)
      .attr("y2", bw / 2)
      .attr("stroke", color)
      .attr("stroke-width", 2)
      .attr("stroke-opacity", 0.45);

    // Miolo interquartil (P25 início -> P75 fim)
    g.append("rect")
      .attr("x", x(q1S))
      .attr("y", 3)
      .attr("width", Math.max(6, x(q3E) - x(q1S)))
      .attr("height", Math.max(8, bw - 6))
      .attr("fill", color)
      .attr("fill-opacity", 0.85);

    // Marcas sutis de encerramento
    g.selectAll("circle.end-dot")
      .data(ends)
      .join("circle")
      .attr("class", "end-dot")
      .attr("cx", (v) => x(v))
      .attr("cy", bw / 2)
      .attr("r", 2.2)
      .attr("fill", COLORS.ink)
      .attr("fill-opacity", 0.35);

    // Resumo à direita
    g.append("text")
      .attr("class", "value-label")
      .attr("x", width - margin.right + 12)
      .attr("y", bw / 2)
      .attr("dy", "0.35em")
      .attr("font-size", 11)
      .style("fill", COLORS.ink2)
      .text(`${formatInt(d.centers.length)} · ${Math.floor(minS)}–${Math.floor(maxE)}`);
  });

  rowG
    .on("pointermove", (e: PointerEvent, d) => {
      const minS = Math.floor(d3.min(d.centers, (c) => c.startVal) ?? YEAR_MIN);
      const maxE = Math.floor(d3.max(d.centers, (c) => c.endVal) ?? YEAR_MAX);
      tip.show(
        `<strong>${escapeHTML(d.label)}</strong><br/><span class="mono">${formatInt(d.centers.length)}</span> centros · faixa <span class="mono">${minS}–${maxE}</span><br/>Clique para listar todos`,
        e
      );
    })
    .on("pointerleave", () => tip.hide())
    .on("click", (_, d) => {
      selectedKey = `cohort:${d.id}`;
      drawCohorts(items);
      openCenterListInspector(d.label, "Onda de contratação", d.centers);
    });

  svg
    .append("g")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(10).tickFormat((d) => String(Math.round(Number(d)))));
}

function drawEndings(items: TimedCenter[]): void {
  endingsEl.innerHTML = "";
  const valid = items.filter((c) => c.endYearNum >= 2025 && c.endYearNum <= YEAR_MAX);
  if (!valid.length) {
    endingsEl.innerHTML = stateHTML("empty", "Sem encerramentos previstos a partir de 2025 neste recorte.");
    return;
  }

  const maxY = Math.max(2031, d3.max(valid, (c) => c.endYearNum) ?? 2031);
  const years = d3.range(2025, maxY + 1);
  const rows = years.map((year) => {
    const ending = valid.filter((c) => c.endYearNum === year);
    const rec: Record<string, number> = { year, total: ending.length, CCD: 0, CEPID: 0, CPA: 0, other: 0 };
    for (const c of ending) {
      const k = programBucket(c.program);
      rec[k] = (rec[k] ?? 0) + 1;
    }
    return { year, ending, rec };
  });

  const width = 560;
  const height = 240;
  const margin = { top: 24, right: 16, bottom: 30, left: 36 };
  const svg = d3
    .select(endingsEl)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", "Número de centros com término de vigência por ano");

  const x = d3.scaleBand<number>().domain(years).range([margin.left, width - margin.right]).padding(0.24);
  const maxVal = Math.max(1, d3.max(rows, (r) => r.rec["total"] ?? 0) ?? 1);
  const y = d3.scaleLinear().domain([0, maxVal]).nice().range([height - margin.bottom, margin.top]);

  svg
    .append("g")
    .selectAll("line")
    .data(y.ticks(4))
    .join("line")
    .attr("x1", margin.left)
    .attr("x2", width - margin.right)
    .attr("y1", (d) => y(d))
    .attr("y2", (d) => y(d))
    .attr("stroke", COLORS.rule);

  const stack = d3.stack<Record<string, number>>().keys([...STACK_KEYS]);
  svg
    .append("g")
    .selectAll("g")
    .data(stack(rows.map((r) => r.rec)))
    .join("g")
    .attr("fill", (d) => getProgramStyle(d.key).color)
    .selectAll("rect")
    .data((d) => d)
    .join("rect")
    .attr("x", (d) => x(d.data["year"] ?? 2025) ?? 0)
    .attr("y", (d) => y(d[1]))
    .attr("width", x.bandwidth())
    .attr("height", (d) => Math.max(0, y(d[0]) - y(d[1])));

  svg
    .append("g")
    .selectAll("text")
    .data(rows.filter((r) => (r.rec["total"] ?? 0) > 0))
    .join("text")
    .attr("class", "value-label")
    .attr("x", (d) => (x(d.year) ?? 0) + x.bandwidth() / 2)
    .attr("y", (d) => y(d.rec["total"] ?? 0) - 5)
    .attr("text-anchor", "middle")
    .attr("font-size", 11)
    .style("fill", (d) => (selectedKey === `end:${d.year}` ? COLORS.accent : COLORS.ink))
    .text((d) => formatInt(d.rec["total"] ?? 0));

  svg
    .append("g")
    .selectAll<SVGRectElement, (typeof rows)[number]>("rect")
    .data(rows)
    .join("rect")
    .attr("class", "tl-bar")
    .attr("x", (d) => x(d.year) ?? 0)
    .attr("y", margin.top)
    .attr("width", x.bandwidth())
    .attr("height", height - margin.top - margin.bottom)
    .attr("fill", (d) => (selectedKey === `end:${d.year}` ? COLORS.accent : "transparent"))
    .attr("fill-opacity", (d) => (selectedKey === `end:${d.year}` ? 0.14 : 0))
    .attr("stroke", (d) => (selectedKey === `end:${d.year}` ? COLORS.accent : "none"))
    .attr("stroke-width", 1.5)
    .on("pointermove", (e: PointerEvent, d) => {
      tip.show(`<strong>Término em ${d.year}</strong><br/><span class="mono">${formatInt(d.ending.length)}</span> centros encerram`, e);
    })
    .on("pointerleave", () => tip.hide())
    .on("click", (_, d) => {
      if (!d.ending.length) return;
      selectedKey = `end:${d.year}`;
      drawEndings(items);
      openCenterListInspector(`Encerram em ${d.year}`, "Calendário de vencimentos contratuais", d.ending);
    });

  svg.append("g").attr("transform", `translate(0,${height - margin.bottom})`).call(d3.axisBottom(x).tickFormat(String));
  svg.append("g").attr("transform", `translate(${margin.left},0)`).call(d3.axisLeft(y).ticks(4).tickFormat((d) => formatInt(d)));
}

function drawNipe(): void {
  nipeEl.innerHTML = "";
  const centers = rawData?.centers ?? [];
  const nipe = NIPE_ORDER.flatMap((id) => centers.filter((c) => c.center_id === id));
  if (!nipe.length) {
    nipeEl.innerHTML = stateHTML("empty", "Centros do NIPE não encontrados nesta exportação.");
    return;
  }

  const width = 560;
  const height = 240;
  const margin = { top: 24, right: 86, bottom: 30, left: 108 };
  const svg = d3
    .select(nipeEl)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", "Vigências dos cinco centros do caso NIPE Unicamp");

  const x = d3.scaleLinear().domain([2021, 2032]).range([margin.left, width - margin.right]);
  const y = d3.scaleBand<string>().domain(nipe.map((c) => c.center_id)).range([margin.top, height - margin.bottom]).padding(0.32);

  for (let yr = 2021; yr <= 2032; yr += 2) {
    svg.append("line").attr("x1", x(yr)).attr("x2", x(yr)).attr("y1", margin.top).attr("y2", height - margin.bottom).attr("stroke", COLORS.rule);
  }
  for (const m of YEAR_MARKERS) {
    svg
      .append("line")
      .attr("x1", x(m.year))
      .attr("x2", x(m.year))
      .attr("y1", margin.top - 6)
      .attr("y2", height - margin.bottom)
      .attr("stroke", COLORS.ink)
      .attr("stroke-dasharray", "3 3")
      .attr("stroke-width", 1.2);
  }

  const g = svg
    .append("g")
    .selectAll<SVGGElement, TimelineCenter>("g")
    .data(nipe)
    .join("g")
    .attr("class", "tl-nipe-row")
    .attr("transform", (d) => `translate(0,${y(d.center_id) ?? 0})`);

  const bw = y.bandwidth();
  g.append("text")
    .attr("x", margin.left - 10)
    .attr("y", bw / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .style("fill", (d) => (selectedKey === `center:${d.center_id}` ? COLORS.accent : COLORS.ink))
    .style("font-family", "var(--font-display)")
    .style("font-weight", "600")
    .text((d) => d.acronym);

  g.each(function (d) {
    const row = d3.select(this);
    const s = parseYearFrac(d.start_date, d.start_year, false);
    const e = parseYearFrac(d.end_date, d.end_year, true);
    const color = selectedKey === `center:${d.center_id}` ? COLORS.accent : getProgramStyle(d.program).color;
    if (s !== null && e !== null) {
      row
        .append("rect")
        .attr("x", x(Math.max(2021, s)))
        .attr("y", 2)
        .attr("width", Math.max(8, x(Math.min(2032, e)) - x(Math.max(2021, s))))
        .attr("height", Math.max(10, bw - 4))
        .attr("fill", color);
      row
        .append("text")
        .attr("class", "value-label")
        .attr("x", x(Math.min(2032, e)) + 8)
        .attr("y", bw / 2)
        .attr("dy", "0.35em")
        .attr("font-size", 10.5)
        .style("fill", COLORS.ink2)
        .text(`${d.start_year || "?"}–${d.end_year || "?"}`);
    } else if (s !== null) {
      // Planejado (ex.: CPPLEI com início em 2026 sem data final definida)
      row
        .append("rect")
        .attr("x", x(Math.max(2021, s)))
        .attr("y", 2)
        .attr("width", Math.max(24, x(Math.min(2032, s + 5)) - x(Math.max(2021, s))))
        .attr("height", Math.max(10, bw - 4))
        .attr("fill", "transparent")
        .attr("stroke", color)
        .attr("stroke-width", 1.8)
        .attr("stroke-dasharray", "4 3");
      row
        .append("text")
        .attr("class", "value-label")
        .attr("x", x(Math.min(2032, s + 5)) + 8)
        .attr("y", bw / 2)
        .attr("dy", "0.35em")
        .attr("font-size", 10.5)
        .style("fill", COLORS.muted)
        .text(`${d.start_year} (prev.)`);
    }
  });

  g.on("pointermove", (e: PointerEvent, d) => {
    tip.show(`<strong>${escapeHTML(d.acronym)}</strong><br/>${escapeHTML(periodText(d))}<br/>${escapeHTML(d.host_unit || d.host_institution)}`, e);
  })
    .on("pointerleave", () => tip.hide())
    .on("click", (_, d) => {
      selectedKey = `center:${d.center_id}`;
      drawNipe();
      openSingleCenterInspector(d);
    });

  svg
    .append("g")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(6).tickFormat((d) => String(Math.round(Number(d)))));
}

function render(): void {
  const items = scopedTimed();
  const scope = scopeSelect.value;
  setState({
    program: ["CCD", "CEPID", "CPA"].includes(scope) ? scope : "",
    focus: scope === "nipe" ? "nipe" : "",
  });
  wb.setCounter(`${formatInt(items.length)} centros com vigência`);
  renderKPIs(items);
  drawYearly(items);
  drawCohorts(items);
  drawEndings(items);
  drawNipe();
}

wb.onInspectorClose(() => {
  selectedKey = "";
  render();
});

async function init(): Promise<void> {
  renderLegend();
  const [summary, tl] = await Promise.all([
    fetchJSON<Summary>("data/summary.json"),
    fetchJSON<TimelineData>("data/timeline.json"),
  ]);
  rawData = tl;
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);

  allTimed = tl.centers.flatMap((c) => {
    const s = parseYearFrac(c.start_date, c.start_year, false);
    const e = parseYearFrac(c.end_date, c.end_year, true);
    if (s === null || e === null) return [];
    const endYearNum = Number(c.end_year || Math.floor(e));
    return [{ ...c, startVal: s, endVal: Math.max(s + 0.25, e), endYearNum }];
  });

  const sortedForSearch = [...tl.centers].sort((a, b) => a.acronym.localeCompare(b.acronym, "pt-BR"));
  searchList.innerHTML = sortedForSearch
    .map((c) => `<option value="${escapeHTML(c.acronym)}">${escapeHTML(c.name)}</option>`)
    .join("");

  const st = getState();
  if (st.focus === "nipe") scopeSelect.value = "nipe";
  else if (st.program && ["CCD", "CEPID", "CPA"].includes(st.program)) scopeSelect.value = st.program;

  scopeSelect.addEventListener("change", () => {
    selectedKey = "";
    wb.closeInspector();
    render();
  });

  const openFromSearch = () => {
    const q = searchInput.value.trim().toLowerCase();
    if (!q || !rawData) return;
    const match =
      rawData.centers.find((c) => c.acronym.toLowerCase() === q || c.center_id.toLowerCase() === q) ??
      rawData.centers.find((c) => c.acronym.toLowerCase().includes(q) || c.fapesp_process.toLowerCase().includes(q));
    if (match) {
      selectedKey = `center:${match.center_id}`;
      openSingleCenterInspector(match);
    }
  };
  searchInput.addEventListener("change", openFromSearch);

  byId("tl-reset").addEventListener("click", () => {
    scopeSelect.value = "all";
    searchInput.value = "";
    selectedKey = "";
    wb.closeInspector();
    render();
  });

  render();

  if (st.center) {
    const found = tl.centers.find((c) => c.center_id === st.center);
    if (found) {
      selectedKey = `center:${found.center_id}`;
      openSingleCenterInspector(found);
    }
  }
}

init().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  yearlyEl.innerHTML = stateHTML("error", `Não foi possível carregar a linha do tempo: ${msg}`);
});
