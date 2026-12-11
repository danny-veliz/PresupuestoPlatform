/* Tabla jerárquica de cuentas: Sección (Ingresos/Gastos) > Grupo (4.5) > Subgrupo (4.5.01) > Cuenta. */
"use strict";

const SECCIONES = [{ pref: "5", titulo: "Ingresos", tipo: "ingreso" }, { pref: "4", titulo: "Gastos", tipo: "gasto" }];
const ordenCod = (a, b) => a.localeCompare(b, "es", { numeric: true });

/**
 * opciones:
 *  id          identificador (para recordar grupos contraídos)
 *  codigos     lista de códigos a mostrar (hojas)
 *  nombre(c)   nombre de la cuenta
 *  columnas    [{key, titulo, tipo:'money'|'pct'|'html', valor?(c), derivar?(s, ctx), render?(v, ctx), attrs?(c, ctx), clase?}]
 *  claseFila(c) clases extra para la fila hoja
 *  accion(c)   html de acciones por fila (columna final)
 *  resultado   muestra fila de resultado (ingresos - gastos)
 */
function tablaCuentas(op) {
  const cols = op.columnas;
  const sumables = cols.filter((c) => c.valor);
  const cacheHoja = {};
  const valoresHoja = (cod) => {
    if (!cacheHoja[cod]) { const s = {}; sumables.forEach((c) => { s[c.key] = c.valor(cod); }); cacheHoja[cod] = s; }
    return cacheHoja[cod];
  };
  const sumar = (codigos) => {
    const s = {}; sumables.forEach((c) => { s[c.key] = 0; });
    codigos.forEach((cod) => { const v = valoresHoja(cod); sumables.forEach((c) => { s[c.key] += v[c.key] || 0; }); });
    return s;
  };
  const celdas = (s, ctx) => cols.map((c) => {
    const v = c.valor ? s[c.key] : c.derivar ? c.derivar(s, ctx) : null;
    const hoja = ctx.nivel === "hoja";
    const attrs = hoja && c.attrs ? c.attrs(ctx.codigo, ctx) : "";
    const cls = (c.clase || "") + (hoja && c.claseHoja ? " " + c.claseHoja(ctx.codigo) : "");
    if (c.render) return `<td class="${cls}" ${attrs}>${c.render(v, ctx, s)}</td>`;
    if (c.tipo === "pct") return `<td class="num ${cls}" ${attrs}>${fmtPct(v)}</td>`;
    if (c.tipo === "texto") return `<td class="${cls}" ${attrs}>${v ?? ""}</td>`;
    const cero = v === null || Math.abs(v) < 0.005;
    return `<td class="num ${cero ? "cero" : ""} ${v < -0.004 ? "neg" : ""} ${cls}" ${attrs}>${cero ? "–" : fmt(v)}</td>`;
  }).join("");
  const conAccion = !!op.accion;
  const ncol = cols.length + 2 + (conAccion ? 1 : 0);
  const colapsado = (k) => UI.colapsados.has(op.id + ":" + k);

  let html = `<table class="t"><thead><tr><th class="col-cod">Código</th><th class="col-nom">Cuenta</th>${cols.map((c) => `<th class="${c.tipo === "texto" || c.tipo === "html-izq" ? "" : "num"}">${c.titulo}</th>`).join("")}${conAccion ? '<th class="acc"></th>' : ""}</tr></thead><tbody>`;
  const totSec = {};
  const todos = op.codigos.slice().sort(ordenCod);

  SECCIONES.forEach((sec) => {
    const codsSec = todos.filter((c) => c[0] === sec.pref);
    const visiblesSec = codsSec.filter((c) => op.filtro ? op.filtro(c) : true);
    const sSec = sumar(op.codigosTotales ? op.codigosTotales.filter((c) => c[0] === sec.pref) : codsSec);
    totSec[sec.pref] = sSec;
    if (op.tipo && op.tipo !== "todos" && op.tipo !== sec.tipo) return;
    html += `<tr class="seccion"><td colspan="${ncol}">${sec.titulo}</td></tr>`;
    const grupos = [...new Set(codsSec.map((c) => c.split(".").slice(0, 2).join(".")))].sort(ordenCod);
    grupos.forEach((g) => {
      const codsG = codsSec.filter((c) => enPrefijo(c, g));
      const visG = visiblesSec.filter((c) => enPrefijo(c, g));
      if (!visG.length) return;
      const ctxG = { nivel: "grupo", tipo: sec.tipo, prefijo: g };
      const colG = colapsado(g);
      html += `<tr class="grupo ${colG ? "colapsado" : ""}" data-accion="toggle" data-k="${g}" data-t="${op.id}"><td class="col-cod"><span class="chev">▾</span> ${g}</td><td class="col-nom"><span class="nom-cuenta">${esc(BASE.grupos[g] || "GRUPO " + g)}</span></td>${celdas(sumar(codsG), ctxG)}${conAccion ? "<td></td>" : ""}</tr>`;
      if (colG) return;
      // hojas agrupadas por subgrupo cuando existe nombre de subgrupo (p. ej. 4.5.01)
      const subs = [...new Set(visG.map((c) => c.split(".").slice(0, 3).join(".")))].sort(ordenCod);
      subs.forEach((sg) => {
        const tieneSub = !!BASE.subgrupos[sg];
        const hojas = visG.filter((c) => enPrefijo(c, sg));
        if (tieneSub) {
          const colS = colapsado(sg);
          html += `<tr class="subgrupo ${colS ? "colapsado" : ""}" data-accion="toggle" data-k="${sg}" data-t="${op.id}"><td class="col-cod"><span class="chev">▾</span> ${sg}</td><td class="col-nom"><span class="nom-cuenta">${esc(BASE.subgrupos[sg])}</span></td>${celdas(sumar(codsG.filter((c) => enPrefijo(c, sg))), { nivel: "subgrupo", tipo: sec.tipo, prefijo: sg })}${conAccion ? "<td></td>" : ""}</tr>`;
          if (colS) return;
        }
        hojas.forEach((cod) => {
          const ctx = { nivel: "hoja", tipo: sec.tipo, codigo: cod };
          const nombre = op.nombre(cod);
          const titulo = op.tituloNombre ? op.tituloNombre(cod) : nombre;
          html += `<tr class="hoja ${tieneSub ? "en-sub" : ""} ${op.claseFila ? op.claseFila(cod) : ""}"><td class="col-cod mono">${cod}</td><td class="col-nom"><span class="nom-cuenta" title="${esc(titulo)}">${esc(nombre)}</span></td>${celdas(valoresHoja(cod), ctx)}${conAccion ? `<td class="acc">${op.accion(cod)}</td>` : ""}</tr>`;
        });
      });
    });
    html += `<tr class="total-claro"><td class="col-cod"></td><td class="col-nom">TOTAL ${sec.titulo.toUpperCase()}</td>${celdas(sSec, { nivel: "seccion", tipo: sec.tipo })}${conAccion ? "<td></td>" : ""}</tr>`;
  });

  if (op.resultado !== false) {
    const sRes = {}; sumables.forEach((c) => { sRes[c.key] = (totSec["5"][c.key] || 0) - (totSec["4"][c.key] || 0); });
    html += `<tr class="total"><td class="col-cod"></td><td class="col-nom">RESULTADO (INGRESOS − GASTOS)</td>${celdas(sRes, { nivel: "resultado", tipo: "resultado" })}${conAccion ? "<td></td>" : ""}</tr>`;
  }
  return html + "</tbody></table>";
}

/** Columnas mensuales (Ene..Dic) + total */
function columnasMensuales(valorMes, opciones = {}) {
  const cols = TODOS_MESES.map((m) => ({
    key: "m" + m, titulo: MESES_C[m], tipo: "money", valor: (c) => valorMes(c, m),
    attrs: opciones.attrsMes ? (c) => opciones.attrsMes(c, m) : null,
    claseHoja: opciones.claseMes ? (c) => opciones.claseMes(c, m) : null,
  }));
  cols.push({ key: "tot", titulo: "Total 2027", tipo: "money", valor: (c) => TODOS_MESES.reduce((a, m) => a + valorMes(c, m), 0), clase: "fw" });
  return cols;
}
