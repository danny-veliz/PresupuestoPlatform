/* Aplicación: navegación, eventos, reformas, carga del reporte contable y exportaciones. */
"use strict";

/* =====================================================================
   NAVEGACIÓN
   ===================================================================== */
const ruta = () => (location.hash.replace(/^#\/?/, "") || "panel").split("/");
const TITULOS = {
  panel: "Panel general", consolidado: "Presupuesto general", agencia: "Presupuesto por agencia", carga: "Cargar reporte mensual",
  ejecucion: "Ejecución vs presupuesto", indicadores: "Indicadores", reformas: "Reformas y actas", ajustes: "Ajustes y respaldo",
};

function render(conservarScroll = false) {
  const [v, p] = ruta();
  const y = window.scrollY;
  let html;
  switch (v) {
    case "consolidado": html = vistaConsolidado(); break;
    case "agencia": html = AG_IDS.includes(p) ? vistaAgencia(p) : vistaPanel(); break;
    case "carga": html = vistaCarga(); break;
    case "ejecucion": html = vistaEjecucion(); break;
    case "indicadores": html = vistaIndicadores(); break;
    case "reformas": html = vistaReformas(); break;
    case "ajustes": html = vistaAjustes(); break;
    default: html = vistaPanel();
  }
  $("#vista").innerHTML = html;
  $("#migas").innerHTML = `${ico("house", 'style="width:15px;height:15px"')} <span>/</span> ${v === "agencia" ? `Presupuesto <span>/</span> <b>${nombreAg(p)}</b>` : `<b>${TITULOS[v] || TITULOS.panel}</b>`}`;
  actualizarNav(v, p);
  pintarIconos();
  window.scrollTo(0, conservarScroll ? y : 0);
}
function refrescarTabla() {
  const cont = $("#tabla"); if (!cont) return render(true);
  const [v, p] = ruta();
  const st = cont.scrollTop, sl = cont.scrollLeft;
  if (v === "consolidado") cont.innerHTML = tablaConsolidado();
  else if (v === "agencia") cont.innerHTML = tablaAgencia(p);
  else if (v === "ejecucion") cont.innerHTML = tablaEjecucion(periodoEjec());
  cont.scrollTop = st; cont.scrollLeft = sl;
  pintarIconos();
}
function actualizarNav(v, p) {
  $$(".nav a").forEach((a) => {
    const [hv, hp] = a.getAttribute("href").replace(/^#\/?/, "").split("/");
    a.classList.toggle("activo", hv === v && (hp || "") === (p || "") || (hv === "panel" && !TITULOS[v]));
  });
  const nRef = ESTADO.reformas.filter((r) => r.estado === "aplicada").length;
  $("#nav-reformas").textContent = nRef || ""; $("#nav-reformas").classList.toggle("hidden", !nRef);
  const nCarg = AG_IDS.reduce((s, a) => s + Object.keys(ESTADO.ejecucion[a]).length, 0);
  $("#nav-carga").textContent = nCarg ? `${nCarg}/36` : ""; $("#nav-carga").classList.toggle("hidden", !nCarg);
  const r = ESTADO.config.responsable || "Sin usuario";
  $("#usuario-nombre").textContent = r;
  $("#usuario-ini").textContent = r.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
}

/* =====================================================================
   MODALES, CONFIRMACIONES Y AVISOS
   ===================================================================== */
function toast(msg, tipo = "ok") {
  const t = document.createElement("div");
  t.className = "toast " + (tipo === "error" ? "error" : "");
  t.innerHTML = ico(tipo === "error" ? "circle-alert" : "circle-check") + `<span>${msg}</span>`;
  $("#toasts").appendChild(t); pintarIconos();
  setTimeout(() => { t.style.transition = "opacity .3s"; t.style.opacity = "0"; setTimeout(() => t.remove(), 300); }, tipo === "error" ? 6000 : 3800);
}
function abrirModal({ titulo, eyebrow = "", cuerpo, pie, ancho = false }) {
  cerrarModal();
  const velo = document.createElement("div"); velo.className = "velo sobre"; velo.id = "velo-modal";
  const m = document.createElement("div"); m.className = "modal" + (ancho ? " ancho" : ""); m.id = "modal";
  m.innerHTML = `<div class="cajon-cab"><div>${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ""}<h2>${titulo}</h2></div><button class="btn-icono" data-accion="cerrar-modal" aria-label="Cerrar">${ico("x")}</button></div><div class="cajon-cuerpo">${cuerpo}</div>${pie ? `<div class="cajon-pie">${pie}</div>` : ""}`;
  velo.addEventListener("click", cerrarModal);
  document.body.append(velo, m); pintarIconos();
  requestAnimationFrame(() => { velo.classList.add("abierto"); m.classList.add("abierto"); });
  return m;
}
function cerrarModal() { $("#modal")?.remove(); $("#velo-modal")?.remove(); }
function confirmar({ titulo, mensaje, boton = "Confirmar", peligro = false, campo = null }) {
  return new Promise((ok) => {
    const m = abrirModal({
      titulo, cuerpo: `<p style="margin:0 0 12px;line-height:1.5">${mensaje}</p>${campo ? `<div class="campo"><label>${campo} <span class="req">*</span></label><textarea class="input" id="conf-campo"></textarea></div>` : ""}`,
      pie: `<button class="btn btn-secundario" id="conf-no">Cancelar</button><button class="btn ${peligro ? "btn-peligro" : "btn-primario"}" id="conf-si">${boton}</button>`,
    });
    $("#conf-no", m).onclick = () => { cerrarModal(); ok(null); };
    $("#conf-si", m).onclick = () => {
      if (campo) { const v = $("#conf-campo", m).value.trim(); if (v.length < 5) { $("#conf-campo", m).classList.add("error"); return; } cerrarModal(); ok(v); }
      else { cerrarModal(); ok(true); }
    };
  });
}

/* =====================================================================
   REFORMA PRESUPUESTARIA (cajón lateral)
   ===================================================================== */
let REF = null;
const opcionCuenta = (c) => `${c} · ${CUENTA[c].nombre}`;
const codigoDe = (txt) => { const m = String(txt || "").match(/^\s*([45](?:\.\d+)+)/); return m && CUENTA[m[1]] ? m[1] : ""; };
const selAgencia = (campo, valor, extra = "") => `<select class="input" data-ch="ref" data-campo="${campo}" ${extra}>${AGENCIAS.map((a) => `<option value="${a.id}" ${a.id === valor ? "selected" : ""}>${a.nombre}</option>`).join("")}</select>`;
const selMes = (campo, valor) => `<select class="input" data-ch="ref" data-campo="${campo}">${MESES.map((m, i) => `<option value="${i}" ${i === Number(valor) ? "selected" : ""}>${m}</option>`).join("")}</select>`;

function abrirReforma({ agencia, codigo, mes } = {}) {
  const [v, p] = ruta();
  const ag = agencia || (v === "agencia" ? p : "matriz");
  REF = {
    tipo: "ajuste", agencia: ag, codigo: codigo || "", nuevos: codigo ? Modelo.meses(codigo, ag).slice() : Array(12).fill(0), foco: mes,
    agO: ag, codO: codigo || "", agD: ag, codD: "", monto: 0, desde: mes !== undefined ? Number(mes) : 0, hasta: 11,
    acta: { organo: ORGANOS[0], numero: "", fecha: hoyISO(), motivo: "", archivo: null }, errores: [],
  };
  $("#cajon").classList.add("abierto"); $("#velo-cajon").classList.remove("hidden");
  requestAnimationFrame(() => $("#velo-cajon").classList.add("abierto"));
  pintarReforma();
  if (mes !== undefined) setTimeout(() => { const i = $(`[data-in="ref-mes"][data-m="${mes}"]`); if (i) { i.focus(); i.select(); } }, 260);
}
function cerrarCajon() {
  $("#cajon").classList.remove("abierto"); $("#velo-cajon").classList.remove("abierto");
  setTimeout(() => $("#velo-cajon").classList.add("hidden"), 200);
  REF = null;
}
function pintarReforma() {
  const R = REF;
  const err = R.errores.length ? `<div class="aviso mal">${ico("circle-alert")}<div><b>Revisa lo siguiente antes de aplicar</b>${R.errores.map((e) => "• " + esc(e)).join("<br>")}</div></div>` : "";
  let paso2;
  if (R.tipo === "ajuste") {
    const actuales = R.codigo ? Modelo.meses(R.codigo, R.agencia) : Array(12).fill(0);
    const crit = R.codigo ? (CUENTA[R.codigo].criterio || {})[R.agencia] : "";
    paso2 = `
      <div class="form-grid">
        <div class="campo"><label>Agencia</label>${selAgencia("agencia", R.agencia)}</div>
        <div class="campo"><label>Cuenta contable <span class="req">*</span></label><input class="input" list="dl-cuentas" data-ch="ref" data-campo="codigo" value="${R.codigo ? esc(opcionCuenta(R.codigo)) : ""}" placeholder="Escribe el código o el nombre…"></div>
      </div>
      ${R.codigo ? `
        ${!Modelo.enUso(R.codigo, R.agencia) ? `<div class="aviso info" style="margin-top:12px">${ico("info")}<div>${nombreAg(R.agencia)} no usa esta cuenta todavía. Al asignarle valores quedará habilitada en su presupuesto.</div></div>` : ""}
        ${crit ? `<p class="subtle" style="font-size:13px;margin:10px 0 0">Base de cálculo: ${esc(crit)}</p>` : ""}
        <div class="atajos">
          <span>Nuevo total anual</span><input class="input" id="ref-total" inputmode="decimal" placeholder="0,00">
          <span>desde</span><select class="input" id="ref-desde" style="width:130px">${MESES.map((m, i) => `<option value="${i}" ${i === R.desde ? "selected" : ""}>${m}</option>`).join("")}</select>
          <button class="btn btn-sm btn-secundario" data-accion="ref-distribuir">Distribuir</button>
          <span style="margin-left:8px">o variar</span><input class="input" id="ref-pct" inputmode="decimal" placeholder="%" style="width:70px">
          <button class="btn btn-sm btn-secundario" data-accion="ref-porcentaje">Aplicar %</button>
          <button class="btn btn-sm btn-fantasma" data-accion="ref-restaurar" title="Volver a los valores vigentes">${ico("rotate-ccw")}</button>
        </div>
        <div class="meses-grid">${MESES.map((m, i) => `<div class="campo"><label><span>${m}</span><span class="subtle">${fmtN(actuales[i])}</span></label><input class="input ${Math.abs(R.nuevos[i] - actuales[i]) > 0.004 ? "cambiado" : ""}" data-in="ref-mes" data-m="${i}" inputmode="decimal" value="${String(r2(R.nuevos[i])).replace(".", ",")}"></div>`).join("")}</div>
        <p class="subtle" style="font-size:12.5px;margin:8px 0 0">El número pequeño sobre cada casilla es el valor vigente. Las casillas en amarillo cambian.</p>` : `<p class="muted" style="margin-top:12px">Selecciona la cuenta que se va a reformar.</p>`}`;
  } else {
    paso2 = `
      <div class="form-grid">
        <div class="campo"><label>Agencia que cede</label>${selAgencia("agO", R.agO)}</div>
        <div class="campo"><label>Cuenta origen <span class="req">*</span></label><input class="input" list="dl-cuentas" data-ch="ref" data-campo="codO" value="${R.codO ? esc(opcionCuenta(R.codO)) : ""}" placeholder="De dónde sale el dinero…"></div>
        <div class="campo"><label>Agencia que recibe</label>${selAgencia("agD", R.agD)}</div>
        <div class="campo"><label>Cuenta destino <span class="req">*</span></label><input class="input" list="dl-cuentas" data-ch="ref" data-campo="codD" value="${R.codD ? esc(opcionCuenta(R.codD)) : ""}" placeholder="A dónde va el dinero…"></div>
        <div class="campo"><label>Monto total a trasladar (USD) <span class="req">*</span></label><input class="input" data-in="ref-monto" inputmode="decimal" value="${R.monto ? String(R.monto).replace(".", ",") : ""}" placeholder="0,00"></div>
        <div class="campo"><label>Repartir entre los meses</label><div style="display:flex;gap:8px;align-items:center">${selMes("desde", R.desde)}<span class="muted">a</span>${selMes("hasta", R.hasta)}</div></div>
      </div>`;
  }
  const a = R.acta;
  $("#cajon-cuerpo").innerHTML = `${err}
    <div class="paso"><span class="n">1</span><h4>¿Qué tipo de cambio es?</h4></div>
    <div class="opciones-tipo">
      <button class="opcion ${R.tipo === "ajuste" ? "activo" : ""}" data-accion="ref-tipo" data-v="ajuste">${ico("sliders-horizontal")}<span><b>Ajustar una cuenta</b><small>Subir, bajar o redistribuir los valores mensuales de una cuenta. También sirve para habilitar una cuenta que la agencia no usaba.</small></span></button>
      <button class="opcion ${R.tipo === "traspaso" ? "activo" : ""}" data-accion="ref-tipo" data-v="traspaso">${ico("arrow-left-right")}<span><b>Traspaso entre cuentas</b><small>Mover dinero de una cuenta a otra, en la misma agencia o entre agencias. El total no cambia.</small></span></button>
    </div>
    <div class="paso"><span class="n">2</span><h4>${R.tipo === "ajuste" ? "Cuenta y nuevos valores" : "Origen y destino del traspaso"}</h4></div>
    ${paso2}
    <div id="ref-impacto">${impactoReforma()}</div>
    <div class="paso"><span class="n">3</span><h4>Acta de aprobación</h4></div>
    <p class="muted" style="margin:-4px 0 12px;font-size:14px">Ningún cambio al presupuesto se aplica sin el respaldo del acta.</p>
    <div class="form-grid">
      <div class="campo"><label>Aprobado por <span class="req">*</span></label><select class="input" data-in="ref-acta" data-campo="organo">${ORGANOS.map((o) => `<option ${o === a.organo ? "selected" : ""}>${o}</option>`).join("")}</select></div>
      <div class="campo"><label>N° de acta <span class="req">*</span></label><input class="input" data-in="ref-acta" data-campo="numero" value="${esc(a.numero)}" placeholder="Ej.: 012-AGR-2027"></div>
      <div class="campo"><label>Fecha del acta <span class="req">*</span></label><input class="input" type="date" data-in="ref-acta" data-campo="fecha" value="${esc(a.fecha)}"></div>
      <div class="campo"></div>
      <div class="campo full"><label>Motivo o justificación <span class="req">*</span></label><textarea class="input" data-in="ref-acta" data-campo="motivo" placeholder="Explica por qué se reforma el presupuesto…">${esc(a.motivo)}</textarea></div>
      <div class="campo full"><label>Acta escaneada (PDF o imagen) <span class="req">*</span></label>
        <div class="zona-archivo ${a.archivo ? "lleno" : ""}" id="zona-acta" data-accion="elegir-acta">
          ${a.archivo ? `${ico("file-check-2")}<div style="flex:1"><b>${esc(a.archivo.nombre)}</b><br><small>${tamanoArchivo(a.archivo.tamano)} · clic para cambiar</small></div>` : `${ico("upload-cloud")}<div><b>Arrastra el acta aquí</b> o haz clic para buscarla<br><small>PDF, JPG o PNG · máximo 8 MB</small></div>`}
        </div></div>
    </div>`;
  const zona = $("#zona-acta");
  zona.ondragover = (e) => { e.preventDefault(); zona.classList.add("sobre"); };
  zona.ondragleave = () => zona.classList.remove("sobre");
  zona.ondrop = (e) => { e.preventDefault(); zona.classList.remove("sobre"); if (e.dataTransfer.files[0]) adjuntarActa(e.dataTransfer.files[0]); };
  pintarIconos();
}
/** Calcula las líneas (cuenta/agencia → nuevos valores) de la reforma en curso. */
function lineasReforma() {
  const R = REF, errores = [];
  if (R.tipo === "ajuste") {
    if (!R.codigo) return { lineas: [], errores: ["Selecciona la cuenta contable."] };
    const antes = Modelo.meses(R.codigo, R.agencia);
    if (R.nuevos.every((v, i) => Math.abs(v - antes[i]) < 0.005)) errores.push("Los valores no cambiaron.");
    return { lineas: [{ agencia: R.agencia, codigo: R.codigo, despues: R.nuevos.slice() }], errores };
  }
  if (!R.codO || !R.codD) errores.push("Selecciona la cuenta de origen y la de destino.");
  if (R.codO && R.codD && R.codO === R.codD && R.agO === R.agD) errores.push("El origen y el destino no pueden ser la misma cuenta de la misma agencia.");
  if (!(R.monto > 0)) errores.push("Ingresa un monto mayor a cero.");
  if (R.hasta < R.desde) errores.push("El mes final no puede ser anterior al inicial.");
  if (errores.length) return { lineas: [], errores };
  const ms = TODOS_MESES.filter((m) => m >= R.desde && m <= R.hasta);
  const cuota = r2(R.monto / ms.length);
  const reparto = ms.map((m, i) => (i === ms.length - 1 ? r2(R.monto - cuota * (ms.length - 1)) : cuota));
  const o = Modelo.meses(R.codO, R.agO).slice(), d = R.codO === R.codD && R.agO === R.agD ? o : Modelo.meses(R.codD, R.agD).slice();
  ms.forEach((m, i) => { o[m] -= reparto[i]; d[m] += reparto[i]; });
  const negativos = ms.filter((m) => o[m] < -0.004);
  if (negativos.length) errores.push(`La cuenta origen quedaría en negativo en ${negativos.map((m) => MESES[m]).join(", ")}. Reduce el monto o amplía los meses.`);
  if (esIngreso(R.codO) !== esIngreso(R.codD)) errores.push("No se puede trasladar entre una cuenta de ingresos y una de gastos.");
  return { lineas: [{ agencia: R.agO, codigo: R.codO, despues: o }, { agencia: R.agD, codigo: R.codD, despues: d }], errores };
}
function impactoReforma() {
  const { lineas } = lineasReforma();
  if (!lineas.length) return "";
  const efecto = { consolidado: 0 }; AG_IDS.forEach((a) => { efecto[a] = 0; });
  let filas = "";
  lineas.forEach((l) => {
    const antes = suma(Modelo.meses(l.codigo, l.agencia)), desp = suma(l.despues), dif = desp - antes;
    const e = esIngreso(l.codigo) ? dif : -dif;
    efecto[l.agencia] += e; efecto.consolidado += e;
    filas += `<div><small>${nombreAg(l.agencia)} · ${l.codigo}</small><b>${fmt(antes)} → ${fmt(desp)}</b><br><small class="${dif < 0 ? "neg" : "pos"}">${dif > 0 ? "+" : ""}${fmt(dif)} en el año</small></div>`;
  });
  const ags = [...new Set(lineas.map((l) => l.agencia))];
  const util = (amb) => Modelo.totales(amb).utilidad;
  filas += ags.map((a) => `<div><small>Utilidad ${nombreAg(a)}</small><b>${fmt(util(a) + efecto[a])}</b><br><small class="muted">antes ${fmt(util(a))}</small></div>`).join("");
  filas += `<div><small>Utilidad consolidada</small><b>${fmt(util("consolidado") + efecto.consolidado)}</b><br><small class="muted">antes ${fmt(util("consolidado"))}</small></div>`;
  return `<div class="impacto">${filas}</div>`;
}
async function adjuntarActa(f) {
  if (!REF) return;
  if (f.size > 8 * 1048576) return toast("El archivo supera los 8 MB. Comprime el PDF o escanéalo con menor resolución.", "error");
  if (!/pdf|image/.test(f.type)) return toast("El acta debe ser un PDF o una imagen (JPG/PNG).", "error");
  REF.acta.archivo = { nombre: f.name, tipo: f.type, tamano: f.size, dataUrl: await leerArchivoDataURL(f) };
  pintarReforma();
}
async function aplicarReforma() {
  const { lineas, errores } = lineasReforma();
  const a = REF.acta;
  if (!a.numero.trim()) errores.push("Ingresa el número del acta.");
  if (!a.fecha) errores.push("Ingresa la fecha del acta.");
  if (a.motivo.trim().length < 10) errores.push("Describe el motivo de la reforma (mínimo 10 caracteres).");
  if (!a.archivo) errores.push("Adjunta el acta de aprobación escaneada.");
  REF.errores = errores;
  if (errores.length) { pintarReforma(); $("#cajon-cuerpo").scrollTop = 0; return; }
  const desc = REF.tipo === "ajuste"
    ? `Ajuste de ${REF.codigo} ${CUENTA[REF.codigo].nombre} (${nombreAg(REF.agencia)})`
    : `Traspaso de ${fmt(REF.monto)} de ${REF.codO} (${nombreAg(REF.agO)}) a ${REF.codD} (${nombreAg(REF.agD)})`;
  const reg = await Modelo.aplicarReforma({ tipo: REF.tipo, lineas, acta: { ...a, numero: a.numero.trim(), motivo: a.motivo.trim() }, descripcion: desc });
  cerrarCajon();
  render(true);
  toast(`Reforma aplicada · acta N° ${esc(reg.acta.numero)}. El presupuesto general ya está actualizado.`);
}

/* =====================================================================
   CARGA DEL REPORTE CONTABLE MENSUAL
   ===================================================================== */
let CARGA = { mes: null, agencia: "norte", tipo: "movimiento", archivo: null, libro: null, hoja: null, filas: null, enc: -1, cCod: -1, cNom: -1, cVal: -1, cAg: -1, mapaAg: {}, invertir: false };
const letraCol = (i) => { let s = ""; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };

function vistaCarga() {
  if (CARGA.mes === null) {
    const ag = CARGA.agencia === "varias" ? "norte" : CARGA.agencia;
    const libre = TODOS_MESES.find((m) => !ESTADO.ejecucion[ag][m]);
    CARGA.mes = libre === undefined ? 11 : libre;
  }
  const matriz = `<div class="matriz-meses"><div></div>${MESES_C.map((m) => `<div class="cab">${m}</div>`).join("")}
    ${AGENCIAS.map((a) => `<div class="ag"><span class="punto-ag" style="background:${AG_COLOR[a.id]}"></span>${a.nombre}</div>${TODOS_MESES.map((m) => {
      const reg = ESTADO.ejecucion[a.id][m];
      return `<div class="celda-mes ${reg ? "cargado" : ""}" data-accion="celda-carga" data-ag="${a.id}" data-m="${m}" title="${reg ? `${MESES[m]} cargado · ${esc(reg.archivo)}` : `Cargar ${MESES[m]} de ${a.nombre}`}">${ico(reg ? "check" : "plus")}</div>`;
    }).join("")}`).join("")}</div>`;
  const ags = CARGA.agencia === "varias" ? [] : [CARGA.agencia];
  const yaExiste = ags.some((a) => ESTADO.ejecucion[a][CARGA.mes]);
  const faltaPrevio = CARGA.tipo === "acumulado" && CARGA.mes > 0 && ags.some((a) => !ESTADO.ejecucion[a][CARGA.mes - 1]);

  return `
  <div class="cabecera"><div><div class="eyebrow">Seguimiento</div><h1>Cargar reporte mensual</h1><p>Sube el reporte que contabilidad saca del sistema (Excel o CSV) para comparar lo ejecutado con el presupuesto.</p></div>
    <div class="acciones"><button class="btn btn-secundario" data-accion="plantilla">${ico("file-down")} Descargar plantilla</button></div></div>
  <div class="tarjeta mb"><div class="tarjeta-cab"><div><h3>Meses cargados ${BASE.anio}</h3><p class="sub" style="margin:0">Verde = ya cargado. Haz clic en una casilla vacía para cargarla o en una verde para ver el detalle.</p></div></div>${matriz}</div>
  <div class="tarjeta">
    <div class="paso"><span class="n">1</span><h4>¿De qué mes y agencia es el reporte?</h4></div>
    <div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="campo"><label>Mes</label><select class="input" data-ch="carga" data-campo="mes">${MESES.map((m, i) => `<option value="${i}" ${i === CARGA.mes ? "selected" : ""}>${m} ${BASE.anio}</option>`).join("")}</select></div>
      <div class="campo"><label>Agencia</label><select class="input" data-ch="carga" data-campo="agencia">${AGENCIAS.map((a) => `<option value="${a.id}" ${a.id === CARGA.agencia ? "selected" : ""}>${a.nombre}</option>`).join("")}<option value="varias" ${CARGA.agencia === "varias" ? "selected" : ""}>Varias agencias en el mismo archivo</option></select></div>
      <div class="campo"><label>Los valores del reporte son…</label>${chips("carga.tipo", [["movimiento", "Movimiento del mes"], ["acumulado", "Saldo acumulado"]], CARGA.tipo)}</div>
    </div>
    ${yaExiste ? `<div class="aviso alerta" style="margin-top:14px">${ico("triangle-alert")}<div>${MESES[CARGA.mes]} de ${nombreAg(CARGA.agencia)} ya está cargado. Si subes otro archivo, reemplazará al anterior.</div></div>` : ""}
    ${faltaPrevio ? `<div class="aviso alerta" style="margin-top:14px">${ico("triangle-alert")}<div><b>Falta el mes anterior</b>Con saldos acumulados el sistema resta el mes anterior para obtener el gasto del mes. Como ${MESES[CARGA.mes - 1]} no está cargado, todo el acumulado se asignará a ${MESES[CARGA.mes]}.</div></div>` : ""}
    <div class="paso"><span class="n">2</span><h4>Sube el archivo</h4></div>
    <div class="zona-archivo ${CARGA.archivo ? "lleno" : ""}" id="zona-carga" data-accion="elegir-carga">
      ${CARGA.archivo ? `${ico("file-spreadsheet")}<div style="flex:1"><b>${esc(CARGA.archivo)}</b><br><small>${CARGA.filas.length} filas leídas · clic para cambiar de archivo</small></div>` : `${ico("upload-cloud")}<div><b>Arrastra aquí el reporte del sistema</b> o haz clic para buscarlo<br><small>Excel (.xlsx, .xls) o CSV · debe tener al menos el código de cuenta y el valor</small></div>`}
    </div>
    ${CARGA.filas ? pasoMapeo() : ""}
  </div>`;
}
function pasoMapeo() {
  const C = CARGA;
  const ncol = Math.max(0, ...C.filas.slice(0, 300).map((r) => r.length));
  const enc = C.enc >= 0 ? C.filas[C.enc] : [];
  const nombreCol = (i) => `${letraCol(i)}${enc[i] !== undefined && String(enc[i]).trim() ? " · " + String(enc[i]).trim().slice(0, 28) : ""}`;
  const selCol = (campo, val, opcional) => `<select class="input" data-ch="carga" data-campo="${campo}">${opcional ? `<option value="-1">— ${opcional} —</option>` : ""}${Array.from({ length: ncol }, (_, i) => `<option value="${i}" ${i === val ? "selected" : ""}>${esc(nombreCol(i))}</option>`).join("")}</select>`;
  const res = procesarCarga();
  const prev = C.filas.slice(C.enc + 1, C.enc + 13);
  const tabla = `<div class="prev-tabla"><table class="t"><thead><tr>${Array.from({ length: ncol }, (_, i) => `<th class="${i === C.cCod ? "sel-cod" : i === C.cVal ? "sel-val" : ""}">${esc(nombreCol(i))}</th>`).join("")}</tr></thead><tbody>${prev.map((r) => `<tr>${Array.from({ length: ncol }, (_, i) => `<td>${esc(String(r[i] ?? "").slice(0, 40))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const distintos = C.cAg >= 0 ? [...new Set(C.filas.slice(C.enc + 1).map((r) => String(r[C.cAg] ?? "").trim()).filter(Boolean))].slice(0, 30) : [];
  const mapeoAg = C.agencia === "varias" ? (C.cAg < 0 ? `<div class="aviso mal" style="margin-top:12px">${ico("circle-alert")}<div>Elegiste “varias agencias”: indica qué columna dice la agencia.</div></div>` :
    `<div class="campo full" style="margin-top:12px"><label>¿A qué agencia corresponde cada valor de la columna?</label><div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">${distintos.map((d) => `<div class="campo"><label class="muted" style="font-weight:500">“${esc(d)}”</label><select class="input" data-ch="carga-mapa" data-v="${esc(d)}"><option value="">Ignorar</option>${AGENCIAS.map((a) => `<option value="${a.id}" ${C.mapaAg[d] === a.id ? "selected" : ""}>${a.nombre}</option>`).join("")}</select></div>`).join("")}</div></div>`) : "";

  const resumenAgs = Object.entries(res.porAg).map(([a, x]) =>
    `<div><small>${nombreAg(a)}</small><b>${x.n.plan + x.n.sub} cuentas</b><br><small class="muted">Ingresos ${fmt(x.ing)} · Gastos ${fmt(x.gas)}</small></div>`).join("");
  const nuevas = Object.values(res.porAg).flatMap((x) => Object.entries(x.extras).map(([c, e]) => ({ c, ...e, ag: x.ag })));
  const n = res.n;

  return `
    <div class="paso"><span class="n">3</span><h4>Confirma las columnas</h4></div>
    <p class="muted" style="margin:-4px 0 12px;font-size:14px">Las detectamos automáticamente. Verde = código de cuenta, amarillo = valor. Cámbialas si no son correctas.</p>
    <div class="form-grid" style="grid-template-columns:repeat(${C.agencia === "varias" ? 5 : 4},minmax(0,1fr))">
      ${C.libro && C.libro.SheetNames.length > 1 ? `<div class="campo"><label>Hoja</label><select class="input" data-ch="carga" data-campo="hoja">${C.libro.SheetNames.map((h) => `<option ${h === C.hoja ? "selected" : ""}>${esc(h)}</option>`).join("")}</select></div>` : ""}
      <div class="campo"><label>Código de cuenta <span class="req">*</span></label>${selCol("cCod", C.cCod)}</div>
      <div class="campo"><label>Valor <span class="req">*</span></label>${selCol("cVal", C.cVal)}</div>
      <div class="campo"><label>Nombre de cuenta</label>${selCol("cNom", C.cNom, "sin nombre")}</div>
      ${C.agencia === "varias" ? `<div class="campo"><label>Agencia <span class="req">*</span></label>${selCol("cAg", C.cAg, "elige")}</div>` : ""}
    </div>
    ${mapeoAg}
    <div style="margin-top:14px">${tabla}</div>
    <label class="check" style="margin-top:12px"><input type="checkbox" data-ch="carga-invertir" ${C.invertir ? "checked" : ""}> Los ingresos (cuentas 5) vienen con signo negativo — convertirlos a positivo</label>
    <div class="paso"><span class="n">4</span><h4>Revisa y guarda</h4></div>
    <div class="impacto" style="grid-template-columns:repeat(${Math.max(Object.keys(res.porAg).length, 1)},1fr);margin-top:0">${resumenAgs || `<div><small>Sin datos</small><b>0 cuentas reconocidas</b></div>`}</div>
    <p class="muted" style="font-size:13.5px;margin:12px 0">${n.plan} filas coinciden con cuentas del presupuesto${n.sub ? ` · ${n.sub} subcuentas se sumaron a su cuenta` : ""}${n.grupo ? ` · ${n.grupo} filas de totales/grupos ignoradas (para no duplicar)` : ""}${n.fuera ? ` · ${n.fuera} filas de otras cuentas (activos, pasivos, etc.) ignoradas` : ""}${n.sinAg ? ` · ${n.sinAg} filas sin agencia asignada` : ""}.</p>
    ${nuevas.length ? `<div class="aviso alerta">${ico("triangle-alert")}<div><b>${nuevas.length} cuenta${nuevas.length > 1 ? "s" : ""} con movimiento que no está${nuevas.length > 1 ? "n" : ""} en el presupuesto</b>${nuevas.slice(0, 8).map((x) => `${esc(x.c)} ${esc(x.nombre)} (${nombreAg(x.ag)}): ${fmt(x.valor)}`).join("<br>")}${nuevas.length > 8 ? "<br>…" : ""}<br><small>Se guardarán y aparecerán como “No presupuestada” en la ejecución.</small></div></div>` : ""}
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px">
      <button class="btn btn-secundario" data-accion="carga-cancelar">Cancelar</button>
      <button class="btn btn-primario" data-accion="carga-guardar" ${Object.keys(res.porAg).length ? "" : "disabled"}>${ico("save")} Guardar ejecución de ${MESES[C.mes]}</button>
    </div>`;
}
async function leerArchivoCarga(f) {
  if (!window.XLSX) return toast("No se pudo cargar el lector de Excel.", "error");
  try {
    const buf = await leerArchivoBuffer(f);
    const libro = XLSX.read(buf, { type: "array", cellDates: false });
    CARGA.libro = libro; CARGA.archivo = f.name;
    elegirHoja(libro.SheetNames[0]);
    render(true);
    setTimeout(() => $("#zona-carga")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  } catch (e) {
    console.error(e); toast("No se pudo leer el archivo. Verifica que sea un Excel o CSV válido.", "error");
  }
}
function elegirHoja(hoja) {
  const C = CARGA;
  C.hoja = hoja;
  C.filas = XLSX.utils.sheet_to_json(C.libro.Sheets[hoja], { header: 1, raw: true, defval: "" });
  detectarColumnas();
}
function detectarColumnas() {
  const C = CARGA, F = C.filas;
  C.enc = -1;
  for (let i = 0; i < Math.min(40, F.length); i++) {
    const r = F[i].map(normalizar);
    if (r.filter(Boolean).length >= 2 && r.some((x) => /^(codigo|cod\b|cod\.|cuenta|n\.? ?cuenta|no\.? ?cuenta|num)/.test(x))) { C.enc = i; break; }
  }
  const datos = F.slice(C.enc + 1, C.enc + 400);
  const ncol = Math.max(0, ...F.slice(0, 300).map((r) => r.length));
  const enc = C.enc >= 0 ? F[C.enc].map(normalizar) : [];
  // código: columna con más coincidencias con el catálogo
  let mejor = -1, max = 0;
  for (let c = 0; c < ncol; c++) {
    const k = datos.filter((r) => { const t = Modelo.clasificarCodigo(r[c]).tipo; return t === "plan" || t === "subcuenta"; }).length;
    if (k > max) { max = k; mejor = c; }
  }
  C.cCod = mejor;
  const numerica = (c) => datos.filter((r) => r[c] !== "" && (typeof r[c] === "number" || /^[\s$(-]*[\d.,]+\)?\s*-?$/.test(String(r[c])))).length;
  const candVal = [];
  for (let c = 0; c < ncol; c++) if (c !== C.cCod && numerica(c) >= Math.max(1, datos.filter((r) => r[C.cCod] !== "").length * 0.4)) candVal.push(c);
  const porNombre = candVal.filter((c) => /saldo|valor|monto|total|movimiento|importe|ejecut|real|mes/.test(enc[c] || ""));
  C.cVal = porNombre.length ? porNombre[porNombre.length - 1] : candVal.length ? candVal[candVal.length - 1] : -1;
  const textos = (c) => datos.filter((r) => typeof r[c] === "string" && /[a-z]{3}/i.test(r[c])).length;
  let nom = -1, mt = 0;
  for (let c = 0; c < ncol; c++) { if (c === C.cCod || c === C.cVal) continue; const k = textos(c) + (/nombre|descrip|detalle|cuenta/.test(enc[c] || "") ? 50 : 0); if (k > mt) { mt = k; nom = c; } }
  C.cNom = nom;
  C.cAg = enc.findIndex((h, i) => i !== C.cCod && /agencia|oficina|sucursal|punto/.test(h));
  if (C.cAg >= 0 && C.cAg === C.cNom) C.cNom = -1;
  C.mapaAg = {};
  if (C.cAg >= 0) {
    [...new Set(datos.map((r) => String(r[C.cAg] ?? "").trim()))].forEach((d) => {
      const n = normalizar(d);
      C.mapaAg[d] = /norte/.test(n) ? "norte" : /dur/.test(n) ? "duran" : /matriz|principal|central/.test(n) ? "matriz" : "";
    });
    if (C.agencia !== "varias" && Object.values(C.mapaAg).filter(Boolean).length > 1) C.agencia = "varias";
  }
  // signo: si los ingresos suman negativo, se sugiere invertir
  let s5 = 0;
  datos.forEach((r) => { const k = Modelo.clasificarCodigo(r[C.cCod]); if ((k.tipo === "plan" || k.tipo === "subcuenta") && k.codigo[0] === "5") s5 += parseNumero(r[C.cVal]); });
  C.invertir = s5 < 0;
}
function procesarCarga() {
  const C = CARGA;
  const out = { porAg: {}, n: { plan: 0, sub: 0, grupo: 0, fuera: 0, nueva: 0, sinAg: 0 } };
  if (C.cCod < 0 || C.cVal < 0) return out;
  const filas = C.filas.slice(C.enc + 1);
  // 1) clasificar
  const items = [];
  filas.forEach((r) => {
    const txt = r[C.cCod];
    if (txt === "" || txt === null || txt === undefined) return;
    const k = Modelo.clasificarCodigo(txt);
    if (k.tipo === "fuera") { if (String(txt).replace(/\D/g, "")) out.n.fuera++; return; }
    if (k.tipo === "grupo") { out.n.grupo++; return; }
    let ag = C.agencia;
    if (C.agencia === "varias") { ag = C.cAg >= 0 ? C.mapaAg[String(r[C.cAg] ?? "").trim()] : ""; if (!ag) { out.n.sinAg++; return; } }
    let v = parseNumero(r[C.cVal]);
    if (C.invertir && k.codigo[0] === "5") v = -v;
    items.push({ ag, k, v, dig: String(txt).replace(/\D/g, ""), nombre: C.cNom >= 0 ? String(r[C.cNom] ?? "").trim() : "" });
  });
  // 2) evitar duplicados: si viene la cuenta del plan, se ignoran sus subcuentas; entre cuentas nuevas solo se toman las de último nivel
  const conPlan = new Set(items.filter((i) => i.k.tipo === "plan").map((i) => i.ag + "|" + i.k.codigo));
  const digNuevas = items.filter((i) => i.k.tipo === "nueva").map((i) => i.ag + "|" + i.dig);
  items.forEach((i) => {
    if (i.k.tipo === "subcuenta" && conPlan.has(i.ag + "|" + i.k.codigo)) { out.n.grupo++; return; }
    if (i.k.tipo === "nueva" && digNuevas.some((d) => d !== i.ag + "|" + i.dig && d.startsWith(i.ag + "|" + i.dig))) { out.n.grupo++; return; }
    const A = out.porAg[i.ag] || (out.porAg[i.ag] = { ag: i.ag, valores: {}, extras: {}, n: { plan: 0, sub: 0 }, ing: 0, gas: 0 });
    if (i.k.tipo === "nueva") {
      const e = A.extras[i.k.codigo] || (A.extras[i.k.codigo] = { nombre: i.nombre || "Sin nombre", valor: 0 });
      e.valor += i.v; out.n.nueva++;
    } else {
      A.valores[i.k.codigo] = (A.valores[i.k.codigo] || 0) + i.v;
      A.n[i.k.tipo === "plan" ? "plan" : "sub"]++; out.n[i.k.tipo === "plan" ? "plan" : "sub"]++;
    }
    if (i.k.codigo[0] === "5") A.ing += i.v; else A.gas += i.v;
  });
  Object.values(out.porAg).forEach((A) => { Object.keys(A.extras).forEach((c) => { if (Math.abs(A.extras[c].valor) < 0.005) delete A.extras[c]; }); });
  return out;
}
async function guardarCarga() {
  const res = procesarCarga();
  const ags = Object.keys(res.porAg);
  if (!ags.length) return toast("No se reconoció ninguna cuenta del presupuesto en el archivo.", "error");
  const existentes = ags.filter((a) => ESTADO.ejecucion[a][CARGA.mes]);
  if (existentes.length) {
    const ok = await confirmar({ titulo: "Reemplazar datos existentes", mensaje: `${MESES[CARGA.mes]} ya está cargado para ${existentes.map(nombreAg).join(", ")}. ¿Reemplazar con este archivo?`, boton: "Reemplazar" });
    if (!ok) return;
  }
  for (const a of ags) {
    const x = res.porAg[a];
    await Modelo.guardarEjecucion(a, CARGA.mes, {
      tipo: CARGA.tipo, valores: x.valores, extras: x.extras, archivo: CARGA.archivo, fecha: new Date().toISOString(),
      responsable: ESTADO.config.responsable || "Sin nombre", invertido: CARGA.invertir, cuentas: x.n.plan + x.n.sub,
    });
  }
  const mes = CARGA.mes;
  toast(`${MESES[mes]} cargado para ${ags.map(nombreAg).join(", ")}.`);
  CARGA = { ...CARGA, mes: null, archivo: null, libro: null, filas: null };
  UI.ejec.ambito = ags.length === 1 ? ags[0] : "consolidado"; UI.ejec.mes = mes;
  location.hash = "#/ejecucion";
}
function detalleCarga(ag, m) {
  const reg = ESTADO.ejecucion[ag][m];
  const t = Modelo.totales(ag, [m], "real"), p = Modelo.totales(ag, [m]);
  abrirModal({
    eyebrow: nombreAg(ag), titulo: `${MESES[m]} ${BASE.anio}`,
    cuerpo: `<div class="ag-card" style="--c:transparent"><div class="filas">
      <span>Archivo</span><span>${esc(reg.archivo)}</span>
      <span>Cargado</span><span>${fechaHora(reg.fecha)} · ${esc(reg.responsable)}</span>
      <span>Tipo de valores</span><span>${reg.tipo === "acumulado" ? "Saldo acumulado" : "Movimiento del mes"}</span>
      <span>Cuentas reconocidas</span><span>${reg.cuentas ?? Object.keys(reg.valores).length}</span>
      <span>Cuentas no presupuestadas</span><span>${Object.keys(reg.extras || {}).length}</span>
      <span>Ingresos del mes</span><span>${fmt(t.ingresos)} <small class="muted">/ ${fmt(p.ingresos)}</small></span>
      <span>Gastos del mes</span><span>${fmt(t.gastos)} <small class="muted">/ ${fmt(p.gastos)}</small></span>
    </div></div>`,
    pie: `<button class="btn btn-fantasma" data-accion="borrar-carga" data-ag="${ag}" data-m="${m}">${ico("trash-2")} Eliminar</button><button class="btn btn-secundario" data-accion="recargar" data-ag="${ag}" data-m="${m}">${ico("upload")} Reemplazar</button><button class="btn btn-primario" data-accion="ver-ejec" data-ag="${ag}" data-m="${m}">${ico("bar-chart-3")} Ver ejecución</button>`,
  });
}

/* =====================================================================
   EXPORTACIONES (Excel) Y RESPALDO
   ===================================================================== */
function hojaDesdeFilas(filas, anchos) {
  const ws = XLSX.utils.aoa_to_sheet(filas);
  ws["!cols"] = anchos.map((w) => ({ wch: w }));
  return ws;
}
function exportarPresupuesto() {
  if (!window.XLSX) return toast("No se pudo cargar el generador de Excel.", "error");
  const wb = XLSX.utils.book_new();
  const resumen = [["PRESUPUESTO " + BASE.anio + " VIGENTE — COOPERATIVA DE AHORRO Y CRÉDITO LOS ANDES LATINOS"], [`Generado ${fechaHora(new Date().toISOString())} por ${ESTADO.config.responsable || "—"}`], [],
    ["Agencia", "Ingresos vigente", "Gastos vigente", "Utilidad vigente", "Utilidad inicial aprobada", "Diferencia"]];
  [...AG_IDS, "consolidado"].forEach((a) => { const t = Modelo.totales(a), i = Modelo.totales(a, TODOS_MESES, "inicial"); resumen.push([a === "consolidado" ? "TOTAL CONSOLIDADO" : nombreAg(a).toUpperCase(), r2(t.ingresos), r2(t.gastos), r2(t.utilidad), r2(i.utilidad), r2(t.utilidad - i.utilidad)]); });
  XLSX.utils.book_append_sheet(wb, hojaDesdeFilas(resumen, [22, 18, 18, 18, 22, 14]), "Resumen");
  const ord = CUENTAS.map((c) => c.codigo).sort((a, b) => (a[0] === b[0] ? ordenCod(a, b) : b[0].localeCompare(a[0])));
  const cons = [["Código", "Cuenta", ...MESES, "Total 2027", ...AGENCIAS.map((a) => a.nombre), "Inicial aprobado", "Reformas"]];
  ord.forEach((c) => {
    const ms = TODOS_MESES.map((m) => r2(Modelo.presup(c, "consolidado", [m])));
    const vig = Modelo.presup(c, "consolidado"), ini = Modelo.presup(c, "consolidado", TODOS_MESES, "inicial");
    cons.push([c, CUENTA[c].nombre, ...ms, r2(vig), ...AG_IDS.map((a) => r2(Modelo.presup(c, a))), r2(ini), r2(vig - ini)]);
  });
  XLSX.utils.book_append_sheet(wb, hojaDesdeFilas(cons, [14, 44, ...Array(18).fill(13)]), "Consolidado");
  AGENCIAS.forEach((a) => {
    const f = [["Código", "Cuenta", ...MESES, "Total vigente", "Inicial aprobado", "Reformas", "Base de cálculo"]];
    ord.filter((c) => Modelo.enUso(c, a.id)).forEach((c) => {
      const v = Modelo.meses(c, a.id), vig = suma(v), ini = suma(Modelo.meses(c, a.id, "inicial"));
      f.push([c, CUENTA[c].nombre, ...v.map(r2), r2(vig), r2(ini), r2(vig - ini), (CUENTA[c].criterio || {})[a.id] || ""]);
    });
    XLSX.utils.book_append_sheet(wb, hojaDesdeFilas(f, [14, 44, ...Array(15).fill(13), 60]), a.nombre);
  });
  const ref = [["Fecha registro", "Estado", "Tipo", "Órgano", "N° acta", "Fecha acta", "Motivo", "Agencia", "Código", "Cuenta", "Anual antes", "Anual después", "Diferencia", "Responsable"]];
  ESTADO.reformas.forEach((r) => r.lineas.forEach((l) => ref.push([fechaHora(r.fecha), r.estado, TIPO_REF[r.tipo][0], r.acta.organo, r.acta.numero, r.acta.fecha, r.acta.motivo, nombreAg(l.agencia), l.codigo, (CUENTA[l.codigo] || {}).nombre || "", r2(suma(l.antes)), r2(suma(l.despues)), r2(suma(l.despues) - suma(l.antes)), r.responsable])));
  XLSX.utils.book_append_sheet(wb, hojaDesdeFilas(ref, [20, 10, 20, 30, 16, 12, 50, 10, 14, 40, 14, 14, 14, 20]), "Reformas");
  XLSX.writeFile(wb, `Presupuesto_${BASE.anio}_vigente_${hoyISO()}.xlsx`);
  toast("Excel del presupuesto vigente descargado.");
}
function exportarEjecucion() {
  const f = UI.ejec, meses = periodoEjec();
  if (!meses) return;
  const extras = Modelo.noPresupuestadas(f.ambito, meses);
  const per = f.modo === "mes" ? MESES[meses[0]] : `Enero-${MESES[meses[meses.length - 1]]}`;
  const filas = [[`EJECUCIÓN PRESUPUESTARIA ${BASE.anio} — ${nombreAg(f.ambito).toUpperCase()} — ${per.toUpperCase()}`], [],
    ["Código", "Cuenta", "Tipo", "Presupuesto", "Real", "Desviación", "% Ejecución", "Estado"]];
  const cods = CUENTAS.map((c) => c.codigo).concat(extras.map((e) => e.codigo)).sort(ordenCod);
  cods.forEach((c) => {
    const p = CUENTA[c] ? presupComparable(c, f.ambito, meses) : 0, r = Modelo.realCuenta(c, f.ambito, meses);
    if (Math.abs(p) < 0.005 && Math.abs(r) < 0.005) return;
    const est = Modelo.estado(c, p, r);
    filas.push([c, CUENTA[c] ? CUENTA[c].nombre : (extras.find((e) => e.codigo === c) || {}).nombre + " (NO PRESUPUESTADA)", esIngreso(c) ? "Ingreso" : "Gasto", r2(p), r2(r), r2(r - p), Math.abs(p) > 0.005 ? Math.round((r / p) * 10000) / 10000 : "", est.texto]);
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hojaDesdeFilas(filas, [14, 48, 9, 15, 15, 15, 12, 18]), "Ejecución");
  XLSX.writeFile(wb, `Ejecucion_${BASE.anio}_${nombreAg(f.ambito)}_${per}.xlsx`);
}
function descargarPlantilla() {
  const filas = [["Código", "Cuenta", "Valor"]];
  CUENTAS.map((c) => c.codigo).sort(ordenCod).forEach((c) => filas.push([c, CUENTA[c].nombre, ""]));
  const inst = [["CÓMO USAR LA PLANTILLA"], ["1. Una plantilla por agencia y por mes (o agrega una columna 'Agencia' para varias)."], ["2. En 'Valor' escribe el movimiento del mes (o el saldo acumulado, y elige esa opción al cargar)."],
    ["3. Puedes dejar en blanco las cuentas sin movimiento."], ["4. Normalmente no necesitas esta plantilla: el sistema lee directamente el reporte que exporta contabilidad."]];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hojaDesdeFilas(filas, [16, 52, 16]), "Reporte");
  XLSX.utils.book_append_sheet(wb, hojaDesdeFilas(inst, [100]), "Instrucciones");
  XLSX.writeFile(wb, `Plantilla_reporte_mensual_${BASE.anio}.xlsx`);
}
function verReforma(id) {
  const r = ESTADO.reformas.find((x) => x.id === id); if (!r) return;
  const imp = Modelo.impactoReforma(r);
  const lineas = r.lineas.map((l) => {
    const dif = l.despues.map((v, i) => v - l.antes[i]);
    return `<tr><td>${nombreAg(l.agencia)}</td><td class="mono">${l.codigo}</td><td>${esc((CUENTA[l.codigo] || {}).nombre || "")}</td><td class="num">${fmt(suma(l.antes))}</td><td class="num">${fmt(suma(l.despues))}</td><td class="num ${signo(suma(dif))}">${fmt(suma(dif))}</td></tr>
      <tr><td colspan="6" style="background:var(--neutral-50)"><div style="display:grid;grid-template-columns:repeat(12,1fr);gap:4px;font-size:11.5px">${MESES_C.map((m, i) => `<div style="text-align:center"><div class="muted">${m}</div><div class="${Math.abs(dif[i]) > 0.004 ? (dif[i] < 0 ? "neg" : "pos") : "subtle"}" style="font-variant-numeric:tabular-nums">${Math.abs(dif[i]) > 0.004 ? (dif[i] > 0 ? "+" : "") + fmtN(dif[i], 0) : "·"}</div></div>`).join("")}</div></td></tr>`;
  }).join("");
  abrirModal({
    eyebrow: TIPO_REF[r.tipo][0], titulo: `Acta N° ${esc(r.acta.numero)}`, ancho: true,
    cuerpo: `${r.estado === "anulada" ? `<div class="aviso mal">${ico("undo-2")}<div><b>Reforma anulada</b>${fechaHora(r.anulacion.fecha)} por ${esc(r.anulacion.responsable)}: ${esc(r.anulacion.motivo)}</div></div>` : ""}
      <div class="ag-card" style="--c:transparent"><div class="filas">
        <span>Aprobado por</span><span>${esc(r.acta.organo)}</span>
        <span>Fecha del acta</span><span>${fechaLarga(r.acta.fecha)}</span>
        <span>Registrado</span><span>${fechaHora(r.fecha)} · ${esc(r.responsable)}</span>
        <span>Efecto en ingresos / gastos</span><span>${fmt(imp.ing)} / ${fmt(imp.gas)}</span>
        <span>Efecto en utilidad</span><span class="${signo(imp.utilidad)}">${fmt(imp.utilidad)}</span>
      </div></div>
      <p style="margin:6px 0 16px;line-height:1.5"><b>Motivo:</b> ${esc(r.acta.motivo)}</p>
      <div class="prev-tabla" style="max-height:none"><table class="t"><thead><tr><th>Agencia</th><th>Código</th><th>Cuenta</th><th class="num">Anual antes</th><th class="num">Anual después</th><th class="num">Diferencia</th></tr></thead><tbody>${lineas}</tbody></table></div>`,
    pie: `${r.acta.archivo ? `<button class="btn btn-secundario" data-accion="descargar-acta" data-id="${r.id}">${ico("paperclip")} Descargar acta</button>` : ""}<button class="btn btn-primario" data-accion="cerrar-modal">Cerrar</button>`,
  });
}
function bienvenida() {
  const m = abrirModal({
    eyebrow: "Bienvenido", titulo: "Sistema de Presupuesto " + BASE.anio,
    cuerpo: `<p style="margin:0 0 14px;line-height:1.55">Aquí Gerencia revisa el presupuesto general y el de cada agencia, registra reformas con su acta de aprobación y compara cada mes lo ejecutado por contabilidad.</p>
      <div class="campo"><label>¿Cuál es tu nombre?</label><input class="input" id="bienv-nombre" placeholder="Nombre y apellido"><span class="ayuda">Se usa para dejar constancia de quién registra cada reforma o carga.</span></div>`,
    pie: `<button class="btn btn-fantasma" data-accion="cerrar-modal">Más tarde</button><button class="btn btn-primario" id="bienv-ok">Comenzar</button>`,
  });
  const ok = async () => { const v = $("#bienv-nombre", m).value.trim(); if (!v) return $("#bienv-nombre", m).classList.add("error"); ESTADO.config.responsable = v; await Modelo.guardar(); cerrarModal(); render(); };
  $("#bienv-ok", m).onclick = ok;
  $("#bienv-nombre", m).onkeydown = (e) => { if (e.key === "Enter") ok(); };
  setTimeout(() => $("#bienv-nombre", m).focus(), 100);
}

/* =====================================================================
   EVENTOS (delegación)
   ===================================================================== */
const ACCIONES = {
  "toggle": (el) => { const k = el.dataset.t + ":" + el.dataset.k; UI.colapsados.has(k) ? UI.colapsados.delete(k) : UI.colapsados.add(k); refrescarTabla(); },
  "colapsar-todo": (el) => { Object.keys(BASE.grupos).forEach((g) => UI.colapsados.add(el.dataset.t + ":" + g)); refrescarTabla(); },
  "expandir-todo": (el) => { [...UI.colapsados].filter((k) => k.startsWith(el.dataset.t + ":")).forEach((k) => UI.colapsados.delete(k)); refrescarTabla(); },
  "chip": (el) => {
    const [g, k] = el.dataset.g.split(".");
    if (g === "carga") { CARGA[k] = el.dataset.v; return render(true); }
    UI[g][k] = el.dataset.v;
    if (g === "ejec" && k === "ambito") UI.ejec.mes = null;
    render(true);
  },
  "nueva-reforma": (el) => abrirReforma({ agencia: el.dataset.agencia }),
  "reformar": (el) => abrirReforma({ agencia: el.dataset.agencia, codigo: el.dataset.codigo, mes: el.dataset.mes !== undefined ? Number(el.dataset.mes) : undefined }),
  "cerrar-cajon": () => cerrarCajon(),
  "cerrar-modal": () => cerrarModal(),
  "ref-tipo": (el) => { REF.tipo = el.dataset.v; REF.errores = []; pintarReforma(); },
  "ref-distribuir": () => {
    const total = parseNumero($("#ref-total").value), desde = Number($("#ref-desde").value);
    if (!$("#ref-total").value.trim()) return $("#ref-total").classList.add("error");
    const previo = suma(REF.nuevos.slice(0, desde)), n = 12 - desde, resto = total - previo;
    const cuota = r2(resto / n);
    for (let m = desde; m < 12; m++) REF.nuevos[m] = m === 11 ? r2(resto - cuota * (n - 1)) : cuota;
    REF.desde = desde; pintarReforma();
  },
  "ref-porcentaje": () => {
    const p = parseNumero($("#ref-pct").value), desde = Number($("#ref-desde").value);
    if (!$("#ref-pct").value.trim()) return $("#ref-pct").classList.add("error");
    for (let m = desde; m < 12; m++) REF.nuevos[m] = REF.nuevos[m] * (1 + p / 100);
    REF.desde = desde; pintarReforma();
  },
  "ref-restaurar": () => { REF.nuevos = Modelo.meses(REF.codigo, REF.agencia).slice(); pintarReforma(); },
  "ref-aplicar": () => aplicarReforma(),
  "elegir-acta": () => $("#input-acta").click(),
  "elegir-carga": () => $("#input-carga").click(),
  "carga-cancelar": () => { CARGA = { ...CARGA, archivo: null, libro: null, filas: null }; render(true); },
  "carga-guardar": () => guardarCarga(),
  "celda-carga": (el) => {
    const ag = el.dataset.ag, m = Number(el.dataset.m);
    if (ESTADO.ejecucion[ag][m]) return detalleCarga(ag, m);
    CARGA.agencia = ag; CARGA.mes = m; render(true);
    $("#zona-carga")?.scrollIntoView({ behavior: "smooth", block: "center" });
  },
  "recargar": (el) => { cerrarModal(); CARGA.agencia = el.dataset.ag; CARGA.mes = Number(el.dataset.m); render(true); $("#input-carga").click(); },
  "borrar-carga": async (el) => {
    const ag = el.dataset.ag, m = Number(el.dataset.m);
    cerrarModal();
    if (!(await confirmar({ titulo: "Eliminar carga", mensaje: `Se eliminará la ejecución de ${MESES[m]} de ${nombreAg(ag)}. Podrás volver a cargar el archivo cuando quieras.`, boton: "Eliminar", peligro: true }))) return;
    await Modelo.borrarEjecucion(ag, m); render(true); toast("Carga eliminada.");
  },
  "ver-ejec": (el) => { cerrarModal(); UI.ejec.ambito = el.dataset.ag; UI.ejec.mes = Number(el.dataset.m); UI.ejec.modo = "mes"; location.hash = "#/ejecucion"; },
  "plantilla": () => descargarPlantilla(),
  "exportar-presupuesto": () => exportarPresupuesto(),
  "exportar-ejecucion": () => exportarEjecucion(),
  "ver-reforma": (el) => verReforma(el.dataset.id),
  "descargar-acta": (el) => { const r = ESTADO.reformas.find((x) => x.id === el.dataset.id); if (r && r.acta.archivo) descargarDataURL(r.acta.archivo.nombre, r.acta.archivo.dataUrl); },
  "anular-reforma": async (el) => {
    const motivo = await confirmar({ titulo: "Anular reforma", mensaje: "Los valores de las cuentas afectadas volverán a como estaban antes de esta reforma. La reforma quedará en el historial como anulada.", boton: "Anular reforma", peligro: true, campo: "Motivo de la anulación" });
    if (!motivo) return;
    try { await Modelo.anularReforma(el.dataset.id, motivo); render(true); toast("Reforma anulada. Los valores fueron restaurados."); } catch (e) { toast(e.message, "error"); }
  },
  "guardar-ajustes": async () => {
    const c = ESTADO.config;
    c.responsable = $("#cfg-resp").value.trim();
    c.tolerancia = Math.max(0, parseNumero($("#cfg-tol").value));
    c.activosPromedio = parseNumero($("#cfg-act").value);
    c.patrimonioPromedio = parseNumero($("#cfg-pat").value);
    await Modelo.guardar(); render(true); toast("Parámetros guardados.");
  },
  "respaldo-descargar": () => { descargar(`respaldo_presupuesto_${BASE.anio}_${hoyISO()}.json`, JSON.stringify(ESTADO), "application/json"); toast("Respaldo descargado."); },
  "respaldo-restaurar": () => $("#archivo-respaldo").click(),
  "borrar-ejecucion": async () => {
    if (!(await confirmar({ titulo: "Borrar ejecución", mensaje: "Se eliminarán todos los meses cargados de todas las agencias. El presupuesto y las reformas no se tocan.", boton: "Borrar todo", peligro: true }))) return;
    AG_IDS.forEach((a) => { ESTADO.ejecucion[a] = {}; }); await Modelo.guardar(); render(true); toast("Ejecución eliminada.");
  },
  "restablecer": async () => {
    if (!(await confirmar({ titulo: "Volver al presupuesto aprobado", mensaje: "Se descartarán <b>todas las reformas</b> y el presupuesto volverá a los valores aprobados originalmente. La ejecución cargada se conserva. Descarga un respaldo antes si lo necesitas.", boton: "Restablecer", peligro: true }))) return;
    const nuevo = Modelo.estadoInicial(); ESTADO.vigente = nuevo.vigente; ESTADO.reformas = [];
    await Modelo.guardar(); render(true); toast("Presupuesto restablecido a los valores aprobados.");
  },
  "menu": () => { const app = $(".app"); window.innerWidth <= 1080 ? app.classList.toggle("menu-movil") : app.classList.toggle("sin-menu"); },
  "cambiar-usuario": () => bienvenida(),
};

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-accion]");
  if (!el) { if (e.target.closest(".nav a") && window.innerWidth <= 1080) $(".app").classList.remove("menu-movil"); return; }
  const f = ACCIONES[el.dataset.accion];
  if (f) { e.preventDefault(); f(el, e); }
});
let _tBuscar = null;
document.addEventListener("input", (e) => {
  const el = e.target, k = el.dataset.in;
  if (!k) return;
  if (k === "buscar") { UI[el.dataset.g].buscar = el.value; clearTimeout(_tBuscar); _tBuscar = setTimeout(refrescarTabla, 160); }
  else if (k === "ref-mes") {
    const m = Number(el.dataset.m); REF.nuevos[m] = parseNumero(el.value);
    el.classList.toggle("cambiado", Math.abs(REF.nuevos[m] - Modelo.meses(REF.codigo, REF.agencia)[m]) > 0.004);
    $("#ref-impacto").innerHTML = impactoReforma();
  }
  else if (k === "ref-monto") { REF.monto = parseNumero(el.value); $("#ref-impacto").innerHTML = impactoReforma(); }
  else if (k === "ref-acta") { REF.acta[el.dataset.campo] = el.value; }
});
document.addEventListener("change", async (e) => {
  const el = e.target, k = el.dataset.ch;
  if (el.id === "input-acta") { if (el.files[0]) await adjuntarActa(el.files[0]); el.value = ""; return; }
  if (el.id === "input-carga") { if (el.files[0]) await leerArchivoCarga(el.files[0]); el.value = ""; return; }
  if (el.id === "archivo-respaldo") {
    const f = el.files[0]; el.value = ""; if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      if (obj.version !== 1 || !obj.vigente || !obj.ejecucion) throw new Error("formato");
      if (!(await confirmar({ titulo: "Restaurar respaldo", mensaje: `Se reemplazará toda la información actual por el respaldo <b>${esc(f.name)}</b> (${obj.reformas.length} reformas).`, boton: "Restaurar", peligro: true }))) return;
      Object.keys(ESTADO).forEach((x) => delete ESTADO[x]); Object.assign(ESTADO, obj);
      await Modelo.guardar(); render(); toast("Respaldo restaurado.");
    } catch { toast("El archivo no es un respaldo válido del sistema.", "error"); }
    return;
  }
  if (!k) return;
  if (k === "sinuso") { UI[el.dataset.g].sinUso = el.checked; return render(true); }
  if (k === "ejec-mes") { UI.ejec.mes = Number(el.value); return render(true); }
  if (k === "ind-periodo") { UI.ind.periodo = el.value; return render(true); }
  if (k === "ref") {
    const c = el.dataset.campo;
    if (["codigo", "codO", "codD"].includes(c)) {
      const cod = codigoDe(el.value);
      if (!cod) { el.classList.add("error"); return; }
      REF[c] = cod;
    } else REF[c] = ["desde", "hasta"].includes(c) ? Number(el.value) : el.value;
    if (c === "codigo" || c === "agencia") REF.nuevos = REF.codigo ? Modelo.meses(REF.codigo, REF.agencia).slice() : Array(12).fill(0);
    REF.errores = [];
    return pintarReforma();
  }
  if (k === "carga") {
    const c = el.dataset.campo;
    if (c === "hoja") { elegirHoja(el.value); return render(true); }
    CARGA[c] = c === "agencia" ? el.value : Number(el.value);
    if (c === "agencia" && el.value === "varias" && CARGA.cAg < 0 && CARGA.filas) CARGA.cAg = -1;
    return render(true);
  }
  if (k === "carga-mapa") { CARGA.mapaAg[el.dataset.v] = el.value; return render(true); }
  if (k === "carga-invertir") { CARGA.invertir = el.checked; return render(true); }
});
// arrastrar y soltar el reporte contable
document.addEventListener("dragover", (e) => { const z = e.target.closest && e.target.closest("#zona-carga"); if (z) { e.preventDefault(); z.classList.add("sobre"); } });
document.addEventListener("dragleave", (e) => { const z = e.target.closest && e.target.closest("#zona-carga"); if (z) z.classList.remove("sobre"); });
document.addEventListener("drop", (e) => { const z = e.target.closest && e.target.closest("#zona-carga"); if (z) { e.preventDefault(); z.classList.remove("sobre"); if (e.dataTransfer.files[0]) leerArchivoCarga(e.dataTransfer.files[0]); } });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if ($("#modal")) cerrarModal(); else if (REF) cerrarCajon(); } });
window.addEventListener("hashchange", () => render());

/* =====================================================================
   INICIO
   ===================================================================== */
(async function iniciar() {
  await Modelo.cargar();
  $("#dl-cuentas").innerHTML = CUENTAS.map((c) => `<option value="${esc(opcionCuenta(c.codigo))}"></option>`).join("");
  $("#anio-nav").textContent = BASE.anio;
  render();
  if (!ESTADO.config.responsable && !location.search.includes("sinbienvenida")) bienvenida();
})();
