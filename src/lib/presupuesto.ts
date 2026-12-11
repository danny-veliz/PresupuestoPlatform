// Cálculos del presupuesto: totales, comparación con lo real, indicadores
// financieros (cascada SEPS) y semáforo. Funciones puras sobre los datos que
// entrega la base; no conocen React ni Supabase, así se prueban con vitest.

import { TODOS_MESES, ordenCodigo, suma } from "./formato";
import type { Agencia, CargaEjecucion, Cuenta, FilaEjecucion, FilaPresupuesto } from "./tipos";

export const CONSOLIDADO = "consolidado";
/** "consolidado" o el id de una agencia. */
export type Ambito = string;
export type Fuente = "vigente" | "inicial" | "real";

export const esIngreso = (codigo: string) => codigo[0] === "5";
export const enPrefijo = (codigo: string, p: string) => codigo === p || codigo.startsWith(p + ".");

export interface Totales {
  ingresos: number;
  gastos: number;
  utilidad: number;
  margen: number;
}

export interface Parametros {
  tolerancia_pct: number;
  activos_promedio: number | null;
  patrimonio_promedio: number | null;
}

export interface Semaforo {
  nivel: 0 | 1 | 2 | 3;
  texto: string;
  /** Ejecución: real / presupuesto. */
  e?: number;
}

const CERO = () => Array(12).fill(0) as number[];
const clave = (ag: string, codigo: string) => `${ag}|${codigo}`;

export class ModeloPresupuesto {
  readonly agencias: Agencia[];
  readonly cuentas: Cuenta[];
  readonly cuenta: Map<string, Cuenta>;
  /** Cuentas de movimiento (no grupos), en orden contable. */
  readonly hojas: string[];
  private pres = new Map<string, FilaPresupuesto>();
  private real = new Map<string, number[]>();
  private nombresReales = new Map<string, string>();
  private cargas: CargaEjecucion[];

  constructor(
    agencias: Agencia[],
    cuentas: Cuenta[],
    presupuesto: FilaPresupuesto[],
    ejecucion: FilaEjecucion[] = [],
    cargas: CargaEjecucion[] = [],
    readonly parametros: Parametros = { tolerancia_pct: 5, activos_promedio: null, patrimonio_promedio: null },
  ) {
    this.agencias = [...agencias].sort((a, b) => a.orden - b.orden);
    this.cuentas = cuentas;
    this.cuenta = new Map(cuentas.map((c) => [c.codigo, c]));
    this.cargas = cargas;
    for (const f of presupuesto) {
      this.pres.set(clave(f.agencia_id, f.cuenta_codigo), {
        ...f,
        inicial: (f.inicial ?? []).map(Number),
        vigente: (f.vigente ?? []).map(Number),
        total_anio_anterior: Number(f.total_anio_anterior ?? 0),
      });
    }
    for (const e of ejecucion) {
      const k = clave(e.agencia_id, e.cuenta_codigo);
      const arr = this.real.get(k) ?? CERO();
      arr[e.mes - 1] += Number(e.movimiento);
      this.real.set(k, arr);
      if (e.cuenta_nombre && !this.nombresReales.has(e.cuenta_codigo)) this.nombresReales.set(e.cuenta_codigo, e.cuenta_nombre);
    }
    const codigos = new Set<string>();
    cuentas.forEach((c) => !c.es_grupo && codigos.add(c.codigo));
    this.hojas = [...codigos].sort(ordenCodigo);
  }

  /** Agencias que cubre un ámbito (y que el usuario puede ver: solo llegan esas). */
  ags(ambito: Ambito): string[] {
    return ambito === CONSOLIDADO ? this.agencias.map((a) => a.id) : [ambito];
  }

  nombreAgencia(id: Ambito): string {
    if (id === CONSOLIDADO) return "Consolidado";
    return this.agencias.find((a) => a.id === id)?.nombre ?? id;
  }

