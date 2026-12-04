import {
  COLORS,
  CONFIDENCE_LABELS,
  NIPE_CENTER_IDS,
  STATUS_LABELS,
  escapeHTML,
  fetchJSON,
  formatInt,
  getProgramStyle,
  getTooltip,
  openCenterDossier,
  renderProgramGlyphSVG,
  renderProgramLegend,
  renderUnverifiedBanner,
} from "./common.js";

let allCenters = [];
let sortCol = "researchers";
let sortAsc = false;

function stateHTML(kind, text) {
  const role = kind === "error" ? "alert" : "status";
  return `<p class="state-${kind}" role="${role}">${escapeHTML(text)}</p>`;
}

/** Leitura principal (lacunas prioritárias) e linha secundária de indicadores. */
function renderKPIs(summary) {
  const c = summary.counts || {};
  const p = summary.portfolio_totals || {};
  const reading = document.getElementById("kpi-strip");

  if (c.priority_gap_edges == null || c.potential_edges == null) {
    reading.innerHTML = stateHTML("empty", "Leitura de lacunas indisponível nesta exportação.");
  } else {
    reading.innerHTML = `
      <div class="reading">${formatInt(c.priority_gap_edges)}</div>
      <div class="reading-caption">
        <p><span class="measured">Lacunas prioritárias</span>: pares de centros com forte
        sobreposição de temas ou de órgãos parceiros, mas sem nenhum pesquisador em comum.</p>
        <p class="detail-meta">De <span class="mono">${formatInt(c.potential_edges)}</span> pares
        potenciais calculados. Para comparação, <span class="mono">${formatInt(c.real_edges)}</span> pares já
        compartilham pesquisadores.</p>
      </div>`;
  }

  const items = [
    {
      label: "Centros mapeados",
      value: formatInt(c.centers),
      note: `${formatInt(summary.by_confidence?.confirmed || 0)} confirmados`,
    },
    {
      label: "Pesquisadores públicos",
      value: formatInt(p.researchers || c.people),
      note: "Responsáveis, principais e associados",
    },
    {
      label: "Bolsas vinculadas",
      value: formatInt(p.fellowships_total || 0),
      note: `${formatInt(p.fellowships_active || 0)} em andamento`,
    },
    {
      label: "Conexões reais",
      value: formatInt(c.real_edges),
      note: "Pares com pesquisadores em comum",
    },
    {
      label: "Municípios no mapa",
      value: formatInt(c.municipalities),
      note: `${formatInt(c.root_secretariats || 0)} órgãos e secretarias raiz`,
    },
  ];
  document.getElementById("kpi-secondary").innerHTML = items
    .map(
      (item) => `
      <div class="kpi-item">
        <div class="kpi-label">${escapeHTML(item.label)}</div>
        <div class="kpi-value">${item.value}</div>
        <div class="kpi-note">${escapeHTML(item.note)}</div>
      </div>`
    )
    .join("");
}

