-- ============================================================
--  LEY SILLA — TERCER DESCANSO (periodo 3 y aviso ls3) · HES 1217 · 26-dic-2026
-- ============================================================
--  ⚠️ ORDEN: pegar ANTES de publicar la app nueva de horarios.
--     - Con este SQL pegado y la app vieja todavía publicada, todo sigue
--       funcionando igual (la app vieja solo usa periodos 1 y 2, y ls1/ls2).
--     - Al revés (publicar antes que este SQL), la app nueva mandaría periodo 3
--       y aviso `ls3` y las tablas/funciones actuales los rechazarían.
--
--  Con la regla nueva de Ley Silla (10 min cada 2.5 h desde entrada, reinicio
--  al inicio de comida), un asesor puede tener hasta TRES descansos al día.
--
--  Cambios (en UN solo bloque DO para que sea atómico en el SQL Editor de
--  Supabase, sobre las definiciones VIVAS en la base —no copias del repo— para
--  conservar los arreglos de supabase_horario_gerencia_pin.sql,
--  supabase_sesion_resto.sql, supabase_avisos_entrada.sql y
--  supabase_checadas_paso2.sql):
--    1. public.ley_silla_marcas: CHECK periodo IN (1, 2, 3)
--    2. public.horario_avisos:   CHECK tipo IN ('comida','ls1','ls2','ls3','entrada')
--    3. public.ley_silla_marcar: admite periodo 3 (conserva quien_sesion_ y REVOKE)
--    4. public.ley_silla_capturar: admite periodo 3 (conserva es_gerencia_ y GRANT)
--    5. public.avisos_semana_guardar: admite 'ls3' (conserva es_gerencia_ y GRANT)
--    6. public.avisos_tick: redacta mensaje distinto para ls2 («2º») y ls3 («3er»)
--       y conserva 5 min antes y REVOKE.
--
--  Nota: `ley_silla_mias`, `ley_silla_equipo`, `ley_silla_marcar_qr` y
--  `checadas_rechazos` ya admiten periodo 3 sin cambios.
--
--  Idempotente (se puede correr dos veces sin borrar datos). Si alguna tabla o
--  función no trae lo esperado, se detiene con error claro y deshace todo.
--  GOBERNANZA: mismo dato que ya vive aquí tras los mismos candados; nada nuevo se publica.
-- ============================================================

DO $do$
DECLARE
  c       text;
  v_oid   oid;
  d       text;
  d_nuevo text;
  n       int;

  viejo_m  constant text := $t$IF p_periodo NOT IN (1, 2) OR p_accion NOT IN ('salgo', 'regreso') THEN$t$;
  nuevo_m  constant text := $t$IF p_periodo NOT IN (1, 2, 3) OR p_accion NOT IN ('salgo', 'regreso') THEN$t$;

  viejo_c  constant text := $t$IF p_periodo NOT IN (1, 2) OR v_emp = '' OR p_fecha IS NULL$t$;
  nuevo_c  constant text := $t$IF p_periodo NOT IN (1, 2, 3) OR v_emp = '' OR p_fecha IS NULL$t$;

  viejo_g  constant text := $t$x.tipo IN ('comida','ls1','ls2','entrada')$t$;
  nuevo_g  constant text := $t$x.tipo IN ('comida','ls1','ls2','ls3','entrada')$t$;

  patron_t constant text := $r$ELSE([ \t]+)'🪑 Tu 2º descanso de Ley Silla es a las ' \|\| to_char\(r\.hora, 'HH24:MI'\) \|\| ' \(en 5 min\)\.'$r$;
  reemp_t  constant text := $t$WHEN 'ls2'    THEN '🪑 Tu 2º descanso de Ley Silla es a las ' || to_char(r.hora, 'HH24:MI') || ' (en 5 min).'
      ELSE               '🪑 Tu 3er descanso de Ley Silla es a las ' || to_char(r.hora, 'HH24:MI') || ' (en 5 min).'$t$;
