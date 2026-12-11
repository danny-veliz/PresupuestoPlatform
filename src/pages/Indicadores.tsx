import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Info } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Aviso, Cargando, Encabezado, ErrorCarga, Kpi, SelectorAmbito, SelectorPeriodo, ambitoInicial, etiquetaPeriodo, mesesDe, type Periodo,
} from "@/components/comunes";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { useModelo } from "@/hooks/useDatos";
import { fmtPct, fmt } from "@/lib/formato";
import { CONSOLIDADO, type Indicadores as Ind } from "@/lib/presupuesto";
import { cn } from "@/lib/utils";

// Cascada de resultados del catálogo SEPS: cada margen parte del anterior.
const CASCADA: { k: keyof Ind; t: string; signo?: "+" | "−"; total?: boolean }[] = [
  { k: "ingFin", t: "Intereses y descuentos ganados (5.1)", signo: "+" },
  { k: "gasFin", t: "Intereses causados (4.1)", signo: "−" },
  { k: "mni", t: "Margen neto de intereses", total: true },
  { k: "servicios", t: "Comisiones e ingresos por servicios, neto (5.2 a 5.4 − 4.2 − 4.3)", signo: "+" },
  { k: "mbf", t: "Margen bruto financiero", total: true },
  { k: "provisiones", t: "Provisiones (4.4)", signo: "−" },
  { k: "mnf", t: "Margen neto financiero", total: true },
  { k: "operacion", t: "Gastos de operación (4.5)", signo: "−" },
  { k: "mi", t: "Margen de intermediación", total: true },
  { k: "otrosOper", t: "Otros ingresos operacionales, neto (5.5 − 4.6)", signo: "+" },
  { k: "mo", t: "Margen operacional", total: true },
  { k: "otrosNoOper", t: "Otros ingresos y pérdidas, neto (5.6 − 4.7)", signo: "+" },
  { k: "gai", t: "Ganancia antes de impuestos", total: true },
  { k: "impuestos", t: "Impuestos y participación a empleados (4.8)", signo: "−" },
  { k: "ganancia", t: "Ganancia del ejercicio", total: true },
];

const RATIOS: { k: keyof Ind; t: string; ayuda: string; menorEsMejor?: boolean }[] = [
  { k: "eficiencia", t: "Eficiencia operativa", ayuda: "Gastos de operación / margen neto financiero. Mientras más bajo, mejor.", menorEsMejor: true },
  { k: "pctMni", t: "Margen neto de intereses", ayuda: "Lo que queda de cada dólar de intereses ganados después de pagar intereses." },
  { k: "costoRiesgo", t: "Costo de riesgo", ayuda: "Provisiones / margen bruto financiero.", menorEsMejor: true },
  { k: "margenFinanciero", t: "Margen financiero", ayuda: "Margen neto financiero / ingresos totales." },
  { k: "margenUtilidad", t: "Margen de utilidad", ayuda: "Ganancia / ingresos totales." },
  { k: "personalIngresos", t: "Gasto de personal / ingresos", ayuda: "Peso de la nómina (4.5.01) sobre los ingresos.", menorEsMejor: true },
  { k: "costoFondeoIngresos", t: "Costo de fondeo", ayuda: "Intereses pagados / intereses ganados.", menorEsMejor: true },
  { k: "roa", t: "ROA (anualizado)", ayuda: "Ganancia anualizada / activos promedio (parámetro de Gerencia)." },
  { k: "roe", t: "ROE (anualizado)", ayuda: "Ganancia anualizada / patrimonio promedio (parámetro de Gerencia)." },
];

