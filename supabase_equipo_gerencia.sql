-- ============================================================
--  EQUIPO DESDE LA SESIÓN — HES 1217 (30-nov-2026) · Fase 3d del plan del login (parte 1)
-- ============================================================
-- Ángel: «ni con mi correo ni con mi PIN puedo agregarles correo a los integrantes del
-- equipo; solo si entro con el correo de tienda». La tabla `empleados` tiene la política
-- «el dueño administra a su gente»: solo escribe la cuenta DUEÑA (tiendas.user_id).
--
-- Aquí, funciones que revisan QUIÉN ERES por tu sesión (PIN o correo ligado) y Admin →
-- Equipo las usa en vez de escribir directo a la tabla. La política de la tabla NO se toca
-- (la cuenta de tienda sigue pudiendo, como hasta hoy).
--
-- Quién puede cambiar el equipo (correo, dar/quitar Admin, alta, baja): el GERENTE (puesto
-- «Gerente…», activo, con Admin) por su sesión de PIN o su correo ligado, y la cuenta dueña.
-- El subgerente NO (sí genera códigos de PIN: alta_pin_generar, aparte). Así nadie más puede
-- quitarle el acceso al gerente. Para cambiarlo, es_gerente_ es el único lugar.
--
-- Requiere: supabase_pin_diario.sql y supabase_exige_pin.sql. Idempotente.
-- GOBERNANZA: la lista con correos solo la recibe gerencia; nada se publica.
-- ============================================================

-- ¿Quien llama es el gerente de esta tienda? Por su sesión de PIN, por su correo ligado, o es la cuenta dueña.
CREATE OR REPLACE FUNCTION public.es_gerente_(p_store text, p_token text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.tiendas t WHERE t.store_id = p_store AND t.user_id = auth.uid() AND auth.uid() IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.empleados e
                  WHERE e.store_id = p_store AND e.activo AND e.admin
                    AND lower(coalesce(e.puesto, '')) LIKE 'gerente%'
                    AND (e.empno = public.sesion_empno_(p_store, p_token)
                         OR (auth.uid() IS NOT NULL AND e.user_id = auth.uid())));
$$;
REVOKE ALL ON FUNCTION public.es_gerente_(text, text) FROM PUBLIC, anon, authenticated;

-- El número de quien llama (para no dejar que se quite el acceso a sí mismo)
CREATE OR REPLACE FUNCTION public.quien_llama_(p_store text, p_token text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT coalesce(public.sesion_empno_(p_store, p_token),
                  (SELECT e.empno FROM public.empleados e WHERE e.store_id = p_store AND auth.uid() IS NOT NULL AND e.user_id = auth.uid() LIMIT 1));
$$;
REVOKE ALL ON FUNCTION public.quien_llama_(text, text) FROM PUBLIC, anon, authenticated;


-- ── 1 · La lista para Admin → Equipo (con correo y si ya creó su cuenta) ──
CREATE OR REPLACE FUNCTION public.equipo_admin_lista(p_store text, p_token text)
RETURNS TABLE (id bigint, empno text, nombre text, puesto text, activo boolean, admin boolean, email text, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT e.id, e.empno, e.nombre, e.puesto, e.activo, e.admin, e.email, e.user_id
    FROM public.empleados e
   WHERE e.store_id = p_store AND public.es_gerente_(p_store, p_token)
   ORDER BY e.activo DESC, e.nombre;
$$;


-- ── 2 · Cambiar a alguien: admin, activo, correo o puesto (puesto desde el 1-dic-2026) ──
CREATE OR REPLACE FUNCTION public.equipo_cambiar(p_store text, p_token text, p_id bigint, p_campo text, p_valor text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE e public.empleados%ROWTYPE; v_yo text; v_b boolean; v_mail text; v_otros int;
BEGIN
  IF NOT public.es_gerente_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  SELECT * INTO e FROM public.empleados x WHERE x.id = p_id AND x.store_id = p_store;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'no_existe'); END IF;
  v_yo := public.quien_llama_(p_store, p_token);

  IF p_campo IN ('admin', 'activo') THEN
    IF p_valor NOT IN ('true', 'false') THEN RETURN jsonb_build_object('ok', false, 'error', 'valor_invalido'); END IF;
    v_b := p_valor = 'true';
    -- Nadie se queda sin llave: siempre al menos un Admin activo (la misma regla que la pantalla)
    IF NOT v_b AND e.admin AND e.activo THEN
      SELECT count(*) INTO v_otros FROM public.empleados x WHERE x.store_id = p_store AND x.admin AND x.activo AND x.id <> e.id;
      IF v_otros = 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'ultimo_admin'); END IF;
    END IF;
    IF NOT v_b AND e.empno = v_yo THEN RETURN jsonb_build_object('ok', false, 'error', 'a_ti_mismo'); END IF;
    IF p_campo = 'admin' THEN UPDATE public.empleados SET admin = v_b WHERE id = e.id;
    ELSE UPDATE public.empleados SET activo = v_b WHERE id = e.id; END IF;   -- dar de baja invalida sus sesiones al momento (sesion_valida_)
  ELSIF p_campo = 'email' THEN
    v_mail := nullif(lower(trim(coalesce(p_valor, ''))), '');
    IF v_mail IS NOT NULL AND v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RETURN jsonb_build_object('ok', false, 'error', 'correo_invalido'); END IF;
    IF v_mail IS NOT NULL AND EXISTS (SELECT 1 FROM public.empleados x WHERE x.store_id = p_store AND lower(x.email) = v_mail AND x.id <> e.id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'correo_repetido');
    END IF;
    -- Si el correo cambia, se suelta la cuenta ligada: se volverá a ligar con el correo nuevo al entrar
    UPDATE public.empleados
       SET email = v_mail,
           user_id = CASE WHEN coalesce(lower(email), '') = coalesce(v_mail, '') THEN user_id ELSE NULL END
     WHERE id = e.id;
  ELSIF p_campo = 'puesto' THEN
    -- 1-dic-2026: la fieldmaster estaba como «Asesor de Tienda» y el menú decide por puesto. Solo puestos de la lista
    -- (la misma que PUESTOS_FICHA de admin.html). Nadie se cambia el suyo: el gerente no se quita «Gerente» por error
    -- y se queda fuera de es_gerente_.
    IF p_valor NOT IN ('Gerente de Tienda','Subgerente de Tienda','Asesor de Tienda','Encargado de Tienda','Auxiliar de Tienda','Fieldmaster') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'valor_invalido');
    END IF;
    IF e.empno = v_yo THEN RETURN jsonb_build_object('ok', false, 'error', 'tu_puesto'); END IF;
    UPDATE public.empleados SET puesto = p_valor WHERE id = e.id;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'campo_invalido');
  END IF;
  SELECT * INTO e FROM public.empleados x WHERE x.id = p_id;
  RETURN jsonb_build_object('ok', true, 'fila', jsonb_build_object('id', e.id, 'empno', e.empno, 'nombre', e.nombre, 'puesto', e.puesto,
                            'activo', e.activo, 'admin', e.admin, 'email', e.email, 'user_id', e.user_id));
