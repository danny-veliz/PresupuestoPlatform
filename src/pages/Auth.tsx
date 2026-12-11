import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";

// Solo inicio de sesión: las cuentas las crea el superadministrador.
export default function Auth() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const entrar = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setLoading(false);
    if (error) toast.error(error.message === "Invalid login credentials" ? "Correo o contraseña incorrectos" : error.message);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md shadow-md">
        <CardHeader className="text-center">
          <img src="/logoNormal.png" alt="Logo COAC Los Andes Latinos" className="mx-auto mb-4 h-20 w-20 object-contain" />
          <CardTitle className="font-display text-2xl">Los Andes Latinos</CardTitle>
          <CardDescription>Cooperativa de Ahorro y Crédito · Sistema de Presupuesto</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={entrar} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Correo electrónico</Label>
              <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="correo@ejemplo.com" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Contraseña</Label>
              <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>{loading ? "Ingresando…" : "Iniciar sesión"}</Button>
          </form>
          <p className="mt-4 text-center text-xs text-muted-foreground">¿No tienes acceso? Solicítalo a Gerencia.</p>
        </CardContent>
      </Card>
    </div>
  );
}
