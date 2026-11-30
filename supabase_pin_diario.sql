-- ============================================================
--  PIN PERSONAL DIARIO — HES 1217 (30-nov-2026) · Fase 1 del plan del login
-- ============================================================
-- Por qué: el número de empleado bastaba para entrar, y los números estuvieron
-- públicos (historial de GitHub, 26-nov-2026). Además la «llave de tienda»
-- (tiendas.gas_token) es UNA para todos y nunca vence: dar de baja a alguien no
-- lo sacaba de un teléfono con la sesión abierta.
--
-- Qué cambia:
--   · Cada persona tiene un PIN de 6 dígitos (cifrado con bcrypt; nadie lo puede leer).
--   · Entrar con número + PIN abre una SESIÓN personal que vence a las 23:00
--     (hora de México). Su token viaja por el MISMO campo que la llave de tienda
--     (p_token / cfg.gas_token), así que las ~40 funciones no se tocan:
--     escritura_ok_ acepta las dos llaves mientras dura la transición (Fase 3 la
--     quita para la 1217).
--   · El PIN se crea con un CÓDIGO DE ALTA de 8 dígitos que da la gerencia en
--     persona (un solo uso, vence en 24 h). Sin él, saber el número de alguien
--     bastaría para ponerle PIN y entrar como esa persona.
--   · 5 PIN equivocados bloquean ese número 15 minutos; los fallos también cuentan
--     en el límite por IP que ya existe (login_intentos / login_bloqueos).
--   · Dar de baja (empleados.activo = false) invalida sus sesiones al instante.
--
-- GOBERNANZA: PIN, tokens y códigos se guardan como HASH, en tablas sin ningún
-- permiso para anon/authenticated. Ninguna pantalla los lee. No se publica nada.
--
-- ⚠️ escritura_ok_ se REDEFINE aquí (la original está en supabase_preventa_series.sql).
--    Repegar aquel archivo devolvería la versión sin sesiones y dejaría fuera a todo
--    el equipo. Si hay que repegarlo, repega ESTE después.
--
-- Se pega completo en el SQL Editor del proyecto "HES". Es idempotente.
-- Requiere que ya esté supabase_login_limite.sql (usa login_empleado_filas_).
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;


-- ── 1 · Tablas (sin permisos para nadie: solo las funciones las tocan) ──
CREATE TABLE IF NOT EXISTS public.empleado_pin (
  store_id        text        NOT NULL,
  empno           text        NOT NULL,
  pin_hash        text        NOT NULL,
  creado          timestamptz NOT NULL DEFAULT now(),
  fallos          int         NOT NULL DEFAULT 0,
  bloqueado_hasta timestamptz,
  PRIMARY KEY (store_id, empno)
);

CREATE TABLE IF NOT EXISTS public.sesiones (
  token_hash  text        PRIMARY KEY,
  store_id    text        NOT NULL,
  empno       text        NOT NULL,
  creada      timestamptz NOT NULL DEFAULT now(),
  vence       timestamptz NOT NULL,
  revocada    timestamptz,
  dispositivo text
);
CREATE INDEX IF NOT EXISTS sesiones_por_persona ON public.sesiones (store_id, empno);

CREATE TABLE IF NOT EXISTS public.altas_pin (
  codigo_hash text        PRIMARY KEY,
  store_id    text        NOT NULL,
  empno       text        NOT NULL,
  creado      timestamptz NOT NULL DEFAULT now(),
  vence       timestamptz NOT NULL,
  usado       timestamptz,
  creado_por  text
);
CREATE INDEX IF NOT EXISTS altas_pin_por_persona ON public.altas_pin (store_id, empno);

ALTER TABLE public.empleado_pin ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sesiones     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.altas_pin    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.empleado_pin, public.sesiones, public.altas_pin FROM PUBLIC, anon, authenticated;


