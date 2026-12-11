// Presupuesto (Matriz, Norte, Durán o Consolidado) a .xlsx con el formato
// institucional: el mismo esquema de la pestaña "PRESUPUESTO UNIFICADO" del
// Excel consolidado (Código, Cuenta, 12 meses, total, por agencia,
// comparativo con el año anterior; gastos primero y luego ingresos, con sus
// grupos 4.1, 4.5…) y la presentación del Rol Consolidado de Talento Humano:
// logo, encabezado verde de la COAC, tarjetas de resumen y cuatro firmas.
//
// Se usa ExcelJS (y no SheetJS) porque la versión libre de SheetJS no escribe
// estilos ni imágenes. Se carga solo al exportar.
//
// Los montos van SIN redondear (el formato solo muestra dos decimales) y las
// filas de grupo, totales y variaciones son fórmulas con su resultado ya
// calculado: el archivo cuadra al centavo con la pantalla y sigue vivo en Excel.
import type { Workbook, Worksheet, Fill, Borders, Font } from "exceljs";
import { MESES, TODOS_MESES } from "./formato";
import { CONSOLIDADO, type ModeloPresupuesto } from "./presupuesto";

const LOGO_URL = "/templates/logo-coac.png";

// Paleta de la cooperativa (la misma del sistema y del rol consolidado de RRHH).
const VERDE = "FF206C31";
const VERDE_OSCURO = "FF154A22";
const VERDE_VIVO = "FF009038";
const VERDE_50 = "FFEAF3EC";
const VERDE_TOTAL = "FFD9EBDD";
const VERDE_CLARO_TXT = "FFCFE6D6";
const OSCURO = "FF25211E";
const GRIS = "FF6F6B64";
const BORDE = "FFDCE5DE";
const BLANCO = "FFFFFFFF";

const FUENTE = "Calibri";
const FMT_MONTO = '#,##0.00;-#,##0.00;"–"';
const FMT_PCT = '0.00%;-0.00%;"–"';

/**
 * Quienes firman el presupuesto, en el orden del pie (como el rol consolidado).
 * El cuarto cambia con el ámbito: en una agencia firma su jefe.
 */
export const FIRMAS_PRESUPUESTO = [
  { nombre: "TNLGO. JOSÉ LLUMI GUAMBO", cargo: "PDTE. CONSEJO ADMINISTRACIÓN" },
  { nombre: "ING. ALFREDO PILATAXI Y.", cargo: "GERENTE GENERAL" },
  { nombre: "CPA. MA. TERESA YUNDA C.", cargo: "CONTADORA GENERAL" },
];
export const cuartaFirma = (consolidado: boolean, agencia: string) =>
  consolidado
    ? { nombre: "", cargo: "PDTE. CONSEJO DE VIGILANCIA" }
    : { nombre: "", cargo: `JEFE DE AGENCIA ${agencia.toUpperCase()}` };

export interface OpcionesPresupuestoExcel {
  modelo: ModeloPresupuesto;
  ambito: string;
  anio: number;
  /** Etiqueta del estado del ejercicio, ej. "Aprobado". */
  estado?: string;
  /** PNG del logo (ArrayBuffer). Si falta, el encabezado sale sin imagen. */
  logo?: ArrayBuffer | null;
  generado?: Date;
}

const relleno = (argb: string): Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const fuente = (extra: Partial<Font> = {}): Partial<Font> => ({ name: FUENTE, size: 9, color: { argb: OSCURO }, ...extra });
const lado = { style: "thin" as const, color: { argb: BORDE } };
const BORDES: Partial<Borders> = { top: lado, left: lado, bottom: lado, right: lado };

