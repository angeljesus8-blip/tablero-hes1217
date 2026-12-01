/* Prueba de supabase_ventas_pin.sql (PGlite + pgcrypto):  node pruebas/sql_ventas_pin.mjs
   Pega, en orden, supabase_pin_diario.sql → supabase_exige_pin.sql → supabase_ventas_pin.sql sobre una base mínima.
   Usa la PGlite de ../arqueo. Datos de mentira: este repo es público. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../../arqueo/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';
const leer = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('now()').join("(current_setting('test.ahora')::timestamptz)");
const db = new PGlite({ extensions: { pgcrypto } });
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; console.log('  ok  ', n); } else { mal++; console.log('  MAL ', n, extra); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const falla = async (s, p, re) => { try { await db.query(s, p); return false; } catch (e) { return re ? re.test(e.message) : true; } };

await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('email', current_setting('test.email',true)) $$;
 grant usage on schema auth, public, extensions to anon, authenticated;
 create table tiendas(store_id text primary key, nombre text, ciudad text, gas_url text, vendedores text[], gas_token text,
                      hoja_auth text, sheet_url text, sku_reparacion text, activo bool default true, user_id uuid, asesor_pin text);
 create table empleados(id bigserial primary key, store_id text, empno text, nombre text, puesto text, admin bool, activo bool, user_id uuid, email text);
 create function public.admin_de(p text) returns boolean language sql stable security definer as $$
   select exists(select 1 from tiendas t where t.store_id=p and t.user_id=auth.uid())
       or exists(select 1 from empleados e where e.store_id=p and e.user_id=auth.uid() and e.activo and e.admin) $$;
 create function public.login_empleado_filas_(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$
   select t.store_id, t.nombre, t.ciudad, t.gas_url, to_jsonb(t.vendedores), e.empno, e.nombre, e.puesto, e.admin,
          t.gas_token, t.hoja_auth, t.sheet_url, t.sku_reparacion
     from empleados e join tiendas t on t.store_id = e.store_id where e.activo and e.empno = p_pin limit 1 $$;
 create function public.login_empleado(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$ select * from public.login_empleado_filas_(p_pin) $$;
 create table login_intentos(ip text not null, en timestamptz not null default now());
 create table login_bloqueos(ip text primary key, hasta timestamptz not null);
 create function public.ip_cliente_() returns text language sql stable as $$ select null::text $$;
 insert into tiendas(store_id,nombre,gas_token,user_id) values ('1217','Angelopolis','llave-de-tienda-prueba','11111111-1111-1111-1111-111111111111'),
                                                            ('9999','Otra','llave-otra-tienda-xx','99999999-9999-9999-9999-999999999999');
 insert into empleados(store_id,empno,nombre,puesto,admin,activo,user_id,email) values
   ('1217','100010','Jorge Medina Rejón','Gerente de Tienda',true,true,'55555555-5555-5555-5555-555555555555','gerente@prueba.mx'),
   ('1217','100020','Elena Navarro Gálvez','Subgerente de Tienda',true,true,null,null),
   ('1217','100030','María Fuentes Bravo','Asesor de Tienda',false,true,null,null),
   ('1217','100060','Luis Bermúdez','Fieldmaster',false,true,null,null),
   ('1217','100070','Ana Quiroga','Asesor apoyo gerente',true,true,null,null),
   ('9999','900001','Ana Ramírez Solís','Gerente de Tienda',true,true,null,null);
 set test.ahora = '2026-12-01T16:00:00Z';
`);
for (const f of ['supabase_pin_diario.sql', 'supabase_exige_pin.sql', 'supabase_ventas_pin.sql']) await db.exec(leer(f));
await db.exec(leer('supabase_ventas_pin.sql'));
t('se pega en orden y dos veces', true);

const cods = Object.fromEntries((await q(`select empno, codigo from public.altas_pin_todos_('1217')`)).map((r) => [r.empno, r.codigo]));
const tok = {};
for (const [n, pin] of [['100010', '482913'], ['100020', '731905'], ['100030', '604817'], ['100060', '519372'], ['100070', '362841']])
  tok[n] = (await q(`select public.pin_crear($1,$2,$3,'prueba') r`, [n, cods[n], pin]))[0].r.fila.gas_token;
const crear = async (token) => (await q(`select public.ventas_traspaso_crear('1217',$1) r`, [token]))[0].r;
const canjear = async (c) => (await q(`select public.ventas_traspaso_canjear($1) r`, [c]))[0].r;
const sesion = async (token) => (await q(`select public.ventas_sesion($1) r`, [token]))[0].r;
const entra = async (n) => { const c = await crear(tok[n]); return c.ok ? canjear(c.codigo) : c; };

console.log('— quién entra (por puesto)');
let r = await entra('100010');
t('gerente: entra con papel «gerente»', r.ok && r.rol === 'gerente' && r.nombre === 'Jorge Medina Rejón' && /^S[0-9a-f]{64}$/.test(r.token), JSON.stringify(r));
const tokGerente = r.token;
t('…y la sesión vence a las 23:00 de hoy (hora de México)', new Date(r.vence).toISOString() === '2026-12-02T05:00:00.000Z', r.vence);
r = await entra('100020');
t('subgerente: papel «subgerente» (no se cuela como gerente)', r.ok && r.rol === 'subgerente');
r = await entra('100060');
t('fieldmaster SIN Admin: entra con papel «fieldmaster»', r.ok && r.rol === 'fieldmaster');
const tokField = r.token;
t('asesor: no le da código', (await crear(tok['100030'])).error === 'sin_permiso');
t('cebo: «Asesor apoyo gerente» CON Admin: no (manda el principio del puesto)', (await crear(tok['100070'])).error === 'sin_permiso');
t('llave falsa: sin sesión', (await crear('llave-falsa')).error === 'sin_sesion');
t('la llave de tienda: sin sesión (exige PIN)', (await crear('llave-de-tienda-prueba')).error === 'sin_sesion');

console.log('— el código');
const c1 = (await crear(tok['100010'])).codigo;
t('el código son 32 hex', /^[0-9a-f]{32}$/.test(c1));
t('se canjea una vez', (await canjear(c1)).ok === true);
t('…y la segunda ya no', (await canjear(c1)).error === 'codigo_invalido');
t('código inventado: no', (await canjear('0123456789abcdef0123456789abcdef')).error === 'codigo_invalido');
t('basura: no', (await canjear("x' or 1=1 --")).error === 'codigo_invalido');
const c2 = (await crear(tok['100010'])).codigo;
await db.exec(`set test.ahora = '2026-12-01T16:02:01Z'`);
t('vencido a los 2 minutos: no', (await canjear(c2)).error === 'codigo_invalido');
await db.exec(`set test.ahora = '2026-12-01T16:00:00Z'`);
const c3 = (await crear(tok['100060'])).codigo;
await db.exec(`update empleados set activo=false where empno='100060'`);
t('dado de baja entre pedir y canjear: no', (await canjear(c3)).error === 'sin_permiso');
await db.exec(`update empleados set activo=true where empno='100060'`);
t('el código no se guarda en claro', (await q(`select count(*)::int n from ventas_traspasos where codigo_hash = $1`, [c1]))[0].n === 0);

console.log('— la sesión, consulta por consulta');
r = await sesion(tokGerente);
t('viva: dice quién y su papel', r.ok && r.empno === '100010' && r.rol === 'gerente' && r.store_id === '1217', JSON.stringify(r));
t('la sesión del tablero también vale (es la misma persona)', (await sesion(tok['100020'])).rol === 'subgerente');
t('la del asesor: no', (await sesion(tok['100030'])).ok === false);
t('llave inventada: no', (await sesion('S' + '0'.repeat(64))).ok === false);
t('vacía o corta: no', (await sesion('')).ok === false && (await sesion('abc')).ok === false);
await db.exec(`update empleados set puesto='Asesor de Tienda' where empno='100060'`);
t('le cambian el puesto: fuera al momento', (await sesion(tokField)).ok === false);
await db.exec(`update empleados set puesto='Fieldmaster', activo=false where empno='100060'`);
t('dado de baja: fuera al momento', (await sesion(tokField)).ok === false);
await db.exec(`update empleados set activo=true where empno='100060'`);
t('…y de vuelta, vuelve', (await sesion(tokField)).ok === true);
await q(`select public.sesiones_cerrar_de('1217',$1,'100060')`, [tok['100010']]);
t('«Cerrar sesiones» en Admin: fuera', (await sesion(tokField)).ok === false);
await q(`select public.sesion_cerrar($1)`, [tokGerente]);
t('«Salir» (sesion_cerrar): fuera', (await sesion(tokGerente)).ok === false);
await db.exec(`set test.ahora = '2026-12-02T05:00:01Z'`);
t('a las 23:00: fuera', (await sesion(tok['100020'])).ok === false);
await db.exec(`set test.ahora = '2026-12-01T16:00:00Z'`);

console.log('— permisos');
await db.exec('set role anon');
t('anon puede llamar las tres (revisan por dentro)', (await crear('x')).error === 'sin_sesion' && (await canjear('x')).error === 'codigo_invalido' && (await sesion('x')).ok === false);
t('anon no lee la tabla de códigos', await falla(`select * from public.ventas_traspasos`, [], /permission denied/));
t('anon no llama ventas_rol_', await falla(`select public.ventas_rol_('1217','100010')`, [], /permission denied/));
await db.exec('reset role');

console.log(`\n${ok} ok, ${mal} mal`);
process.exit(mal ? 1 : 0);
