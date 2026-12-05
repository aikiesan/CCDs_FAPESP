/**
 * Visão geral (index.html): página editorial rolável, sem bancada. Leitura principal das
 * lacunas, indicadores, programas e chamadas, secretarias, o caso NIPE e o diretório de
 * centros com filtros e ordenação. Clicar num centro abre o dossiê.
 */
import * as d3 from "d3";
import {
  COLORS,
  CONFIDENCE_LABELS,
  NIPE_CENTER_IDS,
  STATUS_LABELS,
  byId,
  escapeHTML,
  fetchJSON,
  formatInt,
  getProgramStyle,
  getTooltip,
  renderProgramGlyphSVG,
  renderProgramLegend,
  renderUnverifiedBanner,
  stateHTML,
  truncate,
} from "../common";
import { openCenterDossier } from "../dossier";
import { getState, setState } from "../state";
import type { CallCount, Center, Summary, TopSecretariat } from "../types";
import "../workbench";

type SortCol = "acronym" | "program" | "host_institution" | "confidence" | "start_year" | "researchers" | "fellowships" | "real_degree";

const tip = getTooltip();
const searchInput = byId<HTMLInputElement>("filter-search");
const programSelect = byId<HTMLSelectElement>("filter-program");
const secSelect = byId<HTMLSelectElement>("filter-secretariat");
const statusSelect = byId<HTMLSelectElement>("filter-status");
const hostSelect = byId<HTMLSelectElement>("filter-host");

let allCenters: Center[] = [];
let sortCol: SortCol = "researchers";
let sortAsc = false;

const fellowshipsOf = (c: Center) =>
  (c.portfolio?.linked_fellowships_active || 0) + (c.portfolio?.linked_fellowships_ended || 0);

