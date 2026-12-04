import {
  COLORS,
  CONFIDENCE_LABELS,
  NIPE_CENTER_IDS,
  escapeHTML,
  fetchJSON,
  formatInt,
  formatScore,
  getProgramStyle,
  getTooltip,
  openCenterDossier,
  renderProgramLegend,
  renderUnverifiedBanner,
} from "./common.js";

/*
 * Cor com significado: âmbar (COLORS.person) = rede real (pesquisadores em comum) e a seleção
 * atual; azul frio (COLORS.instrument) = medidas calculadas (sinergia potencial e lacunas).
 * Nós: rampa de luminosidade do azul por programa, forma distinta por programa.
 */

const SYMBOL_MAP = {
  circle: d3.symbolCircle,
  square: d3.symbolSquare,
  triangle: d3.symbolTriangle,
  diamond: d3.symbolDiamond,
};

const MODE_TITLES = {
  potential: "Rede potencial",
  real: "Rede real",
  gap: "Lacunas de colaboração",
  quadrant: "Quadrante potencial contra real",
};

let currentMode = "potential";
let currentFocus = "all";
let currentThreshold = 0.25;
let egoCenterId = "";
let networkData = null;
let nodeById = new Map();
/** Enquadramento da visualização atual (refeito pelo botão Reenquadrar). */
let refitView = null;

const isPriority = (e) => String(e.is_priority_gap).toLowerCase() === "true";
const isNipeEdge = (e) => NIPE_CENTER_IDS.has(e.source) || NIPE_CENTER_IDS.has(e.target);
const endId = (end) => (end && typeof end === "object" ? end.id : end);
const pairLabel = (a, b) => `${escapeHTML(a)} e ${escapeHTML(b)}`;

function legendItem(color, text, { dashed = false } = {}) {
  const fill = dashed
    ? `repeating-linear-gradient(90deg, ${color} 0 4px, ${COLORS.paper2} 4px 7px)`
    : color;
  return `<span class="legend-item"><span class="legend-swatch" style="background: ${fill}"></span><span>${escapeHTML(text)}</span></span>`;
}

function renderEdgeLegend(mode) {
  const el = document.getElementById("network-edge-legend");
  if (!el) return;
  const items = [];
  if (mode === "potential") {
    items.push(legendItem(COLORS.instrument, "Sinergia calculada"));
  } else if (mode === "real") {
    items.push(legendItem(COLORS.person, "Pesquisadores em comum"));
  } else if (mode === "gap") {
    items.push(legendItem(COLORS.instrument, "Lacuna prioritária", { dashed: true }));
    items.push(legendItem(COLORS.rule2, "Outras lacunas"));
  } else {
    items.push(legendItem(COLORS.instrument, "Lacuna prioritária"));
    items.push(legendItem(COLORS.person, "Real acima de 0,25"));
    items.push(legendItem(COLORS.mark, "Demais pares"));
    items.push(legendItem(COLORS.ink, "Contorno: par NIPE"));
  }
  if (mode !== "quadrant") items.push(legendItem(COLORS.person, "Seleção atual"));
  el.innerHTML = items.join("");
}

function setModeCaption(mode, nodes, edges) {
  const el = document.getElementById("network-caption");
  if (!el) return;
  if (mode === "quadrant") {
    el.textContent = `${formatInt(edges.length)} pares exibidos (horizontal: potencial; vertical: real)`;
  } else if (mode === "potential") {
    el.textContent = `${formatInt(nodes.length)} centros e ${formatInt(edges.length)} conexões potenciais`;
  } else if (mode === "real") {
    el.textContent = `${formatInt(nodes.length)} centros e ${formatInt(edges.length)} conexões reais`;
  } else {
    const priority = edges.filter(isPriority).length;
    el.textContent = `${formatInt(nodes.length)} centros e ${formatInt(edges.length)} lacunas (${formatInt(priority)} prioritárias)`;
  }
}

function kv(label, valueHTML) {
  return `<p><strong>${label}:</strong> ${valueHTML}</p>`;
}

const num = (v) => `<span class="mono">${v}</span>`;

