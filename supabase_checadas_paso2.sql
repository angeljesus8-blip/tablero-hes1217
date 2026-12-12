-- ============================================================
--  Checadas · PASO 2 · la Ley Silla solo con el QR · 11-dic-2026
-- ============================================================
--  Pegar DESPUÉS de publicar el horario que marca la Ley Silla con
--  ley_silla_marcar_qr (supabase_checadas.sql). Antes, los teléfonos con la
--  versión vieja se quedarían sin poder marcarla.
--
--  Quita a la app la llamada directa a ley_silla_marcar: queda solo el camino
--  que valida el QR (ley_silla_marcar_qr, SECURITY DEFINER, la sigue llamando
--  por dentro). La captura de gerencia (ley_silla_capturar) no cambia.
--
--  ⚠️ Repegar supabase_ley_silla.sql le devuelve el GRANT a anon: si se hace,
--  repegar este archivo después (y supabase_sesion_resto.sql antes, como
--  dice el MAPA).
-- ============================================================

REVOKE ALL ON FUNCTION public.ley_silla_marcar(text, text, text, int, text) FROM PUBLIC, anon, authenticated;

-- COMPROBAR · directa_cerrada = true · con_qr_abierta = true
SELECT
  NOT has_function_privilege('anon', 'public.ley_silla_marcar(text, text, text, int, text)', 'EXECUTE') AS directa_cerrada,
  has_function_privilege('anon', 'public.ley_silla_marcar_qr(text, text, text, int, text)', 'EXECUTE') AS con_qr_abierta;
