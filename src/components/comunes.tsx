// Piezas que se repiten en todas las pantallas.
import { ReactNode } from "react";
import { AlertCircle, CheckCircle2, CircleDashed, Loader2, TriangleAlert, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { MESES, fmt } from "@/lib/formato";
import { CONSOLIDADO, type ModeloPresupuesto, type Semaforo } from "@/lib/presupuesto";
import { mensajeError } from "@/hooks/useDatos";

export function Encabezado({ titulo, descripcion, children }: { titulo: string; descripcion?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">{titulo}</h1>
        {descripcion && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{descripcion}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Kpi({
  titulo, valor, detalle, icono: Icono, tono = "neutro",
}: {
  titulo: string;
  valor: ReactNode;
  detalle?: ReactNode;
  icono?: LucideIcon;
  tono?: "neutro" | "bien" | "alerta" | "mal";
}) {
  const color = { neutro: "text-primary", bien: "text-success", alerta: "text-warning", mal: "text-destructive" }[tono];
  return (
    <Card className="shadow-xs">
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{titulo}</p>
          {Icono && <Icono className={cn("h-4 w-4", color)} />}
        </div>
        <p className="mt-1 font-display text-2xl font-bold tabular-nums">{valor}</p>
        {detalle && <p className="mt-0.5 text-xs text-muted-foreground">{detalle}</p>}
      </CardContent>
    </Card>
  );
}

export function Cargando({ texto = "Cargando datos…" }: { texto?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-20 text-muted-foreground">
      <Loader2 className="h-5 w-5 animate-spin" /> {texto}
    </div>
  );
}

export function ErrorCarga({ error }: { error: unknown }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold">No se pudieron cargar los datos</p>
        <p>{mensajeError(error)}</p>
      </div>
    </div>
  );
}

export function Vacio({ icono: Icono = CircleDashed, titulo, children }: { icono?: LucideIcon; titulo: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-12 text-center">
      <Icono className="h-8 w-8 text-muted-foreground" />
      <p className="font-semibold">{titulo}</p>
      {children && <div className="max-w-md text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}

const ESTILO_SEMAFORO = [
  "bg-muted text-muted-foreground",
  "bg-success/10 text-success",
  "bg-warning/15 text-[hsl(39_84%_34%)]",
  "bg-destructive/10 text-destructive",
];
const ICONO_SEMAFORO = [CircleDashed, CheckCircle2, TriangleAlert, AlertCircle];

export function SemaforoBadge({ s }: { s: Semaforo }) {
  const I = ICONO_SEMAFORO[s.nivel];
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", ESTILO_SEMAFORO[s.nivel])}>
      <I className="h-3 w-3" /> {s.texto}
    </span>
  );
}

export function Aviso({ tono = "info", children, icono: Icono }: { tono?: "info" | "alerta" | "mal" | "bien"; children: ReactNode; icono?: LucideIcon }) {
  const estilos = {
    info: "border-primary/20 bg-accent text-accent-foreground",
    alerta: "border-warning/40 bg-warning/10 text-foreground",
    mal: "border-destructive/40 bg-destructive/5 text-destructive",
    bien: "border-success/30 bg-success/10 text-foreground",
  }[tono];
  const I = Icono ?? (tono === "mal" ? AlertCircle : tono === "alerta" ? TriangleAlert : tono === "bien" ? CheckCircle2 : AlertCircle);
  return (
    <div className={cn("flex items-start gap-3 rounded-lg border p-3 text-sm", estilos)}>
      <I className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Consolidado + agencias visibles para el usuario (un jefe ve solo la suya). */
export function SelectorAmbito({
  modelo, valor, onChange, sinConsolidado = false,
}: { modelo: ModeloPresupuesto; valor: string; onChange: (v: string) => void; sinConsolidado?: boolean }) {
  const opciones = [
    ...(!sinConsolidado && modelo.agencias.length > 1 ? [{ id: CONSOLIDADO, nombre: "Consolidado", color: "" }] : []),
    ...modelo.agencias,
  ];
  return (
    <Tabs value={valor} onValueChange={onChange}>
      <TabsList>
        {opciones.map((o) => (
          <TabsTrigger key={o.id} value={o.id} className="gap-1.5">
            {o.color && <span className="h-2 w-2 rounded-full" style={{ background: o.color }} />}
            {o.nombre}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** Ámbito inicial: consolidado si ve varias agencias; si no, la suya. */
export function ambitoInicial(modelo: ModeloPresupuesto, actual?: string | null): string {
  if (actual && (actual === CONSOLIDADO ? modelo.agencias.length > 1 : modelo.agencias.some((a) => a.id === actual))) return actual;
  return modelo.agencias.length > 1 ? CONSOLIDADO : modelo.agencias[0]?.id ?? CONSOLIDADO;
}

export type Periodo = { tipo: "acumulado" | "mes"; mes: number };

export function mesesDe(p: Periodo): number[] {
  return p.tipo === "mes" ? [p.mes] : Array.from({ length: p.mes }, (_, i) => i + 1);
}

export function etiquetaPeriodo(p: Periodo): string {
  return p.tipo === "mes" ? MESES[p.mes - 1] : p.mes === 1 ? "Enero" : `Enero – ${MESES[p.mes - 1]}`;
}

export function SelectorPeriodo({ valor, onChange, cargados }: { valor: Periodo; onChange: (p: Periodo) => void; cargados: number[] }) {
  return (
    <div className="flex items-center gap-2">
      <Select value={valor.tipo} onValueChange={(t) => onChange({ ...valor, tipo: t as Periodo["tipo"] })}>
        <SelectTrigger className="h-9 w-[175px]" aria-label="Tipo de período">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="acumulado">Acumulado hasta</SelectItem>
          <SelectItem value="mes">Solo el mes</SelectItem>
        </SelectContent>
      </Select>
      <Select value={String(valor.mes)} onValueChange={(m) => onChange({ ...valor, mes: Number(m) })}>
        <SelectTrigger className="h-9 w-[150px]" aria-label="Mes">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {MESES.map((m, i) => (
            <SelectItem key={m} value={String(i + 1)}>
              {m} {cargados.includes(i + 1) ? "✓" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function Dif({ v, invertir = false }: { v: number; invertir?: boolean }) {
  // Para gastos un valor positivo (gasto mayor) es malo; para ingresos, bueno.
  const bueno = invertir ? v <= 0 : v >= 0;
  if (Math.abs(v) < 0.005) return <span className="text-muted-foreground">—</span>;
  return <span className={bueno ? "text-success" : "text-destructive"}>{v > 0 ? "+" : ""}{fmt(v)}</span>;
}
