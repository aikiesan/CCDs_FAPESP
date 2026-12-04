/** MapLibre GL vem do CDN em tempo de execução (map.html); do npm vêm só os tipos. */
declare global {
  const maplibregl: typeof import("maplibre-gl");
}

export {};
