/**
 * Zoom e arraste unificados para os gráficos D3 de pan/zoom (rede).
 *
 * Regra de convivência entre rolagem da página e zoom do gráfico:
 *  - bancada travada (>= 960px) ou tela cheia: a roda aproxima em torno do cursor e a
 *    página nunca se move (ela está travada);
 *  - layout empilhado (< 960px): a roda pura rola a página; Ctrl/⌘ + roda aproxima, e um
 *    aviso de 1,5 s explica isso. No toque, um dedo rola a página e dois dedos movem o gráfico.
 * O HUD (+, −, porcentagem, Reenquadrar) funciona em qualquer caso.
 */
import * as d3 from "d3";
import type { Hud, Size, Workbench } from "./workbench";

export interface ZoomController {
  /** Enquadra todo o conteúdo da camada; `animate` usa transição de 250 ms. */
  fit(animate?: boolean): void;
  zoomBy(factor: number): void;
  /** Novo tamanho do quadro: ajusta o viewBox e preserva o enquadramento do usuário. */
  resize(size: Size): void;
  /** Verdadeiro até o usuário mover ou aproximar por conta própria. */
  readonly autoFit: boolean;
  destroy(): void;
}

export interface ZoomOptions {
  wb: Workbench;
  hud: Hud;
  svg: d3.Selection<SVGSVGElement, unknown, null, undefined>;
  layer: d3.Selection<SVGGElement, unknown, null, undefined>;
  size: Size;
  scaleExtent?: [number, number];
  /** Escala máxima ao enquadrar (evita ampliar demais grafos pequenos). */
  maxFitScale?: number;
  padding?: number;
  /** Chamado a cada mudança de enquadramento, com a razão sobre o enquadramento e a transformação. */
  onZoom?: (zoomRatio: number, transform: d3.ZoomTransform) => void;
}

const HINT = "Use Ctrl + scroll ou os botões + / − para zoom";

export function createZoomController(opts: ZoomOptions): ZoomController {
  const { wb, hud, svg, layer, onZoom } = opts;
  const pad = opts.padding ?? 72;
  const maxFit = opts.maxFitScale ?? 1.15;
  let size = { ...opts.size };
  let fitScale = 1;
  let autoFit = true;
  let lastHint = 0;

  const hint = () => {
    const now = Date.now();
    if (now - lastHint > 2500) {
      lastHint = now;
      wb.toast(HINT);
    }
  };

  const filter = (event: Event): boolean => {
    if (event.type === "wheel") {
      const we = event as WheelEvent;
      if (wb.wheelZoomAllowed() || we.ctrlKey || we.metaKey) return true;
      hint();
      return false;
    }
    if (event.type.startsWith("touch")) {
      if (wb.wheelZoomAllowed()) return true;
      return (event as TouchEvent).touches.length >= 2;
    }
    const me = event as MouseEvent;
    return !me.ctrlKey && !me.button;
  };

  const zoom = d3
    .zoom<SVGSVGElement, unknown>()
    .scaleExtent(opts.scaleExtent ?? [0.08, 8])
    .filter(filter)
    .on("zoom", (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
      layer.attr("transform", event.transform.toString());
      const ratio = event.transform.k / fitScale;
      hud.setZoomPct(ratio * 100);
      onZoom?.(ratio, event.transform);
      // Gestos do usuário (não as transições programadas) desligam o enquadramento automático
      if (event.sourceEvent) autoFit = false;
    });

  svg.call(zoom).on("dblclick.zoom", null);

  const applySize = () => {
    svg.attr("viewBox", `0 0 ${size.width} ${size.height}`).attr("width", size.width).attr("height", size.height);
    zoom.extent([
      [0, 0],
      [size.width, size.height],
    ]);
  };
  applySize();

  const node = svg.node();

  const controller: ZoomController = {
    get autoFit() {
      return autoFit;
    },
    fit(animate = false) {
      const box = layer.node()?.getBBox();
      if (!node || !box || (!box.width && !box.height)) return;
      const rawScale = Math.min(
        (size.width - pad * 2) / Math.max(box.width, 1),
        (size.height - pad * 2) / Math.max(box.height, 1)
      );
      const k = Math.min(maxFit, rawScale * 0.9);
      fitScale = k;
      autoFit = true;
      const t = d3.zoomIdentity
        .translate(size.width / 2 - k * (box.x + box.width / 2), size.height / 2 - k * (box.y + box.height / 2))
        .scale(k);
      if (animate) svg.transition().duration(250).call(zoom.transform, t);
      else svg.call(zoom.transform, t);
    },
    zoomBy(factor) {
      svg.transition().duration(250).call(zoom.scaleBy, factor);
    },
    resize(next) {
      if (!node || (next.width === size.width && next.height === size.height)) return;
      const prev = size;
      size = { ...next };
      applySize();
      if (autoFit) {
        controller.fit(false);
        return;
      }
      // Mantém a escala e o ponto que estava no centro do quadro
      const t = d3.zoomTransform(node);
      const cx = (prev.width / 2 - t.x) / t.k;
      const cy = (prev.height / 2 - t.y) / t.k;
      const next_t = d3.zoomIdentity.translate(size.width / 2 - cx * t.k, size.height / 2 - cy * t.k).scale(t.k);
      svg.call(zoom.transform, next_t);
    },
    destroy() {
      svg.on(".zoom", null);
    },
  };
  return controller;
}
