-- ============================================================
--  QUIÉN CORRIGE LO DICE LA SESIÓN — HES 1217 (1-dic-2026)
-- ============================================================
-- Hallado en la revisión de gobernanza de Mr Fix (1-dic-2026). Dos huecos:
--
-- A · «Solo gerente o subgerente corrigen» se decidía con el número que MANDA EL
--     TELÉFONO (`p_quien`), no con el de la sesión del PIN. Y con el número vacío
--     se daba por hecho «gerente dueño sin ficha» y pasaba. Un asesor con su PIN,
--     desde la consola del navegador, podía:
--       · corregir o borrar tickets de Mr Fix (accesorio_editar / _eliminar,
--         reparacion_editar / _eliminar) — van al Excel regional de 10 tiendas;
--       · corregir ventas (venta_editar);
--       · tocar el catálogo de accesorios (accesorios_catalogo_admin,
--         accesorio_catalogo_guardar / _baja);
--       · leer la lista del equipo de Admin (equipo_lista).
--     Y la bitácora (mrfix_ediciones, ventas_ediciones) anotaba ese número falso.
--
--     Arreglo: al entrar, `p_quien` se SUSTITUYE por el número de la sesión
--     (`quien_sesion_`). El permiso y la bitácora usan ya ese número. Desde que la
--     1217 exige PIN (supabase_exige_pin.sql) toda sesión trae su número, así que
--     la excepción «sin ficha» ya no se alcanza aquí. Las tiendas SIN exige_pin
--     (entran con la llave de tienda, no se sabe quién es) siguen igual que hoy.
--     Las pantallas no cambian: ya mandan su propio número, que es el mismo.
--
--     Se reescribe la definición QUE VIVE EN LA BASE (pg_get_functiondef), no una
--     copia del repo: no se regresa nada viejo. CREATE OR REPLACE conserva dueño
--     y permisos.
--
-- C · (mismo día, segunda pasada) Lo que se GUARDA también anotaba en `capturado_por` el
--     número que mandaba el teléfono: venta_guardar, accesorio_guardar, reparacion_guardar y
--     concurso_guardar. Desde que borrar una venta propia depende de ese dato
--     (supabase_venta_eliminar_sesion.sql), tiene que ser el de la sesión. Mismo arreglo.
--     NO entra apartado_entregar: ahí `p_quien` es el vendedor que entrega, no quién teclea.
--     Una venta que esperó en la cola del teléfono se anota a quien tenga la sesión al
--     subirla (la cola pone la llave al enviar), que en un teléfono personal es el mismo.
--
-- B · La clave del técnico externo (accesorios_tecnico.html, abierta en internet)
--     no tenía límite de intentos. Ahora: 20 fallos en 10 minutos desde una IP =
--     15 minutos bloqueada. Contador APARTE del login del PIN (prefijo «tec:»),
--     para que un técnico equivocándose no bloquee a la tienda, ni al revés.
--     La pantalla hace hasta 4 consultas por intento, así que son ~5 intentos.
--     Bloqueada, la pantalla dice «no está disponible, avisa en la tienda».
--
-- ⚠️ REPEGAR después de este archivo cualquiera de estos lo deshace SIN dar error:
--      supabase_mrfix_corregir.sql · supabase_venta_editar.sql ·
--      supabase_accesorios_catalogo.sql · supabase_equipo_lista.sql ·
--      supabase_tecnicos.sql (trae el tecnico_ok_ sin límite) ·
--      supabase_candado.sql (venta_guardar) · supabase_accesorios.sql ·
--      supabase_reparaciones.sql · supabase_concurso.sql
--    Si se repega alguno, vuelve a pegar ESTE después. Es idempotente.
--
-- Requiere: supabase_pin_diario.sql (sesion_empno_), supabase_exige_pin.sql,
--           supabase_login_limite.sql (login_intentos, login_bloqueos, ip_cliente_).
-- GOBERNANZA: nada se publica; solo cambia quién puede en el servidor.
-- ============================================================

BEGIN;

