import { createClient } from "@supabase/supabase-js";

// En el servidor la app y la API salen por el mismo Apache: la URL es el propio
// origen (https://192.168.2.150:8443). En desarrollo se toma de .env.local.
// La anon key es pública por diseño; lo que protege los datos es RLS.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || window.location.origin;
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: localStorage,
    persistSession: true,
    autoRefreshToken: true,
    // Clave propia: el sistema de nómina vive en otro puerto del mismo servidor.
    storageKey: "presupuesto-losandes-auth",
  },
});
