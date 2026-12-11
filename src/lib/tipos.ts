// Tipos de las filas que entrega la base (tablas y vistas de supabase/migrations).

export type AppRole = "superadmin" | "gerencia" | "contabilidad" | "jefe_agencia" | "auditoria";
export type EstadoEjercicio = "borrador" | "aprobado" | "cerrado";
export type TipoReforma = "ajuste" | "traspaso";
export type TipoValorEjecucion = "movimiento" | "acumulado";

export interface Agencia {
  id: string;
  nombre: string;
  color: string;
  orden: number;
  activa: boolean;
  /** SECUENCIALDIVISIONORGANIZACION en el core FBS. */
  codigo_core?: number | null;
}

export interface Cuenta {
  codigo: string;
  nombre: string;
  es_grupo: boolean;
  activa: boolean;
  /** Grupo que se muestra con una sola línea, sin el detalle de sus cuentas. */
  solo_total?: boolean;
}

export interface Ejercicio {
  anio: number;
  estado: EstadoEjercicio;
  descripcion: string | null;
  fuente: string | null;
  tolerancia_pct: number;
  activos_promedio: number | null;
  patrimonio_promedio: number | null;
  aprobado_at?: string | null;
  aprobado_por_nombre?: string | null;
}

/** Fila de v_presupuesto: una agencia y una cuenta, 12 meses. */
export interface FilaPresupuesto {
  agencia_id: string;
  cuenta_codigo: string;
  inicial: number[];
  vigente: number[];
  total_anio_anterior: number;
  base_calculo: string | null;
}

/** Fila de v_ejecucion: movimiento real de un mes. */
export interface FilaEjecucion {
  mes: number;
  agencia_id: string;
  cuenta_codigo: string;
  cuenta_nombre: string | null;
  movimiento: number;
  en_catalogo: boolean;
}

export interface CargaEjecucion {
  id: string;
  anio: number;
  mes: number;
  agencia_id: string;
  tipo_valor: TipoValorEjecucion;
  archivo_nombre: string;
  archivo_path: string | null;
  signo_invertido: boolean;
  resumen: Record<string, unknown>;
  cargado_por: string;
  cargado_por_nombre: string | null;
  cargado_at: string;
}

export interface Reforma {
  id: string;
  anio: number;
  numero: number;
  tipo: TipoReforma;
  estado: "aplicada" | "anulada";
  descripcion: string;
  acta_organo: string;
  acta_numero: string;
  acta_fecha: string;
  motivo: string;
  acta_archivo_path: string;
  acta_archivo_nombre: string;
  creado_por_nombre: string | null;
  creado_at: string;
  anulado_por_nombre: string | null;
  anulado_at: string | null;
  motivo_anulacion: string | null;
}

export interface LineaReforma {
  reforma_id: string;
  agencia_id: string;
  cuenta_codigo: string;
  mes: number;
  antes: number;
  despues: number;
}

export interface Perfil {
  user_id: string;
  nombre: string;
  email: string | null;
  agencia_id: string | null;
  activo: boolean;
}
