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
  truncate,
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
    gap: COLORS.gap,
    accent: COLORS.accent,
    rule2: COLORS.rule2,
    ink: COLORS.ink,
    ink2: COLORS.ink2,
    sheet: COLORS.sheet,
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

  // Pré-posicionamento em anel amplo agrupado por programa para leitura estrutural calma
  const { width, height } = size;
  const dense = nodes.length > 30;
  const progOrder: Record<string, number> = { CCD: 0, CEPID: 1, CPA: 2, CPE: 2 };
  const ordered = [...nodes].sort((a, b) => {
    const pa = progOrder[a.program] ?? 3;
    const pb = progOrder[b.program] ?? 3;
    if (pa !== pb) return pa - pb;
    return (neighbors.get(b.id)?.size ?? 0) - (neighbors.get(a.id)?.size ?? 0);
  });
  const ringR = Math.min(width, height) * 0.45 + nodes.length * 4;
  ordered.forEach((n, idx) => {
    const theta = (idx / Math.max(1, ordered.length)) * 2 * Math.PI;
    n.x = width / 2 + Math.cos(theta) * ringR;
    n.y = height / 2 + Math.sin(theta) * ringR * 0.72;
  });

  const sim = d3
    .forceSimulation(nodes)
    .force(
      "link",
      d3
        .forceLink<SimNode, SimLink>(links)
        .distance(dense ? 150 : 185)
        .strength(dense ? 0.25 : 0.45)
    )
    .force("charge", d3.forceManyBody().strength(dense ? -520 : -620).distanceMax(680))
    .force("center", d3.forceCenter(width / 2, height / 2))
    .force("x", d3.forceX(width / 2).strength(0.03))
    .force("y", d3.forceY(height / 2).strength(0.055))
    .force("collide", d3.forceCollide(dense ? 40 : 48).iterations(4))
    .stop();
  const ticks = Math.ceil(Math.log(sim.alphaMin()) / Math.log(1 - sim.alphaDecay()));
  for (let i = 0; i < ticks; i += 1) sim.tick();

  packComponents(nodes, links, width / Math.max(height, 1));

  chart.innerHTML = "";
  const svg = d3
    .select(chart)
    .append("svg")
    .attr("role", "img")
    .attr("aria-label", `${MODE_TITLES[mode]}: ${nodes.length} centros e ${links.length} arestas`);
  const layer = svg.append("g");
  // Rótulos em camada irmã, fora da escala do zoom: tamanho constante na tela e sem capturar cliques
  const labelLayer = svg.append("g").attr("class", "net-labels").attr("aria-hidden", "true");

  const degree = (d: SimNode) => neighbors.get(d.id)?.size ?? 0;
  const highlighted = (d: SimNode) => d.id === ego || NIPE_CENTER_IDS.has(d.id);
  const symbolArea = (d: SimNode) => (highlighted(d) ? 260 : nodes.length > 40 ? 110 : 190);
  const symbolR = (d: SimNode) => Math.sqrt(symbolArea(d) / Math.PI) + 1;
  const edgeWidth = (d: SimLink) => Math.max(0.8, Math.min(3.2, (score(d.data) || 0.1) * 4.2));
  const edgeStroke = (d: SimLink) => {
    if (mode === "gap") return isGap(d.data) && isPriority(d.data) ? C.gap : C.rule2;
    return mode === "real" ? C.person : C.instrument;
  };
  const edgeOpacity = (d: SimLink) =>
    mode === "gap" && isGap(d.data) && !isPriority(d.data) ? 0.55 : links.length > 80 ? 0.2 : 0.36;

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

  // Área de acerto generosa e invisível: o clique sempre chega ao centro, mesmo nos aglomerados
  node
    .append("circle")
    .attr("class", "net-hit")
    .attr("r", (d) => Math.max(14, symbolR(d) + 7));

  const shapes = node
    .append("path")
    .attr("d", (d) => d3.symbol().type(SYMBOLS[getProgramStyle(d.program).shape]).size(symbolArea(d))() ?? "")
    .attr("fill", (d) => getProgramStyle(d.program).color);

  const draw = () => {
    link
      .attr("x1", (d) => d.source.x ?? 0)
      .attr("y1", (d) => d.source.y ?? 0)
      .attr("x2", (d) => d.target.x ?? 0)
      .attr("y2", (d) => d.target.y ?? 0);
    node.attr("transform", (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
  };
  draw();

  /* ---- Rótulos sem colisão, posicionados em espaço de tela ---- */
  const LABEL_FONT = 11.5;
  const LABEL_H = 14;
  const PILL_X = 5;
  const PILL_Y = 3;
  const labelG = labelLayer
    .selectAll<SVGGElement, SimNode>("g")
    .data(nodes, (d) => d.id)
    .join("g")
    .attr("class", "net-label is-hidden");
  const labelPill = labelG.append("rect").attr("class", "net-label-pill").attr("height", LABEL_H + PILL_Y * 2);
  const labelText = labelG
    .append("text")
    .attr("font-size", LABEL_FONT)
    .attr("dy", "0.35em")
    .attr("paint-order", "stroke")
    .attr("stroke", C.sheet)
    .attr("stroke-width", 3)
    .attr("stroke-linejoin", "round");

  // Larguras medidas uma única vez por texto (o peso muda a largura, por isso entra na chave)
  const measurer = labelLayer
    .append("text")
    .attr("font-size", LABEL_FONT)
    .attr("visibility", "hidden")
    .node();
  const widthCache = new Map<string, number>();
  const measure = (text: string, bold: boolean): number => {
    const key = `${bold ? "b" : "r"}|${text}`;
    const hit = widthCache.get(key);
    if (hit !== undefined) return hit;
    let w = text.length * 6.5;
    if (measurer) {
      measurer.setAttribute("font-weight", bold ? "600" : "400");
      measurer.textContent = text;
      w = measurer.getComputedTextLength() || w;
    }
    widthCache.set(key, w);
    return w;
  };

  let pinnedNode: SimNode | null = null;
  let pinnedLink: SimLink | null = null;
  let hoveredNode: SimNode | null = null;
  let transform = d3.zoomIdentity;
  let zoomRatio = 1;
  /** Ao aproximar, os símbolos crescem bem menos que as distâncias: o espaço ganho vai para os rótulos. */
  let symbolScale = 1;
  const nodeMarks = node.selectAll<SVGElement, SimNode>("path, circle");

  interface Box {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }
  const GAP = 5;
  const hits = (a: Box, b: Box) => a.x0 < b.x1 + GAP && b.x0 < a.x1 + GAP && a.y0 < b.y1 + GAP && b.y0 < a.y1 + GAP;

  /** Estado atual de foco, compartilhado entre pintura e rótulos. */
  const focusState = () => {
    const focusNode = hoveredNode ?? pinnedNode;
    const focusLink = hoveredNode ? null : pinnedLink;
    const near = focusNode ? (neighbors.get(focusNode.id) ?? new Set<string>()) : null;
    const on = (d: SimNode) =>
      focusLink ? d === focusLink.source || d === focusLink.target : !near || d === focusNode || near.has(d.id);
    return { focusNode, focusLink, near, on };
  };

  const placeLabels = () => {
    const { focusNode, focusLink, near, on } = focusState();
    const { width: W, height: H } = size;
    const k = transform.k * symbolScale;
    const egoNode = ego ? byId.get(ego) : undefined;

    const rank = (d: SimNode): number => {
      if (d === pinnedNode || d === egoNode) return 0;
      if (d === hoveredNode) return 1;
      if (focusLink && (d === focusLink.source || d === focusLink.target)) return 2;
      if (near?.has(d.id)) return 2;
      if (NIPE_CENTER_IDS.has(d.id)) return 3;
      return 4;
    };
    const candidates = nodes
      .filter((d) => on(d))
      .map((d) => {
        const [sx, sy] = transform.apply([d.x ?? 0, d.y ?? 0]);
        return { d, sx, sy, r: symbolR(d) * k, rank: rank(d) };
      })
      .filter((c) => c.sx > -40 && c.sx < W + 40 && c.sy > -40 && c.sy < H + 40)
      .sort((a, b) => a.rank - b.rank || degree(b.d) - degree(a.d) || a.d.acronym.localeCompare(b.d.acronym));

    // Símbolos dos nós visíveis são obstáculos: nenhum rótulo cobre um centro clicável
    const symbols: { d: SimNode; box: Box }[] = candidates.map((c) => ({
      d: c.d,
      box: { x0: c.sx - c.r, y0: c.sy - c.r, x1: c.sx + c.r, y1: c.sy + c.r },
    }));
    const placed: Box[] = [];
    const result = new Map<SimNode, { x: number; y: number; w: number; text: string; pill: boolean; bold: boolean }>();
    const panoramic = zoomRatio < 1.6;

    for (const c of candidates) {
      const pill = c.rank <= 1;
      const bold = c.rank <= 1 || highlighted(c.d);
      const text = pill || !panoramic ? c.d.acronym : truncate(c.d.acronym, 18);
      const tw = measure(text, bold);
      const bw = tw + (pill ? PILL_X * 2 : 0);
      const bh = LABEL_H + (pill ? PILL_Y * 2 : 0);
      const off = c.r + 4;
      // Âncoras: direita, esquerda, acima, abaixo e as quatro diagonais
      const anchors: [number, number][] = [
        [c.sx + off, c.sy - bh / 2],
        [c.sx - off - bw, c.sy - bh / 2],
        [c.sx - bw / 2, c.sy - off - bh],
        [c.sx - bw / 2, c.sy + off],
        [c.sx + off * 0.7, c.sy - off * 0.7 - bh],
        [c.sx + off * 0.7, c.sy + off * 0.7],
        [c.sx - off * 0.7 - bw, c.sy - off * 0.7 - bh],
        [c.sx - off * 0.7 - bw, c.sy + off * 0.7],
      ];
      for (const [ax, ay] of anchors) {
        const box = { x0: ax, y0: ay, x1: ax + bw, y1: ay + bh };
        if (box.x0 < 2 || box.y0 < 2 || box.x1 > W - 2 || box.y1 > H - 2) continue;
        if (placed.some((p) => hits(box, p))) continue;
        if (symbols.some((s) => s.d !== c.d && hits(box, s.box))) continue;
        placed.push(box);
        result.set(c.d, { x: ax, y: ay, w: tw, text, pill, bold });
        break;
      }
    }

    labelG.each(function (d) {
      const spot = result.get(d);
      const g = d3.select(this);
      g.classed("is-hidden", !spot);
      if (!spot) return;
      g.classed("is-focus", spot.pill).attr("transform", `translate(${spot.x},${spot.y})`);
    });
    labelPill
      .attr("display", (d) => (result.get(d)?.pill ? null : "none"))
      .attr("width", (d) => (result.get(d)?.w ?? 0) + PILL_X * 2);
    labelText
      .attr("x", (d) => (result.get(d)?.pill ? PILL_X : 0))
      .attr("y", (d) => (result.get(d)?.pill ? PILL_Y + LABEL_H / 2 : LABEL_H / 2))
      .attr("font-weight", (d) => (result.get(d)?.bold ? 600 : 400))
      .attr("stroke-width", (d) => (result.get(d)?.pill ? 0 : 3))
      .attr("fill", (d) => {
        const r = result.get(d);
        if (!r) return null;
        if (d === pinnedNode || d === egoNode) return C.accent;
        return r.bold || (focusNode && on(d)) ? C.ink : C.ink2;
      })
      .text((d) => result.get(d)?.text ?? "");
  };

  let frame = 0;
  const scheduleLabels = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      placeLabels();
    });
  };

  const repaint = () => {
    const { focusNode, focusLink, on } = focusState();
    const linkOn = (d: SimLink) =>
      focusLink ? d === focusLink : !focusNode || d.source === focusNode || d.target === focusNode;
    node.classed("net-dim", (d) => !on(d));
    link
      .classed("net-dim", (d) => !linkOn(d))
      .attr("stroke", (d) => (d === focusLink ? C.accent : edgeStroke(d)))
      .attr("stroke-opacity", (d) => (focusNode && linkOn(d) ? 0.95 : d === focusLink ? 1 : edgeOpacity(d)))
      .attr("stroke-width", (d) => (d === focusLink ? Math.max(2.5, edgeWidth(d) + 1.2) : edgeWidth(d)));
    const picked = (d: SimNode) => d === pinnedNode || d.id === ego;
    shapes
      .attr("stroke", (d) => (picked(d) ? C.accent : NIPE_CENTER_IDS.has(d.id) ? C.ink : C.sheet))
      .attr("stroke-width", (d) => (picked(d) || highlighted(d) ? 2.2 : 1.2));
    if (focusLink) link.filter((d) => d === focusLink).raise();
    placeLabels();
  };

  const nodeTip = (event: PointerEvent, d: SimNode) =>
    tip.show(
      `<strong>${escapeHTML(d.acronym)}</strong><br/>${escapeHTML(d.name)}<br/>${num(formatInt(degree(d)))} vizinhos nesta vista`,
      event
    );

  node
    .on("pointerenter", (event: PointerEvent, d) => {
      hoveredNode = d;
      repaint();
      nodeTip(event, d);
    })
    .on("pointermove", nodeTip)
    .on("pointerleave", () => {
      hoveredNode = null;
      tip.hide();
      repaint();
    })
    .on("click", (event: MouseEvent, d) => {
      event.stopPropagation();
      pinnedNode = d;
      pinnedLink = null;
      repaint();
      showNode(d, degree(d));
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
        scheduleLabels();
      })
  );

  svg.on("click", () => {
    if (pinnedNode || pinnedLink) wb.closeInspector();
  });

  const zc: ZoomController = createZoomController({
    wb,
    hud,
    svg,
    layer,
    size,
    padding: 80,
    maxFitScale: 1.05,
    onZoom: (ratio, t) => {
      zoomRatio = ratio;
      transform = t;
      const next = 1 / Math.pow(Math.max(1, ratio), 0.75);
      if (Math.abs(next - symbolScale) > 0.005) {
        symbolScale = next;
        nodeMarks.attr("transform", symbolScale === 1 ? null : `scale(${symbolScale})`);
      }
      scheduleLabels();
    },
  });
  zc.fit(false);
  repaint();

  // Ego vindo da URL ou do filtro: abre o inspetor do centro
  const egoNode = ego ? byId.get(ego) : undefined;
  if (egoNode) {
    pinnedNode = egoNode;
    repaint();
    showNode(egoNode, degree(egoNode));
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
      cancelAnimationFrame(frame);
      sim.stop();
      zc.destroy();
    },
  };
}

