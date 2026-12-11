// Acta de aprobación: datos + archivo firmado. La usan la reforma de cuentas y
// el cambio de personal, para que ambas pidan y validen exactamente lo mismo.
import { useState } from "react";
import { FileUp, Paperclip, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { hoyISO, tamanoArchivo } from "@/lib/formato";
import { nombreSeguro } from "@/lib/reforma";

const ORGANOS = ["Asamblea General de Representantes", "Consejo de Administración"];
const TIPOS_ACTA = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const MAX_ACTA = 8 * 1024 * 1024;

export interface DatosActa {
  organo: string;
  numero: string;
  fecha: string;
  motivo: string;
}

export function useActa(anio: number) {
  const [acta, setActa] = useState<DatosActa>({ organo: ORGANOS[0], numero: "", fecha: hoyISO(), motivo: "" });
  const [archivo, setArchivo] = useState<File | null>(null);
  const [subido, setSubido] = useState<{ archivo: File; path: string } | null>(null);

  const errores: string[] = [];
  if (!acta.numero.trim()) errores.push("Falta el número del acta.");
  if (!acta.fecha || acta.fecha > hoyISO()) errores.push("La fecha del acta no puede estar vacía ni ser futura.");
  if (acta.motivo.trim().length < 10) errores.push("Explica el motivo (al menos 10 caracteres).");
  if (!archivo) errores.push("Adjunta el acta firmada (PDF o imagen).");

  const elegirArchivo = (f: File | undefined) => {
    if (!f) return;
    if (!TIPOS_ACTA.includes(f.type)) return void toast.error("El acta debe ser PDF o imagen (PNG, JPG).");
    if (f.size > MAX_ACTA) return void toast.error(`El archivo pesa ${tamanoArchivo(f.size)}; el máximo es 8 MB.`);
    setArchivo(f);
  };

  /** Sube el archivo (una sola vez: si la operación falla y se reintenta, se reutiliza) y arma el JSON para la base. */
  const prepararActa = async () => {
    if (!archivo) throw new Error("Adjunta el acta firmada");
    let path = subido?.archivo === archivo ? subido.path : null;
    if (!path) {
      path = `${anio}/${crypto.randomUUID()}-${nombreSeguro(archivo.name)}`;
      const { error } = await supabase.storage.from("actas").upload(path, archivo, { contentType: archivo.type, upsert: false });
      if (error) throw new Error("No se pudo subir el acta: " + error.message);
      setSubido({ archivo, path });
    }
    return { ...acta, archivo_path: path, archivo_nombre: archivo.name };
  };

  return { acta, setActa, archivo, setArchivo, elegirArchivo, errores, prepararActa };
}

export function FormularioActa({ estado }: { estado: ReturnType<typeof useActa> }) {
  const { acta, setActa, archivo, setArchivo, elegirArchivo } = estado;
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <div className="space-y-1.5 sm:col-span-3">
        <Label>Aprobado por <span className="text-destructive">*</span></Label>
        <Select value={acta.organo} onValueChange={(v) => setActa({ ...acta, organo: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{ORGANOS.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="acta-n">N.º de acta <span className="text-destructive">*</span></Label>
        <Input id="acta-n" value={acta.numero} onChange={(e) => setActa({ ...acta, numero: e.target.value })} placeholder="AG-2027-003" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="acta-f">Fecha del acta <span className="text-destructive">*</span></Label>
        <Input id="acta-f" type="date" max={hoyISO()} value={acta.fecha} onChange={(e) => setActa({ ...acta, fecha: e.target.value })} />
      </div>
      <div className="space-y-1.5 sm:col-span-3">
        <Label htmlFor="acta-m">Motivo <span className="text-destructive">*</span></Label>
        <Textarea id="acta-m" value={acta.motivo} onChange={(e) => setActa({ ...acta, motivo: e.target.value })} placeholder="Qué resolvió la Asamblea y por qué" />
      </div>
      <div className="sm:col-span-3">
        {archivo ? (
          <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
            <Paperclip className="h-4 w-4 text-primary" />
            <span className="flex-1 truncate font-medium">{archivo.name}</span>
            <span className="text-muted-foreground">{tamanoArchivo(archivo.size)}</span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setArchivo(null)} aria-label="Quitar archivo"><X className="h-4 w-4" /></Button>
          </div>
        ) : (
          <label
            className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed p-6 text-center text-sm transition hover:border-primary hover:bg-accent/40"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); elegirArchivo(e.dataTransfer.files[0]); }}
          >
            <FileUp className="h-6 w-6 text-primary" />
            <span className="font-medium">Arrastra el acta firmada o haz clic para elegirla</span>
            <span className="text-xs text-muted-foreground">PDF o imagen, máximo 8 MB</span>
            <input type="file" accept=".pdf,image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => elegirArchivo(e.target.files?.[0])} />
          </label>
        )}
      </div>
    </div>
  );
}
