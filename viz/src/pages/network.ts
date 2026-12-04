/**
 * Rede de centros: potencial, real, lacunas e o quadrante potencial contra real.
 *
 * Cor com significado: ipê (COLORS.person) = rede real e a seleção atual; lago
 * (COLORS.instrument) = medidas calculadas (sinergia potencial e lacunas). Nós com forma e
 * luminosidade por programa.
 *
 * Interação:
 *  - passar o cursor sobre um centro destaca a vizinhança de 1 salto (o resto a 15%);
 *  - clicar fixa a seleção e abre o inspetor (Focar ego-rede, Abrir dossiê);
 *  - clicar no vazio ou Esc solta a seleção e fecha o inspetor;
 *  - o layout é calculado uma vez por recorte: mudar o tamanho da tela só reenquadra;
 *  - no quadrante, arrastar uma área aproxima nela e lista os pares no inspetor.
 */
import * as d3 from "d3";
import {
  COLORS,
  CONFIDENCE_LABELS,
  NIPE_CENTER_IDS,
  byId,
  escapeHTML,
  fetchJSON,
  formatInt,
  formatScore,
  getProgramStyle,
  getTooltip,
  matchesProgram,
  renderProgramLegend,
  renderUnverifiedBanner,
  stateHTML,
  legendSwatch,
} from "../common";
import { getState, setState } from "../state";
import type { GapEdge, NetworkData, NetworkNode, PotentialEdge, RealEdge, Summary } from "../types";
import { initWorkbench, observeSize, wireDossierButtons, type Size } from "../workbench";
import { createZoomController, type ZoomController } from "../zoom-controller";

type Mode = "potential" | "real" | "gap" | "quadrant";
type AnyEdge = PotentialEdge | RealEdge | GapEdge;

interface SimNode extends NetworkNode, d3.SimulationNodeDatum {}
interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  source: SimNode;
  target: SimNode;
  data: AnyEdge;
}

const MODE_TITLES: Record<Mode, string> = {
  potential: "Rede potencial",
  real: "Rede real",
  gap: "Lacunas de colaboração",
  quadrant: "Quadrante potencial contra real",
};

const SYMBOLS = {
  circle: d3.symbolCircle,
  square: d3.symbolSquare,
  triangle: d3.symbolTriangle,
  diamond: d3.symbolDiamond,
} as const;

const DEFAULT_THRESHOLD = 0.25;

const wb = initWorkbench();
const tip = getTooltip();
const chart = byId<HTMLDivElement>("network-chart");
const focusSelect = byId<HTMLSelectElement>("network-focus");
const centerInput = byId<HTMLInputElement>("network-center-search");
const thresholdSelect = byId<HTMLSelectElement>("network-threshold");

let data: NetworkData | null = null;
let nodeById = new Map<string, NetworkNode>();
let mode: Mode = "potential";
let focus = "all";
let threshold = DEFAULT_THRESHOLD;
let ego = "";
let size: Size = { width: Math.max(320, chart.clientWidth), height: Math.max(320, chart.clientHeight) };

/** Vista desenhada no momento: sabe reenquadrar, aproximar, mudar de tamanho e soltar a seleção. */
interface View {
  fit(animate: boolean): void;
  zoomBy(factor: number): void;
  resize(size: Size): void;
  clearSelection(): void;
  destroy(): void;
}
let view: View | null = null;

const hud = wb.hud({
  zoom: { onIn: () => view?.zoomBy(1.4), onOut: () => view?.zoomBy(1 / 1.4) },
  fit: { label: "Reenquadrar", onFit: () => view?.fit(true) },
});

/* ---------- Dados e recorte ---------- */

const isPriority = (e: GapEdge) => String(e.is_priority_gap).toLowerCase() === "true";
const isNipeEdge = (e: { source: string; target: string }) =>
  NIPE_CENTER_IDS.has(e.source) || NIPE_CENTER_IDS.has(e.target);
const isGap = (e: AnyEdge): e is GapEdge => "gap_score" in e;
const isReal = (e: AnyEdge): e is RealEdge => "shared_people" in e;
const score = (e: AnyEdge) => Number(isGap(e) ? e.gap_score : e.weight) || 0;
const acronym = (id: string) => nodeById.get(id)?.acronym ?? id;
const pairLabel = (a: string, b: string) => `${escapeHTML(acronym(a))} e ${escapeHTML(acronym(b))}`;
const num = (v: string) => `<span class="mono">${v}</span>`;