-- ── A1 · El número de quien está detrás de la llave ──
-- Sesión personal → su número, diga lo que diga el teléfono.
-- Tienda que exige PIN y sin sesión → un valor que no es nadie (la puerta
--   escritura_ok_ ya lo rechazó antes; esto es para que NUNCA salga vacío).
-- Tienda sin PIN (llave de tienda) → lo que mande el teléfono, como hasta hoy.
CREATE OR REPLACE FUNCTION public.quien_sesion_(p_store text, p_token text, p_quien text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT coalesce(
    public.sesion_empno_(p_store, p_token),
    CASE WHEN EXISTS (SELECT 1 FROM public.tiendas t
                       WHERE t.store_id = p_store AND coalesce(t.exige_pin, false))
         THEN '#sin-sesion#'
         ELSE p_quien END);
$$;
REVOKE ALL ON FUNCTION public.quien_sesion_(text, text, text) FROM PUBLIC, anon, authenticated;


-- ── A2 · Las nueve funciones (A) y las cuatro de guardar (C) toman el número de la sesión ──
DO $do$
DECLARE
  fn      text;
  n       int;
  v_oid   oid;
  v_lang  text;
  v_src   text;
  v_nuevo text;
  d       text;
  hechas  int := 0;
BEGIN
  FOREACH fn IN ARRAY ARRAY['accesorio_editar','accesorio_eliminar','reparacion_editar','reparacion_eliminar',
                            'venta_editar','accesorios_catalogo_admin','accesorio_catalogo_guardar',
                            'accesorio_catalogo_baja','equipo_lista',
                            'venta_guardar','accesorio_guardar','reparacion_guardar','concurso_guardar'] LOOP
    SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public' AND p.proname = fn;
    IF n <> 1 THEN
      RAISE EXCEPTION 'Esperaba UNA %, hay %. No se tocó nada: avísale a Claude.', fn, n;
    END IF;
    SELECT p.oid, l.lanname, p.prosrc INTO v_oid, v_lang, v_src
      FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
     WHERE s.nspname = 'public' AND p.proname = fn;
    -- (en venta_guardar p_token no va segundo: se pide que estén las tres, no su orden)
    IF pg_get_function_identity_arguments(v_oid) !~ '^p_store text,'
       OR pg_get_function_identity_arguments(v_oid) !~ '(^|, )p_token text(,|$)'
       OR pg_get_function_identity_arguments(v_oid) !~ '(^|, )p_quien text(,|$)' THEN
      RAISE EXCEPTION '% no tiene (p_store, …, p_token, …, p_quien): %. No se tocó nada.',
        fn, pg_get_function_identity_arguments(v_oid);
    END IF;

    -- Ya arreglada (se pegó antes): no se toca.
    CONTINUE WHEN position('quien_sesion_' in v_src) > 0;

    IF v_lang = 'plpgsql' THEN
      -- Primera línea que es solo «BEGIN»: el bloque principal (los anidados van después).
      -- (\r: si se pegó desde un archivo CRLF, la línea termina en él)
      v_nuevo := regexp_replace(v_src, '^([ \t]*BEGIN[ \t\r]*)$',
                   E'\\1\n  -- Quién es lo dice la sesión, no el teléfono (supabase_quien_por_sesion.sql)\n'
                   || '  p_quien := public.quien_sesion_(p_store, p_token, p_quien);', 'n');
    ELSIF v_lang = 'sql' THEN
      v_nuevo := replace(v_src, 'p_empno => p_quien',
                         'p_empno => public.quien_sesion_(p_store, p_token, p_quien)');
    ELSE
      RAISE EXCEPTION '% está en %, no sé reescribirla. No se tocó nada.', fn, v_lang;
    END IF;

    IF v_nuevo = v_src THEN
      RAISE EXCEPTION 'No encontré dónde poner el arreglo en %. No se tocó nada: avísale a Claude.', fn;
    END IF;

    d := pg_get_functiondef(v_oid);
    IF position(v_src in d) = 0 THEN
      RAISE EXCEPTION 'La definición de % no trae su cuerpo tal cual. No se tocó nada.', fn;
    END IF;
    EXECUTE replace(d, v_src, v_nuevo);
    hechas := hechas + 1;
    RAISE NOTICE 'Ahora pregunta a la sesión: %', fn;
  END LOOP;
  RAISE NOTICE 'Funciones arregladas en esta pasada: % (0 = ya estaban)', hechas;
END $do$;


-- ── B · La clave del técnico, con límite de intentos ──
-- Misma firma y mismo resultado que en supabase_tecnicos.sql (la llaman
-- accesorios_tecnico_lista, reparaciones_tecnico_lista y accesorios_tecnico_foto).
CREATE OR REPLACE FUNCTION public.tecnico_ok_(p_store text, p_clave text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_id  bigint;
  v_ip  text := public.ip_cliente_();
  v_k   text;
  v_n   int;
BEGIN
  v_k := CASE WHEN v_ip IS NULL THEN NULL ELSE 'tec:' || v_ip END;

  IF v_k IS NOT NULL AND EXISTS (SELECT 1 FROM public.login_bloqueos b
                                  WHERE b.ip = v_k AND b.hasta > now()) THEN
    RAISE EXCEPTION 'demasiados_intentos' USING ERRCODE = 'P0001';
  END IF;

  SELECT id INTO v_id FROM public.tecnicos_acceso
   WHERE store_id = p_store AND clave = p_clave AND activo
   LIMIT 1;

  IF v_id IS NULL THEN
    -- Se anota el fallo (sin IP —pruebas, SQL Editor— no se cuenta).
    IF v_k IS NOT NULL THEN
      INSERT INTO public.login_intentos (ip, en) VALUES (v_k, now());
      SELECT count(*) INTO v_n FROM public.login_intentos i
       WHERE i.ip = v_k AND i.en > now() - interval '10 minutes';
      IF v_n >= 20 THEN
        INSERT INTO public.login_bloqueos (ip, hasta) VALUES (v_k, now() + interval '15 minutes')
        ON CONFLICT (ip) DO UPDATE SET hasta = excluded.hasta;
      END IF;
    END IF;
    RETURN false;
  END IF;

  -- Deja rastro de que se usó (igual que antes).
  UPDATE public.tecnicos_acceso SET ultimo_acceso = now() WHERE id = v_id;
  RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION public.tecnico_ok_(text, text) FROM PUBLIC, anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';


-- COMPROBAR (lo último es lo que enseña el editor). Esperado: 13 · 0 · true
SELECT
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'public'
      AND p.proname IN ('accesorio_editar','accesorio_eliminar','reparacion_editar','reparacion_eliminar',
                        'venta_editar','accesorios_catalogo_admin','accesorio_catalogo_guardar',
                        'accesorio_catalogo_baja','equipo_lista',
                        'venta_guardar','accesorio_guardar','reparacion_guardar','concurso_guardar')
      AND p.prosrc LIKE '%quien_sesion_%')                                       AS arregladas_13,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'public' AND p.proname IN ('quien_sesion_','tecnico_ok_')
      AND has_function_privilege('anon', p.oid, 'EXECUTE'))                     AS internas_abiertas_0,
  (SELECT prosrc LIKE '%tec:%' FROM pg_proc WHERE proname = 'tecnico_ok_'
     AND pronamespace = 'public'::regnamespace)                                  AS tecnico_con_limite;
