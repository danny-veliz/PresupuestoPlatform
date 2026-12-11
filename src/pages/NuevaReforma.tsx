import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Aviso, Cargando, Encabezado, ErrorCarga } from "@/components/comunes";
import { FormularioActa, useActa } from "@/components/FormularioActa";
import { SelectorCuenta } from "@/components/SelectorCuenta";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { mensajeError, useModelo, useRefrescar } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { MESES, fmt, fmtN, parseNumero, suma } from "@/lib/formato";
import { CONSOLIDADO, esIngreso, type ModeloPresupuesto } from "@/lib/presupuesto";
import { lineasDeCambio, repartir, type LineaPropuesta, type ModoReparto } from "@/lib/reforma";
import type { TipoReforma } from "@/lib/tipos";
import { cn } from "@/lib/utils";
import { TIPO_REFORMA } from "./Reformas";

interface LineaAjuste {
  id: number;
  agencia: string;
  cuenta: string;
  nuevos: number[] | null; // null = sin cambios todavía
}

export default function NuevaReforma() {
  const { anio, ejercicio } = useEjercicio();
  const { data, isLoading, error } = useModelo(anio);
  const [params] = useSearchParams();
  if (isLoading) return <Cargando />;
  if (error) return <ErrorCarga error={error} />;
  if (!data || !anio) return null;
  if (ejercicio?.estado === "borrador") {
    return (
      <Aviso>
        El presupuesto {anio} todavía está <b>en elaboración</b>: Gerencia lo edita directamente desde <Link to="/presupuesto" className="underline">Presupuesto</Link>, sin acta.
        Las reformas con acta se usan después de fijarlo.
      </Aviso>
    );
  }
  if (ejercicio?.estado !== "aprobado") {
    return <Aviso tono="alerta">El ejercicio {anio} no está abierto: no admite reformas.</Aviso>;
  }
  return <Formulario M={data.modelo} anio={anio} agenciaInicial={params.get("agencia")} cuentaInicial={params.get("cuenta")} />;
}

