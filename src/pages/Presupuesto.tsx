import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, Scale, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Cargando, Encabezado, ErrorCarga, Kpi, SelectorAmbito, ambitoInicial } from "@/components/comunes";
import { BotonEditar, EditarCuenta, EstadoPresupuesto, HistorialEdiciones } from "@/components/Elaboracion";
import { TablaCuentas, type Columna } from "@/components/TablaCuentas";
import { useAuth } from "@/contexts/AuthContext";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { useModelo } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { descargarPresupuestoExcel } from "@/lib/excelPresupuesto";
import { MESES_C, TODOS_MESES, fmt, fmtPct } from "@/lib/formato";
import { CONSOLIDADO, type ModeloPresupuesto } from "@/lib/presupuesto";
import { cn } from "@/lib/utils";

type Vista = "anual" | "mensual" | "agencias";

const ESTADO_EJERCICIO: Record<string, string> = { borrador: "En elaboración", aprobado: "Aprobado", cerrado: "Cerrado" };

export default function Presupuesto() {
  const { anio, ejercicio } = useEjercicio();
  const { data, isLoading, error } = useModelo(anio);
  const { puedeReformar } = useAuth();
  const [params, setParams] = useSearchParams();
  const [vistaSel, setVista] = useState<Vista>("anual");
  const [busqueda, setBusqueda] = useState("");
  const [sinUso, setSinUso] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);

  const M = data?.modelo;
  const ambito = M ? ambitoInicial(M, params.get("ambito")) : CONSOLIDADO;
  const vista: Vista = vistaSel === "agencias" && ambito !== CONSOLIDADO ? "anual" : vistaSel;

  const columnas = useMemo<Columna[]>(() => (M ? columnasDe(M, ambito, vista, anio ?? 0) : []), [M, ambito, vista, anio]);

  if (isLoading) return <Cargando />;
  if (error) return <ErrorCarga error={error} />;
  if (!M) return null;

  const codigos = M.cuentasDe(ambito, sinUso);
  const t = M.totales(ambito);
  const ini = M.totales(ambito, TODOS_MESES, "inicial");
  const reformado = Math.abs(t.utilidad - ini.utilidad) > 0.005 || Math.abs(t.gastos - ini.gastos) > 0.005;
  const sinUsar = M.hojas.length - M.cuentasDe(ambito).length;
  const enElaboracion = ejercicio?.estado === "borrador";
  const fijado = ejercicio?.estado === "aprobado";
  const puedeEditar = enElaboracion && puedeReformar && ambito !== CONSOLIDADO;

  const exportar = async () => {
    try {
      await descargarPresupuestoExcel({ modelo: M, ambito, anio: anio ?? 0, estado: ESTADO_EJERCICIO[ejercicio?.estado ?? ""] });
      void supabase.rpc("registrar_evento_auditoria", { _accion: "exportar_presupuesto_excel", _detalle: { anio, ambito } });
      toast.success("Excel descargado");
    } catch (e) {
      toast.error(`No se pudo generar el Excel: ${e instanceof Error ? e.message : e}`);
    }
  };

  return (
    <div className="space-y-5">
      <Encabezado
        titulo={ambito === CONSOLIDADO ? "Presupuesto general" : `Presupuesto ${M.nombreAgencia(ambito)}`}
        descripcion={
          ambito === CONSOLIDADO
            ? enElaboracion
              ? "Suma de los presupuestos de las agencias. Para editar, elige una agencia."
              : "Suma de los presupuestos de las agencias. Cambia solo cuando Gerencia aplica una reforma a alguna agencia."
            : enElaboracion && puedeReformar
              ? "Cada fila es una cuenta contable. Con el lápiz editas sus 12 meses. Para dar valor a una cuenta que la agencia no usa, activa “Mostrar cuentas sin uso”."
              : "Cada fila es una cuenta contable. Solo se muestran las cuentas que la agencia usa."
        }
      >
        <SelectorAmbito modelo={M} valor={ambito} onChange={(v) => setParams({ ambito: v }, { replace: true })} />
      </Encabezado>

      {ejercicio && <EstadoPresupuesto ejercicio={ejercicio} esGerencia={puedeReformar} />}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi titulo="Ingresos" valor={fmt(t.ingresos, 0)} detalle={enElaboracion ? "En elaboración" : reformado ? `Inicial ${fmt(ini.ingresos, 0)}` : "Sin reformas"} />
        <Kpi titulo="Gastos" valor={fmt(t.gastos, 0)} detalle={enElaboracion ? "En elaboración" : reformado ? `Inicial ${fmt(ini.gastos, 0)}` : "Sin reformas"} />
        <Kpi titulo="Utilidad" valor={fmt(t.utilidad, 0)} tono={t.utilidad >= 0 ? "bien" : "mal"} detalle={`Margen ${fmtPct(t.margen)}`} />
        <Kpi titulo="Cuentas en uso" valor={M.cuentasDe(ambito).length} detalle={`${sinUsar} del catálogo sin presupuesto`} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={vista} onValueChange={(v) => setVista(v as Vista)}>
          <TabsList>
            <TabsTrigger value="anual">Resumen anual</TabsTrigger>
            <TabsTrigger value="mensual">Mes a mes</TabsTrigger>
            {ambito === CONSOLIDADO && <TabsTrigger value="agencias">Por agencia</TabsTrigger>}
          </TabsList>
        </Tabs>
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar cuenta o código…" className="h-9 pl-8" />
        </div>
        <div className="flex items-center gap-2">
          <Switch id="sin-uso" checked={sinUso} onCheckedChange={setSinUso} />
          <Label htmlFor="sin-uso" className="text-sm font-normal">Mostrar cuentas sin uso</Label>
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={exportar}><Download className="mr-1.5 h-4 w-4" /> Excel</Button>
          {puedeReformar && fijado && (
            <Button size="sm" asChild>
              <Link to={`/reformas/nueva${ambito !== CONSOLIDADO ? `?agencia=${ambito}` : ""}`}><Scale className="mr-1.5 h-4 w-4" /> Nueva reforma</Link>
            </Button>
          )}
        </div>
      </div>

      <TablaCuentas
        modelo={M}
        codigos={codigos}
        columnas={columnas}
        busqueda={busqueda}
        claseCuenta={(c) => (!M.enUso(c, ambito) ? "text-muted-foreground/70" : undefined)}
        accionCuenta={
          puedeEditar
            ? (c) => <BotonEditar codigo={c} onClick={() => setEditando(c)} />
            : puedeReformar && fijado && ambito !== CONSOLIDADO
            ? (c) => (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button asChild variant="ghost" size="icon" className="h-7 w-7">
                      <Link to={`/reformas/nueva?agencia=${ambito}&cuenta=${c}`} aria-label={`Reformar ${c}`}><Scale className="h-3.5 w-3.5" /></Link>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Reformar esta cuenta</TooltipContent>
                </Tooltip>
              )
            : undefined
        }
      />

      {anio && <HistorialEdiciones M={M} anio={anio} ambito={ambito} />}
      {editando && anio && <EditarCuenta M={M} anio={anio} agencia={ambito} codigo={editando} onClose={() => setEditando(null)} />}
    </div>
  );
}