BEGIN
  -- 1 · Tabla ley_silla_marcas acepta periodo 3
  IF to_regclass('public.ley_silla_marcas') IS NULL THEN
    RAISE EXCEPTION 'Falta la tabla public.ley_silla_marcas: pega antes supabase_ley_silla.sql. No se tocó nada.';
  END IF;
  FOR c IN
    SELECT con.conname FROM pg_constraint con
      JOIN pg_class t ON t.oid = con.conrelid JOIN pg_namespace s ON s.oid = t.relnamespace
     WHERE s.nspname = 'public' AND t.relname = 'ley_silla_marcas' AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) ~ 'periodo'
  LOOP
    EXECUTE format('ALTER TABLE public.ley_silla_marcas DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.ley_silla_marcas
    ADD CONSTRAINT ley_silla_marcas_periodo_check CHECK (periodo IN (1, 2, 3));
  RAISE NOTICE '1/6 · ley_silla_marcas acepta periodo 1, 2 y 3';

  -- 2 · Tabla horario_avisos acepta tipo `ls3`
  IF to_regclass('public.horario_avisos') IS NULL THEN
    RAISE EXCEPTION 'Falta la tabla public.horario_avisos: pega antes supabase_avisos_horario_fase2.sql. No se tocó nada.';
  END IF;
  FOR c IN
    SELECT con.conname FROM pg_constraint con
      JOIN pg_class t ON t.oid = con.conrelid JOIN pg_namespace s ON s.oid = t.relnamespace
     WHERE s.nspname = 'public' AND t.relname = 'horario_avisos' AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) ~ 'tipo'
  LOOP
    EXECUTE format('ALTER TABLE public.horario_avisos DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.horario_avisos
    ADD CONSTRAINT horario_avisos_tipo_check CHECK (tipo IN ('comida','ls1','ls2','ls3','entrada'));
  RAISE NOTICE '2/6 · horario_avisos acepta comida, ls1, ls2, ls3 y entrada';

  -- 3 · ley_silla_marcar (debe traer quien_sesion_ de supabase_sesion_resto.sql)
  SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'ley_silla_marcar';
  IF n <> 1 THEN
    RAISE EXCEPTION 'Esperaba UNA ley_silla_marcar, hay %. No se tocó nada: avísale a Claude.', n;
  END IF;
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'ley_silla_marcar';
  d := pg_get_functiondef(v_oid);
  IF strpos(d, 'quien_sesion_') = 0 THEN
    RAISE EXCEPTION 'ley_silla_marcar no trae quien_sesion_ (falta supabase_sesion_resto.sql). No se tocó nada: avísale a Claude.';
  END IF;
  IF strpos(d, nuevo_m) > 0 THEN
    RAISE NOTICE '3/6 · ley_silla_marcar ya admite periodo 3: se deja';
  ELSIF strpos(d, viejo_m) = 0 THEN
    RAISE EXCEPTION 'ley_silla_marcar no dice lo que esperaba. No se tocó nada: avísale a Claude.';
  ELSE
    EXECUTE replace(d, viejo_m, nuevo_m);   -- CREATE OR REPLACE conserva permisos/REVOKE y dueño
    RAISE NOTICE '3/6 · ley_silla_marcar admite periodo 3';
  END IF;

  -- 4 · ley_silla_capturar (debe traer es_gerencia_ de supabase_horario_gerencia_pin.sql)
  SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'ley_silla_capturar';
  IF n <> 1 THEN
    RAISE EXCEPTION 'Esperaba UNA ley_silla_capturar, hay %. No se tocó nada: avísale a Claude.', n;
  END IF;
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'ley_silla_capturar';
  d := pg_get_functiondef(v_oid);
  IF strpos(d, 'es_gerencia_') = 0 THEN
    RAISE EXCEPTION 'ley_silla_capturar no trae es_gerencia_ (falta supabase_horario_gerencia_pin.sql). No se tocó nada: avísale a Claude.';
  END IF;
  IF strpos(d, nuevo_c) > 0 THEN
    RAISE NOTICE '4/6 · ley_silla_capturar ya admite periodo 3: se deja';
  ELSIF strpos(d, viejo_c) = 0 THEN
    RAISE EXCEPTION 'ley_silla_capturar no dice lo que esperaba. No se tocó nada: avísale a Claude.';
  ELSE
    EXECUTE replace(d, viejo_c, nuevo_c);   -- CREATE OR REPLACE conserva permisos y dueño
    RAISE NOTICE '4/6 · ley_silla_capturar admite periodo 3';
  END IF;

  -- 5 · avisos_semana_guardar (debe traer es_gerencia_ y la lista de supabase_avisos_entrada.sql)
  SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'avisos_semana_guardar';
  IF n <> 1 THEN
    RAISE EXCEPTION 'Esperaba UNA avisos_semana_guardar, hay %. No se tocó nada: avísale a Claude.', n;
  END IF;
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'avisos_semana_guardar';
  d := pg_get_functiondef(v_oid);
  IF strpos(d, 'es_gerencia_') = 0 THEN
    RAISE EXCEPTION 'avisos_semana_guardar no trae es_gerencia_ (falta supabase_horario_gerencia_pin.sql). No se tocó nada: avísale a Claude.';
  END IF;
  IF strpos(d, nuevo_g) > 0 THEN
    RAISE NOTICE '5/6 · avisos_semana_guardar ya admite ls3: se deja';
  ELSIF strpos(d, viejo_g) = 0 THEN
    RAISE EXCEPTION 'avisos_semana_guardar no dice lo que esperaba (¿falta supabase_avisos_entrada.sql?). No se tocó nada: avísale a Claude.';
  ELSE
    EXECUTE replace(d, viejo_g, nuevo_g);   -- CREATE OR REPLACE conserva permisos y dueño
    RAISE NOTICE '5/6 · avisos_semana_guardar admite ls3';
  END IF;

  -- 6 · avisos_tick (debe traer entrada de supabase_avisos_entrada.sql; distingue ls2 y ls3)
  SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'avisos_tick';
  IF n <> 1 THEN
    RAISE EXCEPTION 'Esperaba UNA avisos_tick, hay %. No se tocó nada: avísale a Claude.', n;
  END IF;
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'avisos_tick';
  d := pg_get_functiondef(v_oid);
  IF strpos(d, $t$WHEN 'entrada' THEN interval '3 hours'$t$) = 0 THEN
    RAISE EXCEPTION 'avisos_tick no trae el aviso de entrada (falta supabase_avisos_entrada.sql). No se tocó nada: avísale a Claude.';
  END IF;
  IF strpos(d, $t$WHEN 'ls2'$t$) > 0 AND strpos(d, '3er descanso de Ley Silla') > 0 THEN
    RAISE NOTICE '6/6 · avisos_tick ya distingue ls2 y ls3: se deja';
  ELSIF d !~ patron_t THEN
    RAISE EXCEPTION 'avisos_tick no dice lo que esperaba en el texto de Ley Silla. No se tocó nada: avísale a Claude.';
  ELSE
    d_nuevo := regexp_replace(d, patron_t, reemp_t);
    IF d_nuevo = d OR strpos(d_nuevo, '3er descanso de Ley Silla') = 0 THEN
      RAISE EXCEPTION 'No se pudo actualizar avisos_tick. No se tocó nada: avísale a Claude.';
    END IF;
    EXECUTE d_nuevo;   -- CREATE OR REPLACE conserva REVOKE ALL
    RAISE NOTICE '6/6 · avisos_tick redacta 2º y 3er descanso de Ley Silla';
  END IF;
END $do$;

NOTIFY pgrst, 'reload schema';


-- ============================================================
--  COMPROBAR (lo último es lo que enseña el SQL Editor)
--  Esperado: true · true · 4 · true · true · true
-- ============================================================
SELECT
  EXISTS (
    SELECT 1 FROM pg_constraint con JOIN pg_class t ON t.oid = con.conrelid
     WHERE t.relname = 'ley_silla_marcas' AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) LIKE '%3%'
  ) AS marcas_acepta_3,
  EXISTS (
    SELECT 1 FROM pg_constraint con JOIN pg_class t ON t.oid = con.conrelid
     WHERE t.relname = 'horario_avisos' AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) LIKE '%ls3%'
  ) AS avisos_acepta_ls3,
  (
    SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public'
       AND (
         (p.proname IN ('ley_silla_marcar','ley_silla_capturar') AND pg_get_functiondef(p.oid) LIKE '%(1, 2, 3)%')
         OR (p.proname = 'avisos_semana_guardar' AND pg_get_functiondef(p.oid) LIKE '%''ls3''%')
         OR (p.proname = 'avisos_tick' AND pg_get_functiondef(p.oid) LIKE '%3er descanso de Ley Silla%')
       )
  ) AS funciones_4,
  (
    SELECT pg_get_functiondef(p.oid) LIKE '%quien_sesion_%'
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public' AND p.proname = 'ley_silla_marcar'
  ) AS marcar_con_sesion_y_sin_anon,
  (
    SELECT count(*) = 2 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public' AND p.proname IN ('ley_silla_capturar','avisos_semana_guardar')
       AND pg_get_functiondef(p.oid) LIKE '%es_gerencia_%'
       AND has_function_privilege('anon', p.oid, 'EXECUTE')
  ) AS gerencia_con_pin_ok,
  (
    SELECT NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public' AND p.proname = 'avisos_tick'
  ) AS tick_cerrado;
