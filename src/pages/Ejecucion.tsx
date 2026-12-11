import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, Search, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Aviso, Cargando, Encabezado, ErrorCarga, Kpi, SelectorAmbito, SelectorPeriodo, SemaforoBadge, Vacio, ambitoInicial,
  etiquetaPeriodo, mesesDe, type Periodo,
} from "@/components/comunes";
import { TablaCuentas, type Columna } from "@/components/TablaCuentas";
import { useAuth } from "@/contexts/AuthContext";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { useModelo } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { exportarExcel } from "@/lib/excel";
import { MESES, fmt, fmtPctSigno, valorRelativo } from "@/lib/formato";
import { CONSOLIDADO, type ModeloPresupuesto } from "@/lib/presupuesto";
import { cn } from "@/lib/utils";

export default function Ejecucion() {
  const { anio } = useEjercicio();
  const { data, isLoading, error } = useModelo(anio);
  const { puedeCargar } = useAuth();
  const [params, setParams] = useSearchParams();
  const [periodoSel, setPeriodo] = useState<Periodo | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [soloAlertas, setSoloAlertas] = useState(false);

  const M = data?.modelo;
  const ambito = M ? ambitoInicial(M, params.get("ambito")) : CONSOLIDADO;
  const cargados = M ? M.mesesCargados(ambito) : [];
  const periodo: Periodo = periodoSel ?? { tipo: "acumulado", mes: cargados[cargados.length - 1] ?? 1 };
  const meses = mesesDe(periodo);
  const mesesConDatos = meses.filter((m) => cargados.includes(m));

  const columnas = useMemo<Columna[]>(() => (M ? columnasEjecucion(M, ambito, meses) : []), [M, ambito, meses.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading) return <Cargando />;
  if (error) return <ErrorCarga error={error} />;
  if (!M) return null;

  const real = M.totales(ambito, meses, "real");
  const pres = M.totalesComparables(ambito, meses);
  const noPres = M.noPresupuestadas(ambito, meses);
  const codigos = M.cuentasDe(ambito).filter((c) => {
    if (!soloAlertas) return true;
    const p = M.valorComparable(c, ambito, meses);
    const r = M.valor(c, ambito, meses, "real");
    return M.estado(c, p, r).nivel >= 2;
  });
  const pendientes = ambito === CONSOLIDADO
    ? M.agencias.filter((a) => meses.some((m) => !M.tieneCarga(a.id, m) && cargados.includes(m))).map((a) => a.nombre)
    : [];

  // "Balance" del mes, como lo arman los jefes de agencia: el mes y lo acumulado
  // del año lado a lado, con el presupuesto ya puesto (antes se llenaba a mano).
  const exportar = async () => {
    const m = periodo.mes;
    const delMes = [m];
    const alCorte = Array.from({ length: m }, (_, i) => i + 1);
    // Valor relativo en puntos porcentuales: 116 % de ejecución sale 16,00.
    const pct = (r: number, p: number) => {
      const v = valorRelativo(r, p);
      return v === null ? null : Math.round(v * 10000) / 100;
    };
    const filas: (string | number | null)[][] = [
      [`Balance presupuestario ${anio} — ${M.nombreAgencia(ambito)} — ${MESES[m - 1]}`],
      [`Presupuesto vigente (con reformas) frente a lo registrado por Contabilidad. Variación absoluta = ejecutado − presupuestado. % Valor relativo = (ejecutado / presupuestado − 1) × 100.`],
      [],
      ["", "", `${MESES[m - 1].toUpperCase()}`, "", "", "", `ACUMULADO ENERO – ${MESES[m - 1].toUpperCase()}`, "", "", "", ""],
      ["Código", "Cuenta", "Presupuestado", "Ejecutado", "Variación absoluta", "% Valor relativo", "Presupuestado", "Ejecutado", "Variación absoluta", "% Valor relativo", "Estado acumulado"],
    ];
    // Los grupos "solo total" (p. ej. 5.1.03.15) salen en una sola línea.
    for (const { codigo: c, hojas } of M.resumir(M.cuentasDe(ambito))) {
      const sumar = (f: (h: string) => number) => hojas.reduce((s, h) => s + f(h), 0);
      const pm = sumar((h) => M.valorComparable(h, ambito, delMes));
      const rm = sumar((h) => M.valor(h, ambito, delMes, "real"));
      const pa = sumar((h) => M.valorComparable(h, ambito, alCorte));
      const ra = sumar((h) => M.valor(h, ambito, alCorte, "real"));
      filas.push([c, M.nombreCuenta(c), pm, rm, rm - pm, pct(rm, pm), pa, ra, ra - pa, pct(ra, pa), M.estado(c, pa, ra).texto]);
    }
    const npMes = new Map(M.noPresupuestadas(ambito, delMes).map((x) => [x.codigo, x.valor]));
    for (const x of M.noPresupuestadas(ambito, alCorte)) {
      const vm = npMes.get(x.codigo) ?? 0;
      filas.push([x.codigo, x.nombre, 0, vm, vm, null, 0, x.valor, x.valor, null, "No presupuestada"]);
    }
    const tm = { p: M.totalesComparables(ambito, delMes), r: M.totales(ambito, delMes, "real") };
    const ta = { p: M.totalesComparables(ambito, alCorte), r: M.totales(ambito, alCorte, "real") };
    filas.push([]);
    for (const [t, k] of [["INGRESOS", "ingresos"], ["GASTOS", "gastos"], ["UTILIDAD", "utilidad"]] as const) {
      filas.push(["", t, tm.p[k], tm.r[k], tm.r[k] - tm.p[k], pct(tm.r[k], tm.p[k]), ta.p[k], ta.r[k], ta.r[k] - ta.p[k], pct(ta.r[k], ta.p[k]), ""]);
    }
    await exportarExcel(`Balance_${anio}_${MESES[m - 1]}_${M.nombreAgencia(ambito).replace(/\s/g, "_")}.xlsx`, [
      { nombre: `Balance ${MESES[m - 1]}`, filas, anchos: [14, 42, 14, 14, 14, 9, 14, 14, 14, 9, 18] },
    ]);
    void supabase.rpc("registrar_evento_auditoria", { _accion: "exportar_ejecucion_excel", _detalle: { anio, ambito, periodo, formato: "balance" } });
    toast.success("Excel descargado");
  };

  return (
    <div className="space-y-5">
      <Encabezado titulo="Ejecución presupuestaria" descripcion="Lo real (según el reporte contable de cada mes) frente a lo presupuestado. Los gastos deben quedar dentro del presupuesto; los ingresos, alcanzarlo.">
        <SelectorAmbito modelo={M} valor={ambito} onChange={(v) => setParams({ ambito: v }, { replace: true })} />
      </Encabezado>

      {cargados.length === 0 ? (
        <Vacio icono={Upload} titulo={`Todavía no hay reportes contables de ${anio}`}>
          {puedeCargar ? (
            <>Carga el reporte del primer mes para empezar a comparar. <Button asChild variant="link" className="h-auto p-0"><Link to="/cargar">Cargar reporte</Link></Button></>
          ) : (
            "Contabilidad carga el reporte de cada mes; cuando lo haga, aquí verás la comparación."
          )}
        </Vacio>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <SelectorPeriodo valor={periodo} onChange={setPeriodo} cargados={cargados} />
            <div className="relative w-full max-w-xs">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar cuenta o código…" className="h-9 pl-8" />
            </div>
            <div className="flex items-center gap-2">
              <Switch id="alertas" checked={soloAlertas} onCheckedChange={setSoloAlertas} />
              <Label htmlFor="alertas" className="text-sm font-normal">Solo cuentas con alerta</Label>
            </div>
            <Button variant="outline" size="sm" className="ml-auto" onClick={exportar}><Download className="mr-1.5 h-4 w-4" /> Balance del mes (Excel)</Button>
          </div>

          {mesesConDatos.length < meses.length && (
            <Aviso tono="alerta">
              Sin reporte cargado para: {meses.filter((m) => !cargados.includes(m)).map((m) => MESES[m - 1]).join(", ")}. Esos meses no se comparan.
            </Aviso>
          )}
          {pendientes.length > 0 && (
            <Aviso>Agencias con meses pendientes: {pendientes.join(", ")}. El presupuesto se compara solo con los meses que cada agencia ya cargó.</Aviso>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi titulo="Ingresos reales" valor={fmt(real.ingresos, 0)} detalle={`${fmtPctSigno(valorRelativo(real.ingresos, pres.ingresos))} frente a ${fmt(pres.ingresos, 0)} presupuestado`}
              tono={M.estado("ingreso", pres.ingresos, real.ingresos).nivel === 3 ? "mal" : M.estado("ingreso", pres.ingresos, real.ingresos).nivel === 2 ? "alerta" : "bien"} />
            <Kpi titulo="Gastos reales" valor={fmt(real.gastos, 0)} detalle={`${fmtPctSigno(valorRelativo(real.gastos, pres.gastos))} frente a ${fmt(pres.gastos, 0)} presupuestado`}
              tono={M.estado("gasto", pres.gastos, real.gastos).nivel === 3 ? "mal" : M.estado("gasto", pres.gastos, real.gastos).nivel === 2 ? "alerta" : "bien"} />
            <Kpi titulo="Utilidad real" valor={fmt(real.utilidad, 0)} detalle={`Presupuestada: ${fmt(pres.utilidad, 0)}`} tono={real.utilidad >= pres.utilidad ? "bien" : "alerta"} />
            <Kpi titulo="Período" valor={etiquetaPeriodo(periodo)} detalle={`${mesesConDatos.length} mes${mesesConDatos.length === 1 ? "" : "es"} con datos · tolerancia ${M.parametros.tolerancia_pct}%`} />
          </div>

          <TablaCuentas modelo={M} codigos={codigos} columnas={columnas} busqueda={busqueda} />

          {noPres.length > 0 && (
            <Card className="border-warning/50">
              <CardHeader className="pb-2">
                <CardTitle className="font-display text-lg">Cuentas con movimiento que no están en el presupuesto</CardTitle>
                <p className="text-sm text-muted-foreground">Ya están sumadas en los totales. Si son gastos recurrentes, considera una reforma para presupuestarlas.</p>
              </CardHeader>
              <CardContent>
                <table className="w-full text-sm">
                  <tbody>
                    {noPres.map((x) => (
                      <tr key={x.codigo} className="border-b last:border-0">
                        <td className="py-1.5 pr-3 font-mono text-xs text-muted-foreground">{x.codigo}</td>
                        <td className="py-1.5">{x.nombre}</td>
                        <td className={cn("py-1.5 text-right tabular-nums", x.codigo[0] === "4" && "text-destructive")}>{fmt(x.valor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function columnasEjecucion(M: ModeloPresupuesto, ambito: string, meses: number[]): Columna[] {
  return [
    { id: "p", titulo: "Presupuestado", valor: (c) => M.valorComparable(c, ambito, meses) },
    { id: "r", titulo: "Ejecutado", valor: (c) => M.valor(c, ambito, meses, "real"), className: "font-semibold" },
    {
      id: "d", titulo: "Variación absoluta",
      derivar: (s, f) => {
        const d = (s.r ?? 0) - (s.p ?? 0);
        if (Math.abs(d) < 0.005) return <span className="text-muted-foreground">—</span>;
        const ingreso = f.nivel === "resultado" || f.seccion === "5";
        const bueno = ingreso ? d > 0 : d < 0;
        return <span className={bueno ? "text-success" : "text-destructive"}>{d > 0 ? "+" : ""}{fmt(d)}</span>;
      },
    },
    {
      id: "e", titulo: "% Valor relativo",
      // (ejecutado / presupuestado) − 1: +16 % = se pasó un 16 %, −15 % = faltó un 15 %.
      // Verde si es bueno (ingreso por encima, gasto por debajo), rojo si no.
      derivar: (s, f) => {
        const v = valorRelativo(s.r ?? 0, s.p ?? 0);
        if (v === null) return <span className="text-muted-foreground">—</span>;
        if (Math.abs(v) < 0.0005) return <span className="text-muted-foreground">0,0 %</span>;
        const ingreso = f.nivel === "resultado" || f.seccion === "5";
        const bueno = ingreso ? v > 0 : v < 0;
        return <span className={bueno ? "text-success" : "text-destructive"}>{fmtPctSigno(v)}</span>;
      },
    },
    {
      id: "s", titulo: "Estado", className: "text-left",
      derivar: (s, f) => <SemaforoBadge s={M.estado(f.nivel === "resultado" || f.seccion === "5" ? "ingreso" : "gasto", s.p ?? 0, s.r ?? 0)} />,
    },
  ];
}
