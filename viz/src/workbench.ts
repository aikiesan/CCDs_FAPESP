/**
 * Casca compartilhada das páginas do atlas.
 *
 * Em todas as páginas: busca global de centros no cabeçalho (atalho "/") e links da
 * navegação levando o recorte atual (state.ts).
 *
 * Nas cinco vistas analíticas (body.wb-page), a bancada de exploração:
 *  - a partir de 960px a página fica travada (html/body.wb-lock): nada rola fora dos
 *    painéis, e a roda do mouse sobre um gráfico só aproxima ou afasta;
 *  - abaixo de 960px tudo empilha e a página rola normalmente; os gráficos pedem
 *    Ctrl + roda (ou dois dedos) para zoom, para nunca prender a rolagem;
 *  - filtros à esquerda e inspetor à direita são gavetas: os filtros começam recolhidos
 *    (a escolha fica salva) e o inspetor só abre quando algo é selecionado;
 *  - Esc fecha o inspetor, F reenquadra, "/" busca um centro;
 *  - "Tela cheia" usa a API nativa sobre a bancada (barra de comandos + palco).
 */
import { escapeHTML, overlayHost } from "./common";
import { getCentersIndex, isDossierOpen, openCenterDossier } from "./dossier";
import { syncNavLinks } from "./state";

export const LOCK_QUERY = "(min-width: 960px)";
const lockMedia = window.matchMedia(LOCK_QUERY);

/* ---------- Busca global e navegação (todas as páginas) ---------- */

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function initGlobalSearch(): void {
  const input = document.getElementById("global-search") as HTMLInputElement | null;
  const datalist = document.getElementById("global-search-list");
  if (!input || !datalist) return;
  let filled = false;

  const fill = async () => {
    if (filled) return;
    filled = true;
    const idx = await getCentersIndex();
    const centers = [...idx.values()].sort((a, b) => a.acronym.localeCompare(b.acronym, "pt-BR"));
    datalist.innerHTML = centers
      .map((c) => `<option value="${escapeHTML(c.acronym)}">${escapeHTML(c.name)}</option>`)
      .join("");
  };

  const resolve = async (): Promise<string | null> => {
    const q = input.value.trim().toLowerCase();
    if (!q) return null;
    const centers = [...(await getCentersIndex()).values()];
    const exact = centers.find((c) => c.acronym.toLowerCase() === q || c.center_id.toLowerCase() === q);
    if (exact) return exact.center_id;
    const partial = centers.filter(
      (c) => c.acronym.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)
    );
    return partial.length === 1 && partial[0] ? partial[0].center_id : null;
  };

  input.addEventListener("focus", () => void fill(), { once: true });
  input.addEventListener("change", async () => {
    const id = await resolve();
    if (id) {
      input.value = "";
      input.blur();
      void openCenterDossier(id);
    }
  });
  input.form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = await resolve();
    if (id) {
      input.value = "";
      input.blur();
      void openCenterDossier(id);
    } else {
      input.setCustomValidity("Nenhum centro com essa sigla. Escolha uma opção da lista.");
      input.reportValidity();
      window.setTimeout(() => input.setCustomValidity(""), 2000);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !isTyping(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      input.focus();
    }
  });
}

initGlobalSearch();
syncNavLinks();

/* ---------- Tamanho observado ---------- */

export interface Size {
  width: number;
  height: number;
}

/**
 * Observa o tamanho de um elemento e chama `cb` uma vez por quadro, só quando a largura ou
 * a altura mudam de fato (abrir gavetas, tela cheia, girar o aparelho).
 */
export function observeSize(el: Element, cb: (size: Size) => void): () => void {
  let frame = 0;
  let last: Size = { width: -1, height: -1 };
  const ro = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    if (!entry) return;
    const { width, height } = entry.contentRect;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const size = { width: Math.round(width), height: Math.round(height) };
      if (size.width === last.width && size.height === last.height) return;
      last = size;
      cb(size);
    });
  });
  ro.observe(el);
  return () => {
    cancelAnimationFrame(frame);
    ro.disconnect();
  };
}

/* ---------- Bancada ---------- */

export interface HudOptions {
  /** Controles de zoom (+, −, porcentagem). */
  zoom?: { onIn: () => void; onOut: () => void };
  /** Botão de reenquadrar (atalho F). */
  fit?: { label: string; onFit: () => void };
}

export interface Hud {
  setZoomPct(pct: number | null): void;
  setZoomEnabled(enabled: boolean): void;
  setFitEnabled(enabled: boolean): void;
}

export interface Workbench {
  shell: HTMLElement;
  stage: HTMLElement;
  canvas: HTMLElement;
  isLocked(): boolean;
  /** Zoom livre pela roda: bancada travada ou tela cheia. */
  wheelZoomAllowed(): boolean;
  onLockChange(cb: (locked: boolean) => void): void;
  openInspector(html: string): HTMLElement;
  closeInspector(): void;
  isInspectorOpen(): boolean;
  onInspectorClose(cb: () => void): void;
  setCounter(text: string): void;
  setFilterBadge(count: number): void;
  hud(opts: HudOptions): Hud;
  toast(message: string): void;
}

