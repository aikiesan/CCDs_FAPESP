import {
  COLORS,
  escapeHTML,
  fetchJSON,
  formatInt,
  getTooltip,
  openCenterDossier,
  renderProgramGlyphSVG,
  renderUnverifiedBanner,
} from "./common.js";

let themesData = null;
let centersById = new Map();
let currentView = "portal";
let selectedThemeId = "";
let redrawSelection = () => {};

const VIEW_TITLES = {
  portal: "Centros e secretarias distintas por eixo do portal",
  bv: "Centros e secretarias distintas nos 45 assuntos BV mais frequentes",
  all: "Centros e secretarias distintas por tema",
};

function renderLegend() {
  const legend = document.getElementById("themes-legend");
  const item = (color, text, tick = false) => {
    const el = document.createElement("span");
    el.className = "legend-item";
    const sw = document.createElement("span");
    sw.className = "legend-swatch";
    sw.style.background = color;
    if (tick) {
      sw.style.width = "3px";
      sw.style.height = "12px";
    } else {
      sw.style.height = "10px";
    }
    const label = document.createElement("span");
    label.textContent = text;
    el.append(sw, label);
    return el;
  };
  legend.replaceChildren(
    item(COLORS.instrument, "Centros"),
    item(COLORS.ink, "Secretarias distintas", true),
    item(COLORS.person, "Selecionado")
  );
}

function showThemeDetail(item) {
  const detail = document.getElementById("themes-detail");
  if (!item) return;
  selectedThemeId = item.theme_id;
  redrawSelection();

  const progChips = Object.entries(item.by_program || {})
    .map(
      ([prog, count]) =>
        `<span class="tag">${escapeHTML(prog)}&nbsp;<span class="mono">${formatInt(count)}</span></span>`
    )
    .join("");

  const secList = (item.secretariats || []).length
    ? `<div class="inline-list">${item.secretariats
        .map(
          (s) =>
            `<span class="tag">${escapeHTML(s.acronym)}&nbsp;<span class="mono">${formatInt(s.count)}</span></span>`
        )
        .join("")}</div>`
    : `<p class="detail-meta">Nenhuma secretaria estadual vinculada diretamente.</p>`;

  const centerButtons = (item.center_ids || [])
    .map((cid) => {
      const c = centersById.get(cid);
      const label = c ? c.acronym : cid;
      const prog = c ? c.program : "other";
      const short = label.length > 22 ? `${label.slice(0, 21)}…` : label;
      return `<button type="button" class="clickable-chip" data-cid="${escapeHTML(cid)}" title="${escapeHTML(label)}">${renderProgramGlyphSVG(prog, 10)} ${escapeHTML(short)}</button>`;
    })
    .join("");

  detail.innerHTML = `
    <h2>${escapeHTML(item.label)}</h2>
    <p>
      <strong><span class="mono">${formatInt(item.center_count)}</span> centro(s)</strong>,
      <strong><span class="mono">${formatInt(item.secretariat_count)}</span> secretarias ou órgãos distintos</strong>
    </p>
    <div class="inline-list">${progChips}</div>
    <h3>Secretarias presentes no tema</h3>
    ${secList}
    <h3>Centros vinculados (<span class="mono">${formatInt((item.center_ids || []).length)}</span>)</h3>
    <div class="inline-list">${centerButtons || `<span class="detail-meta">Nenhum centro.</span>`}</div>
  `;

  detail.querySelectorAll("[data-cid]").forEach((btn) => {
    btn.addEventListener("click", () => openCenterDossier(btn.getAttribute("data-cid")));
  });
}

function getFilteredThemes() {
  if (currentView === "portal") return themesData.portal_axes || [];
  if (currentView === "bv") return themesData.bv_subjects || [];
  const q = document.getElementById("theme-search").value.trim().toLowerCase();
  const all = themesData.all_themes || [];
  if (!q) return all.slice(0, 50);
  return all.filter((t) => t.label.toLowerCase().includes(q) || t.theme_id.includes(q)).slice(0, 60);
}