function columnasDe(M: ModeloPresupuesto, ambito: string, vista: Vista, anio: number): Columna[] {
  if (vista === "mensual") {
    return [
      ...TODOS_MESES.map((m) => ({
        id: `m${m}`,
        titulo: MESES_C[m - 1],
        valor: (c: string) => M.valor(c, ambito, [m]),
        formato: (v: number) => fmt(v, 0),
      })),
      { id: "total", titulo: "Total", valor: (c: string) => M.valor(c, ambito), className: "font-semibold bg-accent/40" },
    ];
  }
  if (vista === "agencias") {
    return [
      ...M.agencias.map((a) => ({
        id: a.id,
        titulo: (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: a.color }} />{a.nombre}
          </span>
        ),
        valor: (c: string) => M.valor(c, a.id),
      })),
      { id: "total", titulo: "Total", valor: (c: string) => M.valor(c, CONSOLIDADO), className: "font-semibold bg-accent/40" },
    ];
  }
  const ref = (c: string) => M.ags(ambito).reduce((s, a) => s + M.referencia(c, a).totalAnterior, 0);
  const cols: Columna[] = [
    { id: "anterior", titulo: `${anio - 1} real+proy.`, valor: ref, className: "text-muted-foreground" },
    { id: "inicial", titulo: "Inicial", valor: (c) => M.valor(c, ambito, TODOS_MESES, "inicial") },
    {
      id: "reformas", titulo: "Reformas",
      valor: (c) => M.valor(c, ambito) - M.valor(c, ambito, TODOS_MESES, "inicial"),
      formato: (v) => (Math.abs(v) < 0.005 ? <span className="text-muted-foreground">—</span> : <span className={cn(v > 0 ? "text-primary" : "text-warning")}>{v > 0 ? "+" : ""}{fmt(v)}</span>),
    },
    { id: "vigente", titulo: "Vigente", valor: (c) => M.valor(c, ambito), className: "font-semibold bg-accent/40" },
    {
      id: "var", titulo: `Var. vs ${anio - 1}`,
      derivar: (s) => (s.anterior ? <span className="text-muted-foreground">{fmtPct(s.vigente / s.anterior - 1)}</span> : "—"),
    },
  ];
  return cols;
}

