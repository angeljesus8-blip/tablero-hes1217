-- ============================================================
--  ⚠️ 1-dic-2026: supabase_lecturas_gerencia.sql agrega en la base el permiso de gerencia a
--     funciones de este archivo (solo gerencia las lee). Si repegas éste, REPEGA AQUEL
--     DESPUÉS o el hueco vuelve sin dar error.
--  LECTURAS CON LLAVE — HES 1217 (30-nov-2026) · Fase 3 del plan del login
-- ============================================================
-- Hallado el 30-nov-2026, con el candado paso 2 ya pegado: trece lecturas NO pasaban por
-- el candado y respondían a CUALQUIERA con la clave publicable (que viene en el HTML):
--   ventas_detalle (serie, vendedor, precio), accesorios_reporte (tickets con empleado),
--   concurso_lista / concurso_marcador / concurso_participantes_lista (número de empleado
--   y nombre), equipo_divergencias (nombres del equipo), ventas_hoy (attach por vendedor),
--   preventa_lista, accesorios_catalogo_lista, concurso_config, captura_config, y (hallados
--   después por la regla nueva del verificador) concurso_detalle (renglones del ticket,
--   con serie) y concurso_roles_lista.
--
-- Cómo se cierra, SIN reescribir sus cuerpos:
--   · la función original se RENOMBRA a <nombre>__abierta_ y se le quita todo permiso;
--   · en su lugar queda una puerta con el MISMO nombre, los MISMOS parámetros y lo MISMO
--     que devuelve, más `p_token`; pasa por candado_ok_ (sin llave o con llave mala: nada).
--   Acepta la llave de la sesión del PIN (escritura_ok_ de supabase_pin_diario.sql).
--
-- ⚠️ Repegar un .sql viejo que defina una de estas funciones crea OTRA versión sin llave
--    junto a la puerta. PostgREST no sabría cuál usar con solo p_store (error, no datos),
--    pero quedaría sucio: si pasa, vuelve a pegar ESTE archivo y borra la vieja a mano.
--
-- Se pega completo en el SQL Editor del proyecto "HES". Es idempotente.
-- Requiere: supabase_candado.sql (candado_ok_) y supabase_pin_diario.sql.
-- ============================================================

DO $do$
DECLARE
  fn       text;
  n        int;
  v_oid    oid;
  v_args   text;     -- con nombres y DEFAULT, para declarar la puerta
  v_ident  text;     -- con nombres y tipos, sin DEFAULT
  v_res    text;
  v_names  text;     -- solo los nombres, para pasarlos
  v_tabla  boolean;
  v_cuerpo text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['ventas_hoy','ventas_detalle','accesorios_reporte','concurso_lista','concurso_marcador',
                            'concurso_participantes_lista','equipo_divergencias','preventa_lista',
                            'accesorios_catalogo_lista','concurso_config','captura_config',
                            'concurso_detalle','concurso_roles_lista'] LOOP
    -- 1 · Si aún no se renombró, la ÚNICA versión vigente pasa a ser la interna
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
                    WHERE s.nspname = 'public' AND p.proname = fn || '__abierta_') THEN
      SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
       WHERE s.nspname = 'public' AND p.proname = fn;
      IF n <> 1 THEN
        RAISE EXCEPTION 'Esperaba UNA %, hay %. No se tocó nada: avísale a Claude.', fn, n;
      END IF;
      SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
       WHERE s.nspname = 'public' AND p.proname = fn;
      IF pg_get_function_identity_arguments(v_oid) NOT LIKE 'p_store text%' THEN
        RAISE EXCEPTION '% no empieza con (p_store text): %. No se tocó nada.', fn, pg_get_function_identity_arguments(v_oid);
      END IF;
      EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I', fn, pg_get_function_identity_arguments(v_oid), fn || '__abierta_');
    ELSE
      -- Ya renombrada. Si alguien repegó un archivo viejo, aquí habría una %fn sin llave: se borra.
      FOR v_oid IN SELECT p.oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
                    WHERE s.nspname = 'public' AND p.proname = fn
                      AND pg_get_function_identity_arguments(p.oid) NOT LIKE '%p_token text' LOOP
        EXECUTE format('DROP FUNCTION public.%I(%s)', fn, pg_get_function_identity_arguments(v_oid));
      END LOOP;
    END IF;

    -- 2 · La interna, cerrada para todos
    SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public' AND p.proname = fn || '__abierta_';
    v_args  := pg_get_function_arguments(v_oid);
    v_ident := pg_get_function_identity_arguments(v_oid);
    v_res   := pg_get_function_result(v_oid);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated', fn || '__abierta_', v_ident);

    -- 3 · La puerta: mismos parámetros + p_token, mismo resultado
    SELECT string_agg(split_part(trim(a), ' ', 1), ', ' ORDER BY i) INTO v_names
      FROM unnest(string_to_array(v_ident, ',')) WITH ORDINALITY AS t(a, i);
    v_tabla := v_res ~* '^(TABLE|SETOF)';
    v_cuerpo := CASE WHEN v_tabla
      THEN format('BEGIN IF NOT public.candado_ok_(p_store, p_token, %L) THEN RETURN; END IF; RETURN QUERY SELECT * FROM public.%I(%s); END',
                  fn, fn || '__abierta_', v_names)
      ELSE format('BEGIN IF NOT public.candado_ok_(p_store, p_token, %L) THEN RETURN NULL; END IF; RETURN public.%I(%s); END',
                  fn, fn || '__abierta_', v_names) END;
    EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s, p_token text DEFAULT NULL) RETURNS %s '
                   'LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS %L',
                   fn, v_args, v_res, v_cuerpo);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s, text) FROM PUBLIC', fn, v_ident);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s, text) TO anon, authenticated', fn, v_ident);
  END LOOP;