-- ── 2 · Piezas internas ─────────────────────────────────────
-- Hasta cuándo vale una sesión: hoy a las 23:00 de México. Si se entra después
-- de las 23:00 (raro: la tienda ya cerró), vale una hora.
CREATE OR REPLACE FUNCTION public.sesion_vence_()
RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN (now() AT TIME ZONE 'America/Mexico_City')::time < time '23:00'
              THEN ((now() AT TIME ZONE 'America/Mexico_City')::date + time '23:00') AT TIME ZONE 'America/Mexico_City'
              ELSE now() + interval '1 hour' END;
$$;

CREATE OR REPLACE FUNCTION public.hash_token_(p text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, extensions, pg_temp
AS $$ SELECT encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex'); $$;

-- ¿Este token es una sesión VIVA de alguien ACTIVO de esta tienda?
CREATE OR REPLACE FUNCTION public.sesion_valida_(p_store text, p_token text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sesiones s
      JOIN public.empleados e ON e.store_id = s.store_id AND e.empno = s.empno AND e.activo = true
     WHERE length(coalesce(p_token, '')) >= 40
       AND s.token_hash = public.hash_token_(p_token)
       AND s.store_id = p_store
       AND s.revocada IS NULL
       AND s.vence > now());
$$;

-- El número de quien trae ese token (para la Fase 3: identificar por sesión, no por lo que diga el teléfono)
CREATE OR REPLACE FUNCTION public.sesion_empno_(p_store text, p_token text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT s.empno FROM public.sesiones s
    JOIN public.empleados e ON e.store_id = s.store_id AND e.empno = s.empno AND e.activo = true
   WHERE s.token_hash = public.hash_token_(p_token) AND s.store_id = p_store
     AND s.revocada IS NULL AND s.vence > now()
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.sesion_abrir_(p_store text, p_empno text, p_dispositivo text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_tok text := 'S' || encode(extensions.gen_random_bytes(32), 'hex');
BEGIN
  INSERT INTO public.sesiones (token_hash, store_id, empno, vence, dispositivo)
  VALUES (public.hash_token_(v_tok), p_store, p_empno, public.sesion_vence_(), left(p_dispositivo, 120));
  DELETE FROM public.sesiones WHERE vence < now() - interval '30 days';   -- limpieza al paso
  RETURN v_tok;
END $$;

-- Anota un fallo en el límite por IP (el mismo de login_empleado). Sin IP (pruebas), no hace nada.
CREATE OR REPLACE FUNCTION public.login_fallo_ip_()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_ip text := public.ip_cliente_(); v_n int;
BEGIN
  IF v_ip IS NULL THEN RETURN; END IF;
  INSERT INTO public.login_intentos (ip, en) VALUES (v_ip, now());
  SELECT count(*) INTO v_n FROM public.login_intentos i WHERE i.ip = v_ip AND i.en > now() - interval '10 minutes';
  IF v_n >= 15 THEN
    INSERT INTO public.login_bloqueos (ip, hasta) VALUES (v_ip, now() + interval '15 minutes')
    ON CONFLICT (ip) DO UPDATE SET hasta = excluded.hasta;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ip_bloqueada_()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.login_bloqueos b WHERE b.ip = public.ip_cliente_() AND b.hasta > now()); $$;

-- La fila que la app ya sabe leer (la misma de login_empleado), con la llave de la SESIÓN y su vencimiento
CREATE OR REPLACE FUNCTION public.fila_sesion_(p_empno text, p_token text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT to_jsonb(f) || jsonb_build_object('gas_token', p_token, 'vence', public.sesion_vence_())
    FROM public.login_empleado_filas_(p_empno) f LIMIT 1;
$$;

-- Un PIN aceptable: 6 dígitos, no todos iguales, no 123456 / 654321, y no el propio número.
CREATE OR REPLACE FUNCTION public.pin_aceptable_(p_pin text, p_empno text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN coalesce(p_pin, '') !~ '^[0-9]{6}$'                       THEN 'El PIN debe tener 6 dígitos.'
    WHEN p_pin ~ '^(.)\1{5}$'                                      THEN 'Ese PIN es muy fácil (todos iguales).'
    WHEN p_pin IN ('123456','234567','345678','456789','012345',
                   '654321','765432','876543','987654','543210')   THEN 'Ese PIN es muy fácil (números seguidos).'
    WHEN right(p_empno, 6) = p_pin                                 THEN 'El PIN no puede ser tu número de empleado.'
    ELSE NULL END;
$$;


-- ── 3 · Entrar con número + PIN ─────────────────────────────
-- Devuelve jsonb (no lanza errores): un fallo tiene que QUEDAR anotado, y un RAISE lo desharía.
--   { ok:true, fila:{…} }  ·  { ok:false, error:'pin_incorrecto'|'sin_pin'|'pin_bloqueado'|'demasiados_intentos', … }
CREATE OR REPLACE FUNCTION public.login_pin(p_empno text, p_pin text, p_dispositivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_store text; v_p public.empleado_pin%ROWTYPE; v_tok text; v_ok boolean;
BEGIN
  IF public.ip_bloqueada_() THEN RETURN jsonb_build_object('ok', false, 'error', 'demasiados_intentos'); END IF;
  SELECT f.store_id INTO v_store FROM public.login_empleado_filas_(p_empno) f LIMIT 1;
  IF v_store IS NULL THEN                     -- número que no existe: misma respuesta que un PIN equivocado
    PERFORM public.login_fallo_ip_();
    RETURN jsonb_build_object('ok', false, 'error', 'pin_incorrecto');
  END IF;
  SELECT * INTO v_p FROM public.empleado_pin WHERE store_id = v_store AND empno = p_empno;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_pin'); END IF;
  IF v_p.bloqueado_hasta > now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'pin_bloqueado', 'hasta', v_p.bloqueado_hasta);
  END IF;
  v_ok := coalesce(p_pin, '') ~ '^[0-9]{6}$' AND extensions.crypt(p_pin, v_p.pin_hash) = v_p.pin_hash;
  IF NOT v_ok THEN
    UPDATE public.empleado_pin
       SET fallos = CASE WHEN fallos + 1 >= 5 THEN 0 ELSE fallos + 1 END,
           bloqueado_hasta = CASE WHEN fallos + 1 >= 5 THEN now() + interval '15 minutes' ELSE bloqueado_hasta END
     WHERE store_id = v_store AND empno = p_empno;
    PERFORM public.login_fallo_ip_();
    IF v_p.fallos + 1 >= 5 THEN RETURN jsonb_build_object('ok', false, 'error', 'pin_bloqueado', 'hasta', now() + interval '15 minutes'); END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'pin_incorrecto', 'quedan', 5 - (v_p.fallos + 1));
  END IF;
  UPDATE public.empleado_pin SET fallos = 0, bloqueado_hasta = NULL WHERE store_id = v_store AND empno = p_empno;
  v_tok := public.sesion_abrir_(v_store, p_empno, p_dispositivo);
  RETURN jsonb_build_object('ok', true, 'fila', public.fila_sesion_(p_empno, v_tok));
END $$;


-- ── 4 · Crear (o cambiar) el PIN con un código de alta ──────
CREATE OR REPLACE FUNCTION public.pin_crear(p_empno text, p_codigo text, p_pin text, p_dispositivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_store text; v_alta public.altas_pin%ROWTYPE; v_mal text; v_tok text;
BEGIN
  IF public.ip_bloqueada_() THEN RETURN jsonb_build_object('ok', false, 'error', 'demasiados_intentos'); END IF;
  SELECT f.store_id INTO v_store FROM public.login_empleado_filas_(p_empno) f LIMIT 1;
  SELECT * INTO v_alta FROM public.altas_pin a
   WHERE v_store IS NOT NULL AND a.codigo_hash = public.hash_token_(p_codigo)
     AND a.store_id = v_store AND a.empno = p_empno AND a.usado IS NULL AND a.vence > now();
  IF NOT FOUND THEN
    PERFORM public.login_fallo_ip_();
    RETURN jsonb_build_object('ok', false, 'error', 'codigo_invalido');
  END IF;
  v_mal := public.pin_aceptable_(p_pin, p_empno);
  IF v_mal IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'pin_debil', 'mensaje', v_mal); END IF;
  INSERT INTO public.empleado_pin (store_id, empno, pin_hash)
  VALUES (v_store, p_empno, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)))
  ON CONFLICT (store_id, empno) DO UPDATE SET pin_hash = excluded.pin_hash, creado = now(), fallos = 0, bloqueado_hasta = NULL;
  UPDATE public.altas_pin SET usado = now() WHERE codigo_hash = v_alta.codigo_hash;
  -- Un PIN nuevo cierra las sesiones de antes (si se reinició porque alguien más lo sabía, que se quede fuera)
  UPDATE public.sesiones SET revocada = now() WHERE store_id = v_store AND empno = p_empno AND revocada IS NULL;
  v_tok := public.sesion_abrir_(v_store, p_empno, p_dispositivo);
  RETURN jsonb_build_object('ok', true, 'fila', public.fila_sesion_(p_empno, v_tok));
END $$;


-- ── 5 · Salir (cierra la sesión EN EL SERVIDOR, no solo en el teléfono) ──
CREATE OR REPLACE FUNCTION public.sesion_cerrar(p_token text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$ UPDATE public.sesiones SET revocada = now() WHERE token_hash = public.hash_token_(p_token) AND revocada IS NULL; $$;


-- ── 6 · Gerencia: códigos de alta y cerrar sesiones de alguien ──
-- ¿Quien llama es gerencia de esta tienda? Por su SESIÓN personal (número + PIN) o por su correo (admin_de).
CREATE OR REPLACE FUNCTION public.es_gerencia_(p_store text, p_token text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT coalesce(public.admin_de(p_store), false)
      OR EXISTS (SELECT 1 FROM public.empleados e
                  WHERE e.store_id = p_store AND e.activo AND e.admin
                    AND e.empno = public.sesion_empno_(p_store, p_token));
$$;

-- Código de alta para UNA persona (botón de Admin → Equipo). Lo devuelve una sola vez; en la base queda solo su hash.
CREATE OR REPLACE FUNCTION public.alta_pin_generar(p_store text, p_token text, p_empno text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_cod text;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empleados WHERE store_id = p_store AND empno = p_empno AND activo) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_existe');
  END IF;
  UPDATE public.altas_pin SET usado = now() WHERE store_id = p_store AND empno = p_empno AND usado IS NULL;   -- el anterior ya no sirve
  v_cod := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 100000000)::text, 8, '0');
  INSERT INTO public.altas_pin (codigo_hash, store_id, empno, vence, creado_por)
  VALUES (public.hash_token_(v_cod), p_store, p_empno, now() + interval '24 hours',
          coalesce(public.sesion_empno_(p_store, p_token), auth.jwt()->>'email'));
  RETURN jsonb_build_object('ok', true, 'codigo', v_cod, 'vence', now() + interval '24 hours');
END $$;

-- Cerrar TODAS las sesiones de una persona (teléfono perdido, alguien que se va)
CREATE OR REPLACE FUNCTION public.sesiones_cerrar_de(p_store text, p_token text, p_empno text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_n int;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  UPDATE public.sesiones SET revocada = now() WHERE store_id = p_store AND empno = p_empno AND revocada IS NULL AND vence > now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'cerradas', v_n);
END $$;

-- ARRANQUE (solo desde el SQL Editor; nadie más puede llamarla): un código para cada persona activa de la tienda.
-- Uso:  SELECT * FROM public.altas_pin_todos_('1217');   → nombre, número y código. Se reparten en persona.
CREATE OR REPLACE FUNCTION public.altas_pin_todos_(p_store text)
RETURNS TABLE (nombre text, empno text, codigo text, vence timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE e record; v_cod text;
BEGIN
  FOR e IN SELECT x.empno, x.nombre FROM public.empleados x WHERE x.store_id = p_store AND x.activo ORDER BY x.nombre LOOP
    UPDATE public.altas_pin SET usado = now() WHERE store_id = p_store AND altas_pin.empno = e.empno AND usado IS NULL;
    v_cod := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 100000000)::text, 8, '0');
    INSERT INTO public.altas_pin (codigo_hash, store_id, empno, vence, creado_por)
    VALUES (public.hash_token_(v_cod), p_store, e.empno, now() + interval '24 hours', 'sql_editor');
    nombre := e.nombre; empno := e.empno; codigo := v_cod; vence := now() + interval '24 hours';
    RETURN NEXT;
  END LOOP;
