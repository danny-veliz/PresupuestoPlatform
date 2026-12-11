/* Vistas de la aplicación. Cada vista devuelve HTML; los eventos se manejan por delegación en app.js */
"use strict";

const UI = {
  colapsados: new Set(),
  cons: { vista: "anual", buscar: "", tipo: "todos", sinUso: false },
  ag: { vista: "mensual", buscar: "", tipo: "todos", sinUso: false },
  ejec: { ambito: "consolidado", mes: null, modo: "acumulado", filtro: "todas", buscar: "" },
  ind: { ambito: "consolidado", periodo: "anual" },
};

const chips = (grupo, opciones, actual) =>
  `<div class="chips">${opciones.map(([v, t]) => `<button data-accion="chip" data-g="${grupo}" data-v="${v}" class="${String(v) === String(actual) ? "activo" : ""}">${t}</button>`).join("")}</div>`;
const statCard = (et, icono, val, det = "", extra = "") =>
  `<div class="tarjeta ${extra}"><div class="stat"><div class="et"><span>${et}</span>${ico(icono)}</div><div class="val">${val}</div>${det ? `<div class="det">${det}</div>` : ""}</div></div>`;
const signo = (v) => (v < -0.004 ? "neg" : "");
const filtroTexto = (q) => { const n = normalizar(q); return (c) => !n || c.includes(n) || normalizar((CUENTA[c] || {}).nombre).includes(n); };
const conteoSinUso = (ambito) => CUENTAS.filter((c) => !Modelo.enUso(c.codigo, ambito)).length;

/* =====================================================================
   PANEL GENERAL
   ===================================================================== */
function vistaPanel() {
  const t = Modelo.totales("consolidado");
  const ti = Modelo.totales("consolidado", TODOS_MESES, "inicial");
  const aplicadas = ESTADO.reformas.filter((r) => r.estado === "aplicada");
  const ultima = aplicadas[aplicadas.length - 1];
  const hayCambios = Math.abs(t.utilidad - ti.utilidad) > 0.004 || Math.abs(t.gastos - ti.gastos) > 0.004;
  const serie = Modelo.serieMensual("consolidado");
  const ult = Modelo.ultimoMes("consolidado");
  const nombre = (ESTADO.config.responsable || "").split(" ")[0];

  let seguimiento;
  if (ult === null) {
    seguimiento = `<div class="vacio" style="padding:24px 10px"><div class="ico">${ico("file-spreadsheet")}</div><h3>Aún no hay ejecución cargada</h3><p>Cuando contabilidad genere el reporte mensual del sistema, cárgalo aquí para comparar lo gastado contra lo presupuestado.</p><a class="btn btn-primario" href="#/carga">${ico("upload")} Cargar reporte de ${MESES[0]}</a></div>`;
  } else {
    const meses = TODOS_MESES.slice(0, ult + 1);
    const r = Modelo.totales("consolidado", meses, "real"), p = Modelo.totales("consolidado", meses);
    const ei = p.ingresos ? r.ingresos / p.ingresos : null, eg = p.gastos ? r.gastos / p.gastos : null;
    const estI = Modelo.estado("ingreso", p.ingresos, r.ingresos), estG = Modelo.estado("gasto", p.gastos, r.gastos);
    seguimiento = `<p class="sub">Acumulado enero – ${MESES[ult].toLowerCase()} · ${Modelo.mesesCompletos("consolidado").length === ult + 1 ? "todas las agencias" : "algunas agencias aún sin cargar"}</p>
      <div class="ag-card" style="--c:transparent"><div class="filas">
        <span>Ingresos reales</span><span>${fmt(r.ingresos)}</span>
        <span>Cumplimiento</span><span><span class="badge ${estI.clase}">${fmtPct(ei)}</span></span>
        <span>Gastos reales</span><span>${fmt(r.gastos)}</span>
        <span>Ejecución</span><span><span class="badge ${estG.clase}">${fmtPct(eg)}</span></span>
      </div><div class="resultado"><span class="muted">Resultado real</span><b class="${signo(r.utilidad)}">${fmt(r.utilidad)}</b></div></div>
      <a class="btn btn-secundario" style="width:100%;margin-top:14px" href="#/ejecucion">${ico("bar-chart-3")} Ver ejecución detallada</a>`;
  }

  const agCards = AGENCIAS.map((a) => {
    const x = Modelo.totales(a.id), p = BASE.personal[a.id];
    return `<div class="tarjeta ag-card" style="--c:${AG_COLOR[a.id]}">
      <div class="tarjeta-cab"><div><div class="eyebrow" style="color:${AG_COLOR[a.id]}">Agencia</div><h3>${a.nombre}</h3></div><a class="btn btn-sm btn-secundario" href="#/agencia/${a.id}">Ver presupuesto ${ico("arrow-right")}</a></div>
      <div class="filas">
        <span>Ingresos</span><span>${fmt(x.ingresos)}</span>
        <span>Gastos</span><span>${fmt(x.gastos)}</span>
        <span>Margen</span><span class="${signo(x.margen)}">${fmtPct(x.margen)}</span>
        <span>Colaboradores</span><span>${p.colaboradores} · ${fmt(p.costoAnual, 0)}/año</span>
        <span>Cuentas en uso</span><span>${CUENTAS.length - conteoSinUso(a.id)} de ${CUENTAS.length}</span>
      </div>
      <div class="resultado"><span class="muted">Utilidad 2027</span><b class="${signo(x.utilidad)}">${fmt(x.utilidad)}</b></div>
    </div>`;
  }).join("");

  const comp = [
    ["Intereses causados", Modelo.sumaPrefijo("4.1", "consolidado", TODOS_MESES)],
    ["Gastos de personal", Modelo.sumaPrefijo("4.5.01", "consolidado", TODOS_MESES)],
    ["Provisiones", Modelo.sumaPrefijo("4.4", "consolidado", TODOS_MESES)],
    ["Servicios varios", Modelo.sumaPrefijo("4.5.03", "consolidado", TODOS_MESES)],
    ["Impuestos y contribuciones", Modelo.sumaPrefijo("4.5.04", "consolidado", TODOS_MESES)],
    ["Amortizaciones y depreciaciones", Modelo.sumaPrefijo("4.5.05", "consolidado", TODOS_MESES) + Modelo.sumaPrefijo("4.5.06", "consolidado", TODOS_MESES)],
    ["Honorarios y dietas", Modelo.sumaPrefijo("4.5.02", "consolidado", TODOS_MESES)],
    ["Otros gastos", Modelo.sumaPrefijo("4.5.07", "consolidado", TODOS_MESES) + Modelo.sumaPrefijo("4.7", "consolidado", TODOS_MESES) + Modelo.sumaPrefijo("4.8", "consolidado", TODOS_MESES)],
  ].map(([nombre, valor]) => ({ nombre, valor, extra: fmtPct(valor / t.gastos, 1) })).sort((a, b) => b.valor - a.valor);

  const series = [
    { nombre: "Ingresos", color: "#206c31", valores: serie.map((s) => s.ingresos) },
    { nombre: "Gastos", color: "#a3a9a3", valores: serie.map((s) => s.gastos) },
  ];
  const linea = { nombre: "Utilidad", color: "#d99413", valores: serie.map((s) => s.utilidad) };

  return `
  <div class="cabecera"><div><h1>${nombre ? `Hola, ${esc(nombre)}` : "Panel general"}</h1><p>Presupuesto ${BASE.anio} consolidado · Norte, Durán y Matriz</p></div>
    <div class="acciones"><a class="btn btn-secundario" href="#/carga">${ico("upload")} Cargar reporte del mes</a><button class="btn btn-primario" data-accion="nueva-reforma">${ico("file-pen-line")} Registrar reforma</button></div></div>
  <div class="grid g-4 mb">
    ${statCard("Ingresos presupuestados", "trending-up", fmt(t.ingresos), hayCambios ? `Aprobado inicial: ${fmt(ti.ingresos)}` : "Presupuesto aprobado")}
    ${statCard("Gastos presupuestados", "trending-down", fmt(t.gastos), hayCambios ? `Aprobado inicial: ${fmt(ti.gastos)}` : "Presupuesto aprobado")}
    ${statCard("Utilidad proyectada", "piggy-bank", fmt(t.utilidad), `Margen ${fmtPct(t.margen)}`, "destacada")}
    ${statCard("Reformas aplicadas", "stamp", String(aplicadas.length), ultima ? `Última: acta N° ${esc(ultima.acta.numero)} · ${fechaLarga(ultima.acta.fecha)}` : "Sin reformas al presupuesto")}
  </div>
  <div class="grid g-3 mb">${agCards}</div>
  <div class="grid g-2-1 mb">
    <div class="tarjeta"><div class="tarjeta-cab"><div><h3>Ingresos vs gastos por mes</h3><p class="sub" style="margin:0">Presupuesto vigente ${BASE.anio} · consolidado</p></div>${Graficos.leyenda(series, linea)}</div>
      <div class="grafico">${Graficos.barras({ etiquetas: MESES_C, series, linea })}</div></div>
    <div class="tarjeta"><h3>Seguimiento de ejecución</h3>${seguimiento}</div>
  </div>
  <div class="tarjeta"><h3>¿En qué se va el presupuesto?</h3><p class="sub">Composición de los gastos ${BASE.anio} · ${fmt(t.gastos)}</p>${Graficos.horizontales(comp)}</div>`;
}

