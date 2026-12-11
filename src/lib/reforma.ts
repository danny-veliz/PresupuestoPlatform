// Armado de reformas en la pantalla. La base vuelve a validar todo
// (aplicar_reforma): esto solo arma la propuesta y muestra el impacto.

export type ModoReparto = "proporcional" | "igual";

/**
 * Reparte `monto` entre los meses `desde`..12. Proporcional al presupuesto
 * actual de esos meses (si no hay presupuesto, en partes iguales). Se redondea
 * al centavo y el último mes absorbe la diferencia: la suma es exacta.
 */
export function repartir(monto: number, base: number[], desde: number, modo: ModoReparto): number[] {
  const out = Array(12).fill(0) as number[];
  const meses = Array.from({ length: 13 - desde }, (_, i) => desde - 1 + i);
  if (!meses.length || Math.abs(monto) < 0.005) return out;
  const pesos = meses.map((i) => Math.max(0, base[i] || 0));
  const total = pesos.reduce((a, b) => a + b, 0);
  const usarIgual = modo === "igual" || total < 0.005;
  let asignado = 0;
  meses.forEach((i, k) => {
    if (k === meses.length - 1) {
      out[i] = Math.round((monto - asignado) * 100) / 100;
      return;
    }
    const v = Math.round((usarIgual ? monto / meses.length : (monto * pesos[k]) / total) * 100) / 100;
    out[i] = v;
    asignado += v;
  });
  return out;
}

export interface LineaPropuesta {
  agencia: string;
  codigo: string;
  mes: number;
  valor: number;
}

/** Solo los meses que cambian (como espera aplicar_reforma). */
export function lineasDeCambio(agencia: string, codigo: string, actuales: number[], nuevos: number[]): LineaPropuesta[] {
  const out: LineaPropuesta[] = [];
  for (let i = 0; i < 12; i++) {
    if (Math.abs((nuevos[i] ?? 0) - (actuales[i] ?? 0)) >= 0.005) out.push({ agencia, codigo, mes: i + 1, valor: nuevos[i] });
  }
  return out;
}

/** Nombre de archivo seguro para Storage. */
export function nombreSeguro(nombre: string): string {
  const limpio = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "_");
  return limpio.slice(-80) || "acta";
}
