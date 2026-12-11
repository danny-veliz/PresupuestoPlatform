// El Excel institucional del presupuesto con el presupuesto REAL 2027 (datos de
// pruebas/visual, sacados del Excel consolidado): debe cuadrar al centavo con
// la hoja PRESUPUESTO UNIFICADO y traer logo, encabezado y las cuatro firmas.
import { readFileSync, existsSync, mkdirSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { construirPresupuestoExcel, grupoDe, letra } from "@/lib/excelPresupuesto";
import { CONSOLIDADO, ModeloPresupuesto } from "@/lib/presupuesto";

const DATOS = path.resolve(__dirname, "../../pruebas/visual/datos.json");
const LOGO = path.resolve(__dirname, "../../public/templates/logo-coac.png");

describe("utilidades", () => {
  it("letras de columna y grupo de primer nivel", () => {
    expect(letra(1)).toBe("A");
    expect(letra(27)).toBe("AA");
    expect(grupoDe("4.5.01.05")).toBe("4.5");
    expect(grupoDe("4.5")).toBeNull();
  });
});

describe.skipIf(!existsSync(DATOS))("Excel del presupuesto", () => {
  const d = JSON.parse(readFileSync(DATOS, "utf8"));
  // Sin reformas: valores vigentes = iniciales, comparables con el Excel original.
  const pres = d.v_presupuesto.map((p: { inicial: number[] }) => ({ ...p, vigente: [...p.inicial] }));
  const M = new ModeloPresupuesto(d.agencias, d.cuentas, pres);
  const logo = readFileSync(LOGO);

  for (const ambito of [CONSOLIDADO, "matriz", "norte", "duran"]) {
    it(`${ambito}: totales, encabezado, logo y firmas`, async () => {
      const wb = await construirPresupuestoExcel({
        modelo: M, ambito, anio: 2027, estado: "Aprobado",
        logo: logo.buffer.slice(logo.byteOffset, logo.byteOffset + logo.byteLength) as ArrayBuffer,
        generado: new Date(2026, 11, 8, 10, 0),
      });
      const buf = await wb.xlsx.writeBuffer();
      if (process.env.SALIDA_EXCEL) {
        mkdirSync(process.env.SALIDA_EXCEL, { recursive: true });
        await wb.xlsx.writeFile(path.join(process.env.SALIDA_EXCEL, `Presupuesto 2027 - ${M.nombreAgencia(ambito)}.xlsx`));
      }

      // Se vuelve a abrir: el archivo es válido y conserva el contenido.
      const leido = new ExcelJS.Workbook();
      await leido.xlsx.load(buf);
      const ws = leido.worksheets[0];
      expect(leido.model.media?.length ?? 0).toBe(1);
      expect(String(ws.getCell("B1").value)).toContain("LOS ANDES LATINOS");

      const filaDe = (texto: string) => {
        let f = 0;
        ws.eachRow((row, n) => { if (String(row.getCell(2).value ?? "").startsWith(texto)) f = n; });
        return f;
      };
      const colTotal = 3 + 12; // C…N meses, O total
      const res = (r: number) => {
        const v = ws.getCell(r, colTotal).value as { result?: number } | number;
        return typeof v === "number" ? v : Number(v?.result);
      };
      const t = M.totales(ambito);
      expect(res(filaDe("TOTAL INGRESOS"))).toBeCloseTo(t.ingresos, 6);
      expect(res(filaDe("TOTAL GASTOS"))).toBeCloseTo(t.gastos, 6);
      expect(res(filaDe("RESULTADO DEL EJERCICIO"))).toBeCloseTo(t.utilidad, 6);
      if (ambito === CONSOLIDADO) {
        // Cifras de la hoja PRESUPUESTO UNIFICADO del Excel consolidado.
        expect(t.ingresos).toBeCloseTo(3651995.492508712, 4);
        expect(t.utilidad).toBeCloseTo(270525.97736443626, 4);
      }

      const textos: string[] = [];
      ws.eachRow((row) => row.eachCell((c) => textos.push(String(c.value ?? ""))));
      for (const cargo of ["PDTE. CONSEJO ADMINISTRACIÓN", "GERENTE GENERAL", "CONTADORA GENERAL"]) expect(textos).toContain(cargo);
      expect(textos.some((x) => x.startsWith(ambito === CONSOLIDADO ? "PDTE. CONSEJO DE VIGILANCIA" : "JEFE DE AGENCIA"))).toBe(true);
    });
  }
});
