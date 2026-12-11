import { createRoot } from "react-dom/client";
import "./index.css";

const raiz = createRoot(document.getElementById("root")!);

// Sin la clave de Supabase la app no puede arrancar: en vez de una página en
// blanco, se explica qué falta.
if (!import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) {
  raiz.render(
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-xl space-y-4 rounded-lg border bg-card p-6 shadow-md">
        <img src="/logoNormal.png" alt="" className="h-14 w-14" />
        <h1 className="font-display text-2xl font-bold">Falta la conexión con la base de datos</h1>
        <p className="text-sm text-muted-foreground">
          No hay un archivo <code>.env.local</code> con la clave de Supabase. Tienes dos opciones:
        </p>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            <b>Ver el sistema con datos de demostración</b> (presupuesto real del Excel, sin servidor):
            detén este comando y ejecuta <code className="rounded bg-muted px-1">npm run demo</code>
          </li>
          <li>
            <b>Conectarlo al servidor</b>: copia <code>.env.example</code> como <code>.env.local</code>,
            pon la anon key de la instancia del presupuesto y vuelve a ejecutar <code>npm run dev</code>.
          </li>
        </ol>
      </div>
    </div>,
  );
} else {
  import("./App.tsx").then(({ default: App }) => raiz.render(<App />));
}
