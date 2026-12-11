import { ReactNode } from "react";
import { CalendarRange } from "lucide-react";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEjercicio } from "@/contexts/EjercicioContext";

const ETIQUETA_ESTADO = { borrador: "En elaboración", aprobado: "Fijado", cerrado: "Cerrado" } as const;

export function AppLayout({ children }: { children: ReactNode }) {
  const { anio, ejercicio, ejercicios, setAnio } = useEjercicio();
  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full">
        <AppSidebar />
        {/* min-w-0: sin esto una tabla ancha estira la columna y scrollea la página entera. */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 items-center gap-3 border-b border-border bg-card px-4">
            <SidebarTrigger />
            <div className="ml-auto flex items-center gap-2">
              <CalendarRange className="h-4 w-4 text-muted-foreground" />
              <span className="hidden text-sm text-muted-foreground sm:inline">Ejercicio</span>
              {ejercicios.length > 0 && anio && (
                <Select value={String(anio)} onValueChange={(v) => setAnio(Number(v))}>
                  <SelectTrigger className="h-9 w-[100px] font-semibold" aria-label="Año del presupuesto">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ejercicios.map((e) => (
                      <SelectItem key={e.anio} value={String(e.anio)}>{e.anio}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {ejercicio && (
                <Badge variant={ejercicio.estado === "aprobado" ? "default" : "secondary"}>{ETIQUETA_ESTADO[ejercicio.estado]}</Badge>
              )}
            </div>
          </header>
          <main className="flex-1 overflow-auto p-4 md:p-6">{children}</main>
          <footer className="border-t border-border px-6 py-3">
            <p className="text-center text-xs text-muted-foreground">Desarrollado por Los Andes Latinos · Big Data y Analítica</p>
          </footer>
        </div>
      </div>
    </SidebarProvider>
  );
}
