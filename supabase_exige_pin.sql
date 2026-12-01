-- ============================================================
--  EXIGE PIN — HES 1217 (30-nov-2026) · Fase 3b del plan del login
-- ============================================================
-- La «llave de tienda» (tiendas.gas_token: una para todos, nunca vence) todavía abría
-- todo por debajo. La entregaban login_empleado (a quien teclee un número válido; los
-- números estuvieron públicos) y el login por correo (la leía de `tiendas`).
--
-- Con esto, en las tiendas con `exige_pin` (por ahora SOLO la 1217):
--   1 · escritura_ok_ ya NO acepta la llave de tienda: solo sesiones personales (PIN o correo).
--   2 · login_empleado ya no entrega la llave (sigue dando tienda, ficha y puesto, que
--       usan el tablero —confirmarPuesto— y el horario).
--   3 · sesion_por_correo: quien entra con su correo de gerencia y tiene su ficha ligada
--       (empleados.user_id) recibe una sesión personal, como la del PIN (vence 23:00).
--   4 · Se cambia el valor de la llave de tienda (por si quedó copiada en algún lado).
-- Las demás tiendas (las que usan el planeador) siguen exactamente igual.
--
-- ⚠️ escritura_ok_ VIVE AQUÍ desde hoy (antes: supabase_preventa_series.sql y luego
--    supabase_pin_diario.sql). Repegar cualquiera de esos dos SIN repegar éste después
--    regresaría una versión vieja: la de preventa_series dejaría fuera a todos los del PIN,
--    y la de pin_diario volvería a aceptar la llave de tienda en la 1217.
--
-- Requiere: supabase_login_limite.sql y supabase_pin_diario.sql. Idempotente.
-- ============================================================

ALTER TABLE public.tiendas ADD COLUMN IF NOT EXISTS exige_pin boolean NOT NULL DEFAULT false;


-- ── 1 · La puerta: la llave de tienda solo vale donde NO se exige PIN ──
CREATE OR REPLACE FUNCTION public.escritura_ok_(p_store text, p_token text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tiendas t
     WHERE t.store_id = p_store
       AND coalesce(t.activo, true) = true
       AND NOT coalesce(t.exige_pin, false)
       AND length(coalesce(p_token,'')) >= 8
       AND p_token = t.gas_token
  )
  OR public.sesion_valida_(p_store, p_token);
$$;
REVOKE ALL ON FUNCTION public.escritura_ok_(text, text) FROM PUBLIC, anon, authenticated;


-- ── 2 · login_empleado: la misma puerta con límite de intentos, sin entregar la llave donde se exige PIN ──
-- Misma firma y mismas columnas que la de supabase_login_limite.sql (CREATE OR REPLACE lo exige).
CREATE OR REPLACE FUNCTION public.login_empleado(p_pin text)
RETURNS TABLE (store_id text, nombre text, ciudad text,
               gas_url text, vendedores jsonb,
               emp_no text, emp_nombre text, emp_puesto text, emp_admin boolean,
               gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ip text := public.ip_cliente_();
  v_n  int;
BEGIN
  IF v_ip IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.login_bloqueos b WHERE b.ip = v_ip AND b.hasta > now()) THEN
      RAISE EXCEPTION 'demasiados_intentos' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN QUERY
    SELECT f.store_id, f.nombre, f.ciudad, f.gas_url, f.vendedores,
           f.emp_no, f.emp_nombre, f.emp_puesto, f.emp_admin,
           CASE WHEN coalesce(t.exige_pin, false) THEN NULL ELSE f.gas_token END,
           f.hoja_auth, f.sheet_url, f.sku_reparacion
      FROM public.login_empleado_filas_(p_pin) f
      LEFT JOIN public.tiendas t ON t.store_id = f.store_id;
  IF FOUND THEN RETURN; END IF;
  -- No entró: se anota el fallo y, si ya son 15 en 10 minutos, se bloquea (igual que antes).
  IF v_ip IS NOT NULL THEN
    INSERT INTO public.login_intentos (ip, en) VALUES (v_ip, now());
    SELECT count(*) INTO v_n FROM public.login_intentos i WHERE i.ip = v_ip AND i.en > now() - interval '10 minutes';
    IF v_n >= 15 THEN
      INSERT INTO public.login_bloqueos (ip, hasta) VALUES (v_ip, now() + interval '15 minutes')
      ON CONFLICT (ip) DO UPDATE SET hasta = excluded.hasta;
    END IF;
    DELETE FROM public.login_intentos WHERE en < now() - interval '1 day';
    DELETE FROM public.login_bloqueos WHERE hasta < now() - interval '1 day';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.login_empleado(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.login_empleado(text) TO anon, authenticated;


-- ── 3 · Entrar con el correo de gerencia abre una sesión personal (la de su ficha ligada) ──
-- Quién es lo dice auth.uid() (la sesión de Supabase del correo), no el teléfono.
-- Sin ficha ligada a ese correo, o sin permiso de Admin en esa ficha: no hay sesión.
CREATE OR REPLACE FUNCTION public.sesion_por_correo(p_store text, p_dispositivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_emp text; v_tok text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion'); END IF;
  SELECT e.empno INTO v_emp FROM public.empleados e
   WHERE e.store_id = p_store AND e.user_id = auth.uid() AND e.activo AND e.admin
   LIMIT 1;
  IF v_emp IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_ficha'); END IF;
  v_tok := public.sesion_abrir_(p_store, v_emp, p_dispositivo);
  RETURN jsonb_build_object('ok', true, 'fila', public.fila_sesion_(v_emp, v_tok));
END $$;
REVOKE ALL ON FUNCTION public.sesion_por_correo(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sesion_por_correo(text, text) TO authenticated;


-- ── 4 · Encender la regla en la 1217 y cambiar el valor de su llave de tienda ──
-- La llave se cambia SOLO la primera vez que se enciende (si se repega, no la vuelve a cambiar).
UPDATE public.tiendas
   SET gas_token = encode(extensions.gen_random_bytes(24), 'hex')
 WHERE store_id = '1217' AND NOT exige_pin;
UPDATE public.tiendas SET exige_pin = true WHERE store_id = '1217';

NOTIFY pgrst, 'reload schema';

-- COMPROBAR (lo último es lo que enseña el editor). Esperado: exige_pin = true, la_llave_de_tienda_abre = false,
-- login_empleado_la_entrega = false (si hay al menos un empleado activo).
SELECT t.exige_pin,
       public.escritura_ok_('1217', t.gas_token) AS la_llave_de_tienda_abre,
       (SELECT l.gas_token IS NOT NULL FROM public.login_empleado(
          (SELECT e.empno FROM public.empleados e WHERE e.store_id = '1217' AND e.activo LIMIT 1)) l LIMIT 1) AS login_empleado_la_entrega
  FROM public.tiendas t WHERE t.store_id = '1217';