  nombreCuenta(codigo: string): string {
    return this.cuenta.get(codigo)?.nombre ?? this.nombresReales.get(codigo) ?? "Sin nombre";
  }

  /** Valores mensuales (12) de una cuenta en una agencia. */
  meses(codigo: string, agencia: string, fuente: "vigente" | "inicial" = "vigente"): number[] {
    const f = this.pres.get(clave(agencia, codigo));
    return f ? f[fuente].slice() : CERO();
  }

  mesesReales(codigo: string, agencia: string): number[] {
    return (this.real.get(clave(agencia, codigo)) ?? CERO()).slice();
  }

  referencia(codigo: string, agencia: string) {
    const f = this.pres.get(clave(agencia, codigo));
    return { totalAnterior: f?.total_anio_anterior ?? 0, base: f?.base_calculo ?? null };
  }

  /** Suma de una cuenta en los meses dados (1..12). */
  valor(codigo: string, ambito: Ambito, meses: number[] = TODOS_MESES, fuente: Fuente = "vigente"): number {
    let s = 0;
    for (const a of this.ags(ambito)) {
      const arr = fuente === "real" ? this.real.get(clave(a, codigo)) : this.pres.get(clave(a, codigo))?.[fuente];
      if (!arr) continue;
      for (const m of meses) s += arr[m - 1] || 0;
    }
    return s;
  }

  /** ¿La agencia (o alguna, en consolidado) tiene presupuesto en la cuenta? */
  enUso(codigo: string, ambito: Ambito): boolean {
    return this.ags(ambito).some((a) => {
      const f = this.pres.get(clave(a, codigo));
      return !!f && (f.vigente.some((v) => Math.abs(v) > 0.004) || f.inicial.some((v) => Math.abs(v) > 0.004));
    });
  }

  conMovimientoReal(codigo: string, ambito: Ambito): boolean {
    return this.ags(ambito).some((a) => (this.real.get(clave(a, codigo)) ?? []).some((v) => Math.abs(v) > 0.004));
  }

  /** Cuentas del ámbito que se muestran: con presupuesto o con movimiento real. */
  cuentasDe(ambito: Ambito, incluirSinUso = false): string[] {
    if (incluirSinUso) return this.hojas;
    return this.hojas.filter((c) => this.enUso(c, ambito) || this.conMovimientoReal(c, ambito));
  }

  /** Grupo marcado "solo total" que contiene la cuenta (el más general), o null. */
  soloTotalDe(codigo: string): string | null {
    return nivelesDe(codigo).find((n) => this.cuenta.get(n)?.solo_total) ?? null;
  }

  /**
   * Líneas para mostrar: las cuentas de un grupo "solo total" se juntan en una
   * sola línea con el código del grupo, en el lugar de la primera de ellas.
   */
  resumir(codigos: string[]): { codigo: string; hojas: string[] }[] {
    const out: { codigo: string; hojas: string[] }[] = [];
    const porGrupo = new Map<string, { codigo: string; hojas: string[] }>();
    for (const c of codigos) {
      const g = this.soloTotalDe(c);
      if (!g) {
        out.push({ codigo: c, hojas: [c] });
        continue;
      }
      const linea = porGrupo.get(g);
      if (linea) linea.hojas.push(c);
      else {
        const nueva = { codigo: g, hojas: [c] };
        porGrupo.set(g, nueva);
        out.push(nueva);
      }
    }
    return out;
  }

  /** Cuentas con movimiento real que no están en el catálogo del presupuesto. */
  noPresupuestadas(ambito: Ambito, meses: number[]) {
    const ags = new Set(this.ags(ambito));
    const codigos = new Set<string>();
    for (const k of this.real.keys()) {
      const [a, c] = k.split("|");
      if (ags.has(a) && !this.cuenta.has(c)) codigos.add(c);
    }
    return [...codigos]
      .map((c) => ({ codigo: c, nombre: this.nombreCuenta(c), valor: this.valor(c, ambito, meses, "real") }))
      .filter((x) => Math.abs(x.valor) > 0.004)
      .sort((a, b) => ordenCodigo(a.codigo, b.codigo));
  }

