-- ============================================================
--  BORRAR UNA VENTA: QUIÉN PUEDE Y QUE QUEDE RASTRO — HES 1217 (1-dic-2026)
-- ============================================================
-- Segunda parte de la revisión de gobernanza de Mr Fix (ver supabase_quien_por_sesion.sql).
--
-- Hasta hoy `venta_eliminar` solo pedía una sesión válida. Que el 🗑️ de «Ventas del día»
-- sea solo de gerencia lo decidía LA PANTALLA: un asesor con su PIN, desde la consola,
-- podía borrar cualquier venta de la tienda (mueve inventario, conteo del día y attach).
-- Y el borrado no dejaba rastro: la venta desaparecía.
--
-- Con esto, en las tiendas con exige_pin (la 1217):
--   · gerente o subgerente (por la SESIÓN, no por el teléfono) borran cualquier venta;
--   · el asesor, solo las que capturó él (ventas.capturado_por = su número de sesión).
--     Así «Eliminar captura» en su lista le sigue funcionando igual.
--     Las ventas viejas sin capturado_por: solo gerencia.
--   · cada borrado guarda la venta completa en ventas_ediciones (antes = la venta,
--     despues = {"borrada": true}, quien = número de la sesión). Se puede ver y rehacer.
-- Tiendas sin exige_pin: mismo permiso que hoy, pero también con rastro.
--
-- Cómo, SIN reescribir el cuerpo (que protege las entregas de apartados):
--   la función viva se RENOMBRA a venta_eliminar__base_ (sin permisos) y con el nombre de
--   siempre queda una PUERTA: revisa quién, guarda la foto de la venta, llama a la interna
--   y, si borró, anota en la bitácora. Las pantallas no cambian.
--
-- ⚠️ Si se repega supabase_escrituras_resto.sql, su venta_eliminar pisa la puerta (misma
--    firma) y el hueco vuelve SIN error. Vuelve a pegar ESTE después: detecta el caso,
--    toma esa versión como la interna nueva y rehace la puerta. Es idempotente.
--
-- Requiere: supabase_pin_diario.sql (sesion_empno_), supabase_exige_pin.sql,
--           supabase_venta_editar.sql (puede_gestionar_, ventas_ediciones),
--           supabase_venta_capturado_por.sql (ventas.capturado_por).
-- GOBERNANZA: nada se publica; solo cambia quién puede en el servidor.
-- ============================================================

BEGIN;

-- ── 1 · La función viva pasa a ser la interna ──
DO $do$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'venta_eliminar'
     AND pg_get_function_identity_arguments(p.oid) = 'p_store text, p_token text, p_captura_id text';
  IF v_src IS NULL THEN
    RAISE EXCEPTION 'No encontré venta_eliminar(p_store, p_token, p_captura_id). No se tocó nada: avísale a Claude.';
  END IF;

  IF position('venta_eliminar__base_' in v_src) = 0 THEN
    -- Primera vez, o se repegó el archivo viejo encima de la puerta: esa es la interna buena.
    DROP FUNCTION IF EXISTS public.venta_eliminar__base_(text, text, text);
    ALTER FUNCTION public.venta_eliminar(text, text, text) RENAME TO venta_eliminar__base_;
    RAISE NOTICE 'venta_eliminar pasó a ser la interna (venta_eliminar__base_)';
  ELSE
    RAISE NOTICE 'La puerta ya estaba: solo se rehace';
  END IF;
END $do$;

REVOKE ALL ON FUNCTION public.venta_eliminar__base_(text, text, text) FROM PUBLIC, anon, authenticated;


-- ── 2 · La puerta ──
CREATE OR REPLACE FUNCTION public.venta_eliminar(
  p_store      text,
  p_token      text,
  p_captura_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v       public.ventas%ROWTYPE;
  v_hay   boolean;
  v_emp   text;
  v_exige boolean;
  r       jsonb;
BEGIN
  IF NOT public.escritura_ok_(p_store, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_autorizado');
  END IF;

  v_emp := public.sesion_empno_(p_store, p_token);
  SELECT coalesce(t.exige_pin, false) INTO v_exige FROM public.tiendas t WHERE t.store_id = p_store;

  SELECT * INTO v FROM public.ventas
   WHERE store_id = p_store AND captura_id = trim(coalesce(p_captura_id, ''));
  v_hay := FOUND;

  -- Si no está (quedó en la cola y nunca subió), la interna contesta «0 borradas» como siempre.
  IF v_hay AND coalesce(v_exige, false)
     AND NOT public.puede_gestionar_(p_store, coalesce(v_emp, ''))
     AND v.capturado_por IS DISTINCT FROM v_emp THEN
    RETURN jsonb_build_object('ok', false, 'error',
      'solo puedes borrar las ventas que capturaste tú; si sobra otra, pídeselo al gerente o al subgerente');
  END IF;

  r := public.venta_eliminar__base_(p_store, p_token, p_captura_id);

  IF v_hay AND coalesce((r->>'ok')::boolean, false) AND coalesce((r->>'borradas')::int, 0) > 0 THEN
    INSERT INTO public.ventas_ediciones (store_id, venta_id, captura_id, quien, antes, despues)
    VALUES (p_store, v.id, v.captura_id, v_emp, to_jsonb(v), jsonb_build_object('borrada', true));
  END IF;

  RETURN r;
END $fn$;

REVOKE ALL ON FUNCTION public.venta_eliminar(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.venta_eliminar(text, text, text) TO anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';


-- COMPROBAR (lo último es lo que enseña el editor). Esperado: true · true · 0
SELECT
  (SELECT prosrc LIKE '%venta_eliminar__base_%' FROM pg_proc
    WHERE proname = 'venta_eliminar' AND pronamespace = 'public'::regnamespace)        AS puerta_puesta,
  (SELECT count(*) = 1 FROM pg_proc
    WHERE proname = 'venta_eliminar__base_' AND pronamespace = 'public'::regnamespace) AS interna_una,
  (SELECT count(*) FROM pg_proc
    WHERE proname = 'venta_eliminar__base_' AND pronamespace = 'public'::regnamespace
      AND has_function_privilege('anon', oid, 'EXECUTE'))                              AS interna_abierta_0;
