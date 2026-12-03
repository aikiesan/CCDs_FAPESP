import {
  CONFIDENCE_LABELS,
  escapeHTML,
  fetchJSON,
  renderProgramGlyphSVG,
  renderProgramLegend,
  renderUnverifiedBanner,
} from "./common.js";

function renderKPIs(summary) {
  const c = summary.counts;
  const items = [
    { label: "Centros catalogados", value: c.centers },
    { label: "Parceiros públicos", value: c.public_partners },
    { label: "Problemas públicos", value: c.public_problems },
    { label: "Municípios mapeados", value: c.municipalities },
    { label: "Arestas potenciais", value: c.potential_edges },
    { label: "Lacunas prioritárias", value: c.priority_gap_edges },
  ];
  const container = document.getElementById("kpi-strip");
  container.innerHTML = items
    .map(
      (item) => `
      <div class="kpi-item">
        <div class="kpi-value">${item.value}</div>
        <div class="kpi-label">${escapeHTML(item.label)}</div>
      </div>`
    )
    .join("");
}

function populateFilters(centers) {
  const programSelect = document.getElementById("filter-program");
  const partnerSelect = document.getElementById("filter-partner");
  const hostSelect = document.getElementById("filter-host");

  const programs = [...new Set(centers.map((c) => c.program).filter(Boolean))].sort();
  for (const p of programs) {
    programSelect.insertAdjacentHTML("beforeend", `<option value="${escapeHTML(p)}">${escapeHTML(p)}</option>`);
  }

  const partnersMap = new Map();
  for (const c of centers) {
    for (const p of c.partners || []) {
      partnersMap.set(p.partner_id, p.acronym || p.name);
    }
  }
  for (const [id, label] of [...partnersMap.entries()].sort((a, b) => a[1].localeCompare(b[1]))) {
    partnerSelect.insertAdjacentHTML("beforeend", `<option value="${escapeHTML(id)}">${escapeHTML(label)}</option>`);
  }

  const hosts = [...new Set(centers.map((c) => c.host_institution).filter(Boolean))].sort();
  for (const h of hosts) {
    hostSelect.insertAdjacentHTML("beforeend", `<option value="${escapeHTML(h)}">${escapeHTML(h)}</option>`);
  }
}

function renderTable(centers) {
  const tbody = document.getElementById("centers-tbody");
  if (!centers.length) {
    tbody.innerHTML = `<tr><td colspan="6">Nenhum centro corresponde aos filtros selecionados.</td></tr>`;
    return;
  }

  tbody.innerHTML = centers
    .map((c) => {
      const partnersText = (c.partners || [])
        .map((p) => `${escapeHTML(p.acronym)} (${escapeHTML(p.role)})`)
        .join(", ") || "—";
      const problemsText = (c.problems || []).map((pr) => escapeHTML(pr.label)).join("; ") || "—";
      const confLabel = CONFIDENCE_LABELS[c.confidence] || c.confidence;
      const confClass = c.confidence === "to_verify" ? "tag tag-verify" : "tag";
      const host = [c.host_institution, c.host_unit].filter(Boolean).join(" / ");

      return `
        <tr>
          <td>
            <strong>${escapeHTML(c.acronym)}</strong><br />
            <span class="detail-meta">${escapeHTML(c.name)}</span>
          </td>
          <td>
            <span class="program-cell">
              ${renderProgramGlyphSVG(c.program, 14)}
              <span>${escapeHTML(c.program)}</span>
            </span>
          </td>
          <td>${escapeHTML(host || "—")}</td>
          <td>${partnersText}</td>
          <td>${problemsText}</td>
          <td><span class="${confClass}">${escapeHTML(confLabel)}</span></td>
        </tr>`;
    })
    .join("");
}

async function init() {
  renderProgramLegend(document.getElementById("program-legend"));
  const [summary, centers] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/centers.json"),
  ]);

  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  renderKPIs(summary);
  populateFilters(centers);
  renderTable(centers);

  const genEl = document.getElementById("generated-at");
  if (genEl && summary.generated_at) {
    genEl.textContent = `Atualizado em ${summary.generated_at}`;
  }

  const applyFilters = () => {
    const prog = document.getElementById("filter-program").value;
    const partner = document.getElementById("filter-partner").value;
    const host = document.getElementById("filter-host").value;

    const filtered = centers.filter((c) => {
      if (prog && c.program !== prog) return false;
      if (host && c.host_institution !== host) return false;
      if (partner && !(c.partners || []).some((p) => p.partner_id === partner)) return false;
      return true;
    });
    renderTable(filtered);
  };

  for (const id of ["filter-program", "filter-partner", "filter-host"]) {
    document.getElementById(id).addEventListener("change", applyFilters);
  }
}

init().catch((err) => {
  console.error(err);
  document.getElementById("centers-tbody").innerHTML =
    `<tr><td colspan="6">Erro ao carregar dados do painel.</td></tr>`;
});