END $$;


-- ── 3 · Dar de alta (o reactivar a quien regresa) ──
CREATE OR REPLACE FUNCTION public.equipo_alta(p_store text, p_token text, p_empno text, p_nombre text, p_puesto text,
                                              p_admin boolean, p_email text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE e public.empleados%ROWTYPE; v_mail text := nullif(lower(trim(coalesce(p_email, ''))), ''); v_id bigint;
BEGIN
  IF NOT public.es_gerente_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  IF coalesce(p_empno, '') !~ '^\d{4,10}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'numero_invalido'); END IF;
  IF length(trim(coalesce(p_nombre, ''))) < 4 THEN RETURN jsonb_build_object('ok', false, 'error', 'nombre_corto'); END IF;
  IF v_mail IS NOT NULL AND v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RETURN jsonb_build_object('ok', false, 'error', 'correo_invalido'); END IF;
  SELECT * INTO e FROM public.empleados x WHERE x.store_id = p_store AND x.empno = p_empno;
  IF FOUND AND e.activo THEN RETURN jsonb_build_object('ok', false, 'error', 'ya_existe'); END IF;
  IF FOUND THEN
    UPDATE public.empleados
       SET nombre = trim(p_nombre), puesto = p_puesto, admin = coalesce(p_admin, false), activo = true, email = v_mail,
           user_id = CASE WHEN coalesce(lower(email), '') = coalesce(v_mail, '') THEN user_id ELSE NULL END
     WHERE id = e.id RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.empleados (store_id, empno, nombre, puesto, admin, activo, email)
    VALUES (p_store, p_empno, trim(p_nombre), p_puesto, coalesce(p_admin, false), true, v_mail)
    RETURNING id INTO v_id;
  END IF;
  SELECT * INTO e FROM public.empleados x WHERE x.id = v_id;
  RETURN jsonb_build_object('ok', true, 'fila', jsonb_build_object('id', e.id, 'empno', e.empno, 'nombre', e.nombre, 'puesto', e.puesto,
                            'activo', e.activo, 'admin', e.admin, 'email', e.email, 'user_id', e.user_id));
END $$;


REVOKE ALL ON FUNCTION public.equipo_admin_lista(text, text)                           FROM PUBLIC;
REVOKE ALL ON FUNCTION public.equipo_cambiar(text, text, bigint, text, text)           FROM PUBLIC;
REVOKE ALL ON FUNCTION public.equipo_alta(text, text, text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.equipo_admin_lista(text, text)                           TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.equipo_cambiar(text, text, bigint, text, text)           TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.equipo_alta(text, text, text, text, text, boolean, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR: con una llave falsa no sale nadie. Esperado: 0.
SELECT count(*) AS con_llave_falsa FROM public.equipo_admin_lista('1217', 'llave-falsa');
-- COMPROBAR (1-dic-2026): ya cambia el puesto. Esperado: true.
SELECT position('Fieldmaster' in pg_get_functiondef('public.equipo_cambiar(text,text,bigint,text,text)'::regprocedure)) > 0 AS cambia_puesto;
