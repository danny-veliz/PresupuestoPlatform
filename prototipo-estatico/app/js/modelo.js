/* Modelo de datos: presupuesto inicial aprobado, presupuesto vigente (con reformas),
   ejecución real mensual cargada desde contabilidad y cálculo de indicadores. */
"use strict";

const BASE = window.PRESUPUESTO_BASE;
const AGENCIAS = BASE.agencias; // [{id, nombre}]
const AG_IDS = AGENCIAS.map((a) => a.id);
const AG_COLOR = { norte: "#2478b5", duran: "#d99413", matriz: "#206c31" };
const CUENTAS = BASE.cuentas;
const CUENTA = Object.fromEntries(CUENTAS.map((c) => [c.codigo, c]));
const DIGITOS = Object.fromEntries(CUENTAS.map((c) => [c.codigo.replace(/\D/g, ""), c.codigo]));
const ORGANOS = ["Asamblea General de Representantes", "Consejo de Administración"];

const nombreAg = (id) => (id === "consolidado" ? "Consolidado" : (AGENCIAS.find((a) => a.id === id) || {}).nombre || id);
const agsDe = (ambito) => (ambito === "consolidado" ? AG_IDS : [ambito]);
const esIngreso = (codigo) => codigo[0] === "5";
const enPrefijo = (codigo, p) => codigo === p || codigo.startsWith(p + ".");

/** Convierte 45039099 -> 4.5.03.90.99 (estructura del catálogo SEPS 1.1.2.2.2...) */
function puntear(dig) {
  const d = String(dig).replace(/\D/g, "");
  if (d.length <= 2) return d.split("").join(".");
  const partes = [d[0], d[1]];
  for (let i = 2; i < d.length; i += 2) partes.push(d.slice(i, i + 2));
  return partes.join(".");
}

let ESTADO = null;
let _cacheReal = null;

