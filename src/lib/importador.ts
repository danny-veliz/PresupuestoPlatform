// Lectura del reporte contable mensual (balance o mayor exportado del sistema).
//
// El formato del core ("Plan de cuentas <mes>.xlsx") trae por agencia y cuenta:
// saldo al inicio del mes, débito y crédito del mes y saldo final. El valor
// del mes es Débito − Crédito (los ingresos salen negativos y se invierten).
//
// El reporte trae cuentas de todos los niveles y de todo el plan (activos,
// pasivos...). Para comparar con el presupuesto:
//   plan       el código es una cuenta presupuestada               → se toma
//   subcuenta  es más detallado que una cuenta presupuestada       → se suma a ella
//   grupo      es un total de nivel superior (4.5, 4.5.01)          → se ignora (duplicaría)
//   fuera      no es de resultados (no empieza con 4 o 5)           → se ignora
//   nueva      cuenta de resultados que no está en el presupuesto  → se guarda como "no presupuestada"

import { normalizar, parseNumero, puntear } from "./formato";
import type { Agencia } from "./tipos";

export type TipoCodigo = "plan" | "subcuenta" | "grupo" | "fuera" | "nueva";
export interface Clasificacion {
  tipo: TipoCodigo;
  codigo?: string;
}
export type Celda = string | number | boolean | null | undefined;
export type Filas = Celda[][];

/** Índice de cuentas presupuestables por sus dígitos: "45010505" → "4.5.01.05.05". */
export function indiceDigitos(codigos: string[]): Map<string, string> {
  return new Map(codigos.map((c) => [c.replace(/\D/g, ""), c]));
}

export function clasificarCodigo(texto: Celda, digitos: Map<string, string>): Clasificacion {
  const dig = String(texto ?? "").replace(/\D/g, "");
  if (!dig || (dig[0] !== "4" && dig[0] !== "5")) return { tipo: "fuera" };
  const exacto = digitos.get(dig);
  if (exacto) return { tipo: "plan", codigo: exacto };
  let mejor: string | null = null;
  for (const d of digitos.keys()) if (dig.startsWith(d) && (!mejor || d.length > mejor.length)) mejor = d;
  if (mejor) return { tipo: "subcuenta", codigo: digitos.get(mejor) };
  for (const d of digitos.keys()) if (d.startsWith(dig)) return { tipo: "grupo" };
  const t = String(texto).trim();
  return { tipo: "nueva", codigo: /^[45](\.\d+)+$/.test(t) ? t : puntear(dig) };
}

export interface Columnas {
  /** Fila de encabezados (-1 si no se encontró). */
  enc: number;
  cCod: number;
  /**
   * Cómo se obtiene el valor del mes:
   *   "debcred"  Débito − Crédito del mes (reporte del core: saldo inicial, débito, crédito, saldo final)
   *   "columna"  una sola columna de valor (cVal)
   */
  modo: "debcred" | "columna";
  cVal: number;
  cDeb: number;
  cCred: number;
  /** Saldo al inicio del mes (para verificar contra los meses ya cargados). */
  cIni: number;
  cMes: number;
  cAnio: number;
  cNom: number;
  cAg: number;
  /** Texto de la columna agencia → id de agencia ("" = ignorar). */
  mapaAg: Record<string, string>;
  /** Los ingresos vienen negativos (convención contable acreedora). */
  invertir: boolean;
}

/** Adivina qué agencia es un texto del reporte ("AG. NORTE", "Oficina Matriz"...). */
export function adivinarAgencia(texto: string, agencias: Agencia[]): string {
  const n = normalizar(texto);
  if (!n) return "";
  for (const a of agencias) {
    const nom = normalizar(a.nombre);
    if (n.includes(nom) || n.includes(a.id) || (nom.length >= 3 && n.includes(nom.slice(0, 3)))) return a.id;
  }
  if (/principal|central|oficina matriz/.test(n)) return agencias.find((a) => a.id === "matriz")?.id ?? "";
  return "";
}