END $$;


-- REINICIO de UNA persona (solo SQL Editor), mientras llega el botón de Admin → Equipo:
--   SELECT * FROM public.alta_pin_de_('1217', '<número>');
-- No toca los códigos de los demás. Al crear su PIN nuevo, se cierran sus sesiones de antes.
CREATE OR REPLACE FUNCTION public.alta_pin_de_(p_store text, p_empno text)
RETURNS TABLE (nombre text, empno text, codigo text, vence timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_nom text; v_cod text;
BEGIN
  SELECT x.nombre INTO v_nom FROM public.empleados x WHERE x.store_id = p_store AND x.empno = p_empno AND x.activo;
  IF v_nom IS NULL THEN RAISE EXCEPTION 'No hay nadie activo con el número % en la tienda %', p_empno, p_store; END IF;
  UPDATE public.altas_pin SET usado = now() WHERE store_id = p_store AND altas_pin.empno = p_empno AND usado IS NULL;
  v_cod := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 100000000)::text, 8, '0');
  INSERT INTO public.altas_pin (codigo_hash, store_id, empno, vence, creado_por)
  VALUES (public.hash_token_(v_cod), p_store, p_empno, now() + interval '24 hours', 'sql_editor');
  nombre := v_nom; empno := p_empno; codigo := v_cod; vence := now() + interval '24 hours';
  RETURN NEXT;