/* =====================================================================
   PRESUPUESTO GENERAL (CONSOLIDADO)
   ===================================================================== */
function vistaConsolidado() {
  const t = Modelo.totales("consolidado");
  const sinUso = conteoSinUso("consolidado");
  return `
  <div class="cabecera"><div><div class="eyebrow">Gerencia</div><h1>Presupuesto general ${BASE.anio}</h1><p>Suma automática de los presupuestos de Norte, Durán y Matriz. Cualquier reforma a una agencia se refleja aquí al instante.</p></div>
    <div class="acciones"><button class="btn btn-secundario" data-accion="exportar-presupuesto">${ico("download")} Exportar a Excel</button><button class="btn btn-primario" data-accion="nueva-reforma">${ico("file-pen-line")} Registrar reforma</button></div></div>
  <div class="grid g-4 mb">
    ${statCard("Ingresos", "trending-up", fmt(t.ingresos))}
    ${statCard("Gastos", "trending-down", fmt(t.gastos))}
    ${statCard("Utilidad", "piggy-bank", `<span class="${signo(t.utilidad)}">${fmt(t.utilidad)}</span>`, `Margen ${fmtPct(t.margen)}`)}
    ${statCard("Cuentas contables", "list-tree", String(CUENTAS.length - sinUso), `${sinUso} cuentas del catálogo sin uso en ninguna agencia`)}
  </div>
  <div class="barra">
    ${chips("cons.vista", [["anual", "Resumen por agencia"], ["mensual", "Detalle mensual"]], UI.cons.vista)}
    ${chips("cons.tipo", [["todos", "Todo"], ["ingreso", "Ingresos"], ["gasto", "Gastos"]], UI.cons.tipo)}
    <div class="buscar">${ico("search")}<input class="input" placeholder="Buscar código o cuenta…" data-in="buscar" data-g="cons" value="${esc(UI.cons.buscar)}"></div>
    <label class="check"><input type="checkbox" data-ch="sinuso" data-g="cons" ${UI.cons.sinUso ? "checked" : ""}> Mostrar cuentas sin uso (${sinUso})</label>
    <span class="espacio"></span>
    <button class="btn btn-sm btn-fantasma" data-accion="colapsar-todo" data-t="cons">${ico("chevrons-down-up")} Contraer</button>
    <button class="btn btn-sm btn-fantasma" data-accion="expandir-todo" data-t="cons">${ico("chevrons-up-down")} Expandir</button>
  </div>
  <div class="tabla-wrap" id="tabla">${tablaConsolidado()}</div>`;
}
function tablaConsolidado() {
  const f = UI.cons, ft = filtroTexto(f.buscar);
  let cols;
  if (f.vista === "mensual") {
    cols = columnasMensuales((c, m) => Modelo.presup(c, "consolidado", [m]));
  } else {
    cols = AGENCIAS.map((a) => ({ key: a.id, titulo: a.nombre, tipo: "money", valor: (c) => Modelo.presup(c, a.id) }));
    cols.push(
      { key: "vig", titulo: "Total vigente", tipo: "money", valor: (c) => Modelo.presup(c, "consolidado"), clase: "fw" },
      { key: "ini", titulo: "Inicial aprobado", tipo: "money", valor: (c) => Modelo.presup(c, "consolidado", TODOS_MESES, "inicial") },
      { key: "ref", titulo: "Reformas", tipo: "money", derivar: (s) => s.vig - s.ini },
      { key: "a26", titulo: "Real 2026*", tipo: "money", valor: (c) => Modelo.total2026(c, "consolidado") },
      { key: "var", titulo: "Var. vs 2026", tipo: "pct", derivar: (s) => (Math.abs(s.a26) > 0.005 ? s.vig / s.a26 - 1 : null) },
    );
  }
  return tablaCuentas({
    id: "cons", codigos: CUENTAS.map((c) => c.codigo), nombre: (c) => CUENTA[c].nombre, columnas: cols, tipo: f.tipo, resultado: f.tipo === "todos",
    filtro: (c) => ft(c) && (f.sinUso || Modelo.enUso(c, "consolidado")),
    claseFila: (c) => (Modelo.enUso(c, "consolidado") ? "" : "sin-uso"),
  }) + `<p class="subtle" style="padding:8px 14px;margin:0;font-size:12.5px">* Real 2026 = real enero–octubre + proyección noviembre–diciembre, tomado del Excel del presupuesto.</p>`;
}