export default function Indicadores() {
  const { anio } = useEjercicio();
  const { data, isLoading, error } = useModelo(anio);
  const [params, setParams] = useSearchParams();
  const [periodoSel, setPeriodo] = useState<Periodo | null>(null);
  if (isLoading) return <Cargando />;
  if (error) return <ErrorCarga error={error} />;
  if (!data) return null;
  const M = data.modelo;
  const ambito = ambitoInicial(M, params.get("ambito"));
  const cargados = M.mesesCargados(ambito);
  const hayReal = cargados.length > 0;
  const periodo: Periodo = periodoSel ?? { tipo: "acumulado", mes: cargados[cargados.length - 1] ?? 12 };
  const meses = mesesDe(periodo);
  const anual = M.indicadores(ambito);
  const comp = M.indicadores(ambito, meses, "vigente", true);
  const real = M.indicadores(ambito, meses, "real");

  return (
    <div className="space-y-5">
      <Encabezado titulo="Indicadores financieros" descripcion="Márgenes en cascada del catálogo de la SEPS y razones de eficiencia, calculados con el presupuesto y con lo real.">
        <SelectorAmbito modelo={M} valor={ambito} onChange={(v) => setParams({ ambito: v }, { replace: true })} />
      </Encabezado>

      <div className="flex flex-wrap items-center gap-3">
        {hayReal && <SelectorPeriodo valor={periodo} onChange={setPeriodo} cargados={cargados} />}
        {!hayReal && <Aviso>Sin reportes contables cargados: se muestran solo los indicadores del presupuesto anual.</Aviso>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi titulo="Margen neto financiero" valor={fmt(hayReal ? real.mnf : anual.mnf, 0)} detalle={hayReal ? `Presupuestado: ${fmt(comp.mnf, 0)}` : "Presupuesto anual"} />
        <Kpi titulo="Eficiencia operativa" valor={fmtPct(hayReal ? real.eficiencia : anual.eficiencia)}
          tono={(hayReal ? real.eficiencia ?? 0 : anual.eficiencia ?? 0) > 1 ? "mal" : "neutro"}
          detalle={hayReal ? `Presupuestada: ${fmtPct(comp.eficiencia)}` : "Gasto operativo / MNF"} />
        <Kpi titulo="Ganancia" valor={fmt(hayReal ? real.ganancia : anual.ganancia, 0)} tono={(hayReal ? real.ganancia : anual.ganancia) >= 0 ? "bien" : "mal"}
          detalle={hayReal ? `Presupuestada: ${fmt(comp.ganancia, 0)}` : "Presupuesto anual"} />
        <Kpi titulo="ROA anualizado" valor={fmtPct(hayReal ? real.roa : anual.roa, 2)} detalle={M.parametros.activos_promedio ? "Sobre activos promedio" : "Define los activos en Parámetros"} />
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="font-display text-lg">Cascada de resultados · {M.nombreAgencia(ambito)}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-xs uppercase text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 text-left font-semibold">Concepto</th>
                <th className="py-2 text-right font-semibold">Presupuesto anual</th>
                {hayReal && <th className="py-2 text-right font-semibold">Presupuesto {etiquetaPeriodo(periodo)}</th>}
                {hayReal && <th className="py-2 text-right font-semibold">Real {etiquetaPeriodo(periodo)}</th>}
                {hayReal && <th className="py-2 text-right font-semibold">Cumplimiento</th>}
              </tr>
            </thead>
            <tbody>
              {CASCADA.map((f) => {
                const p = comp[f.k] as number;
                const r = real[f.k] as number;
                return (
                  <tr key={f.k} className={cn("border-b", f.total && "bg-accent/60 font-semibold")}>
                    <td className="py-1.5 pr-3">{f.signo && <span className="mr-2 inline-block w-3 text-muted-foreground">{f.signo}</span>}{f.t}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmt(anual[f.k] as number)}</td>
                    {hayReal && <td className="py-1.5 text-right tabular-nums">{fmt(p)}</td>}
                    {hayReal && <td className="py-1.5 text-right tabular-nums">{fmt(r)}</td>}
                    {hayReal && <td className="py-1.5 text-right tabular-nums text-muted-foreground">{p > 0.005 && r >= 0 ? fmtPct(r / p) : "—"}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {ambito === CONSOLIDADO && hayReal && <p className="mt-2 text-xs text-muted-foreground">En consolidado, el presupuesto del período suma solo los meses que cada agencia ya cargó.</p>}
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {RATIOS.map((x) => {
          const p = (hayReal ? comp[x.k] : anual[x.k]) as number | null;
          const r = hayReal ? (real[x.k] as number | null) : null;
          const mejor = r !== null && p !== null ? (x.menorEsMejor ? r <= p : r >= p) : null;
          return (
            <Card key={x.k} className="shadow-xs">
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{x.t}</p>
                  <span title={x.ayuda}><Info className="h-4 w-4 text-muted-foreground" /></span>
                </div>
                <div className="mt-2 flex items-end gap-4">
                  {hayReal && (
                    <div>
                      <p className="text-xs text-muted-foreground">Real</p>
                      <p className={cn("font-display text-2xl font-bold", mejor === null ? "" : mejor ? "text-success" : "text-destructive")}>{fmtPct(r, 1)}</p>
                    </div>
                  )}
                  <div>
                    <p className="text-xs text-muted-foreground">Presupuesto</p>
                    <p className={cn("font-display", hayReal ? "text-lg text-muted-foreground" : "text-2xl font-bold")}>{fmtPct(p, 1)}</p>
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{x.ayuda}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
