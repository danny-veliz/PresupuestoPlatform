// Cliente Supabase FALSO para revisar las pantallas sin servidor. Responde con
// pruebas/visual/datos.json. Solo lo usa pruebas/visual/vite.config.ts.
import datos from "./datos.json";

type Fila = Record<string, unknown>;
const params = new URLSearchParams(location.search);
const ROL = params.get("rol") ?? sessionStorage.getItem("rol-demo") ?? "gerencia";
sessionStorage.setItem("rol-demo", ROL);
const USUARIO = { id: "u-demo", email: `${ROL}@demo.local` };
const TABLAS: Record<string, Fila[]> = {
  ...(datos as unknown as Record<string, Fila[]>),
  user_roles: [{ user_id: "u-demo", role: ROL }],
  profiles: [
    { user_id: "u-demo", nombre: `Usuario ${ROL}`, email: USUARIO.email, agencia_id: ROL === "jefe_agencia" ? "duran" : null, activo: true },
    { user_id: "u2", nombre: "María Contadora", email: "conta@demo.local", agencia_id: null, activo: true },
  ],
  bitacora_auditoria: [
    { id: 2, ocurrido_at: "2027-03-05T10:00:00Z", usuario_email: "conta@demo.local", ip: "192.168.2.40", objeto: "ejecucion_cargas", operacion: "INSERT", registro_id: "x", cambios: { agencia_id: "duran", mes: 3, archivo_nombre: "balance_duran_03.xlsx" } },
    { id: 1, ocurrido_at: "2027-02-21T15:00:00Z", usuario_email: "gerencia@demo.local", ip: "192.168.2.10", objeto: "reformas", operacion: "INSERT", registro_id: "r1", cambios: { numero: 1, descripcion: "Refuerzo de servicios en Durán", acta_numero: "AG-2027-002" } },
  ],
};
// Un jefe de agencia solo "recibe" su agencia (como haría RLS).
if (ROL === "jefe_agencia") {
  for (const t of ["v_presupuesto", "v_ejecucion", "ejecucion_cargas", "reforma_lineas", "v_colaboradores", "rpc_personal_resumen", "rpc_personal_por_cuenta"])
    TABLAS[t] = TABLAS[t].filter((f) => f.agencia_id === "duran");
}
// Nombres y sueldos: solo gerencia, auditoría y el jefe de su agencia (como RLS).
if (!["gerencia", "auditoria", "jefe_agencia"].includes(ROL)) TABLAS.v_colaboradores = [];

class Consulta {
  private filas: Fila[];
  private unico = false;
  constructor(t: string) { this.filas = [...(TABLAS[t] ?? [])]; }
  select() { return this; }
  eq(col: string, v: unknown) { if (!col.includes(".")) this.filas = this.filas.filter((f) => f[col] === v); return this; }
  order() { return this; }
  range(a: number, b: number) { this.filas = this.filas.slice(a, b + 1); return this; }
  maybeSingle() { this.unico = true; return this; }
  insert() { return this; }
  update() { return this; }
  delete() { return this; }
  then(ok: (r: unknown) => void) {
    ok({ data: this.unico ? this.filas[0] ?? null : this.filas, error: null, count: this.filas.length });
  }
}

// "Sistema contable" simulado: el presupuesto del mes con un desvío, en el
// formato de la función core-saldos (no son datos contables reales).
function coreSimulado(b: Fila) {
  const mes = Number(b.mes);
  const ags = (TABLAS.agencias as Fila[]).filter((a) => !b.agencia || b.agencia === "varias" || a.id === b.agencia);
  const filas: unknown[][] = [["mes", "anio", "Fecha", "Agencia", "Código", "Cod", "Nombre", "Saldo Inicial", "Total Débito", "total_credito", "saldo_final"]];
  const nombre = new Map((TABLAS.cuentas as Fila[]).map((c) => [c.codigo, c.nombre]));
  let k = 0;
  for (const p of TABLAS.v_presupuesto as Fila[]) {
    const ag = ags.find((a) => a.id === p.agencia_id);
    const v = (p.vigente as number[])[mes - 1];
    if (!ag || !v) continue;
    const r = Math.round(v * (0.9 + ((k++ * 37) % 25) / 100) * 100) / 100;
    const ingreso = String(p.cuenta_codigo)[0] === "5";
    const ini = ingreso ? -r * (mes - 1) : r * (mes - 1);
    filas.push([String(mes).padStart(2, "0"), b.anio, "2027-03-20", ag.nombre, p.cuenta_codigo, String(p.cuenta_codigo).replace(/\./g, ""), nombre.get(p.cuenta_codigo),
      ini, ingreso ? 0 : r, ingreso ? r : 0, ingreso ? ini - r : ini + r]);
  }
  return { filas, ultimaFecha: `${b.anio}-${String(mes).padStart(2, "0")}-20`, agencias: ags.map((a) => a.id) };
}

const sesion = { user: USUARIO, access_token: "demo" };
export const supabase = {
  from: (t: string) => new Consulta(t),
  rpc: async (nombre: string) => ({ data: TABLAS[`rpc_${nombre}`] ?? null, error: null }),
  auth: {
    getSession: async () => ({ data: { session: sesion } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signInWithPassword: async () => ({ error: null }),
    signOut: async () => undefined,
  },
  storage: { from: () => ({ upload: async () => ({ error: null }), createSignedUrl: async () => ({ data: { signedUrl: "#" }, error: null }) }) },
  functions: { invoke: async (nombre: string, op?: { body?: Fila }) => ({ data: nombre === "core-saldos" ? coreSimulado(op?.body ?? {}) : {}, error: null }) },
};
