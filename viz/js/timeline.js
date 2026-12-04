import {
  COLORS,
  NIPE_CENTER_IDS,
  STATUS_LABELS,
  escapeHTML,
  fetchJSON,
  formatInt,
  getProgramStyle,
  getTooltip,
  openCenterDossier,
  renderUnverifiedBanner,
} from "./common.js";

let timelineData = null;
let selectedCenterId = "";

const YEAR_MARKERS = [
  { year: 2026, label: "2026, levantamento" },
  { year: 2027, label: "2027, FICA-SP" },
];

const STACK_KEYS = ["CEPID", "CPA", "CCD", "other"];
const PROGRAM_LABELS = { CCD: "CCD", CEPID: "CEPID", CPA: "CPA e CPE", other: "Outro" };

function legendItem(color, text, { bar = true, outline = false } = {}) {
  const item = document.createElement("span");
  item.className = "legend-item";
  const sw = document.createElement("span");
  sw.className = "legend-swatch";
  if (bar) sw.style.height = "10px";
  if (outline) {
    sw.style.background = "transparent";
    sw.style.boxShadow = `inset 0 0 0 1.5px ${color}`;
  } else {
    sw.style.background = color;
  }
  const label = document.createElement("span");
  label.textContent = text;
  item.append(sw, label);
  return item;
}

function renderLegends() {
  const yearly = document.getElementById("program-legend");
  yearly.replaceChildren(
    ...["CCD", "CEPID", "CPA", "other"].map((k) => legendItem(getProgramStyle(k).color, PROGRAM_LABELS[k]))
  );

  const gantt = document.getElementById("gantt-legend");
  gantt.replaceChildren(
    legendItem(COLORS.instrument, "Em andamento, tom do programa"),
    legendItem(COLORS.markSoft, "Concluído, esmaecido"),
    legendItem(COLORS.ink, "Caso NIPE", { outline: true }),
    legendItem(COLORS.person, "Selecionado")
  );
}

function drawYearlyChart(yearly) {
  const container = document.getElementById("chart-yearly");
  container.innerHTML = "";
  if (!yearly.length) {
    container.innerHTML = `<p class="state-empty">Sem contagem anual de vigências nos dados.</p>`;
    return;
  }
  const tip = getTooltip();

  const width = 1080;
  const height = 240;
  const margin = { top: 40, right: 24, bottom: 32, left: 46 };

  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Centros vigentes por ano, empilhados por modalidade");

  const stacked = d3.stack().keys(STACK_KEYS)(yearly);

  const x = d3
    .scaleBand()
    .domain(yearly.map((d) => d.year))
    .range([margin.left, width - margin.right])
    .padding(0.18);

  const y = d3
    .scaleLinear()
    .domain([0, d3.max(yearly, (d) => d.total) || 1])
    .nice()
    .range([height - margin.bottom, margin.top]);

  svg
    .append("g")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(5).tickSize(-(width - margin.left - margin.right)))
    .call((g) => g.select(".domain").remove())
    .call((g) => g.selectAll(".tick line").attr("stroke", COLORS.rule))
    .selectAll("text")
    .attr("font-size", 11);

  svg
    .append("g")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).tickValues(yearly.filter((d) => d.year % 2 === 1).map((d) => d.year)))
    .selectAll("text")
    .attr("font-size", 11);

  for (const layer of stacked) {
    const color = getProgramStyle(layer.key).color;
    svg
      .append("g")
      .selectAll("rect")
      .data(layer)
      .join("rect")
      .attr("x", (d) => x(d.data.year))
      .attr("y", (d) => y(d[1]))
      .attr("width", x.bandwidth())
      .attr("height", (d) => Math.max(0, y(d[0]) - y(d[1])))
      .attr("fill", color)
      .on("mousemove", (event, d) => {
        const dt = d.data;
        tip.show(
          `<strong>${dt.year}: <span class="mono">${formatInt(dt.total)}</span> vigentes</strong><br/>` +
            `CCD <span class="mono">${formatInt(dt.CCD)}</span>, CEPID <span class="mono">${formatInt(dt.CEPID)}</span>, ` +
            `CPA <span class="mono">${formatInt(dt.CPA)}</span>, outro <span class="mono">${formatInt(dt.other)}</span>`,
          event
        );
      })
      .on("mouseleave", () => tip.hide());
  }

  // Marcadores de 2026 e 2027: rótulos em lados opostos e alturas diferentes para não colidirem.
  YEAR_MARKERS.forEach(({ year, label }, i) => {
    const xPos = x(year);
    if (xPos === undefined) return;
    const cx = xPos + x.bandwidth() / 2;
    const labelY = i === 0 ? 14 : 30;
    svg
      .append("line")
      .attr("x1", cx)
      .attr("x2", cx)
      .attr("y1", labelY + 4)
      .attr("y2", height - margin.bottom)
      .attr("stroke", COLORS.ink2)
      .attr("stroke-dasharray", "3 3");
    svg
      .append("text")
      .attr("x", i === 0 ? cx - 6 : cx + 6)
      .attr("y", labelY)
      .attr("text-anchor", i === 0 ? "end" : "start")
      .attr("font-size", 11)
      .style("fill", COLORS.ink2)
      .text(label);
  });
}

