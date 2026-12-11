import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, Lock, Pencil, Search, UserCog, UserPlus, Users, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Aviso, Cargando, Encabezado, ErrorCarga, Kpi, SelectorAmbito, ambitoInicial } from "@/components/comunes";
import { useAuth } from "@/contexts/AuthContext";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { mensajeError, useModelo, usePersonal, useRefrescar, type FilaColaborador } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { exportarExcel } from "@/lib/excel";
import { MESES, fmt, fmtN, fmtPct, normalizar, suma } from "@/lib/formato";
import { periodoColaborador } from "@/lib/personal";
import { CONSOLIDADO, type ModeloPresupuesto } from "@/lib/presupuesto";
import { cn } from "@/lib/utils";

type Datos = NonNullable<ReturnType<typeof usePersonal>["data"]>;

export default function Colaboradores() {
  const { anio } = useEjercicio();
  const modelo = useModelo(anio);
  const personal = usePersonal(anio);
  const [params, setParams] = useSearchParams();
  if (modelo.isLoading || personal.isLoading) return <Cargando />;
  if (modelo.error || personal.error) return <ErrorCarga error={modelo.error || personal.error} />;
  if (!modelo.data || !personal.data || !anio) return null;
  const M = modelo.data.modelo;
  if (!personal.data.parametros) {
    return <Aviso tono="alerta">El ejercicio {anio} todavía no tiene el presupuesto de personal cargado.</Aviso>;
  }
  const ambito = ambitoInicial(M, params.get("ambito"));
  return <Vista M={M} P={personal.data} anio={anio} ambito={ambito} setAmbito={(v) => setParams({ ambito: v }, { replace: true })} />;
}