function drawProgramsAndCalls(summary) {
  const container = document.getElementById("chart-programs");
  container.innerHTML = "";
  const tip = getTooltip();

  const progData = ["CCD", "CEPID", "CPA", "other"]
    .map((k) => ({ key: k, count: Number(summary.by_program?.[k] || 0) }))
    .filter((d) => d.count > 0);
  const callsData = summary.ccd_calls || [];

  if (!progData.length && !callsData.length) {
    container.innerHTML = stateHTML("empty", "Sem contagens por programa nesta exportação.");
    return;
  }

  const width = 540;
  const height = 240;
  const x0 = 72;
  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Centros por programa e CCDs selecionados por chamada");

  // Topo: barras horizontais por programa, a partir de zero, na rampa do azul frio
  const xProg = d3
    .scaleLinear()
    .domain([0, d3.max(progData, (d) => d.count) || 1])
    .range([x0, width - 54]);

  const yProg = d3
    .scaleBand()
    .domain(progData.map((d) => d.key))
    .range([12, 114])
    .padding(0.28);

  svg
    .selectAll(".prog-label")
    .data(progData)
    .join("text")
    .attr("class", "prog-label")
    .attr("x", x0 - 8)
    .attr("y", (d) => yProg(d.key) + yProg.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .text((d) => (d.key === "other" ? "Outro" : d.key));

  svg
    .selectAll(".prog-bar")
    .data(progData)
    .join("rect")
    .attr("class", "prog-bar")
    .attr("x", x0)
    .attr("y", (d) => yProg(d.key))
    .attr("width", (d) => Math.max(2, xProg(d.count) - x0))
    .attr("height", yProg.bandwidth())
    .attr("rx", 2)
    .attr("fill", (d) => getProgramStyle(d.key).color)
    .style("cursor", "pointer")
    .on("mousemove", (event, d) => {
      tip.show(
        `<strong>${escapeHTML(getProgramStyle(d.key).label)}</strong><br/>${formatInt(d.count)} centros`,
        event
      );
    })
    .on("mouseleave", () => tip.hide())
    .on("click", (_, d) => {
      const sel = document.getElementById("filter-program");
      sel.value = sel.value === d.key ? "" : d.key;
      applyFilters();
    });

  svg
    .selectAll(".prog-val")
    .data(progData)
    .join("text")
    .attr("class", "prog-val value-label")
    .attr("x", (d) => xProg(d.count) + 6)
    .attr("y", (d) => yProg(d.key) + yProg.bandwidth() / 2)
    .attr("dy", "0.35em")
    .style("fill", COLORS.ink2)
    .text((d) => formatInt(d.count));

  // Divisória e subtítulo para chamadas CCD
  svg
    .append("line")
    .attr("x1", 0)
    .attr("x2", width)
    .attr("y1", 126)
    .attr("y2", 126)
    .attr("stroke", COLORS.rule);

  svg.append("text").attr("x", 0).attr("y", 146).text("Chamadas CCD por ano de seleção (ccd.fapesp.br/sobre)");

  if (!callsData.length) {
    svg.append("text").attr("x", 0).attr("y", 184).text("Sem chamadas CCD registradas.");
    return;
  }

  const xCall = d3
    .scaleBand()
    .domain(callsData.map((d) => String(d.call_year)))
    .range([40, width - 16])
    .padding(0.32);

  const yCall = d3
    .scaleLinear()
    .domain([0, d3.max(callsData, (d) => d.count) || 1])
    .range([216, 166]);

  svg
    .selectAll(".call-bar")
    .data(callsData)
    .join("rect")
    .attr("class", "call-bar")
    .attr("x", (d) => xCall(String(d.call_year)))
    .attr("y", (d) => yCall(d.count))
    .attr("width", xCall.bandwidth())
    .attr("height", (d) => 216 - yCall(d.count))
    .attr("rx", 2)
    .attr("fill", COLORS.mark)
    .on("mousemove", (event, d) => {
      tip.show(`<strong>Chamada ${d.call_year}</strong><br/>${formatInt(d.count)} CCDs selecionados`, event);
    })
    .on("mouseleave", () => tip.hide());

  svg
    .selectAll(".call-val")
    .data(callsData)
    .join("text")
    .attr("class", "call-val value-label")
    .attr("x", (d) => xCall(String(d.call_year)) + xCall.bandwidth() / 2)
    .attr("y", (d) => yCall(d.count) - 4)
    .attr("text-anchor", "middle")
    .style("fill", COLORS.ink2)
    .text((d) => formatInt(d.count));

  svg
    .selectAll(".call-yr")
    .data(callsData)
    .join("text")
    .attr("class", "call-yr value-label")
    .attr("x", (d) => xCall(String(d.call_year)) + xCall.bandwidth() / 2)
    .attr("y", 232)
    .attr("text-anchor", "middle")
    .text((d) => d.call_year);
}

/** Contorno âmbar no programa selecionado no filtro (seleção atual). */
function syncProgramSelection() {
  const selected = document.getElementById("filter-program").value;
  d3.select("#chart-programs")
    .selectAll(".prog-bar")
    .attr("stroke", (d) => (d.key === selected ? COLORS.person : "none"))
    .attr("stroke-width", 2);
}

function secretariatFill(d, hovered) {
  const selected = document.getElementById("filter-secretariat").value;
  return d.partner_id === selected || d.partner_id === hovered ? COLORS.person : COLORS.mark;
}

/** Barras neutras; a secretaria filtrada (ou sob o cursor) fica em âmbar. */
function syncSecretariatSelection(hovered = null) {
  d3.select("#chart-secretariats")
    .selectAll(".sec-bar")
    .attr("fill", (d) => secretariatFill(d, hovered));
}

function drawTopSecretariats(summary) {
  const container = document.getElementById("chart-secretariats");
  container.innerHTML = "";
  const tip = getTooltip();

  const data = (summary.top_secretariats || []).slice(0, 10);
  if (!data.length) {
    container.innerHTML = stateHTML("empty", "Nenhuma secretaria vinculada nesta exportação.");
    return;
  }

  const width = 540;
  const height = 240;
  const margin = { top: 8, right: 44, bottom: 8, left: 108 };

  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Centros vinculados por secretaria ou órgão parceiro");

  const x = d3
    .scaleLinear()
    .domain([0, d3.max(data, (d) => d.center_count) || 1])
    .range([margin.left, width - margin.right]);

  const y = d3
    .scaleBand()
    .domain(data.map((d) => d.partner_id))
    .range([margin.top, height - margin.bottom])
    .padding(0.24);

  svg
    .selectAll(".sec-label")
    .data(data)
    .join("text")
    .attr("class", "sec-label")
    .attr("x", margin.left - 8)
    .attr("y", (d) => y(d.partner_id) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .text((d) => (d.acronym.length > 14 ? `${d.acronym.slice(0, 13)}…` : d.acronym));

  svg
    .selectAll(".sec-bar")
    .data(data)
    .join("rect")
    .attr("class", "sec-bar")
    .attr("x", margin.left)
    .attr("y", (d) => y(d.partner_id))
    .attr("width", (d) => Math.max(2, x(d.center_count) - margin.left))
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .attr("fill", (d) => secretariatFill(d, null))
    .style("cursor", "pointer")
    .on("mouseenter", (_, d) => syncSecretariatSelection(d.partner_id))
    .on("mousemove", (event, d) => {
      tip.show(`<strong>${escapeHTML(d.name)}</strong><br/>${formatInt(d.center_count)} centro(s) vinculados`, event);
    })
    .on("mouseleave", () => {
      tip.hide();
      syncSecretariatSelection();
    })
    .on("click", (_, d) => {
      const sel = document.getElementById("filter-secretariat");
      sel.value = sel.value === d.partner_id ? "" : d.partner_id;
      applyFilters();
      document.getElementById("centers-tbody").scrollIntoView({ behavior: "smooth", block: "start" });
    });

  svg
    .selectAll(".sec-val")
    .data(data)
    .join("text")
    .attr("class", "sec-val value-label")
    .attr("x", (d) => x(d.center_count) + 6)
    .attr("y", (d) => y(d.partner_id) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .style("fill", COLORS.ink2)
    .text((d) => formatInt(d.center_count));
}

function renderNipeSpotlight(centers) {
  const order = ["cp2b", "cepil", "cep", "cpplei", "cpten"];
  const nipe = order
    .map((id) => centers.find((c) => c.center_id === id))
    .filter(Boolean);

  const container = document.getElementById("nipe-strip");
  if (!nipe.length) {
    container.innerHTML = stateHTML("empty", "Centros do NIPE não encontrados nesta exportação.");
    return;
  }
  container.innerHTML = nipe
    .map((c) => {
      const port = c.portfolio || {};
      const fel = (port.linked_fellowships_active || 0) + (port.linked_fellowships_ended || 0);
      return `
        <button type="button" class="nipe-card" data-cid="${escapeHTML(c.center_id)}">
          <div class="nipe-card-top">
            <span class="nipe-card-acronym">${escapeHTML(c.acronym)}</span>
            <span class="program-cell">${renderProgramGlyphSVG(c.program, 12)}<span>${escapeHTML(c.program)}</span></span>
          </div>
          <div class="nipe-card-name">${escapeHTML(c.name)}</div>
          <div class="nipe-card-stats">
            <span>${escapeHTML(c.fapesp_process || "Processo n/d")}</span>
            <span>${formatInt(port.total_researchers || 0)} pesq.</span>
            <span>${formatInt(fel)} bolsas</span>
          </div>
        </button>`;
    })
    .join("");

  container.querySelectorAll(".nipe-card").forEach((card) => {
    card.addEventListener("click", () => openCenterDossier(card.getAttribute("data-cid")));
  });
}

/** Rótulos de opção curtos para que os seletores caibam numa tela de 375px. */
function shortLabel(text, max = 34) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function populateFilters(centers) {
  const programSelect = document.getElementById("filter-program");
  const secSelect = document.getElementById("filter-secretariat");
  const hostSelect = document.getElementById("filter-host");

  const programs = [...new Set(centers.map((c) => c.program).filter(Boolean))].sort();
  for (const p of programs) {
    programSelect.insertAdjacentHTML(
      "beforeend",
      `<option value="${escapeHTML(p)}">${escapeHTML(p)}</option>`
    );
  }

  const secMap = new Map();
  for (const c of centers) {
    for (const s of c.root_secretariats || []) {
      secMap.set(s.partner_id, `${s.acronym}: ${s.name}`);
    }
  }
  for (const [id, label] of [...secMap.entries()].sort((a, b) => a[1].localeCompare(b[1]))) {
    secSelect.insertAdjacentHTML(
      "beforeend",
      `<option value="${escapeHTML(id)}" title="${escapeHTML(label)}">${escapeHTML(shortLabel(label))}</option>`
    );
  }

  const hosts = [...new Set(centers.map((c) => c.host_institution).filter(Boolean))].sort();
  for (const h of hosts) {
    hostSelect.insertAdjacentHTML(
      "beforeend",
      `<option value="${escapeHTML(h)}" title="${escapeHTML(h)}">${escapeHTML(shortLabel(h))}</option>`
    );
  }
}

function getSortVal(c, col) {
  const port = c.portfolio || {};
  if (col === "researchers") return Number(port.total_researchers || 0);
  if (col === "fellowships") {
    return Number((port.linked_fellowships_active || 0) + (port.linked_fellowships_ended || 0));
  }
  if (col === "real_degree") return Number(c.real_degree || 0);
  if (col === "start_year") return Number(c.start_year || c.call_year || 0);
  return String(c[col] || "").toLowerCase();
}

function syncSortHeaders() {
  document.querySelectorAll("th.sortable").forEach((th) => {
    if (th.dataset.sort === sortCol) {
      th.setAttribute("aria-sort", sortAsc ? "ascending" : "descending");
    } else {
      th.removeAttribute("aria-sort");
    }
  });
}

function renderTable(centers) {
  document.getElementById("dir-count").textContent = formatInt(centers.length);
  syncSortHeaders();
  const tbody = document.getElementById("centers-tbody");
  if (!centers.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="state-empty" role="status">Nenhum centro corresponde aos filtros selecionados.</td></tr>`;
    return;
  }

  const sorted = [...centers].sort((a, b) => {
    const va = getSortVal(a, sortCol);
    const vb = getSortVal(b, sortCol);
    if (va < vb) return sortAsc ? -1 : 1;
    if (va > vb) return sortAsc ? 1 : -1;
    return a.acronym.localeCompare(b.acronym);
  });

  tbody.innerHTML = sorted
    .map((c) => {
      const port = c.portfolio || {};
      const fel = (port.linked_fellowships_active || 0) + (port.linked_fellowships_ended || 0);
      const secText = (c.root_secretariats || []).map((s) => escapeHTML(s.acronym)).join(", ") || "n/d";
      const period = c.start_year || c.end_year ? `${c.start_year || "?"} a ${c.end_year || "?"}` : "n/d";
      const host = [c.host_institution, c.host_unit].filter(Boolean).join(" / ");
      const confLabel = CONFIDENCE_LABELS[c.confidence] || c.confidence;
      const confClass =
        c.confidence === "confirmed"
          ? "tag tag-confirmed"
          : c.confidence === "to_verify"
            ? "tag tag-verify"
            : "tag";
      const nipeMark = NIPE_CENTER_IDS.has(c.center_id) ? ` <span class="tag">NIPE</span>` : "";

      return `
        <tr data-cid="${escapeHTML(c.center_id)}">
          <td>
            <strong>${escapeHTML(c.acronym)}</strong>${nipeMark}<br />
            <span class="detail-meta">${escapeHTML(c.name)}</span>
          </td>
          <td>
            <span class="program-cell">
              ${renderProgramGlyphSVG(c.program, 13)}
              <span>${escapeHTML(c.program)}</span>
            </span>
          </td>
          <td>${escapeHTML(host || "n/d")}</td>
          <td class="mono">${escapeHTML(period)}<br /><span class="detail-meta">${escapeHTML(STATUS_LABELS[c.status] || "").replace(/ /g, "&nbsp;")}</span></td>
          <td>${secText}</td>
          <td class="num-cell">${formatInt(port.total_researchers || 0)}</td>
          <td class="num-cell">${formatInt(fel)}</td>
          <td class="num-cell">${formatInt(c.real_degree || 0)}</td>
          <td><span class="${confClass}">${escapeHTML(confLabel)}</span></td>
        </tr>`;
    })
    .join("");

  tbody.querySelectorAll("tr[data-cid]").forEach((row) => {
    row.addEventListener("click", () => openCenterDossier(row.getAttribute("data-cid")));
  });
}

function applyFilters() {
  const q = document.getElementById("filter-search").value.trim().toLowerCase();
  const prog = document.getElementById("filter-program").value;
  const sec = document.getElementById("filter-secretariat").value;
  const status = document.getElementById("filter-status").value;
  const host = document.getElementById("filter-host").value;

  const filtered = allCenters.filter((c) => {
    if (prog && c.program !== prog) return false;
    if (status && c.status !== status) return false;
    if (host && c.host_institution !== host) return false;
    if (sec && !(c.root_secretariats || []).some((s) => s.partner_id === sec)) return false;
    if (q) {
      const hay = `${c.acronym} ${c.name} ${c.fapesp_process} ${c.coordinator} ${c.host_institution} ${c.city}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  renderTable(filtered);
  syncProgramSelection();
  syncSecretariatSelection();
}

function renderLoadError(err) {
  const msg = `Não foi possível carregar os dados do painel. ${err?.message || ""}`.trim();
  for (const id of ["kpi-strip", "chart-programs", "chart-secretariats", "nipe-strip"]) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = stateHTML("error", msg);
  }
  document.getElementById("kpi-secondary").innerHTML = "";
  document.getElementById("centers-tbody").innerHTML =
    `<tr><td colspan="9" class="state-error" role="alert">${escapeHTML(msg)}</td></tr>`;
}

async function init() {
  renderProgramLegend(document.getElementById("program-legend"));
  const [summary, centers] = await Promise.all([
    fetchJSON("data/summary.json"),
    fetchJSON("data/centers.json"),
  ]);
  allCenters = Array.isArray(centers) ? centers : [];

  const headlineEl = document.getElementById("headline");
  const topSec = (summary.top_secretariats || [])
    .slice(0, 3)
    .map((s) => `${s.acronym} (${s.center_count})`)
    .join(", ");
  if (summary.counts && topSec) {
    headlineEl.textContent =
      `${formatInt(summary.counts.centers)} centros FAPESP, ${formatInt(summary.counts.real_edges)} conexões reais e concentração setorial em ${topSec}`;
  }

  renderUnverifiedBanner(document.getElementById("seed-banner"), summary);
  renderKPIs(summary);
  drawProgramsAndCalls(summary);
  drawTopSecretariats(summary);
  renderNipeSpotlight(allCenters);
  populateFilters(allCenters);
  applyFilters();

  const genEl = document.getElementById("generated-at");
  if (genEl && summary.generated_at) {
    genEl.innerHTML = `Exportado em <span class="mono">${escapeHTML(summary.generated_at)}</span>`;
  }

  document.getElementById("filter-search").addEventListener("input", applyFilters);
  for (const id of ["filter-program", "filter-secretariat", "filter-status", "filter-host"]) {
    document.getElementById(id).addEventListener("change", applyFilters);
  }
  document.querySelectorAll("th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const col = th.dataset.sort;
      if (sortCol === col) {
        sortAsc = !sortAsc;
      } else {
        sortCol = col;
        sortAsc = col === "acronym" || col === "program";
      }
      applyFilters();
    });
  });
}

init().catch((err) => {
  console.error(err);
  renderLoadError(err);
});