/**
 * Componentes desconexos (pares e ilhas pequenas) são encostados ao componente principal,
 * numa faixa ao lado ou abaixo dele, para que não alarguem o enquadramento e encolham o núcleo.
 */
function packComponents(nodes: SimNode[], links: SimLink[], aspect: number): void {
  const parent = new Map<SimNode, SimNode>(nodes.map((n) => [n, n]));
  const find = (n: SimNode): SimNode => {
    let r = n;
    while (parent.get(r) !== r) r = parent.get(r) ?? r;
    let c = n;
    while (parent.get(c) !== r) {
      const next = parent.get(c) ?? r;
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  for (const l of links) {
    const a = find(l.source);
    const b = find(l.target);
    if (a !== b) parent.set(a, b);
  }
  const groups = new Map<SimNode, SimNode[]>();
  for (const n of nodes) {
    const r = find(n);
    const g = groups.get(r) ?? [];
    g.push(n);
    groups.set(r, g);
  }
  if (groups.size < 2) return;

  const PAD = 34;
  const bbox = (g: SimNode[]) => {
    const xs = g.map((n) => n.x ?? 0);
    const ys = g.map((n) => n.y ?? 0);
    return {
      x0: Math.min(...xs) - PAD,
      y0: Math.min(...ys) - PAD,
      x1: Math.max(...xs) + PAD * 3,
      y1: Math.max(...ys) + PAD,
    };
  };
  // Empacotamento em prateleiras: o componente principal primeiro, depois as ilhas por tamanho,
  // em linhas cuja largura dá ao conjunto a proporção do quadro
  const GAP = 36;
  const comps = [...groups.values()]
    .sort((a, b) => b.length - a.length)
    .map((g) => ({ g, b: bbox(g) }));
  const area = comps.reduce((acc, c) => acc + (c.b.x1 - c.b.x0 + GAP) * (c.b.y1 - c.b.y0 + GAP), 0);
  const first = comps[0];
  if (!first) return;
  const rowW = Math.max(first.b.x1 - first.b.x0, Math.sqrt(area * aspect));
  const ox = first.b.x0;
  const oy = first.b.y0;
  let cx = ox;
  let cy = oy;
  let rowH = 0;
  for (const { g, b } of comps) {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    if (cx > ox && cx + w > ox + rowW) {
      cx = ox;
      cy += rowH + GAP;
      rowH = 0;
    }
    const dx = cx - b.x0;
    const dy = cy - b.y0;
    for (const n of g) {
      n.x = (n.x ?? 0) + dx;
      n.y = (n.y ?? 0) + dy;
    }
    cx += w + GAP;
    rowH = Math.max(rowH, h);
  }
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
    gap: COLORS.gap,
    accent: COLORS.accent,
    mark: COLORS.mark,
    ink: COLORS.ink,
    ink2: COLORS.ink2,
    rule2: COLORS.rule2,
    sheet: COLORS.sheet,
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
  const zoneLabel = svg.append("text").attr("text-anchor", "end").attr("fill", C.gap).attr("font-size", 12);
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
    isPriority(d) ? C.gap : Number(d.real_weight) > 0.25 ? C.person : C.mark;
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
      .attr("stroke", (d) => (d === selected ? C.accent : isNipeEdge(d) ? C.ink : C.sheet))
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
    items.push(legendSwatch(COLORS.gap, "Lacuna prioritária", { dashed: true }));
    items.push(legendSwatch(COLORS.rule2, "Outras lacunas"));
  } else {
    items.push(legendSwatch(COLORS.gap, "Lacuna prioritária"));
    items.push(legendSwatch(COLORS.person, "Real acima de 0,25"));
    items.push(legendSwatch(COLORS.mark, "Demais pares"));
    items.push(legendSwatch(COLORS.ink, "Contorno: par NIPE", { outline: true }));
  }
  if (mode !== "quadrant") items.push(legendSwatch(COLORS.accent, "Seleção atual", { outline: true }));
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

