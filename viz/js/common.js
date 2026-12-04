/**
 * Núcleo compartilhado do atlas visual CCDs_FAPESP:
 * cores lidas dos tokens CSS (âmbar = pessoas e seleção, azul frio = medidas calculadas),
 * forma única por programa, formatação pt-BR e o dossiê do centro.
 */

export function cssVar(name, fallback = "currentColor") {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** Cores de dados, resolvidas dos tokens em css/style.css. */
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
  get mark() { return cssVar("--color-mark"); },
  get markSoft() { return cssVar("--color-mark-soft"); },
  get ok() { return cssVar("--color-ok"); },
  get bad() { return cssVar("--color-bad"); },
  get accentSoft() { return cssVar("--color-accent-soft"); },
  get coolSoft() { return cssVar("--color-cool-soft"); },
};

const PROGRAM_TOKENS = {
  CCD: { label: "CCD", token: "--color-series-1", shape: "circle" },
  CEPID: { label: "CEPID", token: "--color-series-2", shape: "square" },
  CPE: { label: "CPE", token: "--color-series-3", shape: "triangle" },
  CPA: { label: "CPA", token: "--color-series-3", shape: "triangle" },
  other: { label: "Outro, a confirmar", token: "--color-series-other", shape: "diamond" },
};

/** Programa: forma + rampa de luminosidade do azul frio (cor resolvida na leitura). */
export const PROGRAM_ENCODING = Object.fromEntries(
  Object.entries(PROGRAM_TOKENS).map(([k, v]) => [
    k,
    {
      label: v.label,
      shape: v.shape,
      token: v.token,
      get color() { return cssVar(v.token); },
    },
  ])
);

export const CONFIDENCE_LABELS = {
  confirmed: "Confirmado",
  probable: "Provável",
  to_verify: "A verificar",
};

export const STATUS_LABELS = {
  active: "Em andamento",
  ended: "Concluído",
  planned: "Planejado",
  unknown: "Não informado",
};

export const NIPE_CENTER_IDS = new Set(["cp2b", "cep", "cepil", "cpplei", "cpten"]);

export function getProgramStyle(program) {
  return PROGRAM_ENCODING[program] || PROGRAM_ENCODING.other;
}

export function renderProgramGlyphSVG(program, size = 13) {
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
    ["CPA", "CPA e CPE"],
    ["other", "Outro"],
  ];
  container.innerHTML = items
    .map(
      ([code, text]) =>
        `<span class="legend-item">${renderProgramGlyphSVG(code, 13)}<span>${text}</span></span>`
    )
    .join("");
}

export function formatInt(value) {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num.toLocaleString("pt-BR") : "0";
}

export function formatScore(value, digits = 3) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "n/d";
  return num.toFixed(digits).replace(".", ",");
}

export function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const jsonCache = new Map();

export async function fetchJSON(path) {
  if (!jsonCache.has(path)) {
    const promise = fetch(path).then((response) => {
      if (!response.ok) {
        throw new Error(`Falha ao carregar ${path}: HTTP ${response.status}`);
      }
      return response.json();
    });
    jsonCache.set(path, promise);
  }
  return jsonCache.get(path);
}

export function renderUnverifiedBanner(bannerEl, summary) {
  if (!bannerEl || !summary || !summary.has_unverified_records) return;
  const unv = (summary.by_confidence && summary.by_confidence.to_verify) || 0;
  if (unv <= 0) return;
  bannerEl.hidden = false;
  bannerEl.textContent =
    `${unv} centros ainda estão marcados como a verificar, quase todos CEPIDs sem ficha na BV FAPESP.`;
}

