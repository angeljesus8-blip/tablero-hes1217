-- ============================================================
--  CERRAR SOBRANTES — HES 1217 (30-nov-2026) · Fase 3a del plan del login
-- ============================================================
-- Hallado por la auditoría desde fuera (pruebas/auditoria_desde_fuera.mjs): funciones
-- que NINGUNA pantalla usa y que la clave publicable podía llamar.
--   · accesorios_lista: 75 ventas de accesorios con vendedor, ticket y precio, sin llave
--     (la versión vieja del reporte; las pantallas usan accesorios_reporte, con llave).
--   · La migración del Apps Script (terminó el 27-oct-2026): cargar_*, resincronizar,
--     rescatar_sin_upc. Con un POST cualquiera podía DISPARARLAS (recargar desde la hoja).
--   · Sus diagnósticos: estado_datos, comparar_ventas, estado_comparacion,
--     listo_para_apagar, dias_cuadrando (conteos y quién subió qué).
--   · Utilidades internas: unaccent_, concurso_clave_nombre_, vendedor_probable_ (esta
--     última confirmaba nombres del equipo a partir de uno parecido).
--
-- Solo se les quita el permiso a anon y authenticated. NO se borran: el SQL Editor y las
-- tareas programadas (pg_cron, corren como postgres) las siguen pudiendo usar.
-- Idempotente. Si alguna no existe, se salta.
-- ============================================================
DO $do$
DECLARE fn text; r record; n int := 0;
BEGIN
  FOREACH fn IN ARRAY ARRAY['accesorios_lista',
                            'cargar_catalogo','cargar_ventas','cargar_cortes','cargar_resto','cargar_apartados_comisiones',
                            'resincronizar','rescatar_sin_upc',
                            'estado_datos','comparar_ventas','estado_comparacion','listo_para_apagar','dias_cuadrando',
                            'unaccent_','concurso_clave_nombre_','vendedor_probable_'] LOOP
    FOR r IN SELECT p.oid, pg_get_function_identity_arguments(p.oid) a
               FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
              WHERE s.nspname = 'public' AND p.proname = fn LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated', fn, r.a);
      n := n + 1;
    END LOOP;
  END LOOP;
  RAISE NOTICE 'Se cerraron % versiones', n;
END $do$;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR (lo último es lo que enseña el editor): cuántas siguen abiertas a anon. Esperado: 0.
SELECT count(*) AS siguen_abiertas_a_anon
  FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
 WHERE s.nspname = 'public'
   AND p.proname IN ('accesorios_lista','cargar_catalogo','cargar_ventas','cargar_cortes','cargar_resto','cargar_apartados_comisiones',
                     'resincronizar','rescatar_sin_upc','estado_datos','comparar_ventas','estado_comparacion','listo_para_apagar',
                     'dias_cuadrando','unaccent_','concurso_clave_nombre_','vendedor_probable_')
   AND has_function_privilege('anon', p.oid, 'EXECUTE');
