/**
 * Temas: centros e secretarias distintas por eixo do portal, por assunto BV ou por tema.
 *
 * Barra (lago) = número de centros; traço escuro = secretarias distintas, na mesma escala.
 * O gráfico ocupa a altura do palco e rola por dentro; clicar num tema abre o inspetor.
 */
import * as d3 from "d3";
import {
  COLORS,
  byId,
  escapeHTML,
  fetchJSON,
  formatInt,
  getTooltip,
  legendSwatch,
  renderProgramGlyphSVG,
  renderSdgBadges,
  renderUnverifiedBanner,
  sdgCodes,
  stateHTML,
  truncate,
} from "../common";
import { getCentersIndex } from "../dossier";
import type { Center, Summary, ThemeItem, ThemesData } from "../types";
import { initWorkbench, observeSize, wireDossierButtons } from "../workbench";

type View = "portal" | "bv" | "all";

const VIEW_TITLES: Record<View, string> = {
  portal: "Eixos do portal",
  bv: "Assuntos BV mais frequentes",
  all: "Todos os temas",
};

const wb = initWorkbench();
wb.hud({});
const tip = getTooltip();
const chart = byId<HTMLDivElement>("themes-chart");
const searchInput = byId<HTMLInputElement>("theme-search");
const sortSelect = byId<HTMLSelectElement>("theme-sort");

let data: ThemesData | null = null;
let centersById = new Map<string, Center>();
let view: View = "portal";
let selectedId = "";
let paintSelection: () => void = () => {};

const cleanLabel = (label: string) => label.replace(/\s*\(eixo do portal CCD\)\s*$/i, "");

function renderLegend(): void {
  const el = document.getElementById("themes-legend");
  if (!el) return;
  el.innerHTML = [
    legendSwatch(COLORS.instrument, "Centros", { bar: true }),
    legendSwatch(COLORS.ink, "Secretarias distintas", { tick: true }),
    legendSwatch(COLORS.accent, "Selecionado", { bar: true }),
  ].join("");
}

const PROBLEMS_SHOWN = 8;

/** ODS e problemas públicos declarados pelos centros do tema. */
function renderThemeProblems(item: ThemeItem): string {
  const sdgCenters = new Map<number, Set<string>>();
  const problems: { label: string; sdg: string; cid: string; acronym: string }[] = [];
  const seen = new Set<string>();
  for (const cid of item.center_ids ?? []) {
    const c = centersById.get(cid);
    for (const pr of c?.problems ?? []) {
      for (const code of sdgCodes(pr.sdg)) {
        if (!sdgCenters.has(code)) sdgCenters.set(code, new Set());
        sdgCenters.get(code)?.add(cid);
      }
      const key = `${cid}|${pr.problem_id}`;
      if (!seen.has(key)) {
        seen.add(key);
        problems.push({ label: pr.label, sdg: pr.sdg, cid, acronym: c?.acronym ?? cid });
      }
    }
  }
  if (!problems.length) return "";

  const sdgChips = [...sdgCenters.entries()]
    .sort((a, b) => b[1].size - a[1].size || a[0] - b[0])
    .map(
      ([code, set]) =>
        `<span class="tag" title="${formatInt(set.size)} centros com problema público no ODS ${code}">ODS ${code}&nbsp;<span class="mono">(${formatInt(set.size)})</span></span>`
    )
    .join("");
  problems.sort((a, b) => sdgCodes(b.sdg).length - sdgCodes(a.sdg).length || a.acronym.localeCompare(b.acronym, "pt-BR"));
  const shown = problems.slice(0, PROBLEMS_SHOWN);
  const rest = problems.length - shown.length;
  const items = shown
    .map(
      (pr) =>
        `<li><button type="button" class="clickable-chip" data-dossier="${escapeHTML(pr.cid)}">${escapeHTML(truncate(pr.acronym, 22))}</button> ${escapeHTML(pr.label)}${renderSdgBadges(pr.sdg)}</li>`
    )
    .join("");

  return `
    <h3>ODS dos problemas públicos</h3>
    ${sdgChips ? `<div class="inline-list">${sdgChips}</div>` : `<p class="detail-meta">Os problemas deste tema ainda não têm ODS codificados.</p>`}
    <h3>Problemas públicos declarados (<span class="mono">${formatInt(problems.length)}</span>)</h3>
    <ul class="problem-list">${items}</ul>
    ${rest > 0 ? `<p class="detail-meta">Mais ${formatInt(rest)} no dossiê de cada centro.</p>` : ""}`;
}