export function getTooltip() {
  let tip = document.querySelector(".atlas-tooltip");
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "atlas-tooltip";
    document.body.appendChild(tip);
  }
  return {
    show(html, event) {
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

/* ---------- Dossiê Compartilhado do Centro ---------- */

let centersIndexPromise = null;

async function getCentersIndex() {
  if (!centersIndexPromise) {
    centersIndexPromise = fetchJSON("data/centers.json").then((list) => {
      const map = new Map();
      for (const c of list) map.set(c.center_id, c);
      return map;
    });
  }
  return centersIndexPromise;
}

function ensureDossierDOM() {
  let backdrop = document.getElementById("atlas-dossier-backdrop");
  let drawer = document.getElementById("atlas-dossier-drawer");
  if (backdrop && drawer) return { backdrop, drawer };

  backdrop = document.createElement("div");
  backdrop.id = "atlas-dossier-backdrop";
  backdrop.className = "dossier-backdrop";
  backdrop.hidden = true;

  drawer = document.createElement("aside");
  drawer.id = "atlas-dossier-drawer";
  drawer.className = "dossier-drawer";
  drawer.setAttribute("role", "dialog");
  drawer.setAttribute("aria-modal", "true");
  drawer.setAttribute("aria-label", "Dossiê do centro");
  drawer.hidden = true;

  const close = () => {
    backdrop.hidden = true;
    drawer.hidden = true;
  };
  backdrop.addEventListener("click", close);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !drawer.hidden) close();
  });

  document.body.appendChild(backdrop);
  document.body.appendChild(drawer);
  return { backdrop, drawer };
}