  /** Meses con reporte cargado (en consolidado: los que tiene al menos una agencia). */
  mesesCargados(ambito: Ambito): number[] {
    const ags = new Set(this.ags(ambito));
    return [...new Set(this.cargas.filter((c) => ags.has(c.agencia_id)).map((c) => c.mes))].sort((a, b) => a - b);
  }

  /** Meses que tienen todas las agencias del ámbito. */
  mesesCompletos(ambito: Ambito): number[] {
    const ags = this.ags(ambito);
    return TODOS_MESES.filter((m) => ags.every((a) => this.cargas.some((c) => c.agencia_id === a && c.mes === m)));
  }

  tieneCarga(agencia: string, mes: number): boolean {
    return this.cargas.some((c) => c.agencia_id === agencia && c.mes === mes);
  }

  ultimoMes(ambito: Ambito): number | null {
    const ms = this.mesesCargados(ambito);
    return ms.length ? ms[ms.length - 1] : null;
  }

  sumaPrefijo(p: string, ambito: Ambito, meses: number[] = TODOS_MESES, fuente: Fuente = "vigente"): number {
    let s = 0;
    const ags = new Set(this.ags(ambito));
    const mapa = fuente === "real" ? this.real : null;
    if (mapa) {
      for (const [k, arr] of mapa) {
        const [a, c] = k.split("|");
        if (ags.has(a) && enPrefijo(c, p)) for (const m of meses) s += arr[m - 1] || 0;
      }
      return s;
    }
    for (const [k, f] of this.pres) {
      const [a, c] = k.split("|");
      if (ags.has(a) && enPrefijo(c, p)) for (const m of meses) s += f[fuente as "vigente" | "inicial"][m - 1] || 0;
    }
    return s;
  }

  /**
   * Presupuesto comparable con lo real: en consolidado, cada agencia aporta
   * solo los meses que ya tiene cargados. Así no se compara el presupuesto de
   * tres agencias contra el real de una sola.
   */
  presupuestoComparable(p: string, ambito: Ambito, meses: number[]): number {
    if (ambito !== CONSOLIDADO) return this.sumaPrefijo(p, ambito, meses);
    return this.ags(ambito).reduce(
      (s, a) => s + this.sumaPrefijo(p, a, meses.filter((m) => this.tieneCarga(a, m))),
      0,
    );
  }

  valorComparable(codigo: string, ambito: Ambito, meses: number[]): number {
    if (ambito !== CONSOLIDADO) return this.valor(codigo, ambito, meses);
    return this.ags(ambito).reduce((s, a) => s + this.valor(codigo, a, meses.filter((m) => this.tieneCarga(a, m))), 0);
  }

  totales(ambito: Ambito, meses: number[] = TODOS_MESES, fuente: Fuente = "vigente"): Totales {
    const ingresos = this.sumaPrefijo("5", ambito, meses, fuente);
    const gastos = this.sumaPrefijo("4", ambito, meses, fuente);
    return { ingresos, gastos, utilidad: ingresos - gastos, margen: ingresos ? (ingresos - gastos) / ingresos : 0 };
  }

  totalesComparables(ambito: Ambito, meses: number[]): Totales {
    const ingresos = this.presupuestoComparable("5", ambito, meses);
    const gastos = this.presupuestoComparable("4", ambito, meses);
    return { ingresos, gastos, utilidad: ingresos - gastos, margen: ingresos ? (ingresos - gastos) / ingresos : 0 };
  }

  serieMensual(ambito: Ambito, fuente: Fuente = "vigente"): Totales[] {
    return TODOS_MESES.map((m) => this.totales(ambito, [m], fuente));
  }

