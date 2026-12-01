/* Prueba de supabase_lecturas_con_llave.sql con Postgres embebido (PGlite):  node pruebas/sql_lecturas_con_llave.mjs
   Usa la PGlite de ../arqueo (este repo no tiene node_modules); se corre a mano antes de pegar el SQL.
   Las 11 funciones se simulan con su FIRMA y su FORMA reales (lo que importa para la puerta); sus cuerpos devuelven una fila. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
const sql = fs.readFileSync(new URL('../supabase_lecturas_con_llave.sql', import.meta.url), 'utf8');
const db = new PGlite();
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; console.log('  ok  ', n); } else { mal++; console.log('  MAL ', n, extra); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const falla = async (s, p, re) => { try { await db.query(s, p); return false; } catch (e) { return re ? re.test(e.message) : true; } };

await db.exec(`
 create role anon; create role authenticated; grant usage on schema public to anon, authenticated;
 create table tiendas(store_id text primary key, gas_token text);
 insert into tiendas values ('1217','llave-buena-1217');
 create table candado_sin_token(store_id text, funcion text, dia date, n int, primary key(store_id,funcion,dia));
 create function public.escritura_ok_(p_store text, p_token text) returns boolean language sql stable security definer set search_path=public as $$
   select exists(select 1 from tiendas where store_id=p_store and gas_token=p_token) $$;
 -- el candado tal como queda con el paso 2 (sin llave: no)
 create function public.candado_ok_(p_store text, p_token text, p_funcion text) returns boolean language plpgsql security definer set search_path=public as $$
 begin
   if coalesce(p_token,'') <> '' then return public.escritura_ok_(p_store, p_token); end if;
   insert into candado_sin_token values (p_store, p_funcion, current_date, 1) on conflict (store_id,funcion,dia) do update set n = candado_sin_token.n + 1;
   return false;
 end $$;
 revoke all on function public.candado_ok_(text,text,text) from public, anon, authenticated;
 -- las 11, con sus firmas reales
 create function public.ventas_hoy(p_store text) returns table (vendedor text, con_seguro bigint, sin_seguro bigint, seguros jsonb)
   language sql security definer as $$ select 'X'::text, 1::bigint, 0::bigint, '[]'::jsonb $$;
 create function public.ventas_detalle(p_store text, p_fecha date default null) returns table (serie text, vendedor text, vendida_en timestamptz)
   language sql security definer as $$ select 'SERIE'::text, 'X'::text, now() $$;
 create function public.accesorios_reporte(p_store text, p_anio integer default null, p_mes integer default null) returns table (dia date, ticket text, empleado text)
   language sql security definer as $$ select current_date, coalesce(p_anio::text,'-') || '/' || coalesce(p_mes::text,'-'), 'X'::text $$;
 create function public.concurso_lista(p_store text, p_desde date default null, p_hasta date default null, p_empno text default null)
   returns table (id bigint, empno text, vendedor text) language sql security definer as $$ select 1::bigint, coalesce(p_empno,'100001'), 'X'::text $$;
 create function public.concurso_marcador(p_store text, p_desde date default null, p_hasta date default null)
   returns table (empno text, vendedor text, oro bigint) language sql security definer as $$ select '100001'::text, 'X'::text, 1::bigint $$;
 create function public.concurso_participantes_lista(p_store text) returns table (empno text, nombre text) language sql security definer as $$ select '100001'::text, 'X'::text $$;
 create function public.equipo_divergencias(p_store text) returns table (nombre text, origen text, problema text) language sql security definer as $$ select 'X'::text, 'o'::text, 'p'::text $$;
 create function public.preventa_lista(p_store text) returns table (sku text, producto text, cupo int) language sql security definer as $$ select '1'::text, 'P'::text, 3 $$;
 create function public.accesorios_catalogo_lista(p_store text) returns table (id bigint, nombre text) language sql security definer as $$ select 1::bigint, 'A'::text $$;
 create function public.concurso_config(p_store text) returns table (id bigint, nombre text) language sql security definer as $$ select 1::bigint, 'C'::text $$;
 create function public.captura_config(p_store text) returns table (sku_reparacion text) language sql security definer as $$ select '999'::text $$;
 create function public.concurso_detalle(p_store text, p_id bigint) returns table (orden integer, sku text, serie text) language sql security definer as $$ select 1, 'S', 'SERIE'::text $$;
 create function public.concurso_roles_lista(p_store text) returns table (sku text, nombre text, roles text[]) language sql security definer as $$ select 'S'::text, 'N'::text, array['r'] $$;
 -- tablero_todo: revisa la llave al entrar y llama POR DENTRO a ventas_hoy(p_store) sin llave (el caso del 30-nov-2026)
 create function public.tablero_todo(p_store text, p_token text default null) returns jsonb language plpgsql security definer set search_path = public as $$
 begin
   if not public.candado_ok_(p_store, p_token, 'tablero_todo') then return jsonb_build_object('ventas', '[]'::jsonb); end if;
   return jsonb_build_object('ventas', (select coalesce(jsonb_agg(v), '[]'::jsonb) from public.ventas_hoy(p_store) v));
 end $$;
 grant execute on all functions in schema public to anon, authenticated;
`);
await db.exec(sql);
await db.exec(sql);
t('se puede pegar dos veces', true);

const FN = ['ventas_hoy','ventas_detalle','accesorios_reporte','concurso_lista','concurso_marcador','concurso_participantes_lista',
            'equipo_divergencias','preventa_lista','accesorios_catalogo_lista','concurso_config','captura_config','concurso_roles_lista'];
await db.exec('set role anon');
for (const f of FN) {
  const sin = (await q(`select count(*)::int n from public.${f}('1217')`))[0].n;
  const malo = (await q(`select count(*)::int n from public.${f}('1217', p_token => 'llave-falsa')`))[0].n;
  const bien = (await q(`select count(*)::int n from public.${f}('1217', p_token => 'llave-buena-1217')`))[0].n;
  t(`${f}: sin llave 0, llave falsa 0, llave buena 1`, sin === 0 && malo === 0 && bien === 1, `${sin}/${malo}/${bien}`);
  t(`${f}: la interna no la puede llamar anon`, await falla(`select * from public.${f}__abierta_('1217')`, [], /permission denied/));
}
t('los demás parámetros siguen llegando (accesorios_reporte año/mes)', (await q(`select ticket from public.accesorios_reporte('1217', 2026, 11, 'llave-buena-1217')`))[0].ticket === '2026/11');
t('…y por nombre (concurso_lista p_empno)', (await q(`select empno from public.concurso_lista('1217', p_empno => '100002', p_token => 'llave-buena-1217')`))[0].empno === '100002');
t('concurso_detalle: sin llave 0, con llave 1', (await q(`select count(*)::int n from public.concurso_detalle('1217', 1)`))[0].n === 0 && (await q(`select count(*)::int n from public.concurso_detalle('1217', 1, 'llave-buena-1217')`))[0].n === 1);
t('tablero_todo con llave buena trae las ventas del día (llama por dentro a la interna)', (await q(`select jsonb_array_length(public.tablero_todo('1217','llave-buena-1217')->'ventas') n`))[0].n === 1);
t('tablero_todo sin llave: nada', (await q(`select jsonb_array_length(public.tablero_todo('1217')->'ventas') n`))[0].n === 0);
t('otra tienda con la llave de la 1217: nada', (await q(`select count(*)::int n from public.ventas_detalle('9999', null, 'llave-buena-1217')`))[0].n === 0);
await db.exec('reset role');
t('las llamadas sin llave se cuentan (candado_sin_token)', (await q(`select sum(n)::int s from candado_sin_token`))[0].s >= FN.length);

// Alguien repega un .sql viejo: vuelve a existir ventas_hoy(p_store) SIN llave. Repegar este la borra.
await db.exec(`create function public.ventas_hoy(p_store text) returns table (vendedor text, con_seguro bigint, sin_seguro bigint, seguros jsonb)
   language sql security definer as $$ select 'FUGA'::text, 1::bigint, 0::bigint, '[]'::jsonb $$; grant execute on function public.ventas_hoy(text) to anon`);
await db.exec(sql);
const versiones = (await q(`select pg_get_function_identity_arguments(p.oid) a from pg_proc p where p.proname = 'ventas_hoy'`)).map((r) => r.a);
t('repegar este archivo borra la versión vieja sin llave', versiones.length === 1 && /p_token text$/.test(versiones[0]), JSON.stringify(versiones));

console.log(`\n${ok} ok, ${mal} mal`);
process.exit(mal ? 1 : 0);
