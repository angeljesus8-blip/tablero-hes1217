-- ============================================================
--  VENTAS SEMANALES CON LA SESIÓN DEL PIN — HES 1217 (1-dic-2026)
-- ============================================================
-- Ventas semanales (Cloudflare, fuera de la bóveda) se abría con el candado de Cloudflare
-- Access (correo + código). Ángel pidió que entre como el Arqueo: con la sesión del PIN del
-- tablero, que venza a las 23:00 y que dar de baja (o «Cerrar sesiones») saque al momento.
--
--   · ventas_traspaso_crear: el tablero pide un CÓDIGO de un solo uso (2 min) con su sesión.
--   · ventas_traspaso_canjear: el SERVIDOR de Ventas (no la página) lo canjea por su propia
--     sesión de la misma persona (tabla `sesiones`, vence 23:00) y la guarda en una cookie.
--   · ventas_sesion: en cada consulta, el servidor de Ventas pregunta si esa sesión sigue viva
--     y con qué papel. Baja, sesión cerrada, vencida o puesto cambiado → no.
--
-- Quién entra, POR PUESTO (no por Admin): gerente, subgerente y fieldmaster. Es el mismo
-- criterio que la tarjeta del menú (index.html, renderMenuCards): por el PRINCIPIO del puesto,
-- sin acentos ni mayúsculas. «subgerente» no empieza por «gerente»: no se cuelan uno en otro.
--
-- Tabla de códigos PROPIA (no sesion_traspasos del Arqueo): un código de ventas no abre el
-- Arqueo ni al revés, y este archivo no toca nada del Arqueo.
--
-- Sin límite por IP al canjear, a propósito: quien canjea es el Worker, y todas sus peticiones
-- salen de las IPs de Cloudflare: cinco códigos viejos bloquearían a todo el equipo. El código
-- son 128 bits al azar, de un uso y 2 minutos: no hay nada que adivinar.
--
-- Requiere: supabase_pin_diario.sql. Idempotente.
-- GOBERNANZA: códigos y llaves solo como hash; nada se publica.
-- ============================================================

-- ── 1 · El papel de alguien en Ventas (NULL = no entra) ──
CREATE OR REPLACE FUNCTION public.ventas_rol_(p_store text, p_empno text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN p LIKE 'subgerente%' THEN 'subgerente'
              WHEN p LIKE 'gerente%'    THEN 'gerente'
              WHEN p LIKE 'field%'      THEN 'fieldmaster' END
    FROM (SELECT lower(trim(translate(coalesce(e.puesto, ''), 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'))) AS p
            FROM public.empleados e
           WHERE e.store_id = p_store AND e.empno = p_empno AND e.activo = true
           LIMIT 1) x;
$$;

-- ── 2 · Códigos de un solo uso ──
CREATE TABLE IF NOT EXISTS public.ventas_traspasos (
  codigo_hash text        PRIMARY KEY,
  store_id    text        NOT NULL,
  empno       text        NOT NULL,
  creado      timestamptz NOT NULL DEFAULT now(),
  vence       timestamptz NOT NULL,
  usado       timestamptz
);
ALTER TABLE public.ventas_traspasos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ventas_traspasos FROM PUBLIC, anon, authenticated;

-- El tablero lo pide con SU sesión
CREATE OR REPLACE FUNCTION public.ventas_traspaso_crear(p_store text, p_token text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_emp text := public.sesion_empno_(p_store, p_token); v_cod text;
BEGIN
  IF v_emp IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion'); END IF;
  IF public.ventas_rol_(p_store, v_emp) IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  v_cod := encode(extensions.gen_random_bytes(16), 'hex');
  INSERT INTO public.ventas_traspasos (codigo_hash, store_id, empno, vence)
  VALUES (public.hash_token_(v_cod), p_store, v_emp, now() + interval '2 minutes');
  DELETE FROM public.ventas_traspasos WHERE vence < now() - interval '1 day';   -- limpieza al paso
  RETURN jsonb_build_object('ok', true, 'codigo', v_cod);
END $$;

-- El servidor de Ventas lo canjea por su propia sesión de la misma persona (vence a las 23:00)
CREATE OR REPLACE FUNCTION public.ventas_traspaso_canjear(p_codigo text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE t public.ventas_traspasos%ROWTYPE; v_rol text; v_nom text; v_tok text;
BEGIN
  IF coalesce(p_codigo, '') !~ '^[0-9a-f]{32}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'codigo_invalido'); END IF;
  UPDATE public.ventas_traspasos SET usado = now()
   WHERE codigo_hash = public.hash_token_(p_codigo) AND usado IS NULL AND vence > now()
  RETURNING * INTO t;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'codigo_invalido'); END IF;
  -- Que siga teniendo el puesto al canjear (lo pudieron dar de baja en esos 2 minutos)
  v_rol := public.ventas_rol_(t.store_id, t.empno);
  IF v_rol IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  SELECT e.nombre INTO v_nom FROM public.empleados e WHERE e.store_id = t.store_id AND e.empno = t.empno;
  v_tok := public.sesion_abrir_(t.store_id, t.empno, 'ventas-semanales');
  RETURN jsonb_build_object('ok', true, 'token', v_tok, 'vence', public.sesion_vence_(),
                            'store_id', t.store_id, 'empno', t.empno, 'nombre', v_nom, 'rol', v_rol);
END $$;

-- ── 3 · ¿Sigue viva esta sesión, y con qué papel? (la pregunta del Worker en cada consulta) ──
CREATE OR REPLACE FUNCTION public.ventas_sesion(p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE s public.sesiones%ROWTYPE; v_rol text; v_nom text;
BEGIN
  IF length(coalesce(p_token, '')) < 40 THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO s FROM public.sesiones x
   WHERE x.token_hash = public.hash_token_(p_token) AND x.revocada IS NULL AND x.vence > now();
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  v_rol := public.ventas_rol_(s.store_id, s.empno);          -- activo + puesto, AHORA
  IF v_rol IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT e.nombre INTO v_nom FROM public.empleados e WHERE e.store_id = s.store_id AND e.empno = s.empno;
  RETURN jsonb_build_object('ok', true, 'store_id', s.store_id, 'empno', s.empno, 'nombre', v_nom,
                            'rol', v_rol, 'vence', s.vence);
END $$;

-- ── 4 · Permisos ──
-- La petición llega como anon (la página del tablero y el Worker usan la llave pública): las tres
-- revisan por dentro. Salir usa sesion_cerrar, que ya existe.
REVOKE ALL ON FUNCTION public.ventas_rol_(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ventas_traspaso_crear(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ventas_traspaso_canjear(text)     FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ventas_sesion(text)               FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ventas_traspaso_crear(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ventas_traspaso_canjear(text)     TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ventas_sesion(text)               TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR. Esperado: true, true, true.
SELECT (public.ventas_traspaso_canjear('0123456789abcdef0123456789abcdef') ->> 'error') = 'codigo_invalido' AS codigo_inventado_rechazado,
       (public.ventas_sesion('S' || repeat('0', 64)) ->> 'ok') = 'false' AS llave_inventada_rechazada,
       (public.ventas_traspaso_crear('1217', 'llave-falsa') ->> 'error') = 'sin_sesion' AS sin_sesion_no_hay_codigo;