function showEdgeDetail(edge, mode) {
  const detail = document.getElementById("network-detail");
  const sid = endId(edge.source);
  const tid = endId(edge.target);
  const s = edge.source.acronym || nodeById.get(sid)?.acronym || sid;
  const t = edge.target.acronym || nodeById.get(tid)?.acronym || tid;

  const jumpBtns = `
    <div class="inline-list">
      <button type="button" class="clickable-chip" data-dossier="${escapeHTML(sid)}">Dossiê de ${escapeHTML(s)}</button>
      <button type="button" class="clickable-chip" data-dossier="${escapeHTML(tid)}">Dossiê de ${escapeHTML(t)}</button>
    </div>`;

  let body;
  if (mode === "real") {
    body = [
      kv("Peso real", num(formatScore(edge.weight))),
      kv("Pesquisadores em comum", num(formatInt(edge.shared_people))),
      kv("Coautorias", num(formatInt(edge.coauthored_outputs))),
      kv("Projetos conjuntos", num(formatInt(edge.joint_projects))),
    ];
  } else if (mode === "quadrant") {
    body = [
      kv("Sinergia potencial", num(formatScore(edge.potential_weight))),
      kv("Colaboração real", num(formatScore(edge.real_weight))),
      kv("Escore de lacuna", num(formatScore(edge.gap_score))),
      kv("Temas em comum", escapeHTML(edge.shared_themes || "nenhum")),
      kv("Parceiros em comum", escapeHTML(edge.shared_partners || "nenhum")),
    ];
  } else {
    const scoreLabel = mode === "gap" ? "Escore de lacuna" : "Sinergia potencial";
    const scoreValue = mode === "gap" ? edge.gap_score : edge.weight;
    body = [
      kv(scoreLabel, num(formatScore(scoreValue))),
      kv("Temas em comum", escapeHTML(edge.shared_themes || "nenhum")),
      kv("Municípios em comum", escapeHTML(edge.shared_municipalities || "nenhum")),
      kv("Parceiros em comum", escapeHTML(edge.shared_partners || "nenhum")),
    ];
  }

  detail.innerHTML = `<h2>${pairLabel(s, t)}</h2>${body.join("")}${jumpBtns}`;
  detail.querySelectorAll("[data-dossier]").forEach((btn) => {
    btn.addEventListener("click", () => openCenterDossier(btn.getAttribute("data-dossier")));
  });
}

function showNodeDetail(node) {
  const detail = document.getElementById("network-detail");
  detail.innerHTML = `
    <h2>${escapeHTML(node.acronym)}</h2>
    <p>${escapeHTML(node.name)}</p>
    ${kv("Programa", escapeHTML(node.program))}
    ${kv("Sede", escapeHTML([node.host_institution, node.host_unit].filter(Boolean).join(", ") || "Não informada"))}
    ${kv("Pesquisadores na BV", num(formatInt(node.total_researchers || 0)))}
    ${kv("Conexões reais", num(formatInt(node.real_degree || 0)))}
    ${kv("Confiança", escapeHTML(CONFIDENCE_LABELS[node.confidence] || node.confidence))}
    <div class="inline-list">
      <button type="button" class="btn-link" id="net-open-dossier">Abrir dossiê completo</button>
      <button type="button" class="clickable-chip" id="net-focus-ego">Focar ego-rede</button>
    </div>
  `;
  document.getElementById("net-open-dossier").addEventListener("click", () => openCenterDossier(node.id));
  document.getElementById("net-focus-ego").addEventListener("click", () => {
    egoCenterId = node.id;
    document.getElementById("network-center-search").value = node.acronym;
    renderCurrentView();
  });
}

