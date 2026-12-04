import {
  COLORS,
  CONFIDENCE_LABELS,
  escapeHTML,
  fetchJSON,
  getProgramStyle,
  getTooltip,
  openCenterDossier,
  renderProgramLegend,
  renderUnverifiedBanner,
} from "./common.js";

/*
 * Células: rampa de luminosidade de um só matiz (do papel do painel ao azul frio), pela força
 * do papel do órgão. Âmbar (COLORS.person) marca apenas a célula selecionada.
 */

const SYMBOL_MAP = {
  circle: d3.symbolCircle,
  square: d3.symbolSquare,
  triangle: d3.symbolTriangle,
  diamond: d3.symbolDiamond,
};

/** Posição de cada papel na rampa (1 = mais forte). */
const ROLE_RAMP = {
  demandante: 1,
  "co-financiador": 0.72,
  parceiro: 0.5,
  "a classificar": 0.28,
};

let matrixData = null;
let groupMode = "grouped";
let selectedKey = "";

const cellKey = (c) => `${c.partner_id}|${c.center_id}`;

function roleColor(role) {
  const t = ROLE_RAMP[role] ?? ROLE_RAMP["a classificar"];
  // Os tokens são oklch: a mistura fica a cargo do CSS (d3.interpolate não lê oklch)
  return `color-mix(in oklab, ${COLORS.instrument} ${Math.round(t * 100)}%, ${COLORS.paper2})`;
}

function renderLegend() {
  const el = document.getElementById("matrix-legend");
  const roles = Object.keys(ROLE_RAMP)
    .map(
      (role) =>
        `<span class="legend-item"><span class="legend-swatch" style="background: ${roleColor(role)}"></span><span>${escapeHTML(role)}</span></span>`
    )
    .join("");
  const dashed = `repeating-linear-gradient(90deg, ${COLORS.ink2} 0 3px, ${COLORS.paper2} 3px 5px)`;
  el.innerHTML = `${roles}<span class="legend-item"><span class="legend-swatch" style="background: ${dashed}"></span><span>Tracejado: a confirmar</span></span><span class="legend-item"><span class="legend-swatch" style="background: ${COLORS.person}"></span><span>Seleção atual</span></span>`;
}

function updateDetail(cell) {
  const detail = document.getElementById("matrix-detail");
  if (!cell) return;
  const probs = (cell.problems || [])
    .map(
      (p) =>
        `<li><strong>${escapeHTML(p.label)}</strong>${p.sdg ? ` <span class="detail-meta">(ODS ${escapeHTML(String(p.sdg).replace(/;/g, ", "))})</span>` : ""}</li>`
    )
    .join("");
  const sub = (cell.sub_partners || []).length
    ? `<p><strong>Órgãos vinculados:</strong> ${escapeHTML(cell.sub_partners.join(", "))}</p>`
    : "";

  detail.innerHTML = `
    <h2>${escapeHTML(cell.partner_acronym)} e ${escapeHTML(cell.center_acronym)}</h2>
    <p class="detail-meta">${escapeHTML(cell.center_name)}</p>
    <p><strong>Papel:</strong> <span class="tag">${escapeHTML(cell.role)}</span></p>
    <p><strong>Programa:</strong> ${escapeHTML(cell.program)}${cell.call_year ? `, chamada <span class="mono">${escapeHTML(cell.call_year)}</span>` : ""}</p>
    ${sub}
    <p><strong>Confiança:</strong> ${escapeHTML(CONFIDENCE_LABELS[cell.confidence] || cell.confidence)}</p>
    <h3>Problemas públicos declarados</h3>
    <ul>${probs || "<li>Nenhum problema público associado separadamente.</li>"}</ul>
    <h3>Evidência</h3>
    <p class="detail-meta">${escapeHTML(cell.evidence || "Sem evidência registrada.")}</p>
    <div class="inline-list">
      <button type="button" class="btn-link" id="matrix-open-dossier">Abrir dossiê de ${escapeHTML(cell.center_acronym)}</button>
    </div>
  `;
  document
    .getElementById("matrix-open-dossier")
    .addEventListener("click", () => openCenterDossier(cell.center_id));
}