END $$;


-- ── 7 · La puerta de escritura acepta la llave de la SESIÓN (además de la de tienda, por ahora) ──
-- Original en supabase_preventa_series.sql. Misma firma: las ~40 funciones que la llaman no cambian.
CREATE OR REPLACE FUNCTION public.escritura_ok_(p_store text, p_token text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tiendas t
     WHERE t.store_id = p_store
       AND coalesce(t.activo, true) = true
       AND length(coalesce(p_token,'')) >= 8
       AND p_token = t.gas_token
  )
  OR public.sesion_valida_(p_store, p_token);
$$;


-- ── 8 · Permisos ────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.sesion_vence_()                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hash_token_(text)                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sesion_valida_(text, text)           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sesion_empno_(text, text)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sesion_abrir_(text, text, text)      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.login_fallo_ip_()                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ip_bloqueada_()                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fila_sesion_(text, text)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pin_aceptable_(text, text)           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.es_gerencia_(text, text)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.altas_pin_todos_(text)               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.alta_pin_de_(text, text)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.escritura_ok_(text, text)            FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.login_pin(text, text, text)              FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pin_crear(text, text, text, text)        FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sesion_cerrar(text)                      FROM PUBLIC;
REVOKE ALL ON FUNCTION public.alta_pin_generar(text, text, text)       FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sesiones_cerrar_de(text, text, text)     FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.login_pin(text, text, text)           TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pin_crear(text, text, text, text)     TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sesion_cerrar(text)                   TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alta_pin_generar(text, text, text)    TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sesiones_cerrar_de(text, text, text)  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
