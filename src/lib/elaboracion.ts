// Cálculos de la edición del presupuesto en elaboración (sin React ni Supabase).

/** Reparte un total en 12 meses a centavos, sin perder centavos (el último absorbe la diferencia). */
export function repartirEnDoce(total: number): number[] {
  const base = Math.floor((total / 12) * 100) / 100;
  const meses = Array(12).fill(base) as number[];
  meses[11] = Math.round((total - base * 11) * 100) / 100;
  return meses;
}