END $do$;

-- ── 4 · Quien las llama POR DENTRO va a la interna (30-nov-2026, el mismo día) ──
-- Error mío al cerrarlas: `tablero_todo` (que ya revisa la llave al entrar) llamaba por dentro
-- a ventas_hoy(p_store) SIN llave; al quedar la puerta, recibía vacío y el attach del día dejó de
-- verse en el tablero. Toda función que llame por dentro a una de éstas pasa a llamar a su
-- __abierta_. Se reescribe la definición QUE VIVE EN LA BASE (pg_get_functiondef), no una copia
-- del repo: así no se regresa nada viejo. CREATE OR REPLACE conserva dueño y permisos.
DO $do$
DECLARE
  nombres text[] := ARRAY['ventas_hoy','ventas_detalle','accesorios_reporte','concurso_lista','concurso_marcador',
                          'concurso_participantes_lista','equipo_divergencias','preventa_lista',
                          'accesorios_catalogo_lista','concurso_config','captura_config',
                          'concurso_detalle','concurso_roles_lista'];
  patron text;
  r record; d text; n int := 0;
BEGIN
  patron := 'public\.(' || array_to_string(nombres, '|') || ')\s*\(';
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
            WHERE s.nspname = 'public'
              AND p.prokind = 'f'
              AND NOT (p.proname = ANY (nombres))
              AND p.proname NOT LIKE '%\_\_abierta\_'
              AND p.prosrc ~ patron LOOP
    d := pg_get_functiondef(r.oid);
    d := regexp_replace(d, '(public\.(' || array_to_string(nombres, '|') || '))(\s*\()', '\1__abierta_\3', 'g');
    EXECUTE d;
    n := n + 1;
    RAISE NOTICE 'Ahora llama a la interna: %', r.proname;
  END LOOP;
  RAISE NOTICE 'Funciones que llamaban por dentro, corregidas: %', n;
END $do$;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR (lo último es lo que enseña el editor): con una llave falsa, todas en cero.
SELECT (SELECT count(*) FROM public.ventas_detalle('1217', NULL, 'llave-falsa'))            AS ventas_detalle,
       (SELECT count(*) FROM public.accesorios_reporte('1217', p_token => 'llave-falsa'))   AS accesorios_reporte,
       (SELECT count(*) FROM public.concurso_marcador('1217', p_token => 'llave-falsa'))    AS concurso_marcador,
       (SELECT count(*) FROM public.equipo_divergencias('1217', 'llave-falsa'))             AS equipo_divergencias;