export async function openCenterDossier(centerId) {
  const { backdrop, drawer } = ensureDossierDOM();
  backdrop.hidden = false;
  drawer.hidden = false;
  drawer.innerHTML = `<p class="detail-meta">Carregando dossiê de <span class="mono">${escapeHTML(centerId)}</span>…</p>`;

  const idx = await getCentersIndex();
  const c = idx.get(centerId);
  if (!c) {
    drawer.innerHTML = `<button type="button" class="dossier-close" id="dossier-close-btn">Fechar (Esc)</button><p>Centro não encontrado: ${escapeHTML(centerId)}</p>`;
    document.getElementById("dossier-close-btn").onclick = () => {
      backdrop.hidden = true;
      drawer.hidden = true;
    };
    return;
  }

  const confLabel = CONFIDENCE_LABELS[c.confidence] || c.confidence;
  const confClass =
    c.confidence === "confirmed"
      ? "tag tag-confirmed"
      : c.confidence === "to_verify"
        ? "tag tag-verify"
        : "tag";
  const statusLabel = STATUS_LABELS[c.status] || c.status || "Não informado";
  const port = c.portfolio || {};
  const fellowshipsTotal =
    (port.linked_fellowships_active || 0) + (port.linked_fellowships_ended || 0);
  const subgrantsTotal = (port.linked_subgrants_active || 0) + (port.linked_subgrants_ended || 0);
  const period =
    c.start_date || c.end_date
      ? `${c.start_date || "?"} a ${c.end_date || "?"}`
      : c.start_year || c.end_year
        ? `${c.start_year || "?"} a ${c.end_year || "?"}`
        : "Não informado";

  const partnersHTML = (c.partners || []).length
    ? `<ul>${c.partners
        .map(
          (p) =>
            `<li><strong>${escapeHTML(p.acronym)}</strong>, ${escapeHTML(p.role)} <span class="detail-meta">(secretaria: ${escapeHTML(p.root_acronym)})</span></li>`
        )
        .join("")}</ul>`
    : `<p class="detail-meta">Nenhum órgão público parceiro registrado.</p>`;

  const problemsHTML = (c.problems || []).length
    ? `<ul>${c.problems
        .map(
          (pr) =>
            `<li><strong>${escapeHTML(pr.label)}</strong>${pr.evidence ? `<br><span class="detail-meta">${escapeHTML(pr.evidence)}</span>` : ""}</li>`
        )
        .join("")}</ul>`
    : `<p class="detail-meta">Problema público ainda não codificado separadamente.</p>`;

  const themesHTML = (c.themes || []).length
    ? `<div class="inline-list">${c.themes
        .slice(0, 14)
        .map((t) => `<span class="tag">${escapeHTML(t.label)}</span>`)
        .join("")}${c.themes.length > 14 ? `<span class="detail-meta">+${c.themes.length - 14}</span>` : ""}</div>`
    : `<p class="detail-meta">Sem temas registrados.</p>`;

  const realHTML = (c.top_real_neighbors || []).length
    ? `<div class="inline-list">${c.top_real_neighbors
        .map(
          (n) =>
            `<button type="button" class="clickable-chip" data-center-jump="${escapeHTML(n.center_id)}">${escapeHTML(n.acronym)} (${n.shared_people} pesq.)</button>`
        )
        .join("")}</div>`
    : `<p class="detail-meta">Sem pesquisadores compartilhados identificados na BV FAPESP.</p>`;

  const gapHTML = (c.top_gap_neighbors || []).length
    ? `<div class="inline-list">${c.top_gap_neighbors
        .map(
          (n) =>
            `<button type="button" class="clickable-chip" data-kind="gap" data-center-jump="${escapeHTML(n.center_id)}">${escapeHTML(n.acronym)} (lacuna ${formatScore(n.gap_score)})</button>`
        )
        .join("")}</div>`
    : `<p class="detail-meta">Sem arestas de lacuna registradas.</p>`;

  drawer.innerHTML = `
    <button type="button" class="dossier-close" id="dossier-close-btn">Fechar (Esc)</button>
    <div class="program-cell">
      ${renderProgramGlyphSVG(c.program, 14)}
      <span>${escapeHTML(c.program)}</span>
      <span class="${confClass}">${escapeHTML(confLabel)}</span>
      <span class="tag">${escapeHTML(statusLabel)}</span>
    </div>
    <h2>${escapeHTML(c.acronym)}</h2>
    <p>${escapeHTML(c.name)}</p>
    ${c.url ? `<p><a href="${escapeHTML(c.url)}" target="_blank" rel="noopener">${escapeHTML(c.url)}</a></p>` : ""}

    <div class="dossier-grid">
      <div>
        <div class="dossier-kv-label">Processo FAPESP</div>
        <div class="dossier-kv-val mono">${escapeHTML(c.fapesp_process || "Não localizado")}</div>
      </div>
      <div>
        <div class="dossier-kv-label">Vigência</div>
        <div class="dossier-kv-val mono">${escapeHTML(period)}</div>
      </div>
      <div>
        <div class="dossier-kv-label">Sede institucional</div>
        <div class="dossier-kv-val">${escapeHTML([c.host_institution, c.host_unit, c.city].filter(Boolean).join(", ") || "Não informado")}</div>
      </div>
      <div>
        <div class="dossier-kv-label">Coordenação</div>
        <div class="dossier-kv-val">${escapeHTML(c.coordinator || "Não informado")}</div>
      </div>
      <div>
        <div class="dossier-kv-label">Pesquisadores na BV</div>
        <div class="dossier-kv-val mono">${formatInt(port.total_researchers || 0)} (${formatInt(c.real_degree || 0)} conexões reais)</div>
      </div>
      <div>
        <div class="dossier-kv-label">Bolsas e sub-auxílios</div>
        <div class="dossier-kv-val mono">${formatInt(fellowshipsTotal)} bolsas (${formatInt(port.linked_fellowships_active || 0)} ativas), ${formatInt(subgrantsTotal)} auxílios</div>
      </div>
    </div>

    <div class="controls-bar">
      <a class="btn-link" href="network.html?center=${encodeURIComponent(c.center_id)}">Abrir a rede do centro</a>
    </div>

    ${c.summary ? `<p class="detail-meta">${escapeHTML(c.summary)}</p>` : ""}

    <div class="dossier-section">
      <h3>Órgãos públicos parceiros e secretarias</h3>
      ${partnersHTML}
    </div>

    <div class="dossier-section">
      <h3>Problemas públicos declarados</h3>
      ${problemsHTML}
    </div>

    <div class="dossier-section">
      <h3>Temas e assuntos (${(c.themes || []).length})</h3>
      ${themesHTML}
    </div>

    <div class="dossier-section">
      <h3>Principais colaborações reais (pesquisadores em comum)</h3>
      ${realHTML}
    </div>

    <div class="dossier-section">
      <h3>Principais lacunas potenciais</h3>
      ${gapHTML}
    </div>
  `;

  document.getElementById("dossier-close-btn").onclick = () => {
    backdrop.hidden = true;
    drawer.hidden = true;
  };
  drawer.querySelectorAll("[data-center-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openCenterDossier(btn.getAttribute("data-center-jump"));
    });
  });
}