function filterEdgesFor(mode) {
  const allNodes = networkData.nodes || [];
  const sourceList = mode === "quadrant" ? networkData.gap || [] : networkData[mode] || [];
  const scoreKey = mode === "gap" || mode === "quadrant" ? "gap_score" : "weight";
  const effectiveThreshold =
    mode === "real" ? Math.min(currentThreshold, 0.25) : mode === "quadrant" ? 0 : currentThreshold;

  let filteredEdges = sourceList.filter((e) => {
    const val = mode === "quadrant" ? Number(e.potential_weight) : Number(e[scoreKey]);
    return val >= effectiveThreshold;
  });

  if (egoCenterId) {
    filteredEdges = filteredEdges.filter((e) => e.source === egoCenterId || e.target === egoCenterId);
    const ids = new Set([egoCenterId]);
    for (const e of filteredEdges) {
      ids.add(e.source);
      ids.add(e.target);
    }
    const nodes = allNodes.filter((n) => ids.has(n.id)).map((n) => ({ ...n }));
    return { nodes, edges: filteredEdges.map((e) => ({ ...e })) };
  }

  if (currentFocus === "nipe") {
    filteredEdges = filteredEdges.filter((e) => NIPE_CENTER_IDS.has(e.source) || NIPE_CENTER_IDS.has(e.target));
    const ids = new Set(NIPE_CENTER_IDS);
    for (const e of filteredEdges) {
      ids.add(e.source);
      ids.add(e.target);
    }
    const nodes = allNodes.filter((n) => ids.has(n.id)).map((n) => ({ ...n }));
    return { nodes, edges: filteredEdges.map((e) => ({ ...e })) };
  }

  if (currentFocus !== "all") {
    const allowedPrograms = currentFocus === "CPA" ? new Set(["CPA", "CPE"]) : new Set([currentFocus]);
    filteredEdges = filteredEdges.filter((e) => {
      const s = nodeById.get(e.source);
      const t = nodeById.get(e.target);
      return s && t && allowedPrograms.has(s.program) && allowedPrograms.has(t.program);
    });
  }

  const cap = mode === "quadrant" ? 1200 : 320;
  if (filteredEdges.length > cap) {
    filteredEdges = [...filteredEdges]
      .sort((a, b) => Number(b[scoreKey]) - Number(a[scoreKey]))
      .slice(0, cap);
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

/** Tamanho do quadro: largura real do contêiner, altura proporcional e limitada. */
function frameSize(container, ratio = 0.66, maxH = 640) {
  const width = Math.max(320, Math.round(container.clientWidth || 760));
  const height = Math.round(Math.max(380, Math.min(maxH, width * ratio)));
  return { width, height };
}

function renderEmpty(container, text) {
  container.innerHTML = `<p class="state-empty" role="status">${escapeHTML(text)}</p>`;
}

function renderQuadrant(container) {
  const { nodes, edges } = filterEdgesFor("quadrant");
  setModeCaption("quadrant", nodes, edges);
  refitView = null;
  if (!edges.length) {
    renderEmpty(container, "Nenhum par para o recorte selecionado.");
    return;
  }
  const tip = getTooltip();

  const { width, height } = frameSize(container, 0.6, 560);
  const margin = { top: 20, right: 20, bottom: 52, left: 60 };

  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Dispersão dos pares de centros: sinergia potencial contra colaboração real");

  const x = d3
    .scaleLinear()
    .domain([0, Math.max(0.8, d3.max(edges, (d) => Number(d.potential_weight)) || 0.8)])
    .nice()
    .range([margin.left, width - margin.right]);

  const y = d3.scaleLinear().domain([0, 1]).range([height - margin.bottom, margin.top]);

  // Zona de lacuna prioritária (potencial >= 0,25 e real <= 0,25): medida calculada, tom frio
  svg
    .append("rect")
    .attr("x", x(0.25))
    .attr("y", y(0.25))
    .attr("width", Math.max(0, width - margin.right - x(0.25)))
    .attr("height", y(0) - y(0.25))
    .attr("fill", COLORS.coolSoft);

  svg
    .append("text")
    .attr("x", width - margin.right - 8)
    .attr("y", y(0.25) + 18)
    .attr("text-anchor", "end")
    .attr("fill", COLORS.instrument)
    .text("Lacuna prioritária: alto potencial, pouca colaboração real");

  for (const [x1, x2, y1, y2] of [
    [x(0.25), x(0.25), margin.top, height - margin.bottom],
    [margin.left, width - margin.right, y(0.25), y(0.25)],
  ]) {
    svg
      .append("line")
      .attr("x1", x1)
      .attr("x2", x2)
      .attr("y1", y1)
      .attr("y2", y2)
      .attr("stroke", COLORS.rule2)
      .attr("stroke-dasharray", "4 4");
  }

  const fmtTick = (v) => formatScore(v, 1);
  svg
    .append("g")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(6).tickFormat(fmtTick));

  svg
    .append("g")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(5).tickFormat(fmtTick));

  svg
    .append("text")
    .attr("x", (margin.left + width - margin.right) / 2)
    .attr("y", height - 12)
    .attr("text-anchor", "middle")
    .attr("fill", COLORS.ink2)
    .text("Sinergia potencial (temas, territórios e parceiros)");

  svg
    .append("text")
    .attr("transform", "rotate(-90)")
    .attr("x", -(margin.top + height - margin.bottom) / 2)
    .attr("y", 16)
    .attr("text-anchor", "middle")
    .attr("fill", COLORS.ink2)
    .text("Colaboração real observada");

  const pointColor = (d) =>
    isPriority(d) ? COLORS.instrument : Number(d.real_weight) > 0.25 ? COLORS.person : COLORS.mark;
  const restStroke = (d) => (isNipeEdge(d) ? COLORS.ink : COLORS.paper2);
  const restWidth = (d) => (isNipeEdge(d) ? 1.4 : 0.8);
  const restR = (d) => (isNipeEdge(d) ? 5.5 : 4);

  const points = svg
    .append("g")
    .selectAll("circle")
    .data([...edges].sort((a, b) => Number(isNipeEdge(a)) - Number(isNipeEdge(b))))
    .join("circle")
    .attr("cx", (d) => x(Number(d.potential_weight)))
    .attr("cy", (d) => y(Number(d.real_weight)))
    .attr("r", restR)
    .attr("fill", pointColor)
    .attr("fill-opacity", 0.78)
    .attr("stroke", restStroke)
    .attr("stroke-width", restWidth)
    .style("cursor", "pointer")
    .on("mousemove", (event, d) => {
      const sa = nodeById.get(d.source)?.acronym || d.source;
      const ta = nodeById.get(d.target)?.acronym || d.target;
      tip.show(
        `<strong>${pairLabel(sa, ta)}</strong><br/>Potencial ${num(formatScore(d.potential_weight))}, real ${num(formatScore(d.real_weight))}, lacuna ${num(formatScore(d.gap_score))}`,
        event
      );
    })
    .on("mouseleave", () => tip.hide())
    .on("click", function (_, d) {
      points.attr("stroke", restStroke).attr("stroke-width", restWidth).attr("r", restR);
      d3.select(this).attr("stroke", COLORS.person).attr("stroke-width", 2.5).attr("r", 7).raise();
      showEdgeDetail(d, "quadrant");
    });
}

