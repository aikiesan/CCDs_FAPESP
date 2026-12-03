import { escapeHTML, fetchJSON, renderUnverifiedBanner } from "./common.js";

function showMunicipalityDetail(props) {
  const detail = document.getElementById("map-detail");
  const centers = typeof props.centers === "string" ? JSON.parse(props.centers) : props.centers || [];
  const items = centers
    .map(
      (c) =>
        `<li><strong>${escapeHTML(c.acronym)}</strong> (${escapeHTML(c.program)}) — ${escapeHTML(
          (c.activity_types || []).join(", ")
        )}</li>`
    )
    .join("");
  detail.innerHTML = `
    <h2>${escapeHTML(props.name)} <span class="mono">(${escapeHTML(props.ibge_code)})</span></h2>
    <p><strong>Centros atuando:</strong> ${escapeHTML(props.center_count)}</p>
    <ul>${items || "<li>Nenhum centro vinculado.</li>"}</ul>
  `;
}

async function init() {
  const [summary, geojson] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/map.json"),
  ]);
  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  document.getElementById("map-count").textContent = `${geojson.features.length} município(s) mapeado(s)`;

  const map = new maplibregl.Map({
    container: "map-canvas",
    style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
    center: [-48.2, -22.5],
    zoom: 6.2,
  });

  map.addControl(new maplibregl.NavigationControl(), "top-right");

  map.on("load", () => {
    map.addSource("municipalities", {
      type: "geojson",
      data: geojson,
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
          8,
          4,
          16,
          10,
          24,
        ],
        "circle-color": [
          "interpolate",
          ["linear"],
          ["get", "center_count"],
          1,
          "#56B4E9",
          2,
          "#0072B2",
          4,
          "#D55E00",
        ],
        "circle-opacity": 0.85,
        "circle-stroke-width": 1.5,
        "circle-stroke-color": "#ffffff",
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

    if (geojson.features.length) {
      showMunicipalityDetail(geojson.features[0].properties);
    }
  });
}

init().catch((err) => {
  console.error(err);
  document.getElementById("map-detail").textContent = "Erro ao carregar o mapa.";
});