const storageKey = (name: string) => `atlas-wb:${location.pathname.split("/").pop() || "index"}:${name}`;

function readPref(name: string): string | null {
  try {
    return localStorage.getItem(storageKey(name));
  } catch {
    return null;
  }
}

function writePref(name: string, value: string): void {
  try {
    localStorage.setItem(storageKey(name), value);
  } catch {
    // sem armazenamento: a escolha vale só nesta visita
  }
}

function req<T extends HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Elemento ${sel} ausente na bancada.`);
  return el;
}

let instance: Workbench | null = null;

export function initWorkbench(): Workbench {
  if (instance) return instance;

  const shell = req<HTMLElement>(".wb-shell");
  const mode = shell.dataset["wbMode"] === "flow" ? "flow" : "viewport";
  const stage = req<HTMLElement>(".wb-stage");
  const canvas = req<HTMLElement>(".wb-canvas");
  const inspector = req<HTMLElement>(".wb-inspector");
  const inspectorBody = req<HTMLElement>(".wb-inspector-body");
  const counter = document.querySelector<HTMLElement>(".wb-counter");
  const filterBadge = document.querySelector<HTMLElement>(".wb-filter-badge");
  const info = document.querySelector<HTMLElement>(".wb-info");
  const legend = document.querySelector<HTMLElement>(".wb-legend");

  const lockListeners: ((locked: boolean) => void)[] = [];
  const closeListeners: (() => void)[] = [];
  let fitHandler: (() => void) | null = null;

  const isFlow = mode === "flow";
  const applyLock = () => {
    const locked = !isFlow && lockMedia.matches;
    document.documentElement.classList.toggle("wb-lock", locked);
    document.body.classList.toggle("wb-lock", locked);
    if (locked) window.scrollTo(0, 0);
    lockListeners.forEach((cb) => cb(locked));
  };
  lockMedia.addEventListener("change", applyLock);
  applyLock();

  /* Painéis alternáveis (legenda, método; filtros são inline na barra) */
  const toggles = new Map<string, HTMLButtonElement[]>();
  document.querySelectorAll<HTMLButtonElement>("[data-wb-toggle]").forEach((btn) => {
    const name = btn.dataset["wbToggle"] ?? "";
    toggles.set(name, [...(toggles.get(name) ?? []), btn]);
  });

  const setPanel = (name: "legend" | "info", open: boolean, persist = true) => {
    if (name === "info") {
      if (info) info.hidden = !open;
    } else {
      stage.dataset[name] = open ? "open" : "closed";
      if (persist) writePref(name, open ? "open" : "closed");
    }
    toggles.get(name)?.forEach((b) => b.setAttribute("aria-expanded", String(open)));
  };
  const isOpen = (name: "legend" | "info") =>
    name === "info" ? Boolean(info && !info.hidden) : stage.dataset[name] === "open";

  const legendPref = readPref("legend");
  setPanel("legend", legend ? (legendPref ? legendPref === "open" : lockMedia.matches) : false, false);
  setPanel("info", false);

  for (const name of ["legend", "info"] as const) {
    toggles.get(name)?.forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        setPanel(name, !isOpen(name));
      })
    );
  }
  document.querySelectorAll<HTMLButtonElement>("[data-wb-close]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const name = btn.dataset["wbClose"];
      if (name === "inspector") closeInspector();
      else if (name === "legend" || name === "info") setPanel(name, false);
    })
  );
  document.addEventListener("click", (e) => {
    if (info && !info.hidden && !info.contains(e.target as Node)) setPanel("info", false);
  });

  /* Inspetor sob demanda em gaveta deslizante (todas as vistas) */
  const openInspector = (html: string): HTMLElement => {
    inspectorBody.innerHTML = html;
    inspectorBody.scrollTop = 0;
    stage.dataset["inspector"] = "open";
    inspector.setAttribute("aria-hidden", "false");
    return inspectorBody;
  };
  const closeInspector = () => {
    if (stage.dataset["inspector"] !== "open") return;
    stage.dataset["inspector"] = "closed";
    inspector.setAttribute("aria-hidden", "true");
    closeListeners.forEach((cb) => cb());
  };
  stage.dataset["inspector"] = "closed";
  inspector.setAttribute("aria-hidden", "true");

  /* Toast discreto do HUD */
  const toastEl = document.createElement("div");
  toastEl.className = "wb-toast";
  toastEl.setAttribute("role", "status");
  canvas.append(toastEl);
  let toastTimer = 0;
  const toast = (message: string) => {
    toastEl.textContent = message;
    toastEl.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove("is-visible"), 1500);
  };

  /* Tela cheia nativa sobre a bancada inteira */
  const fullscreenButtons: HTMLButtonElement[] = [];
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await shell.requestFullscreen();
    } catch {
      toast("O navegador não permitiu a tela cheia.");
    }
  };
  document.addEventListener("fullscreenchange", () => {
    const on = document.fullscreenElement === shell;
    shell.classList.toggle("is-fullscreen", on);
    fullscreenButtons.forEach((b) => {
      b.setAttribute("aria-pressed", String(on));
      b.textContent = on ? "Sair da tela cheia" : "Tela cheia";
    });
    // Camadas flutuantes acompanham o elemento em tela cheia
    document.querySelectorAll(".atlas-tooltip").forEach((t) => overlayHost().append(t));
  });

  /* HUD flutuante do palco (apenas em vistas de pan/zoom 2D) */
  const hud = (opts: HudOptions): Hud => {
    if (opts.fit) fitHandler = opts.fit.onFit;
    if (isFlow) {
      return {
        setZoomPct() {},
        setZoomEnabled() {},
        setFitEnabled() {},
      };
    }
    const el = document.createElement("div");
    el.className = "wb-hud";
    el.setAttribute("role", "toolbar");
    el.setAttribute("aria-label", "Controles da visualização");
    let zoomOut: HTMLButtonElement | null = null;
    let zoomIn: HTMLButtonElement | null = null;
    let pct: HTMLOutputElement | null = null;
    let fit: HTMLButtonElement | null = null;

    if (opts.zoom) {
      const group = document.createElement("div");
      group.className = "wb-hud-group";
      zoomOut = document.createElement("button");
      zoomOut.type = "button";
      zoomOut.className = "wb-hud-btn";
      zoomOut.setAttribute("aria-label", "Afastar");
      zoomOut.textContent = "−";
      pct = document.createElement("output");
      pct.className = "wb-hud-pct";
      pct.setAttribute("aria-label", "Nível de zoom");
      pct.textContent = "100%";
      zoomIn = document.createElement("button");
      zoomIn.type = "button";
      zoomIn.className = "wb-hud-btn";
      zoomIn.setAttribute("aria-label", "Aproximar");
      zoomIn.textContent = "+";
      zoomOut.addEventListener("click", opts.zoom.onOut);
      zoomIn.addEventListener("click", opts.zoom.onIn);
      group.append(zoomOut, pct, zoomIn);
      el.append(group);
    }
    if (opts.fit) {
      fit = document.createElement("button");
      fit.type = "button";
      fit.className = "wb-hud-btn wb-hud-text";
      fit.innerHTML = `${escapeHTML(opts.fit.label)} <kbd>F</kbd>`;
      fit.addEventListener("click", opts.fit.onFit);
      fitHandler = opts.fit.onFit;
      el.append(fit);
    }
    if (document.fullscreenEnabled) {
      const fs = document.createElement("button");
      fs.type = "button";
      fs.className = "wb-hud-btn wb-hud-text";
      fs.setAttribute("aria-pressed", "false");
      fs.textContent = "Tela cheia";
      fs.addEventListener("click", () => void toggleFullscreen());
      fullscreenButtons.push(fs);
      el.append(fs);
    }
    canvas.append(el);

    return {
      setZoomPct(value) {
        if (pct) pct.textContent = value === null ? "–" : `${Math.round(value)}%`;
      },
      setZoomEnabled(enabled) {
        if (zoomIn) zoomIn.disabled = !enabled;
        if (zoomOut) zoomOut.disabled = !enabled;
        if (pct) pct.hidden = !enabled;
      },
      setFitEnabled(enabled) {
        if (fit) fit.disabled = !enabled;
      },
    };
  };

  /* Teclado */
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || isDossierOpen()) return;
    if (e.key === "Escape") {
      if (isOpen("info")) setPanel("info", false);
      else if (stage.dataset["inspector"] === "open") closeInspector();
      return;
    }
    if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === "f" || e.key === "F") && fitHandler) {
      e.preventDefault();
      fitHandler();
    }
  });

  instance = {
    shell,
    stage,
    canvas,
    isLocked: () => !isFlow && lockMedia.matches,
    wheelZoomAllowed: () => (!isFlow && lockMedia.matches) || document.fullscreenElement === shell,
    onLockChange: (cb) => lockListeners.push(cb),
    openInspector,
    closeInspector,
    isInspectorOpen: () => stage.dataset["inspector"] === "open",
    onInspectorClose: (cb) => closeListeners.push(cb),
    setCounter: (text) => {
      if (counter) counter.textContent = text;
    },
    setFilterBadge: (count) => {
      if (!filterBadge) return;
      filterBadge.textContent = String(count);
      filterBadge.hidden = count <= 0;
    },
    hud,
    toast,
  };
  return instance;
}

/** Botões com `data-dossier="<id>"` dentro de `root` abrem o dossiê do centro. */
export function wireDossierButtons(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>("[data-dossier]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset["dossier"];
      if (id) void openCenterDossier(id);
    });
  });
}