function edgesFor(m: Mode): { nodes: NetworkNode[]; edges: AnyEdge[] } {
  if (!data) return { nodes: [], edges: [] };
  const source: AnyEdge[] = m === "quadrant" || m === "gap" ? data.gap : m === "real" ? data.real : data.potential;
  const minimum = m === "real" ? Math.min(threshold, 0.25) : m === "quadrant" ? 0 : threshold;
  let edges = source.filter((e) => (isGap(e) && m === "quadrant" ? Number(e.potential_weight) : score(e)) >= minimum);

  const collect = (seed: Iterable<string>) => {
    const ids = new Set(seed);
    for (const e of edges) {
      ids.add(e.source);
      ids.add(e.target);
    }
    return data ? data.nodes.filter((n) => ids.has(n.id)) : [];
  };

  if (ego) {
    edges = edges.filter((e) => e.source === ego || e.target === ego);
    return { nodes: collect([ego]), edges };
  }
  if (focus === "nipe") {
    edges = edges.filter(isNipeEdge);
    return { nodes: collect(NIPE_CENTER_IDS), edges };
  }
  if (focus !== "all") {
    edges = edges.filter((e) => {
      const s = nodeById.get(e.source);
      const t = nodeById.get(e.target);
      return Boolean(s && t && matchesProgram(s.program, focus) && matchesProgram(t.program, focus));
    });
  }
  const cap = m === "quadrant" ? 1200 : 320;
  if (edges.length > cap) edges = [...edges].sort((a, b) => score(b) - score(a)).slice(0, cap);
  return { nodes: collect([]), edges };
}

/* ---------- Inspetor ---------- */

