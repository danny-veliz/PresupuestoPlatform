import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Percent, Trash2, UserCog, UserMinus, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Aviso, Cargando, Encabezado, ErrorCarga } from "@/components/comunes";
import { FormularioActa, useActa } from "@/components/FormularioActa";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { mensajeError, useModelo, usePersonal, useRefrescar } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { MESES, fmt, fmtN, parseNumero, suma } from "@/lib/formato";
import {
  aplicarCambios, calcular, diferencias, mensualPorCuenta, type CambioPersonal, type DatosColaborador,
} from "@/lib/personal";
import { CONSOLIDADO, type ModeloPresupuesto } from "@/lib/presupuesto";
import { cn } from "@/lib/utils";

type Datos = NonNullable<ReturnType<typeof usePersonal>["data"]>;

type Tarjeta =
  | { id: number; tipo: "nuevo"; agencia: string; nombre: string; cargo: string; sueldo: string; mes: number; comisiones: string; horas: string }
  | { id: number; tipo: "modificar"; colab: string; agencia: string; sueldo: string; mesIngreso: number; mesSalida: number; comisiones: string; horas: string; sbu: string }
  | { id: number; tipo: "baja"; colab: string; desde: number }
  | { id: number; tipo: "parametros"; sbu: string; com: string; he: string; aporte: string; fondo: string; secap: string };

const TIPOS = {
  nuevo: { icono: UserPlus, titulo: "Contratación o nuevo puesto" },
  modificar: { icono: UserCog, titulo: "Cambio de sueldo, traslado o período" },
  baja: { icono: UserMinus, titulo: "Baja" },
  parametros: { icono: Percent, titulo: "Fórmulas del año" },
} as const;

export default function CambioPersonal() {
  const { anio, ejercicio } = useEjercicio();
  const modelo = useModelo(anio);
  const personal = usePersonal(anio);
  const [params] = useSearchParams();
  if (modelo.isLoading || personal.isLoading) return <Cargando />;
  if (modelo.error || personal.error) return <ErrorCarga error={modelo.error || personal.error} />;
  if (!modelo.data || !personal.data?.parametros || !anio) return null;
  if (ejercicio?.estado !== "aprobado" && ejercicio?.estado !== "borrador") return <Aviso tono="alerta">El ejercicio {anio} está cerrado: no admite cambios.</Aviso>;
  return <Formulario M={modelo.data.modelo} P={personal.data} anio={anio} idInicial={params.get("id")} agenciaInicial={params.get("agencia")} enElaboracion={ejercicio.estado === "borrador"} />;
}

const pct = (x: number) => fmtN(x * 100, 2).replace(/,00$/, "");
const textoOpcional = (v: number | null) => (v === null ? "" : fmtN(v));