function renderKPIs(summary: Summary): void {
  const c = summary.counts;
  const p = summary.portfolio_totals;
  const reading = byId("kpi-strip");
  if (c?.priority_gap_edges == null || c.potential_edges == null) {
    reading.innerHTML = stateHTML("empty", "Leitura de lacunas indisponível nesta exportação.");
  } else {
    const potential = Math.max(1, c.potential_edges);
    const real = Math.max(0, c.real_edges ?? 0);
    const priorityGap = Math.max(0, c.priority_gap_edges);
    const realPct = ((real / potential) * 100).toFixed(1).replace(".", ",");
    const gapPct = ((priorityGap / potential) * 100).toFixed(1).replace(".", ",");
    const realFlex = Math.max(2, Math.min(45, (real / potential) * 100));
    const gapFlex = Math.max(2, Math.min(45, (priorityGap / potential) * 100));
    const restFlex = Math.max(10, 100 - realFlex - gapFlex);
    const realLabel = realFlex >= 10 ? `<span class="num">${realPct}%</span>` : "";
    const gapLabel = gapFlex >= 10 ? `<span class="num">${gapPct}%</span>` : "";
    reading.innerHTML = `
      <div class="sheet-head">
        <h2 id="meter-title" class="sheet-title">Colaboração real contra potencial de sinergia</h2>
        <span class="tag">rede calculada</span>
      </div>
      <p class="meter-period">Pares de centros com pesquisadores em comum na BV FAPESP comparados às lacunas prioritárias</p>
      <div class="meter-bar" role="img" aria-label="${formatInt(real)} pares reais e ${formatInt(priorityGap)} lacunas prioritárias de ${formatInt(c.potential_edges)} pares potenciais">
        <span class="meter-real" style="flex: ${realFlex.toFixed(1)} 0 0">${realLabel}</span>
        <span class="meter-gap" style="flex: ${gapFlex.toFixed(1)} 0 0">${gapLabel}</span>
        <span class="meter-rest" style="flex: ${restFlex.toFixed(1)} 0 0"><span class="num">demais</span></span>
      </div>
      <div class="meter-legend">
        <span><span class="swatch swatch--real" aria-hidden="true"></span>Conexões reais (${formatInt(real)})</span>
        <span><span class="swatch swatch--gap" aria-hidden="true"></span>Lacunas prioritárias (${formatInt(priorityGap)})</span>
        <span><span class="swatch swatch--potential" aria-hidden="true"></span>Demais pares potenciais (${formatInt(Math.max(0, potential - priorityGap))})</span>
      </div>
      <dl class="meter-figures">
        <div>
          <dt>Pares potenciais</dt>
          <dd class="num">${formatInt(c.potential_edges)}</dd>
        </div>
        <div>
          <dt>Conexões reais</dt>
          <dd class="num">${formatInt(real)}</dd>
        </div>
        <div>
          <dt>Lacunas prioritárias</dt>
          <dd class="num">${formatInt(priorityGap)}</dd>
        </div>
      </dl>
      <figcaption>Fonte: <code>nexus networks</code> sobre portal CCD, levantamentos documentais e BV FAPESP.</figcaption>`;
  }
  const items = [
    {
      cls: "kpi-infra",
      label: "Centros mapeados",
      value: formatInt(c?.centers),
      note: `${formatInt(summary.by_confidence?.["confirmed"] ?? 0)} com ficha confirmada`,
    },
    {
      cls: "kpi-biomass",
      label: "Pesquisadores públicos",
      value: formatInt(p?.researchers ?? c?.people),
      note: "Responsáveis, principais e associados na BV",
    },
    {
      cls: "",
      label: "Bolsas vinculadas",
      value: formatInt(p?.fellowships_total ?? 0),
      note: `${formatInt(p?.fellowships_active ?? 0)} em andamento`,
    },
    {
      cls: "kpi-gap",
      label: "Municípios no mapa",
      value: formatInt(c?.municipalities),
      note: `${formatInt(c?.root_secretariats ?? 0)} órgãos e secretarias raiz`,
    },
  ];
  byId("kpi-secondary").innerHTML = items
    .map(
      (it) => `
      <div class="kpi-card ${it.cls}">
        <div class="kpi-label">${escapeHTML(it.label)}</div>
        <div class="kpi-value">${it.value}</div>
        <div class="kpi-note">${escapeHTML(it.note)}</div>
      </div>`
    )
    .join("");
}

interface ProgCount {
  key: string;
  count: number;
}

