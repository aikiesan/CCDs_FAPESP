import {
  CONFIDENCE_LABELS,
  escapeHTML,
  fetchJSON,
  getProgramStyle,
  renderUnverifiedBanner,
} from "./common.js";

const ROLE_COLORS = {
  demandante: "#D55E00",
  "co-financiador": "#0072B2",
  parceiro: "#009E73",
  "a classificar": "#999999",
};

function renderLegend() {
  const el = document.getElementById("matrix-legend");
  el.innerHTML = Object.entries(ROLE_COLORS)
    .map(
      ([role, color]) => `
      <span class="legend-item">
        <svg width="14" height="14" aria-hidden="true">
          <rect x="1" y="1" width="12" height="12" fill="${color}" />
        </svg>
        <span>${escapeHTML(role)}</span>
      </span>`
    )
    .join("");
}

function updateDetail(cell) {
  const detail = document.getElementById("matrix-detail");
  if (!cell) return;
  const probs = (cell.problems || [])
    .map((p) => `<li><strong>${escapeHTML(p.label)}</strong> <span class="detail-meta">(ODS ${escapeHTML(p.sdg || "—")})</span></li>`)
    .join("");
  detail.innerHTML = `
    <h2>${escapeHTML(cell.partner_acronym)} × ${escapeHTML(cell.center_acronym)}</h2>
    <p><strong>Papel:</strong> ${escapeHTML(cell.role)}</p>
    <p><strong>Programa do centro:</strong> ${escapeHTML(cell.program)}</p>
    <p><strong>Confiança:</strong> ${escapeHTML(CONFIDENCE_LABELS[cell.confidence] || cell.confidence)}</p>
    <p><strong>Problemas públicos declarados:</strong></p>
    <ul>${probs || "<li>Nenhum problema público associado.</li>"}</ul>
    <p class="detail-meta"><strong>Evidência:</strong> ${escapeHTML(cell.evidence || "—")}</p>
  `;
}

function drawMatrix(matrixData) {
  const container = document.getElementById("matrix-chart");
  container.innerHTML = "";

  const partners = matrixData.partners || [];
  const centers = matrixData.centers || [];
  const cells = matrixData.cells || [];

  const margin = { top: 80, right: 24, bottom: 24, left: 120 };
  const cellW = 110;
  const cellH = 62;
  const width = margin.left + centers.length * cellW + margin.right;
  const height = margin.top + partners.length * cellH + margin.bottom;

  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .style("max-width", `${width}px`);

  const x = d3
    .scaleBand()
    .domain(centers.map((c) => c.center_id))
    .range([margin.left, width - margin.right])
    .padding(0.12);

  const y = d3
    .scaleBand()
    .domain(partners.map((p) => p.partner_id))
    .range([margin.top, height - margin.bottom])
    .padding(0.16);

  // Cabeçalhos dos centros
  const colHeaders = svg
    .selectAll(".col-header")
    .data(centers)
    .join("g")
    .attr("transform", (d) => `translate(${x(d.center_id) + x.bandwidth() / 2}, ${margin.top - 16})`);

  colHeaders
    .append("text")
    .attr("text-anchor", "middle")
    .attr("font-weight", 700)
    .attr("font-size", 14)
    .attr("fill", "#1a1a1a")
    .text((d) => d.acronym);

  colHeaders
    .append("text")
    .attr("y", -18)
    .attr("text-anchor", "middle")
    .attr("font-size", 12)
    .attr("fill", (d) => getProgramStyle(d.program).color)
    .text((d) => d.program);

  // Rótulos das secretarias
  svg
    .selectAll(".row-header")
    .data(partners)
    .join("text")
    .attr("x", margin.left - 12)
    .attr("y", (d) => y(d.partner_id) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .attr("font-weight", 600)
    .attr("font-size", 14)
    .attr("fill", "#1a1a1a")
    .text((d) => d.acronym || d.partner_id);

  // Grade de fundo
  for (const p of partners) {
    for (const c of centers) {
      svg
        .append("rect")
        .attr("x", x(c.center_id))
        .attr("y", y(p.partner_id))
        .attr("width", x.bandwidth())
        .attr("height", y.bandwidth())
        .attr("fill", "#f5f4f0")
        .attr("stroke", "#e4e3de");
    }
  }

  // Células preenchidas
  const cellGroups = svg
    .selectAll(".matrix-cell")
    .data(cells)
    .join("g")
    .attr("class", "matrix-cell")
    .style("cursor", "pointer")
    .on("mouseenter", (_, d) => updateDetail(d))
    .on("click", (_, d) => updateDetail(d));

  cellGroups
    .append("rect")
    .attr("x", (d) => x(d.center_id))
    .attr("y", (d) => y(d.partner_id))
    .attr("width", x.bandwidth())
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .attr("fill", (d) => ROLE_COLORS[d.role] || "#6C757D")
    .attr("fill-opacity", (d) => (d.confidence === "confirmed" ? 0.92 : 0.72));

  cellGroups
    .append("text")
    .attr("x", (d) => x(d.center_id) + x.bandwidth() / 2)
    .attr("y", (d) => y(d.partner_id) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "middle")
    .attr("font-size", 12)
    .attr("font-weight", 600)
    .attr("fill", "#ffffff")
    .text((d) => d.role);

  if (cells.length) {
    updateDetail(cells[0]);
  }
}

async function init() {
  renderLegend();
  const [summary, matrix] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/matrix.json"),
  ]);
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  drawMatrix(matrix);
}

init().catch((err) => {
  console.error(err);
  document.getElementById("matrix-chart").textContent = "Erro ao carregar a matriz.";
});
