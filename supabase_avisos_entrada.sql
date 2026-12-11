-- ============================================================
--  AVISOS DEL HORARIO — aviso de ENTRADA 3 h antes  ·  11-dic-2026
-- ============================================================
--  Pedido de Ángel: «que se nos notifique la hora de entrada 3 horas antes»
--  (con media hora, a quien se le olvidó ya no le da tiempo de llegar).
--
--  Se suma un tipo más, `entrada`, al mismo sistema de comida y Ley Silla
--  (supabase_avisos_horario_fase2.sql). La hora la sigue calculando la app
--  —la de la etiqueta del turno que se publicó—; aquí solo se acepta y se manda.
--
--  Tres cambios, sobre lo que VIVE en la base (no sobre la copia del repo:
--  avisos_semana_guardar ya fue reescrita por supabase_horario_gerencia_pin.sql):
--    1. La tabla acepta el tipo `entrada`.
--    2. avisos_semana_guardar deja pasar `entrada`.
--    3. avisos_tick la manda 3 h antes, con su mensaje.
--
--  Orden: da igual. La app nueva con este SQL sin pegar no rompe nada (la
--  función descarta los tipos que no conoce); este SQL con la app vieja,
--  tampoco (simplemente no llegan filas de entrada).
--  Idempotente: si ya se pegó, avisa y no toca nada.
--  GOBERNANZA: mismo dato que ya vive aquí (hora por número de empleado), tras
--  la misma puerta (es_gerencia_). Nada nuevo se publica.
-- ============================================================

-- ── 1 · La tabla acepta `entrada` ──
DO $do$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
      JOIN pg_class t ON t.oid = con.conrelid JOIN pg_namespace s ON s.oid = t.relnamespace
     WHERE s.nspname = 'public' AND t.relname = 'horario_avisos' AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) ~ 'tipo'
  LOOP
    EXECUTE format('ALTER TABLE public.horario_avisos DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.horario_avisos
    ADD CONSTRAINT horario_avisos_tipo_check CHECK (tipo IN ('comida','ls1','ls2','entrada'));
  RAISE NOTICE '1/3 · horario_avisos acepta entrada';
END $do$;


-- ── 2 y 3 · Las dos funciones, sobre su definición viva ──
DO $do$
DECLARE v_oid oid; d text; n int;
  viejo_g  constant text := $t$x.tipo IN ('comida','ls1','ls2')$t$;
  nuevo_g  constant text := $t$x.tipo IN ('comida','ls1','ls2','entrada')$t$;
  viejo_t1 constant text := $t$CASE a.tipo WHEN 'comida' THEN interval '10 minutes'$t$;
  nuevo_t1 constant text := $t$CASE a.tipo WHEN 'entrada' THEN interval '3 hours' WHEN 'comida' THEN interval '10 minutes'$t$;
  viejo_t2 constant text := $t$v_msg := CASE r.tipo$t$;
  nuevo_t2 constant text := $t$v_msg := CASE r.tipo
      WHEN 'entrada' THEN '⏰ Hoy entras a las ' || to_char(r.hora, 'HH24:MI') || ' (en 3 h).'$t$;
BEGIN
  -- 2 · avisos_semana_guardar
  SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'avisos_semana_guardar';
  IF n <> 1 THEN RAISE EXCEPTION 'Esperaba UNA avisos_semana_guardar, hay %. No se tocó nada: avísale a Claude.', n; END IF;
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'avisos_semana_guardar';
  d := pg_get_functiondef(v_oid);
  IF strpos(d, nuevo_g) > 0 THEN
    RAISE NOTICE '2/3 · avisos_semana_guardar ya acepta entrada: se deja';
  ELSIF strpos(d, viejo_g) = 0 THEN
    RAISE EXCEPTION 'avisos_semana_guardar no dice lo que esperaba. No se tocó nada: avísale a Claude.';
  ELSE
    EXECUTE replace(d, viejo_g, nuevo_g);     -- CREATE OR REPLACE: mismos permisos
    RAISE NOTICE '2/3 · avisos_semana_guardar acepta entrada';
  END IF;

  -- 3 · avisos_tick
  SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'avisos_tick';
  IF n <> 1 THEN RAISE EXCEPTION 'Esperaba UNA avisos_tick, hay %. No se tocó nada: avísale a Claude.', n; END IF;
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'avisos_tick';
  d := pg_get_functiondef(v_oid);
  IF strpos(d, $t$WHEN 'entrada'$t$) > 0 THEN
    RAISE NOTICE '3/3 · avisos_tick ya manda la entrada: se deja';
  ELSIF strpos(d, viejo_t1) = 0 OR strpos(d, viejo_t2) = 0 THEN
    RAISE EXCEPTION 'avisos_tick no dice lo que esperaba. No se tocó nada: avísale a Claude.';
  ELSE
    EXECUTE replace(replace(d, viejo_t1, nuevo_t1), viejo_t2, nuevo_t2);
    RAISE NOTICE '3/3 · avisos_tick manda la entrada 3 h antes';
  END IF;
END $do$;


-- ============================================================
--  COMPROBAR (después de pegar)
-- ============================================================
--  1) Las dos funciones ya hablan de entrada (deben salir 2 filas):
--       select proname from pg_proc
--        where proname in ('avisos_semana_guardar','avisos_tick')
--          and pg_get_functiondef(oid) like '%entrada%';
--
--  2) Después de que la app nueva esté publicada y el gerente abra el horario
--     (la lista se manda sola), las entradas programadas:
--       select fecha, empno, tipo, to_char(hora,'HH24:MI') hora,
--              to_char(enviado_en at time zone 'America/Mexico_City','HH24:MI') enviado,
--              resultado->>'error' error
--         from horario_avisos where tipo = 'entrada' and fecha >= current_date
--        order by fecha, hora;
-- ============================================================
