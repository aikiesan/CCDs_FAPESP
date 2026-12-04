/**
 * Mapa dos municípios com centros (sede ou atuação), em tela cheia no palco.
 *
 * Rolagem contra zoom: com a bancada travada (>= 960px) ou em tela cheia, a roda aproxima o
 * mapa diretamente; no layout empilhado o MapLibre usa gestos cooperativos (Ctrl + roda,
 * dois dedos), para que a página continue rolando.
 *
 * Passar o cursor mostra um resumo do município; clicar abre o inspetor com os centros e o
 * ranking dos municípios do recorte.
 */
import type { GeoJSONSource, Map as MlMap, MapLayerMouseEvent, Popup } from "maplibre-gl";
import {
  COLORS,
  byId,
  escapeHTML,
  fetchJSON,
  formatInt,
  legendSwatch,
  matchesProgram,
  renderProgramGlyphSVG,
  renderUnverifiedBanner,
  stateHTML,
  truncate,
} from "../common";
import { getState, setState } from "../state";
import type { MapCenter, MapData, Summary } from "../types";
import { initWorkbench, observeSize, wireDossierButtons } from "../workbench";

interface MuniProps {
  ibge_code: string;
  name: string;
  center_count: number;
  sede_count: number;
  atuacao_count: number;
  researchers_sum: number;
  centers: MapCenter[];
}
interface MuniFeature {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: MuniProps;
}

const BASEMAP = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
const INITIAL_ZOOM = 6.1;
const SP_BOUNDS: [[number, number], [number, number]] = [
  [-53.2, -25.4],
  [-44.0, -19.7],
];
const RADIUS = ["interpolate", ["linear"], ["get", "center_count"], 1, 7, 5, 14, 20, 22, 75, 32] as const;

const wb = initWorkbench();
const canvasEl = byId<HTMLDivElement>("map-canvas");
const programSelect = byId<HTMLSelectElement>("map-program");

let raw: MapData | null = null;
let layer: "all" | "sede" | "atuacao" = "all";
let filtered: MuniFeature[] = [];
let selectedCode = "";
let map: MlMap | null = null;
let loaded = false;

const hud = wb.hud({
  zoom: { onIn: () => map?.zoomIn({ duration: 250 }), onOut: () => map?.zoomOut({ duration: 250 }) },
  fit: { label: "Enquadrar SP", onFit: () => fitSP(true) },
});

function fitSP(animate: boolean): void {
  map?.fitBounds(SP_BOUNDS, { padding: 24, duration: animate ? 400 : 0 });
}

