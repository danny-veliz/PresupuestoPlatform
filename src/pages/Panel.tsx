import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight, BarChart3, CheckCircle2, Coins, FileSpreadsheet, PiggyBank, Scale, TrendingDown, TrendingUp, Upload,
} from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Aviso, Cargando, Encabezado, ErrorCarga, Kpi, SelectorAmbito, SemaforoBadge, ambitoInicial,
} from "@/components/comunes";
import { useAuth } from "@/contexts/AuthContext";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { useModelo, usePersonal, useReformas } from "@/hooks/useDatos";
import { MESES, MESES_C, TODOS_MESES, fechaCorta, fmt, fmtCorto, fmtPct } from "@/lib/formato";
import { CONSOLIDADO, impactoLineas } from "@/lib/presupuesto";
import { cn } from "@/lib/utils";

export default function Panel() {
  const { anio } = useEjercicio();
  const { data, isLoading, error } = useModelo(anio);
  const reformas = useReformas(anio);
  const personal = usePersonal(anio);
  const { puedeCargar, puedeReformar, perfil } = useAuth();
  const [ambitoSel, setAmbito] = useState<string | null>(null);

  const vista = useMemo(() => {
    if (!data) return null;
    const M = data.modelo;
    const ambito = ambitoInicial(M, ambitoSel);
    const cargados = M.mesesCargados(ambito);
    const ultimo = M.ultimoMes(ambito);
    const mesesYtd = ultimo ? TODOS_MESES.slice(0, ultimo) : [];
    const anual = M.totales(ambito);
    const inicial = M.totales(ambito, TODOS_MESES, "inicial");
    const real = M.totales(ambito, mesesYtd, "real");
    const comp = M.totalesComparables(ambito, mesesYtd);
    const serieP = M.serieMensual(ambito);
    const serieR = M.serieMensual(ambito, "real");
    // En consolidado solo se grafica lo real de los meses que TODAS las agencias cargaron:
    // un mes a medias se vería como una caída que no existe.
    const completos = M.mesesCompletos(ambito);
    const grafico = TODOS_MESES.map((m) => ({
      mes: MESES_C[m - 1],
      "Ingresos presupuestados": serieP[m - 1].ingresos,
      "Gastos presupuestados": serieP[m - 1].gastos,
      "Ingresos reales": completos.includes(m) ? serieR[m - 1].ingresos : null,
      "Gastos reales": completos.includes(m) ? serieR[m - 1].gastos : null,
    }));
    // Cuentas de gasto que más se pasan en lo que va del año.
    const sobregiros = mesesYtd.length
      ? M.cuentasDe(ambito)
          .filter((c) => c[0] === "4")
          .map((c) => {
            const p = M.valorComparable(c, ambito, mesesYtd);
            const r = M.valor(c, ambito, mesesYtd, "real");
            return { c, p, r, d: r - p, s: M.estado(c, p, r) };
          })
          .filter((x) => x.s.nivel === 3)
          .sort((a, b) => b.d - a.d)
          .slice(0, 6)
      : [];
    return { M, ambito, cargados, ultimo, mesesYtd, anual, inicial, real, comp, grafico, sobregiros };
  }, [data, ambitoSel]);

  if (isLoading) return <Cargando />;
  if (error) return <ErrorCarga error={error} />;
  if (!vista) return null;
  const { M, ambito, cargados, ultimo, anual, inicial, real, comp, grafico, sobregiros } = vista;
  const ejecGasto = comp.gastos ? real.gastos / comp.gastos : null;
  const ejecIng = comp.ingresos ? real.ingresos / comp.ingresos : null;
  const ultimasReformas = (reformas.data ?? []).slice(0, 4);

  return (
    <div className="space-y-6">
      <Encabezado
        titulo={`Presupuesto ${anio}`}
        descripcion={
          M.agencias.length > 1
            ? "Presupuesto general consolidado de las agencias y su ejecución real según los reportes contables."
            : `Presupuesto de la agencia ${perfil?.agencia_id ? M.nombreAgencia(perfil.agencia_id) : ""} y su ejecución real.`
        }
      >
        <SelectorAmbito modelo={M} valor={ambito} onChange={setAmbito} />
      </Encabezado>

      {/* Lo que el usuario puede hacer ahora */}
      {(puedeCargar || puedeReformar) && (
        <div className="grid gap-3 sm:grid-cols-3">
          {puedeCargar && (
            <AccesoRapido to="/cargar" icono={Upload} titulo="Cargar reporte del mes"
              texto={ultimo ? `Último mes cargado: ${MESES[ultimo - 1]}` : "Aún no hay meses cargados"} />
          )}
          {puedeReformar && (
            <AccesoRapido to="/reformas/nueva" icono={Scale} titulo="Registrar una reforma" texto="Con el acta de aprobación adjunta" />
          )}
          <AccesoRapido to="/ejecucion" icono={BarChart3} titulo="Ver la ejecución" texto="Presupuesto vs. real, cuenta por cuenta" />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi titulo="Ingresos presupuestados" icono={TrendingUp} valor={fmt(anual.ingresos, 0)}
          detalle={Math.abs(anual.ingresos - inicial.ingresos) > 0.5 ? `Inicial ${fmt(inicial.ingresos, 0)} · con reformas` : "Presupuesto inicial aprobado"} />
        <Kpi titulo="Gastos presupuestados" icono={TrendingDown} valor={fmt(anual.gastos, 0)}
          detalle={Math.abs(anual.gastos - inicial.gastos) > 0.5 ? `Inicial ${fmt(inicial.gastos, 0)} · con reformas` : "Presupuesto inicial aprobado"} />
        <Kpi titulo="Utilidad presupuestada" icono={PiggyBank} valor={fmt(anual.utilidad, 0)}
          tono={anual.utilidad >= 0 ? "bien" : "mal"} detalle={`Margen ${fmtPct(anual.margen)}`} />
        <Kpi titulo={ultimo ? `Utilidad real a ${MESES[ultimo - 1].toLowerCase()}` : "Utilidad real"} icono={Coins}
          valor={ultimo ? fmt(real.utilidad, 0) : "—"}
          tono={!ultimo ? "neutro" : real.utilidad >= comp.utilidad ? "bien" : "alerta"}
          detalle={ultimo ? `Presupuestada al mismo corte: ${fmt(comp.utilidad, 0)}` : "Carga el primer reporte contable"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="font-display text-lg">Mes a mes: presupuesto y real</CardTitle>
          </CardHeader>
          <CardContent className="h-[300px] pl-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={grafico} margin={{ top: 5, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="mes" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={fmtCorto} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} width={68} />
                <Tooltip formatter={(v: number) => fmt(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Ingresos presupuestados" fill="hsl(var(--chart-3))" radius={[3, 3, 0, 0]} />
                <Bar dataKey="Gastos presupuestados" fill="hsl(var(--warning) / 0.3)" radius={[3, 3, 0, 0]} />
                <Line dataKey="Ingresos reales" stroke="hsl(var(--primary))" strokeWidth={2.5} dot={{ r: 3 }} connectNulls={false} />
                <Line dataKey="Gastos reales" stroke="hsl(var(--warning))" strokeWidth={2.5} dot={{ r: 3 }} connectNulls={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="font-display text-lg">Ejecución {ultimo ? `a ${MESES[ultimo - 1].toLowerCase()}` : ""}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {!ultimo ? (
              <p className="text-sm text-muted-foreground">Cuando Contabilidad cargue el reporte de enero, aquí verás cuánto se lleva gastado e ingresado frente a lo presupuestado.</p>
            ) : (
              <>
                <BarraEjecucion titulo="Ingresos" real={real.ingresos} presupuesto={comp.ingresos} e={ejecIng} ingreso />
                <BarraEjecucion titulo="Gastos" real={real.gastos} presupuesto={comp.gastos} e={ejecGasto} />
                {ambito === CONSOLIDADO && M.mesesCompletos(CONSOLIDADO).length !== cargados.length && (
                  <p className="text-xs text-muted-foreground">Hay agencias con meses pendientes: se compara solo contra el presupuesto de los meses cargados de cada una.</p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {M.agencias.length > 1 && (
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="font-display text-lg">Por agencia</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              {M.agencias.map((a) => {
                const t = M.totales(a.id);
                const u = M.ultimoMes(a.id);
                const ms = u ? TODOS_MESES.slice(0, u) : [];
                const r = M.totales(a.id, ms, "real");
                const p = M.totalesComparables(a.id, ms);
                const per = personal.data?.resumen.find((x) => x.agencia_id === a.id);
                return (
                  <button key={a.id} onClick={() => setAmbito(a.id)}
                    className={cn("rounded-lg border p-3 text-left transition hover:border-primary hover:shadow-sm", ambito === a.id && "border-primary ring-1 ring-primary")}>
                    <div className="mb-2 flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: a.color }} />
                      <span className="font-display text-lg font-bold">{a.nombre}</span>
                    </div>
                    <dl className="grid grid-cols-2 gap-y-1 text-xs">
                      <dt className="text-muted-foreground">Ingresos</dt><dd className="text-right tabular-nums">{fmt(t.ingresos, 0)}</dd>
                      <dt className="text-muted-foreground">Gastos</dt><dd className="text-right tabular-nums">{fmt(t.gastos, 0)}</dd>
                      <dt className="text-muted-foreground">Utilidad</dt>
                      <dd className={cn("text-right font-semibold tabular-nums", t.utilidad < 0 && "text-destructive")}>{fmt(t.utilidad, 0)}</dd>
                      <dt className="text-muted-foreground">Real a la fecha</dt>
                      <dd className="text-right tabular-nums">{u ? fmt(r.utilidad, 0) : "—"}</dd>
                      {per && (
                        <>
                          <dt className="mt-1 border-t pt-1 text-muted-foreground">Colaboradores</dt>
                          <dd className="mt-1 border-t pt-1 text-right tabular-nums">{per.colaboradores}</dd>
                          <dt className="text-muted-foreground">Costo personal</dt>
                          <dd className="text-right tabular-nums">{fmt(per.costo_anual, 0)}</dd>
                        </>
                      )}
                    </dl>
                    {u && <div className="mt-2"><SemaforoBadge s={M.estado("gasto", p.gastos, r.gastos)} /></div>}
                  </button>
                );
              })}
            </CardContent>
          </Card>
        )}

        <Card className={M.agencias.length > 1 ? "" : "lg:col-span-3"}>
          <CardHeader className="pb-2">
            <CardTitle className="font-display text-lg">Reportes cargados</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr>
                    <th />
                    {MESES_C.map((m) => <th key={m} className="px-0.5 pb-1 font-medium text-muted-foreground">{m[0]}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {M.agencias.map((a) => (
                    <tr key={a.id}>
                      <td className="pr-2 font-medium">{a.nombre}</td>
                      {TODOS_MESES.map((m) => (
                        <td key={m} className="px-0.5 py-0.5">
                          <div title={`${a.nombre} · ${MESES[m - 1]}`}
                            className={cn("mx-auto h-5 w-5 rounded", M.tieneCarga(a.id, m) ? "bg-success" : "bg-muted")} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 className="h-3 w-3 text-success" /> Verde: mes con reporte contable cargado</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <CardTitle className="font-display text-lg">Cuentas que se pasan del presupuesto</CardTitle>
            <Button asChild variant="ghost" size="sm"><Link to="/ejecucion">Ver todo <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link></Button>
          </CardHeader>
          <CardContent>
            {!ultimo ? (
              <p className="text-sm text-muted-foreground">Sin ejecución cargada todavía.</p>
            ) : sobregiros.length === 0 ? (
              <Aviso tono="bien">Ninguna cuenta de gasto supera la tolerancia del {M.parametros.tolerancia_pct}% en lo que va del año.</Aviso>
            ) : (
              <ul className="divide-y text-sm">
                {sobregiros.map((x) => (
                  <li key={x.c} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{M.nombreCuenta(x.c)}</p>
                      <p className="font-mono text-xs text-muted-foreground">{x.c}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold tabular-nums text-destructive">+{fmt(x.d)}</p>
                      <p className="text-xs text-muted-foreground">{x.p ? fmtPct(x.r / x.p, 0) : "Sin presupuesto"}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <CardTitle className="font-display text-lg">Últimas reformas</CardTitle>
            <Button asChild variant="ghost" size="sm"><Link to="/reformas">Ver todas <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link></Button>
          </CardHeader>
          <CardContent>
            {ultimasReformas.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><FileSpreadsheet className="h-4 w-4" /> El presupuesto se mantiene como fue aprobado: no hay reformas.</p>
            ) : (
              <ul className="divide-y text-sm">
                {ultimasReformas.map((r) => {
                  const imp = impactoLineas(r.lineas);
                  return (
                    <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className={cn("truncate font-medium", r.estado === "anulada" && "line-through opacity-60")}>N.º {r.numero} · {r.descripcion}</p>
                        <p className="text-xs text-muted-foreground">Acta {r.acta_numero} · {fechaCorta(r.acta_fecha)}</p>
                      </div>
                      <span className={cn("whitespace-nowrap text-xs tabular-nums", imp.utilidad < 0 ? "text-destructive" : "text-success")}>
                        Utilidad {imp.utilidad >= 0 ? "+" : ""}{fmt(imp.utilidad, 0)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function AccesoRapido({ to, icono: Icono, titulo, texto }: { to: string; icono: typeof Upload; titulo: string; texto: string }) {
  return (
    <Link to={to} className="group flex items-center gap-3 rounded-lg border bg-card p-3 shadow-xs transition hover:border-primary hover:shadow-sm">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent text-primary"><Icono className="h-5 w-5" /></span>
      <span className="min-w-0">
        <span className="block font-semibold">{titulo}</span>
        <span className="block truncate text-xs text-muted-foreground">{texto}</span>
      </span>
      <ArrowRight className="ml-auto h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
    </Link>
  );
}

function BarraEjecucion({ titulo, real, presupuesto, e, ingreso = false }: { titulo: string; real: number; presupuesto: number; e: number | null; ingreso?: boolean }) {
  const pct = e === null ? 0 : Math.min(100, e * 100);
  const bien = e === null ? true : ingreso ? e >= 1 : e <= 1;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-sm font-medium">{titulo}</span>
        <span className={cn("font-display text-xl font-bold", bien ? "text-success" : "text-destructive")}>{fmtPct(e, 1)}</span>
      </div>
      <Progress value={pct} className="h-2" />
      <p className="mt-1 text-xs text-muted-foreground">Real {fmt(real, 0)} de {fmt(presupuesto, 0)} presupuestado</p>
    </div>
  );
}