/* =====================================================================
   PRESUPUESTO POR AGENCIA
   ===================================================================== */
function vistaAgencia(ag) {
  const t = Modelo.totales(ag), ti = Modelo.totales(ag, TODOS_MESES, "inicial");
  const p = BASE.personal[ag];
  const sinUso = conteoSinUso(ag);
  const nRef = ESTADO.reformas.filter((r) => r.estado === "aplicada" && r.lineas.some((l) => l.agencia === ag)).length;
  return `
  <div class="cabecera"><div><div class="eyebrow" style="color:${AG_COLOR[ag]}">Presupuesto por agencia</div><h1>Agencia ${nombreAg(ag)} · ${BASE.anio}</h1><p>${CUENTAS.length - sinUso} cuentas contables en uso · ${nRef} reforma${nRef === 1 ? "" : "s"} aplicada${nRef === 1 ? "" : "s"}</p></div>
    <div class="acciones"><button class="btn btn-secundario" data-accion="exportar-presupuesto">${ico("download")} Exportar a Excel</button><button class="btn btn-primario" data-accion="nueva-reforma" data-agencia="${ag}">${ico("file-pen-line")} Registrar reforma</button></div></div>
  <div class="grid g-4 mb">
    ${statCard("Ingresos", "trending-up", fmt(t.ingresos), Math.abs(t.ingresos - ti.ingresos) > 0.004 ? `Inicial: ${fmt(ti.ingresos)}` : "")}
    ${statCard("Gastos", "trending-down", fmt(t.gastos), Math.abs(t.gastos - ti.gastos) > 0.004 ? `Inicial: ${fmt(ti.gastos)}` : "")}
    ${statCard("Utilidad", "piggy-bank", `<span class="${signo(t.utilidad)}">${fmt(t.utilidad)}</span>`, `Margen ${fmtPct(t.margen)}`)}
    ${statCard("Personal", "users", String(p.colaboradores), `Costo anual ${fmt(p.costoAnual)}`)}
  </div>
  <div class="aviso info">${ico("info")}<div><b>¿Necesitas cambiar un valor?</b>Haz clic sobre cualquier monto (o en ${ico("pencil", 'style="width:14px;height:14px;vertical-align:-2px"')}) para registrar una reforma. Todo cambio exige el acta de aprobación y queda registrado en <a href="#/reformas">Reformas y actas</a>. Las celdas en amarillo ya fueron reformadas.</div></div>
  <div class="barra">
    ${chips("ag.vista", [["mensual", "Detalle mensual"], ["anual", "Resumen anual"]], UI.ag.vista)}
    ${chips("ag.tipo", [["todos", "Todo"], ["ingreso", "Ingresos"], ["gasto", "Gastos"]], UI.ag.tipo)}
    <div class="buscar">${ico("search")}<input class="input" placeholder="Buscar código o cuenta…" data-in="buscar" data-g="ag" value="${esc(UI.ag.buscar)}"></div>
    <label class="check"><input type="checkbox" data-ch="sinuso" data-g="ag" ${UI.ag.sinUso ? "checked" : ""}> Mostrar cuentas que ${nombreAg(ag)} no usa (${sinUso})</label>
    <span class="espacio"></span>
    <button class="btn btn-sm btn-fantasma" data-accion="colapsar-todo" data-t="ag-${ag}">${ico("chevrons-down-up")} Contraer</button>
    <button class="btn btn-sm btn-fantasma" data-accion="expandir-todo" data-t="ag-${ag}">${ico("chevrons-up-down")} Expandir</button>
  </div>
  <div class="tabla-wrap" id="tabla">${tablaAgencia(ag)}</div>`;
}
function tablaAgencia(ag) {
  const f = UI.ag, ft = filtroTexto(f.buscar);
  let cols;
  if (f.vista === "mensual") {
    cols = columnasMensuales((c, m) => Modelo.meses(c, ag)[m], {
      attrsMes: (c, m) => `data-accion="reformar" data-codigo="${c}" data-agencia="${ag}" data-mes="${m}" title="Clic para reformar ${MESES[m]}"`,
      claseMes: (c, m) => "editable" + (Math.abs(Modelo.meses(c, ag)[m] - Modelo.meses(c, ag, "inicial")[m]) > 0.004 ? " modificado" : ""),
    });
  } else {
    cols = [
      { key: "ini", titulo: "Inicial aprobado", tipo: "money", valor: (c) => Modelo.presup(c, ag, TODOS_MESES, "inicial") },
      { key: "ref", titulo: "Reformas", tipo: "money", derivar: (s) => s.vig - s.ini },
      { key: "vig", titulo: "Vigente 2027", tipo: "money", valor: (c) => Modelo.presup(c, ag), clase: "fw" },
      { key: "a26", titulo: "Real 2026*", tipo: "money", valor: (c) => Modelo.total2026(c, ag) },
      { key: "dif", titulo: "Var. $", tipo: "money", derivar: (s) => s.vig - s.a26 },
      { key: "var", titulo: "Var. %", tipo: "pct", derivar: (s) => (Math.abs(s.a26) > 0.005 ? s.vig / s.a26 - 1 : null) },
      { key: "crit", titulo: "Base de cálculo", tipo: "texto", derivar: (s, ctx) => (ctx.nivel === "hoja" ? `<small class="muted" style="display:block;max-width:340px;white-space:normal;line-height:1.3">${esc((CUENTA[ctx.codigo].criterio || {})[ag] || "")}</small>` : "") },
    ];
  }
  return tablaCuentas({
    id: "ag-" + ag, codigos: CUENTAS.map((c) => c.codigo), nombre: (c) => CUENTA[c].nombre,
    tituloNombre: (c) => CUENTA[c].nombre + ((CUENTA[c].criterio || {})[ag] ? "\nBase de cálculo: " + CUENTA[c].criterio[ag] : ""),
    columnas: cols, tipo: f.tipo, resultado: f.tipo === "todos",
    filtro: (c) => ft(c) && (f.sinUso || Modelo.enUso(c, ag)),
    claseFila: (c) => (Modelo.enUso(c, ag) ? "" : "sin-uso"),
    accion: (c) => `<button class="btn-icono" title="Reformar esta cuenta" data-accion="reformar" data-codigo="${c}" data-agencia="${ag}">${ico("pencil")}</button>`,
  }) + `<p class="subtle" style="padding:8px 14px;margin:0;font-size:12.5px">* Real 2026 = real enero–octubre + proyección noviembre–diciembre, tomado del Excel del presupuesto de la agencia.</p>`;
}