function drawMatrix() {
  const container = document.getElementById("matrix-chart");
  container.innerHTML = "";
  const tip = getTooltip();

  const progFilter = document.getElementById("matrix-program").value;
  const callFilter = document.getElementById("matrix-call").value;
  const minCenters = Number(document.getElementById("matrix-min-centers").value || 1);

  const rawCells =
    groupMode === "grouped" && matrixData.secretariat_groups
      ? matrixData.secretariat_groups.grouped_cells
      : matrixData.cells || [];

  const filteredCells = rawCells.filter((cell) => {
    if (progFilter) {
      if (progFilter === "CPA") {
        if (cell.program !== "CPA" && cell.program !== "CPE") return false;
      } else if (cell.program !== progFilter) {
        return false;
      }
    }
    if (callFilter && String(cell.call_year || "") !== callFilter) return false;
    return true;
  });

  // Contar centros por parceiro para filtrar e ordenar linhas
  const partnerCenters = new Map();
  for (const c of filteredCells) {
    if (!partnerCenters.has(c.partner_id)) partnerCenters.set(c.partner_id, new Set());
    partnerCenters.get(c.partner_id).add(c.center_id);
  }

  const partnerLookup = new Map();
  const basePartners =
    groupMode === "grouped" && matrixData.secretariat_groups
      ? matrixData.secretariat_groups.root_partners
      : matrixData.partners || [];
  for (const p of basePartners) partnerLookup.set(p.partner_id, p);

  const partners = [...partnerCenters.entries()]
    .filter(([, set]) => set.size >= minCenters)
    .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
    .map(([pid, set]) => {
      const info = partnerLookup.get(pid) || {};
      return {
        partner_id: pid,
        acronym: info.acronym || info.name || pid,
        name: info.name || pid,
        count: set.size,
      };
    });

  const visiblePartnerIds = new Set(partners.map((p) => p.partner_id));
  const cells = filteredCells.filter((c) => visiblePartnerIds.has(c.partner_id));

  // Ordenar centros por programa e sigla
  const centerLookup = new Map((matrixData.centers || []).map((c) => [c.center_id, c]));
  const visibleCenterIds = [...new Set(cells.map((c) => c.center_id))].sort((a, b) => {
    const ca = centerLookup.get(a) || {};
    const cb = centerLookup.get(b) || {};
    const pa = ca.program || "";
    const pb = cb.program || "";
    if (pa !== pb) return pa.localeCompare(pb);
    return (ca.acronym || a).localeCompare(cb.acronym || b);
  });
  const centers = visibleCenterIds.map((id) => centerLookup.get(id) || { center_id: id, acronym: id, program: "other" });

  document.getElementById("matrix-caption").textContent =
    `${partners.length} órgãos, ${centers.length} centros e ${cells.length} vínculos`;

  if (!partners.length || !centers.length) {
    container.innerHTML = `<p class="state-empty" role="status">Nenhum vínculo encontrado para os filtros selecionados. Tente outra chamada ou inclua órgãos com 1 centro.</p>`;
    return;
  }

  const cellW = Math.max(22, Math.min(40, Math.floor(820 / Math.max(centers.length, 1))));
  const cellH = 26;
  const margin = { top: 120, right: 20, bottom: 12, left: 176 };
  const width = margin.left + centers.length * cellW + margin.right;
  const height = margin.top + partners.length * cellH + margin.bottom;

  const svg = d3
    .select(container)
    .append("svg")
    .attr("width", width)
    .attr("height", height)
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", `Matriz de ${partners.length} órgãos por ${centers.length} centros`);

  const x = d3
    .scaleBand()
    .domain(centers.map((c) => c.center_id))
    .range([margin.left, width - margin.right])
    .padding(0.1);

  const y = d3
    .scaleBand()
    .domain(partners.map((p) => p.partner_id))
    .range([margin.top, height - margin.bottom])
    .padding(0.14);

  // Faixas alternadas, discretas
  svg
    .append("g")
    .selectAll("rect")
    .data(partners)
    .join("rect")
    .attr("x", margin.left)
    .attr("y", (d) => y(d.partner_id) - (y.step() - y.bandwidth()) / 2)
    .attr("width", width - margin.left - margin.right)
    .attr("height", y.step())
    .attr("fill", (_, i) => (i % 2 === 0 ? COLORS.paper3 : COLORS.paper2));

  // Cabeçalhos rotacionados dos centros (clicáveis para dossiê), com a forma do programa
  const colG = svg
    .append("g")
    .selectAll("g")
    .data(centers)
    .join("g")
    .attr("transform", (d) => `translate(${x(d.center_id) + x.bandwidth() / 2}, ${margin.top - 10})`)
    .attr("tabindex", 0)
    .attr("role", "button")
    .attr("aria-label", (d) => `Abrir dossiê de ${d.acronym}`)
    .style("cursor", "pointer")
    .on("click", (_, d) => openCenterDossier(d.center_id))
    .on("keydown", (event, d) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openCenterDossier(d.center_id);
      }
    });

  colG
    .append("path")
    .attr("transform", "translate(0,2)")
    .attr("d", (d) => d3.symbol().type(SYMBOL_MAP[getProgramStyle(d.program).shape] || d3.symbolCircle).size(36)())
    .attr("fill", (d) => getProgramStyle(d.program).color);

  colG
    .append("text")
    .attr("transform", "translate(3,-6) rotate(-52)")
    .attr("text-anchor", "start")
    .attr("font-size", 11)
    .attr("fill", COLORS.ink2)
    .text((d) => (d.acronym.length > 18 ? `${d.acronym.slice(0, 17)}…` : d.acronym));

  // Rótulos das secretarias e órgãos, com a contagem em algarismos tabulares
  const rowLabel = svg
    .append("g")
    .selectAll("text")
    .data(partners)
    .join("text")
    .attr("x", margin.left - 10)
    .attr("y", (d) => y(d.partner_id) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .attr("font-size", 12)
    .attr("fill", COLORS.ink2);
  rowLabel.append("title").text((d) => d.name);
  rowLabel.append("tspan").text((d) => (d.acronym.length > 16 ? `${d.acronym.slice(0, 15)}…` : d.acronym));
  rowLabel
    .append("tspan")
    .attr("class", "value-label")
    .attr("dx", 6)
    .attr("fill", COLORS.muted)
    .text((d) => d.count);

  // Células preenchidas
  const restStroke = (d) => (d.confidence === "confirmed" ? "none" : COLORS.ink2);
  const cellRects = svg
    .append("g")
    .selectAll("rect")
    .data(cells)
    .join("rect")
    .attr("x", (d) => x(d.center_id))
    .attr("y", (d) => y(d.partner_id))
    .attr("width", x.bandwidth())
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .style("fill", (d) => roleColor(d.role))
    .attr("tabindex", 0)
    .attr("role", "button")
    .attr("aria-label", (d) => `${d.partner_acronym} e ${d.center_acronym}, papel ${d.role}`)
    .style("cursor", "pointer")
    .on("mousemove", (event, d) => {
      tip.show(
        `<strong>${escapeHTML(d.partner_acronym)} e ${escapeHTML(d.center_acronym)}</strong><br/>Papel: ${escapeHTML(d.role)}`,
        event
      );
    })
    .on("mouseleave", () => tip.hide())
    .on("click", (_, d) => select(d))
    .on("keydown", (event, d) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select(d);
      }
    });

  function paintSelection() {
    cellRects
      .attr("stroke", (d) => (cellKey(d) === selectedKey ? COLORS.person : restStroke(d)))
      .attr("stroke-width", (d) => (cellKey(d) === selectedKey ? 2.5 : 1))
      .attr("stroke-dasharray", (d) => (cellKey(d) === selectedKey || d.confidence === "confirmed" ? null : "2 2"));
  }

  function select(d) {
    selectedKey = cellKey(d);
    paintSelection();
    updateDetail(d);
  }

  const keep = cells.find((c) => cellKey(c) === selectedKey);
  if (keep || cells.length) select(keep || cells[0]);
}

async function init() {
  renderLegend();
  renderProgramLegend(document.getElementById("program-legend"));
  const [summary, matrix] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/matrix.json"),
  ]);
  matrixData = matrix;
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);

  document.querySelectorAll(".segmented button").forEach((btn) => {
    btn.addEventListener("click", () => {
      groupMode = btn.dataset.group;
      document.querySelectorAll(".segmented button").forEach((b) => {
        b.setAttribute("aria-pressed", String(b === btn));
      });
      drawMatrix();
    });
  });

  for (const id of ["matrix-program", "matrix-call", "matrix-min-centers"]) {
    document.getElementById(id).addEventListener("change", drawMatrix);
  }
  drawMatrix();
}

init().catch((err) => {
  console.error(err);
  document.getElementById("matrix-chart").innerHTML =
    `<p class="state-error" role="alert">Não foi possível carregar a matriz (${escapeHTML(err.message || err)}). Recarregue a página ou confira se data/matrix.json foi gerado.</p>`;
});