/** 1 → A, 27 → AA. */
export function letra(col: number): string {
  let n = col;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Grupo de primer nivel de una cuenta (4.5.01.05 → 4.5), como la hoja Unificado. */
export function grupoDe(codigo: string): string | null {
  const p = codigo.split(".");
  return p.length > 2 ? p.slice(0, 2).join(".") : null;
}

interface Columna {
  titulo: string;
  ancho: number;
  banda: string;
  /** Valor de una cuenta. */
  valor?: (c: string) => number;
  /** Fórmula de la fila (r = número de fila) cuando la columna es derivada. */
  formula?: (r: number) => string;
  /** Resultado de la fórmula a partir de las otras columnas de la fila. */
  calcular?: (fila: Record<string, number>) => number;
  id: string;
  pct?: boolean;
  destacada?: boolean;
}

export async function construirPresupuestoExcel(op: OpcionesPresupuestoExcel): Promise<Workbook> {
  const ExcelJS = (await import("exceljs")).default;
  const { modelo: M, ambito, anio } = op;
  const consolidado = ambito === CONSOLIDADO;
  const nombre = M.nombreAgencia(ambito);
  const ags = M.ags(ambito);
  const generado = op.generado ?? new Date();

  // ---------- columnas ----------
  const ref = (c: string) => ags.reduce((s, a) => s + M.referencia(c, a).totalAnterior, 0);
  const cols: Columna[] = [
    ...TODOS_MESES.map((m) => ({ id: `m${m}`, titulo: MESES[m - 1], ancho: 13.7, banda: `PRESUPUESTO MENSUAL ${anio}`, valor: (c: string) => M.valor(c, ambito, [m]) })),
    { id: "total", titulo: `Total ${anio}`, ancho: 16, banda: "TOTAL", valor: (c) => M.valor(c, ambito), destacada: true },
  ];
  if (consolidado) {
    for (const a of ags) cols.push({ id: `ag-${a}`, titulo: `${M.nombreAgencia(a)} ${anio}`, ancho: 15.5, banda: "POR AGENCIA", valor: (c) => M.valor(c, a) });
  }
  cols.push(
    { id: "inicial", titulo: "Inicial aprobado", ancho: 15.5, banda: "REFORMAS", valor: (c) => M.valor(c, ambito, TODOS_MESES, "inicial") },
    { id: "reformas", titulo: "Reformas", ancho: 14, banda: "REFORMAS" },
    { id: "anterior", titulo: `Total ${anio - 1} (real+proy.)`, ancho: 16, banda: `COMPARATIVO ${anio - 1}`, valor: ref },
    { id: "varUsd", titulo: "Variación USD", ancho: 15.5, banda: `COMPARATIVO ${anio - 1}` },
    { id: "varPct", titulo: "Variación %", ancho: 12, banda: `COMPARATIVO ${anio - 1}`, pct: true },
  );
  const PRIMERA = 3; // A Código, B Cuenta
  const colDe = (id: string) => PRIMERA + cols.findIndex((c) => c.id === id);
  const L = (id: string) => letra(colDe(id));
  const ULTIMA = PRIMERA + cols.length - 1;
  const UL = letra(ULTIMA);

  // Derivadas: fórmula + valor en caché.
  const reformas = cols.find((c) => c.id === "reformas")!;
  reformas.formula = (r) => `${L("total")}${r}-${L("inicial")}${r}`;
  reformas.calcular = (f) => f.total - f.inicial;
  const varUsd = cols.find((c) => c.id === "varUsd")!;
  varUsd.formula = (r) => `${L("total")}${r}-${L("anterior")}${r}`;
  varUsd.calcular = (f) => f.total - f.anterior;
  const varPct = cols.find((c) => c.id === "varPct")!;
  varPct.formula = (r) => `IF(${L("anterior")}${r}=0,0,${L("varUsd")}${r}/ABS(${L("anterior")}${r}))`;
  varPct.calcular = (f) => (f.anterior ? (f.total - f.anterior) / Math.abs(f.anterior) : 0);

  // ---------- libro ----------
  const wb = new ExcelJS.Workbook();
  wb.creator = "Cooperativa de Ahorro y Crédito Los Andes Latinos";
  wb.created = generado;
  // Que Excel recalcule las fórmulas al abrir (ExcelJS omite los resultados en cero).
  wb.calcProperties.fullCalcOnLoad = true;
  const ws = wb.addWorksheet(`PRESUPUESTO ${nombre.toUpperCase()}`.slice(0, 31), {
    views: [{ state: "frozen", xSplit: 2, ySplit: 11, showGridLines: false }],
    pageSetup: {
      paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.55, header: 0.25, footer: 0.25 },
      printTitlesRow: "10:11", horizontalCentered: true,
    },
    headerFooter: {
      oddFooter: `&L&8&K6F6B64Cooperativa de Ahorro y Crédito Los Andes Latinos · Gerencia&R&8&K6F6B64Presupuesto ${anio} · ${nombre} · Página &P de &N`,
    },
  });
  ws.columns = [{ width: 16 }, { width: 52 }, ...cols.map((c) => ({ width: c.ancho }))];

  encabezado(wb, ws, op, nombre, consolidado, UL, ULTIMA, generado);
  tarjetas(ws, M, ambito, ULTIMA);

  // ---------- bandas y títulos de columna (filas 10 y 11) ----------
  const FB = 10;
  const FT = 11;
  ws.getRow(FB).height = 18;
  ws.getRow(FT).height = 32;
  let i = 0;
  while (i < cols.length) {
    let j = i;
    while (j + 1 < cols.length && cols[j + 1].banda === cols[i].banda) j++;
    const desde = PRIMERA + i;
    const hasta = PRIMERA + j;
    if (hasta > desde) ws.mergeCells(FB, desde, FB, hasta);
    const c = ws.getCell(FB, desde);
    c.value = cols[i].banda;
    for (let k = desde; k <= hasta; k++) estilo(ws.getCell(FB, k), { fill: VERDE_OSCURO, font: fuente({ bold: true, color: { argb: BLANCO }, size: 9 }), centro: true });
    i = j + 1;
  }
  ws.mergeCells(FB, 1, FB, 2);
  ws.getCell(FB, 1).value = `${nombre.toUpperCase()} · VALORES EN USD`;
  estilo(ws.getCell(FB, 1), { fill: VERDE_OSCURO, font: fuente({ bold: true, color: { argb: BLANCO } }), centro: true });
  estilo(ws.getCell(FB, 2), { fill: VERDE_OSCURO });
  ["Código", "Cuenta", ...cols.map((c) => c.titulo)].forEach((t, k) => {
    const cel = ws.getCell(FT, k + 1);
    cel.value = t;
    const dest = k >= 2 && cols[k - 2].destacada;
    estilo(cel, { fill: dest ? VERDE_OSCURO : VERDE, font: fuente({ bold: true, color: { argb: BLANCO } }), centro: true, wrap: true });
  });
  ws.autoFilter = { from: { row: FT, column: 1 }, to: { row: FT, column: ULTIMA } };

  // ---------- cuerpo ----------
  let r = FT + 1;
  const cuentas = M.cuentasDe(ambito);
  const filasTotal: Record<string, number> = {};
  const totalesSeccion: Record<string, Record<string, number>> = {};

  const escribirMontos = (fila: number, vals: Record<string, number>, tipo: "cuenta" | "grupo" | "total" | "resultado", sumaDe?: number[] | [number, number]) => {
    cols.forEach((c, k) => {
      const col = PRIMERA + k;
      const cel = ws.getCell(fila, col);
      const lc = letra(col);
      let formula: string | undefined;
      if (c.formula) formula = c.formula(fila);
      else if (tipo === "grupo" && sumaDe) formula = `SUBTOTAL(9,${lc}${sumaDe[0]}:${lc}${sumaDe[1]})`;
      else if (tipo === "total" && sumaDe) formula = sumaDe.map((f) => `${lc}${f}`).join("+");
      else if (tipo === "resultado" && sumaDe) formula = `${lc}${sumaDe[0]}-${lc}${sumaDe[1]}`;
      const v = c.calcular ? c.calcular(vals) : vals[c.id] ?? 0;
      cel.value = formula ? { formula, result: v } : v;
      cel.numFmt = c.pct ? FMT_PCT : FMT_MONTO;
      const fondo =
        tipo === "resultado" ? VERDE : tipo === "total" ? VERDE_TOTAL : tipo === "grupo" ? VERDE_50 : c.destacada ? VERDE_50 : undefined;
      estilo(cel, {
        fill: fondo,
        font: fuente({
          bold: tipo !== "cuenta" || c.destacada,
          color: { argb: tipo === "resultado" ? BLANCO : tipo === "cuenta" && !c.destacada ? OSCURO : VERDE_OSCURO },
        }),
        derecha: true,
      });
    });
  };

  const valoresDe = (codigos: string[]) => {
    const out: Record<string, number> = {};
    for (const c of cols) if (c.valor) out[c.id] = codigos.reduce((s, x) => s + c.valor!(x), 0);
    return out;
  };

  for (const [seccion, titulo, etiquetaTotal] of [
    ["4", "GASTOS (CUENTAS 4)", "TOTAL GASTOS"],
    ["5", "INGRESOS (CUENTAS 5)", "TOTAL INGRESOS"],
  ] as const) {
    const deSeccion = cuentas.filter((c) => c[0] === seccion);
    // Fila de sección.
    ws.getRow(r).height = 18;
    ws.getCell(r, 1).value = titulo;
    for (let k = 1; k <= ULTIMA; k++) estilo(ws.getCell(r, k), { fill: VERDE_VIVO, font: fuente({ bold: true, color: { argb: BLANCO }, size: 10 }) });
    r++;

    // Agrupar en el orden contable, respetando el orden de las cuentas.
    const grupos: { grupo: string | null; codigos: string[] }[] = [];
    for (const c of deSeccion) {
      const g = grupoDe(c);
      const ult = grupos[grupos.length - 1];
      if (g && ult && ult.grupo === g) ult.codigos.push(c);
      else grupos.push({ grupo: g, codigos: [c] });
    }

    const filasDeTotal: number[] = [];
    for (const { grupo, codigos } of grupos) {
      let filaGrupo: number | null = null;
      if (grupo) {
        filaGrupo = r++;
        filasDeTotal.push(filaGrupo);
      }
      const inicio = r;
      // Los grupos "solo total" (p. ej. 5.1.03.15) salen en una sola línea.
      for (const { codigo: c, hojas } of M.resumir(codigos)) {
        ws.getCell(r, 1).value = c;
        ws.getCell(r, 2).value = M.nombreCuenta(c);
        estilo(ws.getCell(r, 1), { font: fuente({ color: { argb: GRIS } }), centro: true });
        estilo(ws.getCell(r, 2), { font: fuente() });
        escribirMontos(r, valoresDe(hojas), "cuenta");
        if (!grupo) filasDeTotal.push(r);
        r++;
      }
      if (grupo && filaGrupo) {
        ws.getCell(filaGrupo, 1).value = grupo;
        ws.getCell(filaGrupo, 2).value = M.nombreCuenta(grupo).toUpperCase();
        for (const k of [1, 2]) estilo(ws.getCell(filaGrupo, k), { fill: VERDE_50, font: fuente({ bold: true, color: { argb: VERDE_OSCURO } }), centro: k === 1 });
        escribirMontos(filaGrupo, valoresDe(codigos), "grupo", [inicio, r - 1]);
      }
    }

    // Total de la sección.
    const vals = valoresDe(deSeccion);
    totalesSeccion[seccion] = vals;
    ws.getRow(r).height = 18;
    ws.getCell(r, 2).value = etiquetaTotal;
    for (const k of [1, 2]) estilo(ws.getCell(r, k), { fill: VERDE_TOTAL, font: fuente({ bold: true, color: { argb: VERDE_OSCURO }, size: 10 }), derecha: k === 2 });
    escribirMontos(r, vals, "total", filasDeTotal.length ? filasDeTotal : undefined);
    filasTotal[seccion] = r;
    r += 2;
  }

  // Resultado del ejercicio.
  const res: Record<string, number> = {};
  for (const c of cols) if (c.valor) res[c.id] = (totalesSeccion["5"][c.id] ?? 0) - (totalesSeccion["4"][c.id] ?? 0);
  ws.getRow(r).height = 20;
  ws.getCell(r, 2).value = "RESULTADO DEL EJERCICIO (INGRESOS − GASTOS)";
  for (const k of [1, 2]) estilo(ws.getCell(r, k), { fill: VERDE, font: fuente({ bold: true, color: { argb: BLANCO }, size: 10 }), derecha: k === 2 });
  escribirMontos(r, res, "resultado", [filasTotal["5"], filasTotal["4"]]);
  r += 1;

  firmas(ws, r + 4, ULTIMA, consolidado, nombre);
  ws.pageSetup.printArea = `A1:${UL}${r + 9}`;
  return wb;
}

