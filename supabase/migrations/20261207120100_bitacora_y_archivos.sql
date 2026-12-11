-- ============================================================
-- BITÁCORA DE AUDITORÍA Y ARCHIVOS (actas y reportes)
--
-- Igual que en el sistema de nómina: se llena con triggers en Postgres, es de
-- solo agregar y guarda quién, cuándo, desde qué IP y qué cambió. Para el
-- presupuesto lo sensible es: reformas (y sus líneas), cargas de ejecución,
-- parámetros del ejercicio, catálogos y accesos.
--
-- Los cambios fila a fila de presupuesto_vigente NO se auditan aparte: cada
-- uno ya queda en reforma_lineas con su valor antes y después.
-- ============================================================

CREATE TABLE public.bitacora_auditoria (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ocurrido_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  usuario_id    UUID,
  usuario_email TEXT,
  origen        TEXT,
  ip            TEXT,
  objeto        TEXT NOT NULL,
  operacion     TEXT NOT NULL CHECK (operacion IN ('INSERT', 'UPDATE', 'DELETE', 'ACCION')),
  registro_id   TEXT,
  cambios       JSONB
);
COMMENT ON TABLE public.bitacora_auditoria IS 'Bitácora de auditoría del presupuesto. Solo agregar.';
CREATE INDEX bitacora_auditoria_ocurrido_idx ON public.bitacora_auditoria (ocurrido_at DESC);
CREATE INDEX bitacora_auditoria_objeto_idx   ON public.bitacora_auditoria (objeto, registro_id);

CREATE OR REPLACE FUNCTION public.insertar_bitacora(_objeto TEXT, _operacion TEXT, _registro_id TEXT, _cambios JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _claims  JSONB := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  _headers JSONB := nullif(current_setting('request.headers', true), '')::jsonb;
  _uid     UUID  := auth.uid();
BEGIN
  INSERT INTO public.bitacora_auditoria (usuario_id, usuario_email, origen, ip, objeto, operacion, registro_id, cambios)
  VALUES (
    _uid,
    COALESCE(_claims->>'email', (SELECT email FROM auth.users WHERE id = _uid)),
    COALESCE(_claims->>'role', current_user),
    split_part(COALESCE(_headers->>'x-forwarded-for', _headers->>'x-real-ip', ''), ',', 1),
    _objeto, _operacion, _registro_id, _cambios
  );
END;
$$;
REVOKE ALL ON FUNCTION public.insertar_bitacora(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.auditar_cambio()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _antes   JSONB;
  _despues JSONB;
  _cambios JSONB;
  _fila    JSONB;
BEGIN
  IF TG_OP = 'INSERT' THEN
    _fila := to_jsonb(NEW);
    _cambios := _fila;
  ELSIF TG_OP = 'DELETE' THEN
    _fila := to_jsonb(OLD);
    _cambios := _fila;
  ELSE
    _antes := to_jsonb(OLD);
    _despues := to_jsonb(NEW);
    _fila := _despues;
    SELECT jsonb_object_agg(d.key, jsonb_build_object('antes', _antes->d.key, 'despues', d.value))
      INTO _cambios
      FROM jsonb_each(_despues) AS d
     WHERE d.key <> 'updated_at' AND d.value IS DISTINCT FROM _antes->d.key;
    IF _cambios IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;
  PERFORM public.insertar_bitacora(
    TG_TABLE_NAME, TG_OP,
    COALESCE(_fila->>'id', _fila->>'user_id', _fila->>'codigo', _fila->>'anio'),
    _cambios);
  RETURN NULL;
END;
$$;

DO $$
DECLARE
  _tabla TEXT;
BEGIN
  FOREACH _tabla IN ARRAY ARRAY[
    'agencias', 'cuentas', 'ejercicios', 'reformas', 'ejecucion_cargas', 'user_roles', 'profiles'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER auditar_cambio AFTER INSERT OR UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.auditar_cambio()', _tabla);
  END LOOP;
END $$;

-- Acciones que no cambian datos pero sacan información del sistema.
CREATE OR REPLACE FUNCTION public.registrar_evento_auditoria(_accion TEXT, _detalle JSONB DEFAULT '{}'::jsonb)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesión para registrar el evento';
  END IF;
  IF _accion NOT IN ('exportar_presupuesto_excel', 'exportar_ejecucion_excel', 'descargar_acta', 'descargar_reporte') THEN
    RAISE EXCEPTION 'Acción de auditoría no reconocida: %', _accion;
  END IF;
  PERFORM public.insertar_bitacora(_accion, 'ACCION', NULL, COALESCE(_detalle, '{}'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_evento_auditoria(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_evento_auditoria(TEXT, JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.bitacora_es_inmutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La bitácora de auditoría no se puede modificar ni eliminar';
END;
$$;
CREATE TRIGGER bitacora_inmutable BEFORE UPDATE OR DELETE ON public.bitacora_auditoria
  FOR EACH ROW EXECUTE FUNCTION public.bitacora_es_inmutable();
CREATE TRIGGER bitacora_sin_truncate BEFORE TRUNCATE ON public.bitacora_auditoria
  FOR EACH STATEMENT EXECUTE FUNCTION public.bitacora_es_inmutable();

ALTER TABLE public.bitacora_auditoria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bitacora_auditoria FROM anon, authenticated;
GRANT SELECT ON public.bitacora_auditoria TO authenticated;
CREATE POLICY "Superadmin, gerencia y auditoria leen la bitacora" ON public.bitacora_auditoria
  FOR SELECT TO authenticated USING (
    public.has_role(auth.uid(), 'superadmin')
    OR public.has_role(auth.uid(), 'gerencia')
    OR public.has_role(auth.uid(), 'auditoria')
  );

-- ============================================================
-- Archivos en Storage
--   actas/<anio>/<uuid>-<nombre>      acta de la Asamblea que respalda una reforma
--   reportes/<anio>/<mes>/<agencia>/… reporte contable original de cada carga
-- Privados; se descargan con URL firmada. Nadie borra ni reemplaza un archivo:
-- son el respaldo de lo aprobado.
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('actas', 'actas', false, 8388608, ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp']),
  ('reportes', 'reportes', false, 20971520, ARRAY[
     'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
     'application/vnd.ms-excel', 'text/csv', 'application/octet-stream'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Gerencia sube actas" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'actas' AND public.has_role(auth.uid(), 'gerencia'));
CREATE POLICY "Usuarios con rol leen actas" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'actas' AND public.tiene_algun_rol());

CREATE POLICY "Contabilidad sube reportes" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'reportes'
              AND (public.has_role(auth.uid(), 'contabilidad') OR public.has_role(auth.uid(), 'gerencia')
                   -- el jefe de agencia, solo en la carpeta de su agencia: reportes/<anio>/<mes>/<agencia>/…
                   OR (public.has_role(auth.uid(), 'jefe_agencia')
                       AND split_part(name, '/', 3) = (SELECT agencia_id FROM public.profiles WHERE user_id = auth.uid()))));
CREATE POLICY "Leen reportes de su agencia" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'reportes' AND public.puede_ver_agencia(split_part(name, '/', 3)));
