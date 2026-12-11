// Catálogo de pantallas y quién las ve. La seguridad real está en la base
// (RLS y funciones); esto solo decide qué se muestra en el menú.
import {
  BarChart3, FileSpreadsheet, Gauge, History, LayoutDashboard, type LucideIcon,
  Scale, Settings, ShieldCheck, Upload, Users,
} from "lucide-react";
import type { AppRole } from "./tipos";

export type Grupo = "Presupuesto" | "Seguimiento" | "Administración";

export interface Modulo {
  ruta: string;
  titulo: string;
  descripcion: string;
  icono: LucideIcon;
  grupo: Grupo;
  roles: AppRole[];
}

const OPERAN: AppRole[] = ["gerencia", "contabilidad", "jefe_agencia", "auditoria"];

export const MODULOS: Modulo[] = [
  { ruta: "/", titulo: "Panel", descripcion: "Resumen del año", icono: LayoutDashboard, grupo: "Presupuesto", roles: OPERAN },
  { ruta: "/presupuesto", titulo: "Presupuesto", descripcion: "General y por agencia", icono: FileSpreadsheet, grupo: "Presupuesto", roles: OPERAN },
  { ruta: "/colaboradores", titulo: "Colaboradores", descripcion: "Presupuesto de personal", icono: Users, grupo: "Presupuesto", roles: OPERAN },
  { ruta: "/reformas", titulo: "Reformas y actas", descripcion: "Cambios aprobados", icono: Scale, grupo: "Presupuesto", roles: OPERAN },
  { ruta: "/ejecucion", titulo: "Ejecución", descripcion: "Real vs. presupuesto", icono: BarChart3, grupo: "Seguimiento", roles: OPERAN },
  { ruta: "/cargar", titulo: "Cargar reporte", descripcion: "Reporte contable del mes", icono: Upload, grupo: "Seguimiento", roles: ["gerencia", "contabilidad", "jefe_agencia"] },
  { ruta: "/indicadores", titulo: "Indicadores", descripcion: "Márgenes y eficiencia", icono: Gauge, grupo: "Seguimiento", roles: OPERAN },
  { ruta: "/ajustes", titulo: "Parámetros", descripcion: "Tolerancia y catálogo", icono: Settings, grupo: "Administración", roles: ["gerencia"] },
  { ruta: "/usuarios", titulo: "Usuarios y roles", descripcion: "Accesos al sistema", icono: ShieldCheck, grupo: "Administración", roles: ["superadmin"] },
  { ruta: "/bitacora", titulo: "Bitácora", descripcion: "Quién cambió qué", icono: History, grupo: "Administración", roles: ["superadmin", "gerencia", "auditoria"] },
];

export const GRUPOS: Grupo[] = ["Presupuesto", "Seguimiento", "Administración"];

export const ETIQUETA_ROL: Record<AppRole, string> = {
  superadmin: "Superadministrador",
  gerencia: "Gerencia",
  contabilidad: "Contabilidad",
  jefe_agencia: "Jefe de agencia",
  auditoria: "Auditoría",
};

export const DESCRIPCION_ROL: Record<AppRole, string> = {
  superadmin: "Crea cuentas y asigna roles. No ve el presupuesto.",
  gerencia: "Ve todo, aplica reformas con acta y define parámetros.",
  contabilidad: "Carga el reporte contable mensual de cada agencia. Ve el costo de personal solo en totales.",
  jefe_agencia: "Ve solo su agencia: presupuesto, ejecución y personal. Carga el reporte del core de su agencia.",
  auditoria: "Solo lectura de todo, incluida la bitácora.",
};

/** Los que se reparten desde la pantalla (superadmin se otorga en la base). */
export const ROLES_ASIGNABLES: AppRole[] = ["gerencia", "contabilidad", "jefe_agencia", "auditoria"];

/** Igual que el trigger validar_roles_compatibles. */
export const ROLES_INCOMPATIBLES: [AppRole, AppRole][] = [
  ["gerencia", "contabilidad"],
  ["gerencia", "auditoria"],
  ["contabilidad", "auditoria"],
  ["jefe_agencia", "auditoria"],
];

export function rolQueChoca(rol: AppRole, elegidos: AppRole[]): AppRole | null {
  for (const [a, b] of ROLES_INCOMPATIBLES) {
    if (rol === a && elegidos.includes(b)) return b;
    if (rol === b && elegidos.includes(a)) return a;
  }
  return null;
}

export function modulosVisibles(roles: AppRole[]): Modulo[] {
  return MODULOS.filter((m) => m.roles.some((r) => roles.includes(r)));
}
