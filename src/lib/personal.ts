// Costo de personal: mismo cálculo que la vista v_colaboradores de la base
// (supabase/migrations/20261207120250_personal.sql). Se usa para mostrar el
// impacto de un cambio ANTES de aplicarlo; el valor definitivo lo calcula la base.

export type Concepto =
  | "sueldo" | "comisiones" | "horas_extras" | "aporte_patronal" | "fondo_reserva"
  | "decimo_tercero" | "decimo_cuarto" | "vacaciones" | "secap";

export interface ParametrosPersonal {
  anio: number;
  sueldo_basico: number;
  pct_comision: number;
  pct_horas_extras: number;
  pct_aporte_patronal: number;
  pct_fondo_reserva: number;
  pct_secap: number;
  divisor_vacaciones: number;
}

export interface ConceptoPersonal {
  concepto: Concepto;
  etiqueta: string;
  cuenta_codigo: string;
  orden: number;
}

/** Datos propios de un colaborador. null en comisiones/horas/sueldo básico = se calcula con los parámetros. */
export interface Colaborador {
  id: string;
  anio: number;
  agencia_id: string;
  nombre: string;
  cargo: string;
  vacante: boolean;
  activo: boolean;
  orden: number;
  mes_ingreso: number;
  mes_salida: number | null;
  sueldo_base: number;
  comisiones: number | null;
  horas_extras: number | null;
  sueldo_basico: number | null;
}

export interface Calculo extends Record<Concepto, number> {
  base_imponible: number;
  sueldo_basico: number;
  total_mensual: number;
  meses: number;
  total_anual: number;
}

export const CONCEPTOS_ORDEN: Concepto[] = [
  "sueldo", "comisiones", "horas_extras", "aporte_patronal", "fondo_reserva",
  "decimo_tercero", "decimo_cuarto", "vacaciones", "secap",
];

export function calcular(c: Colaborador, p: ParametrosPersonal): Calculo {
  const comisiones = c.comisiones ?? c.sueldo_base * p.pct_comision;
  const horas_extras = c.horas_extras ?? comisiones * p.pct_horas_extras;
  const base = c.sueldo_base + comisiones + horas_extras;
  const sbu = c.sueldo_basico ?? p.sueldo_basico;
  const k = {
    sueldo: c.sueldo_base,
    comisiones,
    horas_extras,
    aporte_patronal: base * p.pct_aporte_patronal,
    fondo_reserva: base * p.pct_fondo_reserva,
    decimo_tercero: base / 12,
    decimo_cuarto: sbu / 12,
    vacaciones: base / p.divisor_vacaciones,
    secap: base * p.pct_secap,
  };
  const total_mensual = CONCEPTOS_ORDEN.reduce((a, x) => a + k[x], 0);
  const meses = c.activo ? (c.mes_salida ?? 12) - c.mes_ingreso + 1 : 0;
  return { ...k, base_imponible: base, sueldo_basico: sbu, total_mensual, meses, total_anual: total_mensual * meses };
}

export const clave = (agencia: string, cuenta: string) => `${agencia}|${cuenta}`;

/** Costo por agencia y cuenta, mes a mes (como personal_por_cuenta). */
export function mensualPorCuenta(lista: Colaborador[], p: ParametrosPersonal, conceptos: ConceptoPersonal[]) {
  const out = new Map<string, number[]>();
  for (const c of lista) {
    if (!c.activo) continue;
    const k = calcular(c, p);
    for (const cp of conceptos) {
      const arr = out.get(clave(c.agencia_id, cp.cuenta_codigo)) ?? Array(12).fill(0);
      for (let m = c.mes_ingreso; m <= (c.mes_salida ?? 12); m++) arr[m - 1] += k[cp.concepto];
      out.set(clave(c.agencia_id, cp.cuenta_codigo), arr);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cambios de personal (mismo contrato que aplicar_cambio_personal)
// ---------------------------------------------------------------------------
export type DatosColaborador = Partial<Pick<Colaborador,
  "agencia_id" | "nombre" | "cargo" | "vacante" | "sueldo_base" | "comisiones" | "horas_extras" | "sueldo_basico" | "mes_ingreso" | "mes_salida">>;

export type CambioPersonal =
  | { accion: "nuevo"; datos: DatosColaborador & { agencia_id: string; cargo: string; sueldo_base: number } }
  | { accion: "modificar"; id: string; datos: DatosColaborador }
  | { accion: "baja"; id: string; desde_mes: number }
  | { accion: "parametros"; datos: Partial<Omit<ParametrosPersonal, "anio">> };

/** Aplica los cambios en memoria (para la vista previa). */
export function aplicarCambios(lista: Colaborador[], p: ParametrosPersonal, cambios: CambioPersonal[]) {
  let col = lista.map((c) => ({ ...c }));
  let par = { ...p };
  cambios.forEach((ch, i) => {
    if (ch.accion === "nuevo") {
      const nombre = ch.datos.nombre?.trim() || "POR CONTRATAR";
      col.push({
        id: `nuevo-${i}`, anio: p.anio, activo: true, orden: 9999 + i, mes_salida: null, mes_ingreso: 1,
        comisiones: null, horas_extras: null, sueldo_basico: null,
        vacante: !ch.datos.nombre?.trim(), ...ch.datos, nombre,
      });
    } else if (ch.accion === "modificar") {
      col = col.map((c) => (c.id === ch.id ? { ...c, ...ch.datos } : c));
    } else if (ch.accion === "baja") {
      col = col.map((c) => {
        if (c.id !== ch.id) return c;
        if (ch.desde_mes <= c.mes_ingreso) return { ...c, activo: false };
        return { ...c, mes_salida: Math.min(c.mes_salida ?? 12, ch.desde_mes - 1) };
      });
    } else {
      par = { ...par, ...ch.datos };
    }
  });
  return { colaboradores: col, parametros: par };
}

export interface DiferenciaPersonal {
  agencia: string;
  codigo: string;
  meses: number[]; // diferencia por mes
  total: number;
}

/** Cuánto cambia cada cuenta de cada agencia, mes a mes. */
export function diferencias(antes: Map<string, number[]>, despues: Map<string, number[]>): DiferenciaPersonal[] {
  const claves = new Set([...antes.keys(), ...despues.keys()]);
  const out: DiferenciaPersonal[] = [];
  for (const k of claves) {
    const a = antes.get(k) ?? Array(12).fill(0);
    const d = despues.get(k) ?? Array(12).fill(0);
    const meses = d.map((v, i) => v - a[i]);
    if (meses.every((x) => Math.abs(x) < 0.005)) continue;
    const [agencia, codigo] = k.split("|");
    out.push({ agencia, codigo, meses, total: meses.reduce((s, x) => s + x, 0) });
  }
  return out.sort((x, y) => x.agencia.localeCompare(y.agencia) || x.codigo.localeCompare(y.codigo));
}

/** Rango de meses legible: "todo el año", "desde julio", "enero a septiembre". */
export function periodoColaborador(c: Pick<Colaborador, "mes_ingreso" | "mes_salida" | "activo">, nombresMes: readonly string[]) {
  if (!c.activo) return "Dado de baja";
  const fin = c.mes_salida ?? 12;
  if (c.mes_ingreso === 1 && fin === 12) return "Todo el año";
  if (fin === 12) return `Desde ${nombresMes[c.mes_ingreso - 1].toLowerCase()}`;
  if (c.mes_ingreso === 1) return `Hasta ${nombresMes[fin - 1].toLowerCase()}`;
  return `${nombresMes[c.mes_ingreso - 1]} a ${nombresMes[fin - 1].toLowerCase()}`;
}