// ---------- piezas ----------

function estilo(
  cel: ReturnType<Worksheet["getCell"]>,
  o: { fill?: string; font?: Partial<Font>; centro?: boolean; derecha?: boolean; wrap?: boolean; sinBorde?: boolean },
) {
  if (o.fill) cel.fill = relleno(o.fill);
  cel.font = o.font ?? fuente();
  cel.alignment = { vertical: "middle", horizontal: o.centro ? "center" : o.derecha ? "right" : "left", wrapText: !!o.wrap };
  if (!o.sinBorde) cel.border = BORDES;
}

function encabezado(
  wb: Workbook, ws: Worksheet, op: OpcionesPresupuestoExcel, nombre: string, consolidado: boolean,
  UL: string, ULTIMA: number, generado: Date,
) {
  for (const f of [1, 2, 3, 4]) ws.getRow(f).height = 21;
  if (op.logo) {
    const id = wb.addImage({ buffer: op.logo as never, extension: "png" });
    // 540×445 px → ~104×86 px, dentro de la columna A y las filas 1–4.
    ws.addImage(id, { tl: { col: 0.12, row: 0.1 }, ext: { width: 104, height: 86 }, editAs: "oneCell" });
  }
  const cajaDesde = ULTIMA - 3;
  const textoHasta = letra(cajaDesde - 2);

  ws.mergeCells(`B1:${textoHasta}1`);
  ws.getCell("B1").value = "COOPERATIVA DE AHORRO Y CRÉDITO LOS ANDES LATINOS";
  ws.getCell("B1").font = fuente({ bold: true, size: 10, color: { argb: GRIS } });
  ws.getCell("B1").alignment = { vertical: "bottom" };

  ws.mergeCells(`B2:${textoHasta}3`);
  ws.getCell("B2").value = consolidado ? `PRESUPUESTO GENERAL ${op.anio} · CONSOLIDADO` : `PRESUPUESTO ${op.anio} · AGENCIA ${nombre.toUpperCase()}`;
  ws.getCell("B2").font = fuente({ bold: true, size: 22, color: { argb: VERDE } });
  ws.getCell("B2").alignment = { vertical: "middle" };

  ws.mergeCells(`B4:${textoHasta}4`);
  ws.getCell("B4").value = consolidado
    ? `Gerencia · Suma por cuenta de los presupuestos de ${op.modelo.agencias.map((a) => a.nombre).join(", ")}. Valores vigentes en USD (incluyen reformas aprobadas con acta).`
    : `Gerencia · Presupuesto por cuenta contable de la agencia. Valores vigentes en USD (incluyen reformas aprobadas con acta).`;
  ws.getCell("B4").font = fuente({ size: 9, color: { argb: GRIS } });
  ws.getCell("B4").alignment = { vertical: "top" };

  // Caja del ejercicio, a la derecha (como el "PERÍODO" del rol consolidado).
  const desde = letra(cajaDesde);
  ws.mergeCells(`${desde}1:${UL}2`);
  const caja = ws.getCell(`${desde}1`);
  caja.value = `EJERCICIO ${op.anio}`;
  caja.fill = relleno(VERDE);
  caja.font = fuente({ bold: true, size: 14, color: { argb: BLANCO } });
  caja.alignment = { horizontal: "center", vertical: "middle" };
  ws.mergeCells(`${desde}3:${UL}3`);
  ws.getCell(`${desde}3`).value = {
    richText: [
      { text: "Estado: ", font: fuente({ color: { argb: GRIS } }) },
      { text: op.estado ?? "—", font: fuente({ bold: true, color: { argb: VERDE_OSCURO } }) },
    ],
  };
  ws.getCell(`${desde}3`).alignment = { horizontal: "center", vertical: "middle" };
  ws.mergeCells(`${desde}4:${UL}4`);
  ws.getCell(`${desde}4`).value = `Generado: ${generado.toLocaleDateString("es-EC")} ${generado.toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}`;
  ws.getCell(`${desde}4`).font = fuente({ size: 8, color: { argb: GRIS } });
  ws.getCell(`${desde}4`).alignment = { horizontal: "center", vertical: "top" };

  // Franja verde (70 % institucional, 30 % vivo), como el PDF del rol.
  ws.getRow(5).height = 5;
  const corte = Math.round(ULTIMA * 0.7);
  for (let k = 1; k <= ULTIMA; k++) ws.getCell(5, k).fill = relleno(k <= corte ? VERDE : VERDE_VIVO);
  ws.getRow(6).height = 8;
}