function drawGantt() {
  const container = document.getElementById("chart-gantt");
  container.innerHTML = "";
  const tip = getTooltip();

  const q = document.getElementById("tl-search").value.trim().toLowerCase();
  const scope = document.getElementById("tl-scope").value;
  const sortBy = document.getElementById("tl-sort").value;

  const parseYearFrac = (dateStr, fallbackYear, isEnd = false) => {
    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const [y, m] = dateStr.split("-").map(Number);
      return y + (m - 1) / 12;
    }
    if (fallbackYear) return isEnd ? Number(fallbackYear) + 0.99 : Number(fallbackYear);
    return null;
  };

  let items = (timelineData.centers || [])
    .map((c) => {
      const startVal = parseYearFrac(c.start_date, c.start_year || c.call_year, false);
      const endVal = parseYearFrac(c.end_date, c.end_year, true) || (startVal ? startVal + 5 : null);
      return { ...c, startVal, endVal };
    })
    .filter((c) => c.startVal !== null);

  if (scope === "nipe") {
    items = items.filter((c) => NIPE_CENTER_IDS.has(c.center_id));
  } else if (scope === "CPA") {
    items = items.filter((c) => c.program === "CPA" || c.program === "CPE");
  } else if (scope !== "all") {
    items = items.filter((c) => c.program === scope);
  }

  if (q) {
    items = items.filter((c) =>
      `${c.acronym} ${c.name} ${c.fapesp_process} ${c.coordinator}`.toLowerCase().includes(q)
    );
  }

  items.sort((a, b) => {
    if (sortBy === "end") return (a.endVal || 9999) - (b.endVal || 9999) || a.acronym.localeCompare(b.acronym);
    if (sortBy === "researchers") return (b.total_researchers || 0) - (a.total_researchers || 0);
    if (sortBy === "program") return a.program.localeCompare(b.program) || a.startVal - b.startVal;
    return a.startVal - b.startVal || a.acronym.localeCompare(b.acronym);
  });

  document.getElementById("tl-count").textContent = formatInt(items.length);
  document.getElementById("tl-caption").textContent = `${formatInt(items.length)} centros com janela temporal`;

  if (!items.length) {
    container.innerHTML = `<p class="state-empty">Nenhum centro com datas no recorte selecionado.</p>`;
    return;
  }

  const rowH = 22;
  const margin = { top: 28, right: 26, bottom: 18, left: 196 };
  const width = 1080;
  const height = margin.top + items.length * rowH + margin.bottom;

  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Cronograma contratual de cada centro");

  const minX = Math.floor(d3.min(items, (d) => d.startVal));
  const maxX = Math.ceil(d3.max(items, (d) => d.endVal));
  const x = d3.scaleLinear().domain([minX, maxX]).range([margin.left, width - margin.right]);
  const y = d3
    .scaleBand()
    .domain(items.map((d) => d.center_id))
    .range([margin.top, height - margin.bottom])
    .padding(0.24);

  svg
    .append("g")
    .attr("transform", `translate(0,${margin.top - 4})`)
    .call(d3.axisTop(x).tickFormat(d3.format("d")).ticks(10))
    .selectAll("text")
    .attr("font-size", 11);

  // Grade vertical a cada dois anos
  for (let yr = minX; yr <= maxX; yr += 2) {
    svg
      .append("line")
      .attr("x1", x(yr))
      .attr("x2", x(yr))
      .attr("y1", margin.top)
      .attr("y2", height - margin.bottom)
      .attr("stroke", COLORS.rule);
  }

  for (const { year } of YEAR_MARKERS) {
    if (year >= minX && year <= maxX) {
      svg
        .append("line")
        .attr("x1", x(year))
        .attr("x2", x(year))
        .attr("y1", margin.top)
        .attr("y2", height - margin.bottom)
        .attr("stroke", COLORS.ink2)
        .attr("stroke-dasharray", "3 3");
    }
  }

  const isNipe = (d) => NIPE_CENTER_IDS.has(d.center_id);
  const barFill = (d) => (d.center_id === selectedCenterId ? COLORS.person : getProgramStyle(d.program).color);
  const barOpacity = (d) => (d.center_id === selectedCenterId ? 1 : d.status === "ended" ? 0.4 : 1);
  const labelFill = (d) => (d.center_id === selectedCenterId ? COLORS.personText : isNipe(d) ? COLORS.ink : COLORS.ink2);

  const select = (d) => {
    selectedCenterId = d.center_id;
    bars.attr("fill", barFill).attr("fill-opacity", barOpacity);
    labels.style("fill", labelFill);
    openCenterDossier(d.center_id);
  };

  const labels = svg
    .append("g")
    .selectAll("text")
    .data(items)
    .join("text")
    .attr("x", margin.left - 8)
    .attr("y", (d) => y(d.center_id) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .attr("font-size", 11.5)
    .attr("font-weight", (d) => (isNipe(d) ? 500 : 400))
    .style("fill", labelFill)
    .style("cursor", "pointer")
    .text((d) => (d.acronym.length > 22 ? `${d.acronym.slice(0, 21)}…` : d.acronym))
    .on("click", (_, d) => select(d));

  const bars = svg
    .append("g")
    .selectAll("rect")
    .data(items)
    .join("rect")
    .attr("x", (d) => x(d.startVal))
    .attr("y", (d) => y(d.center_id))
    .attr("width", (d) => Math.max(4, x(d.endVal) - x(d.startVal)))
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .attr("fill", barFill)
    .attr("fill-opacity", barOpacity)
    .attr("stroke", (d) => (isNipe(d) ? COLORS.ink : "none"))
    .attr("stroke-width", 1.2)
    .style("cursor", "pointer")
    .on("mouseenter", function () {
      d3.select(this).attr("fill", COLORS.person).attr("fill-opacity", 1);
    })
    .on("mousemove", (event, d) => {
      const span = `${d.start_date || d.start_year || d.call_year} a ${d.end_date || d.end_year || "?"}`;
      tip.show(
        `<strong>${escapeHTML(d.acronym)}</strong> (${escapeHTML(d.program)})<br/>` +
          `<span class="mono">${escapeHTML(span)}</span>, ${escapeHTML(STATUS_LABELS[d.status] || d.status)}<br/>` +
          `<span class="mono">${formatInt(d.total_researchers)}</span> pesquisadores, <span class="mono">${formatInt(d.linked_fellowships)}</span> bolsas`,
        event
      );
    })
    .on("mouseleave", function (_, d) {
      d3.select(this).attr("fill", barFill(d)).attr("fill-opacity", barOpacity(d));
      tip.hide();
    })
    .on("click", (_, d) => select(d));
}

async function init() {
  renderLegends();
  const [summary, tl] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/timeline.json"),
  ]);
  timelineData = tl;
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  drawYearlyChart(tl.yearly_active || []);
  drawGantt();

  document.getElementById("tl-search").addEventListener("input", drawGantt);
  document.getElementById("tl-scope").addEventListener("change", drawGantt);
  document.getElementById("tl-sort").addEventListener("change", drawGantt);
}

init().catch((err) => {
  console.error(err);
  const msg = `<p class="state-error">Não foi possível carregar a linha do tempo (${escapeHTML(err.message)}).</p>`;
  document.getElementById("chart-yearly").innerHTML = msg;
  document.getElementById("chart-gantt").innerHTML = msg;
});
