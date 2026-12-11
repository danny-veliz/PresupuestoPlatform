import { describe, expect, it } from "vitest";
import { repartirEnDoce } from "@/lib/elaboracion";

describe("Repartir un total anual en 12 meses", () => {
  it("no pierde ni agrega centavos", () => {
    for (const total of [1000, 12345.67, 0.11, 99999.99, 50000]) {
      const m = repartirEnDoce(total);
      expect(m).toHaveLength(12);
      expect(Math.round(m.reduce((a, b) => a + b, 0) * 100) / 100).toBe(total);
      for (const v of m) expect(Math.round(v * 100) / 100).toBe(v);
    }
  });
  it("con un total divisible, los 12 meses son iguales", () => {
    expect(new Set(repartirEnDoce(1200))).toEqual(new Set([100]));
  });
});