/* =====================================================================
   EJECUCIÓN VS PRESUPUESTO
   ===================================================================== */
function periodoEjec() {
  const f = UI.ejec;
  const cargados = Modelo.mesesCargados(f.ambito);
  if (f.mes === null || !cargados.includes(Number(f.mes))) f.mes = cargados.length ? cargados[cargados.length - 1] : null;
  if (f.mes === null) return null;
  const mes = Number(f.mes);
  return f.modo === "mes" ? [mes] : TODOS_MESES.slice(0, mes + 1);
}
/** Presupuesto comparable: solo los meses que cada agencia ya tiene cargados. */
function presupComparable(codigo, ambito, meses) {
  return agsDe(ambito).reduce((s, a) => s + Modelo.presup(codigo, a, meses.filter((m) => ESTADO.ejecucion[a][m])), 0);
}
function vistaEjecucion() {
  const f = UI.ejec;
  if (!AG_IDS.some((a) => Object.keys(ESTADO.ejecucion[a]).length)) {
    return `<div class="cabecera"><div><div class="eyebrow">Seguimiento</div><h1>Ejecución vs presupuesto</h1><p>Compara mes a mes lo registrado por contabilidad contra lo presupuestado.</p></div></div>
    <div class="tarjeta"><div class="vacio"><div class="ico">${ico("bar-chart-3")}</div><h3>Todavía no hay datos reales</h3><p>Carga el reporte mensual del sistema contable (Excel o CSV) de cualquier agencia y aquí verás el cumplimiento de ingresos, la ejecución de gastos y las cuentas sobregiradas.</p><a class="btn btn-primario" href="#/carga">${ico("upload")} Cargar reporte mensual</a></div></div>`;
  }
  const meses = periodoEjec();
  const cargados = Modelo.mesesCargados(f.ambito);
  const selectorMes = `<select class="input" data-ch="ejec-mes">${cargados.map((m) => `<option value="${m}" ${m === Number(f.mes) ? "selected" : ""}>${MESES[m]} ${BASE.anio}</option>`).join("")}</select>`;
  const barra = `<div class="barra">
    ${chips("ejec.ambito", [["consolidado", "Consolidado"], ...AGENCIAS.map((a) => [a.id, a.nombre])], f.ambito)}
    ${meses ? selectorMes : ""}
    ${chips("ejec.modo", [["acumulado", "Acumulado a la fecha"], ["mes", "Solo el mes"]], f.modo)}
  </div>`;
  const cab = `<div class="cabecera"><div><div class="eyebrow">Seguimiento</div><h1>Ejecución vs presupuesto</h1><p>Lo registrado por contabilidad frente a lo presupuestado · ${nombreAg(f.ambito)}</p></div>
    <div class="acciones"><button class="btn btn-secundario" data-accion="exportar-ejecucion" ${meses ? "" : "disabled"}>${ico("download")} Exportar a Excel</button><a class="btn btn-primario" href="#/carga">${ico("upload")} Cargar otro mes</a></div></div>`;
  if (!meses) return cab + barra + `<div class="tarjeta"><div class="vacio"><div class="ico">${ico("calendar-x")}</div><h3>${nombreAg(f.ambito)} no tiene meses cargados</h3><p>Selecciona otra agencia o carga su reporte mensual.</p><a class="btn btn-primario" href="#/carga">${ico("upload")} Cargar reporte</a></div></div>`;

  const per = f.modo === "mes" || meses.length === 1 ? MESES[meses[meses.length - 1]] : `Enero – ${MESES[meses[meses.length - 1]]}`;
  const faltan = agsDe(f.ambito).filter((a) => meses.some((m) => !ESTADO.ejecucion[a][m]));
  const P = { ingresos: 0, gastos: 0 }, R = Modelo.totales(f.ambito, meses, "real");
  CUENTAS.forEach((c) => { const v = presupComparable(c.codigo, f.ambito, meses); if (esIngreso(c.codigo)) P.ingresos += v; else P.gastos += v; });
  P.utilidad = P.ingresos - P.gastos;
  const estI = Modelo.estado("ingreso", P.ingresos, R.ingresos), estG = Modelo.estado("gasto", P.gastos, R.gastos);
  const alertas = CUENTAS.filter((c) => Modelo.estado(c.codigo, presupComparable(c.codigo, f.ambito, meses), Modelo.realCuenta(c.codigo, f.ambito, meses)).nivel === 3).length;
  const extras = Modelo.noPresupuestadas(f.ambito, meses);

  // gráfico mensual
  const pm = TODOS_MESES.map((m) => Modelo.totales(f.ambito, [m]));
  const rm = TODOS_MESES.map((m) => (Modelo.mesesCargados(f.ambito).includes(m) ? Modelo.totales(f.ambito, [m], "real") : null));
  const series = [
    { nombre: "Ingresos presupuestados", color: "#206c31", estilo: "tenue", valores: pm.map((x) => x.ingresos) },
    { nombre: "Ingresos reales", color: "#206c31", valores: rm.map((x) => (x ? x.ingresos : null)) },
    { nombre: "Gastos presupuestados", color: "#c6362f", estilo: "tenue", valores: pm.map((x) => x.gastos) },
    { nombre: "Gastos reales", color: "#c6362f", valores: rm.map((x) => (x ? x.gastos : null)) },
  ];

  return cab + barra + `
  ${faltan.length ? `<div class="aviso alerta">${ico("triangle-alert")}<div><b>Datos incompletos para el período</b>${faltan.map(nombreAg).join(", ")} no tiene${faltan.length > 1 ? "n" : ""} cargados todos los meses de ${per.toLowerCase()}. Para que la comparación sea justa, el presupuesto solo considera los meses que sí están cargados.</div></div>` : ""}
  <div class="grid g-4 mb">
    ${statCard("Ingresos reales", "trending-up", fmt(R.ingresos), `Presupuesto ${fmt(P.ingresos)} · <span class="badge ${estI.clase}">${fmtPct(P.ingresos ? R.ingresos / P.ingresos : null)} cumplido</span>`)}
    ${statCard("Gastos reales", "trending-down", fmt(R.gastos), `Presupuesto ${fmt(P.gastos)} · <span class="badge ${estG.clase}">${fmtPct(P.gastos ? R.gastos / P.gastos : null)} ejecutado</span>`)}
    ${statCard("Resultado real", "piggy-bank", `<span class="${signo(R.utilidad)}">${fmt(R.utilidad)}</span>`, `Presupuestado ${fmt(P.utilidad)} · diferencia ${fmt(R.utilidad - P.utilidad)}`, "")}
    ${statCard("Alertas", "siren", String(alertas + extras.length), `${alertas} cuenta${alertas === 1 ? "" : "s"} fuera de rango · ${extras.length} no presupuestada${extras.length === 1 ? "" : "s"}`)}
  </div>
  <div class="tarjeta mb"><div class="tarjeta-cab"><div><h3>Presupuesto vs real por mes</h3><p class="sub" style="margin:0">${nombreAg(f.ambito)} · barras claras = presupuesto, oscuras = real</p></div>${Graficos.leyenda(series)}</div>
    <div class="grafico">${Graficos.barras({ etiquetas: MESES_C, series, alto: 250 })}</div></div>
  <div class="barra">
    ${chips("ejec.filtro", [["todas", "Todas las cuentas"], ["desviacion", "Con desviación"], ["alertas", "Solo alertas"]], f.filtro)}
    <div class="buscar">${ico("search")}<input class="input" placeholder="Buscar código o cuenta…" data-in="buscar" data-g="ejec" value="${esc(f.buscar)}"></div>
    <span class="espacio"></span><span class="muted" style="font-size:13.5px">Período: <b>${per} ${BASE.anio}</b> · tolerancia ±${ESTADO.config.tolerancia}%</span>
  </div>
  <div class="tabla-wrap" id="tabla">${tablaEjecucion(meses, extras)}</div>`;
}
function tablaEjecucion(meses, extras) {
  const f = UI.ejec, ft = filtroTexto(f.buscar);
  extras = extras || Modelo.noPresupuestadas(f.ambito, meses);
  const nombresExtra = Object.fromEntries(extras.map((e) => [e.codigo, e.nombre]));
  const pres = (c) => (CUENTA[c] ? presupComparable(c, f.ambito, meses) : 0);
  const real = (c) => Modelo.realCuenta(c, f.ambito, meses);
  const cols = [
    { key: "p", titulo: "Presupuesto", tipo: "money", valor: pres },
    { key: "r", titulo: "Real", tipo: "money", valor: real, clase: "fw" },
    { key: "d", titulo: "Desviación", tipo: "html", derivar: (s) => s.r - s.p, render: (v, ctx) => {
      if (Math.abs(v) < 0.005) return '<span class="cero">–</span>';
      const bueno = ctx.tipo === "gasto" ? v < 0 : v > 0;
      return `<span class="${bueno ? "pos" : "neg"}">${v > 0 ? "+" : ""}${fmt(v)}</span>`;
    }, clase: "num" },
    { key: "e", titulo: "% Ejecución", tipo: "html", derivar: (s) => (Math.abs(s.p) > 0.005 ? s.r / s.p : null), render: (v, ctx, s) => {
      if (v === null) return '<span class="cero">–</span>';
      const est = ctx.tipo === "resultado" ? null : Modelo.estado(ctx.tipo, s.p, s.r);
      const cls = est ? (est.nivel === 3 ? "mal" : est.nivel === 2 ? "alerta" : "") : "";
      return `<div class="barra-ejec">${fmtPct(v)}<span class="pista"><i class="${cls}" style="width:${Math.min(Math.max(v, 0), 1) * 100}%"></i></span></div>`;
    }, clase: "num" },
    { key: "s", titulo: "Estado", tipo: "html-izq", derivar: () => null, render: (v, ctx, s) => {
      if (ctx.tipo === "resultado") return "";
      const est = Modelo.estado(ctx.tipo, s.p, s.r);
      return `<span class="badge ${est.clase}">${est.texto}</span>`;
    } },
  ];
  const codigos = CUENTAS.map((c) => c.codigo).concat(extras.map((e) => e.codigo));
  return tablaCuentas({
    id: "ejec", codigos, codigosTotales: codigos,
    nombre: (c) => (CUENTA[c] ? CUENTA[c].nombre : (nombresExtra[c] || "Cuenta no presupuestada") + " · NO PRESUPUESTADA"),
    columnas: cols, resultado: true,
    filtro: (c) => {
      if (!ft(c)) return false;
      const p = pres(c), r = real(c);
      if (Math.abs(p) < 0.005 && Math.abs(r) < 0.005) return false;
      if (f.filtro === "desviacion") return Math.abs(r - p) >= 0.5;
      if (f.filtro === "alertas") return Modelo.estado(c, p, r).nivel === 3;
      return true;
    },
    claseFila: (c) => (CUENTA[c] ? "" : "extra"),
  });
}

