import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { ModeloPresupuesto } from "@/lib/presupuesto";

/** Buscador de cuentas del catálogo. Marca las que la agencia no usa todavía. */
export function SelectorCuenta({
  modelo, agencia, valor, onChange, placeholder = "Elige una cuenta…",
}: { modelo: ModeloPresupuesto; agencia: string; valor: string; onChange: (c: string) => void; placeholder?: string }) {
  const [abierto, setAbierto] = useState(false);
  const enUso = modelo.hojas.filter((c) => modelo.enUso(c, agencia));
  const sinUso = modelo.hojas.filter((c) => !modelo.enUso(c, agencia));
  const item = (c: string) => (
    <CommandItem key={c} value={`${c} ${modelo.nombreCuenta(c)}`} onSelect={() => { onChange(c); setAbierto(false); }}>
      <Check className={cn("mr-2 h-4 w-4", valor === c ? "opacity-100" : "opacity-0")} />
      <span className="mr-2 font-mono text-xs text-muted-foreground">{c}</span>
      <span className="truncate">{modelo.nombreCuenta(c)}</span>
    </CommandItem>
  );
  return (
    <Popover open={abierto} onOpenChange={setAbierto}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={abierto} className="w-full justify-between font-normal">
          {valor ? (
            <span className="truncate"><span className="mr-2 font-mono text-xs text-muted-foreground">{valor}</span>{modelo.nombreCuenta(valor)}</span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[380px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Busca por código o nombre…" />
          <CommandList>
            <CommandEmpty>No hay cuentas con ese texto.</CommandEmpty>
            <CommandGroup heading="Cuentas que usa la agencia">{enUso.map(item)}</CommandGroup>
            {sinUso.length > 0 && <CommandGroup heading="Otras cuentas del catálogo (hoy sin presupuesto)">{sinUso.map(item)}</CommandGroup>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
