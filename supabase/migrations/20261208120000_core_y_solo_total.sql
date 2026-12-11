-- =============================================================================
-- 1. Enlace con el core contable (FBS, SQL Server)
--    Los saldos del mes se leen directo del core (función core-saldos) en vez
--    del Excel que TI preparaba cada mes. Cada agencia del presupuesto se
--    identifica en el core por su SECUENCIALDIVISIONORGANIZACION.
--
-- 2. Cuentas "solo total"
--    Gerencia puede pedir que un grupo se vea con una sola línea (p. ej.
--    5.1.03.15 Mantenidas hasta el vencimiento, en vez de una línea por
--    cooperativa donde se invierte). El presupuesto y lo real siguen guardados
--    por cuenta de detalle; solo cambia cómo se muestran pantallas y Excel.
-- =============================================================================

ALTER TABLE public.agencias ADD COLUMN IF NOT EXISTS codigo_core INT UNIQUE;
COMMENT ON COLUMN public.agencias.codigo_core IS
  'SECUENCIALDIVISIONORGANIZACION de la agencia en el core FBS (1 Matriz, 27885 Norte, 70031 Durán).';

UPDATE public.agencias SET codigo_core = 1     WHERE id = 'matriz' AND codigo_core IS NULL;
UPDATE public.agencias SET codigo_core = 27885 WHERE id = 'norte'  AND codigo_core IS NULL;
UPDATE public.agencias SET codigo_core = 70031 WHERE id = 'duran'  AND codigo_core IS NULL;

ALTER TABLE public.cuentas ADD COLUMN IF NOT EXISTS solo_total BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN public.cuentas.solo_total IS
  'Grupo que se muestra con una sola línea (sin el detalle de sus cuentas) en pantallas y Excel.';
ALTER TABLE public.cuentas DROP CONSTRAINT IF EXISTS cuentas_solo_total_en_grupo;
ALTER TABLE public.cuentas ADD CONSTRAINT cuentas_solo_total_en_grupo CHECK (NOT solo_total OR es_grupo);

-- Pedido de Gerencia (2026-12-08): inversiones mantenidas hasta el vencimiento
-- solo con el total, no una línea por cooperativa.
INSERT INTO public.cuentas (codigo, nombre, es_grupo, solo_total)
VALUES ('5.1.03.15', 'MANTENIDAS HASTA EL VENCIMIENTO', true, true)
ON CONFLICT (codigo) DO UPDATE SET solo_total = true WHERE public.cuentas.es_grupo;