function Vista({ M, P, anio, ambito, setAmbito }: { M: ModeloPresupuesto; P: Datos; anio: number; ambito: string; setAmbito: (v: string) => void }) {
  const { puedeReformar } = useAuth();
  const enElaboracion = useEjercicio().ejercicio?.estado === "borrador";
  const ags = M.ags(ambito);
  const resumen = P.resumen.filter((r) => ags.includes(r.agencia_id));
  const n = suma(resumen.map((r) => r.colaboradores));
  const vacantes = suma(resumen.map((r) => r.vacantes));
  const costoMes = suma(resumen.map((r) => r.costo_mensual));
  const costoAnio = suma(resumen.map((r) => r.costo_anual));
  const gastoPersonal = M.sumaPrefijo("4.5.01", ambito);
  const gastoTotal = M.totales(ambito).gastos;
  const veNombres = P.colaboradores.length > 0;
  const titulo = ambito === CONSOLIDADO ? "las tres agencias" : M.nombreAgencia(ambito);

  return (
    <div className="space-y-5">
      <Encabezado
        titulo="Colaboradores"
        descripcion={`Presupuesto de personal de ${titulo}: sueldo, comisiones, horas extras y cargas sociales de cada persona. Cada concepto alimenta su cuenta del grupo 4.5.01.`}
      >
        <SelectorAmbito modelo={M} valor={ambito} onChange={setAmbito} />
      </Encabezado>

      {puedeReformar && (
        <div className="flex flex-wrap gap-2">
          <Button asChild><Link to={`/colaboradores/cambio${ambito !== CONSOLIDADO ? `?agencia=${ambito}` : ""}`}><UserPlus className="mr-2 h-4 w-4" /> Registrar cambio de personal</Link></Button>
          <p className="self-center text-xs text-muted-foreground">
            {enElaboracion
              ? "Contratar, cambiar sueldos o dar de baja ajusta el presupuesto. Mientras está en elaboración no requiere acta."
              : "Contratar, cambiar sueldos o dar de baja ajusta el presupuesto y requiere acta."}
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi titulo="Colaboradores" valor={n} icono={Users} detalle={vacantes ? `${vacantes} puesto${vacantes === 1 ? "" : "s"} por contratar` : "Todos los puestos ocupados"} />
        <Kpi titulo="Costo mensual" valor={fmt(costoMes, 0)} icono={Wallet} detalle="Sueldos y cargas de un mes completo" />
        <Kpi titulo="Costo anual de la nómina" valor={fmt(costoAnio, 0)} detalle={`${fmtPct(gastoTotal ? costoAnio / gastoTotal : null)} del gasto total presupuestado`} />
        <Kpi titulo="Gasto de personal (4.5.01)" valor={fmt(gastoPersonal, 0)}
          detalle={`Incluye ${fmt(gastoPersonal - costoAnio, 0)} que no depende de cada persona (capacitación, uniformes, refrigerio…)`} />
      </div>

      {ambito === CONSOLIDADO && <ResumenAgencias M={M} P={P} />}

      {veNombres ? (
        <TablaColaboradores M={M} P={P} anio={anio} ambito={ambito} />
      ) : (
        <Aviso icono={Lock}>Tu rol ve el costo de personal solo en totales. Los nombres y sueldos los ven Gerencia, Auditoría y el jefe de cada agencia.</Aviso>
      )}

      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <Cuadre M={M} P={P} ambito={ambito} costoAnio={costoAnio} />
        <Parametros P={P} />
      </div>
    </div>
  );
}

function ResumenAgencias({ M, P }: { M: ModeloPresupuesto; P: Datos }) {
  const total = suma(P.resumen.map((r) => r.costo_anual));
  const filas = M.agencias.map((a) => ({ a, r: P.resumen.find((x) => x.agencia_id === a.id) }));
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="font-display text-lg">Resumen por agencia</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-xs uppercase text-muted-foreground">
              <th className="py-2 text-left font-medium">Agencia</th>
              <th className="py-2 text-right font-medium">Colaboradores</th>
              <th className="py-2 text-right font-medium">Por contratar</th>
              <th className="py-2 text-right font-medium">Costo mensual</th>
              <th className="py-2 text-right font-medium">Costo anual</th>
              <th className="w-48 py-2 pl-4 text-left font-medium">Participación</th>
            </tr>
          </thead>
          <tbody>
            {filas.map(({ a, r }) => (
              <tr key={a.id} className="border-b">
                <td className="py-2 font-medium"><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: a.color }} />{a.nombre}</td>
                <td className="py-2 text-right tabular-nums">{r?.colaboradores ?? 0}</td>
                <td className="py-2 text-right tabular-nums text-muted-foreground">{r?.vacantes || "—"}</td>
                <td className="py-2 text-right tabular-nums">{fmt(r?.costo_mensual ?? 0)}</td>
                <td className="py-2 text-right font-semibold tabular-nums">{fmt(r?.costo_anual ?? 0)}</td>
                <td className="py-2 pl-4">
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 rounded-full bg-muted"><div className="h-2 rounded-full" style={{ width: `${total ? ((r?.costo_anual ?? 0) / total) * 100 : 0}%`, background: a.color }} /></div>
                    <span className="w-12 text-right text-xs tabular-nums">{fmtPct(total ? (r?.costo_anual ?? 0) / total : null)}</span>
                  </div>
                </td>
              </tr>
            ))}
            <tr className="bg-accent/60 font-semibold">
              <td className="py-2">Total</td>
              <td className="py-2 text-right tabular-nums">{suma(P.resumen.map((r) => r.colaboradores))}</td>
              <td className="py-2 text-right tabular-nums">{suma(P.resumen.map((r) => r.vacantes)) || "—"}</td>
              <td className="py-2 text-right tabular-nums">{fmt(suma(P.resumen.map((r) => r.costo_mensual)))}</td>
              <td className="py-2 text-right tabular-nums">{fmt(total)}</td>
              <td className="py-2 pl-4 text-xs">100 %</td>
            </tr>
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

const COLUMNAS: { k: keyof FilaColaborador["calculo"] | "sueldo"; t: string; propio?: "comisiones" | "horas_extras" | "sueldo_basico" }[] = [
  { k: "sueldo", t: "Sueldo base" },
  { k: "comisiones", t: "Comisiones", propio: "comisiones" },
  { k: "horas_extras", t: "Horas extras", propio: "horas_extras" },
  { k: "base_imponible", t: "Base imponible" },
  { k: "aporte_patronal", t: "Aporte patronal" },
  { k: "fondo_reserva", t: "Fondo reserva" },
  { k: "decimo_tercero", t: "Décimo 3.º" },
  { k: "decimo_cuarto", t: "Décimo 4.º", propio: "sueldo_basico" },
  { k: "vacaciones", t: "Vacaciones" },
  { k: "secap", t: "SECAP-IECE" },
  { k: "total_mensual", t: "Total mensual" },
];

function TablaColaboradores({ M, P, anio, ambito }: { M: ModeloPresupuesto; P: Datos; anio: number; ambito: string }) {
  const { puedeReformar } = useAuth();
  const [q, setQ] = useState("");
  const [verBajas, setVerBajas] = useState(false);
  const [editar, setEditar] = useState<FilaColaborador | null>(null);
  const ags = M.ags(ambito);
  const lista = useMemo(() => {
    const t = normalizar(q);
    return P.colaboradores
      .filter((c) => ags.includes(c.agencia_id) && (verBajas || c.activo))
      .filter((c) => !t || normalizar(`${c.nombre} ${c.cargo}`).includes(t))
      .sort((a, b) => a.agencia_id.localeCompare(b.agencia_id) || a.nombre.localeCompare(b.nombre, "es"));
  }, [P.colaboradores, ags, q, verBajas]);
  const activos = lista.filter((c) => c.activo);
  const tot = (k: (typeof COLUMNAS)[number]["k"]) => suma(activos.map((c) => c.calculo[k]));
  const hayBajas = P.colaboradores.some((c) => !c.activo && ags.includes(c.agencia_id));

  const exportar = async () => {
    await exportarExcel(`Colaboradores_${anio}_${ambito}.xlsx`, [{
      nombre: "Colaboradores",
      filas: [
        ["Agencia", "Nombre", "Cargo", "Período", ...COLUMNAS.map((c) => c.t), "Meses", "Total anual"],
        ...lista.map((c) => [M.nombreAgencia(c.agencia_id), c.nombre, c.cargo, periodoColaborador(c, MESES),
          ...COLUMNAS.map((col) => c.calculo[col.k]), c.calculo.meses, c.calculo.total_anual]),
      ],
    }]);
    void supabase.rpc("registrar_evento_auditoria", { _accion: "exportar_presupuesto_excel", _detalle: { anio, hoja: "colaboradores", ambito } });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-2">
        <CardTitle className="font-display text-lg">Detalle por colaborador</CardTitle>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nombre o cargo…" className="h-9 w-60 pl-8" />
          </div>
          {hayBajas && (
            <label className="flex items-center gap-2 text-sm"><Switch checked={verBajas} onCheckedChange={setVerBajas} /> Ver dados de baja</label>
          )}
          <Button variant="outline" size="sm" onClick={exportar}><Download className="mr-1.5 h-4 w-4" /> Excel</Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full min-w-[1500px] text-sm">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b text-xs uppercase text-muted-foreground">
                <th className="sticky left-0 z-20 min-w-[300px] bg-card px-4 py-2 text-left font-medium">Colaborador</th>
                {ambito === CONSOLIDADO && <th className="px-2 py-2 text-left font-medium">Agencia</th>}
                {COLUMNAS.map((c) => <th key={c.k} className="px-2 py-2 text-right font-medium">{c.t}</th>)}
                <th className="px-2 py-2 text-right font-medium">Total año</th>
                {puedeReformar && <th className="px-2 py-2" />}
              </tr>
            </thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id} className={cn("border-b hover:bg-muted/40", !c.activo && "text-muted-foreground line-through")}>
                  <td className="sticky left-0 bg-card px-4 py-1.5">
                    <div className="flex items-center gap-2">
                      <span className="whitespace-nowrap font-medium">{c.nombre}</span>
                      {c.vacante && <Badge variant="outline" className="border-warning text-[10px] text-warning">Por contratar</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {c.cargo}
                      {(c.mes_ingreso !== 1 || c.mes_salida !== null || !c.activo) && <span className="ml-1 font-medium text-warning">· {periodoColaborador(c, MESES)}</span>}
                    </div>
                  </td>
                  {ambito === CONSOLIDADO && (
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: M.agencias.find((a) => a.id === c.agencia_id)?.color }} />
                      {M.nombreAgencia(c.agencia_id)}
                    </td>
                  )}
                  {COLUMNAS.map((col) => (
                    <td key={col.k} className={cn("px-2 py-1.5 text-right tabular-nums", col.k === "total_mensual" && "font-semibold")}>
                      {col.propio && c[col.propio] !== null ? (
                        <Tooltip>
                          <TooltipTrigger className="underline decoration-warning decoration-dotted underline-offset-4">{fmt(c.calculo[col.k])}</TooltipTrigger>
                          <TooltipContent>{col.propio === "sueldo_basico"
                            ? `Usa un sueldo básico propio de ${fmt(c.sueldo_basico)} (el del año es ${fmt(P.parametros!.sueldo_basico)})`
                            : "Valor propio: no sigue el porcentaje general"}</TooltipContent>
                        </Tooltip>
                      ) : fmt(c.calculo[col.k])}
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{fmt(c.calculo.total_anual)}</td>
                  {puedeReformar && (
                    <td className="px-2 py-1.5 text-right">
                      {c.activo && (
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="icon" className="h-7 w-7" title="Corregir nombre o cargo" onClick={() => setEditar(c)}><Pencil className="h-3.5 w-3.5" /></Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" title="Cambiar sueldo, traslado o baja" asChild>
                            <Link to={`/colaboradores/cambio?id=${c.id}`}><UserCog className="h-3.5 w-3.5" /></Link>
                          </Button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {lista.length === 0 && (
                <tr><td colSpan={20} className="p-6 text-center text-muted-foreground">No hay colaboradores que coincidan.</td></tr>
              )}
            </tbody>
            <tfoot className="sticky bottom-0 bg-accent font-semibold">
              <tr>
                <td className="sticky left-0 bg-accent px-4 py-2">{activos.length} colaboradores</td>
                {ambito === CONSOLIDADO && <td />}
                {COLUMNAS.map((col) => <td key={col.k} className="px-2 py-2 text-right tabular-nums">{fmt(tot(col.k))}</td>)}
                <td className="px-2 py-2 text-right tabular-nums">{fmt(suma(activos.map((c) => c.calculo.total_anual)))}</td>
                {puedeReformar && <td />}
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="px-4 py-2 text-xs text-muted-foreground">
          <span className="underline decoration-warning decoration-dotted underline-offset-4">Subrayado</span>: valor propio del colaborador que no sigue la fórmula general (así venía en el Excel aprobado).
        </p>
      </CardContent>
      {editar && <EditarDatos c={editar} onClose={() => setEditar(null)} />}
    </Card>
  );
}

function EditarDatos({ c, onClose }: { c: FilaColaborador; onClose: () => void }) {
  const refrescar = useRefrescar();
  const [nombre, setNombre] = useState(c.nombre);
  const [cargo, setCargo] = useState(c.cargo);
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    const { error } = await supabase.rpc("editar_datos_colaborador", { _id: c.id, _nombre: nombre, _cargo: cargo });
    setGuardando(false);
    if (error) return void toast.error(mensajeError(error));
    await refrescar("personal");
    toast.success("Datos actualizados");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Corregir datos</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Solo nombre y cargo: no cambia el presupuesto ni requiere acta. Queda en la bitácora.</p>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="ed-n">Nombre</Label><Input id="ed-n" value={nombre} onChange={(e) => setNombre(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="ed-c">Cargo</Label><Input id="ed-c" value={cargo} onChange={(e) => setCargo(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={guardar} disabled={guardando || !nombre.trim() || !cargo.trim()}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Cuadre({ M, P, ambito, costoAnio }: { M: ModeloPresupuesto; P: Datos; ambito: string; costoAnio: number }) {
  const ags = M.ags(ambito);
  const filas = P.conceptos.map((c) => {
    const nomina = suma(ags.map((a) => suma(P.porCuenta.get(`${a}|${c.cuenta_codigo}`) ?? [])));
    const pres = M.valor(c.cuenta_codigo, ambito);
    return { ...c, nomina, pres };
  });
  const presNomina = suma(filas.map((f) => f.pres));
  const grupo = M.sumaPrefijo("4.5.01", ambito);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="font-display text-lg">Cuadre con el presupuesto</CardTitle>
        <p className="text-sm text-muted-foreground">Lo que cuesta la nómina frente a lo presupuestado (vigente) en cada cuenta. Una diferencia indica que la nómina y el presupuesto se separaron.</p>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-xs uppercase text-muted-foreground">
              <th className="py-2 text-left font-medium">Concepto</th>
              <th className="py-2 text-left font-medium">Cuenta</th>
              <th className="py-2 text-right font-medium">Nómina</th>
              <th className="py-2 text-right font-medium">Presupuesto</th>
              <th className="py-2 text-right font-medium">Diferencia</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.concepto} className="border-b">
                <td className="py-1.5">{f.etiqueta}</td>
                <td className="py-1.5"><span className="font-mono text-xs text-muted-foreground">{f.cuenta_codigo}</span> {M.nombreCuenta(f.cuenta_codigo)}</td>
                <td className="py-1.5 text-right tabular-nums">{fmt(f.nomina)}</td>
                <td className="py-1.5 text-right tabular-nums">{fmt(f.pres)}</td>
                <td className="py-1.5 text-right tabular-nums"><DifNeutra v={f.pres - f.nomina} /></td>
              </tr>
            ))}
            <tr className="bg-accent/60 font-semibold">
              <td className="py-2" colSpan={2}>Nómina</td>
              <td className="py-2 text-right tabular-nums">{fmt(costoAnio)}</td>
              <td className="py-2 text-right tabular-nums">{fmt(presNomina)}</td>
              <td className="py-2 text-right tabular-nums"><DifNeutra v={presNomina - costoAnio} /></td>
            </tr>
            <tr className="border-b text-muted-foreground">
              <td className="py-2" colSpan={3}>Otros gastos de personal (capacitación, uniformes, refrigerio, desahucio…)</td>
              <td className="py-2 text-right tabular-nums">{fmt(grupo - presNomina)}</td>
              <td />
            </tr>
            <tr className="font-semibold">
              <td className="py-2" colSpan={3}>Gastos de personal 4.5.01</td>
              <td className="py-2 text-right tabular-nums">{fmt(grupo)}</td>
              <td />
            </tr>
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">Diferencias de centavos vienen del Excel aprobado (algunas agencias redondearon cada mes) y se conservan tal cual.</p>
      </CardContent>
    </Card>
  );
}

function Parametros({ P }: { P: Datos }) {
  const p = P.parametros!;
  const filas: [string, string][] = [
    ["Sueldo básico del año (décimo cuarto)", fmt(p.sueldo_basico)],
    ["Comisiones", `${fmtPct(p.pct_comision)} del sueldo`],
    ["Horas extras", `${fmtPct(p.pct_horas_extras)} de las comisiones`],
    ["Aporte patronal", fmtPct(p.pct_aporte_patronal, 2)],
    ["Fondo de reserva", fmtPct(p.pct_fondo_reserva, 2)],
    ["SECAP-IECE", fmtPct(p.pct_secap, 2)],
    ["Décimo tercero", "Base imponible ÷ 12"],
    ["Vacaciones", `Base imponible ÷ ${fmtN(p.divisor_vacaciones, 0)}`],
  ];
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="font-display text-lg">Fórmulas del año</CardTitle></CardHeader>
      <CardContent className="space-y-1 text-sm">
        {filas.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 border-b py-1 last:border-0">
            <span className="text-muted-foreground">{k}</span><span className="font-medium tabular-nums">{v}</span>
          </div>
        ))}
        <p className="pt-2 text-xs text-muted-foreground">Base imponible = sueldo + comisiones + horas extras. Cambiar una fórmula mueve el presupuesto de todos: se hace como cambio de personal, con acta.</p>
      </CardContent>
    </Card>
  );
}

/** En un cuadre la diferencia no es buena ni mala: solo se señala. */
function DifNeutra({ v }: { v: number }) {
  if (Math.abs(v) < 0.005) return <span className="text-muted-foreground">—</span>;
  return <span className="font-medium text-warning">{v > 0 ? "+" : ""}{fmt(v)}</span>;
}
