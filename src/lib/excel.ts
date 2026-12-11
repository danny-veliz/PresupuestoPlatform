// Lectura y escritura de Excel con SheetJS (0.20.3, del CDN oficial: las
// versiones de npm tienen CVE conocidos). Se carga solo cuando se usa.
import type { Filas } from "./importador";

const cargar = () => import("xlsx");

export interface Libro {
  hojas: string[];
  filas: (hoja: string) => Filas;
}

export async function leerLibro(archivo: File): Promise<Libro> {
  const XLSX = await cargar();
  const libro = XLSX.read(await archivo.arrayBuffer(), { type: "array", cellDates: false });
  return {
    hojas: libro.SheetNames,
    filas: (hoja) => XLSX.utils.sheet_to_json<Filas[number]>(libro.Sheets[hoja], { header: 1, raw: true, defval: "" }),
  };
}

/** Un libro .xlsx en memoria (p. ej. el respaldo de lo traído del sistema contable). */
export async function archivoXlsx(nombreArchivo: string, hoja: string, filas: Filas): Promise<File> {
  const XLSX = await cargar();
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(filas), hoja.slice(0, 31));
  const datos = XLSX.write(libro, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new File([datos], nombreArchivo, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export interface HojaExport {
  nombre: string;
  filas: (string | number | null)[][];
  anchos?: number[];
}

export async function exportarExcel(nombreArchivo: string, hojas: HojaExport[]) {
  const XLSX = await cargar();
  const libro = XLSX.utils.book_new();
  for (const h of hojas) {
    const ws = XLSX.utils.aoa_to_sheet(h.filas);
    if (h.anchos) ws["!cols"] = h.anchos.map((wch) => ({ wch }));
    // Formato de número con dos decimales en las celdas numéricas.
    for (const ref of Object.keys(ws)) {
      const c = ws[ref];
      if (ref[0] !== "!" && c && c.t === "n") c.z = "#,##0.00";
    }
    XLSX.utils.book_append_sheet(libro, ws, h.nombre.slice(0, 31));
  }
  XLSX.writeFile(libro, nombreArchivo);
}