  /** Indicadores en cascada (catálogo SEPS). `g` permite usar el presupuesto comparable. */
  indicadores(ambito: Ambito, meses: number[] = TODOS_MESES, fuente: Fuente = "vigente", comparable = false) {
    const g = (p: string) =>
      comparable && fuente !== "real" ? this.presupuestoComparable(p, ambito, meses) : this.sumaPrefijo(p, ambito, meses, fuente);
    return calcularIndicadores(g, meses.length / 12, this.parametros);
  }

  /** Semáforo de una cuenta o de un total. Ingresos: cumplir o superar; gastos: no pasarse. */
  estado(codigoOTipo: string, presupuesto: number, real: number): Semaforo {
    return semaforo(
      codigoOTipo === "ingreso" || (codigoOTipo !== "gasto" && esIngreso(codigoOTipo)),
      presupuesto,
      real,
      this.parametros.tolerancia_pct,
    );
  }
}

export function semaforo(ingreso: boolean, presupuesto: number, real: number, toleranciaPct: number): Semaforo {
  const tol = (toleranciaPct || 0) / 100;
  if (Math.abs(presupuesto) < 0.005) {
    if (Math.abs(real) < 0.005) return { nivel: 0, texto: "Sin movimiento" };
    return ingreso ? { nivel: 1, texto: "No presupuestado" } : { nivel: 3, texto: "No presupuestado" };
  }
  const e = real / presupuesto;
  if (ingreso) {
    if (e >= 1) return { nivel: 1, texto: "Cumple", e };
    if (e >= 1 - tol) return { nivel: 2, texto: "Cerca de la meta", e };
    return { nivel: 3, texto: "Bajo la meta", e };
  }
  if (e <= 1) return { nivel: 1, texto: "Dentro", e };
  if (e <= 1 + tol) return { nivel: 2, texto: "En tolerancia", e };
  return { nivel: 3, texto: "Sobregiro", e };
}

export type Indicadores = ReturnType<typeof calcularIndicadores>;

export function calcularIndicadores(g: (prefijo: string) => number, fraccionAnio: number, p: Parametros) {
  const ingFin = g("5.1");
  const gasFin = g("4.1");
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
  const ingresos = g("5");
  const gastos = g("4");
  const personal = g("4.5.01");
  const anualizada = fraccionAnio > 0 ? ganancia / fraccionAnio : 0;
  return {
    ingFin, gasFin, mni, servicios, mbf, provisiones, mnf, operacion, mi, otrosOper, mo, otrosNoOper, gai,
    impuestos, ganancia, ingresos, gastos, personal,
    pctMni: ingFin ? mni / ingFin : null,
    eficiencia: mnf ? operacion / mnf : null,
    costoRiesgo: mbf ? provisiones / mbf : null,
    margenFinanciero: ingresos ? mnf / ingresos : null,
    margenUtilidad: ingresos ? ganancia / ingresos : null,
    personalIngresos: ingresos ? personal / ingresos : null,
    costoFondeoIngresos: ingFin ? gasFin / ingFin : null,
    roa: p.activos_promedio ? anualizada / p.activos_promedio : null,
    roe: p.patrimonio_promedio ? anualizada / p.patrimonio_promedio : null,
  };
}

/** Impacto de una reforma en ingresos, gastos y utilidad del año. */
export function impactoLineas(lineas: { cuenta_codigo: string; antes: number; despues: number }[]) {
  let ing = 0;
  let gas = 0;
  for (const l of lineas) {
    const d = Number(l.despues) - Number(l.antes);
    if (esIngreso(l.cuenta_codigo)) ing += d;
    else gas += d;
  }
  return { ing, gas, utilidad: ing - gas };
}

/** Jerarquía para tablas: sección (4/5) → grupo (4.5) → subgrupo (4.5.01) → cuenta. */
export function nivelesDe(codigo: string): string[] {
  const partes = codigo.split(".");
  const out: string[] = [];
  for (let i = 1; i < partes.length; i++) out.push(partes.slice(0, i).join("."));
  return out;
}

export { suma };