/* =====================================================================
   INDICADORES
   ===================================================================== */
function vistaIndicadores() {
  const f = UI.ind;
  const cargados = Modelo.mesesCargados(f.ambito);
  if (f.periodo !== "anual" && !cargados.includes(Number(f.periodo))) f.periodo = "anual";
  const conReal = f.periodo !== "anual";
  const meses = conReal ? TODOS_MESES.slice(0, Number(f.periodo) + 1) : TODOS_MESES;
  // presupuesto comparable: si hay datos reales, solo meses cargados por agencia
  const P = conReal ? indicadoresComparables(f.ambito, meses) : Modelo.indicadores(f.ambito, meses);
  const R = conReal ? Modelo.indicadores(f.ambito, meses, "real") : null;

  const filaC = (op, et, k, clase = "") => {
    const p = P[k], r = R ? R[k] : null;
    return `<tr class="${clase}"><td class="op">${op}</td><td>${et}</td><td class="num">${fmt(p)}</td>${R ? `<td class="num">${fmt(r)}</td><td class="num ${signo(r - p)}">${fmt(r - p)}</td><td class="num">${Math.abs(p) > 0.005 ? fmtPct(r / p) : "—"}</td>` : ""}</tr>`;
  };
  const kpi = (et, k, formula, sentido) => {
    const p = P[k], r = R ? R[k] : null;
    let est = "";
    if (R && p !== null && r !== null) { const mejor = sentido === "mayor" ? r >= p : r <= p; est = `<span class="badge ${mejor ? "b-ok" : "b-mal"}">${mejor ? "Mejor" : "Peor"} que lo presupuestado</span>`; }
    return `<div class="tarjeta kpi"><div class="et"><span>${et}</span>${ico(sentido === "mayor" ? "arrow-up-right" : "arrow-down-right")}</div>
      <div class="val">${R ? fmtPct(r) : fmtPct(p)}</div>
      <div class="det muted" style="font-size:13.5px">${R ? `Presupuesto ${fmtPct(p)} ` : "Presupuestado "}${est}</div>
      <div class="formula">${formula} · ${sentido === "mayor" ? "mientras más alto, mejor" : "mientras más bajo, mejor"}</div></div>`;
  };
  const sinParam = !ESTADO.config.activosPromedio || !ESTADO.config.patrimonioPromedio;

  const opcionesPer = `<select class="input" data-ch="ind-periodo"><option value="anual">Año ${BASE.anio} completo (solo presupuesto)</option>${cargados.map((m) => `<option value="${m}" ${String(m) === String(f.periodo) ? "selected" : ""}>Acumulado a ${MESES[m]} (presupuesto vs real)</option>`).join("")}</select>`;

  const agTabla = AGENCIAS.map((a) => {
    const x = conReal ? Modelo.indicadores(a.id, meses, "real") : Modelo.indicadores(a.id, meses);
    return `<tr><td><span class="punto-ag" style="background:${AG_COLOR[a.id]};display:inline-block"></span> ${a.nombre}</td><td class="num">${fmt(x.ingresos)}</td><td class="num">${fmt(x.gastos)}</td><td class="num ${signo(x.ganancia)}">${fmt(x.ganancia)}</td><td class="num">${fmtPct(x.margenUtilidad)}</td><td class="num">${fmtPct(x.pctMni)}</td><td class="num">${fmtPct(x.eficiencia)}</td><td class="num">${fmtPct(x.personalIngresos)}</td></tr>`;
  }).join("");

  return `
  <div class="cabecera"><div><div class="eyebrow">Seguimiento</div><h1>Indicadores financieros</h1><p>Márgenes y KPIs gerenciales calculados desde las cuentas contables · ${nombreAg(f.ambito)}</p></div></div>
  <div class="barra">${chips("ind.ambito", [["consolidado", "Consolidado"], ...AGENCIAS.map((a) => [a.id, a.nombre])], f.ambito)}${opcionesPer}</div>
  ${!cargados.length ? `<div class="aviso info">${ico("info")}<div>Se muestran los indicadores presupuestados. Cuando cargues reportes mensuales podrás compararlos con los reales.</div></div>` : ""}
  <div class="grid g-4 mb">
    ${kpi("Margen neto de intereses", "pctMni", "(5.1 − 4.1) / 5.1", "mayor")}
    ${kpi("Margen financiero", "margenFinanciero", "Margen neto financiero / ingresos", "mayor")}
    ${kpi("Eficiencia operativa", "eficiencia", "Gastos de operación / margen neto financiero", "menor")}
    ${kpi("Costo de riesgo", "costoRiesgo", "Provisiones / margen bruto financiero", "menor")}
    ${kpi("Margen de utilidad", "margenUtilidad", "Ganancia del ejercicio / ingresos", "mayor")}
    ${kpi("Gasto de personal / ingresos", "personalIngresos", "4.5.01 / ingresos totales", "menor")}
    ${kpi("Costo de fondeo", "costoFondeoIngresos", "Intereses causados / intereses ganados", "menor")}
    ${sinParam ? `<div class="tarjeta kpi"><div class="et"><span>ROA y ROE</span>${ico("settings")}</div><div class="val" style="font-size:18px">Faltan datos</div><div class="formula">Ingresa activos y patrimonio promedio en <a href="#/ajustes">Ajustes</a> para calcularlos.</div></div>` : `<div class="tarjeta kpi"><div class="et"><span>ROA · ROE (anualizados)</span>${ico("landmark")}</div><div class="val" style="font-size:22px">${fmtPct(R ? R.roa : P.roa, 2)} · ${fmtPct(R ? R.roe : P.roe, 2)}</div><div class="formula">Utilidad anualizada / activos y patrimonio promedio</div></div>`}
  </div>
  <div class="grid g-2-1 mb">
    <div class="tarjeta" style="padding:0;overflow:hidden"><div style="padding:20px 22px 8px"><h3>Cascada de márgenes</h3><p class="sub">Del ingreso financiero a la ganancia del ejercicio ${conReal ? `· enero – ${MESES[Number(f.periodo)]}` : `· año ${BASE.anio}`}</p></div>
      <table class="cascada"><thead><tr><th></th><th>Concepto</th><th class="num">Presupuesto</th>${R ? '<th class="num">Real</th><th class="num">Desviación</th><th class="num">Cumpl.</th>' : ""}</tr></thead><tbody>
        ${filaC("", "Ingresos financieros (5.1)", "ingFin")}
        ${filaC("−", "Gastos financieros (4.1)", "gasFin")}
        ${filaC("=", "Margen neto de intereses", "mni", "margen")}
        ${filaC("+", "Ingresos por servicios y comisiones netas (5.2 a 5.4 − 4.2 − 4.3)", "servicios")}
        ${filaC("=", "Margen bruto financiero", "mbf", "margen")}
        ${filaC("−", "Provisiones (4.4)", "provisiones")}
        ${filaC("=", "Margen neto financiero", "mnf", "margen")}
        ${filaC("−", "Gastos de operación (4.5)", "operacion")}
        ${filaC("=", "Margen de intermediación", "mi", "margen")}
        ${filaC("+", "Otros ingresos operacionales netos (5.5 − 4.6)", "otrosOper")}
        ${filaC("=", "Margen operacional", "mo", "margen")}
        ${filaC("+", "Otros ingresos netos (5.6 − 4.7)", "otrosNoOper")}
        ${filaC("=", "Ganancia antes de impuestos", "gai", "margen")}
        ${filaC("−", "Impuestos y participación a empleados (4.8)", "impuestos")}
        ${filaC("=", "Ganancia del ejercicio", "ganancia", "final")}
      </tbody></table></div>
    <div class="tarjeta"><h3>Utilidad por agencia</h3><p class="sub">${conReal ? "Real acumulado" : "Presupuesto anual"}</p>${Graficos.horizontales(AGENCIAS.map((a) => ({ nombre: a.nombre, valor: (conReal ? Modelo.indicadores(a.id, meses, "real") : Modelo.indicadores(a.id, meses)).ganancia, color: AG_COLOR[a.id] })))}
      <p class="subtle" style="font-size:12.5px;margin-top:14px">Las barras muestran el valor absoluto; las cifras negativas indican pérdida.</p></div>
  </div>
  <div class="tarjeta" style="padding:0;overflow:auto"><div style="padding:20px 22px 8px"><h3>Rentabilidad y eficiencia por agencia</h3><p class="sub">${conReal ? `Valores reales enero – ${MESES[Number(f.periodo)]}` : `Presupuesto ${BASE.anio}`}</p></div>
    <table class="cascada"><thead><tr><th>Agencia</th><th class="num">Ingresos</th><th class="num">Gastos</th><th class="num">Utilidad</th><th class="num">Margen</th><th class="num">MNI %</th><th class="num">Eficiencia</th><th class="num">Personal / ingresos</th></tr></thead><tbody>${agTabla}</tbody></table></div>`;
}
/** Indicadores presupuestados solo con los meses que cada agencia tiene cargados. */
function indicadoresComparables(ambito, meses) {
  const parciales = agsDe(ambito).map((a) => Modelo.indicadores(a, meses.filter((m) => ESTADO.ejecucion[a][m])));
  const out = {};
  ["ingFin", "gasFin", "mni", "servicios", "mbf", "provisiones", "mnf", "operacion", "mi", "otrosOper", "mo", "otrosNoOper", "gai", "impuestos", "ganancia", "ingresos", "gastos", "personal"]
    .forEach((k) => { out[k] = suma(parciales.map((p) => p[k])); });
  const fr = meses.length / 12, cfg = ESTADO.config;
  Object.assign(out, {
    pctMni: out.ingFin ? out.mni / out.ingFin : null, eficiencia: out.mnf ? out.operacion / out.mnf : null,
    costoRiesgo: out.mbf ? out.provisiones / out.mbf : null, margenFinanciero: out.ingresos ? out.mnf / out.ingresos : null,
    margenUtilidad: out.ingresos ? out.ganancia / out.ingresos : null, personalIngresos: out.ingresos ? out.personal / out.ingresos : null,
    costoFondeoIngresos: out.ingFin ? out.gasFin / out.ingFin : null,
    roa: cfg.activosPromedio ? out.ganancia / fr / cfg.activosPromedio : null, roe: cfg.patrimonioPromedio ? out.ganancia / fr / cfg.patrimonioPromedio : null,
  });
  return out;
}