function tarjetas(ws: Worksheet, M: ModeloPresupuesto, ambito: string, ULTIMA: number) {
  const t = M.totales(ambito);
  const items: { etiqueta: string; valor: number | string; fmt?: string; principal?: boolean }[] = [
    { etiqueta: "CUENTAS EN USO", valor: M.cuentasDe(ambito).length, fmt: "0" },
    { etiqueta: "TOTAL INGRESOS", valor: t.ingresos, fmt: `"$ "#,##0.00` },
    { etiqueta: "TOTAL GASTOS", valor: t.gastos, fmt: `"$ "#,##0.00` },
    { etiqueta: "UTILIDAD DEL EJERCICIO", valor: t.utilidad, fmt: `"$ "#,##0.00;-"$ "#,##0.00`, principal: true },
  ];
  ws.getRow(7).height = 15;
  ws.getRow(8).height = 24;
  ws.getRow(9).height = 10;
  // A–B para la primera; el resto de columnas en tres bloques con una de separación.
  const rangos = repartir(ULTIMA, items.length);
  items.forEach((it, k) => {
    const [a, b] = rangos[k];
    ws.mergeCells(7, a, 7, b);
    ws.mergeCells(8, a, 8, b);
    const fondo = it.principal ? VERDE : VERDE_50;
    const e = ws.getCell(7, a);
    e.value = it.etiqueta;
    e.font = fuente({ bold: true, size: 8, color: { argb: it.principal ? VERDE_CLARO_TXT : GRIS } });
    e.alignment = { horizontal: "left", vertical: "bottom", indent: 1 };
    const v = ws.getCell(8, a);
    v.value = it.valor;
    if (it.fmt) v.numFmt = it.fmt;
    v.font = fuente({ bold: true, size: 15, color: { argb: it.principal ? BLANCO : VERDE_OSCURO } });
    v.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
    for (let c = a; c <= b; c++) {
      ws.getCell(7, c).fill = relleno(fondo);
      ws.getCell(8, c).fill = relleno(fondo);
    }
  });
}

