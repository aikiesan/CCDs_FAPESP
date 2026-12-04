/**
 * Estado de filtros compartilhado entre as páginas, guardado na URL:
 *   program = CCD | CEPID | CPA   (CPA cobre CPA e CPE)
 *   focus   = nipe                (recorte do caso NIPE, Unicamp)
 *   center  = <center_id>         (centro em foco: ego-rede, linha do tempo, dossiê)
 * Cada mudança reescreve a URL sem recarregar e leva os mesmos parâmetros para os links
 * da navegação, para que trocar de vista mantenha o recorte.
 */

export interface SharedState {
  program: string;
  focus: string;
  center: string;
}

const KEYS = ["program", "focus", "center"] as const;
const PROGRAMS = new Set(["CCD", "CEPID", "CPA"]);
const FOCI = new Set(["nipe"]);

function sanitize(key: keyof SharedState, value: string | null): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  if (key === "program") return PROGRAMS.has(v) ? v : "";
  if (key === "focus") return FOCI.has(v) ? v : "";
  return /^[\w-]{1,80}$/.test(v) ? v : "";
}

let state: SharedState = readFromURL();

function readFromURL(): SharedState {
  const params = new URLSearchParams(window.location.search);
  return {
    program: sanitize("program", params.get("program")),
    focus: sanitize("focus", params.get("focus")),
    center: sanitize("center", params.get("center")),
  };
}

export function getState(): Readonly<SharedState> {
  return state;
}

function queryString(s: SharedState): string {
  const params = new URLSearchParams();
  for (const k of KEYS) if (s[k]) params.set(k, s[k]);
  const q = params.toString();
  return q ? `?${q}` : "";
}

/** Atualiza o estado, a URL (sem nova entrada no histórico) e os links da navegação. */
export function setState(patch: Partial<SharedState>): void {
  const next = { ...state };
  for (const k of KEYS) {
    const v = patch[k];
    if (v !== undefined) next[k] = sanitize(k, v);
  }
  state = next;
  const url = `${window.location.pathname}${queryString(state)}${window.location.hash}`;
  window.history.replaceState(null, "", url);
  syncNavLinks();
}

/** Leva o recorte atual para os links internos das vistas (navegação e atalhos). */
export function syncNavLinks(): void {
  const q = queryString(state);
  document.querySelectorAll<HTMLAnchorElement>("a[data-carry-state]").forEach((a) => {
    const base = (a.getAttribute("href") ?? "").split("?")[0] ?? "";
    a.setAttribute("href", `${base}${q}`);
  });
}