function Formulario({ M, P, anio, idInicial, agenciaInicial, enElaboracion }: { M: ModeloPresupuesto; P: Datos; anio: number; idInicial: string | null; agenciaInicial: string | null; enElaboracion: boolean }) {
  const navigate = useNavigate();
  const refrescar = useRefrescar();
  const actaE = useActa(anio);
  const p = P.parametros!;
  const activos = P.colaboradores.filter((c) => c.activo);
  const porId = useMemo(() => new Map(P.colaboradores.map((c) => [c.id, c])), [P.colaboradores]);
  const sig = useRef(1);
  const agDef = agenciaInicial && agenciaInicial !== CONSOLIDADO ? agenciaInicial : M.agencias[0].id;

  const tarjetaModificar = (id: number, colab: string): Tarjeta => {
    const c = porId.get(colab)!;
    return {
      id, tipo: "modificar", colab, agencia: c.agencia_id, sueldo: fmtN(c.sueldo_base), mesIngreso: c.mes_ingreso,
      mesSalida: c.mes_salida ?? 12, comisiones: textoOpcional(c.comisiones), horas: textoOpcional(c.horas_extras), sbu: textoOpcional(c.sueldo_basico),
    };
  };
  const nueva = (tipo: Tarjeta["tipo"], id: number): Tarjeta => {
    if (tipo === "nuevo") return { id, tipo, agencia: agDef, nombre: "", cargo: "", sueldo: "", mes: 1, comisiones: "", horas: "" };
    if (tipo === "modificar") return tarjetaModificar(id, activos[0].id);
    if (tipo === "baja") return { id, tipo, colab: "", desde: 1 };
    return { id, tipo, sbu: fmtN(p.sueldo_basico), com: pct(p.pct_comision), he: pct(p.pct_horas_extras), aporte: pct(p.pct_aporte_patronal), fondo: pct(p.pct_fondo_reserva), secap: pct(p.pct_secap) };
  };
  const [tarjetas, setTarjetas] = useState<Tarjeta[]>(() =>
    idInicial && porId.get(idInicial)?.activo ? [tarjetaModificar(0, idInicial)] : [nueva("nuevo", 0)]);
  const [descripcion, setDescripcion] = useState("");
  const [confirmar, setConfirmar] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const actualizar = (t: Tarjeta) => setTarjetas((ts) => ts.map((x) => (x.id === t.id ? t : x)));

  // ---- Tarjetas → cambios para la base ----
  const { cambios, problemas } = useMemo(() => {
    const out: CambioPersonal[] = [];
    const prob: string[] = [];
    const opt = (s: string) => (s.trim() === "" ? null : parseNumero(s));
    for (const t of tarjetas) {
      if (t.tipo === "nuevo") {
        const sueldo = parseNumero(t.sueldo);
        if (!t.cargo.trim()) prob.push("Indica el cargo del nuevo puesto.");
        if (sueldo <= 0) prob.push("Indica el sueldo base del nuevo puesto.");
        if (t.cargo.trim() && sueldo > 0) {
          out.push({ accion: "nuevo", datos: {
            agencia_id: t.agencia, nombre: t.nombre.trim(), cargo: t.cargo.trim(), sueldo_base: sueldo, mes_ingreso: t.mes,
            comisiones: opt(t.comisiones), horas_extras: opt(t.horas),
          } });
        }
      } else if (t.tipo === "modificar") {
        const c = porId.get(t.colab)!;
        const d: DatosColaborador = {};
        const sueldo = parseNumero(t.sueldo);
        if (Math.abs(sueldo - c.sueldo_base) >= 0.005) d.sueldo_base = sueldo;
        if (t.agencia !== c.agencia_id) d.agencia_id = t.agencia;
        if (t.mesIngreso !== c.mes_ingreso) d.mes_ingreso = t.mesIngreso;
        const salida = t.mesSalida === 12 ? null : t.mesSalida;
        if (salida !== c.mes_salida) d.mes_salida = salida;
        const igual = (a: number | null, b: number | null) => (a === null ? b === null : b !== null && Math.abs(a - b) < 0.005);
        if (!igual(opt(t.comisiones), c.comisiones)) d.comisiones = opt(t.comisiones);
        if (!igual(opt(t.horas), c.horas_extras)) d.horas_extras = opt(t.horas);
        if (!igual(opt(t.sbu), c.sueldo_basico)) d.sueldo_basico = opt(t.sbu);
        if (t.mesSalida < t.mesIngreso) prob.push(`${c.nombre}: el último mes no puede ser anterior al de ingreso.`);
        else if (Object.keys(d).length) out.push({ accion: "modificar", id: c.id, datos: d });
        else prob.push(`${c.nombre}: no cambiaste ningún valor.`);
      } else if (t.tipo === "baja") {
        if (!t.colab) prob.push("Elige quién se da de baja.");
        else out.push({ accion: "baja", id: t.colab, desde_mes: t.desde });
      } else {
        const d = {
          sueldo_basico: parseNumero(t.sbu), pct_comision: parseNumero(t.com) / 100, pct_horas_extras: parseNumero(t.he) / 100,
          pct_aporte_patronal: parseNumero(t.aporte) / 100, pct_fondo_reserva: parseNumero(t.fondo) / 100, pct_secap: parseNumero(t.secap) / 100,
        };
        const cambiados = Object.fromEntries(Object.entries(d).filter(([k, v]) => Math.abs(v - p[k as keyof typeof d]) > 1e-9));
        if (Object.keys(cambiados).length) out.push({ accion: "parametros", datos: cambiados });
        else prob.push("Fórmulas del año: no cambiaste ningún valor.");
      }
    }
    const ids = tarjetas.filter((t) => t.tipo === "modificar" || t.tipo === "baja").map((t) => (t as { colab: string }).colab).filter(Boolean);
    if (new Set(ids).size !== ids.length) prob.push("Un mismo colaborador aparece en dos cambios: déjalo en uno solo.");
    return { cambios: out, problemas: prob };
  }, [tarjetas, porId, p]);

  // ---- Impacto (vista previa; el cálculo definitivo lo hace la base) ----
  const impacto = useMemo(() => {
    const antes = mensualPorCuenta(P.colaboradores, p, P.conceptos);
    const r = aplicarCambios(P.colaboradores, p, cambios);
    const despues = mensualPorCuenta(r.colaboradores, r.parametros, P.conceptos);
    const difs = diferencias(antes, despues);
    const porAg = new Map<string, number>();
    for (const d of difs) porAg.set(d.agencia, (porAg.get(d.agencia) ?? 0) + d.total);
    const costo = (lista: typeof r.colaboradores, par: typeof p) => suma(lista.map((c) => calcular(c, par).total_anual));
    return {
      difs, porAg, valores: difs.reduce((a, d) => a + d.meses.filter((x) => Math.abs(x) >= 0.005).length, 0),
      costoAntes: costo(P.colaboradores, p), costoDespues: costo(r.colaboradores, r.parametros),
    };
  }, [P, p, cambios]);

  const errores = [...problemas];
  if (cambios.length && !impacto.difs.length) errores.push("Estos cambios no mueven el costo de personal.");
  if (descripcion.trim().length < 5) errores.push("Escribe una descripción corta del cambio.");
  // En elaboración no hay acta: Gerencia ajusta directo (queda en el historial).
  if (!enElaboracion) errores.push(...actaE.errores);

  const aplicar = async () => {
    setConfirmar(false);
    setEnviando(true);
    try {
      const acta = enElaboracion ? null : await actaE.prepararActa();
      const { data: id, error } = await supabase.rpc("aplicar_cambio_personal", {
        _anio: anio, _descripcion: descripcion.trim(), _acta: acta, _cambios: cambios,
      });
      if (error) throw error;
      await refrescar("personal", "modelo", "reformas");
      toast.success("Cambio de personal aplicado. La nómina y el presupuesto ya están actualizados.");
      if (enElaboracion) navigate("/colaboradores");
      else navigate("/reformas", { state: { reforma: id } });
    } catch (e) {
      toast.error(mensajeError(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="space-y-5">
      <Button variant="ghost" size="sm" asChild className="-ml-2"><Link to="/colaboradores"><ArrowLeft className="mr-1 h-4 w-4" /> Colaboradores</Link></Button>
      <Encabezado titulo="Cambio de personal"
        descripcion={enElaboracion
          ? `Contrataciones, aumentos, traslados y bajas. El presupuesto ${anio} está en elaboración: el cambio se aplica directo, sin acta, y queda en el historial.`
          : "Contrataciones, aumentos, traslados y bajas. El sistema calcula cuánto cambia cada cuenta de personal mes a mes y lo aplica al presupuesto como una reforma con acta."} />

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Paso n={1} titulo="¿Qué cambia?">
            <div className="space-y-1.5">
              <Label htmlFor="desc">Descripción <span className="text-destructive">*</span></Label>
              <Input id="desc" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} maxLength={160}
                placeholder="Ej.: Contratación de asesor de crédito para Durán desde julio" />
            </div>
            <div className="mt-4 space-y-4">
              {tarjetas.map((t) => (
                <TarjetaCambio key={t.id} t={t} M={M} P={P} onChange={actualizar}
                  onQuitar={tarjetas.length > 1 ? () => setTarjetas((ts) => ts.filter((x) => x.id !== t.id)) : undefined} />
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {(Object.keys(TIPOS) as Tarjeta["tipo"][]).map((tipo) => {
                const T = TIPOS[tipo];
                const yaHayParametros = tipo === "parametros" && tarjetas.some((x) => x.tipo === "parametros");
                return (
                  <Button key={tipo} variant="outline" size="sm" disabled={yaHayParametros}
                    onClick={() => setTarjetas((ts) => [...ts, nueva(tipo, sig.current++)])}>
                    <T.icono className="mr-1.5 h-4 w-4" /> {T.titulo}
                  </Button>
                );
              })}
            </div>
          </Paso>

          {!enElaboracion && (
            <Paso n={2} titulo="Acta de aprobación">
              <FormularioActa estado={actaE} />
            </Paso>
          )}
        </div>

        <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="font-display text-lg">Impacto en el presupuesto</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {impacto.difs.length === 0 ? (
                <p className="text-muted-foreground">Aún no hay cambios en el costo.</p>
              ) : (
                <>
                  {[...impacto.porAg.entries()].map(([ag, total]) => (
                    <div key={ag} className="rounded-md border p-2">
                      <div className="flex justify-between font-semibold">
                        <span>{M.nombreAgencia(ag)}</span>
                        <span className={total > 0 ? "text-destructive" : "text-success"}>{total > 0 ? "+" : ""}{fmt(total)}</span>
                      </div>
                      <ul className="mt-1 space-y-0.5 text-xs">
                        {impacto.difs.filter((d) => d.agencia === ag)
                          .sort((x, y) => (P.conceptos.find((c) => c.cuenta_codigo === x.codigo)?.orden ?? 99) - (P.conceptos.find((c) => c.cuenta_codigo === y.codigo)?.orden ?? 99))
                          .map((d) => (
                          <li key={d.codigo} className="flex justify-between gap-2">
                            <span className="truncate text-muted-foreground">{P.conceptos.find((c) => c.cuenta_codigo === d.codigo)?.etiqueta ?? d.codigo}</span>
                            <span className="tabular-nums">{d.total > 0 ? "+" : ""}{fmt(d.total)}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-1 text-xs text-muted-foreground">Utilidad del año: {fmt(M.totales(ag).utilidad, 0)} → <b>{fmt(M.totales(ag).utilidad - total, 0)}</b></p>
                    </div>
                  ))}
                  <div className="rounded-md bg-accent p-2">
                    <p className="font-semibold">Costo anual de la nómina</p>
                    <p className="text-xs text-muted-foreground">{fmt(impacto.costoAntes, 0)} → <b>{fmt(impacto.costoDespues, 0)}</b></p>
                    <p className="mt-1 font-semibold">Utilidad general</p>
                    <p className="text-xs text-muted-foreground">
                      {fmt(M.totales(CONSOLIDADO).utilidad, 0)} → <b>{fmt(M.totales(CONSOLIDADO).utilidad - suma([...impacto.porAg.values()]), 0)}</b>
                    </p>
                  </div>
                  <p className="text-xs text-muted-foreground">{impacto.valores} valores mensuales cambian en {impacto.difs.length} cuenta{impacto.difs.length === 1 ? "" : "s"}.</p>
                </>
              )}
            </CardContent>
          </Card>
          {errores.length > 0 && (
            <ul className="space-y-1 rounded-lg border p-3 text-xs text-muted-foreground">
              {[...new Set(errores)].map((e) => <li key={e}>• {e}</li>)}
            </ul>
          )}
          <Button className="w-full" size="lg" disabled={errores.length > 0 || enviando} onClick={() => setConfirmar(true)}>
            <CheckCircle2 className="mr-2 h-4 w-4" /> {enviando ? "Aplicando…" : "Aplicar cambio"}
          </Button>
        </div>
      </div>

      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Aplicar el cambio de personal?</AlertDialogTitle>
            <AlertDialogDescription>
              {enElaboracion ? (
                <>Se actualizará la nómina y {impacto.valores} valores mensuales del presupuesto {anio} (en elaboración). Queda en el historial de cambios a tu nombre; si hace falta, se corrige con otro cambio.</>
              ) : (
                <>Se actualizará la nómina y {impacto.valores} valores mensuales del presupuesto vigente {anio}, respaldados por el acta N.º {actaE.acta.numero}.
                Queda registrado como reforma a tu nombre. Se revierte anulando esa reforma, mientras sea la última aplicada.</>
              )}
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
      <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-3">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{n}</span>
        <CardTitle className="font-display text-lg">{titulo}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Campo({ label, children, ayuda, className }: { label: string; children: React.ReactNode; ayuda?: string; className?: string }) {
  return (
    <div className={cn("space-y-1", className)}>
      <Label className="text-xs">{label}</Label>
      {children}
      {ayuda && <p className="text-[11px] text-muted-foreground">{ayuda}</p>}
    </div>
  );
}

function SelectorMes({ valor, onChange, desde = 1 }: { valor: number; onChange: (m: number) => void; desde?: number }) {
  return (
    <Select value={String(valor)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
      <SelectContent>{MESES.map((m, i) => i + 1 >= desde && <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function SelectorAg({ M, valor, onChange }: { M: ModeloPresupuesto; valor: string; onChange: (v: string) => void }) {
  return (
    <Select value={valor} onValueChange={onChange}>
      <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
      <SelectContent>{M.agencias.map((a) => <SelectItem key={a.id} value={a.id}>{a.nombre}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function SelectorColaborador({ M, P, valor, onChange }: { M: ModeloPresupuesto; P: Datos; valor: string; onChange: (v: string) => void }) {
  return (
    <Select value={valor} onValueChange={onChange}>
      <SelectTrigger className="h-9"><SelectValue placeholder="Elige un colaborador" /></SelectTrigger>
      <SelectContent className="max-h-80">
        {M.agencias.map((a) => (
          <SelectGroup key={a.id}>
            <SelectLabel>{a.nombre}</SelectLabel>
            {P.colaboradores.filter((c) => c.activo && c.agencia_id === a.id).sort((x, y) => x.nombre.localeCompare(y.nombre, "es")).map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.nombre} · {c.cargo}</SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

function TarjetaCambio({ t, M, P, onChange, onQuitar }: { t: Tarjeta; M: ModeloPresupuesto; P: Datos; onChange: (t: Tarjeta) => void; onQuitar?: () => void }) {
  const T = TIPOS[t.tipo];
  const p = P.parametros!;
  return (
    <div className="rounded-lg border p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-2 font-semibold"><T.icono className="h-4 w-4 text-primary" /> {T.titulo}</p>
        {onQuitar && <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onQuitar} aria-label="Quitar"><Trash2 className="h-4 w-4" /></Button>}
      </div>

      {t.tipo === "nuevo" && (() => {
        const sueldo = parseNumero(t.sueldo);
        const k = sueldo > 0 ? calcular({ ...BASE, sueldo_base: sueldo, comisiones: t.comisiones ? parseNumero(t.comisiones) : null, horas_extras: t.horas ? parseNumero(t.horas) : null, mes_ingreso: t.mes }, p) : null;
        return (
          <div className="grid gap-3 sm:grid-cols-4">
            <Campo label="Agencia"><SelectorAg M={M} valor={t.agencia} onChange={(v) => onChange({ ...t, agencia: v })} /></Campo>
            <Campo label="Cargo *" className="sm:col-span-2"><Input className="h-9" value={t.cargo} onChange={(e) => onChange({ ...t, cargo: e.target.value })} placeholder="ASESOR CREDITO 3" /></Campo>
            <Campo label="Desde"><SelectorMes valor={t.mes} onChange={(m) => onChange({ ...t, mes: m })} /></Campo>
            <Campo label="Nombre" ayuda="Vacío = puesto por contratar" className="sm:col-span-2"><Input className="h-9" value={t.nombre} onChange={(e) => onChange({ ...t, nombre: e.target.value })} placeholder="POR CONTRATAR" /></Campo>
            <Campo label="Sueldo base *"><Input className="h-9 text-right" inputMode="decimal" value={t.sueldo} onChange={(e) => onChange({ ...t, sueldo: e.target.value })} placeholder="600,00" /></Campo>
            <div />
            <Campo label="Comisiones" ayuda={`Vacío = ${pct(p.pct_comision)} % del sueldo`}><Input className="h-9 text-right" inputMode="decimal" value={t.comisiones} onChange={(e) => onChange({ ...t, comisiones: e.target.value })} placeholder={k ? fmtN(k.comisiones) : ""} /></Campo>
            <Campo label="Horas extras" ayuda={`Vacío = ${pct(p.pct_horas_extras)} % de comisiones`}><Input className="h-9 text-right" inputMode="decimal" value={t.horas} onChange={(e) => onChange({ ...t, horas: e.target.value })} placeholder={k ? fmtN(k.horas_extras) : ""} /></Campo>
            {k && (
              <p className="self-end text-sm sm:col-span-2">Costo mensual <b>{fmt(k.total_mensual)}</b> · {k.meses} meses = <b>{fmt(k.total_anual)}</b></p>
            )}
          </div>
        );
      })()}

      {t.tipo === "modificar" && (() => {
        const c = P.colaboradores.find((x) => x.id === t.colab)!;
        return (
          <div className="grid gap-3 sm:grid-cols-4">
            <Campo label="Colaborador" className="sm:col-span-4">
              <SelectorColaborador M={M} P={P} valor={t.colab} onChange={(v) => {
                const n = P.colaboradores.find((x) => x.id === v)!;
                onChange({ ...t, colab: v, agencia: n.agencia_id, sueldo: fmtN(n.sueldo_base), mesIngreso: n.mes_ingreso, mesSalida: n.mes_salida ?? 12,
                  comisiones: textoOpcional(n.comisiones), horas: textoOpcional(n.horas_extras), sbu: textoOpcional(n.sueldo_basico) });
              }} />
            </Campo>
            <Campo label="Sueldo base" ayuda={`Actual: ${fmt(c.sueldo_base)}`}><Input className="h-9 text-right" inputMode="decimal" value={t.sueldo} onChange={(e) => onChange({ ...t, sueldo: e.target.value })} /></Campo>
            <Campo label="Agencia" ayuda={t.agencia !== c.agencia_id ? "Traslado" : undefined}><SelectorAg M={M} valor={t.agencia} onChange={(v) => onChange({ ...t, agencia: v })} /></Campo>
            <Campo label="Cuesta desde"><SelectorMes valor={t.mesIngreso} onChange={(m) => onChange({ ...t, mesIngreso: m })} /></Campo>
            <Campo label="Hasta"><SelectorMes valor={t.mesSalida} desde={t.mesIngreso} onChange={(m) => onChange({ ...t, mesSalida: m })} /></Campo>
            <Campo label="Comisiones propias" ayuda={`Vacío = ${pct(p.pct_comision)} % del sueldo`}><Input className="h-9 text-right" inputMode="decimal" value={t.comisiones} onChange={(e) => onChange({ ...t, comisiones: e.target.value })} /></Campo>
            <Campo label="Horas extras propias" ayuda={`Vacío = ${pct(p.pct_horas_extras)} % de comisiones`}><Input className="h-9 text-right" inputMode="decimal" value={t.horas} onChange={(e) => onChange({ ...t, horas: e.target.value })} /></Campo>
            <Campo label="Sueldo básico propio" ayuda={`Vacío = ${fmt(p.sueldo_basico)} del año`}><Input className="h-9 text-right" inputMode="decimal" value={t.sbu} onChange={(e) => onChange({ ...t, sbu: e.target.value })} /></Campo>
            <p className="self-end text-sm">Hoy cuesta <b>{fmt(c.calculo.total_mensual)}</b> al mes</p>
          </div>
        );
      })()}

      {t.tipo === "baja" && (
        <div className="grid gap-3 sm:grid-cols-4">
          <Campo label="Colaborador" className="sm:col-span-3"><SelectorColaborador M={M} P={P} valor={t.colab} onChange={(v) => onChange({ ...t, colab: v })} /></Campo>
          <Campo label="Deja de costar desde"><SelectorMes valor={t.desde} onChange={(m) => onChange({ ...t, desde: m })} /></Campo>
          {t.colab && (
            <p className="text-sm text-muted-foreground sm:col-span-4">
              {t.desde <= (P.colaboradores.find((c) => c.id === t.colab)?.mes_ingreso ?? 1)
                ? "Sale del presupuesto todo el año."
                : `Se presupuesta hasta ${MESES[t.desde - 2].toLowerCase()}.`}
            </p>
          )}
        </div>
      )}

      {t.tipo === "parametros" && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo label="Sueldo básico del año ($)" ayuda="Décimo cuarto de quienes no tienen uno propio"><Input className="h-9 text-right" inputMode="decimal" value={t.sbu} onChange={(e) => onChange({ ...t, sbu: e.target.value })} /></Campo>
          <Campo label="Comisiones (% del sueldo)"><Input className="h-9 text-right" inputMode="decimal" value={t.com} onChange={(e) => onChange({ ...t, com: e.target.value })} /></Campo>
          <Campo label="Horas extras (% de comisiones)"><Input className="h-9 text-right" inputMode="decimal" value={t.he} onChange={(e) => onChange({ ...t, he: e.target.value })} /></Campo>
          <Campo label="Aporte patronal (%)"><Input className="h-9 text-right" inputMode="decimal" value={t.aporte} onChange={(e) => onChange({ ...t, aporte: e.target.value })} /></Campo>
          <Campo label="Fondo de reserva (%)"><Input className="h-9 text-right" inputMode="decimal" value={t.fondo} onChange={(e) => onChange({ ...t, fondo: e.target.value })} /></Campo>
          <Campo label="SECAP-IECE (%)"><Input className="h-9 text-right" inputMode="decimal" value={t.secap} onChange={(e) => onChange({ ...t, secap: e.target.value })} /></Campo>
          <p className="text-xs text-muted-foreground sm:col-span-3">Afecta a todos los colaboradores que usan el valor general (no a quienes tienen un valor propio).</p>
        </div>
      )}
    </div>
  );
}

const BASE = {
  id: "vista", anio: 0, agencia_id: "", nombre: "", cargo: "", vacante: true, activo: true, orden: 0,
  mes_ingreso: 1, mes_salida: null, sueldo_base: 0, comisiones: null, horas_extras: null, sueldo_basico: null,
};