function drawProgramsAndCalls(summary: Summary): void {
  const container = byId("chart-programs");
  container.innerHTML = "";
  const progData: ProgCount[] = ["CCD", "CEPID", "CPA", "other"]
    .map((k) => ({ key: k, count: Number(summary.by_program?.[k] ?? 0) }))
    .filter((d) => d.count > 0);
  const calls: CallCount[] = summary.ccd_calls ?? [];
  if (!progData.length && !calls.length) {
    container.innerHTML = stateHTML("empty", "Sem contagens por programa nesta exportação.");
    return;
  }

  const width = 540;
  const height = 240;
  const x0 = 72;
  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Centros por programa e CCDs selecionados por chamada");

  const xProg = d3.scaleLinear().domain([0, d3.max(progData, (d) => d.count) || 1]).range([x0, width - 54]);
  const yProg = d3.scaleBand<string>().domain(progData.map((d) => d.key)).range([12, 114]).padding(0.28);

  svg
    .selectAll(".prog-label")
    .data(progData)
    .join("text")
    .attr("class", "prog-label")
    .attr("x", x0 - 8)
    .attr("y", (d) => (yProg(d.key) ?? 0) + yProg.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .text((d) => (d.key === "other" ? "Outro" : d.key));

  svg
    .selectAll<SVGRectElement, ProgCount>(".prog-bar")
    .data(progData)
    .join("rect")
    .attr("class", "prog-bar")
    .attr("x", x0)
    .attr("y", (d) => yProg(d.key) ?? 0)
    .attr("width", (d) => Math.max(2, xProg(d.count) - x0))
    .attr("height", yProg.bandwidth())
    .attr("rx", 2)
    .attr("fill", (d) => getProgramStyle(d.key).color)
    .style("cursor", "pointer")
    .on("mousemove", (event: MouseEvent, d) =>
      tip.show(`<strong>${escapeHTML(getProgramStyle(d.key).label)}</strong><br/>${formatInt(d.count)} centros`, event)
    )
    .on("mouseleave", () => tip.hide())
    .on("click", (_, d) => {
      programSelect.value = programSelect.value === d.key ? "" : d.key;
      applyFilters();
    });

  svg
    .selectAll(".prog-val")
    .data(progData)
    .join("text")
    .attr("class", "prog-val value-label")
    .attr("x", (d) => xProg(d.count) + 6)
    .attr("y", (d) => (yProg(d.key) ?? 0) + yProg.bandwidth() / 2)
    .attr("dy", "0.35em")
    .style("fill", COLORS.ink2)
    .text((d) => formatInt(d.count));

  svg.append("line").attr("x1", 0).attr("x2", width).attr("y1", 126).attr("y2", 126).attr("stroke", COLORS.rule);
  svg.append("text").attr("x", 0).attr("y", 146).text("Chamadas CCD por ano de seleção (ccd.fapesp.br/sobre)");
  if (!calls.length) {
    svg.append("text").attr("x", 0).attr("y", 184).text("Sem chamadas CCD registradas.");
    return;
  }

  const xCall = d3.scaleBand<string>().domain(calls.map((d) => String(d.call_year))).range([40, width - 16]).padding(0.32);
  const yCall = d3.scaleLinear().domain([0, d3.max(calls, (d) => d.count) || 1]).range([216, 166]);
  const cx = (d: CallCount) => (xCall(String(d.call_year)) ?? 0) + xCall.bandwidth() / 2;

  svg
    .selectAll<SVGRectElement, CallCount>(".call-bar")
    .data(calls)
    .join("rect")
    .attr("class", "call-bar")
    .attr("x", (d) => xCall(String(d.call_year)) ?? 0)
    .attr("y", (d) => yCall(d.count))
    .attr("width", xCall.bandwidth())
    .attr("height", (d) => 216 - yCall(d.count))
    .attr("rx", 2)
    .attr("fill", COLORS.mark)
    .on("mousemove", (event: MouseEvent, d) =>
      tip.show(`<strong>Chamada ${d.call_year}</strong><br/>${formatInt(d.count)} CCDs selecionados`, event)
    )
    .on("mouseleave", () => tip.hide());
  svg
    .selectAll(".call-val")
    .data(calls)
    .join("text")
    .attr("class", "call-val value-label")
    .attr("x", cx)
    .attr("y", (d) => yCall(d.count) - 4)
    .attr("text-anchor", "middle")
    .style("fill", COLORS.ink2)
    .text((d) => formatInt(d.count));
  svg
    .selectAll(".call-yr")
    .data(calls)
    .join("text")
    .attr("class", "call-yr value-label")
    .attr("x", cx)
    .attr("y", 232)
    .attr("text-anchor", "middle")
    .text((d) => d.call_year);
}

function syncProgramSelection(): void {
  const selected = programSelect.value;
  d3.select("#chart-programs")
    .selectAll<SVGRectElement, ProgCount>(".prog-bar")
    .attr("stroke", (d) => (d.key === selected ? COLORS.accent : "none"))
    .attr("stroke-width", 2);
}

function syncSecretariatSelection(hovered: string | null = null): void {
  const selected = secSelect.value;
  d3.select("#chart-secretariats")
    .selectAll<SVGRectElement, TopSecretariat>(".sec-bar")
    .attr("fill", (d) => (d.partner_id === selected || d.partner_id === hovered ? COLORS.accent : COLORS.instrument));
}

function drawTopSecretariats(summary: Summary): void {
  const container = byId("chart-secretariats");
  container.innerHTML = "";
  const data = (summary.top_secretariats ?? []).slice(0, 10);
  if (!data.length) {
    container.innerHTML = stateHTML("empty", "Nenhuma secretaria vinculada nesta exportação.");
    return;
  }
  const width = 540;
  const height = 240;
  const margin = { top: 8, right: 44, bottom: 8, left: 108 };
  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Centros vinculados por secretaria ou órgão parceiro");
  const x = d3.scaleLinear().domain([0, d3.max(data, (d) => d.center_count) || 1]).range([margin.left, width - margin.right]);
  const y = d3.scaleBand<string>().domain(data.map((d) => d.partner_id)).range([margin.top, height - margin.bottom]).padding(0.24);
  const mid = (d: TopSecretariat) => (y(d.partner_id) ?? 0) + y.bandwidth() / 2;

  svg
    .selectAll(".sec-label")
    .data(data)
    .join("text")
    .attr("class", "sec-label")
    .attr("x", margin.left - 8)
    .attr("y", mid)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .text((d) => truncate(d.acronym, 14));

  svg
    .selectAll<SVGRectElement, TopSecretariat>(".sec-bar")
    .data(data)
    .join("rect")
    .attr("class", "sec-bar")
    .attr("x", margin.left)
    .attr("y", (d) => y(d.partner_id) ?? 0)
    .attr("width", (d) => Math.max(2, x(d.center_count) - margin.left))
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .style("cursor", "pointer")
    .on("mouseenter", (_, d) => syncSecretariatSelection(d.partner_id))
    .on("mousemove", (event: MouseEvent, d) =>
      tip.show(`<strong>${escapeHTML(d.name)}</strong><br/>${formatInt(d.center_count)} centro(s) vinculados`, event)
    )
    .on("mouseleave", () => {
      tip.hide();
      syncSecretariatSelection();
    })
    .on("click", (_, d) => {
      secSelect.value = secSelect.value === d.partner_id ? "" : d.partner_id;
      applyFilters();
      byId("centers-tbody").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  syncSecretariatSelection();

  svg
    .selectAll(".sec-val")
    .data(data)
    .join("text")
    .attr("class", "sec-val value-label")
    .attr("x", (d) => x(d.center_count) + 6)
    .attr("y", mid)
    .attr("dy", "0.35em")
    .style("fill", COLORS.ink2)
    .text((d) => formatInt(d.center_count));
}

function renderNipeSpotlight(centers: Center[]): void {
  const order = ["cp2b", "cepil", "cep", "cpplei", "cpten"];
  const nipe = order.flatMap((id) => centers.filter((c) => c.center_id === id));
  const container = byId("nipe-strip");
  if (!nipe.length) {
    container.innerHTML = stateHTML("empty", "Centros do NIPE não encontrados nesta exportação.");
    return;
  }
  container.innerHTML = nipe
    .map(
      (c) => `
        <button type="button" class="nipe-card" data-cid="${escapeHTML(c.center_id)}">
          <div class="nipe-card-top">
            <span class="nipe-card-acronym">${escapeHTML(c.acronym)}</span>
            <span class="program-cell">${renderProgramGlyphSVG(c.program, 12)}<span>${escapeHTML(c.program)}</span></span>
          </div>
          <div class="nipe-card-name">${escapeHTML(c.name)}</div>
          <div class="nipe-card-stats">
            <span>${escapeHTML(c.fapesp_process || "Processo n/d")}</span>
            <span>${formatInt(c.portfolio?.total_researchers ?? 0)} pesq.</span>
            <span>${formatInt(fellowshipsOf(c))} bolsas</span>
          </div>
        </button>`
    )
    .join("");
  container.querySelectorAll<HTMLElement>(".nipe-card").forEach((card) => {
    card.addEventListener("click", () => {
      const id = card.dataset["cid"];
      if (id) void openCenterDossier(id);
    });
  });
}

function populateFilters(centers: Center[]): void {
  const programs = [...new Set(centers.map((c) => c.program).filter(Boolean))].sort();
  programSelect.insertAdjacentHTML(
    "beforeend",
    programs.map((p) => `<option value="${escapeHTML(p)}">${escapeHTML(p)}</option>`).join("")
  );
  const secMap = new Map<string, string>();
  for (const c of centers) for (const s of c.root_secretariats ?? []) secMap.set(s.partner_id, `${s.acronym}: ${s.name}`);
  secSelect.insertAdjacentHTML(
    "beforeend",
    [...secMap.entries()]
      .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
      .map(([id, label]) => `<option value="${escapeHTML(id)}" title="${escapeHTML(label)}">${escapeHTML(truncate(label, 34))}</option>`)
      .join("")
  );
  const hosts = [...new Set(centers.map((c) => c.host_institution).filter(Boolean))].sort();
  hostSelect.insertAdjacentHTML(
    "beforeend",
    hosts.map((h) => `<option value="${escapeHTML(h)}" title="${escapeHTML(h)}">${escapeHTML(truncate(h, 34))}</option>`).join("")
  );
}

function sortVal(c: Center, col: SortCol): number | string {
  if (col === "researchers") return Number(c.portfolio?.total_researchers ?? 0);
  if (col === "fellowships") return fellowshipsOf(c);
  if (col === "real_degree") return Number(c.real_degree || 0);
  if (col === "start_year") return Number(c.start_year || c.call_year || 0);
  return String(c[col] ?? "").toLowerCase();
}

function renderTable(centers: Center[]): void {
  byId("dir-count").textContent = formatInt(centers.length);
  document.querySelectorAll<HTMLTableCellElement>("th.sortable").forEach((th) => {
    if (th.dataset["sort"] === sortCol) th.setAttribute("aria-sort", sortAsc ? "ascending" : "descending");
    else th.removeAttribute("aria-sort");
  });
  const tbody = byId("centers-tbody");
  if (!centers.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="state-empty" role="status">Nenhum centro corresponde aos filtros selecionados.</td></tr>`;
    return;
  }
  const sorted = [...centers].sort((a, b) => {
    const va = sortVal(a, sortCol);
    const vb = sortVal(b, sortCol);
    if (va < vb) return sortAsc ? -1 : 1;
    if (va > vb) return sortAsc ? 1 : -1;
    return a.acronym.localeCompare(b.acronym);
  });
  tbody.innerHTML = sorted
    .map((c) => {
      const secText = (c.root_secretariats ?? []).map((s) => escapeHTML(s.acronym)).join(", ") || "n/d";
      const period = c.start_year || c.end_year ? `${c.start_year || "?"} a ${c.end_year || "?"}` : "n/d";
      const host = [c.host_institution, c.host_unit].filter(Boolean).join(" / ");
      const confClass = c.confidence === "confirmed" ? "tag tag-confirmed" : c.confidence === "to_verify" ? "tag tag-verify" : "tag";
      const nipeMark = NIPE_CENTER_IDS.has(c.center_id) ? ` <span class="tag">NIPE</span>` : "";
      return `
        <tr data-cid="${escapeHTML(c.center_id)}">
          <td><strong>${escapeHTML(c.acronym)}</strong>${nipeMark}<br /><span class="detail-meta">${escapeHTML(c.name)}</span></td>
          <td><span class="program-cell">${renderProgramGlyphSVG(c.program, 13)}<span>${escapeHTML(c.program)}</span></span></td>
          <td>${escapeHTML(host || "n/d")}</td>
          <td class="mono">${escapeHTML(period)}<br /><span class="detail-meta">${escapeHTML(STATUS_LABELS[c.status] ?? "").replace(/ /g, "&nbsp;")}</span></td>
          <td>${secText}</td>
          <td class="num-cell">${formatInt(c.portfolio?.total_researchers ?? 0)}</td>
          <td class="num-cell">${formatInt(fellowshipsOf(c))}</td>
          <td class="num-cell">${formatInt(c.real_degree || 0)}</td>
          <td><span class="${confClass}">${escapeHTML(CONFIDENCE_LABELS[c.confidence] ?? c.confidence)}</span></td>
        </tr>`;
    })
    .join("");
  tbody.querySelectorAll<HTMLTableRowElement>("tr[data-cid]").forEach((row) => {
    row.addEventListener("click", () => {
      const id = row.dataset["cid"];
      if (id) void openCenterDossier(id);
    });
  });
}

function applyFilters(): void {
  const q = searchInput.value.trim().toLowerCase();
  const prog = programSelect.value;
  const sec = secSelect.value;
  const status = statusSelect.value;
  const host = hostSelect.value;
  renderTable(
    allCenters.filter((c) => {
      if (prog && c.program !== prog) return false;
      if (status && c.status !== status) return false;
      if (host && c.host_institution !== host) return false;
      if (sec && !(c.root_secretariats ?? []).some((s) => s.partner_id === sec)) return false;
      if (q) {
        const hay = `${c.acronym} ${c.name} ${c.fapesp_process} ${c.coordinator} ${c.host_institution} ${c.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
  );
  syncProgramSelection();
  syncSecretariatSelection();
  setState({ program: ["CCD", "CEPID", "CPA"].includes(prog) ? prog : "" });
}

async function init(): Promise<void> {
  renderProgramLegend(document.getElementById("program-legend"));
  const [summary, centers] = await Promise.all([
    fetchJSON<Summary>("data/summary.json"),
    fetchJSON<Center[]>("data/centers.json"),
  ]);
  allCenters = Array.isArray(centers) ? centers : [];

  const topSec = (summary.top_secretariats ?? [])
    .slice(0, 3)
    .map((s) => `${s.acronym} (${s.center_count})`)
    .join(", ");
  if (summary.counts && topSec) {
    byId("headline").textContent = `${formatInt(summary.counts.centers)} centros FAPESP, ${formatInt(summary.counts.real_edges)} conexões reais e concentração setorial em ${topSec}`;
  }
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  renderKPIs(summary);
  drawProgramsAndCalls(summary);
  drawTopSecretariats(summary);
  renderNipeSpotlight(allCenters);
  populateFilters(allCenters);
  const st = getState();
  if (st.program && [...programSelect.options].some((o) => o.value === st.program)) programSelect.value = st.program;
  applyFilters();

  const genEl = document.getElementById("generated-at");
  if (genEl && summary.generated_at) genEl.innerHTML = `Exportado em <span class="mono">${escapeHTML(summary.generated_at)}</span>`;

  searchInput.addEventListener("input", applyFilters);
  for (const el of [programSelect, secSelect, statusSelect, hostSelect]) el.addEventListener("change", applyFilters);
  document.querySelectorAll<HTMLTableCellElement>("th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const col = th.dataset["sort"] as SortCol | undefined;
      if (!col) return;
      if (sortCol === col) sortAsc = !sortAsc;
      else {
        sortCol = col;
        sortAsc = col === "acronym" || col === "program";
      }
      applyFilters();
    });
  });
}

init().catch((err: unknown) => {
  console.error(err);
  const msg = `Não foi possível carregar os dados do painel. ${err instanceof Error ? err.message : ""}`.trim();
  for (const id of ["kpi-strip", "chart-programs", "chart-secretariats", "nipe-strip"]) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = stateHTML("error", msg);
  }
  const k = document.getElementById("kpi-secondary");
  if (k) k.innerHTML = "";
  const tb = document.getElementById("centers-tbody");
  if (tb) tb.innerHTML = `<tr><td colspan="9" class="state-error" role="alert">${escapeHTML(msg)}</td></tr>`;
});
