/**
 * Dossiê do centro: painel deslizante acessível de qualquer página (cabeçalho, inspetor,
 * células, barras). Vive dentro do elemento em tela cheia quando houver um, para que
 * continue utilizável no modo tela cheia nativo.
 */
import {
  CONFIDENCE_LABELS,
  OUTPUT_TYPE_LABELS,
  STATUS_LABELS,
  escapeHTML,
  fetchJSON,
  formatInt,
  formatScore,
  overlayHost,
  renderProgramGlyphSVG,
  renderSdgBadges,
} from "./common";
import type { Center, CenterOutput } from "./types";

let centersIndex: Promise<Map<string, Center>> | null = null;

export function getCentersIndex(): Promise<Map<string, Center>> {
  if (!centersIndex) {
    centersIndex = fetchJSON<Center[]>("data/centers.json").then(
      (list) => new Map(list.map((c) => [c.center_id, c]))
    );
  }
  return centersIndex;
}

let backdrop: HTMLDivElement | null = null;
let drawer: HTMLElement | null = null;
let returnFocus: HTMLElement | null = null;

function ensureDOM(): { backdrop: HTMLDivElement; drawer: HTMLElement } {
  if (!backdrop || !drawer) {
    backdrop = document.createElement("div");
    backdrop.className = "dossier-backdrop";
    backdrop.hidden = true;
    backdrop.addEventListener("click", closeDossier);

    drawer = document.createElement("aside");
    drawer.className = "dossier-drawer";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-label", "Dossiê do centro");
    drawer.tabIndex = -1;
    drawer.hidden = true;
  }
  const host = overlayHost();
  if (backdrop.parentElement !== host) host.append(backdrop, drawer);
  return { backdrop, drawer };
}

export function isDossierOpen(): boolean {
  return Boolean(drawer && !drawer.hidden);
}

export function closeDossier(): void {
  if (backdrop) backdrop.hidden = true;
  if (drawer) drawer.hidden = true;
  returnFocus?.focus({ preventScroll: true });
  returnFocus = null;
}

function list<T>(items: T[] | undefined, render: (item: T) => string, empty: string, tag = "ul"): string {
  if (!items?.length) return `<p class="detail-meta">${escapeHTML(empty)}</p>`;
  const inner = items.map(render).join("");
  return tag === "ul" ? `<ul>${inner}</ul>` : `<div class="inline-list">${inner}</div>`;
}

function confidenceTag(conf: string): string {
  const cls = conf === "confirmed" ? "tag tag-confirmed" : conf === "to_verify" ? "tag tag-verify" : "tag";
  return `<span class="${cls}">${escapeHTML(CONFIDENCE_LABELS[conf] ?? conf)}</span>`;
}

function renderOutput(o: CenterOutput): string {
  const type = OUTPUT_TYPE_LABELS[o.type] ?? o.type;
  const meta = [type, o.year ? String(o.year) : ""].filter(Boolean).join(", ");
  return `<li class="output-item">
      <span class="output-title">${escapeHTML(o.title)}</span>
      <span class="output-meta"><span class="detail-meta">${escapeHTML(meta)}</span>${confidenceTag(o.confidence)}</span>
    </li>`;
}

function renderOutputsSection(c: Center): string {
  const outputs = c.outputs ?? [];
  // O levantamento de entregas cobriu só os CCDs: nos demais programas a seção some.
  if (!outputs.length && c.program !== "CCD") return "";
  return `
    <div class="dossier-section">
      <h3>Entregas de políticas públicas${outputs.length ? ` (${outputs.length})` : ""}</h3>
      ${
        outputs.length
          ? `<ul class="output-list">${outputs.map(renderOutput).join("")}</ul>`
          : `<p class="detail-meta">Nenhuma entrega a órgão público localizada nas fontes oficiais até agora.</p>`
      }
    </div>`;
}

