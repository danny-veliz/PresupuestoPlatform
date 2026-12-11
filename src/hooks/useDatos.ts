// Consultas a la base con react-query. Todo lo que se lee pasa por RLS: un jefe
// de agencia recibe solo las filas de su agencia, así que el mismo código sirve
// para todos los roles.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ModeloPresupuesto } from "@/lib/presupuesto";
import { calcular, type Calculo, type Colaborador, type ConceptoPersonal, type ParametrosPersonal } from "@/lib/personal";
import type {
  Agencia, CargaEjecucion, Cuenta, Ejercicio, FilaEjecucion, FilaPresupuesto, LineaReforma, Reforma,
} from "@/lib/tipos";

/** PostgREST entrega como máximo 1000 filas por pedido: se pide por páginas. */
export async function traerTodo<T>(
  pedir: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const paso = 1000;
  const out: T[] = [];
  for (let desde = 0; ; desde += paso) {
    const r = await pedir(desde, desde + paso - 1);
    if (r.error) throw new Error(r.error.message);
    const data = r.data as T[] | null;
    out.push(...(data ?? []));
    if (!data || data.length < paso) return out;
  }
}

export function useEjercicios() {
  return useQuery({
    queryKey: ["ejercicios"],
    queryFn: async () => {
      const { data, error } = await supabase.from("ejercicios").select("*").order("anio", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Ejercicio[];
    },
  });
}

export function useCatalogo() {
  return useQuery({
    queryKey: ["catalogo"],
    queryFn: async () => {
      const [a, c] = await Promise.all([
        supabase.from("agencias").select("*").order("orden"),
        traerTodo<Cuenta>((d, h) => supabase.from("cuentas").select("*").order("codigo").range(d, h)),
      ]);
      if (a.error) throw a.error;
      return { agencias: (a.data ?? []) as Agencia[], cuentas: c };
    },
    staleTime: 10 * 60 * 1000,
  });
}

/** Todo lo necesario para calcular: presupuesto, ejecución y cargas del año. */
export function useModelo(anio: number | null) {
  const catalogo = useCatalogo();
  const ejercicios = useEjercicios();
  const consulta = useQuery({
    queryKey: ["modelo", anio],
    enabled: !!anio && !!catalogo.data && !!ejercicios.data,
    queryFn: async () => {
      const [pres, ejec, cargas] = await Promise.all([
        traerTodo<FilaPresupuesto>((d, h) =>
          supabase.from("v_presupuesto").select("*").eq("anio", anio).order("agencia_id").order("cuenta_codigo").range(d, h)),
        traerTodo<FilaEjecucion>((d, h) =>
          supabase.from("v_ejecucion").select("*").eq("anio", anio).order("agencia_id").order("mes").order("cuenta_codigo").range(d, h)),
        traerTodo<CargaEjecucion>((d, h) =>
          supabase.from("ejecucion_cargas").select("*").eq("anio", anio).order("mes").range(d, h)),
      ]);
      const ej = ejercicios.data!.find((e) => e.anio === anio)!;
      // Un jefe de agencia solo trae su agencia: el modelo se arma con las que tienen datos visibles.
      const visibles = new Set(pres.map((p) => p.agencia_id));
      const agencias = catalogo.data!.agencias.filter((a) => visibles.has(a.id));
      return {
        modelo: new ModeloPresupuesto(agencias, catalogo.data!.cuentas, pres, ejec, cargas, {
          tolerancia_pct: Number(ej.tolerancia_pct),
          activos_promedio: ej.activos_promedio ? Number(ej.activos_promedio) : null,
          patrimonio_promedio: ej.patrimonio_promedio ? Number(ej.patrimonio_promedio) : null,
        }),
        cargas,
        ejercicio: ej,
      };
    },
  });
  return {
    ...consulta,
    isLoading: consulta.isLoading || catalogo.isLoading || ejercicios.isLoading,
    error: consulta.error || catalogo.error || ejercicios.error,
  };
}

export function useReformas(anio: number | null) {
  return useQuery({
    queryKey: ["reformas", anio],
    enabled: !!anio,
    queryFn: async () => {
      const [r, l] = await Promise.all([
        supabase.from("reformas").select("*").eq("anio", anio).order("numero", { ascending: false }),
        traerTodo<LineaReforma>((d, h) =>
          supabase.from("reforma_lineas").select("reforma_id, agencia_id, cuenta_codigo, mes, antes, despues, reformas!inner(anio)")
            .eq("reformas.anio", anio).order("id").range(d, h)),
      ]);
      if (r.error) throw r.error;
      const lineas = new Map<string, LineaReforma[]>();
      for (const x of l) {
        const arr = lineas.get(x.reforma_id) ?? [];
        arr.push({ ...x, antes: Number(x.antes), despues: Number(x.despues) });
        lineas.set(x.reforma_id, arr);
      }
      return ((r.data ?? []) as Reforma[]).map((ref) => ({ ...ref, lineas: lineas.get(ref.id) ?? [] }));
    },
  });
}

export type ReformaConLineas = Reforma & { lineas: LineaReforma[] };

export interface EdicionPresupuesto {
  id: number;
  agencia_id: string;
  cuenta_codigo: string;
  mes: number;
  antes: number;
  despues: number;
  nota: string | null;
  editado_por_nombre: string | null;
  editado_at: string;
}

/** Cambios hechos mientras el presupuesto estaba en elaboración (los más recientes primero). */
export function useEdiciones(anio: number | null) {
  return useQuery({
    queryKey: ["ediciones", anio],
    enabled: !!anio,
    queryFn: async () => {
      const filas = await traerTodo<EdicionPresupuesto>((d, h) =>
        supabase.from("presupuesto_ediciones").select("*").eq("anio", anio).order("id", { ascending: false }).range(d, h));
      return filas.map((x) => ({ ...x, antes: Number(x.antes), despues: Number(x.despues) }));
    },
  });
}

/** Tras escribir: se vuelve a leer lo que cambió. */
export function useRefrescar() {
  const qc = useQueryClient();
  return (...claves: string[]) =>
    Promise.all(claves.map((c) => qc.invalidateQueries({ queryKey: [c] })));
}

/** Mensaje legible de un error de Supabase/PostgREST. */
export function mensajeError(e: unknown): string {
  if (!e) return "Error desconocido";
  if (typeof e === "object" && e && "message" in e) return String((e as { message: string }).message);
  return String(e);
}

// ---------------------------------------------------------------------------
// Personal
// ---------------------------------------------------------------------------
export interface ResumenPersonal {
  agencia_id: string;
  colaboradores: number;
  vacantes: number;
  costo_mensual: number;
  costo_anual: number;
}

/** Fila de v_colaboradores (datos propios + cálculo). Solo llega a quien puede ver sueldos. */
export type FilaColaborador = Colaborador & { calculo: Calculo };

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * Personal del año. `colaboradores` viene vacío para quien no puede ver nombres
 * ni sueldos (Contabilidad): esos roles trabajan con `resumen` y `porCuenta`,
 * que la base entrega ya sumados.
 */
export function usePersonal(anio: number | null) {
  return useQuery({
    queryKey: ["personal", anio],
    enabled: !!anio,
    queryFn: async () => {
      const [par, conc, col, res, cta] = await Promise.all([
        supabase.from("parametros_personal").select("*").eq("anio", anio).maybeSingle(),
        supabase.from("personal_cuentas").select("*").order("orden"),
        traerTodo<Record<string, unknown>>((d, h) =>
          supabase.from("v_colaboradores").select("*").eq("anio", anio).order("agencia_id").order("orden").range(d, h)),
        supabase.rpc("personal_resumen", { _anio: anio }),
        supabase.rpc("personal_por_cuenta", { _anio: anio }),
      ]);
      for (const r of [par, conc, res, cta]) if (r.error) throw r.error;
      const p = par.data as Record<string, unknown> | null;
      const parametros: ParametrosPersonal | null = p && {
        anio: Number(p.anio), sueldo_basico: Number(p.sueldo_basico), pct_comision: Number(p.pct_comision),
        pct_horas_extras: Number(p.pct_horas_extras), pct_aporte_patronal: Number(p.pct_aporte_patronal),
        pct_fondo_reserva: Number(p.pct_fondo_reserva), pct_secap: Number(p.pct_secap),
        divisor_vacaciones: Number(p.divisor_vacaciones),
      };
      // La vista entrega comisiones/horas ya calculadas; se recupera el dato propio con las marcas *_propias.
      const colaboradores: FilaColaborador[] = col.map((r) => {
        const c: Colaborador = {
          id: String(r.id), anio: Number(r.anio), agencia_id: String(r.agencia_id), nombre: String(r.nombre),
          cargo: String(r.cargo), vacante: !!r.vacante, activo: !!r.activo, orden: Number(r.orden),
          mes_ingreso: Number(r.mes_ingreso), mes_salida: n(r.mes_salida), sueldo_base: Number(r.sueldo_base),
          comisiones: r.comisiones_propias ? Number(r.comisiones) : null,
          horas_extras: r.horas_extras_propias ? Number(r.horas_extras) : null,
          sueldo_basico: r.sueldo_basico_propio ? Number(r.sueldo_basico) : null,
        };
        return { ...c, calculo: calcular(c, parametros!) };
      });
      const porCuenta = new Map<string, number[]>();
      for (const r of (cta.data ?? []) as { agencia_id: string; cuenta_codigo: string; mes: number; valor: number }[]) {
        const k = `${r.agencia_id}|${r.cuenta_codigo}`;
        const arr = porCuenta.get(k) ?? Array(12).fill(0);
        arr[r.mes - 1] += Number(r.valor);
        porCuenta.set(k, arr);
      }
      return {
        parametros,
        conceptos: (conc.data ?? []) as ConceptoPersonal[],
        colaboradores,
        resumen: ((res.data ?? []) as ResumenPersonal[]).map((r) => ({
          ...r, colaboradores: Number(r.colaboradores), vacantes: Number(r.vacantes),
          costo_mensual: Number(r.costo_mensual), costo_anual: Number(r.costo_anual),
        })),
        porCuenta,
      };
    },
  });
}
