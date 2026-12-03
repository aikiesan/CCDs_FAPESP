import {
  CONFIDENCE_LABELS,
  escapeHTML,
  fetchJSON,
  getProgramStyle,
  renderProgramLegend,
  renderUnverifiedBanner,
} from "./common.js";

const SYMBOL_MAP = {
  circle: d3.symbolCircle,
  square: d3.symbolSquare,
  triangle: d3.symbolTriangle,
  diamond: d3.symbolDiamond,
};

let currentMode = "potential";
let networkData = null;

function setModeCaption(mode, edges) {
  const el = document.getElementById("network-caption");
  if (!el) return;
  if (mode === "potential") {
    el.textContent = `${edges.length} conexões potenciais (temas, territórios e parceiros)`;
  } else if (mode === "real") {
    el.textContent = `${edges.length} conexões reais registradas (coautorias, pessoas ou projetos)`;
  } else {
    const priority = edges.filter((e) => String(e.is_priority_gap).toLowerCase() === "true").length;
    el.textContent = `${edges.length} pares com lacuna (${priority} prioritários destacados em laranja)`;
  }
}

function showEdgeDetail(edge, mode) {
  const detail = document.getElementById("network-detail");
  const s = edge.source.acronym || edge.source.id || edge.source;
  const t = edge.target.acronym || edge.target.id || edge.target;

  if (mode === "real") {
    detail.innerHTML = `
      <h2>${escapeHTML(s)} — ${escapeHTML(t)}</h2>
      <p><strong>Peso real:</strong> <span class="mono">${Number(edge.weight).toFixed(3)}</span></p>
      <p><strong>Coautorias:</strong> ${escapeHTML(edge.coauthored_outputs)}</p>
      <p><strong>Pessoas em comum:</strong> ${escapeHTML(edge.shared_people)}</p>
      <p><strong>Projetos conjuntos:</strong> ${escapeHTML(edge.joint_projects)}</p>
    `;
    return;
  }

  const scoreLabel = mode === "gap" ? "Escore de lacuna" : "Sinergia potencial";
  const scoreValue = mode === "gap" ? edge.gap_score : edge.weight;
  detail.innerHTML = `
    <h2>${escapeHTML(s)} — ${escapeHTML(t)}</h2>
    <p><strong>${scoreLabel}:</strong> <span class="mono">${Number(scoreValue).toFixed(3)}</span></p>
    <p><strong>Temas em comum:</strong> ${escapeHTML(edge.shared_themes || "nenhum")}</p>
    <p><strong>Municípios em comum:</strong> ${escapeHTML(edge.shared_municipalities || "nenhum")}</p>
    <p><strong>Parceiros em comum:</strong> ${escapeHTML(edge.shared_partners || "nenhum")}</p>
  `;
}

function showNodeDetail(node) {
  const detail = document.getElementById("network-detail");
  detail.innerHTML = `
    <h2>${escapeHTML(node.acronym)}</h2>
    <p>${escapeHTML(node.name)}</p>
    <p><strong>Programa:</strong> ${escapeHTML(node.program)}</p>
    <p><strong>Sede:</strong> ${escapeHTML([node.host_institution, node.host_unit].filter(Boolean).join(" / "))}</p>
    <p><strong>Confiança:</strong> ${escapeHTML(CONFIDENCE_LABELS[node.confidence] || node.confidence)}</p>
  `;
}

function renderGraph(mode) {
  const container = document.getElementById("network-chart");
  container.innerHTML = "";

  const nodes = (networkData.nodes || []).map((n) => ({ ...n }));
  const rawEdges = networkData[mode] || [];
  const edges = rawEdges.map((e) => ({ ...e }));

  setModeCaption(mode, edges);

  const width = 680;
  const height = 430;
  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%");

  if (mode === "real" && edges.length === 0) {
    svg
      .append("text")
      .attr("x", width / 2)
      .attr("y", 36)
      .attr("text-anchor", "middle")
      .attr("font-size", 14)
      .attr("fill", "#5a5a56")
      .text("Nenhuma colaboração real registrada ainda (colete publicações ou pessoas).");
  }

  const sim = d3
    .forceSimulation(nodes)
    .force(
      "link",
      d3
        .forceLink(edges)
        .id((d) => d.id)
        .distance(170)
    )
    .force("charge", d3.forceManyBody().strength(-420))
    .force("center", d3.forceCenter(width / 2, height / 2 + 12));

  const link = svg
    .append("g")
    .selectAll("line")
    .data(edges)
    .join("line")
    .attr("stroke", (d) => {
      if (mode === "gap") {
        return String(d.is_priority_gap).toLowerCase() === "true" ? "#D55E00" : "#b8b6ae";
      }
      if (mode === "real") return "#009E73";
      return "#0072B2";
    })
    .attr("stroke-dasharray", (d) =>
      mode === "gap" && String(d.is_priority_gap).toLowerCase() === "true" ? "6 4" : null
    )
    .attr("stroke-width", (d) => {
      const val = Number(mode === "gap" ? d.gap_score : d.weight) || 0.1;
      return Math.max(1.5, val * 8);
    })
    .attr("stroke-opacity", 0.78)
    .style("cursor", "pointer")
    .on("click", (_, d) => showEdgeDetail(d, mode));

  const node = svg
    .append("g")
    .selectAll("g")
    .data(nodes)
    .join("g")
    .style("cursor", "pointer")
    .on("click", (_, d) => showNodeDetail(d))
    .call(
      d3
        .drag()
        .on("start", (event, d) => {
          if (!event.active) sim.alphaTarget(0.3).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on("drag", (event, d) => {
          d.fx = event.x;
          d.fy = event.y;
        })
        .on("end", (event, d) => {
          if (!event.active) sim.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        })
    );

  node
    .append("path")
    .attr("d", (d) => {
      const style = getProgramStyle(d.program);
      return d3.symbol().type(SYMBOL_MAP[style.shape] || d3.symbolCircle).size(340)();
    })
    .attr("fill", (d) => getProgramStyle(d.program).color)
    .attr("stroke", "#ffffff")
    .attr("stroke-width", 2);

  node
    .append("text")
    .attr("x", 16)
    .attr("y", 5)
    .attr("font-size", 14)
    .attr("font-weight", 700)
    .attr("fill", "#1a1a1a")
    .text((d) => d.acronym);

  sim.on("tick", () => {
    link
      .attr("x1", (d) => d.source.x)
      .attr("y1", (d) => d.source.y)
      .attr("x2", (d) => d.target.x)
      .attr("y2", (d) => d.target.y);
    node.attr("transform", (d) => `translate(${d.x}, ${d.y})`);
  });
}

async function init() {
  renderProgramLegend(document.getElementById("program-legend"));
  const [summary, net] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/network.json"),
  ]);
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  networkData = net;

  document.querySelectorAll(".segmented button").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentMode = btn.dataset.mode;
      document.querySelectorAll(".segmented button").forEach((b) => {
        b.setAttribute("aria-pressed", String(b === btn));
      });
      renderGraph(currentMode);
    });
  });

  renderGraph(currentMode);
}

init().catch((err) => {
  console.error(err);
  document.getElementById("network-chart").textContent = "Erro ao carregar a rede.";
});
