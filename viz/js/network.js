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

const NIPE_IDS = new Set(["cp2b", "cep", "cepil", "cpplei", "cpten"]);

let currentMode = "potential";
let currentFocus = "all";
let currentThreshold = 0.25;
let networkData = null;

function setModeCaption(mode, nodes, edges) {
  const el = document.getElementById("network-caption");
  if (!el) return;
  if (mode === "potential") {
    el.textContent = `${nodes.length} centros · ${edges.length} conexões potenciais visíveis`;
  } else if (mode === "real") {
    el.textContent = `${nodes.length} centros · ${edges.length} conexões reais observadas`;
  } else {
    const priority = edges.filter((e) => String(e.is_priority_gap).toLowerCase() === "true").length;
    el.textContent = `${nodes.length} centros · ${edges.length} pares com lacuna (${priority} prioritários)`;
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

function filterGraph(mode, focus, threshold) {
  const allNodes = networkData.nodes || [];
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  const rawEdges = networkData[mode] || [];
  const scoreKey = mode === "gap" ? "gap_score" : "weight";

  const effectiveThreshold = mode === "real" ? Math.min(threshold, 0.25) : threshold;

  let filteredEdges = rawEdges.filter((e) => Number(e[scoreKey]) >= effectiveThreshold);

  if (focus === "nipe") {
    filteredEdges = filteredEdges.filter((e) => NIPE_IDS.has(e.source) || NIPE_IDS.has(e.target));
    const involvedIds = new Set(NIPE_IDS);
    for (const e of filteredEdges) {
      involvedIds.add(e.source);
      involvedIds.add(e.target);
    }
    const nodes = allNodes.filter((n) => involvedIds.has(n.id)).map((n) => ({ ...n }));
    return { nodes, edges: filteredEdges.map((e) => ({ ...e })) };
  }

  if (focus !== "all") {
    const allowedPrograms = focus === "CPA" ? new Set(["CPA", "CPE"]) : new Set([focus]);
    filteredEdges = filteredEdges.filter((e) => {
      const s = nodeById.get(e.source);
      const t = nodeById.get(e.target);
      return s && t && allowedPrograms.has(s.program) && allowedPrograms.has(t.program);
    });
  }

  // Limita para manter a simulação interativa no navegador
  if (filteredEdges.length > 350) {
    filteredEdges = [...filteredEdges]
      .sort((a, b) => Number(b[scoreKey]) - Number(a[scoreKey]))
      .slice(0, 350);
  }

  const connectedIds = new Set();
  for (const e of filteredEdges) {
    connectedIds.add(e.source);
    connectedIds.add(e.target);
  }

  const nodes = allNodes
    .filter((n) => (connectedIds.size > 0 ? connectedIds.has(n.id) : true))
    .map((n) => ({ ...n }));

  return { nodes, edges: filteredEdges.map((e) => ({ ...e })) };
}

function renderGraph() {
  const container = document.getElementById("network-chart");
  container.innerHTML = "";

  const { nodes, edges } = filterGraph(currentMode, currentFocus, currentThreshold);
  setModeCaption(currentMode, nodes, edges);

  const width = 720;
  const height = 460;
  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%");

  const zoomLayer = svg.append("g");
  svg.call(
    d3
      .zoom()
      .scaleExtent([0.4, 4])
      .on("zoom", (event) => zoomLayer.attr("transform", event.transform))
  );

  if (edges.length === 0) {
    svg
      .append("text")
      .attr("x", width / 2)
      .attr("y", 36)
      .attr("text-anchor", "middle")
      .attr("font-size", 14)
      .attr("fill", "#5a5a56")
      .text("Nenhuma aresta para o recorte e limiar selecionados.");
  }

  const sim = d3
    .forceSimulation(nodes)
    .force(
      "link",
      d3
        .forceLink(edges)
        .id((d) => d.id)
        .distance(nodes.length > 30 ? 95 : 150)
    )
    .force("charge", d3.forceManyBody().strength(nodes.length > 30 ? -180 : -360))
    .force("center", d3.forceCenter(width / 2, height / 2));

  const link = zoomLayer
    .append("g")
    .selectAll("line")
    .data(edges)
    .join("line")
    .attr("stroke", (d) => {
      if (currentMode === "gap") {
        return String(d.is_priority_gap).toLowerCase() === "true" ? "#D55E00" : "#b8b6ae";
      }
      if (currentMode === "real") return "#009E73";
      return "#0072B2";
    })
    .attr("stroke-dasharray", (d) =>
      currentMode === "gap" && String(d.is_priority_gap).toLowerCase() === "true" ? "5 3" : null
    )
    .attr("stroke-width", (d) => {
      const val = Number(currentMode === "gap" ? d.gap_score : d.weight) || 0.1;
      return Math.max(1.2, Math.min(6, val * 7));
    })
    .attr("stroke-opacity", 0.68)
    .style("cursor", "pointer")
    .on("click", (_, d) => showEdgeDetail(d, currentMode));

  const node = zoomLayer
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
      const size = NIPE_IDS.has(d.id) ? 320 : nodes.length > 40 ? 150 : 260;
      return d3.symbol().type(SYMBOL_MAP[style.shape] || d3.symbolCircle).size(size)();
    })
    .attr("fill", (d) => getProgramStyle(d.program).color)
    .attr("stroke", (d) => (NIPE_IDS.has(d.id) ? "#1a1a1a" : "#ffffff"))
    .attr("stroke-width", (d) => (NIPE_IDS.has(d.id) ? 2 : 1.5));

  node
    .append("text")
    .attr("x", 12)
    .attr("y", 4)
    .attr("font-size", nodes.length > 40 ? 11 : 13)
    .attr("font-weight", (d) => (NIPE_IDS.has(d.id) ? 700 : 500))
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
      renderGraph();
    });
  });

  document.getElementById("network-focus").addEventListener("change", (e) => {
    currentFocus = e.target.value;
    renderGraph();
  });

  document.getElementById("network-threshold").addEventListener("change", (e) => {
    currentThreshold = Number(e.target.value);
    renderGraph();
  });

  renderGraph();
}

init().catch((err) => {
  console.error(err);
  document.getElementById("network-chart").textContent = "Erro ao carregar a rede.";
});
