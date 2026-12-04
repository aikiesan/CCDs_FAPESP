/**
 * Núcleo compartilhado do atlas: cores lidas dos tokens CSS (ipê = pessoas e seleção,
 * lago = medidas calculadas), forma por programa, formatação pt-BR, leitura de JSON
 * e a dica flutuante.
 */
import type { ProgramCode, Summary } from "./types";

export function cssVar(name: string, fallback = "currentColor"): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** Cores de dados, resolvidas na leitura a partir dos tokens em css/tokens.css. */
export const COLORS = {
  get person() { return cssVar("--color-person"); },
  /** Mesmo matiz de pessoa, escuro o bastante para texto sobre o papel claro. */
  get personText() { return cssVar("--color-accent-text"); },
  get instrument() { return cssVar("--color-instrument"); },
  get ink() { return cssVar("--color-ink"); },
  get ink2() { return cssVar("--color-ink-2"); },
  get muted() { return cssVar("--color-muted"); },
  get rule() { return cssVar("--color-rule"); },
  get rule2() { return cssVar("--color-rule-2"); },
  get paper() { return cssVar("--color-paper"); },
  get paper2() { return cssVar("--color-paper-2"); },
  get paper3() { return cssVar("--color-paper-3"); },
  get sheet() { return cssVar("--color-sheet"); },
  get gap() { return cssVar("--data-gap"); },
  get accent() { return cssVar("--color-accent"); },
  get mark() { return cssVar("--color-mark"); },
  get markSoft() { return cssVar("--color-mark-soft"); },
  get ok() { return cssVar("--color-ok"); },
  get bad() { return cssVar("--color-bad"); },
  get accentSoft() { return cssVar("--color-accent-soft"); },
  get coolSoft() { return cssVar("--color-cool-soft"); },
};

export type ProgramShape = "circle" | "square" | "triangle" | "diamond";

export interface ProgramStyle {
  label: string;
  shape: ProgramShape;
  token: string;
  readonly color: string;
}

const PROGRAM_TOKENS: Record<string, { label: string; token: string; shape: ProgramShape }> = {
  CCD: { label: "CCD", token: "--color-series-1", shape: "circle" },
  CEPID: { label: "CEPID", token: "--color-series-2", shape: "square" },
  CPE: { label: "CPE", token: "--color-series-3", shape: "triangle" },
  CPA: { label: "CPA", token: "--color-series-3", shape: "triangle" },
  other: { label: "Outro, a confirmar", token: "--color-series-other", shape: "diamond" },
};

function makeStyle(v: { label: string; token: string; shape: ProgramShape }): ProgramStyle {
  return {
    label: v.label,
    shape: v.shape,
    token: v.token,
    get color() { return cssVar(v.token); },
  };
}

const PROGRAM_STYLES = new Map<string, ProgramStyle>(
  Object.entries(PROGRAM_TOKENS).map(([k, v]) => [k, makeStyle(v)])
);
const OTHER_STYLE = makeStyle({ label: "Outro, a confirmar", token: "--color-series-other", shape: "diamond" });

export function getProgramStyle(program: ProgramCode | undefined | null): ProgramStyle {
  return (program && PROGRAM_STYLES.get(program)) || OTHER_STYLE;
}

export const CONFIDENCE_LABELS: Record<string, string> = {
  confirmed: "Confirmado",
  probable: "Provável",
  to_verify: "A verificar",
};

export const STATUS_LABELS: Record<string, string> = {
  active: "Em andamento",
  ended: "Concluído",
  planned: "Planejado",
  unknown: "Não informado",
};

/** Tipos de entrega de políticas públicas (outputs.type) em pt-BR. */
export const OUTPUT_TYPE_LABELS: Record<string, string> = {
  sistema_implantado: "Sistema implantado",
  plataforma_dados: "Plataforma de dados",
  nota_tecnica: "Nota técnica",
  protocolo_norma: "Protocolo/norma",
  capacitacao_gestores: "Capacitação",
  plano_politica: "Plano/política",
};

/** Códigos ODS válidos (1–17) de um campo `sdg` como "3;11;13". */
export function sdgCodes(sdg: string | undefined): number[] {
  const codes = (sdg ?? "")
    .split(/[;,\s]+/)
    .map((part) => Number(part))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 17);
  return [...new Set(codes)].sort((a, b) => a - b);
}

/** Selos discretos "ODS n" para um campo `sdg`; vazio quando não há códigos. */
export function renderSdgBadges(sdg: string | undefined): string {
  const codes = sdgCodes(sdg);
  if (!codes.length) return "";
  const badges = codes.map((n) => `<span class="sdg-badge">ODS ${n}</span>`).join("");
  return `<span class="sdg-badges" aria-label="Objetivos de Desenvolvimento Sustentável">${badges}</span>`;
}

export const NIPE_CENTER_IDS: ReadonlySet<string> = new Set(["cp2b", "cep", "cepil", "cpplei", "cpten"]);

/** Filtro de programa: "CPA" cobre CPA e CPE, como no portal. */
export function matchesProgram(program: string, filter: string): boolean {
  if (!filter) return true;
  if (filter === "CPA") return program === "CPA" || program === "CPE";
  return program === filter;
}