function kv(rows: [string, string][]): string {
  return `<dl class="kv">${rows.map(([k, v]) => `<dt>${escapeHTML(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

function edgeHTML(e: AnyEdge, m: Mode): string {
  let rows: [string, string][];
  let extra = "";
  if (isReal(e)) {
    rows = [
      ["Peso real", num(formatScore(e.weight))],
      ["Pesquisadores em comum", num(formatInt(e.shared_people))],
      ["Coautorias", num(formatInt(e.coauthored_outputs))],
      ["Projetos conjuntos", num(formatInt(e.joint_projects))],
    ];
  } else {
    rows = isGap(e)
      ? [
          ["Escore de lacuna", num(formatScore(e.gap_score))],
          ["Sinergia potencial", num(formatScore(e.potential_weight))],
          ["Colaboração real", num(formatScore(e.real_weight))],
        ]
      : [["Sinergia potencial", num(formatScore(e.weight))]];
    extra = `
      <h3>Temas em comum</h3><p>${escapeHTML(e.shared_themes || "Nenhum")}</p>
      ${m !== "quadrant" ? `<h3>Municípios em comum</h3><p>${escapeHTML(e.shared_municipalities || "Nenhum")}</p>` : ""}
      <h3>Parceiros em comum</h3><p>${escapeHTML(e.shared_partners || "Nenhum")}</p>`;
  }
  return `
    <p class="detail-meta">${escapeHTML(MODE_TITLES[m])}</p>
    <h2>${pairLabel(e.source, e.target)}</h2>
    ${kv(rows)}${extra}
    <div class="wb-actions">
      <button type="button" class="clickable-chip" data-dossier="${escapeHTML(e.source)}">Dossiê de ${escapeHTML(acronym(e.source))}</button>
      <button type="button" class="clickable-chip" data-dossier="${escapeHTML(e.target)}">Dossiê de ${escapeHTML(acronym(e.target))}</button>
    </div>`;
}

function showEdge(e: AnyEdge, m: Mode): void {
  wireDossierButtons(wb.openInspector(edgeHTML(e, m)));
}

function showNode(n: NetworkNode, neighbors: number): void {
  const body = wb.openInspector(`
    <p class="detail-meta">${escapeHTML(getProgramStyle(n.program).label)}</p>
    <h2>${escapeHTML(n.acronym)}</h2>
    <p>${escapeHTML(n.name)}</p>
    ${kv([
      ["Vizinhos nesta vista", num(formatInt(neighbors))],
      ["Pesquisadores na BV", num(formatInt(n.total_researchers || 0))],
      ["Conexões reais", num(formatInt(n.real_degree || 0))],
      ["Confiança", escapeHTML(CONFIDENCE_LABELS[n.confidence] ?? n.confidence)],
    ])}
    <p class="detail-meta">${escapeHTML([n.host_institution, n.host_unit].filter(Boolean).join(", ") || "Sede não informada")}</p>
    <div class="wb-actions">
      ${ego === n.id
        ? `<button type="button" class="btn-secondary" data-net-ego="">Voltar à rede completa</button>`
        : `<button type="button" class="btn-secondary" data-net-ego="${escapeHTML(n.id)}">Focar ego-rede</button>`}
      <button type="button" class="btn-link" data-dossier="${escapeHTML(n.id)}">Abrir dossiê</button>
    </div>`);
  wireDossierButtons(body);
  body.querySelector<HTMLButtonElement>("[data-net-ego]")?.addEventListener("click", (e) => {
    setEgo((e.currentTarget as HTMLButtonElement).dataset["netEgo"] ?? "");
  });
}

/* ---------- Grafo de forças ---------- */

function renderForce(): View | null {
  const { nodes: rawNodes, edges } = edgesFor(mode);
  if (!edges.length) {
    chart.innerHTML = stateHTML(
      "empty",
      ego
        ? "Este centro não tem arestas acima do peso mínimo neste modo. Reduza o peso mínimo ou troque de modo."
        : "Nenhuma aresta para este recorte com o peso mínimo atual. Reduza o peso mínimo para ver mais pares."
    );
    return null;
  }
  const C = {
    person: COLORS.person,
    personText: COLORS.personText,
    instrument: COLORS.instrument,
    rule2: COLORS.rule2,
    ink: COLORS.ink,
    ink2: COLORS.ink2,
    paper2: COLORS.paper2,
  };
  const nodes: SimNode[] = rawNodes.map((n) => ({ ...n }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links: SimLink[] = edges.flatMap((e) => {
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    return s && t ? [{ source: s, target: t, data: e }] : [];
  });

  const neighbors = new Map<string, Set<string>>();
  for (const l of links) {
    if (!neighbors.has(l.source.id)) neighbors.set(l.source.id, new Set());
    if (!neighbors.has(l.target.id)) neighbors.set(l.target.id, new Set());
    neighbors.get(l.source.id)?.add(l.target.id);
    neighbors.get(l.target.id)?.add(l.source.id);
  }

  // Layout assentado uma única vez, no espaço do quadro atual
  const { width, height } = size;
  const dense = nodes.length > 30;
  const sim = d3
    .forceSimulation(nodes)
    .force("link", d3.forceLink<SimNode, SimLink>(links).distance(dense ? 70 : 120))
    .force("charge", d3.forceManyBody().strength(dense ? -150 : -320))
    .force("center", d3.forceCenter(width / 2, height / 2))
    .force("x", d3.forceX(width / 2).strength(0.05))
    .force("y", d3.forceY(height / 2).strength(0.05 * (width / Math.max(height, 1))))
    .force("collide", d3.forceCollide(dense ? 9 : 14))
    .stop();
  const ticks = Math.ceil(Math.log(sim.alphaMin()) / Math.log(1 - sim.alphaDecay()));
  for (let i = 0; i < ticks; i += 1) sim.tick();

  chart.innerHTML = "";
  const svg = d3
    .select(chart)
    .append("svg")
    .attr("role", "img")
    .attr("aria-label", `${MODE_TITLES[mode]}: ${nodes.length} centros e ${links.length} arestas`);
  const layer = svg.append("g");

  const highlighted = (d: SimNode) => d.id === ego || NIPE_CENTER_IDS.has(d.id);
  const edgeWidth = (d: SimLink) => Math.max(1, Math.min(6, (score(d.data) || 0.1) * 7));
  const edgeStroke = (d: SimLink) => {
    if (mode === "gap") return isGap(d.data) && isPriority(d.data) ? C.instrument : C.rule2;
    return mode === "real" ? C.person : C.instrument;
  };
  const edgeOpacity = (d: SimLink) => (mode === "gap" && isGap(d.data) && !isPriority(d.data) ? 0.9 : 0.55);

  const link = layer
    .append("g")
    .selectAll<SVGLineElement, SimLink>("line")
    .data(links)
    .join("line")
    .attr("class", "net-link")
    .attr("stroke-linecap", "round")
    .attr("stroke-dasharray", (d) => (mode === "gap" && isGap(d.data) && isPriority(d.data) ? "5 3" : null))
    .style("cursor", "pointer");

  const node = layer
    .append("g")
    .selectAll<SVGGElement, SimNode>("g")
    .data(nodes)
    .join("g")
    .attr("class", "net-node");

  const shapes = node
    .append("path")
    .attr("d", (d) => {
      const s = highlighted(d) ? 300 : nodes.length > 40 ? 120 : 220;
      return d3.symbol().type(SYMBOLS[getProgramStyle(d.program).shape]).size(s)() ?? "";
    })
    .attr("fill", (d) => getProgramStyle(d.program).color);

  const labels = node
    .append("text")
    .attr("x", 10)
    .attr("y", 4)
    .attr("font-size", nodes.length > 45 ? 10.5 : 12)
    .attr("font-weight", (d) => (highlighted(d) ? 500 : 400))
    .attr("paint-order", "stroke")
    .attr("stroke", C.paper2)
    .attr("stroke-width", 3)
    .attr("stroke-linejoin", "round")
    .text((d) => d.acronym);

  const draw = () => {
    link
      .attr("x1", (d) => d.source.x ?? 0)
      .attr("y1", (d) => d.source.y ?? 0)
      .attr("x2", (d) => d.target.x ?? 0)
      .attr("y2", (d) => d.target.y ?? 0);
    node.attr("transform", (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
  };
  draw();

  /* Foco: hover mostra a vizinhança; o clique fixa um nó ou uma aresta */
  let pinnedNode: SimNode | null = null;
  let pinnedLink: SimLink | null = null;

  const paint = (focusNode: SimNode | null, focusLink: SimLink | null) => {
    const near = focusNode ? (neighbors.get(focusNode.id) ?? new Set<string>()) : null;
    const nodeOn = (d: SimNode) =>
      focusLink
        ? d === focusLink.source || d === focusLink.target
        : !near || d === focusNode || near.has(d.id);
    const linkOn = (d: SimLink) =>
      focusLink ? d === focusLink : !focusNode || d.source === focusNode || d.target === focusNode;
    node.classed("net-dim", (d) => !nodeOn(d));
    link
      .classed("net-dim", (d) => !linkOn(d))
      .attr("stroke", (d) => (d === focusLink ? C.person : edgeStroke(d)))
      .attr("stroke-opacity", (d) => (focusNode && linkOn(d) ? 0.95 : d === focusLink ? 1 : edgeOpacity(d)))
      .attr("stroke-width", (d) => (d === focusLink ? Math.max(2.5, edgeWidth(d) + 1.5) : edgeWidth(d)));
    const picked = (d: SimNode) => d === pinnedNode || d.id === ego;
    shapes
      .attr("stroke", (d) => (picked(d) ? C.person : NIPE_CENTER_IDS.has(d.id) ? C.ink : C.paper2))
      .attr("stroke-width", (d) => (picked(d) || highlighted(d) ? 2.2 : 1.2));
    labels.attr("fill", (d) => (picked(d) ? C.personText : highlighted(d) ? C.ink : C.ink2));
    if (focusLink) link.filter((d) => d === focusLink).raise();
  };
  const repaint = () => paint(pinnedNode, pinnedLink);

  node
    .on("pointerenter", (event: PointerEvent, d) => {
      if (!pinnedNode && !pinnedLink) paint(d, null);
      tip.show(
        `<strong>${escapeHTML(d.acronym)}</strong><br/>${escapeHTML(d.name)}<br/>${num(formatInt(neighbors.get(d.id)?.size ?? 0))} vizinhos nesta vista`,
        event
      );
    })
    .on("pointermove", (event: PointerEvent, d) => {
      tip.show(
        `<strong>${escapeHTML(d.acronym)}</strong><br/>${escapeHTML(d.name)}<br/>${num(formatInt(neighbors.get(d.id)?.size ?? 0))} vizinhos nesta vista`,
        event
      );
    })
    .on("pointerleave", () => {
      tip.hide();
      repaint();
    })
    .on("click", (event: MouseEvent, d) => {
      event.stopPropagation();
      pinnedNode = d;
      pinnedLink = null;
      repaint();
      showNode(d, neighbors.get(d.id)?.size ?? 0);
    });

  link
    .on("pointermove", (event: PointerEvent, d) => {
      tip.show(`<strong>${pairLabel(d.source.id, d.target.id)}</strong><br/>Peso ${num(formatScore(score(d.data)))}`, event);
    })
    .on("pointerleave", () => tip.hide())
    .on("click", (event: MouseEvent, d) => {
      event.stopPropagation();
      pinnedLink = d;
      pinnedNode = null;
      repaint();
      showEdge(d.data, mode);
    });

  // Arrastar um nó o reposiciona sem refazer a simulação; no toque empilhado, um dedo rola a página
  node.call(
    d3
      .drag<SVGGElement, SimNode>()
      .filter((event: MouseEvent | TouchEvent) =>
        "touches" in event ? wb.wheelZoomAllowed() : !event.ctrlKey && !(event as MouseEvent).button
      )
      .on("start", () => tip.hide())
      .on("drag", (event: d3.D3DragEvent<SVGGElement, SimNode, SimNode>, d) => {
        d.x = event.x;
        d.y = event.y;
        draw();
      })
  );

  svg.on("click", () => {
    if (pinnedNode || pinnedLink) wb.closeInspector();
  });

  const zc: ZoomController = createZoomController({ wb, hud, svg, layer, size });
  repaint();
  zc.fit(false);

  // Ego vindo da URL ou do filtro: abre o inspetor do centro
  const egoNode = ego ? byId.get(ego) : undefined;
  if (egoNode) {
    pinnedNode = egoNode;
    repaint();
    showNode(egoNode, neighbors.get(egoNode.id)?.size ?? 0);
  }

  return {
    fit: (animate) => zc.fit(animate),
    zoomBy: (f) => zc.zoomBy(f),
    resize: (s) => zc.resize(s),
    clearSelection: () => {
      pinnedNode = null;
      pinnedLink = null;
      repaint();
    },
    destroy: () => {
      sim.stop();
      zc.destroy();
    },
  };
}

/* ---------- Quadrante ---------- */

function renderQuadrant(): View | null {
  const { edges: raw } = edgesFor("quadrant");
  const edges = raw.filter(isGap);
  if (!edges.length) {
    chart.innerHTML = stateHTML("empty", "Nenhum par para o recorte selecionado.");
    return null;
  }
  const C = {
    person: COLORS.person,
    instrument: COLORS.instrument,
    mark: COLORS.mark,
    ink: COLORS.ink,
    ink2: COLORS.ink2,
    rule2: COLORS.rule2,
    paper2: COLORS.paper2,
    coolSoft: COLORS.coolSoft,
  };
  const margin = { top: 24, right: 24, bottom: 52, left: 60 };
  const full = {
    x: [0, Math.max(0.8, d3.max(edges, (d) => Number(d.potential_weight)) ?? 0.8)] as [number, number],
    y: [0, 1] as [number, number],
  };
  full.x = d3.scaleLinear().domain(full.x).nice().domain() as [number, number];
  let dom = { x: [...full.x] as [number, number], y: [...full.y] as [number, number] };
  let selected: GapEdge | null = null;

  chart.innerHTML = "";
  const svg = d3
    .select(chart)
    .append("svg")
    .attr("role", "img")
    .attr("aria-label", "Dispersão dos pares de centros: sinergia potencial contra colaboração real");
  const clipId = "quad-clip";
  const clip = svg.append("clipPath").attr("id", clipId).append("rect");
  const zone = svg.append("rect").attr("fill", C.coolSoft).attr("clip-path", `url(#${clipId})`);
  const zoneLabel = svg.append("text").attr("text-anchor", "end").attr("fill", C.instrument).attr("font-size", 12);
  const guides = svg.append("g").attr("clip-path", `url(#${clipId})`);
  const xAxis = svg.append("g");
  const yAxis = svg.append("g");
  const xLabel = svg
    .append("text")
    .attr("text-anchor", "middle")
    .attr("fill", C.ink2)
    .text("Sinergia potencial (temas, territórios e parceiros)");
  const yLabel = svg
    .append("text")
    .attr("transform", "rotate(-90)")
    .attr("text-anchor", "middle")
    .attr("fill", C.ink2)
    .text("Colaboração real observada");
  const brushG = svg.append("g").attr("class", "quad-brush");
  const pointsG = svg.append("g").attr("clip-path", `url(#${clipId})`);

  const pointColor = (d: GapEdge) =>
    isPriority(d) ? C.instrument : Number(d.real_weight) > 0.25 ? C.person : C.mark;
  const points = pointsG
    .selectAll<SVGCircleElement, GapEdge>("circle")
    .data([...edges].sort((a, b) => Number(isNipeEdge(a)) - Number(isNipeEdge(b))))
    .join("circle")
    .attr("fill", pointColor)
    .attr("fill-opacity", 0.78)
    .style("cursor", "pointer");

  const paintPoints = () => {
    points
      .attr("r", (d) => (d === selected ? 7 : isNipeEdge(d) ? 5.5 : 4))
      .attr("stroke", (d) => (d === selected ? C.person : isNipeEdge(d) ? C.ink : C.paper2))
      .attr("stroke-width", (d) => (d === selected ? 2.5 : isNipeEdge(d) ? 1.4 : 0.8));
    if (selected) points.filter((d) => d === selected).raise();
  };

  const select = (d: GapEdge) => {
    selected = d;
    paintPoints();
    showEdge(d, "quadrant");
  };

  points
    .on("pointermove", (event: PointerEvent, d) => {
      tip.show(
        `<strong>${pairLabel(d.source, d.target)}</strong><br/>Potencial ${num(formatScore(d.potential_weight))}, real ${num(formatScore(d.real_weight))}, lacuna ${num(formatScore(d.gap_score))}`,
        event
      );
    })
    .on("pointerleave", () => tip.hide())
    .on("click", (event: MouseEvent, d) => {
      event.stopPropagation();
      select(d);
    });

  let x = d3.scaleLinear();
  let y = d3.scaleLinear();
  const fmtFor = (d: [number, number]) => {
    const digits = Math.min(3, Math.max(1, Math.ceil(-Math.log10((d[1] - d[0]) / 5))));
    return (v: d3.NumberValue) => formatScore(Number(v), digits);
  };
  const zoomPct = () => ((full.x[1] - full.x[0]) / (dom.x[1] - dom.x[0])) * 100;

  const layout = (animate: boolean) => {
    const { width, height } = size;
    svg.attr("viewBox", `0 0 ${width} ${height}`).attr("width", width).attr("height", height);
    x = d3.scaleLinear().domain(dom.x).range([margin.left, width - margin.right]);
    y = d3.scaleLinear().domain(dom.y).range([height - margin.bottom, margin.top]);
    const [x0, x1] = x.range() as [number, number];
    const [y1, y0] = y.range() as [number, number];
    clip.attr("x", x0).attr("y", y0).attr("width", Math.max(0, x1 - x0)).attr("height", Math.max(0, y1 - y0));

    const t = d3.transition().duration(animate ? 250 : 0);
    const zx = Math.max(x0, x(0.25));
    const zy = Math.max(y0, y(0.25));
    zone
      .transition(t)
      .attr("x", zx)
      .attr("y", zy)
      .attr("width", Math.max(0, x1 - zx))
      .attr("height", Math.max(0, Math.min(y1, y(0)) - zy));
    zoneLabel
      .attr("x", x1 - 8)
      .attr("y", zy + 18)
      .attr("display", x(0.25) < x1 - 200 && y(0.25) > y0 + 10 ? null : "none")
      .text("Lacuna prioritária: alto potencial, pouca colaboração real");

    guides
      .selectAll("line")
      .data([
        [x(0.25), x(0.25), y0, y1],
        [x0, x1, y(0.25), y(0.25)],
      ])
      .join("line")
      .attr("stroke", C.rule2)
      .attr("stroke-dasharray", "4 4")
      .attr("x1", (d) => d[0] ?? 0)
      .attr("x2", (d) => d[1] ?? 0)
      .attr("y1", (d) => d[2] ?? 0)
      .attr("y2", (d) => d[3] ?? 0);

    xAxis.attr("transform", `translate(0,${y1})`);
    yAxis.attr("transform", `translate(${x0},0)`);
    const xa = d3.axisBottom(x).ticks(Math.max(3, Math.round(width / 120))).tickFormat(fmtFor(dom.x));
    const ya = d3.axisLeft(y).ticks(Math.max(3, Math.round(height / 90))).tickFormat(fmtFor(dom.y));
    xAxis.transition(t).call(xa);
    yAxis.transition(t).call(ya);
    xLabel.attr("x", (x0 + x1) / 2).attr("y", height - 12);
    yLabel.attr("x", -(y0 + y1) / 2).attr("y", 16);

    points
      .transition(t)
      .attr("cx", (d) => x(Number(d.potential_weight)))
      .attr("cy", (d) => y(Number(d.real_weight)));

    brushG.call(
      brush.extent([
        [x0, y0],
        [x1, y1],
      ])
    );
    hud.setZoomPct(zoomPct());
  };

  const setDomain = (nx: [number, number], ny: [number, number], animate = true) => {
    const clampDom = (d: [number, number], f: [number, number], minSpan: number): [number, number] => {
      let [a, b] = d;
      if (b - a < minSpan) {
        const c = (a + b) / 2;
        a = c - minSpan / 2;
        b = c + minSpan / 2;
      }
      const span = Math.min(b - a, f[1] - f[0]);
      a = Math.max(f[0], Math.min(a, f[1] - span));
      return [a, a + span];
    };
    dom = { x: clampDom(nx, full.x, 0.02), y: clampDom(ny, full.y, 0.02) };
    layout(animate);
  };

  const brush = d3.brush().on("end", (event: d3.D3BrushEvent<unknown>) => {
    const sel = event.selection as [[number, number], [number, number]] | null;
    if (!sel || !event.sourceEvent) return;
    brushG.call(brush.move, null);
    const [[bx0, by0], [bx1, by1]] = sel;
    if (bx1 - bx0 < 6 || by1 - by0 < 6) return;
    const px: [number, number] = [x.invert(bx0), x.invert(bx1)];
    const py: [number, number] = [y.invert(by1), y.invert(by0)];
    const inside = edges
      .filter((d) => {
        const p = Number(d.potential_weight);
        const r = Number(d.real_weight);
        return p >= px[0] && p <= px[1] && r >= py[0] && r <= py[1];
      })
      .sort((a, b) => Number(b.gap_score) - Number(a.gap_score));
    setDomain(px, py);
    const shown = inside.slice(0, 60);
    const body = wb.openInspector(`
      <p class="detail-meta">Área selecionada no quadrante</p>
      <h2>${formatInt(inside.length)} ${inside.length === 1 ? "par" : "pares"}</h2>
      ${kv([
        ["Potencial", num(`${formatScore(px[0], 2)} a ${formatScore(px[1], 2)}`)],
        ["Real", num(`${formatScore(py[0], 2)} a ${formatScore(py[1], 2)}`)],
        ["Lacunas prioritárias", num(formatInt(inside.filter(isPriority).length))],
      ])}
      ${inside.length
        ? `<h3>Pares por escore de lacuna</h3>
           <ul class="pair-list">${shown
             .map(
               (d, i) =>
                 `<li><button type="button" data-pair="${i}"><span>${pairLabel(d.source, d.target)}</span><span class="mono">${formatScore(d.gap_score, 2)}</span></button></li>`
             )
             .join("")}</ul>
           ${inside.length > shown.length ? `<p class="detail-meta">Mais ${formatInt(inside.length - shown.length)} pares na área.</p>` : ""}`
        : `<p class="detail-meta">Nenhum par nesta área. Reenquadre (F) e selecione outra região.</p>`}`);
    body.querySelectorAll<HTMLButtonElement>("[data-pair]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const d = shown[Number(btn.dataset["pair"])];
        if (d) select(d);
      })
    );
  });

  svg.on("click", (event: MouseEvent) => {
    if (event.target === svg.node() && selected) wb.closeInspector();
  });

  // Roda: aproxima em torno do cursor, com a mesma regra de convivência do grafo
  let lastHint = 0;
  svg.on("wheel", (event: WheelEvent) => {
    if (!wb.wheelZoomAllowed() && !event.ctrlKey && !event.metaKey) {
      if (Date.now() - lastHint > 2500) {
        lastHint = Date.now();
        wb.toast("Use Ctrl + scroll ou os botões + / − para zoom");
      }
      return;
    }
    event.preventDefault();
    const [mx, my] = d3.pointer(event, svg.node());
    const f = Math.exp(event.deltaY * (event.deltaMode ? 0.05 : 0.002));
    const cx = x.invert(mx);
    const cy = y.invert(my);
    setDomain(
      [cx - (cx - dom.x[0]) * f, cx + (dom.x[1] - cx) * f],
      [cy - (cy - dom.y[0]) * f, cy + (dom.y[1] - cy) * f],
      false
    );
  });

  paintPoints();
  layout(false);

  return {
    fit: (animate) => setDomain([...full.x], [...full.y], animate),
    zoomBy: (f) => {
      const cx = (dom.x[0] + dom.x[1]) / 2;
      const cy = (dom.y[0] + dom.y[1]) / 2;
      const hx = (dom.x[1] - dom.x[0]) / 2 / f;
      const hy = (dom.y[1] - dom.y[0]) / 2 / f;
      setDomain([cx - hx, cx + hx], [cy - hy, cy + hy]);
    },
    resize: () => layout(false),
    clearSelection: () => {
      selected = null;
      paintPoints();
    },
    destroy: () => svg.on("wheel", null),
  };
}

/* ---------- Composição da página ---------- */

function renderLegend(): void {
  const el = document.getElementById("network-edge-legend");
  if (!el) return;
  const items: string[] = [];
  if (mode === "potential") items.push(legendSwatch(COLORS.instrument, "Sinergia calculada"));
  else if (mode === "real") items.push(legendSwatch(COLORS.person, "Pesquisadores em comum"));
  else if (mode === "gap") {
    items.push(legendSwatch(COLORS.instrument, "Lacuna prioritária", { dashed: true }));
    items.push(legendSwatch(COLORS.rule2, "Outras lacunas"));
  } else {
    items.push(legendSwatch(COLORS.instrument, "Lacuna prioritária"));
    items.push(legendSwatch(COLORS.person, "Real acima de 0,25"));
    items.push(legendSwatch(COLORS.mark, "Demais pares"));
    items.push(legendSwatch(COLORS.ink, "Contorno: par NIPE", { outline: true }));
  }
  if (mode !== "quadrant") items.push(legendSwatch(COLORS.person, "Seleção atual", { outline: true }));
  el.innerHTML = items.join("");
}

function updateCounter(): void {
  const { nodes, edges } = edgesFor(mode);
  if (mode === "quadrant") {
    wb.setCounter(`${formatInt(edges.length)} pares`);
  } else if (mode === "gap") {
    const priority = edges.filter((e) => isGap(e) && isPriority(e)).length;
    wb.setCounter(`${formatInt(nodes.length)} centros, ${formatInt(edges.length)} lacunas (${formatInt(priority)} prioritárias)`);
  } else {
    wb.setCounter(`${formatInt(nodes.length)} centros, ${formatInt(edges.length)} conexões`);
  }
  wb.setFilterBadge(Number(focus !== "all") + Number(Boolean(ego)) + Number(threshold !== DEFAULT_THRESHOLD));
}

function syncURL(): void {
  setState({
    program: ["CCD", "CEPID", "CPA"].includes(focus) ? focus : "",
    focus: focus === "nipe" ? "nipe" : "",
    center: ego,
  });
}

function render(): void {
  view?.destroy();
  view = null;
  tip.hide();
  wb.closeInspector();
  renderLegend();
  updateCounter();
  syncURL();
  view = mode === "quadrant" ? renderQuadrant() : renderForce();
  hud.setZoomEnabled(Boolean(view));
  hud.setFitEnabled(Boolean(view));
  if (!view) hud.setZoomPct(null);
}

function setEgo(id: string): void {
  ego = id && nodeById.has(id) ? id : "";
  centerInput.value = ego ? acronym(ego) : "";
  if (ego && threshold > 0) {
    // A ego-rede mostra todas as arestas do centro
    threshold = 0;
    thresholdSelect.value = "0";
  }
  render();
}

wb.onInspectorClose(() => view?.clearSelection());

observeSize(chart, (next) => {
  if (next.width < 50 || next.height < 50) return;
  size = next;
  view?.resize(next);
});

async function init(): Promise<void> {
  renderProgramLegend(document.getElementById("program-legend"));
  const [summary, net] = await Promise.all([
    fetchJSON<Summary>("data/summary.json"),
    fetchJSON<NetworkData>("data/network.json"),
  ]);
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  data = net;
  nodeById = new Map(net.nodes.map((n) => [n.id, n]));

  byId("network-centers-datalist").innerHTML = [...net.nodes]
    .sort((a, b) => a.acronym.localeCompare(b.acronym, "pt-BR"))
    .map((n) => `<option value="${escapeHTML(n.acronym)}">${escapeHTML(n.name)}</option>`)
    .join("");

  // Recorte vindo da URL (ou de outra vista)
  const st = getState();
  if (st.focus === "nipe") focus = "nipe";
  else if (st.program) focus = st.program;
  focusSelect.value = focus;
  if (st.center && nodeById.has(st.center)) {
    ego = st.center;
    threshold = 0;
    thresholdSelect.value = "0";
    centerInput.value = acronym(ego);
  }

  document.querySelectorAll<HTMLButtonElement>(".wb-modes button[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      mode = (btn.dataset["mode"] as Mode | undefined) ?? "potential";
      document
        .querySelectorAll<HTMLButtonElement>(".wb-modes button[data-mode]")
        .forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      render();
    });
  });

  focusSelect.addEventListener("change", () => {
    focus = focusSelect.value;
    ego = "";
    centerInput.value = "";
    render();
  });
  thresholdSelect.addEventListener("change", () => {
    threshold = Number(thresholdSelect.value);
    render();
  });
  centerInput.addEventListener("input", () => {
    const q = centerInput.value.trim().toLowerCase();
    if (!q) {
      if (ego) setEgo("");
      return;
    }
    const found = net.nodes.find((n) => n.acronym.toLowerCase() === q || n.id.toLowerCase() === q);
    if (found && found.id !== ego) setEgo(found.id);
  });
  byId("network-reset").addEventListener("click", () => {
    focus = "all";
    focusSelect.value = "all";
    threshold = DEFAULT_THRESHOLD;
    thresholdSelect.value = String(DEFAULT_THRESHOLD);
    ego = "";
    centerInput.value = "";
    render();
  });

  size = { width: Math.max(320, chart.clientWidth), height: Math.max(320, chart.clientHeight) };
  render();
}

init().catch((err: unknown) => {
  console.error(err);
  chart.innerHTML = stateHTML(
    "error",
    `Não foi possível carregar a rede (${err instanceof Error ? err.message : String(err)}). Recarregue a página ou confira se data/network.json foi gerado.`
  );
});

