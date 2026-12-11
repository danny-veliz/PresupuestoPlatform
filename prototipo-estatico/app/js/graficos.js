/* Gráficos SVG livianos (sin dependencias). */
"use strict";

const Graficos = {
  /**
   * Barras agrupadas por mes con línea opcional.
   * series: [{nombre, color, valores[12], estilo?:'tenue'}], linea: {nombre, color, valores[]} | null
   */
  barras({ etiquetas, series, linea = null, alto = 280 }) {
    const W = 900, H = alto, ml = 64, mr = 16, mt = 14, mb = 30;
    const todos = series.flatMap((s) => s.valores).concat(linea ? linea.valores : []).filter((v) => v !== null && Number.isFinite(v));
    let max = Math.max(0, ...todos), min = Math.min(0, ...todos);
    if (max === min) max = min + 1;
    const paso = this.paso((max - min) / 4);
    max = Math.ceil(max / paso) * paso; min = Math.floor(min / paso) * paso;
    const y = (v) => mt + (H - mt - mb) * (1 - (v - min) / (max - min));
    const anchoGrupo = (W - ml - mr) / etiquetas.length;
    const nb = series.length;
    const bw = Math.min(26, (anchoGrupo * 0.72) / nb);
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" preserveAspectRatio="xMidYMid meet">`;
    for (let v = min; v <= max + paso / 2; v += paso) {
      svg += `<line x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? "#a3a9a3" : "#eef0ee"}" />`;
      svg += `<text x="${ml - 8}" y="${y(v) + 4}" text-anchor="end">${fmtCorto(v)}</text>`;
    }
    etiquetas.forEach((et, i) => {
      const x0 = ml + anchoGrupo * i + (anchoGrupo - bw * nb - (nb - 1) * 3) / 2;
      series.forEach((s, j) => {
        const v = s.valores[i];
        if (v === null || v === undefined) return;
        const yy = y(Math.max(v, 0)), hh = Math.abs(y(v) - y(0));
        svg += `<rect class="barra-g" x="${x0 + j * (bw + 3)}" y="${yy}" width="${bw}" height="${Math.max(hh, 0.5)}" rx="3" fill="${s.color}" ${s.estilo === "tenue" ? 'fill-opacity="0.35"' : ""}><title>${esc(s.nombre)} · ${et}: ${fmt(v)}</title></rect>`;
      });
      svg += `<text x="${ml + anchoGrupo * (i + 0.5)}" y="${H - 9}" text-anchor="middle">${et}</text>`;
    });
    if (linea) {
      const pts = linea.valores.map((v, i) => (v === null ? null : [ml + anchoGrupo * (i + 0.5), y(v)])).filter(Boolean);
      svg += `<polyline fill="none" stroke="${linea.color}" stroke-width="2.5" stroke-linejoin="round" points="${pts.map((p) => p.join(",")).join(" ")}" />`;
      linea.valores.forEach((v, i) => {
        if (v === null) return;
        svg += `<circle cx="${ml + anchoGrupo * (i + 0.5)}" cy="${y(v)}" r="4" fill="#fff" stroke="${linea.color}" stroke-width="2.5"><title>${esc(linea.nombre)} · ${etiquetas[i]}: ${fmt(v)}</title></circle>`;
      });
    }
    return svg + "</svg>";
  },
  leyenda(series, linea) {
    return `<div class="leyenda">${series.map((s) => `<span><i style="background:${s.color};${s.estilo === "tenue" ? "opacity:.35" : ""}"></i>${esc(s.nombre)}</span>`).join("")}${linea ? `<span><i class="linea" style="background:${linea.color}"></i>${esc(linea.nombre)}</span>` : ""}</div>`;
  },
  paso(bruto) {
    const e = Math.pow(10, Math.floor(Math.log10(bruto || 1)));
    const f = bruto / e;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e;
  },
  /** Barras horizontales simples */
  horizontales(items, color = "#206c31") {
    const max = Math.max(...items.map((i) => Math.abs(i.valor)), 1);
    return items.map((i) => `<div class="hbar"><span title="${esc(i.nombre)}">${esc(i.nombre)}</span><div class="pista"><i style="width:${(Math.abs(i.valor) / max) * 100}%;background:${i.color || color}"></i></div><span class="v">${fmt(i.valor, 0)}${i.extra ? ` <small class="muted">${i.extra}</small>` : ""}</span></div>`).join("");
  },
};