function renderForceGraph(container) {
  const { nodes, edges } = filterEdgesFor(currentMode);
  setModeCaption(currentMode, nodes, edges);
  refitView = null;
  if (edges.length === 0) {
    renderEmpty(
      container,
      egoCenterId
        ? "Este centro não tem arestas acima do peso mínimo neste modo. Reduza o peso mínimo ou troque de modo."
        : "Nenhuma aresta para este recorte com o peso mínimo atual. Reduza o peso mínimo para ver mais pares."
    );
    return;
  }
  const tip = getTooltip();
  const { width, height } = frameSize(container);

  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", `${MODE_TITLES[currentMode]}: ${nodes.length} centros e ${edges.length} arestas`);

  const zoomLayer = svg.append("g");
  const zoom = d3
    .zoom()
    .scaleExtent([0.1, 6])
    .on("zoom", (event) => zoomLayer.attr("transform", event.transform));
  svg.call(zoom).on("dblclick.zoom", null);

  const dense = nodes.length > 30;
  const sim = d3
    .forceSimulation(nodes)
    .force(
      "link",
      d3
        .forceLink(edges)
        .id((d) => d.id)
        .distance(dense ? 70 : 120)
    )
    .force("charge", d3.forceManyBody().strength(dense ? -150 : -320))
    .force("center", d3.forceCenter(width / 2, height / 2))
    // Puxões fracos mantêm componentes desconexos perto do centro, na proporção do quadro
    .force("x", d3.forceX(width / 2).strength(0.05))
    .force("y", d3.forceY(height / 2).strength(0.05 * (width / height)))
    .force("collide", d3.forceCollide(dense ? 9 : 14))
    .stop();

  // Assenta o layout antes de desenhar: o grafo não desliza para fora do quadro
  const ticks = Math.ceil(Math.log(sim.alphaMin()) / Math.log(1 - sim.alphaDecay()));
  for (let i = 0; i < ticks; i += 1) sim.tick();

  const isHighlighted = (d) => d.id === egoCenterId || NIPE_CENTER_IDS.has(d.id);
  const edgeValue = (d) => Number(currentMode === "gap" ? d.gap_score : d.weight) || 0.1;
  const edgeWidth = (d) => Math.max(1, Math.min(6, edgeValue(d) * 7));
  const baseStroke = (d) => {
    if (currentMode === "gap") return isPriority(d) ? COLORS.instrument : COLORS.rule2;
    if (currentMode === "real") return COLORS.person;
    return COLORS.instrument;
  };
  const baseOpacity = (d) => (currentMode === "gap" && !isPriority(d) ? 0.9 : 0.55);

  const link = zoomLayer
    .append("g")
    .selectAll("line")
    .data(edges)
    .join("line")
    .attr("stroke-dasharray", (d) => (currentMode === "gap" && isPriority(d) ? "5 3" : null))
    .attr("stroke-linecap", "round")
    .style("cursor", "pointer")
    .on("mousemove", (event, d) => {
      const sa = d.source.acronym || d.source.id || d.source;
      const ta = d.target.acronym || d.target.id || d.target;
      const val = currentMode === "gap" ? d.gap_score : d.weight;
      tip.show(`<strong>${pairLabel(sa, ta)}</strong><br/>Peso ${num(formatScore(val))}`, event);
    })
    .on("mouseleave", () => tip.hide())
    .on("click", (event, d) => {
      event.stopPropagation();
      selectEdge(d);
      showEdgeDetail(d, currentMode);
    });

  const node = zoomLayer
    .append("g")
    .selectAll("g")
    .data(nodes)
    .join("g")
    .style("cursor", "pointer")
    .on("click", (event, d) => {
      event.stopPropagation();
      selectNode(d);
      showNodeDetail(d);
    })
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

  const shapes = node
    .append("path")
    .attr("d", (d) => {
      const style = getProgramStyle(d.program);
      const size = isHighlighted(d) ? 300 : nodes.length > 40 ? 120 : 220;
      return d3.symbol().type(SYMBOL_MAP[style.shape] || d3.symbolCircle).size(size)();
    })
    .attr("fill", (d) => getProgramStyle(d.program).color);

  const labels = node
    .append("text")
    .attr("x", 10)
    .attr("y", 4)
    .attr("font-size", nodes.length > 45 ? 10.5 : 12)
    .attr("font-weight", (d) => (isHighlighted(d) ? 500 : 400))
    .attr("paint-order", "stroke")
    .attr("stroke", COLORS.paper2)
    .attr("stroke-width", 3)
    .attr("stroke-linejoin", "round")
    .text((d) => d.acronym);

  const paintNodes = (selectedId = "") => {
    const picked = (d) => d.id === selectedId || d.id === egoCenterId;
    shapes
      .attr("stroke", (d) => (picked(d) ? COLORS.person : NIPE_CENTER_IDS.has(d.id) ? COLORS.ink : COLORS.paper2))
      .attr("stroke-width", (d) => (picked(d) || isHighlighted(d) ? 2.2 : 1.2));
    labels.attr("fill", (d) => (picked(d) ? COLORS.personText : isHighlighted(d) ? COLORS.ink : COLORS.ink2));
  };

  const resetEdges = () => {
    link.attr("stroke", baseStroke).attr("stroke-opacity", baseOpacity).attr("stroke-width", edgeWidth);
  };

  function selectNode(n) {
    paintNodes(n.id);
    resetEdges();
    const touches = (d) => d.source.id === n.id || d.target.id === n.id;
    link.attr("stroke-opacity", (d) => (touches(d) ? 0.95 : 0.12));
  }

  function selectEdge(e) {
    paintNodes();
    resetEdges();
    link.attr("stroke-opacity", (d) => (d === e ? 1 : 0.15));
    link
      .filter((d) => d === e)
      .attr("stroke", COLORS.person)
      .attr("stroke-width", (d) => Math.max(2.5, Math.min(7, edgeValue(d) * 8)))
      .raise();
  }

  svg.on("click", () => {
    paintNodes();
    resetEdges();
  });

  const draw = () => {
    link
      .attr("x1", (d) => d.source.x)
      .attr("y1", (d) => d.source.y)
      .attr("x2", (d) => d.target.x)
      .attr("y2", (d) => d.target.y);
    node.attr("transform", (d) => `translate(${d.x}, ${d.y})`);
  };
  sim.on("tick", draw);
  draw();
  resetEdges();
  paintNodes();

  // Enquadra a caixa dos nós (com rótulos) no quadro, com respiro; zoom e arraste seguem ativos
  const fit = (animate = false) => {
    const box = zoomLayer.node().getBBox();
    if (!box.width && !box.height) return;
    const pad = 28;
    const k = Math.min(
      2.4,
      (width - pad * 2) / Math.max(box.width, 1),
      (height - pad * 2) / Math.max(box.height, 1)
    );
    const t = d3.zoomIdentity
      .translate(width / 2 - k * (box.x + box.width / 2), height / 2 - k * (box.y + box.height / 2))
      .scale(k);
    (animate ? svg.transition().duration(320) : svg).call(zoom.transform, t);
  };
  fit();
  refitView = () => fit(true);
}

