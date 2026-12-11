// Revisión visual sin servidor:  npm run demo
// y abrir http://localhost:8090/?rol=gerencia (o contabilidad, jefe_agencia, auditoria, superadmin)
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

const raiz = path.resolve(__dirname, "../..");
export default defineConfig({
  root: raiz,
  // host: true → también accesible desde otras computadoras de la red local (http://<IP-de-esta-PC>:8090).
  server: { port: 8090, strictPort: true, host: true },
  plugins: [react()],
  // La demo no usa servidor: una clave ficticia evita el aviso de "falta la conexión".
  define: { "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("demo") },
  resolve: {
    alias: [
      { find: "@/integrations/supabase/client", replacement: path.resolve(__dirname, "cliente-demo.ts") },
      { find: "@", replacement: path.resolve(raiz, "src") },
    ],
  },
});