/** Columnas para n bloques: el primero en A–B; los demás reparten C…última con una columna libre entre ellos. */
function repartir(ULTIMA: number, n: number): [number, number][] {
  const out: [number, number][] = [[1, 2]];
  const resto = n - 1;
  const desde = 4; // deja C libre
  const disp = ULTIMA - desde + 1 - (resto - 1);
  const ancho = Math.floor(disp / resto);
  let c = desde;
  for (let k = 0; k < resto; k++) {
    const fin = k === resto - 1 ? ULTIMA : c + ancho - 1;
    out.push([c, fin]);
    c = fin + 2;
  }
  return out;
}

function firmas(ws: Worksheet, fila: number, ULTIMA: number, consolidado: boolean, agencia: string) {
  const lista = [...FIRMAS_PRESUPUESTO, cuartaFirma(consolidado, agencia)];
  // Espacio para firmar a mano sobre la línea.
  ws.getRow(fila - 1).height = 38;
  const rangos = repartir(ULTIMA, lista.length);
  lista.forEach((f, k) => {
    const [a, b] = rangos[k];
    for (const [r, texto, font] of [
      [fila, f.nombre || " ", fuente({ bold: true, size: 9.5 })],
      [fila + 1, f.cargo, fuente({ bold: true, size: 8.5, color: { argb: VERDE } })],
    ] as const) {
      ws.mergeCells(r, a, r, b);
      const c = ws.getCell(r, a);
      c.value = texto;
      c.font = font;
      c.alignment = { horizontal: "center", vertical: "middle" };
    }
    for (let c = a; c <= b; c++) ws.getCell(fila, c).border = { top: { style: "thin", color: { argb: OSCURO } } };
  });
}

async function cargarLogo(): Promise<ArrayBuffer | null> {
  try {
    const r = await fetch(LOGO_URL);
    return r.ok ? await r.arrayBuffer() : null;
  } catch {
    return null;
  }
}

export async function descargarPresupuestoExcel(op: Omit<OpcionesPresupuestoExcel, "logo">) {
  const wb = await construirPresupuestoExcel({ ...op, logo: await cargarLogo() });
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const nombre = op.modelo.nombreAgencia(op.ambito);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Presupuesto ${op.anio} - ${nombre}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
