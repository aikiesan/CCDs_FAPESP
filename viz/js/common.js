/**
 * Codificação visual única (paleta Okabe-Ito amigável a daltônicos + forma por programa)
 * compartilhada por todas as páginas de viz/.
 */

export const PROGRAM_ENCODING = {
  CCD: { label: "CCD", color: "#0072B2", shape: "circle" },
  CEPID: { label: "CEPID", color: "#D55E00", shape: "square" },
  CPE: { label: "CPE", color: "#009E73", shape: "triangle" },
  CPA: { label: "CPA", color: "#009E73", shape: "triangle" },
  other: { label: "Outro / a confirmar", color: "#6C757D", shape: "diamond" },
};

export const CONFIDENCE_LABELS = {
  confirmed: "Confirmado",
  probable: "Provável",
  to_verify: "A verificar",
};

export function getProgramStyle(program) {
  return PROGRAM_ENCODING[program] || PROGRAM_ENCODING.other;
}

export function renderProgramGlyphSVG(program, size = 14) {
  const { color, shape } = getProgramStyle(program);
  const half = size / 2;
  let inner = "";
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

export function renderProgramLegend(container) {
  if (!container) return;
  const items = [
    ["CCD", "CCD"],
    ["CEPID", "CEPID"],
    ["CPE", "CPE / CPA"],
    ["other", "Outro / a confirmar"],
  ];
  container.innerHTML = items
    .map(
      ([code, text]) =>
        `<span class="legend-item">${renderProgramGlyphSVG(code, 14)}<span>${text}</span></span>`
    )
    .join("");
}

export async function fetchJSON(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Falha ao carregar ${path}: HTTP ${response.status}`);
  }
  return response.json();
}

export function renderUnverifiedBanner(bannerEl, summary) {
  if (!bannerEl || !summary || !summary.has_unverified_records) return;
  bannerEl.hidden = false;
  bannerEl.textContent =
    "Inventário em construção: registros marcados como \"A verificar\" ou \"Provável\" aguardam confirmação documental na BV FAPESP, nos editais e nas páginas oficiais dos centros.";
}

export function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
