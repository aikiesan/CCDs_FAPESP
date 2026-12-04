import {
  COLORS,
  escapeHTML,
  fetchJSON,
  formatInt,
  openCenterDossier,
  renderProgramGlyphSVG,
  renderUnverifiedBanner,
} from "./common.js";

let rawGeojson = null;
let currentLayer = "all";
let currentProgram = "";
let selectedCode = "";
let map = null;
let mapLoaded = false;

const DARK_BASEMAP = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

/** Converte um token CSS (oklch) para rgb() lido de um pixel, já que o maplibre não interpreta oklch. */
let colorCtx = null;
function toRGB(color, alpha = 1) {
  if (!colorCtx) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    colorCtx = canvas.getContext("2d", { willReadFrequently: true });
  }
  colorCtx.clearRect(0, 0, 1, 1);
  colorCtx.fillStyle = color;
  colorCtx.fillRect(0, 0, 1, 1);
  const [r, g, b] = colorCtx.getImageData(0, 0, 1, 1).data;
  return alpha < 1 ? `rgba(${r}, ${g}, ${b}, ${alpha})` : `rgb(${r}, ${g}, ${b})`;
}

function renderMapLegend() {
  const legend = document.getElementById("map-legend");
  const item = (color, text, cls = "dot") => {
    const el = document.createElement("span");
    el.className = "legend-item";
    const sw = document.createElement("span");
    sw.className = `legend-swatch ${cls}`;
    sw.style.background = color;
    const label = document.createElement("span");
    label.textContent = text;
    el.append(sw, label);
    return el;
  };
  legend.replaceChildren(
    item(COLORS.instrument, "Centros por município, pela área"),
    item(COLORS.person, "Município selecionado")
  );
}

function shortLabel(text, max = 22) {
  const t = String(text || "");
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function setSelectedOnMap() {
  if (mapLoaded && map.getLayer("municipalities-selected")) {
    map.setFilter("municipalities-selected", ["==", ["get", "ibge_code"], selectedCode || ""]);
  }
}

function filterGeojson() {
  const features = [];
  for (const feat of rawGeojson.features || []) {
    const props = feat.properties || {};
    const centers = (props.centers || []).filter((c) => {
      if (currentProgram) {
        if (currentProgram === "CPA") {
          if (c.program !== "CPA" && c.program !== "CPE") return false;
        } else if (c.program !== currentProgram) {
          return false;
        }
      }
      const acts = c.activity_types || [];
      if (currentLayer === "sede") return acts.includes("sede");
      if (currentLayer === "atuacao") return acts.some((a) => a !== "sede");
      return true;
    });
    if (!centers.length) continue;

    const sedes = centers.filter((c) => (c.activity_types || []).includes("sede")).length;
    const atuacao = centers.filter((c) => (c.activity_types || []).some((a) => a !== "sede")).length;
    features.push({
      type: "Feature",
      geometry: feat.geometry,
      properties: {
        ibge_code: props.ibge_code,
        name: props.name,
        center_count: centers.length,
        sede_count: sedes,
        atuacao_count: atuacao,
        researchers_sum: centers.reduce((acc, c) => acc + Number(c.total_researchers || 0), 0),
        centers,
      },
    });
  }
  features.sort((a, b) => b.properties.center_count - a.properties.center_count || a.properties.name.localeCompare(b.properties.name));
  return { type: "FeatureCollection", features };
}

function showMunicipalityDetail(props) {
  selectedCode = props.ibge_code;
  document.querySelectorAll(".rank-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.code === selectedCode);
  });
  setSelectedOnMap();

  const detail = document.getElementById("map-detail");
  const centers = typeof props.centers === "string" ? JSON.parse(props.centers) : props.centers || [];
  const items = centers
    .map(
      (c) => `
      <li>
        <button type="button" class="clickable-chip" data-cid="${escapeHTML(c.center_id)}" title="${escapeHTML(c.acronym)}">
          ${renderProgramGlyphSVG(c.program, 11)} ${escapeHTML(shortLabel(c.acronym))}
        </button>
        <span class="detail-meta">${escapeHTML((c.activity_types || []).join(", "))}${c.total_researchers ? `, <span class="mono">${formatInt(c.total_researchers)}</span> pesq.` : ""}</span>
      </li>`
    )
    .join("");

  detail.innerHTML = `
    <h3>${escapeHTML(props.name)} <span class="mono">(${escapeHTML(props.ibge_code)})</span></h3>
    <p>
      <strong><span class="mono">${formatInt(props.center_count)}</span> centro(s)</strong>
      <span class="detail-meta">(<span class="mono">${formatInt(props.sede_count)}</span> sedes, <span class="mono">${formatInt(props.atuacao_count)}</span> atuações)</span>
    </p>
    <ul>${items}</ul>
  `;
  detail.querySelectorAll("[data-cid]").forEach((btn) => {
    btn.addEventListener("click", () => openCenterDossier(btn.getAttribute("data-cid")));
  });
}

