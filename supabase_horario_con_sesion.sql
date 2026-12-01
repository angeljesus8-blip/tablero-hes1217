-- ============================================================
--  HORARIO Y TAREAS CON SESIÓN — HES 1217 (30-nov-2026) · Fase 3c del plan del login
-- ============================================================
-- Cinco funciones del horario respondían a quien tecleara un número de empleado válido:
--   · horario_equipo         → el horario COMPLETO de la tienda (equipo con nombres, semanas, configuración)
--   · tareas_semana          → las tareas hechas de la semana
--   · tareas_asignadas_mias  → los encargos de esa persona
--   · tarea_marcar           → palomear una tarea A NOMBRE de ese número
--   · tarea_asignada_marcar  → palomear un encargo a nombre de ese número
-- Los números estuvieron públicos (26-nov-2026).
--
-- Cómo se cierra, SIN reescribir sus cuerpos (el mismo patrón que supabase_lecturas_con_llave.sql):
--   · la original se renombra a <nombre>__abierta_ y se le quita todo permiso;
--   · queda una puerta con el MISMO nombre y parámetros + p_token:
--       - en las tiendas con exige_pin (la 1217): exige una sesión viva y usa el número DE LA
--         SESIÓN (no el que mande el teléfono); sin sesión, la misma respuesta que «no autorizado»;
--       - en las demás tiendas (el planeador público): exactamente igual que hoy.
--   · quien las llamara POR DENTRO pasa a llamar a la interna (lección del 30-nov: tablero_todo).
--
-- Requiere: supabase_pin_diario.sql y supabase_exige_pin.sql. Idempotente.
-- ============================================================

DO $do$
DECLARE
  fn text; n int; v_oid oid; v_args text; v_ident text; v_res text; v_names text; v_cuerpo text; v_niega text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['horario_equipo','tareas_semana','tareas_asignadas_mias','tarea_marcar','tarea_asignada_marcar'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
                    WHERE s.nspname = 'public' AND p.proname = fn || '__abierta_') THEN
      SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND p.proname = fn;
      IF n <> 1 THEN RAISE EXCEPTION 'Esperaba UNA %, hay %. No se tocó nada: avísale a Claude.', fn, n; END IF;
      SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND p.proname = fn;
      IF pg_get_function_identity_arguments(v_oid) NOT LIKE 'p_store_id text, p_empno text%' THEN
        RAISE EXCEPTION '% no empieza con (p_store_id text, p_empno text): %. No se tocó nada.', fn, pg_get_function_identity_arguments(v_oid);
      END IF;
      EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I', fn, pg_get_function_identity_arguments(v_oid), fn || '__abierta_');
    ELSE
      -- Ya renombrada: si alguien repegó un .sql viejo, la versión sin llave se borra
      FOR v_oid IN SELECT p.oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
                    WHERE s.nspname = 'public' AND p.proname = fn
                      AND pg_get_function_identity_arguments(p.oid) NOT LIKE '%p_token text' LOOP
        EXECUTE format('DROP FUNCTION public.%I(%s)', fn, pg_get_function_identity_arguments(v_oid));
      END LOOP;
    END IF;

    SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND p.proname = fn || '__abierta_';
    v_args := pg_get_function_arguments(v_oid);
    v_ident := pg_get_function_identity_arguments(v_oid);
    v_res := pg_get_function_result(v_oid);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated', fn || '__abierta_', v_ident);

    -- Los parámetros, con p_empno cambiado por el número que corresponde (el de la sesión en la 1217)
    SELECT string_agg(CASE WHEN split_part(trim(a), ' ', 1) = 'p_empno' THEN 'v_emp' ELSE split_part(trim(a), ' ', 1) END, ', ' ORDER BY i)
      INTO v_names FROM unnest(string_to_array(v_ident, ',')) WITH ORDINALITY AS t(a, i);
    -- Lo que respondían a un número no autorizado: NULL en las lecturas, {ok:false} en las que marcan
    v_niega := CASE WHEN fn LIKE '%\_marcar' THEN $q$'{"ok": false, "error": "sin_sesion"}'$q$ || '::' || v_res ELSE 'NULL' END;
    v_cuerpo := format(
      'DECLARE v_emp text := p_empno; '
      'BEGIN '
      '  IF coalesce((SELECT t.exige_pin FROM public.tiendas t WHERE t.store_id = p_store_id), false) THEN '
      '    v_emp := public.sesion_empno_(p_store_id, p_token); '
      '    IF v_emp IS NULL THEN RETURN %s; END IF; '
      '  END IF; '
      '  RETURN public.%I(%s); '
      'END', v_niega, fn || '__abierta_', v_names);
    EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s, p_token text DEFAULT NULL) RETURNS %s '
                   'LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS %L',
                   fn, v_args, v_res, v_cuerpo);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s, text) FROM PUBLIC', fn, v_ident);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s, text) TO anon, authenticated', fn, v_ident);
  END LOOP;
END $do$;

-- Quien las llama POR DENTRO va a la interna (con el número que ya validó)
DO $do$
DECLARE
  nombres text[] := ARRAY['horario_equipo','tareas_semana','tareas_asignadas_mias','tarea_marcar','tarea_asignada_marcar'];
  r record; d text; n int := 0;
BEGIN
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
            WHERE s.nspname = 'public' AND p.prokind = 'f'
              AND NOT (p.proname = ANY (nombres)) AND p.proname NOT LIKE '%\_\_abierta\_'
              AND p.prosrc ~ ('public\.(' || array_to_string(nombres, '|') || ')\s*\(') LOOP
    d := regexp_replace(pg_get_functiondef(r.oid), '(public\.(' || array_to_string(nombres, '|') || '))(\s*\()', '\1__abierta_\3', 'g');
    EXECUTE d; n := n + 1;
    RAISE NOTICE 'Ahora llama a la interna: %', r.proname;
  END LOOP;
  RAISE NOTICE 'Llamadores internos corregidos: %', n;
END $do$;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR: sin sesión, la 1217 ya no entrega su horario aunque el número sea bueno. Esperado: true.
SELECT public.horario_equipo('1217',
         (SELECT e.empno FROM public.empleados e WHERE e.store_id = '1217' AND e.activo LIMIT 1)) IS NULL
       AS horario_1217_cerrado_sin_sesion;