export function detectarColumnas(filas: Filas, digitos: Map<string, string>, agencias: Agencia[]): Columnas {
  let enc = -1;
  for (let i = 0; i < Math.min(40, filas.length); i++) {
    const r = (filas[i] ?? []).map(normalizar);
    if (r.filter(Boolean).length >= 2 && r.some((x) => /^(codigo|cod\b|cod\.|cuenta|n\.? ?cuenta|no\.? ?cuenta|num)/.test(x))) {
      enc = i;
      break;
    }
  }
  const datos = filas.slice(enc + 1, enc + 400);
  const ncol = Math.max(0, ...filas.slice(0, 300).map((r) => r?.length ?? 0));
  const titulos = enc >= 0 ? filas[enc].map(normalizar) : [];

  // Código: la columna con más coincidencias con el catálogo.
  let cCod = -1;
  let max = 0;
  for (let c = 0; c < ncol; c++) {
    const k = datos.filter((r) => {
      const t = clasificarCodigo(r?.[c], digitos).tipo;
      return t === "plan" || t === "subcuenta";
    }).length;
    if (k > max) {
      max = k;
      cCod = c;
    }
  }

  // Columnas del reporte del core: débito, crédito, saldo inicial, mes y año.
  const porTitulo = (re: RegExp) => titulos.findIndex((h, i) => i !== cCod && re.test(h || ""));
  const cDeb = porTitulo(/debit|^debe\b/);
  const cCred = porTitulo(/credit|^haber\b/);
  const cIni = porTitulo(/saldo (inicial|anterior)/);
  const cMes = porTitulo(/^mes$|^periodo$/);
  const cAnio = porTitulo(/^(ano|anio|year|ejercicio)$/);
  const modo: Columnas["modo"] = cDeb >= 0 && cCred >= 0 ? "debcred" : "columna";

  // Valor: columnas numéricas; si alguna se llama saldo/valor/movimiento, esa (la última).
  const numerica = (c: number) =>
    datos.filter((r) => r?.[c] !== "" && r?.[c] != null && (typeof r[c] === "number" || /^[\s$(-]*[\d.,]+\)?\s*-?$/.test(String(r[c])))).length;
  const conCodigo = datos.filter((r) => r?.[cCod] !== "" && r?.[cCod] != null).length;
  const candVal: number[] = [];
  // "Presupuesto" es la columna que los jefes llenaban a mano: nunca es el valor real.
  for (let c = 0; c < ncol; c++) {
    if (c !== cCod && !/presupuest/.test(titulos[c] || "") && numerica(c) >= Math.max(1, conCodigo * 0.4)) candVal.push(c);
  }
  const porNombre = candVal.filter((c) => /saldo|valor|monto|total|movimiento|importe|ejecut|real|mes/.test(titulos[c] || ""));
  const cVal = porNombre.length ? porNombre[porNombre.length - 1] : candVal.length ? candVal[candVal.length - 1] : -1;

  // Nombre: la columna con más texto (o la que se llama nombre/descripción).
  const textos = (c: number) => datos.filter((r) => typeof r?.[c] === "string" && /[a-z]{3}/i.test(r[c] as string)).length;
  let cNom = -1;
  let mt = 0;
  for (let c = 0; c < ncol; c++) {
    if (c === cCod || c === cVal) continue;
    const k = textos(c) + (/nombre|descrip|detalle|cuenta/.test(titulos[c] || "") ? 50 : 0);
    if (k > mt) {
      mt = k;
      cNom = c;
    }
  }

  const cAg = titulos.findIndex((h, i) => i !== cCod && /agencia|oficina|sucursal|punto/.test(h));
  if (cAg >= 0 && cAg === cNom) cNom = -1;
  // Con débito/crédito, la columna de nombre no puede ser una numérica.
  if ([cDeb, cCred, cIni, cMes, cAnio].includes(cNom)) cNom = -1;
  const mapaAg: Record<string, string> = {};
  if (cAg >= 0) {
    // Todo el archivo: los reportes suelen venir ordenados por agencia (la segunda empieza después de cientos de filas).
    for (const d of new Set(filas.slice(enc + 1).map((r) => String(r?.[cAg] ?? "").trim()))) if (d) mapaAg[d] = adivinarAgencia(d, agencias);
  }

  const col: Columnas = { enc, cCod, modo, cVal, cDeb, cCred, cIni, cMes, cAnio, cNom, cAg, mapaAg, invertir: false };
  // Signo: si los ingresos suman negativo (convención contable), se sugiere invertir.
  let s5 = 0;
  if (cCod >= 0) {
    for (const r of filas.slice(enc + 1)) {
      const k = clasificarCodigo(r?.[cCod], digitos);
      if ((k.tipo === "plan" || k.tipo === "subcuenta") && k.codigo![0] === "5") s5 += valorFila(r, col);
    }
  }
  col.invertir = s5 < 0;
  return col;
}