function showTheme(item: ThemeItem): void {
  selectedId = item.theme_id;
  paintSelection();
  const progChips = Object.entries(item.by_program ?? {})
    .map(([prog, n]) => `<span class="tag">${escapeHTML(prog)}&nbsp;<span class="mono">${formatInt(n)}</span></span>`)
    .join("");
  const secList = item.secretariats?.length
    ? `<div class="inline-list">${item.secretariats
        .map((s) => `<span class="tag">${escapeHTML(s.acronym)}&nbsp;<span class="mono">${formatInt(s.count)}</span></span>`)
        .join("")}</div>`
    : `<p class="detail-meta">Nenhuma secretaria estadual vinculada diretamente.</p>`;
  const centerChips = (item.center_ids ?? [])
    .map((cid) => {
      const c = centersById.get(cid);
      const label = c?.acronym ?? cid;
      return `<button type="button" class="clickable-chip" data-dossier="${escapeHTML(cid)}" title="${escapeHTML(c?.name ?? label)}">${renderProgramGlyphSVG(c?.program ?? "other", 10)} ${escapeHTML(truncate(label, 22))}</button>`;
    })
    .join("");

  const body = wb.openInspector(`
    <p class="detail-meta">${escapeHTML(VIEW_TITLES[view])}</p>
    <h2>${escapeHTML(cleanLabel(item.label))}</h2>
    <dl class="kv">
      <dt>Centros</dt><dd class="mono">${formatInt(item.center_count)}</dd>
      <dt>Secretarias ou órgãos distintos</dt><dd class="mono">${formatInt(item.secretariat_count)}</dd>
    </dl>
    <div class="inline-list">${progChips}</div>
    <h3>Secretarias presentes no tema</h3>
    ${secList}
    ${renderThemeProblems(item)}
    <h3>Centros vinculados (<span class="mono">${formatInt(item.center_ids?.length ?? 0)}</span>)</h3>
    <div class="inline-list">${centerChips || `<span class="detail-meta">Nenhum centro.</span>`}</div>`);
  wireDossierButtons(body);
}

function currentItems(): ThemeItem[] {
  if (!data) return [];
  const q = searchInput.value.trim().toLowerCase();
  let list = view === "portal" ? data.portal_axes : view === "bv" ? data.bv_subjects : data.all_themes;
  if (q) list = list.filter((t) => t.label.toLowerCase().includes(q) || t.theme_id.toLowerCase().includes(q));
  if (view === "all") list = [...list].sort((a, b) => b.center_count - a.center_count).slice(0, q ? 60 : 50);
  const sort = sortSelect.value;
  return [...list].sort((a, b) => {
    if (sort === "secretariats") return b.secretariat_count - a.secretariat_count || b.center_count - a.center_count;
    if (sort === "alpha") return cleanLabel(a.label).localeCompare(cleanLabel(b.label), "pt-BR");
    return b.center_count - a.center_count || b.secretariat_count - a.secretariat_count;
  });
}