/** Converte um token CSS (oklch) para rgb() lido de um pixel: o MapLibre não interpreta oklch. */
let colorCtx: CanvasRenderingContext2D | null = null;
function toRGB(color: string): string {
  if (!colorCtx) {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    colorCtx = c.getContext("2d", { willReadFrequently: true });
  }
  if (!colorCtx) return "rgb(80, 110, 140)";
  colorCtx.clearRect(0, 0, 1, 1);
  colorCtx.fillStyle = color;
  colorCtx.fillRect(0, 0, 1, 1);
  const [r, g, b] = colorCtx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r ?? 0}, ${g ?? 0}, ${b ?? 0})`;
}

function renderLegend(): void {
  const el = document.getElementById("map-legend");
  if (!el) return;
  el.innerHTML = [
    legendSwatch(COLORS.instrument, "Centros por município, pela área"),
    legendSwatch(COLORS.person, "Município selecionado"),
  ].join("");
  el.querySelectorAll(".legend-swatch").forEach((s) => s.classList.add("dot"));
}

function filterFeatures(): MuniFeature[] {
  if (!raw) return [];
  const program = programSelect.value;
  const out: MuniFeature[] = [];
  for (const feat of raw.features) {
    const p = feat.properties;
    const centers = (p.centers ?? []).filter((c) => {
      if (!matchesProgram(c.program, program)) return false;
      const acts = c.activity_types ?? [];
      if (layer === "sede") return acts.includes("sede");
      if (layer === "atuacao") return acts.some((a) => a !== "sede");
      return true;
    });
    if (!centers.length) continue;
    out.push({
      type: "Feature",
      geometry: feat.geometry,
      properties: {
        ibge_code: p.ibge_code,
        name: p.name,
        center_count: centers.length,
        sede_count: centers.filter((c) => (c.activity_types ?? []).includes("sede")).length,
        atuacao_count: centers.filter((c) => (c.activity_types ?? []).some((a) => a !== "sede")).length,
        researchers_sum: centers.reduce((acc, c) => acc + Number(c.total_researchers || 0), 0),
        centers,
      },
    });
  }
  return out.sort(
    (a, b) => b.properties.center_count - a.properties.center_count || a.properties.name.localeCompare(b.properties.name, "pt-BR")
  );
}

function setSelectedOnMap(): void {
  if (loaded && map?.getLayer("municipalities-selected")) {
    map.setFilter("municipalities-selected", ["==", ["get", "ibge_code"], selectedCode]);
  }
}

function showMunicipality(code: string, fly = false): void {
  const feat = filtered.find((f) => f.properties.ibge_code === code);
  if (!feat) return;
  const p = feat.properties;
  selectedCode = code;
  setSelectedOnMap();
  if (fly && map) map.flyTo({ center: feat.geometry.coordinates, zoom: Math.max(map.getZoom(), 8.5), duration: 650 });

  const chips = p.centers
    .map(
      (c) => `
      <li>
        <button type="button" class="clickable-chip" data-dossier="${escapeHTML(c.center_id)}" title="${escapeHTML(c.name)}">
          ${renderProgramGlyphSVG(c.program, 11)} ${escapeHTML(truncate(c.acronym, 22))}
        </button>
        <span class="detail-meta">${escapeHTML((c.activity_types ?? []).join(", "))}${c.total_researchers ? `, <span class="mono">${formatInt(c.total_researchers)}</span> pesq.` : ""}</span>
      </li>`
    )
    .join("");
  const rank = filtered
    .map((f, i) => {
      const q = f.properties;
      return `<li class="rank-item${q.ibge_code === code ? " active" : ""}" data-code="${escapeHTML(q.ibge_code)}" tabindex="0" role="button">
          <span class="rank-name"><span class="mono">${i + 1}.</span> ${escapeHTML(q.name)}</span>
          <span class="rank-count mono">${formatInt(q.center_count)}</span>
          <span class="rank-sub"><span class="mono">${formatInt(q.sede_count)}</span> sedes, <span class="mono">${formatInt(q.atuacao_count)}</span> atuações</span>
        </li>`;
    })
    .join("");

  const body = wb.openInspector(`
    <p class="detail-meta">Município <span class="mono">${escapeHTML(p.ibge_code)}</span></p>
    <h2>${escapeHTML(p.name)}</h2>
    <dl class="kv">
      <dt>Centros</dt><dd class="mono">${formatInt(p.center_count)}</dd>
      <dt>Sedes</dt><dd class="mono">${formatInt(p.sede_count)}</dd>
      <dt>Atuações</dt><dd class="mono">${formatInt(p.atuacao_count)}</dd>
      <dt>Pesquisadores (soma)</dt><dd class="mono">${formatInt(p.researchers_sum)}</dd>
    </dl>
    <h3>Centros no município</h3>
    <ul class="map-centers">${chips}</ul>
    <h3>Municípios do recorte (${formatInt(filtered.length)})</h3>
    <ol class="rank-list">${rank}</ol>`);
  wireDossierButtons(body);
  body.querySelectorAll<HTMLElement>(".rank-item").forEach((li) => {
    const go = () => {
      const c = li.dataset["code"];
      if (c) showMunicipality(c, true);
    };
    li.addEventListener("click", go);
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        go();
      }
    });
  });
  body.querySelector(".rank-item.active")?.scrollIntoView({ block: "nearest" });
  body.scrollTop = 0;
}

function update(): void {
  filtered = filterFeatures();
  const centers = new Set(filtered.flatMap((f) => f.properties.centers.map((c) => c.center_id)));
  wb.setCounter(`${formatInt(filtered.length)} municípios, ${formatInt(centers.size)} centros`);
  wb.setFilterBadge(Number(Boolean(programSelect.value)));
  if (loaded && map) {
    (map.getSource("municipalities") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: filtered,
    } as GeoJSON.FeatureCollection);
  }
  if (selectedCode && filtered.some((f) => f.properties.ibge_code === selectedCode)) {
    if (wb.isInspectorOpen()) showMunicipality(selectedCode);
  } else if (selectedCode) {
    wb.closeInspector();
  }
}

/** Gestos cooperativos só fora da bancada travada e fora da tela cheia. */
function applyGestures(): void {
  if (!map) return;
  if (wb.wheelZoomAllowed()) map.cooperativeGestures.disable();
  else map.cooperativeGestures.enable();
}

function initMap(): void {
  const m = new maplibregl.Map({
    container: canvasEl,
    style: BASEMAP,
    center: [-48.2, -22.5],
    zoom: INITIAL_ZOOM,
    attributionControl: { compact: true },
    cooperativeGestures: !wb.wheelZoomAllowed(),
    dragRotate: false,
    pitchWithRotate: false,
    locale: {
      "CooperativeGesturesHandler.WindowsHelpText": "Use Ctrl + scroll ou os botões + / − para zoom",
      "CooperativeGesturesHandler.MacHelpText": "Use ⌘ + scroll ou os botões + / − para zoom",
      "CooperativeGesturesHandler.MobileHelpText": "Use dois dedos para mover o mapa",
    },
  });
  map = m;
  m.touchZoomRotate.disableRotation();

  const popup: Popup = new maplibregl.Popup({
    closeButton: false,
    closeOnClick: false,
    className: "atlas-popup",
    offset: 14,
    maxWidth: "260px",
  });

  m.on("error", (e) => {
    if (loaded) return;
    console.warn("Mapa base indisponível", e.error);
    if (!canvasEl.querySelector(".state-error")) {
      canvasEl.insertAdjacentHTML(
        "afterbegin",
        stateHTML("error", "O mapa base não carregou. Os municípios continuam disponíveis pelo inspetor.")
      );
    }
  });

  m.on("zoom", () => hud.setZoomPct(Math.pow(2, m.getZoom() - INITIAL_ZOOM) * 100));

  m.on("load", () => {
    loaded = true;
    for (const l of m.getStyle().layers ?? []) {
      if (l.type === "symbol") m.setPaintProperty(l.id, "text-opacity", 0.45);
    }
    const cool = toRGB(COLORS.instrument);
    const amber = toRGB(COLORS.person);
    m.addSource("municipalities", {
      type: "geojson",
      data: { type: "FeatureCollection", features: filtered } as GeoJSON.FeatureCollection,
    });
    m.addLayer({
      id: "municipalities-circles",
      type: "circle",
      source: "municipalities",
      paint: {
        "circle-radius": RADIUS as unknown as number,
        "circle-color": cool,
        "circle-opacity": 0.55,
        "circle-stroke-width": 1.25,
        "circle-stroke-color": cool,
      },
    });
    m.addLayer({
      id: "municipalities-selected",
      type: "circle",
      source: "municipalities",
      filter: ["==", ["get", "ibge_code"], selectedCode],
      paint: {
        "circle-radius": RADIUS as unknown as number,
        "circle-color": amber,
        "circle-opacity": 0.85,
        "circle-stroke-width": 2,
        "circle-stroke-color": amber,
      },
    });
    m.addLayer({
      id: "municipalities-labels",
      type: "symbol",
      source: "municipalities",
      layout: {
        "text-field": ["concat", ["get", "name"], " (", ["to-string", ["get", "center_count"]], ")"],
        "text-size": 11,
        "text-offset": [0, 1.4],
        "text-anchor": "top",
        "text-optional": true,
      },
      paint: {
        "text-color": toRGB(COLORS.ink2),
        "text-halo-color": toRGB(COLORS.paper3),
        "text-halo-width": 1.4,
      },
    });

    const codeOf = (e: MapLayerMouseEvent) => String(e.features?.[0]?.properties?.["ibge_code"] ?? "");
    m.on("mousemove", "municipalities-circles", (e) => {
      m.getCanvas().style.cursor = "pointer";
      const feat = filtered.find((f) => f.properties.ibge_code === codeOf(e));
      if (!feat) return;
      const p = feat.properties;
      popup
        .setLngLat(feat.geometry.coordinates)
        .setHTML(
          `<strong>${escapeHTML(p.name)}</strong><br/><span class="mono">${formatInt(p.center_count)}</span> ${p.center_count === 1 ? "centro" : "centros"}: <span class="mono">${formatInt(p.sede_count)}</span> sedes, <span class="mono">${formatInt(p.atuacao_count)}</span> atuações`
        )
        .addTo(m);
    });
    m.on("mouseleave", "municipalities-circles", () => {
      m.getCanvas().style.cursor = "";
      popup.remove();
    });
    m.on("click", (e) => {
      const hit = m.queryRenderedFeatures(e.point, { layers: ["municipalities-circles"] });
      const code = String(hit[0]?.properties?.["ibge_code"] ?? "");
      if (code) showMunicipality(code);
      else if (selectedCode) wb.closeInspector();
    });

    if (selectedCode) setSelectedOnMap();
  });

  wb.onLockChange(applyGestures);
  document.addEventListener("fullscreenchange", applyGestures);
  observeSize(canvasEl, () => m.resize());
}

wb.onInspectorClose(() => {
  selectedCode = "";
  setSelectedOnMap();
});

async function init(): Promise<void> {
  renderLegend();
  programSelect.value = getState().program;
  const [summary, geojson] = await Promise.all([
    fetchJSON<Summary>("data/summary.json"),
    fetchJSON<MapData>("data/map.json"),
  ]);
  raw = geojson;
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  update();

  if (typeof maplibregl === "undefined") {
    canvasEl.innerHTML = stateHTML("error", "A biblioteca do mapa não carregou. Confira a conexão e recarregue a página.");
    hud.setZoomEnabled(false);
    hud.setFitEnabled(false);
  } else {
    initMap();
    hud.setZoomPct(100);
  }

  document.querySelectorAll<HTMLButtonElement>(".wb-modes button[data-layer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const v = btn.dataset["layer"];
      layer = v === "sede" || v === "atuacao" ? v : "all";
      document
        .querySelectorAll<HTMLButtonElement>(".wb-modes button[data-layer]")
        .forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      update();
    });
  });
  programSelect.addEventListener("change", () => {
    setState({ program: programSelect.value });
    update();
  });
  byId("map-reset").addEventListener("click", () => {
    programSelect.value = "";
    setState({ program: "" });
    update();
  });
}

init().catch((err: unknown) => {
  console.error(err);
  canvasEl.innerHTML = stateHTML(
    "error",
    `Não foi possível carregar o mapa (${err instanceof Error ? err.message : String(err)}).`
  );
});
