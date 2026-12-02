/* Prueba de supabase_lecturas_gerencia.sql con Postgres embebido (PGlite + pgcrypto):
     node pruebas/sql_lecturas_gerencia.mjs
   Usa la PGlite de ../arqueo (como sql_sesion_resto.mjs). Se corre a mano antes de pegar el SQL.

   Carga los .sql REALES (Mr Fix, reporte, divergencias, concurso) y las envuelve con el
   generador REAL de supabase_lecturas_con_llave.sql (limitado a estas tres), que es como
   están en la base. Luego:
     1 · ANTES del arreglo, el asesor con su PIN lee las cuatro (el hueco);
     2 · aplica el arreglo dos veces y comprueba que el asesor ya no lee y gerencia sí;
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

await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema extensions;
 create extension if not exists pgcrypto with schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('email', current_setting('test.email',true)) $$;
 grant usage on schema auth, public, extensions to anon, authenticated;
 create table tiendas(store_id text primary key, nombre text, ciudad text, gas_url text, vendedores jsonb, gas_token text,
                      hoja_auth text, sheet_url text, sku_reparacion text, activo bool default true, user_id uuid, asesor_pin text);
 create table empleados(id bigserial, store_id text, empno text, nombre text, puesto text, admin bool, activo bool, user_id uuid,
                        nombre_reporte text);
 create function public.admin_de(p text) returns boolean language sql stable security definer as $$
   select exists(select 1 from tiendas t where t.store_id=p and t.user_id=auth.uid()) $$;
 create function public.login_empleado_filas_(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$
   select t.store_id, t.nombre, t.ciudad, t.gas_url, t.vendedores, e.empno, e.nombre, e.puesto, e.admin,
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
 insert into tiendas(store_id,nombre,gas_token,vendedores) values ('1217','Angelopolis','llave-de-tienda-prueba','["Jorge Medina Rejón"]'),
                                                                  ('9999','Otra','llave-otra-tienda-xx','[]');
 insert into empleados(store_id,empno,nombre,puesto,admin,activo) values
   ('1217','100001','Jorge Medina Rejón','Asesor de Tienda',false,true),
   ('1217','100002','Elena Navarro Gálvez','Subgerente de Tienda',true,true),
   ('1217','100003','María Fuentes Bravo','Asesor de Tienda',false,true),
   ('9999','900001','Ana Ramírez Solís','Gerente de Tienda',true,true),
   ('9999','900002','Luis Ortega Vidal','Asesor de Tienda',false,true);
 set test.ahora = '2026-12-01T16:00:00Z';
`);

await db.exec(reloj(leer('supabase_pin_diario.sql')));
await db.exec(reloj(leer('supabase_exige_pin.sql')));
await db.exec(leer('supabase_venta_editar.sql'));            // puede_gestionar_
await db.exec(leer('supabase_accesorios.sql'));
await db.exec(leer('supabase_reparaciones.sql'));
await db.exec(leer('supabase_mrfix_corregir.sql'));          // mrfix_dia
await db.exec(leer('supabase_accesorios_reporte.sql'));
await db.exec(leer('supabase_vendedor_huerfano.sql'));
await db.exec(leer('supabase_concurso.sql'));
// candado_ok_ en su forma del paso 2 (ya pegado): sin llave buena no se lee.
await db.exec(`create or replace function public.candado_ok_(p_store text, p_token text, p_funcion text) returns boolean
  language sql security definer set search_path = public as $$ select public.escritura_ok_(p_store, p_token) $$;`);
// Las puertas con llave, con el generador REAL de supabase_lecturas_con_llave.sql, solo para estas tres.
const llave = leer('supabase_lecturas_con_llave.sql');
const ini = llave.indexOf('DO $do$');
const gen = llave.slice(ini, llave.indexOf('END $do$;', ini) + 'END $do$;'.length)
  .replace(/ARRAY\['ventas_hoy'[\s\S]*?\]/, "ARRAY['accesorios_reporte','concurso_participantes_lista','equipo_divergencias']");
await db.exec(gen);
t('las tres son ya puertas con llave (como en la base)',
  Number((await uno(`select count(*)::int n from pg_proc where proname in ('accesorios_reporte__abierta_','concurso_participantes_lista__abierta_','equipo_divergencias__abierta_')`)).n) === 3);

const hoy = (await uno(`select (now() at time zone 'America/Mexico_City')::date::text d`)).d;
await db.exec(`
 insert into accesorios_ventas(store_id,ticket,producto,sku,cantidad,precio,importe,vendedor,vendida_en,captura_id)
   values ('1217','T1','MICA','43739',1,199,199,'Jorge Medina Rejón', now(),'cap1'),
          ('9999','T9','MICA','43739',1,199,199,'Luis Ortega Vidal', now(),'cap9');
 insert into concurso_periodo(store_id, nombre, desde, hasta, activo)
   select x, 'Prueba', '2026-11-15', '2026-12-31', true from unnest(array['1217','9999']) x
    where not exists (select 1 from concurso_periodo p where p.store_id = x and p.activo);
 insert into concurso_participantes(periodo_id, store_id, empno)
   select id, store_id, case store_id when '1217' then '100001' else '900002' end from concurso_periodo where activo;
 set request.headers = '{"cf-connecting-ip":"1.2.3.4"}';`);

const tok = async (store, emp) => (await uno(`select public.sesion_abrir_($1,$2,'prueba') r`, [store, emp])).r;
const ASESOR = await tok('1217', '100001');
const SUB = await tok('1217', '100002');
const LLAVE_9999 = 'llave-otra-tienda-xx';

const cuantas = async (store, token) => ({
  reporte: Number((await uno(`select count(*)::int n from public.accesorios_reporte($1, p_token => $2)`, [store, token])).n),
  dia: Number((await uno(`select count(*)::int n from public.mrfix_dia($1, $2)`, [store, token])).n),
  divergencias: Number((await uno(`select count(*)::int n from public.equipo_divergencias($1, $2)`, [store, token])).n),
  participantes: Number((await uno(`select count(*)::int n from public.concurso_participantes_lista($1, $2)`, [store, token])).n),
});
const todas = (c) => c.reporte > 0 && c.dia > 0 && c.divergencias > 0 && c.participantes > 0;
const ninguna = (c) => c.reporte === 0 && c.dia === 0 && c.divergencias === 0 && c.participantes === 0;

console.log('— 1 · SIN el arreglo: el asesor con su PIN lee lo de gerencia (el hueco)');
const a0 = await cuantas('1217', ASESOR);
t('el asesor lee reporte, lo de hoy, divergencias y participantes', todas(a0), JSON.stringify(a0));

console.log('— 2 · CON el arreglo (pegado dos veces)');
const FIX = leer('supabase_lecturas_gerencia.sql');
const SIN_COMPROBAR = FIX.slice(0, FIX.lastIndexOf('-- COMPROBAR'));
const fuentes = async () => (await uno(`select string_agg(prosrc, '' order by proname) s from pg_proc where proname in ('accesorios_reporte','mrfix_dia','equipo_divergencias','concurso_participantes_lista')`)).s;
await db.exec(SIN_COMPROBAR);
const s1 = await fuentes();
await db.exec(SIN_COMPROBAR);
t('pegarlo dos veces no cambia nada', s1 === await fuentes());
const comp = await uno(FIX.slice(FIX.lastIndexOf('-- COMPROBAR')));
t('COMPROBAR: 4 · 0', Number(comp.solo_gerencia_4) === 4 && Number(comp.internas_abiertas_0) === 0, JSON.stringify(comp));

const a1 = await cuantas('1217', ASESOR);
t('el asesor ya no lee ninguna', ninguna(a1), JSON.stringify(a1));
const s = await cuantas('1217', SUB);
t('la subgerente (con Admin) lee las cuatro', todas(s), JSON.stringify(s));
t('sin sesión, ninguna', ninguna(await cuantas('1217', 'no-es-una-llave')));
await db.exec(`update tiendas set user_id = '00000000-0000-0000-0000-000000000001' where store_id = '1217';
               set test.uid = '00000000-0000-0000-0000-000000000001';`);
t('el gerente que entró con su correo (admin_de) lee las cuatro, aunque su sesión sea de asesor',
  todas(await cuantas('1217', ASESOR)));
await db.exec(`update tiendas set user_id = null where store_id = '1217'; set test.uid = '';`);
// Subgerente SIN Admin: en Captura sí (es gerencia por puesto), en Admin no (Admin pide el permiso de Admin)
await db.exec(`update empleados set admin = false where empno = '100002'`);
const sn = await cuantas('1217', SUB);
t('subgerente sin Admin: el reporte y lo de hoy sí (Captura es por puesto), Admin no',
  sn.reporte > 0 && sn.dia > 0 && sn.divergencias === 0 && sn.participantes === 0, JSON.stringify(sn));
await db.exec(`update empleados set admin = true where empno = '100002'`);

console.log('— 3 · Tienda SIN PIN (llave de tienda): igual que antes');
const o = await cuantas('9999', LLAVE_9999);
t('con la llave de tienda se leen las cuatro, como hoy', o.reporte > 0 && o.dia > 0 && o.participantes > 0, JSON.stringify(o));

console.log(`\n${ok} ok · ${mal} mal`);
process.exit(mal ? 1 : 0);
