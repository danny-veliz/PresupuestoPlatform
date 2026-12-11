import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Database, FileDown, FileSpreadsheet, Save, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Aviso, Cargando, Encabezado, ErrorCarga } from "@/components/comunes";
import { useAuth } from "@/contexts/AuthContext";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { mensajeError, useModelo, useRefrescar } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { archivoXlsx, exportarExcel, leerLibro, type Libro } from "@/lib/excel";
import { MESES, TODOS_MESES, fechaCorta, fechaHora, fmt, parseNumero } from "@/lib/formato";
import {
  clasificarCodigo, detectarColumnas, indiceDigitos, periodoArchivo, procesarCarga, valorFila, valoresParaGuardar,
  type Columnas, type Filas, type ResultadoAgencia,
} from "@/lib/importador";
import type { ModeloPresupuesto } from "@/lib/presupuesto";
import { nombreSeguro } from "@/lib/reforma";
import type { CargaEjecucion, TipoValorEjecucion } from "@/lib/tipos";
import { cn } from "@/lib/utils";

/** ¿El core ya tiene el último día del mes? (si no, el mes está en curso). */
const mesCerrado = (ultimaFecha: string, anio: number, mes: number) => ultimaFecha >= new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);

const letra = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));

export default function CargarReporte() {
  const { anio, ejercicio } = useEjercicio();
  const { data, isLoading, error } = useModelo(anio);
  if (isLoading) return <Cargando />;
  if (error) return <ErrorCarga error={error} />;
  if (!data || !anio) return null;
  return <Asistente M={data.modelo} cargas={data.cargas} anio={anio} abierto={ejercicio?.estado === "aprobado" || ejercicio?.estado === "borrador"} />;
}