export function renderProgramGlyphSVG(program: ProgramCode, size = 13): string {
  const { color, shape } = getProgramStyle(program);
  const half = size / 2;
  let inner: string;
  if (shape === "circle") {
    inner = `<circle cx="${half}" cy="${half}" r="${half - 1.5}" fill="${color}" />`;
  } else if (shape === "square") {
    inner = `<rect x="1.5" y="1.5" width="${size - 3}" height="${size - 3}" fill="${color}" />`;
  } else if (shape === "triangle") {
    inner = `<polygon points="${half},1.5 ${size - 1.5},${size - 1.5} 1.5,${size - 1.5}" fill="${color}" />`;
  } else {
    inner = `<polygon points="${half},1 ${size - 1},${half} ${half},${size - 1} 1,${half}" fill="${color}" />`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${inner}</svg>`;
}

export function renderProgramLegend(container: Element | null): void {
  if (!container) return;
  const items: [string, string][] = [
    ["CCD", "CCD"],
    ["CEPID", "CEPID"],
    ["CPA", "CPA e CPE"],
    ["other", "Outro"],
  ];
  container.innerHTML = items
    .map(([code, text]) => `<span class="legend-item">${renderProgramGlyphSVG(code, 13)}<span>${text}</span></span>`)
    .join("");
}

/** Item de legenda com amostra em traço (linhas) ou barra. */
export function legendSwatch(
  color: string,
  text: string,
  opts: { dashed?: boolean; bar?: boolean; outline?: boolean; tick?: boolean } = {}
): string {
  let style = `background: ${color}`;
  if (opts.dashed) style = `background: repeating-linear-gradient(90deg, ${color} 0 4px, transparent 4px 7px)`;
  if (opts.outline) style = `background: transparent; box-shadow: inset 0 0 0 1.5px ${color}`;
  if (opts.bar) style += "; height: 10px";
  if (opts.tick) style += "; width: 3px; height: 12px";
  return `<span class="legend-item"><span class="legend-swatch" style="${style}"></span><span>${escapeHTML(text)}</span></span>`;
}

export function formatInt(value: unknown): string {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num.toLocaleString("pt-BR") : "0";
}

export function formatScore(value: unknown, digits = 3): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "n/d";
  return num.toFixed(digits).replace(".", ",");
}

export function escapeHTML(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const jsonCache = new Map<string, Promise<unknown>>();

export function fetchJSON<T>(path: string): Promise<T> {
  let promise = jsonCache.get(path);
  if (!promise) {
    promise = fetch(path).then((response) => {
      if (!response.ok) throw new Error(`Falha ao carregar ${path}: HTTP ${response.status}`);
      return response.json() as Promise<unknown>;
    });
    jsonCache.set(path, promise);
  }
  return promise as Promise<T>;
}

/** Texto do aviso de registros a verificar, ou vazio quando não há. */
export function unverifiedNotice(summary: Summary | null | undefined): string {
  if (!summary?.has_unverified_records) return "";
  const unv = summary.by_confidence?.["to_verify"] ?? 0;
  if (unv <= 0) return "";
  return `${unv} centros ainda estão marcados como a verificar, quase todos CEPIDs sem ficha na BV FAPESP.`;
}

export function renderUnverifiedBanner(bannerEl: HTMLElement | null, summary: Summary | null): void {
  const text = unverifiedNotice(summary);
  if (!bannerEl || !text) return;
  bannerEl.hidden = false;
  bannerEl.textContent = text;
}

/** Elemento onde camadas flutuantes devem viver: o elemento em tela cheia, se houver. */
export function overlayHost(): HTMLElement {
  return (document.fullscreenElement as HTMLElement | null) ?? document.body;
}

export interface Tooltip {
  show(html: string, event: { clientX: number; clientY: number }): void;
  hide(): void;
}

let tooltipEl: HTMLDivElement | null = null;

export function getTooltip(): Tooltip {
  if (!tooltipEl) {
    tooltipEl = document.createElement("div");
    tooltipEl.className = "atlas-tooltip";
    tooltipEl.setAttribute("role", "tooltip");
  }
  const tip = tooltipEl;
  return {
    show(html, event) {
      const host = overlayHost();
      if (tip.parentElement !== host) host.appendChild(tip);
      tip.innerHTML = html;
      tip.style.display = "block";
      const pad = 12;
      const x = Math.min(window.innerWidth - tip.offsetWidth - pad, event.clientX + pad);
      const y = Math.min(window.innerHeight - tip.offsetHeight - pad, event.clientY + pad);
      tip.style.left = `${Math.max(pad, x)}px`;
      tip.style.top = `${Math.max(pad, y)}px`;
    },
    hide() {
      tip.style.display = "none";
    },
  };
}

/** Lê um elemento obrigatório da página; falha cedo se o HTML e o script divergirem. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento #${id} ausente na página.`);
  return el as T;
}

export function stateHTML(kind: "empty" | "error" | "loading", text: string): string {
  const role = kind === "error" ? "alert" : "status";
  return `<p class="state-${kind}" role="${role}">${escapeHTML(text)}</p>`;
}