function draw(): void {
  const keepTop = chart.scrollTop;
  tip.hide();
  const items = currentItems();
  const total = view === "portal" ? data?.portal_axes.length : view === "bv" ? data?.bv_subjects.length : data?.all_themes.length;
  wb.setCounter(`${formatInt(items.length)} de ${formatInt(total ?? 0)} temas`);
  wb.setFilterBadge(Number(Boolean(searchInput.value.trim())));

  chart.innerHTML = "";
  if (!items.length) {
    paintSelection = () => {};
    chart.innerHTML = stateHTML("empty", "Nenhum tema com esse termo. Tente outra palavra ou troque de vista.");
    return;
  }

  const width = Math.max(320, chart.clientWidth - 32);
  const rowH = 26;
  const margin = { top: 8, right: 64, bottom: 28, left: Math.min(300, Math.round(width * 0.36)) };
  const height = margin.top + items.length * rowH + margin.bottom;
  const maxVal = d3.max(items, (d) => Math.max(d.center_count, d.secretariat_count)) || 1;
  const x = d3.scaleLinear().domain([0, maxVal]).nice().range([margin.left, width - margin.right]);
  const y = d3.scaleBand<string>().domain(items.map((d) => d.theme_id)).range([margin.top, height - margin.bottom]).padding(0.28);

  const svg = d3
    .select(chart)
    .append("svg")
    .attr("width", width)
    .attr("height", height)
    .attr("role", "img")
    .attr("aria-label", `${VIEW_TITLES[view]}: centros e secretarias distintas por tema`);

  svg
    .append("g")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(Math.max(3, Math.round((width - margin.left) / 90))).tickSize(-(height - margin.top - margin.bottom)))
    .call((g) => g.select(".domain").remove())
    .call((g) => g.selectAll(".tick line").attr("stroke", COLORS.rule));

  const isSel = (d: ThemeItem) => d.theme_id === selectedId;
  const rows = svg
    .append("g")
    .selectAll<SVGGElement, ThemeItem>("g")
    .data(items)
    .join("g")
    .attr("tabindex", 0)
    .attr("role", "button")
    .attr("aria-label", (d) => `${cleanLabel(d.label)}: ${d.center_count} centros, ${d.secretariat_count} secretarias`)
    .style("cursor", "pointer")
    .on("click", (event: MouseEvent, d) => {
      event.stopPropagation();
      showTheme(d);
    })
    .on("keydown", (event: KeyboardEvent, d) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        showTheme(d);
      }
    })
    .on("pointermove", (event: PointerEvent, d) =>
      tip.show(
        `<strong>${escapeHTML(cleanLabel(d.label))}</strong><br/><span class="mono">${formatInt(d.center_count)}</span> centros, <span class="mono">${formatInt(d.secretariat_count)}</span> secretarias distintas`,
        event
      )
    )
    .on("pointerleave", () => tip.hide());

  rows
    .append("rect")
    .attr("x", 0)
    .attr("y", (d) => (y(d.theme_id) ?? 0) - (y.step() - y.bandwidth()) / 2)
    .attr("width", width)
    .attr("height", y.step())
    .attr("fill", "transparent");

  const labels = rows
    .append("text")
    .attr("x", margin.left - 8)
    .attr("y", (d) => (y(d.theme_id) ?? 0) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .attr("font-size", 11.5)
    .text((d) => truncate(cleanLabel(d.label), Math.max(16, Math.round(margin.left / 7))));
  labels.append("title").text((d) => cleanLabel(d.label));

  const bars = rows
    .append("rect")
    .attr("x", x(0))
    .attr("y", (d) => y(d.theme_id) ?? 0)
    .attr("width", (d) => Math.max(2, x(d.center_count) - x(0)))
    .attr("height", y.bandwidth())
    .attr("rx", 2);

  rows
    .filter((d) => d.secretariat_count > 0)
    .append("line")
    .attr("x1", (d) => x(d.secretariat_count))
    .attr("x2", (d) => x(d.secretariat_count))
    .attr("y1", (d) => (y(d.theme_id) ?? 0) - 3)
    .attr("y2", (d) => (y(d.theme_id) ?? 0) + y.bandwidth() + 3)
    .attr("stroke", COLORS.ink)
    .attr("stroke-width", 2.5)
    .attr("stroke-linecap", "round");

  rows
    .append("text")
    .attr("x", (d) => Math.max(x(d.center_count), x(d.secretariat_count)) + 8)
    .attr("y", (d) => (y(d.theme_id) ?? 0) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("font-size", 11)
    .attr("class", "mono")
    .attr("fill", COLORS.ink2)
    .text((d) => `${d.center_count} / ${d.secretariat_count}`);

  paintSelection = () => {
    bars.attr("fill", (d) => (isSel(d) ? COLORS.accent : COLORS.instrument));
    labels.attr("fill", (d) => (isSel(d) ? COLORS.accent : COLORS.ink2));
  };
  paintSelection();

  svg.on("click", () => {
    if (selectedId) wb.closeInspector();
  });
  chart.scrollTop = keepTop;
}

wb.onInspectorClose(() => {
  selectedId = "";
  paintSelection();
});

let lastWidth = 0;
observeSize(chart, ({ width }) => {
  if (!data || Math.abs(width - lastWidth) < 16) return;
  lastWidth = width;
  draw();
});

async function init(): Promise<void> {
  renderLegend();
  const [summary, themes, centers] = await Promise.all([
    fetchJSON<Summary>("data/summary.json"),
    fetchJSON<ThemesData>("data/themes.json"),
    getCentersIndex(),
  ]);
  data = themes;
  centersById = centers;
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);

  document.querySelectorAll<HTMLButtonElement>(".wb-modes button[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const v = btn.dataset["view"];
      view = v === "bv" || v === "all" ? v : "portal";
      document
        .querySelectorAll<HTMLButtonElement>(".wb-modes button[data-view]")
        .forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      wb.closeInspector();
      chart.scrollTop = 0;
      draw();
    });
  });
  let timer = 0;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(draw, 120);
  });
  sortSelect.addEventListener("change", draw);
  byId("theme-reset").addEventListener("click", () => {
    searchInput.value = "";
    sortSelect.value = "centers";
    draw();
  });

  lastWidth = chart.clientWidth;
  draw();
}

init().catch((err: unknown) => {
  console.error(err);
  chart.innerHTML = stateHTML(
    "error",
    `Não foi possível carregar os temas (${err instanceof Error ? err.message : String(err)}).`
  );
});