/* =====================================================================
   REFORMAS Y ACTAS
   ===================================================================== */
const TIPO_REF = { ajuste: ["Ajuste de cuenta", "sliders-horizontal"], traspaso: ["Traspaso entre cuentas", "arrow-left-right"] };
function vistaReformas() {
  const lista = [...ESTADO.reformas].reverse();
  const aplicadas = ESTADO.reformas.filter((r) => r.estado === "aplicada");
  const ti = Modelo.totales("consolidado", TODOS_MESES, "inicial"), t = Modelo.totales("consolidado");
  const ultima = Modelo.ultimaAplicada();
  const items = lista.map((r) => {
    const imp = Modelo.impactoReforma(r);
    const ags = [...new Set(r.lineas.map((l) => nombreAg(l.agencia)))].join(", ");
    const cuentas = r.lineas.map((l) => l.codigo).join(", ");
    return `<div class="reforma-item ${r.estado === "anulada" ? "anulada" : ""}">
      <div class="ico">${ico(TIPO_REF[r.tipo][1])}</div>
      <div><h4>${TIPO_REF[r.tipo][0]} · ${esc(ags)} ${r.estado === "anulada" ? '<span class="badge b-neutro">Anulada</span>' : '<span class="badge b-ok">Aplicada</span>'}</h4>
        <div class="meta"><span>${ico("stamp", 'style="width:14px;height:14px;vertical-align:-2px"')} Acta N° <b>${esc(r.acta.numero)}</b> · ${fechaLarga(r.acta.fecha)} · ${esc(r.acta.organo)}</span><span>Cuentas: ${esc(cuentas)}</span></div>
        <div class="meta" style="margin-top:3px"><span>${esc(r.acta.motivo).slice(0, 160)}${r.acta.motivo.length > 160 ? "…" : ""}</span></div>
        <div class="meta" style="margin-top:3px"><span>Registrado por ${esc(r.responsable)} · ${fechaHora(r.fecha)}</span><span>Efecto en utilidad: <b class="${signo(imp.utilidad)}">${imp.utilidad > 0 ? "+" : ""}${fmt(imp.utilidad)}</b></span></div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
        <button class="btn btn-sm btn-secundario" data-accion="ver-reforma" data-id="${r.id}">${ico("eye")} Detalle</button>
        ${r.acta.archivo ? `<button class="btn btn-sm btn-fantasma" data-accion="descargar-acta" data-id="${r.id}">${ico("paperclip")} Acta</button>` : ""}
        ${ultima && ultima.id === r.id ? `<button class="btn btn-sm btn-fantasma" data-accion="anular-reforma" data-id="${r.id}" title="Revierte los valores a como estaban antes">${ico("undo-2")} Anular</button>` : ""}
      </div></div>`;
  }).join("");
  return `
  <div class="cabecera"><div><div class="eyebrow">Control</div><h1>Reformas y actas</h1><p>Historial de todos los cambios al presupuesto aprobado, con el acta que los respalda.</p></div>
    <div class="acciones"><button class="btn btn-primario" data-accion="nueva-reforma">${ico("file-pen-line")} Registrar reforma</button></div></div>
  <div class="grid g-4 mb">
    ${statCard("Reformas aplicadas", "stamp", String(aplicadas.length), `${ESTADO.reformas.length - aplicadas.length} anuladas`)}
    ${statCard("Cambio en ingresos", "trending-up", fmt(t.ingresos - ti.ingresos), `Inicial ${fmt(ti.ingresos)} → vigente ${fmt(t.ingresos)}`)}
    ${statCard("Cambio en gastos", "trending-down", fmt(t.gastos - ti.gastos), `Inicial ${fmt(ti.gastos)} → vigente ${fmt(t.gastos)}`)}
    ${statCard("Utilidad vigente", "piggy-bank", `<span class="${signo(t.utilidad)}">${fmt(t.utilidad)}</span>`, `Inicial aprobada ${fmt(ti.utilidad)}`)}
  </div>
  <div class="tarjeta">${items || `<div class="vacio"><div class="ico">${ico("stamp")}</div><h3>El presupuesto está tal como fue aprobado</h3><p>Cuando la Asamblea apruebe un cambio o reajuste, regístralo aquí con el número de acta y el documento escaneado. El presupuesto de la agencia y el general se actualizan automáticamente.</p><button class="btn btn-primario" data-accion="nueva-reforma">${ico("file-pen-line")} Registrar la primera reforma</button></div>`}</div>`;
}

