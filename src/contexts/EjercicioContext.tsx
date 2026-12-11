import { createContext, ReactNode, useContext, useEffect, useState } from "react";
import { useEjercicios } from "@/hooks/useDatos";
import type { Ejercicio } from "@/lib/tipos";

interface Ctx {
  anio: number | null;
  ejercicio: Ejercicio | null;
  ejercicios: Ejercicio[];
  setAnio: (a: number) => void;
}
const EjercicioContext = createContext<Ctx | undefined>(undefined);
const CLAVE = "presupuesto-anio";

/** Año presupuestario que se está mirando. Por defecto, el último aprobado. */
export function EjercicioProvider({ children }: { children: ReactNode }) {
  const { data = [] } = useEjercicios();
  const [anio, setAnioState] = useState<number | null>(() => Number(localStorage.getItem(CLAVE)) || null);

  useEffect(() => {
    if (!data.length) return;
    if (!anio || !data.some((e) => e.anio === anio)) {
      setAnioState((data.find((e) => e.estado === "aprobado") ?? data[0]).anio);
    }
  }, [data, anio]);

  const setAnio = (a: number) => {
    localStorage.setItem(CLAVE, String(a));
    setAnioState(a);
  };
  return (
    <EjercicioContext.Provider value={{ anio, ejercicio: data.find((e) => e.anio === anio) ?? null, ejercicios: data, setAnio }}>
      {children}
    </EjercicioContext.Provider>
  );
}

export function useEjercicio() {
  const c = useContext(EjercicioContext);
  if (!c) throw new Error("useEjercicio debe usarse dentro de EjercicioProvider");
  return c;
}