function renderCenter(c: Center): string {
  const confLabel = CONFIDENCE_LABELS[c.confidence] ?? c.confidence;
  const confClass =
    c.confidence === "confirmed" ? "tag tag-confirmed" : c.confidence === "to_verify" ? "tag tag-verify" : "tag";
  const statusLabel = STATUS_LABELS[c.status] ?? (c.status || "Não informado");
  const port = c.portfolio ?? {
    total_researchers: 0,
    linked_fellowships_active: 0,
    linked_fellowships_ended: 0,
    linked_subgrants_active: 0,
    linked_subgrants_ended: 0,
  };
  const fellowships = (port.linked_fellowships_active || 0) + (port.linked_fellowships_ended || 0);
  const subgrants = (port.linked_subgrants_active || 0) + (port.linked_subgrants_ended || 0);
  const period =
    c.start_date || c.end_date
      ? `${c.start_date || "?"} a ${c.end_date || "?"}`
      : c.start_year || c.end_year
        ? `${c.start_year || "?"} a ${c.end_year || "?"}`
        : "Não informado";
  const themes = c.themes ?? [];

  return `
    <div class="dossier-head">
      <div class="program-cell">
        ${renderProgramGlyphSVG(c.program, 14)}
        <span>${escapeHTML(c.program)}</span>
        <span class="${confClass}">${escapeHTML(confLabel)}</span>
        <span class="tag">${escapeHTML(statusLabel)}</span>
      </div>
      <button type="button" class="dossier-close" data-dossier-close>Fechar (Esc)</button>
    </div>
    <h2>${escapeHTML(c.acronym)}</h2>
    <p>${escapeHTML(c.name)}</p>
    ${c.url ? `<p><a href="${escapeHTML(c.url)}" target="_blank" rel="noopener">${escapeHTML(c.url)}</a></p>` : ""}

    <div class="dossier-grid">
      <div><div class="dossier-kv-label">Processo FAPESP</div><div class="dossier-kv-val mono">${escapeHTML(c.fapesp_process || "Não localizado")}</div></div>
      <div><div class="dossier-kv-label">Vigência</div><div class="dossier-kv-val mono">${escapeHTML(period)}</div></div>
      <div><div class="dossier-kv-label">Sede institucional</div><div class="dossier-kv-val">${escapeHTML([c.host_institution, c.host_unit, c.city].filter(Boolean).join(", ") || "Não informado")}</div></div>
      <div><div class="dossier-kv-label">Coordenação</div><div class="dossier-kv-val">${escapeHTML(c.coordinator || "Não informado")}</div></div>
      <div><div class="dossier-kv-label">Pesquisadores na BV</div><div class="dossier-kv-val mono">${formatInt(port.total_researchers)} (${formatInt(c.real_degree)} conexões reais)</div></div>
      <div><div class="dossier-kv-label">Bolsas e sub-auxílios</div><div class="dossier-kv-val mono">${formatInt(fellowships)} bolsas (${formatInt(port.linked_fellowships_active)} ativas), ${formatInt(subgrants)} auxílios</div></div>
    </div>

    <div class="inline-list">
      <a class="btn-link" href="network.html?center=${encodeURIComponent(c.center_id)}">Abrir a rede do centro</a>
      <a class="btn-secondary" href="timeline.html?center=${encodeURIComponent(c.center_id)}">Ver na linha do tempo</a>
    </div>

    ${c.summary ? `<p class="detail-meta">${escapeHTML(c.summary)}</p>` : ""}

    <div class="dossier-section">
      <h3>Órgãos públicos parceiros e secretarias</h3>
      ${list(
        c.partners,
        (p) => `<li><strong>${escapeHTML(p.acronym)}</strong>, ${escapeHTML(p.role)} <span class="detail-meta">(secretaria: ${escapeHTML(p.root_acronym)})</span></li>`,
        "Nenhum órgão público parceiro registrado."
      )}
    </div>

    <div class="dossier-section">
      <h3>Problemas públicos declarados</h3>
      ${list(
        c.problems,
        (pr) =>
          `<li><strong>${escapeHTML(pr.label)}</strong>${renderSdgBadges(pr.sdg)}${pr.evidence ? `<br><span class="detail-meta">${escapeHTML(pr.evidence)}</span>` : ""}</li>`,
        "Problema público ainda não codificado separadamente."
      )}
    </div>
${renderOutputsSection(c)}

    <div class="dossier-section">
      <h3>Temas e assuntos (${themes.length})</h3>
      ${list(
        themes.slice(0, 14),
        (t) => `<span class="tag">${escapeHTML(t.label)}</span>`,
        "Sem temas registrados.",
        "div"
      )}${themes.length > 14 ? `<span class="detail-meta">+${themes.length - 14} temas</span>` : ""}
    </div>

    <div class="dossier-section">
      <h3>Principais colaborações reais (pesquisadores em comum)</h3>
      ${list(
        c.top_real_neighbors,
        (n) => `<button type="button" class="clickable-chip" data-center-jump="${escapeHTML(n.center_id)}">${escapeHTML(n.acronym)} (${formatInt(n.shared_people)} pesq.)</button>`,
        "Sem pesquisadores compartilhados identificados na BV FAPESP.",
        "div"
      )}
    </div>

    <div class="dossier-section">
      <h3>Principais lacunas potenciais</h3>
      ${list(
        c.top_gap_neighbors,
        (n) => `<button type="button" class="clickable-chip" data-kind="gap" data-center-jump="${escapeHTML(n.center_id)}">${escapeHTML(n.acronym)} (lacuna ${formatScore(n.gap_score)})</button>`,
        "Sem arestas de lacuna registradas.",
        "div"
      )}
    </div>`;
}

export async function openCenterDossier(centerId: string): Promise<void> {
  const { backdrop: bd, drawer: dr } = ensureDOM();
  if (!isDossierOpen()) returnFocus = document.activeElement as HTMLElement | null;
  bd.hidden = false;
  dr.hidden = false;
  dr.innerHTML = `<p class="detail-meta">Carregando dossiê de <span class="mono">${escapeHTML(centerId)}</span>…</p>`;

  let center: Center | undefined;
  try {
    center = (await getCentersIndex()).get(centerId);
  } catch (err) {
    dr.innerHTML = `<button type="button" class="dossier-close" data-dossier-close>Fechar (Esc)</button><p class="state-error" role="alert">Não foi possível carregar os centros (${escapeHTML((err as Error).message)}).</p>`;
  }
  if (center) {
    dr.innerHTML = renderCenter(center);
  } else if (!dr.querySelector(".state-error")) {
    dr.innerHTML = `<button type="button" class="dossier-close" data-dossier-close>Fechar (Esc)</button><p>Centro não encontrado: ${escapeHTML(centerId)}</p>`;
  }
  dr.scrollTop = 0;
  dr.querySelectorAll<HTMLElement>("[data-dossier-close]").forEach((b) => b.addEventListener("click", closeDossier));
  dr.querySelectorAll<HTMLElement>("[data-center-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset["centerJump"];
      if (id) void openCenterDossier(id);
    });
  });
  dr.focus({ preventScroll: true });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && isDossierOpen()) {
    e.stopImmediatePropagation();
    closeDossier();
  }
}, true);