/* =====================================================================
   AJUSTES Y RESPALDO
   ===================================================================== */
function vistaAjustes() {
  const c = ESTADO.config;
  const nEjec = AG_IDS.reduce((s, a) => s + Object.keys(ESTADO.ejecucion[a]).length, 0);
  return `
  <div class="cabecera"><div><div class="eyebrow">Configuración</div><h1>Ajustes y respaldo</h1><p>Parámetros del sistema, copias de seguridad y origen de los datos.</p></div></div>
  <div class="grid g-2 mb">
    <div class="tarjeta"><h3>Parámetros</h3><p class="sub">Se usan en el semáforo de ejecución y en los indicadores.</p>
      <div class="form-grid">
        <div class="campo full"><label>Usuario responsable</label><input class="input" id="cfg-resp" value="${esc(c.responsable)}" placeholder="Nombre y apellido"><span class="ayuda">Aparece en el registro de reformas y cargas.</span></div>
        <div class="campo"><label>Tolerancia del semáforo (%)</label><input class="input" id="cfg-tol" inputmode="decimal" value="${c.tolerancia}"><span class="ayuda">Gasto hasta 100% + tolerancia = amarillo; más = rojo.</span></div>
        <div class="campo"></div>
        <div class="campo"><label>Activos totales promedio 2027 (USD)</label><input class="input" id="cfg-act" inputmode="decimal" value="${c.activosPromedio || ""}" placeholder="Para ROA"></div>
        <div class="campo"><label>Patrimonio promedio 2027 (USD)</label><input class="input" id="cfg-pat" inputmode="decimal" value="${c.patrimonioPromedio || ""}" placeholder="Para ROE"></div>
      </div>
      <div style="margin-top:16px"><button class="btn btn-primario" data-accion="guardar-ajustes">${ico("save")} Guardar parámetros</button></div></div>
    <div class="tarjeta"><h3>Respaldo de la información</h3><p class="sub">Los datos se guardan en este navegador y equipo. Descarga un respaldo con frecuencia (incluye reformas, actas adjuntas y ejecución cargada).</p>
      <div style="display:flex;flex-direction:column;gap:10px;align-items:flex-start">
        <button class="btn btn-secundario" data-accion="exportar-presupuesto">${ico("file-spreadsheet")} Exportar presupuesto vigente a Excel</button>
        <button class="btn btn-secundario" data-accion="respaldo-descargar">${ico("download")} Descargar respaldo completo (.json)</button>
        <button class="btn btn-secundario" data-accion="respaldo-restaurar">${ico("upload")} Restaurar desde un respaldo</button>
      </div>
      <hr style="border:0;border-top:1px solid var(--border-subtle);margin:20px 0">
      <h3 style="font-size:18px">Zona de cuidado</h3><p class="sub">Acciones que no se pueden deshacer. Descarga un respaldo antes.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-sm btn-secundario" data-accion="borrar-ejecucion" ${nEjec ? "" : "disabled"}>${ico("trash-2")} Borrar ejecución cargada (${nEjec} meses)</button>
        <button class="btn btn-sm btn-peligro" data-accion="restablecer">${ico("rotate-ccw")} Volver al presupuesto aprobado</button>
      </div></div>
  </div>
  <div class="tarjeta"><h3>Origen de los datos</h3><p class="sub">Valores tomados sin redondear del Excel aprobado. Para actualizar la base ejecuta <span class="mono">python herramientas/extraer_presupuesto.py</span>.</p>
    <div class="ag-card" style="--c:transparent"><div class="filas" style="max-width:620px">
      <span>Archivo fuente</span><span>${esc(BASE.fuente)}</span>
      <span>Extraído</span><span>${esc(BASE.generado)}</span>
      <span>Cuentas en el catálogo</span><span>${CUENTAS.length}</span>
      <span>Agencias</span><span>${AGENCIAS.map((a) => a.nombre).join(", ")}</span>
      <span>Datos locales creados</span><span>${fechaHora(ESTADO.creado)}</span>
    </div></div></div>`;
}