/** Valor del mes de una fila, según el modo. */
export function valorFila(r: Celda[] | undefined, col: Columnas): number {
  if (!r) return 0;
  if (col.modo === "debcred") return parseNumero(r[col.cDeb]) - parseNumero(r[col.cCred]);
  return col.cVal >= 0 ? parseNumero(r[col.cVal]) : 0;
}

/** Mes y año que dice el propio archivo (el más frecuente), si trae esas columnas. */
export function periodoArchivo(filas: Filas, col: Columnas): { mes: number | null; anio: number | null } {
  const masFrecuente = (c: number, min: number, max: number) => {
    if (c < 0) return null;
    const cuenta = new Map<number, number>();
    for (const r of filas.slice(col.enc + 1)) {
      const v = Number(String(r?.[c] ?? "").trim());
      if (Number.isInteger(v) && v >= min && v <= max) cuenta.set(v, (cuenta.get(v) ?? 0) + 1);
    }
    let mejor: number | null = null;
    for (const [v, n] of cuenta) if (mejor === null || n > cuenta.get(mejor)!) mejor = v;
    return mejor;
  };
  return { mes: masFrecuente(col.cMes, 1, 12), anio: masFrecuente(col.cAnio, 2000, 2100) };
}

export interface ResultadoAgencia {
  agencia: string;
  /** Cuentas del presupuesto (subcuentas ya sumadas). */
  valores: Record<string, number>;
  /** Saldo al inicio del mes por cuenta del presupuesto (si el reporte lo trae). */
  iniciales: Record<string, number>;
  /** Cuentas con movimiento que no están en el presupuesto. */
  extras: Record<string, { nombre: string; valor: number }>;
  n: { plan: number; sub: number };
  ingresos: number;
  gastos: number;
}

export interface ResultadoCarga {
  porAgencia: Record<string, ResultadoAgencia>;
  n: { plan: number; sub: number; grupo: number; fuera: number; nueva: number; sinAgencia: number; otrasAgencias: number };
}

/**
 * @param agencia id de la agencia del reporte, o "varias" si el reporte trae
 *                una columna con la agencia de cada fila.
 */