function drawThemesChart() {
  const container = document.getElementById("themes-chart");
  container.innerHTML = "";
  const tip = getTooltip();
  document.getElementById("themes-chart-title").textContent = VIEW_TITLES[currentView] || VIEW_TITLES.all;

  const items = getFilteredThemes();
  document.getElementById("themes-caption").textContent = `${formatInt(items.length)} tema(s) exibidos`;

  if (!items.length) {
    redrawSelection = () => {};
    container.innerHTML = `<p class="state-empty">Nenhum tema encontrado para esta busca.</p>`;
    return;
  }

  const rowH = 26;
  const margin = { top: 12, right: 64, bottom: 26, left: 265 };
  const width = 760;
  const height = margin.top + items.length * rowH + margin.bottom;

  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Centros e secretarias distintas por tema");

  const maxVal = d3.max(items, (d) => Math.max(d.center_count, d.secretariat_count)) || 1;
  const x = d3.scaleLinear().domain([0, maxVal]).nice().range([margin.left, width - margin.right]);
  const y = d3
    .scaleBand()
    .domain(items.map((d) => d.theme_id))
    .range([margin.top, height - margin.bottom])
    .padding(0.28);

  svg
    .append("g")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(6).tickSize(-(height - margin.top - margin.bottom)))
    .call((g) => g.select(".domain").remove())
    .call((g) => g.selectAll(".tick line").attr("stroke", COLORS.rule))
    .selectAll("text")
    .attr("font-size", 11);

  const isSel = (d) => d.theme_id === selectedThemeId;

  const labels = svg
    .append("g")
    .selectAll("text")
    .data(items)
    .join("text")
    .attr("x", margin.left - 8)
    .attr("y", (d) => y(d.theme_id) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .attr("font-size", 11.5)
    .style("cursor", "pointer")
    .text((d) => {
      const label = d.label.replace(/\s*\(eixo do portal CCD\)\s*$/i, "");
      return label.length > 36 ? `${label.slice(0, 35)}…` : label;
    })
    .on("click", (_, d) => showThemeDetail(d));

  // Barra de centros, a partir do zero
  const bars = svg
    .append("g")
    .selectAll("rect")
    .data(items)
    .join("rect")
    .attr("x", x(0))
    .attr("y", (d) => y(d.theme_id))
    .attr("width", (d) => Math.max(2, x(d.center_count) - x(0)))
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .style("cursor", "pointer")
    .on("mouseenter", function () {
      d3.select(this).attr("fill", COLORS.person);
    })
    .on("mousemove", (event, d) => {
      tip.show(
        `<strong>${escapeHTML(d.label)}</strong><br/><span class="mono">${formatInt(d.center_count)}</span> centros, <span class="mono">${formatInt(d.secretariat_count)}</span> secretarias distintas`,
        event
      );
    })
    .on("mouseleave", function (_, d) {
      d3.select(this).attr("fill", isSel(d) ? COLORS.person : COLORS.instrument);
      tip.hide();
    })
    .on("click", (_, d) => showThemeDetail(d));

  // Traço de secretarias distintas, na mesma escala
  svg
    .append("g")
    .attr("pointer-events", "none")
    .selectAll("line")
    .data(items.filter((d) => d.secretariat_count > 0))
    .join("line")
    .attr("x1", (d) => x(d.secretariat_count))
    .attr("x2", (d) => x(d.secretariat_count))
    .attr("y1", (d) => y(d.theme_id) - 3)
    .attr("y2", (d) => y(d.theme_id) + y.bandwidth() + 3)
    .attr("stroke", COLORS.ink)
    .attr("stroke-width", 2.5)
    .attr("stroke-linecap", "round");

  svg
    .append("g")
    .selectAll("text")
    .data(items)
    .join("text")
    .attr("class", "value-label")
    .attr("x", (d) => Math.max(x(d.center_count), x(d.secretariat_count)) + 8)
    .attr("y", (d) => y(d.theme_id) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("font-size", 11)
    .style("fill", COLORS.ink2)
    .text((d) => `${d.center_count} / ${d.secretariat_count}`);

  redrawSelection = () => {
    bars.attr("fill", (d) => (isSel(d) ? COLORS.person : COLORS.instrument));
    labels.style("fill", (d) => (isSel(d) ? COLORS.personText : COLORS.ink2));
  };

  const keep = items.find((d) => d.theme_id === selectedThemeId);
  showThemeDetail(keep || items[0]);
}

async function init() {
  const [summary, themes, centers] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/themes.json"),
    fetchJSON("data/centers.json"),
  ]);
  themesData = themes;
  centersById = new Map(centers.map((c) => [c.center_id, c]));
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  renderLegend();

  document.querySelectorAll(".segmented button").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentView = btn.dataset.view;
      document.querySelectorAll(".segmented button").forEach((b) => {
        b.setAttribute("aria-pressed", String(b === btn));
      });
      document.getElementById("theme-search-group").hidden = currentView !== "all";
      drawThemesChart();
    });
  });

  document.getElementById("theme-search").addEventListener("input", drawThemesChart);
  drawThemesChart();
}

init().catch((err) => {
  console.error(err);
  document.getElementById("themes-chart").innerHTML =
    `<p class="state-error">Não foi possível carregar os temas (${escapeHTML(err.message)}).</p>`;
});
