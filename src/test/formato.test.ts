import { describe, expect, it } from "vitest";
import { fmt, fmtPct, fmtPctSigno, parseNumero, puntear, valorRelativo } from "@/lib/formato";

describe("formato", () => {
  it("formatea montos al estilo de la cooperativa", () => {
    expect(fmt(12480.5)).toBe("$12.480,50");
    expect(fmt(-7410)).toBe("-$7.410,00");
    expect(fmt(0.001)).toBe("$0,00");
    expect(fmtPct(0.2475)).toBe("24,8 %");
  });

  it("lee números en los formatos que exportan los sistemas contables", () => {
    expect(parseNumero("1.234,56")).toBe(1234.56);
    expect(parseNumero("1,234.56")).toBe(1234.56);
    expect(parseNumero("(250,00)")).toBe(-250);
    expect(parseNumero("$ 1 200")).toBe(1200);
    expect(parseNumero("350-")).toBe(-350);
    expect(parseNumero("-1.500")).toBe(-1500);
    expect(parseNumero("1.234.567")).toBe(1234567);
    expect(parseNumero("")).toBe(0);
    expect(parseNumero(42.5)).toBe(42.5);
  });

  it("convierte códigos en dígitos al formato con puntos", () => {
    expect(puntear("45010505")).toBe("4.5.01.05.05");
    expect(puntear("4507")).toBe("4.5.07");
    expect(puntear("45")).toBe("4.5");
  });

  it("valor relativo = (ejecutado / presupuestado) − 1, con signo", () => {
    expect(fmtPctSigno(valorRelativo(116, 100))).toBe("+16,0 %");
    expect(fmtPctSigno(valorRelativo(85, 100))).toBe("−15,0 %");
    expect(fmtPctSigno(valorRelativo(100, 100))).toBe("0,0 %");
    expect(valorRelativo(50, 0)).toBeNull();
    expect(fmtPctSigno(null)).toBe("—");
    // Utilidad presupuestada negativa: perder menos de lo previsto es mejora.
    expect(fmtPctSigno(valorRelativo(-50, -100))).toBe("+50,0 %");
  });
});