function renderCurrentView() {
  const container = document.getElementById("network-chart");
  container.innerHTML = "";
  document.getElementById("network-figure-title").textContent = MODE_TITLES[currentMode];
  renderEdgeLegend(currentMode);
  if (currentMode === "quadrant") {
    renderQuadrant(container);
  } else {
    renderForceGraph(container);
  }
  document.getElementById("network-refit").hidden = !refitView;
}

async function init() {
  renderProgramLegend(document.getElementById("program-legend"));
  const [summary, net] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/network.json"),
  ]);
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  networkData = net;
  nodeById = new Map((net.nodes || []).map((n) => [n.id, n]));

  const datalist = document.getElementById("network-centers-datalist");
  for (const n of [...(net.nodes || [])].sort((a, b) => a.acronym.localeCompare(b.acronym))) {
    datalist.insertAdjacentHTML("beforeend", `<option value="${escapeHTML(n.acronym)}">${escapeHTML(n.name)}</option>`);
  }

  // Deep link ?center=<id>
  const params = new URLSearchParams(window.location.search);
  const paramCid = params.get("center");
  if (paramCid && nodeById.has(paramCid)) {
    egoCenterId = paramCid;
    currentThreshold = 0;
    document.getElementById("network-threshold").value = "0";
    document.getElementById("network-center-search").value = nodeById.get(paramCid).acronym;
    showNodeDetail(nodeById.get(paramCid));
  }

  document.querySelectorAll(".segmented button").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentMode = btn.dataset.mode;
      document.querySelectorAll(".segmented button").forEach((b) => {
        b.setAttribute("aria-pressed", String(b === btn));
      });
      renderCurrentView();
    });
  });

  document.getElementById("network-refit").addEventListener("click", () => {
    if (refitView) refitView();
  });

  document.getElementById("network-focus").addEventListener("change", (e) => {
    currentFocus = e.target.value;
    egoCenterId = "";
    document.getElementById("network-center-search").value = "";
    renderCurrentView();
  });

  document.getElementById("network-threshold").addEventListener("change", (e) => {
    currentThreshold = Number(e.target.value);
    renderCurrentView();
  });

  document.getElementById("network-center-search").addEventListener("input", (e) => {
    const val = e.target.value.trim().toLowerCase();
    if (!val) {
      egoCenterId = "";
      renderCurrentView();
      return;
    }
    const found = (net.nodes || []).find(
      (n) => n.acronym.toLowerCase() === val || n.id.toLowerCase() === val
    );
    if (found) {
      egoCenterId = found.id;
      showNodeDetail(found);
      renderCurrentView();
    }
  });

  // O layout usa a largura real do quadro: redesenha quando ela muda de fato
  const chart = document.getElementById("network-chart");
  let lastWidth = chart.clientWidth;
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (Math.abs(chart.clientWidth - lastWidth) > 40) {
        lastWidth = chart.clientWidth;
        renderCurrentView();
      }
    }, 200);
  });

  renderCurrentView();
}

init().catch((err) => {
  console.error(err);
  document.getElementById("network-chart").innerHTML =
    `<p class="state-error" role="alert">Não foi possível carregar a rede (${escapeHTML(err.message || err)}). Recarregue a página ou confira se data/network.json foi gerado.</p>`;
});