function renderRankList(filtered) {
  const feats = filtered.features || [];
  document.getElementById("muni-count").textContent = formatInt(feats.length);
  document.getElementById("map-count").textContent = `${formatInt(feats.length)} município(s) no recorte`;

  const list = document.getElementById("muni-rank-list");
  if (!feats.length) {
    list.innerHTML = `<li class="state-empty">Nenhum município para o filtro selecionado.</li>`;
    document.getElementById("map-detail").innerHTML = `<h3>Centros no município</h3><p class="state-empty">Nenhum dado.</p>`;
    selectedCode = "";
    setSelectedOnMap();
    return;
  }

  list.innerHTML = feats
    .map((f) => {
      const p = f.properties;
      return `
        <li class="rank-item${p.ibge_code === selectedCode ? " active" : ""}" data-code="${escapeHTML(p.ibge_code)}">
          <span class="rank-name">${escapeHTML(p.name)}</span>
          <span class="rank-count mono">${formatInt(p.center_count)}</span>
          <span class="rank-sub"><span class="mono">${formatInt(p.sede_count)}</span> sedes, <span class="mono">${formatInt(p.atuacao_count)}</span> atuações</span>
        </li>`;
    })
    .join("");

  list.querySelectorAll(".rank-item").forEach((li) => {
    li.addEventListener("click", () => {
      const feat = feats.find((f) => f.properties.ibge_code === li.dataset.code);
      if (!feat) return;
      showMunicipalityDetail(feat.properties);
      if (mapLoaded && feat.geometry?.coordinates) {
        map.flyTo({ center: feat.geometry.coordinates, zoom: Math.max(map.getZoom(), 8.5), duration: 650 });
      }
    });
  });

  const currentFeat = feats.find((f) => f.properties.ibge_code === selectedCode) || feats[0];
  showMunicipalityDetail(currentFeat.properties);
}

function updateMapAndList() {
  const filtered = filterGeojson();
  renderRankList(filtered);
  if (mapLoaded && map.getSource("municipalities")) {
    map.getSource("municipalities").setData(filtered);
  }
}

async function init() {
  const [summary, geojson] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/map.json"),
  ]);
  rawGeojson = geojson;
  renderMapLegend();
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);

  map = new maplibregl.Map({
    container: "map-canvas",
    style: DARK_BASEMAP,
    center: [-48.2, -22.5],
    zoom: 6.1,
  });
  map.addControl(new maplibregl.NavigationControl(), "top-right");
  map.on("error", (e) => {
    if (mapLoaded) return;
    console.warn("Mapa base indisponível", e && e.error);
    const canvas = document.getElementById("map-canvas");
    if (!canvas.querySelector(".state-error")) {
      const note = document.createElement("p");
      note.className = "state-error";
      note.textContent = "O mapa base não carregou. A lista de municípios ao lado continua válida.";
      canvas.prepend(note);
    }
  });

  map.on("load", () => {
    mapLoaded = true;
    // Rótulos do mapa base recuam para não competir com os municípios do atlas.
    for (const layer of map.getStyle().layers || []) {
      if (layer.type === "symbol") map.setPaintProperty(layer.id, "text-opacity", 0.45);
    }
    const filtered = filterGeojson();
    const cool = toRGB(COLORS.instrument);
    const amber = toRGB(COLORS.person);
    const ground = toRGB(COLORS.paper3);
    map.addSource("municipalities", {
      type: "geojson",
      data: filtered,
    });

    map.addLayer({
      id: "municipalities-circles",
      type: "circle",
      source: "municipalities",
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["get", "center_count"],
          1,
          7,
          5,
          14,
          20,
          22,
          75,
          32,
        ],
        "circle-color": cool,
        "circle-opacity": 0.55,
        "circle-stroke-width": 1.25,
        "circle-stroke-color": cool,
      },
    });

    map.addLayer({
      id: "municipalities-selected",
      type: "circle",
      source: "municipalities",
      filter: ["==", ["get", "ibge_code"], selectedCode || ""],
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["get", "center_count"],
          1,
          7,
          5,
          14,
          20,
          22,
          75,
          32,
        ],
        "circle-color": amber,
        "circle-opacity": 0.85,
        "circle-stroke-width": 2,
        "circle-stroke-color": amber,
      },
    });

    map.addLayer({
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
        "text-halo-color": ground,
        "text-halo-width": 1.4,
      },
    });

    map.on("click", "municipalities-circles", (e) => {
      if (e.features && e.features.length) {
        showMunicipalityDetail(e.features[0].properties);
      }
    });
    map.on("mouseenter", "municipalities-circles", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "municipalities-circles", () => {
      map.getCanvas().style.cursor = "";
    });
  });

  document.querySelectorAll(".segmented button").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentLayer = btn.dataset.layer;
      document.querySelectorAll(".segmented button").forEach((b) => {
        b.setAttribute("aria-pressed", String(b === btn));
      });
      updateMapAndList();
    });
  });

  document.getElementById("map-program").addEventListener("change", (e) => {
    currentProgram = e.target.value;
    updateMapAndList();
  });

  updateMapAndList();
}

init().catch((err) => {
  console.error(err);
  const msg = `Não foi possível carregar o mapa (${err.message}).`;
  document.getElementById("muni-rank-list").innerHTML = "";
  const detail = document.getElementById("map-detail");
  detail.innerHTML = "";
  const p = document.createElement("p");
  p.className = "state-error";
  p.textContent = msg;
  detail.append(p);
});
