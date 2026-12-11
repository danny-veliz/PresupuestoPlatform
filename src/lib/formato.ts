// Formatos de la cooperativa: $12.480,50 (punto de miles, coma decimal).

export const MESES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];
export const MESES_C = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
/** Meses 1..12 (como en la base). */
export const TODOS_MESES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export function fmt(n: number | null | undefined, dec = 2, simbolo = "$"): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const v = Math.abs(n) < 0.005 && dec === 2 ? 0 : n;
  const neg = v < 0;
  const [ent, d] = Math.abs(v).toFixed(dec).split(".");
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (neg ? "-" : "") + simbolo + miles + (d ? "," + d : "");
}

export const fmtN = (n: number | null | undefined, dec = 2) => fmt(n, dec, "");

export function fmtPct(x: number | null | undefined, dec = 1): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  return (x * 100).toFixed(dec).replace(".", ",") + " %";
}

/**
 * Valor relativo de la ejecución: (ejecutado / presupuestado) − 1. Dice
 * cuánto se pasó o cuánto faltó, no cuánto se ejecutó: 116 % de ejecución es
 * +16 %, 85 % es −15 %. Pedido de Gerencia (2026-12-09): el 116 % confundía.
 * Sin presupuesto no hay base para comparar → null.
 *
 * Se calcula como (E − P) / |P|: con P positivo es idéntico a E/P − 1, y con P
 * negativo (una utilidad presupuestada con pérdida) no invierte el signo.
 */
export function valorRelativo(ejecutado: number, presupuestado: number): number | null {
  if (!presupuestado || Math.abs(presupuestado) < 0.005) return null;
  return (ejecutado - presupuestado) / Math.abs(presupuestado);
}

/** Porcentaje con signo: "+16,0 %", "−15,0 %", "0,0 %". */
export function fmtPctSigno(x: number | null | undefined, dec = 1): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  const v = Number((x * 100).toFixed(dec));
  const signo = v > 0 ? "+" : v < 0 ? "−" : "";
  return signo + Math.abs(v).toFixed(dec).replace(".", ",") + " %";
}

/** Para ejes de gráficos: 1,2 M / 350 mil. */
export function fmtCorto(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(".", ",") + " M";
  if (a >= 1e3) return Math.round(n / 1e3) + " mil";
  return String(Math.round(n));
}

/** Interpreta "1.234,56", "1,234.56", "(250)", "$ 1 200", "250-" o números. */
export function parseNumero(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  let s = String(v).trim();
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/\$|\s|usd/gi, "");
  if (s.startsWith("-")) {
    neg = !neg;
    s = s.slice(1);
  }
  if (s.endsWith("-")) {
    neg = !neg;
    s = s.slice(0, -1);
  }
  const ic = s.lastIndexOf(",");
  const ip = s.lastIndexOf(".");
  if (ic > -1 && ip > -1) {
    s = ic > ip ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (ic > -1) {
    s = /,\d{1,2}$/.test(s) && (s.match(/,/g) || []).length === 1 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (ip > -1 && ((s.match(/\./g) || []).length > 1 || /^[1-9]\d{0,2}\.\d{3}$/.test(s))) {
    // "1.234.567" o "1.500": en Ecuador el punto es separador de miles. Un
    // monto con tres decimales no existe en contabilidad.
    s = s.replace(/\./g, "");
  }
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return 0;
  return neg ? -n : n;
}

export const suma = (arr: number[]) => arr.reduce((a, b) => a + (b || 0), 0);

export function normalizar(s: unknown): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export function fechaCorta(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? iso + "T12:00:00" : iso);
  return d.toLocaleDateString("es-EC", { day: "2-digit", month: "short", year: "numeric" });
}

export function fechaHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("es-EC", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export function hoyISO(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function tamanoArchivo(b: number): string {
  return b > 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.round(b / 1024) + " KB";
}

/** "45010505" → "4.5.01.05.05" (catálogo SEPS: 1.1.2.2.2...). */
export function puntear(dig: string): string {
  const d = String(dig).replace(/\D/g, "");
  if (d.length <= 2) return d.split("").join(".");
  const partes = [d[0], d[1]];
  for (let i = 2; i < d.length; i += 2) partes.push(d.slice(i, i + 2));
  return partes.join(".");
}

/** Orden natural de códigos contables: 4.5.2 antes que 4.5.10. */
export const ordenCodigo = (a: string, b: string) => a.localeCompare(b, "es", { numeric: true });
