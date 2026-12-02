/* Prueba de supabase_sesion_resto.sql con Postgres embebido (PGlite + pgcrypto):
     node pruebas/sql_sesion_resto.mjs
   Usa la PGlite de ../arqueo (como sql_quien_por_sesion.mjs). Se corre a mano antes de pegar el SQL.

   Carga los .sql REALES de comisiones, Ley Silla y concurso, y:
     1 · ANTES del arreglo, comprueba que el ataque funciona (si no, la prueba no prueba nada);
     2 · aplica el arreglo dos veces (idempotente) y comprueba que el mismo ataque ya no pasa
         y que el gerente sigue pudiendo;
     3 · la tienda sin PIN queda como estaba.
   Datos de mentira: este repo es público. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../../arqueo/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';

const reloj = (x) => x.split('now()').join("(current_setting('test.ahora')::timestamptz)");
const leer = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const db = new PGlite({ extensions: { pgcrypto } });
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; console.log('  ok  ', n); } else { mal++; console.log('  MAL ', n, extra); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const uno = async (s, p) => (await q(s, p))[0];
const r = async (s, p) => (await uno(s, p)).r;

await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema extensions;
 create extension if not exists pgcrypto with schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('email', current_setting('test.email',true)) $$;
 grant usage on schema auth, public, extensions to anon, authenticated;
 create table tiendas(store_id text primary key, nombre text, ciudad text, gas_url text, vendedores text[], gas_token text,
                      hoja_auth text, sheet_url text, sku_reparacion text, activo bool default true, user_id uuid, asesor_pin text);
 create table empleados(id bigserial, store_id text, empno text, nombre text, puesto text, admin bool, activo bool, user_id uuid);
 create function public.admin_de(p text) returns boolean language sql stable security definer as $$
   select exists(select 1 from tiendas t where t.store_id=p and t.user_id=auth.uid()) $$;
 create function public.login_empleado_filas_(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$
   select t.store_id, t.nombre, t.ciudad, t.gas_url, to_jsonb(t.vendedores), e.empno, e.nombre, e.puesto, e.admin,
          t.gas_token, t.hoja_auth, t.sheet_url, t.sku_reparacion
     from empleados e join tiendas t on t.store_id = e.store_id
    where e.activo and coalesce(t.activo,true) and length(coalesce(p_pin,'')) >= 4 and e.empno = p_pin limit 1 $$;
 create function public.login_empleado(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$ select * from public.login_empleado_filas_(p_pin) $$;
 create table login_intentos(ip text not null, en timestamptz not null default now());
 create table login_bloqueos(ip text primary key, hasta timestamptz not null);
 create function public.ip_cliente_() returns text language sql stable set search_path = public as $$
   select nullif(trim(nullif(current_setting('request.headers', true), '')::json->>'cf-connecting-ip'), '') $$;
 create function public.escritura_ok_(p_store text, p_token text) returns boolean language sql stable security definer set search_path = public as $$
   select exists(select 1 from tiendas t where t.store_id = p_store and coalesce(t.activo,true) and length(coalesce(p_token,'')) >= 8 and p_token = t.gas_token) $$;
 create table ventas(id bigserial primary key, store_id text, captura_id text, serie text, sku text, descripcion text,
                     precio numeric, vendedor text, con_seguro bool, vendida_en timestamptz, dia_venta date,
                     de_exhibicion bool default false, capturado_por text, foto_url text, grupo text,
                     unique(store_id, serie, dia_venta));
 create table apartados(id bigserial, venta_id bigint);
 create table inventario_corte(store_id text, sku text, vendidas int, tomado_en timestamptz);
 create table venta_fotos(store_id text, captura_id text, imagen bytea, mime text);
 create function public.puede_admin(p_store_id text, p_empno text) returns boolean language sql stable security definer as $$
   select exists(select 1 from empleados e where e.store_id=p_store_id and e.empno=p_empno and e.activo and e.admin) $$;
 -- comisiones: la tabla de supabase_migracion_esquema.sql (+ periodo_gar)
 create table comisiones(store_id text, empno text, nombre text, puesto text, venta numeric, ppto_pct numeric,
                         alcance numeric, gar_pct numeric, gar_pzas int, gar_elegible int, gar_monto numeric,
                         periodo text, periodo_gar text, updated_at timestamptz default now(), primary key(store_id, empno));
 insert into tiendas(store_id,nombre,gas_token) values ('1217','Angelopolis','llave-de-tienda-prueba'),
                                                       ('9999','Otra','llave-otra-tienda-xx');
 insert into empleados(store_id,empno,nombre,puesto,admin,activo) values
   ('1217','100001','Jorge Medina Rejón','asesor',false,true),
   ('1217','100002','Elena Navarro Gálvez','subgerente',true,true),
   ('1217','100003','María Fuentes Bravo','asesor',false,true),
   ('9999','900001','Ana Ramírez Solís','gerente',true,true),
   ('9999','900002','Luis Ortega Vidal','asesor',false,true);
 insert into comisiones(store_id,empno,nombre,venta) values
   ('1217','100001','Jorge',1000),('1217','100002','Elena',2000),('1217','100003','María',3000),
   ('9999','900001','Ana',500),('9999','900002','Luis',400);
 set test.ahora = '2026-12-01T16:00:00Z';
`);

await db.exec(reloj(leer('supabase_pin_diario.sql')));
await db.exec(reloj(leer('supabase_exige_pin.sql')));
await db.exec(leer('supabase_venta_editar.sql'));            // puede_gestionar_
await db.exec(leer('supabase_comisiones_gerente_correo.sql'));
// En CRLF a propósito: así puede llegar el cuerpo si se pegó desde un archivo de Windows
await db.exec(leer('supabase_ley_silla.sql').replace(/\r?\n/g, '\r\n'));
await db.exec(leer('supabase_accesorios.sql'));             // accesorios_ventas, que lee el reporte
await db.exec(leer('supabase_accesorios_reporte.sql'));      // unaccent_, que usa el concurso
await db.exec(leer('supabase_concurso.sql'));
// quien_sesion_ tal cual está en supabase_quien_por_sesion.sql (pegado el 1-dic-2026)
const qps = leer('supabase_quien_por_sesion.sql');
const iq = qps.indexOf('CREATE OR REPLACE FUNCTION public.quien_sesion_(');
await db.exec(qps.slice(iq, qps.indexOf('$$;', qps.indexOf('AS $$', iq)) + 3));
await db.exec(`
 insert into concurso_periodo(store_id, nombre, desde, hasta, activo)
   select x, 'Prueba', '2026-11-15', '2026-12-15', true from unnest(array['1217','9999']) x
    where not exists (select 1 from concurso_periodo p where p.store_id = x and p.activo);
 set request.headers = '{"cf-connecting-ip":"1.2.3.4"}';`);

const tok = async (store, emp) => (await uno(`select public.sesion_abrir_($1,$2,'prueba') r`, [store, emp])).r;
const ASESOR = await tok('1217', '100001');
const SUB = await tok('1217', '100002');
const LLAVE_9999 = 'llave-otra-tienda-xx';
t('exige_pin activo en la 1217 y no en la 9999',
  (await uno(`select (select exige_pin from tiendas where store_id='1217') a, (select coalesce(exige_pin,false) from tiendas where store_id='9999') b`)).a === true);

const comis = async (store, token, empno) => (await q(`select empno from public.comisiones_lista($1,$2,$3) order by empno`, [store, token, empno])).map((x) => x.empno);
const marcar = (store, token, empno, accion = 'salgo') => r(`select public.ley_silla_marcar($1,$2,$3,1,$4) r`, [store, token, empno, accion]);
const mias = (store, token, empno) => r(`select public.ley_silla_mias($1,$2,$3) r`, [store, token, empno]);
const marcasDe = async (store, empno) => Number((await uno(`select count(*)::int n from ley_silla_marcas where store_id=$1 and empno=$2`, [store, empno])).n);
const partic = (store, token, empno, dentro = true) => r(`select public.concurso_participante($1,$2,$3,$4) r`, [store, token, empno, dentro]);
const dentro = async (store, empno) => Number((await uno(`select count(*)::int n from concurso_participantes where store_id=$1 and empno=$2`, [store, empno])).n) > 0;
const limpiar = () => db.exec(`delete from ley_silla_marcas; delete from concurso_participantes;`);

console.log('— 1 · SIN el arreglo: el asesor con su PIN se hace pasar por otro (el hueco)');
await limpiar();
t('ve las comisiones de TODO el equipo mandando el número de la subgerente',
  (await comis('1217', ASESOR, '100002')).length === 3);
t('marca la salida de la Ley Silla A NOMBRE de María',
  (await marcar('1217', ASESOR, '100003')).ok === true && (await marcasDe('1217', '100003')) === 1);
t('lee las marcas de María', ((await mias('1217', ASESOR, '100003')).marcas || []).length === 1);
t('da de alta a María en el concurso sin ser gerencia',
  (await partic('1217', ASESOR, '100003')).ok === true && await dentro('1217', '100003'));

console.log('— 2 · CON el arreglo (pegado dos veces)');
const FIX = leer('supabase_sesion_resto.sql');
const SIN_COMPROBAR = FIX.slice(0, FIX.lastIndexOf('-- COMPROBAR'));
await db.exec(SIN_COMPROBAR);
const src1 = (await uno(`select string_agg(prosrc, '' order by proname) s from pg_proc where proname in ('comisiones_lista','ley_silla_marcar','ley_silla_mias','concurso_participante')`)).s;
await db.exec(SIN_COMPROBAR);
const src2 = (await uno(`select string_agg(prosrc, '' order by proname) s from pg_proc where proname in ('comisiones_lista','ley_silla_marcar','ley_silla_mias','concurso_participante')`)).s;
t('pegarlo dos veces no cambia nada', src1 === src2);
const comp = await uno(FIX.slice(FIX.lastIndexOf('-- COMPROBAR')));
t('COMPROBAR: arregladas_4 = 4 y viejas_abiertas_0 = 0',
  Number(comp.arregladas_4) === 4 && Number(comp.viejas_abiertas_0) === 0, JSON.stringify(comp));
t('el arreglo de ley_silla_marcar recalcula v_emp (si no, el número del teléfono seguiría mandando)',
  /v_emp := trim\(coalesce\(p_empno, ''\)\);/.test((await uno(`select prosrc from pg_proc where proname='ley_silla_marcar'`)).prosrc));

await limpiar();
t('comisiones: el asesor con el número de la subgerente ve SOLO la suya',
  JSON.stringify(await comis('1217', ASESOR, '100002')) === '["100001"]');
t('comisiones: el asesor con el número de María ve SOLO la suya',
  JSON.stringify(await comis('1217', ASESOR, '100003')) === '["100001"]');
t('comisiones: el asesor sin número sigue viendo la suya (la sesión dice quién es)',
  JSON.stringify(await comis('1217', ASESOR, '')) === '["100001"]');
t('comisiones: la subgerente ve a todo el equipo', (await comis('1217', SUB, '100002')).length === 3);
t('comisiones: la subgerente aunque el teléfono mande otro número', (await comis('1217', SUB, '100001')).length === 3);
t('comisiones: sin sesión, nada', (await comis('1217', 'no-es-una-llave', '100002')).length === 0);

const m1 = await marcar('1217', ASESOR, '100003');
t('Ley Silla: el asesor manda el número de María y la marca queda a SU nombre',
  m1.ok === true && (await marcasDe('1217', '100003')) === 0 && (await marcasDe('1217', '100001')) === 1, JSON.stringify(m1));
t('Ley Silla: su regreso también cae en su marca',
  (await marcar('1217', ASESOR, '100003', 'regreso')).ok === true
  && (await uno(`select regreso is not null x from ley_silla_marcas where store_id='1217' and empno='100001'`)).x === true);
await db.exec(`insert into ley_silla_marcas(store_id,fecha,empno,periodo,salida) values ('1217','2026-12-01','100003',1,'2026-12-01T15:00:00Z')`);
const mm = await mias('1217', ASESOR, '100003');
t('Ley Silla: pedir las marcas de María devuelve las suyas',
  (mm.marcas || []).length === 1 && (mm.marcas[0].regreso !== null), JSON.stringify(mm));
t('Ley Silla: sin sesión, no autorizado', (await marcar('1217', 'no-es-una-llave', '100001')).ok === false);

const p1 = await partic('1217', ASESOR, '100003');
t('concurso: el asesor ya no da de alta', p1.ok === false && !(await dentro('1217', '100003')), JSON.stringify(p1));
t('concurso: ni se da de alta a sí mismo', (await partic('1217', ASESOR, '100001')).ok === false);
t('concurso: la subgerente sí', (await partic('1217', SUB, '100003')).ok === true && await dentro('1217', '100003'));
t('concurso: el asesor no la da de baja', (await partic('1217', ASESOR, '100003', false)).ok === false && await dentro('1217', '100003'));
t('concurso: la subgerente sí la da de baja', (await partic('1217', SUB, '100003', false)).ok === true && !(await dentro('1217', '100003')));
await db.exec(`update tiendas set user_id = '00000000-0000-0000-0000-000000000001' where store_id = '1217';
               set test.uid = '00000000-0000-0000-0000-000000000001';`);
t('concurso: el gerente que entró con su correo (admin_de) sí, aunque su sesión sea de asesor',
  (await partic('1217', ASESOR, '100003')).ok === true);
await db.exec(`update tiendas set user_id = null where store_id = '1217'; set test.uid = '';`);

console.log('— 3 · Tienda SIN PIN (llave de tienda): igual que antes');
t('comisiones: con el número de la gerente ve a todo el equipo', (await comis('9999', LLAVE_9999, '900001')).length === 2);
t('comisiones: con el del asesor ve la suya', JSON.stringify(await comis('9999', LLAVE_9999, '900002')) === '["900002"]');
t('Ley Silla: marca a nombre del número que manda', (await marcar('9999', LLAVE_9999, '900002')).ok === true && (await marcasDe('9999', '900002')) === 1);
t('concurso: da de alta con la llave de tienda', (await partic('9999', LLAVE_9999, '900002')).ok === true);

console.log(`\n${ok} ok · ${mal} mal`);
process.exit(mal ? 1 : 0);