const Modelo = {
  estadoInicial() {
    const vigente = {};
    CUENTAS.forEach((c) => { vigente[c.codigo] = {}; AG_IDS.forEach((a) => { vigente[c.codigo][a] = c.valores[a].slice(); }); });
    return {
      version: 1,
      anio: BASE.anio,
      creado: new Date().toISOString(),
      vigente,
      reformas: [],
      ejecucion: Object.fromEntries(AG_IDS.map((a) => [a, {}])),
      config: { responsable: "", tolerancia: 5, activosPromedio: 0, patrimonioPromedio: 0 },
    };
  },
  async cargar() {
    await Almacen.abrir();
    const guardado = await Almacen.leer("estado");
    ESTADO = guardado && guardado.version === 1 ? guardado : this.estadoInicial();
    // Asegura que existan todas las cuentas del plan (por si se regenera el archivo base)
    CUENTAS.forEach((c) => {
      if (!ESTADO.vigente[c.codigo]) { ESTADO.vigente[c.codigo] = {}; AG_IDS.forEach((a) => { ESTADO.vigente[c.codigo][a] = c.valores[a].slice(); }); }
    });
    _cacheReal = null;
    return ESTADO;
  },
  async guardar() { _cacheReal = null; await Almacen.guardar("estado", ESTADO); },

  /* ---------------- Presupuesto ---------------- */
  meses(codigo, ag, fuente = "vigente") {
    if (fuente === "inicial") return CUENTA[codigo] ? CUENTA[codigo].valores[ag] : Array(12).fill(0);
    return (ESTADO.vigente[codigo] && ESTADO.vigente[codigo][ag]) || Array(12).fill(0);
  },
  presup(codigo, ambito, meses = TODOS_MESES, fuente = "vigente") {
    let s = 0;
    agsDe(ambito).forEach((a) => { const v = this.meses(codigo, a, fuente); meses.forEach((m) => { s += v[m] || 0; }); });
    return s;
  },
  total2026(codigo, ambito) {
    const c = CUENTA[codigo]; if (!c) return 0;
    return ambito === "consolidado" ? c.total2026Consolidado : c.total2026[ambito] || 0;
  },
  enUso(codigo, ambito) {
    return agsDe(ambito).some((a) =>
      this.meses(codigo, a).some((v) => Math.abs(v) > 0.004) ||
      this.meses(codigo, a, "inicial").some((v) => Math.abs(v) > 0.004) ||
      Math.abs((CUENTA[codigo] && CUENTA[codigo].total2026[a]) || 0) > 0.004);
  },
  reformado(codigo, ambito) {
    return agsDe(ambito).some((a) => this.meses(codigo, a).some((v, i) => Math.abs(v - this.meses(codigo, a, "inicial")[i]) > 0.004));
  },

  /* ---------------- Ejecución real ---------------- */
  /** Devuelve real[ag][mes] = {codigo: movimiento del mes} (convierte saldos acumulados en movimiento). */
  real() {
    if (_cacheReal) return _cacheReal;
    const res = {};
    AG_IDS.forEach((a) => {
      res[a] = {};
      const acum = {};
      for (let m = 0; m < 12; m++) {
        const reg = ESTADO.ejecucion[a][m];
        if (!reg) continue;
        const mov = {};
        const todos = Object.assign({}, reg.valores);
        Object.entries(reg.extras || {}).forEach(([c, x]) => { todos[c] = (todos[c] || 0) + x.valor; });
        Object.entries(todos).forEach(([c, v]) => {
          mov[c] = reg.tipo === "acumulado" ? v - (acum[c] || 0) : v;
        });
        if (reg.tipo === "acumulado") Object.keys(acum).forEach((c) => { if (!(c in todos)) mov[c] = -acum[c]; });
        Object.entries(mov).forEach(([c, v]) => { acum[c] = (acum[c] || 0) + v; });
        res[a][m] = mov;
      }
    });
    _cacheReal = res;
    return res;
  },
  mesesCargados(ambito) {
    const ags = agsDe(ambito);
    return TODOS_MESES.filter((m) => ags.some((a) => ESTADO.ejecucion[a][m]));
  },
  mesesCompletos(ambito) { const ags = agsDe(ambito); return TODOS_MESES.filter((m) => ags.every((a) => ESTADO.ejecucion[a][m])); },
  ultimoMes(ambito) { const ms = this.mesesCargados(ambito); return ms.length ? ms[ms.length - 1] : null; },
  realCuenta(codigo, ambito, meses) {
    const R = this.real(); let s = 0;
    agsDe(ambito).forEach((a) => meses.forEach((m) => { if (R[a][m]) s += R[a][m][codigo] || 0; }));
    return s;
  },
  /** Cuentas con valores reales que no existen en el plan presupuestario. */
  noPresupuestadas(ambito, meses) {
    const out = {};
    agsDe(ambito).forEach((a) => meses.forEach((m) => {
      const reg = ESTADO.ejecucion[a][m]; if (!reg) return;
      Object.entries(reg.extras || {}).forEach(([c, x]) => {
        if (!out[c]) out[c] = { codigo: c, nombre: x.nombre, valor: 0 };
      });
    }));
    Object.values(out).forEach((o) => { o.valor = this.realCuenta(o.codigo, ambito, meses); });
    return Object.values(out).filter((o) => Math.abs(o.valor) > 0.004).sort((a, b) => a.codigo.localeCompare(b.codigo, "es", { numeric: true }));
  },

  /* ---------------- Agregados ---------------- */
  sumaPrefijo(p, ambito, meses, fuente) {
    let s = 0;
    if (fuente === "real") {
      const R = this.real();
      agsDe(ambito).forEach((a) => meses.forEach((m) => {
        const mov = R[a][m]; if (!mov) return;
        Object.entries(mov).forEach(([c, v]) => { if (enPrefijo(c, p)) s += v; });
      }));
      return s;
    }
    CUENTAS.forEach((c) => { if (enPrefijo(c.codigo, p)) s += this.presup(c.codigo, ambito, meses, fuente); });
    return s;
  },
  totales(ambito, meses = TODOS_MESES, fuente = "vigente") {
    const ingresos = this.sumaPrefijo("5", ambito, meses, fuente);
    const gastos = this.sumaPrefijo("4", ambito, meses, fuente);
    return { ingresos, gastos, utilidad: ingresos - gastos, margen: ingresos ? (ingresos - gastos) / ingresos : 0 };
  },
  serieMensual(ambito, fuente = "vigente") {
    return TODOS_MESES.map((m) => this.totales(ambito, [m], fuente));
  },
  indicadores(ambito, meses = TODOS_MESES, fuente = "vigente") {
    const g = (p) => this.sumaPrefijo(p, ambito, meses, fuente);
    const ingFin = g("5.1"), gasFin = g("4.1");
    const mni = ingFin - gasFin;
    const servicios = g("5.2") + g("5.3") + g("5.4") - g("4.2") - g("4.3");
    const mbf = mni + servicios;
    const provisiones = g("4.4");
    const mnf = mbf - provisiones;
    const operacion = g("4.5");
    const mi = mnf - operacion;
    const otrosOper = g("5.5") - g("4.6");
    const mo = mi + otrosOper;
    const otrosNoOper = g("5.6") - g("4.7");
    const gai = mo + otrosNoOper;
    const impuestos = g("4.8");
    const ganancia = gai - impuestos;
    const ingresos = g("5"), gastos = g("4");
    const personal = g("4.5.01");
    const fraccion = meses.length / 12;
    const cfg = ESTADO.config;
    return {
      ingFin, gasFin, mni, servicios, mbf, provisiones, mnf, operacion, mi, otrosOper, mo, otrosNoOper, gai, impuestos, ganancia,
      ingresos, gastos, personal,
      pctMni: ingFin ? mni / ingFin : null,
      eficiencia: mnf ? operacion / mnf : null,
      costoRiesgo: mbf ? provisiones / mbf : null,
      margenFinanciero: ingresos ? mnf / ingresos : null,
      margenUtilidad: ingresos ? ganancia / ingresos : null,
      personalIngresos: ingresos ? personal / ingresos : null,
      costoFondeoIngresos: ingFin ? gasFin / ingFin : null,
      roa: cfg.activosPromedio ? (ganancia / fraccion) / cfg.activosPromedio : null,
      roe: cfg.patrimonioPromedio ? (ganancia / fraccion) / cfg.patrimonioPromedio : null,
    };
  },

  /* ---------------- Semáforo ---------------- */
  estado(codigoOTipo, presupuesto, real) {
    const ing = codigoOTipo === "ingreso" || (codigoOTipo !== "gasto" && esIngreso(codigoOTipo));
    const tol = (ESTADO.config.tolerancia || 0) / 100;
    if (Math.abs(presupuesto) < 0.005) {
      if (Math.abs(real) < 0.005) return { clase: "b-neutro", texto: "Sin movimiento", nivel: 0 };
      return ing ? { clase: "b-ok", texto: "No presupuestado", nivel: 1 } : { clase: "b-mal", texto: "No presupuestado", nivel: 3 };
    }
    const e = real / presupuesto;
    if (ing) {
      if (e >= 1) return { clase: "b-ok", texto: "Cumple", nivel: 1, e };
      if (e >= 1 - tol) return { clase: "b-alerta", texto: "Cerca de la meta", nivel: 2, e };
      return { clase: "b-mal", texto: "Bajo la meta", nivel: 3, e };
    }
    if (e <= 1) return { clase: "b-ok", texto: "Dentro", nivel: 1, e };
    if (e <= 1 + tol) return { clase: "b-alerta", texto: "En tolerancia", nivel: 2, e };
    return { clase: "b-mal", texto: "Sobregiro", nivel: 3, e };
  },

  /* ---------------- Reformas presupuestarias ---------------- */
  async aplicarReforma({ tipo, lineas, acta, descripcion }) {
    const reg = {
      id: uid(), fecha: new Date().toISOString(), tipo, descripcion, acta,
      responsable: ESTADO.config.responsable || "Sin nombre", estado: "aplicada",
      // Los meses que no cambian conservan su valor exacto (sin redondeo) para respetar el presupuesto aprobado.
      lineas: lineas.map((l) => {
        const antes = this.meses(l.codigo, l.agencia).slice();
        return { agencia: l.agencia, codigo: l.codigo, antes, despues: l.despues.map((v, i) => (Math.abs(v - antes[i]) < 0.005 ? antes[i] : v)) };
      }),
    };
    reg.lineas.forEach((l) => {
      if (!ESTADO.vigente[l.codigo]) ESTADO.vigente[l.codigo] = Object.fromEntries(AG_IDS.map((a) => [a, Array(12).fill(0)]));
      ESTADO.vigente[l.codigo][l.agencia] = l.despues.slice();
    });
    ESTADO.reformas.push(reg);
    await this.guardar();
    return reg;
  },
  ultimaAplicada() { return [...ESTADO.reformas].reverse().find((r) => r.estado === "aplicada") || null; },
  async anularReforma(id, motivo) {
    const r = ESTADO.reformas.find((x) => x.id === id);
    if (!r || r !== this.ultimaAplicada()) throw new Error("Solo se puede anular la última reforma aplicada.");
    r.lineas.forEach((l) => { ESTADO.vigente[l.codigo][l.agencia] = l.antes.slice(); });
    r.estado = "anulada";
    r.anulacion = { fecha: new Date().toISOString(), motivo, responsable: ESTADO.config.responsable || "Sin nombre" };
    await this.guardar();
  },
  impactoReforma(r) {
    let ing = 0, gas = 0;
    r.lineas.forEach((l) => { const d = suma(l.despues) - suma(l.antes); if (esIngreso(l.codigo)) ing += d; else gas += d; });
    return { ing, gas, utilidad: ing - gas };
  },

  /* ---------------- Carga de ejecución ---------------- */
  /** Clasifica un código del reporte contable: cuenta del plan, subcuenta (se suma a su cuenta), grupo (se ignora), fuera de alcance o no presupuestada. */
  clasificarCodigo(codigoTexto) {
    const dig = String(codigoTexto ?? "").replace(/\D/g, "");
    if (!dig || (dig[0] !== "4" && dig[0] !== "5")) return { tipo: "fuera" };
    if (DIGITOS[dig]) return { tipo: "plan", codigo: DIGITOS[dig] };
    // subcuenta más detallada que la cuenta presupuestada
    let mejor = null;
    Object.keys(DIGITOS).forEach((d) => { if (dig.startsWith(d) && (!mejor || d.length > mejor.length)) mejor = d; });
    if (mejor) return { tipo: "subcuenta", codigo: DIGITOS[mejor] };
    // grupo / totalizador (p. ej. 4.5.01)
    if (Object.keys(DIGITOS).some((d) => d.startsWith(dig))) return { tipo: "grupo" };
    return { tipo: "nueva", codigo: String(codigoTexto).includes(".") ? String(codigoTexto).trim() : puntear(dig) };
  },
  async guardarEjecucion(ag, mes, registro) {
    ESTADO.ejecucion[ag][mes] = registro;
    await this.guardar();
  },
  async borrarEjecucion(ag, mes) {
    delete ESTADO.ejecucion[ag][mes];
    await this.guardar();
  },
};