export function procesarCarga(
  filas: Filas,
  col: Columnas,
  agencia: string,
  digitos: Map<string, string>,
): ResultadoCarga {
  const out: ResultadoCarga = { porAgencia: {}, n: { plan: 0, sub: 0, grupo: 0, fuera: 0, nueva: 0, sinAgencia: 0, otrasAgencias: 0 } };
  if (col.cCod < 0 || (col.modo === "columna" ? col.cVal < 0 : col.cDeb < 0 || col.cCred < 0)) return out;
  const sig = (codigo: string, v: number) => (col.invertir && codigo[0] === "5" ? -v : v);

  type Item = { ag: string; k: Clasificacion; v: number; ini: number; dig: string; nombre: string };
  const items: Item[] = [];
  for (const r of filas.slice(col.enc + 1)) {
    const txt = r?.[col.cCod];
    if (txt === "" || txt === null || txt === undefined) continue;
    const k = clasificarCodigo(txt, digitos);
    if (k.tipo === "fuera") {
      if (String(txt).replace(/\D/g, "")) out.n.fuera++;
      continue;
    }
    if (k.tipo === "grupo") {
      out.n.grupo++;
      continue;
    }
    let ag = agencia;
    const deFila = col.cAg >= 0 ? col.mapaAg[String(r[col.cAg] ?? "").trim()] ?? "" : "";
    if (agencia === "varias") {
      ag = deFila;
      if (!ag) {
        out.n.sinAgencia++;
        continue;
      }
    } else if (col.cAg >= 0 && deFila !== agencia) {
      // El archivo trae varias agencias y se eligió una: solo sus filas.
      out.n.otrasAgencias++;
      continue;
    }
    const v = sig(k.codigo!, valorFila(r, col));
    const ini = col.cIni >= 0 ? sig(k.codigo!, parseNumero(r[col.cIni])) : 0;
    items.push({
      ag, k, v, ini,
      dig: String(txt).replace(/\D/g, ""),
      nombre: col.cNom >= 0 ? String(r[col.cNom] ?? "").trim() : "",
    });
  }

  // Sin duplicar: si viene la cuenta del plan, sus subcuentas sobran; entre
  // cuentas nuevas solo cuentan las de último nivel.
  const conPlan = new Set(items.filter((i) => i.k.tipo === "plan").map((i) => i.ag + "|" + i.k.codigo));
  const digNuevas = items.filter((i) => i.k.tipo === "nueva").map((i) => i.ag + "|" + i.dig);
  for (const i of items) {
    if (i.k.tipo === "subcuenta" && conPlan.has(i.ag + "|" + i.k.codigo)) {
      out.n.grupo++;
      continue;
    }
    const propia = i.ag + "|" + i.dig;
    if (i.k.tipo === "nueva" && digNuevas.some((d) => d !== propia && d.startsWith(propia))) {
      out.n.grupo++;
      continue;
    }
    const A = (out.porAgencia[i.ag] ??= { agencia: i.ag, valores: {}, iniciales: {}, extras: {}, n: { plan: 0, sub: 0 }, ingresos: 0, gastos: 0 });
    const codigo = i.k.codigo!;
    if (i.k.tipo === "nueva") {
      const e = (A.extras[codigo] ??= { nombre: i.nombre || "Sin nombre", valor: 0 });
      e.valor += i.v;
      out.n.nueva++;
    } else {
      A.valores[codigo] = (A.valores[codigo] || 0) + i.v;
      A.iniciales[codigo] = (A.iniciales[codigo] || 0) + i.ini;
      const t = i.k.tipo === "plan" ? "plan" : "sub";
      A.n[t]++;
      out.n[t]++;
    }
    if (codigo[0] === "5") A.ingresos += i.v;
    else A.gastos += i.v;
  }
  for (const A of Object.values(out.porAgencia)) {
    for (const c of Object.keys(A.extras)) if (Math.abs(A.extras[c].valor) < 0.005) delete A.extras[c];
  }
  return out;
}

/** Lo que recibe registrar_ejecucion(): una fila por cuenta. */
export function valoresParaGuardar(r: ResultadoAgencia, nombreCuenta: (c: string) => string) {
  return [
    ...Object.entries(r.valores).map(([codigo, valor]) => ({ codigo, nombre: nombreCuenta(codigo), valor })),
    ...Object.entries(r.extras).map(([codigo, x]) => ({ codigo, nombre: x.nombre, valor: x.valor })),
  ];
}