function Asistente({ M, cargas, anio, abierto }: { M: ModeloPresupuesto; cargas: CargaEjecucion[]; anio: number; abierto: boolean }) {
  const navigate = useNavigate();
  const refrescar = useRefrescar();
  const digitos = useMemo(() => indiceDigitos(M.hojas), [M]);
  const [agencia, setAgencia] = useState(M.agencias[0].id);
  const siguienteMes = (ag: string) => TODOS_MESES.find((m) => !M.tieneCarga(ag, m)) ?? 12;
  const [mes, setMes] = useState(() => siguienteMes(M.agencias[0].id));
  const [tipo, setTipo] = useState<TipoValorEjecucion>("movimiento");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [libro, setLibro] = useState<Libro | null>(null);
  const [hoja, setHoja] = useState("");
  const [filas, setFilas] = useState<Filas>([]);
  const [col, setCol] = useState<Columnas | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [reemplazo, setReemplazo] = useState<string[] | null>(null);
  const [detalle, setDetalle] = useState<CargaEjecucion | null>(null);
  const [periodo, setPeriodo] = useState<{ mes: number | null; anio: number | null }>({ mes: null, anio: null });
  const [otroAnio, setOtroAnio] = useState(false);
  const [trayendo, setTrayendo] = useState(false);
  /** Datos traídos del sistema contable (no de un archivo subido). */
  const [delCore, setDelCore] = useState<{ ultimaFecha: string } | null>(null);

  const resultado = useMemo(() => (col ? procesarCarga(filas, col, agencia, digitos) : null), [filas, col, agencia, digitos]);
  const agsResultado = resultado ? Object.keys(resultado.porAgencia) : [];

  const elegirHoja = (lb: Libro, h: string) => {
    setHoja(h);
    analizar(lb.filas(h));
  };

  const analizar = (f: Filas) => {
    setFilas(f);
    const c = detectarColumnas(f, digitos, M.agencias);
    setCol(c);
    // El archivo del core trae varias agencias: si se reconoce más de una, "varias";
    // si solo una (p. ej. un jefe de agencia, que solo ve la suya), esa.
    const ags = [...new Set(Object.values(c.mapaAg).filter(Boolean))];
    if (c.cAg >= 0 && ags.length > 1) setAgencia("varias");
    else if (c.cAg >= 0 && ags.length === 1) setAgencia(ags[0]);
    if (c.modo === "debcred") setTipo("movimiento");
    const p = periodoArchivo(f, c);
    setPeriodo(p);
    setOtroAnio(false);
    if (p.mes) setMes(p.mes);
  };

  // Directo del core (función core-saldos): mismas columnas que el Excel que
  // preparaba TI, así que pasa por la misma vista previa y validaciones.
  const traerDelCore = async () => {
    setTrayendo(true);
    try {
      const { data, error } = await supabase.functions.invoke("core-saldos", { body: { anio, mes, agencia } });
      let msg = (data as { error?: string } | null)?.error;
      if (error && !msg) {
        const ctx = (error as { context?: Response }).context;
        msg = (await ctx?.json?.().catch(() => null))?.error ?? mensajeError(error);
      }
      if (msg) throw new Error(msg);
      const r = data as { filas: Filas; ultimaFecha: string | null };
      if (!r.ultimaFecha || r.filas.length < 2) throw new Error(`El sistema contable no tiene movimientos de ${MESES[mes - 1].toLowerCase()} ${anio}.`);
      const nombre = `Sistema contable ${MESES[mes - 1]} ${anio}${agencia !== "varias" ? ` ${M.nombreAgencia(agencia)}` : ""}.xlsx`;
      // Lo traído queda como respaldo de la carga, igual que un archivo subido.
      setArchivo(await archivoXlsx(nombre, "Sistema contable", r.filas));
      setLibro(null);
      setHoja("Sistema contable");
      setDelCore({ ultimaFecha: r.ultimaFecha });
      analizar(r.filas);
    } catch (e) {
      toast.error(mensajeError(e));
    } finally {
      setTrayendo(false);
    }
  };

  const leer = async (f: File | undefined) => {
    if (!f) return;
    try {
      const lb = await leerLibro(f);
      setArchivo(f);
      setLibro(lb);
      setDelCore(null);
      elegirHoja(lb, lb.hojas[0]);
    } catch (e) {
      console.error(e);
      toast.error("No se pudo leer el archivo. Verifica que sea un Excel o CSV válido.");
    }
  };

  const limpiar = () => {
    setPeriodo({ mes: null, anio: null });
    setArchivo(null);
    setLibro(null);
    setDelCore(null);
    setFilas([]);
    setCol(null);
  };

  const intentarGuardar = () => {
    const existentes = agsResultado.filter((a) => M.tieneCarga(a, mes));
    if (existentes.length) setReemplazo(existentes);
    else void guardar(false);
  };

  const guardar = async (reemplazar: boolean) => {
    setReemplazo(null);
    if (!resultado || !archivo) return;
    setGuardando(true);
    const hechas: string[] = [];
    try {
      for (const ag of agsResultado) {
        const r = resultado.porAgencia[ag];
        // El archivo original queda como respaldo de la carga.
        const path = `${anio}/${mes}/${ag}/${crypto.randomUUID()}-${nombreSeguro(archivo.name)}`;
        const sub = await supabase.storage.from("reportes").upload(path, archivo, { upsert: false, contentType: archivo.type || "application/octet-stream" });
        const { error } = await supabase.rpc("registrar_ejecucion", {
          _anio: anio, _mes: mes, _agencia: ag, _tipo_valor: tipo,
          _archivo_nombre: archivo.name, _archivo_path: sub.error ? null : path,
          _signo_invertido: col!.invertir,
          _resumen: {
            cuentas_plan: r.n.plan, subcuentas: r.n.sub, no_presupuestadas: Object.keys(r.extras).length, ingresos: r.ingresos, gastos: r.gastos, hoja,
            valor_del_mes: col!.modo === "debcred" ? "debito_menos_credito" : "columna",
            periodo_archivo: periodo,
            origen: delCore ? "sistema_contable" : "archivo",
            ...(delCore ? { datos_hasta: delCore.ultimaFecha } : {}),
            control_saldo_inicial: controlSaldoInicial(M, r, mes, col!),
          },
          _valores: valoresParaGuardar(r, (c) => M.nombreCuenta(c)),
          _reemplazar: reemplazar,
        });
        if (error) throw new Error(`${M.nombreAgencia(ag)}: ${error.message}`);
        hechas.push(M.nombreAgencia(ag));
      }
      await refrescar("modelo");
      toast.success(`${MESES[mes - 1]} cargado para ${hechas.join(", ")}.`);
      navigate(`/ejecucion${agsResultado.length === 1 ? `?ambito=${agsResultado[0]}` : ""}`);
    } catch (e) {
      if (hechas.length) await refrescar("modelo");
      toast.error(mensajeError(e) + (hechas.length ? ` (sí se guardó: ${hechas.join(", ")})` : ""));
    } finally {
      setGuardando(false);
    }
  };

  const plantilla = async () => {
    const ag = agencia === "varias" ? M.agencias[0].id : agencia;
    await exportarExcel(`Plantilla_ejecucion_${M.nombreAgencia(ag)}.xlsx`, [{
      nombre: "Ejecución",
      anchos: [16, 50, 16],
      filas: [["Código", "Nombre de la cuenta", "Valor"], ...M.cuentasDe(ag).map((c) => [c, M.nombreCuenta(c), null])],
    }]);
  };

  const cambiarCol = (k: "cCod" | "cVal" | "cNom" | "cAg" | "cDeb" | "cCred", v: number) => setCol((c) => (c ? { ...c, [k]: v } : c));
  const anioDistinto = periodo.anio !== null && periodo.anio !== anio;
  const ncol = Math.max(0, ...filas.slice(0, 300).map((r) => r?.length ?? 0));

  return (
    <div className="space-y-5">
      <Encabezado titulo="Cargar reporte contable" descripcion="Trae los saldos del mes directo del sistema contable o, si hace falta, sube un reporte en Excel o CSV. Se reconocen las cuentas del presupuesto aunque vengan con otro formato de código, con subcuentas o con filas de totales.">
        <Button variant="outline" size="sm" onClick={plantilla}><FileDown className="mr-1.5 h-4 w-4" /> Plantilla de ejemplo</Button>
      </Encabezado>

      {!abierto && <Aviso tono="alerta">El ejercicio {anio} no está abierto: no se pueden cargar reportes.</Aviso>}

      {/* Estado del año */}
      <Card>
        <CardHeader className="pb-2"><CardTitle className="font-display text-lg">Meses cargados en {anio}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-xs">
            <thead><tr><th />{MESES.map((m) => <th key={m} className="px-1 pb-1 font-medium text-muted-foreground">{m.slice(0, 3)}</th>)}</tr></thead>
            <tbody>
              {M.agencias.map((a) => (
                <tr key={a.id}>
                  <td className="pr-3 font-medium">{a.nombre}</td>
                  {TODOS_MESES.map((m) => {
                    const c = cargas.find((x) => x.agencia_id === a.id && x.mes === m);
                    return (
                      <td key={m} className="p-0.5">
                        <button
                          className={cn("h-8 w-full rounded text-[11px] font-medium transition", c ? "bg-success text-success-foreground hover:opacity-80" : "bg-muted text-muted-foreground hover:bg-accent", mes === m && (agencia === a.id || agencia === "varias") && "ring-2 ring-primary")}
                          onClick={() => (c ? setDetalle(c) : (setAgencia(a.id), setMes(m)))}
                          title={c ? `Cargado: ${c.archivo_nombre}` : `Cargar ${MESES[m - 1]} de ${a.nombre}`}
                        >
                          {c ? "✓" : "+"}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Paso 1 */}
      <Card>
        <CardHeader className="pb-3"><CardTitle className="font-display text-lg">1. ¿Qué reporte vas a cargar?</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Agencia</Label>
            <Select value={agencia} onValueChange={(v) => { setAgencia(v); if (v !== "varias") setMes(siguienteMes(v)); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {M.agencias.map((a) => <SelectItem key={a.id} value={a.id}>{a.nombre}</SelectItem>)}
                <SelectItem value="varias">Varias (el reporte tiene columna de agencia)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Mes</Label>
            <Select value={String(mes)} onValueChange={(v) => setMes(Number(v))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{MESES.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m} {anio}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Los valores del reporte son</Label>
            <Select value={tipo} onValueChange={(v) => setTipo(v as TipoValorEjecucion)} disabled={col?.modo === "debcred"}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="movimiento">Movimiento del mes</SelectItem>
                <SelectItem value="acumulado">Saldo acumulado del año</SelectItem>
              </SelectContent>
            </Select>
            {col?.modo === "debcred"
              ? <p className="text-xs text-muted-foreground">El archivo trae débito y crédito: el valor del mes es Débito − Crédito.</p>
              : tipo === "acumulado" && <p className="text-xs text-muted-foreground">Se resta lo de los meses anteriores para obtener el mes. Deben estar cargados.</p>}
          </div>
        </CardContent>
      </Card>

      {/* Paso 2 */}
      <Card>
        <CardHeader className="pb-3"><CardTitle className="font-display text-lg">2. Trae los datos del sistema contable</CardTitle></CardHeader>
        <CardContent>
          {archivo ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
              {delCore ? <Database className="h-5 w-5 text-primary" /> : <FileSpreadsheet className="h-5 w-5 text-primary" />}
              <span className="font-medium">{archivo.name}</span>
              {libro && libro.hojas.length > 1 && (
                <Select value={hoja} onValueChange={(h) => elegirHoja(libro, h)}>
                  <SelectTrigger className="h-8 w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>{libro.hojas.map((h) => <SelectItem key={h} value={h}>Hoja: {h}</SelectItem>)}</SelectContent>
                </Select>
              )}
              <Button variant="ghost" size="sm" className="ml-auto" onClick={limpiar}><X className="mr-1 h-4 w-4" /> {delCore ? "Descartar" : "Cambiar archivo"}</Button>
            </div>
          ) : null}
          {delCore && !mesCerrado(delCore.ultimaFecha, anio, mes) && (
            <div className="mt-3"><Aviso tono="alerta">
              {MESES[mes - 1]} todavía no termina en el sistema contable: hay datos hasta el <b>{fechaCorta(delCore.ultimaFecha)}</b>.
              Puedes guardarlo como avance y volver a traerlo después del cierre; se reemplazará.
            </Aviso></div>
          )}
          {archivo && periodo.mes && !anioDistinto && (
            <p className="mt-2 text-sm text-muted-foreground">El archivo es de <b>{MESES[periodo.mes - 1].toLowerCase()} {periodo.anio ?? ""}</b>: se cargará en ese mes.</p>
          )}
          {archivo && anioDistinto && (
            <div className="mt-3 space-y-2">
              <Aviso tono="mal">
                El archivo es de <b>{periodo.mes ? MESES[periodo.mes - 1].toLowerCase() + " " : ""}{periodo.anio}</b> y estás cargando el ejercicio <b>{anio}</b>.
                Normalmente es un error: baja del core el mes correcto.
              </Aviso>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={otroAnio} onCheckedChange={(v) => setOtroAnio(!!v)} /> Entiendo, cargarlo igual en {MESES[mes - 1].toLowerCase()} {anio}
              </label>
            </div>
          )}
          {!archivo && (
            <div className="flex flex-wrap items-center gap-4 rounded-lg border bg-primary/5 p-4">
              <Database className="h-7 w-7 shrink-0 text-primary" />
              <div className="min-w-[220px] flex-1 text-sm">
                <p className="font-medium">
                  Saldos de {MESES[mes - 1].toLowerCase()} {anio} · {agencia === "varias" ? "todas las agencias" : M.nombreAgencia(agencia)}
                </p>
                <p className="text-muted-foreground">Se leen directo del sistema contable (débito, crédito y saldos de las cuentas 4 y 5). Antes de guardar verás la vista previa.</p>
              </div>
              <Button disabled={trayendo || !abierto} onClick={() => void traerDelCore()}>
                <Database className="mr-1.5 h-4 w-4" /> {trayendo ? "Consultando…" : "Traer del sistema contable"}
              </Button>
            </div>
          )}
          {!archivo && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-muted-foreground">O sube un archivo Excel o CSV</summary>
            <label className="mt-2 flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed p-8 text-center transition hover:border-primary hover:bg-accent/40"
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void leer(e.dataTransfer.files[0]); }}>
              <Upload className="h-7 w-7 text-primary" />
              <span className="font-medium">Arrastra aquí el Excel del sistema contable o haz clic para elegirlo</span>
              <span className="text-xs text-muted-foreground">.xlsx, .xls o .csv</span>
              <input type="file" className="sr-only" accept=".xlsx,.xls,.csv" onChange={(e) => void leer(e.target.files?.[0])} />
            </label>
            </details>
          )}
        </CardContent>
      </Card>

      {/* Pasos 3 y 4 */}
      {col && resultado && (
        <>
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="font-display text-lg">3. Confirma las columnas</CardTitle>
              <p className="text-sm text-muted-foreground">Las detectamos automáticamente: <span className="rounded bg-primary/15 px-1">verde</span> es el código de cuenta y <span className="rounded bg-warning/20 px-1">amarillo</span> lo que forma el valor del mes. Se cruzan solo las cuentas del presupuesto; el resto del plan de cuentas (activos, pasivos…) se ignora.</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <SelectorColumna etiqueta="Código de cuenta *" valor={col.cCod} ncol={ncol} filas={filas} enc={col.enc} onChange={(v) => cambiarCol("cCod", v)} />
                <div className="space-y-1.5">
                  <Label className="text-xs">Valor del mes *</Label>
                  <Select value={col.modo} onValueChange={(v) => setCol({ ...col, modo: v as Columnas["modo"] })}>
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="debcred">Débito − Crédito</SelectItem>
                      <SelectItem value="columna">Una sola columna</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {col.modo === "debcred" ? (
                  <>
                    <SelectorColumna etiqueta="Débito *" valor={col.cDeb} ncol={ncol} filas={filas} enc={col.enc} onChange={(v) => cambiarCol("cDeb", v)} />
                    <SelectorColumna etiqueta="Crédito *" valor={col.cCred} ncol={ncol} filas={filas} enc={col.enc} onChange={(v) => cambiarCol("cCred", v)} />
                  </>
                ) : (
                  <SelectorColumna etiqueta="Columna de valor *" valor={col.cVal} ncol={ncol} filas={filas} enc={col.enc} onChange={(v) => cambiarCol("cVal", v)} />
                )}
                <SelectorColumna etiqueta="Nombre de cuenta" valor={col.cNom} ncol={ncol} filas={filas} enc={col.enc} onChange={(v) => cambiarCol("cNom", v)} opcional />
                {agencia === "varias" && <SelectorColumna etiqueta="Agencia *" valor={col.cAg} ncol={ncol} filas={filas} enc={col.enc} onChange={(v) => cambiarCol("cAg", v)} opcional />}
              </div>
              {agencia === "varias" && col.cAg >= 0 && (
                <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3">
                  <p className="text-sm font-medium sm:col-span-3">¿A qué agencia corresponde cada valor de esa columna?</p>
                  {Object.keys(col.mapaAg).slice(0, 30).map((d) => (
                    <div key={d} className="space-y-1">
                      <Label className="text-xs text-muted-foreground">“{d}”</Label>
                      <Select value={col.mapaAg[d] || "_"} onValueChange={(v) => setCol({ ...col, mapaAg: { ...col.mapaAg, [d]: v === "_" ? "" : v } })}>
                        <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="_">Ignorar</SelectItem>
                          {M.agencias.map((a) => <SelectItem key={a.id} value={a.id}>{a.nombre}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
                </div>
              )}
              <Vista filas={filas} col={col} digitos={digitos} ncol={ncol} agencia={agencia} />
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={col.invertir} onCheckedChange={(v) => setCol({ ...col, invertir: !!v })} />
                Los ingresos (cuentas 5) vienen con signo negativo: convertirlos a positivo
              </label>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="font-display text-lg">4. Revisa y guarda</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {agsResultado.length === 0 ? (
                <Aviso tono="mal">No se reconoció ninguna cuenta del presupuesto. Revisa que la columna de código sea la correcta.</Aviso>
              ) : (
                <div className="grid gap-3 sm:grid-cols-3">
                  {agsResultado.map((ag) => {
                    const r = resultado.porAgencia[ag];
                    const p = M.totales(ag, [mes]);
                    return (
                      <div key={ag} className="rounded-lg border p-3 text-sm">
                        <p className="font-display text-lg font-bold">{M.nombreAgencia(ag)} · {MESES[mes - 1]}</p>
                        <p className="text-muted-foreground">{r.n.plan + r.n.sub} cuentas reconocidas</p>
                        {tipo === "movimiento" ? (
                          <>
                            <p className="mt-1 flex justify-between"><span>Ingresos</span><span className="tabular-nums">{fmt(r.ingresos)} <span className="text-xs text-muted-foreground">/ {fmt(p.ingresos, 0)}</span></span></p>
                            <p className="flex justify-between"><span>Gastos</span><span className="tabular-nums">{fmt(r.gastos)} <span className="text-xs text-muted-foreground">/ {fmt(p.gastos, 0)}</span></span></p>
                          </>
                        ) : (
                          <p className="mt-1 text-xs text-muted-foreground">Acumulado: ingresos {fmt(r.ingresos)}, gastos {fmt(r.gastos)}</p>
                        )}
                        <ControlSaldoInicial M={M} r={r} mes={mes} col={col} />
                        {M.tieneCarga(ag, mes) && <p className="mt-1 text-xs font-medium text-warning">Ya hay un reporte de este mes: se reemplazará.</p>}
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="text-sm text-muted-foreground">
                {resultado.n.plan} filas coinciden con cuentas del presupuesto
                {resultado.n.sub ? ` · ${resultado.n.sub} subcuentas se sumaron a su cuenta` : ""}
                {resultado.n.grupo ? ` · ${resultado.n.grupo} filas de totales ignoradas (para no duplicar)` : ""}
                {resultado.n.fuera ? ` · ${resultado.n.fuera} filas de balance (activos, pasivos…) ignoradas` : ""}
                {resultado.n.sinAgencia ? ` · ${resultado.n.sinAgencia} filas sin agencia` : ""}
                {resultado.n.otrasAgencias ? ` · ${resultado.n.otrasAgencias} filas de otras agencias ignoradas` : ""}.
              </p>
              {(() => {
                const nuevas = agsResultado.flatMap((ag) => Object.entries(resultado.porAgencia[ag].extras).map(([c, x]) => ({ c, ...x, ag })));
                return nuevas.length > 0 ? (
                  <Aviso tono="alerta">
                    <b>{nuevas.length} cuenta{nuevas.length > 1 ? "s" : ""} con movimiento fuera del presupuesto</b>
                    <ul className="mt-1 space-y-0.5 text-xs">
                      {nuevas.slice(0, 8).map((x) => <li key={x.ag + x.c}><span className="font-mono">{x.c}</span> {x.nombre} ({M.nombreAgencia(x.ag)}): {fmt(x.valor)}</li>)}
                      {nuevas.length > 8 && <li>…</li>}
                    </ul>
                    <p className="mt-1 text-xs">Se guardan y aparecen como “No presupuestada” en la ejecución.</p>
                  </Aviso>
                ) : null;
              })()}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={limpiar}>Cancelar</Button>
                <Button disabled={!agsResultado.length || guardando || !abierto || (anioDistinto && !otroAnio)} onClick={intentarGuardar}>
                  <Save className="mr-1.5 h-4 w-4" /> {guardando ? "Guardando…" : `Guardar ejecución de ${MESES[mes - 1]}`}
                </Button>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      <AlertDialog open={!!reemplazo} onOpenChange={(o) => !o && setReemplazo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reemplazar datos existentes</AlertDialogTitle>
            <AlertDialogDescription>
              {MESES[mes - 1]} ya está cargado para {reemplazo?.map((a) => M.nombreAgencia(a)).join(", ")}. ¿Reemplazarlo con este archivo? El reporte anterior queda en la bitácora.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void guardar(true)}>Reemplazar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {detalle && <DetalleCarga c={detalle} M={M} abierto={abierto} onClose={() => setDetalle(null)} onReemplazar={() => { setAgencia(detalle.agencia_id); setMes(detalle.mes); setDetalle(null); limpiar(); }} />}
    </div>
  );
}

function SelectorColumna({ etiqueta, valor, ncol, filas, enc, onChange, opcional }: { etiqueta: string; valor: number; ncol: number; filas: Filas; enc: number; onChange: (v: number) => void; opcional?: boolean }) {
  const titulo = (i: number) => {
    const t = enc >= 0 ? String(filas[enc]?.[i] ?? "").trim() : "";
    return `${letra(i)}${t ? ` · ${t}` : ""}`;
  };
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{etiqueta}</Label>
      <Select value={String(valor)} onValueChange={(v) => onChange(Number(v))}>
        <SelectTrigger className="h-9"><SelectValue placeholder="Elige" /></SelectTrigger>
        <SelectContent>
          {opcional && <SelectItem value="-1">— ninguna —</SelectItem>}
          {Array.from({ length: ncol }, (_, i) => <SelectItem key={i} value={String(i)}>{titulo(i)}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

function Vista({ filas, col, digitos, ncol, agencia }: { filas: Filas; col: Columnas; digitos: Map<string, string>; ncol: number; agencia: string }) {
  // Primero filas que se cruzan con el presupuesto (en el archivo del core vienen después de cientos de cuentas de balance).
  const deLaAgencia = (r: Filas[number]) => agencia === "varias" || col.cAg < 0 || col.mapaAg[String(r?.[col.cAg] ?? "").trim()] === agencia;
  const conDatos = filas.slice(col.enc + 1).filter((r) => r?.some((x) => x !== "" && x != null) && deLaAgencia(r));
  const usadas = conDatos.filter((r) => ["plan", "subcuenta"].includes(clasificarCodigo(r[col.cCod], digitos).tipo));
  const muestra = [...usadas.slice(0, 10), ...conDatos.filter((r) => !usadas.includes(r)).slice(0, usadas.length ? 2 : 12)];
  const esValor = (i: number) => (col.modo === "debcred" ? i === col.cDeb || i === col.cCred : i === col.cVal);
  const etiqueta = { plan: "Cuenta", subcuenta: "Subcuenta", grupo: "Total", fuera: "Ignorada", nueva: "No presup." } as const;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-xs">
        <thead className="bg-muted/50">
          <tr>
            <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">Se toma como</th>
            {Array.from({ length: Math.min(ncol, 10) }, (_, i) => (
              <th key={i} className={cn("px-2 py-1.5 text-left font-medium", i === col.cCod && "bg-primary/15", esValor(i) && "bg-warning/20")}>
                {letra(i)}{col.enc >= 0 && filas[col.enc]?.[i] ? ` · ${String(filas[col.enc][i]).slice(0, 18)}` : ""}
              </th>
            ))}
            <th className="bg-warning/30 px-2 py-1.5 text-right font-semibold">Valor del mes</th>
          </tr>
        </thead>
        <tbody>
          {muestra.map((r, k) => {
            const t = clasificarCodigo(r[col.cCod], digitos).tipo;
            return (
              <tr key={k} className={cn("border-t", (t === "grupo" || t === "fuera") && "text-muted-foreground line-through decoration-muted-foreground/40")}>
                <td className="px-2 py-1"><span className={cn("rounded px-1.5 py-0.5", t === "plan" || t === "subcuenta" ? "bg-success/10 text-success" : t === "nueva" ? "bg-warning/15" : "bg-muted")}>{etiqueta[t]}</span></td>
                {Array.from({ length: Math.min(ncol, 10) }, (_, i) => (
                  <td key={i} className={cn("max-w-[220px] truncate px-2 py-1", i === col.cCod && "bg-primary/5 font-mono", esValor(i) && "bg-warning/10 text-right tabular-nums")}>
                    {esValor(i) && r[i] !== "" ? fmt(parseNumero(r[i])) : String(r[i] ?? "")}
                  </td>
                ))}
                <td className="bg-warning/15 px-2 py-1 text-right font-semibold tabular-nums">{t === "plan" || t === "subcuenta" || t === "nueva" ? fmt(valorFila(r, col)) : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DetalleCarga({ c, M, abierto: abiertoAnio, onClose, onReemplazar }: { c: CargaEjecucion; M: ModeloPresupuesto; abierto: boolean; onClose: () => void; onReemplazar: () => void }) {
  const { user, hasRole } = useAuth();
  // Un jefe de agencia solo reemplaza o quita lo que cargó él mismo (la base lo exige igual).
  const esJefe = hasRole("jefe_agencia") && !hasRole("gerencia") && !hasRole("contabilidad");
  const abierto = abiertoAnio && (!esJefe || c.cargado_por === user?.id);
  const refrescar = useRefrescar();
  const [borrando, setBorrando] = useState(false);
  const real = M.totales(c.agencia_id, [c.mes], "real");
  const pres = M.totales(c.agencia_id, [c.mes]);
  const resumen = c.resumen as { cuentas_plan?: number; subcuentas?: number; no_presupuestadas?: number };

  const borrar = async () => {
    setBorrando(true);
    const { error } = await supabase.rpc("eliminar_ejecucion", { _id: c.id });
    setBorrando(false);
    if (error) return toast.error(mensajeError(error));
    toast.success(`Se eliminó ${MESES[c.mes - 1]} de ${M.nombreAgencia(c.agencia_id)}.`);
    await refrescar("modelo");
    onClose();
  };

  const descargar = async () => {
    if (!c.archivo_path) return;
    const { data, error } = await supabase.storage.from("reportes").createSignedUrl(c.archivo_path, 120, { download: c.archivo_nombre });
    if (error || !data) return toast.error("No se pudo descargar: " + mensajeError(error));
    void supabase.rpc("registrar_evento_auditoria", { _accion: "descargar_reporte", _detalle: { carga: c.id } });
    window.location.href = data.signedUrl;
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">{M.nombreAgencia(c.agencia_id)} · {MESES[c.mes - 1]} {c.anio}</DialogTitle>
          <DialogDescription>Cargado por {c.cargado_por_nombre} el {fechaHora(c.cargado_at)}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Archivo</dt><dd className="truncate">{c.archivo_nombre}</dd>
          <dt className="text-muted-foreground">Tipo de valores</dt><dd>{c.tipo_valor === "acumulado" ? "Saldo acumulado" : "Movimiento del mes"}</dd>
          <dt className="text-muted-foreground">Cuentas reconocidas</dt><dd>{(resumen.cuentas_plan ?? 0) + (resumen.subcuentas ?? 0)}</dd>
          <dt className="text-muted-foreground">No presupuestadas</dt><dd>{resumen.no_presupuestadas ?? 0}</dd>
          <dt className="text-muted-foreground">Ingresos del mes</dt><dd className="tabular-nums">{fmt(real.ingresos)} <span className="text-xs text-muted-foreground">/ {fmt(pres.ingresos, 0)}</span></dd>
          <dt className="text-muted-foreground">Gastos del mes</dt><dd className="tabular-nums">{fmt(real.gastos)} <span className="text-xs text-muted-foreground">/ {fmt(pres.gastos, 0)}</span></dd>
        </dl>
        <DialogFooter className="gap-2 sm:justify-between">
          {abierto && <Button variant="ghost" className="text-destructive" disabled={borrando} onClick={borrar}><Trash2 className="mr-1.5 h-4 w-4" /> Eliminar</Button>}
          <div className="flex gap-2">
            {c.archivo_path && <Button variant="outline" onClick={descargar}><FileDown className="mr-1.5 h-4 w-4" /> Archivo</Button>}
            {abierto && <Button onClick={onReemplazar}><Upload className="mr-1.5 h-4 w-4" /> Reemplazar</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * El reporte del core trae el saldo al inicio del mes. Si los meses anteriores
 * ya están cargados, ese saldo debería ser la suma de lo cargado: si no, es que
 * Contabilidad registró ajustes en meses ya cerrados.
 */
function controlSaldoInicial(M: ModeloPresupuesto, r: ResultadoAgencia, mes: number, col: Columnas) {
  if (col.cIni < 0 || mes === 1) return null;
  const previos = TODOS_MESES.slice(0, mes - 1);
  if (!previos.every((m) => M.tieneCarga(r.agencia, m))) return { verificable: false as const, faltan: previos.filter((m) => !M.tieneCarga(r.agencia, m)) };
  const difs = Object.entries(r.iniciales)
    .map(([codigo, ini]) => ({ codigo, archivo: ini, cargado: M.valor(codigo, r.agencia, previos, "real") }))
    .map((x) => ({ ...x, dif: x.archivo - x.cargado }))
    .filter((x) => Math.abs(x.dif) >= 0.01)
    .sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif));
  return { verificable: true as const, cuentas: difs.length, diferencia: difs.reduce((s, x) => s + x.dif, 0), detalle: difs.slice(0, 10) };
}

function ControlSaldoInicial({ M, r, mes, col }: { M: ModeloPresupuesto; r: ResultadoAgencia; mes: number; col: Columnas }) {
  const c = controlSaldoInicial(M, r, mes, col);
  if (!c) return null;
  if (!c.verificable) {
    return <p className="mt-1 text-xs text-muted-foreground">Saldo inicial sin verificar: faltan {c.faltan.map((m) => MESES[m - 1].slice(0, 3)).join(", ")}.</p>;
  }
  if (c.cuentas === 0) return <p className="mt-1 text-xs text-success">✓ El saldo inicial coincide con los meses ya cargados.</p>;
  return (
    <details className="mt-1 text-xs text-warning">
      <summary className="cursor-pointer font-medium">
        {c.cuentas} cuenta{c.cuentas === 1 ? "" : "s"} con saldo inicial distinto a lo cargado ({fmt(c.diferencia)}): posibles ajustes en meses anteriores.
      </summary>
      <ul className="mt-1 space-y-0.5 text-muted-foreground">
        {c.detalle.map((x) => <li key={x.codigo}><span className="font-mono">{x.codigo}</span> {M.nombreCuenta(x.codigo)}: {fmt(x.dif)}</li>)}
      </ul>
    </details>
  );
}