function Formulario({ M, anio, agenciaInicial, cuentaInicial }: { M: ModeloPresupuesto; anio: number; agenciaInicial: string | null; cuentaInicial: string | null }) {
  const navigate = useNavigate();
  const refrescar = useRefrescar();
  const agDef = agenciaInicial && agenciaInicial !== CONSOLIDADO ? agenciaInicial : M.agencias[0].id;
  const [tipo, setTipo] = useState<TipoReforma>("ajuste");
  const [descripcion, setDescripcion] = useState("");
  const sig = useRef(1);
  const [lineas, setLineas] = useState<LineaAjuste[]>([{ id: 0, agencia: agDef, cuenta: cuentaInicial ?? "", nuevos: null }]);
  // Traspaso
  const [tr, setTr] = useState({ agOrigen: agDef, ctaOrigen: cuentaInicial ?? "", agDestino: agDef, ctaDestino: "", monto: "", desde: 1, modo: "proporcional" as ModoReparto });
  const actaE = useActa(anio);
  const [confirmar, setConfirmar] = useState(false);
  const [enviando, setEnviando] = useState(false);

  // ---- Propuesta: líneas mes a mes que se mandan a la base ----
  const propuesta = useMemo<LineaPropuesta[]>(() => {
    if (tipo === "ajuste") {
      return lineas.flatMap((l) => (l.cuenta && l.nuevos ? lineasDeCambio(l.agencia, l.cuenta, M.meses(l.cuenta, l.agencia), l.nuevos) : []));
    }
    const monto = parseNumero(tr.monto);
    if (!tr.ctaOrigen || !tr.ctaDestino || monto <= 0) return [];
    if (tr.agOrigen === tr.agDestino && tr.ctaOrigen === tr.ctaDestino) return [];
    const origen = M.meses(tr.ctaOrigen, tr.agOrigen);
    const destino = M.meses(tr.ctaDestino, tr.agDestino);
    const mov = repartir(monto, origen, tr.desde, tr.modo);
    return [
      ...lineasDeCambio(tr.agOrigen, tr.ctaOrigen, origen, origen.map((v, i) => v - mov[i])),
      ...lineasDeCambio(tr.agDestino, tr.ctaDestino, destino, destino.map((v, i) => v + mov[i])),
    ];
  }, [tipo, lineas, tr, M]);

  const impacto = useMemo(() => {
    const por: Record<string, { ing: number; gas: number }> = {};
    for (const l of propuesta) {
      const antes = M.meses(l.codigo, l.agencia)[l.mes - 1];
      const d = l.valor - antes;
      const x = (por[l.agencia] ??= { ing: 0, gas: 0 });
      if (esIngreso(l.codigo)) x.ing += d;
      else x.gas += d;
    }
    const tot = Object.values(por).reduce((a, x) => ({ ing: a.ing + x.ing, gas: a.gas + x.gas }), { ing: 0, gas: 0 });
    return { por, tot };
  }, [propuesta, M]);

  const negativos = propuesta.filter((l) => l.valor < -0.004);
  const errores: string[] = [];
  if (!propuesta.length) errores.push(tipo === "ajuste" ? "Indica al menos una cuenta con un valor nuevo." : "Completa origen, destino y monto del traspaso.");
  if (descripcion.trim().length < 5) errores.push("Escribe una descripción corta de la reforma.");
  errores.push(...actaE.errores);

  const aplicar = async () => {
    setConfirmar(false);
    setEnviando(true);
    try {
      const acta = await actaE.prepararActa();
      const { data: id, error } = await supabase.rpc("aplicar_reforma", {
        _anio: anio,
        _tipo: tipo,
        _descripcion: descripcion.trim(),
        _acta: acta,
        _lineas: propuesta,
      });
      if (error) throw error;
      await refrescar("reformas", "modelo");
      toast.success("Reforma aplicada. El presupuesto vigente y el consolidado ya están actualizados.");
      navigate("/reformas", { state: { reforma: id } });
    } catch (e) {
      toast.error(mensajeError(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="space-y-5">
      <Button variant="ghost" size="sm" asChild className="-ml-2"><Link to="/reformas"><ArrowLeft className="mr-1 h-4 w-4" /> Reformas</Link></Button>
      <Encabezado titulo="Nueva reforma presupuestaria" descripcion="Los cambios se aplican al presupuesto vigente de la agencia y se reflejan de inmediato en el presupuesto general. Sin acta de aprobación no se puede aplicar." />

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          {/* 1. Tipo */}
          <Paso n={1} titulo="¿Qué tipo de cambio es?">
            <div className="grid gap-3 sm:grid-cols-2">
              {(Object.keys(TIPO_REFORMA) as TipoReforma[]).map((t) => {
                const T = TIPO_REFORMA[t];
                return (
                  <button key={t} type="button" onClick={() => setTipo(t)}
                    className={cn("flex items-start gap-3 rounded-lg border p-4 text-left transition", tipo === t ? "border-primary bg-accent ring-1 ring-primary" : "hover:border-primary/50")}>
                    <T.icono className="mt-0.5 h-5 w-5 text-primary" />
                    <span><span className="block font-semibold">{T.nombre}</span><span className="text-sm text-muted-foreground">{T.texto}</span></span>
                  </button>
                );
              })}
            </div>
            <div className="mt-4 space-y-1.5">
              <Label htmlFor="desc">Descripción <span className="text-destructive">*</span></Label>
              <Input id="desc" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Ej.: Incremento de publicidad por campaña de aniversario" maxLength={160} />
            </div>
          </Paso>

          {/* 2. Cambios */}
          <Paso n={2} titulo={tipo === "ajuste" ? "Cuentas que cambian" : "De dónde sale y a dónde va"}>
            {tipo === "ajuste" ? (
              <div className="space-y-4">
                {lineas.map((l) => (
                  <EditorAjuste key={l.id} M={M} linea={l}
                    onChange={(n) => setLineas((ls) => ls.map((x) => (x.id === l.id ? n : x)))}
                    onQuitar={lineas.length > 1 ? () => setLineas((ls) => ls.filter((x) => x.id !== l.id)) : undefined} />
                ))}
                <Button variant="outline" size="sm" onClick={() => setLineas((ls) => [...ls, { id: sig.current++, agencia: ls[ls.length - 1].agencia, cuenta: "", nuevos: null }])}>
                  <Plus className="mr-1.5 h-4 w-4" /> Agregar otra cuenta
                </Button>
              </div>
            ) : (
              <EditorTraspaso M={M} tr={tr} setTr={setTr} propuesta={propuesta} />
            )}
            {negativos.length > 0 && (
              <div className="mt-3"><Aviso tono="alerta">Con este cambio {negativos.length === 1 ? "un mes queda" : `${negativos.length} meses quedan`} con presupuesto negativo. Revisa los valores.</Aviso></div>
            )}
          </Paso>

          {/* 3. Acta */}
          <Paso n={3} titulo="Acta de aprobación">
            <FormularioActa estado={actaE} />
          </Paso>
        </div>

        {/* Resumen */}
        <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="font-display text-lg">Impacto en el presupuesto</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {Object.keys(impacto.por).length === 0 ? (
                <p className="text-muted-foreground">Aún no hay cambios.</p>
              ) : (
                <>
                  {Object.entries(impacto.por).map(([ag, x]) => {
                    const t = M.totales(ag);
                    return (
                      <div key={ag} className="rounded-md border p-2">
                        <p className="font-semibold">{M.nombreAgencia(ag)}</p>
                        <Fila k="Ingresos" d={x.ing} />
                        <Fila k="Gastos" d={x.gas} gasto />
                        <Fila k="Utilidad" d={x.ing - x.gas} />
                        <p className="mt-1 text-xs text-muted-foreground">Utilidad del año: {fmt(t.utilidad, 0)} → <b>{fmt(t.utilidad + x.ing - x.gas, 0)}</b></p>
                      </div>
                    );
                  })}
                  {M.agencias.length > 1 && (
                    <div className="rounded-md bg-accent p-2">
                      <p className="font-semibold">Presupuesto general</p>
                      <Fila k="Utilidad" d={impacto.tot.ing - impacto.tot.gas} />
                      <p className="mt-1 text-xs text-muted-foreground">{fmt(M.totales(CONSOLIDADO).utilidad, 0)} → <b>{fmt(M.totales(CONSOLIDADO).utilidad + impacto.tot.ing - impacto.tot.gas, 0)}</b></p>
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">{propuesta.length} valor{propuesta.length === 1 ? "" : "es"} mensual{propuesta.length === 1 ? "" : "es"} cambian.</p>
                </>
              )}
            </CardContent>
          </Card>
          {errores.length > 0 && (
            <ul className="space-y-1 rounded-lg border p-3 text-xs text-muted-foreground">
              {errores.map((e) => <li key={e}>• {e}</li>)}
            </ul>
          )}
          <Button className="w-full" size="lg" disabled={errores.length > 0 || enviando} onClick={() => setConfirmar(true)}>
            <CheckCircle2 className="mr-2 h-4 w-4" /> {enviando ? "Aplicando…" : "Aplicar reforma"}
          </Button>
        </div>
      </div>

      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Aplicar la reforma?</AlertDialogTitle>
            <AlertDialogDescription>
              Se cambiarán {propuesta.length} valores mensuales del presupuesto vigente {anio}, respaldados por el acta N.º {actaE.acta.numero}. Quedará registrada a tu nombre. Solo se podrá revertir anulándola, mientras sea la última reforma aplicada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Revisar</AlertDialogCancel>
            <AlertDialogAction onClick={aplicar}>Sí, aplicar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Paso({ n, titulo, children }: { n: number; titulo: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center gap-3 space-y-0 pb-3">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{n}</span>
        <CardTitle className="font-display text-lg">{titulo}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Fila({ k, d, gasto }: { k: string; d: number; gasto?: boolean }) {
  if (Math.abs(d) < 0.005) return null;
  const malo = gasto ? d > 0 : d < 0;
  return (
    <p className="flex justify-between tabular-nums">
      <span className="text-muted-foreground">{k}</span>
      <span className={malo ? "text-destructive" : "text-success"}>{d > 0 ? "+" : ""}{fmt(d)}</span>
    </p>
  );
}

function SelectorAgencia({ M, valor, onChange }: { M: ModeloPresupuesto; valor: string; onChange: (v: string) => void }) {
  return (
    <Select value={valor} onValueChange={onChange}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>{M.agencias.map((a) => <SelectItem key={a.id} value={a.id}>{a.nombre}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function EditorAjuste({ M, linea, onChange, onQuitar }: { M: ModeloPresupuesto; linea: LineaAjuste; onChange: (l: LineaAjuste) => void; onQuitar?: () => void }) {
  const actuales = linea.cuenta ? M.meses(linea.cuenta, linea.agencia) : Array(12).fill(0);
  const nuevos = linea.nuevos ?? actuales;
  const [total, setTotal] = useState("");
  const [desde, setDesde] = useState(1);
  const [modo, setModo] = useState<ModoReparto>("proporcional");

  const aplicarTotal = () => {
    const objetivo = parseNumero(total);
    const dif = objetivo - suma(nuevos);
    const mov = repartir(dif, nuevos, desde, modo);
    onChange({ ...linea, nuevos: nuevos.map((v, i) => Math.round((v + mov[i]) * 100) / 100) });
    setTotal("");
  };

  return (
    <div className="rounded-lg border p-3">
      <div className="grid gap-2 sm:grid-cols-[160px_1fr_auto]">
        <SelectorAgencia M={M} valor={linea.agencia} onChange={(a) => onChange({ ...linea, agencia: a, nuevos: null })} />
        <SelectorCuenta modelo={M} agencia={linea.agencia} valor={linea.cuenta} onChange={(c) => onChange({ ...linea, cuenta: c, nuevos: null })} />
        {onQuitar && <Button variant="ghost" size="icon" onClick={onQuitar} aria-label="Quitar cuenta"><Trash2 className="h-4 w-4" /></Button>}
      </div>
      {linea.cuenta && (
        <>
          <div className="mt-3 flex flex-wrap items-end gap-2 rounded-md bg-muted/40 p-2 text-sm">
            <div className="space-y-1">
              <Label className="text-xs">Nuevo total anual</Label>
              <Input className="h-8 w-36" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder={fmtN(suma(nuevos))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Repartir desde</Label>
              <Select value={String(desde)} onValueChange={(v) => setDesde(Number(v))}>
                <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
                <SelectContent>{MESES.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Cómo</Label>
              <Select value={modo} onValueChange={(v) => setModo(v as ModoReparto)}>
                <SelectTrigger className="h-8 w-52"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="proporcional">Según lo presupuestado</SelectItem>
                  <SelectItem value="igual">En partes iguales</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button size="sm" variant="secondary" className="h-8" disabled={!total} onClick={aplicarTotal}>Repartir <ArrowRight className="ml-1 h-3.5 w-3.5" /></Button>
            {linea.nuevos && <Button size="sm" variant="ghost" className="h-8" onClick={() => onChange({ ...linea, nuevos: null })}>Deshacer</Button>}
          </div>
          <div className="mt-3 grid gap-x-6 md:grid-cols-2">
            {[0, 6].map((inicio) => (
              <table key={inicio} className="w-full text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="py-1 text-left font-medium">Mes</th>
                    <th className="py-1 text-right font-medium">Actual</th>
                    <th className="py-1 pl-2 text-right font-medium">Nuevo</th>
                    <th className="py-1 text-right font-medium">Cambio</th>
                  </tr>
                </thead>
                <tbody>
                  {nuevos.slice(inicio, inicio + 6).map((v, k) => {
                    const i = inicio + k;
                    const d = v - actuales[i];
                    return (
                      <tr key={i} className="border-b last:border-0">
                        <td className="py-1">{MESES[i]}</td>
                        <td className="py-1 text-right tabular-nums text-muted-foreground">{fmt(actuales[i])}</td>
                        <td className="py-1 pl-2">
                          <Input
                            className={cn("ml-auto h-8 w-32 text-right tabular-nums", Math.abs(d) >= 0.005 && "border-primary bg-accent font-semibold")}
                            defaultValue={fmtN(v)}
                            key={`${linea.cuenta}-${linea.agencia}-${i}-${v}`}
                            inputMode="decimal"
                            aria-label={`${MESES[i]}: nuevo valor`}
                            onFocus={(e) => e.target.select()}
                            onBlur={(e) => {
                              const n = parseNumero(e.target.value);
                              if (Math.abs(n - v) < 0.005) return;
                              const arr = [...nuevos];
                              arr[i] = n;
                              onChange({ ...linea, nuevos: arr });
                            }}
                          />
                        </td>
                        <td className={cn("py-1 text-right tabular-nums", d > 0 ? "text-primary" : d < 0 ? "text-warning" : "text-muted-foreground")}>
                          {Math.abs(d) < 0.005 ? "—" : `${d > 0 ? "+" : ""}${fmt(d)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ))}
          </div>
          <div className="mt-2 flex justify-end gap-6 rounded-md bg-muted/40 px-3 py-2 text-sm">
            <span>Actual: <b className="tabular-nums">{fmt(suma(actuales))}</b></span>
            <span>Nuevo: <b className="tabular-nums">{fmt(suma(nuevos))}</b></span>
            <span>Cambio: <b className={cn("tabular-nums", suma(nuevos) - suma(actuales) > 0.004 ? "text-primary" : suma(nuevos) - suma(actuales) < -0.004 ? "text-warning" : "")}>{fmt(suma(nuevos) - suma(actuales))}</b></span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Escribe el valor de cada mes, o usa “Nuevo total anual” para repartir la diferencia automáticamente.</p>
        </>
      )}
    </div>
  );
}

type EstadoTraspaso = { agOrigen: string; ctaOrigen: string; agDestino: string; ctaDestino: string; monto: string; desde: number; modo: ModoReparto };

function EditorTraspaso({ M, tr, setTr, propuesta }: { M: ModeloPresupuesto; tr: EstadoTraspaso; setTr: (t: EstadoTraspaso) => void; propuesta: LineaPropuesta[] }) {
  const disponible = tr.ctaOrigen ? suma(M.meses(tr.ctaOrigen, tr.agOrigen).slice(tr.desde - 1)) : 0;
  const monto = parseNumero(tr.monto);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm font-semibold text-warning">Sale de</p>
          <SelectorAgencia M={M} valor={tr.agOrigen} onChange={(a) => setTr({ ...tr, agOrigen: a })} />
          <SelectorCuenta modelo={M} agencia={tr.agOrigen} valor={tr.ctaOrigen} onChange={(c) => setTr({ ...tr, ctaOrigen: c })} />
          {tr.ctaOrigen && <p className="text-xs text-muted-foreground">Presupuesto desde {MESES[tr.desde - 1].toLowerCase()}: {fmt(disponible)}</p>}
        </div>
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm font-semibold text-primary">Va a</p>
          <SelectorAgencia M={M} valor={tr.agDestino} onChange={(a) => setTr({ ...tr, agDestino: a })} />
          <SelectorCuenta modelo={M} agencia={tr.agDestino} valor={tr.ctaDestino} onChange={(c) => setTr({ ...tr, ctaDestino: c })} />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="tr-monto">Monto <span className="text-destructive">*</span></Label>
          <Input id="tr-monto" className="w-40" inputMode="decimal" value={tr.monto} onChange={(e) => setTr({ ...tr, monto: e.target.value })} placeholder="0,00" />
        </div>
        <div className="space-y-1">
          <Label>Desde</Label>
          <Select value={String(tr.desde)} onValueChange={(v) => setTr({ ...tr, desde: Number(v) })}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>{MESES.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>Reparto mensual</Label>
          <Select value={tr.modo} onValueChange={(v) => setTr({ ...tr, modo: v as ModoReparto })}>
            <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="proporcional">Según el presupuesto de origen</SelectItem>
              <SelectItem value="igual">En partes iguales</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {tr.ctaOrigen && tr.ctaDestino && tr.agOrigen === tr.agDestino && tr.ctaOrigen === tr.ctaDestino && (
        <Aviso tono="alerta">El origen y el destino son la misma cuenta de la misma agencia.</Aviso>
      )}
      {monto > disponible + 0.005 && tr.ctaOrigen && (
        <Aviso tono="alerta">El monto supera el presupuesto de origen desde {MESES[tr.desde - 1].toLowerCase()} ({fmt(disponible)}).</Aviso>
      )}
      {propuesta.length > 0 && esIngreso(tr.ctaOrigen) !== esIngreso(tr.ctaDestino) && (
        <Aviso tono="alerta">Estás moviendo valores entre una cuenta de ingreso y una de gasto: la utilidad sí cambia.</Aviso>
      )}
    </div>
  );
}
