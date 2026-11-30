/* Prueba de supabase_pin_diario.sql con Postgres embebido (PGlite + pgcrypto):
     node pruebas/sql_pin_diario.mjs
   Usa la PGlite instalada en ../arqueo (este repo no tiene node_modules). Es .mjs a propósito: verificar.py corre
   las pruebas .js sin dependencias en cada commit; esta se corre a mano antes de pegar el SQL.
   El reloj lo fija test.ahora (todas las now() del archivo se cambian por él). Datos de mentira: este repo es público. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../../arqueo/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';

const original = fs.readFileSync(new URL('../supabase_pin_diario.sql', import.meta.url), 'utf8');
const sql = original.split('now()').join("(current_setting('test.ahora')::timestamptz)");
const db = new PGlite({ extensions: { pgcrypto } });
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; console.log('  ok  ', n); } else { mal++; console.log('  MAL ', n, extra); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const uno = async (s, p) => (await q(s, p))[0];
const falla = async (s, p, re) => { try { await db.query(s, p); return false; } catch (e) { return re ? re.test(e.message) : true; } };

await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('email', current_setting('test.email',true)) $$;
 grant usage on schema auth, public, extensions to anon, authenticated;
 create table tiendas(store_id text primary key, nombre text, ciudad text, gas_url text, vendedores text[], gas_token text,
                      hoja_auth text, sheet_url text, sku_reparacion text, activo bool default true, user_id uuid, asesor_pin text);
 create table empleados(store_id text, empno text, nombre text, puesto text, admin bool, activo bool, user_id uuid);
 create function public.admin_de(p text) returns boolean language sql stable security definer as $$
   select exists(select 1 from tiendas t where t.store_id=p and t.user_id=auth.uid()) $$;
 -- lo que ya existe en producción (supabase_hoja_auth.sql + supabase_login_limite.sql), en su forma mínima
 create function public.login_empleado_filas_(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$
   select t.store_id, t.nombre, t.ciudad, t.gas_url, to_jsonb(t.vendedores), e.empno, e.nombre, e.puesto, e.admin,
          t.gas_token, t.hoja_auth, t.sheet_url, t.sku_reparacion
     from empleados e join tiendas t on t.store_id = e.store_id
    where e.activo and coalesce(t.activo,true) and length(coalesce(p_pin,'')) >= 4 and e.empno = p_pin limit 1 $$;
 create table login_intentos(ip text not null, en timestamptz not null default now());
 create table login_bloqueos(ip text primary key, hasta timestamptz not null);
 create function public.ip_cliente_() returns text language sql stable set search_path = public as $$
   select nullif(trim(nullif(current_setting('request.headers', true), '')::json->>'cf-connecting-ip'), '') $$;
 -- la puerta ORIGINAL (supabase_preventa_series.sql), para comprobar que la nueva la conserva
 create function public.escritura_ok_(p_store text, p_token text) returns boolean language sql stable security definer set search_path = public as $$
   select exists(select 1 from tiendas t where t.store_id = p_store and coalesce(t.activo,true) and length(coalesce(p_token,'')) >= 8 and p_token = t.gas_token) $$;
 insert into tiendas(store_id,nombre,gas_token,vendedores,user_id) values ('1217','Angelopolis','llave-de-tienda-prueba',array['A','B'],'11111111-1111-1111-1111-111111111111');
 insert into tiendas(store_id,nombre,gas_token) values ('9999','Otra','llave-otra-tienda-xx');
 insert into empleados values ('1217','100001','Jorge Medina Rejón','asesor',false,true,null),
                              ('1217','100002','Elena Navarro Gálvez','subgerente',true,true,null),
                              ('1217','100003','María Fuentes Bravo','asesor',false,true,null),
                              ('9999','900001','Ana Ramírez Solís','gerente',true,true,null);
 set test.ahora = '2026-12-01T16:00:00Z';   -- 10:00 de México
 set request.headers = '{"cf-connecting-ip":"1.2.3.4"}';
`);
await db.exec(sql);
await db.exec(sql);
t('se puede pegar dos veces (idempotente)', true);

const login = (empno, pin) => uno(`select public.login_pin($1,$2,'prueba') r`, [empno, pin]).then((x) => x.r);
const crear = (empno, cod, pin) => uno(`select public.pin_crear($1,$2,$3,'prueba') r`, [empno, cod, pin]).then((x) => x.r);
const okEsc = (store, tok) => uno(`select public.escritura_ok_($1,$2) r`, [store, tok]).then((x) => x.r);

console.log('— la llave de tienda sigue sirviendo (transición)');
t('escritura_ok_ con la llave de tienda: sí', await okEsc('1217', 'llave-de-tienda-prueba'));
t('escritura_ok_ con basura: no', !(await okEsc('1217', 'basura-basura')));

console.log('— arranque: códigos de alta para todos (solo desde el SQL Editor)');
const cods = await q(`select * from public.altas_pin_todos_('1217')`);
t('un código por persona activa de la 1217 (3), y ninguno de otra tienda', cods.length === 3 && cods.every((c) => /^\d{8}$/.test(c.codigo)), JSON.stringify(cods.map((c) => c.empno)));
const cod = Object.fromEntries(cods.map((c) => [c.empno, c.codigo]));
t('en la base solo queda el HASH del código', (await uno(`select count(*)::int n from altas_pin where codigo_hash = any($1)`, [Object.values(cod)])).n === 0);

console.log('— primera vez: sin PIN');
let r = await login('100001', '482913');
t('sin PIN → «sin_pin» (la app pide el código de alta)', r.ok === false && r.error === 'sin_pin', JSON.stringify(r));
r = await login('555555', '482913');
t('número que no existe → la misma respuesta que un PIN equivocado (no se revela)', r.ok === false && r.error === 'pin_incorrecto');
r = await crear('100001', '00000000', '482913');
t('código equivocado: no crea el PIN', r.ok === false && r.error === 'codigo_invalido');
r = await crear('100003', cod['100001'], '482913');
t('el código de OTRA persona no sirve', r.ok === false && r.error === 'codigo_invalido');
for (const [pin, por] of [['111111', 'iguales'], ['123456', 'seguidos'], ['12345', '6 dígitos'], ['100001', 'número']]) {
  r = await crear('100001', cod['100001'], pin);
  t('PIN débil rechazado (' + por + ')', r.ok === false && r.error === 'pin_debil', JSON.stringify(r));
}
r = await crear('100001', cod['100001'], '482913');
t('código bueno + PIN bueno: crea el PIN y entra de una vez', r.ok === true && r.fila && /^S[0-9a-f]{64}$/.test(r.fila.gas_token), JSON.stringify(r).slice(0, 200));
const tok1 = r.fila.gas_token;
t('la fila trae lo mismo que el login de siempre (tienda, número, nombre, puesto, lista)', r.fila.store_id === '1217' && r.fila.emp_no === '100001' && r.fila.emp_nombre === 'Jorge Medina Rejón' && r.fila.emp_puesto === 'asesor' && Array.isArray(r.fila.vendedores));
t('…y NO trae la llave de tienda: trae la de su sesión', r.fila.gas_token !== 'llave-de-tienda-prueba');
t('vence hoy a las 23:00 de México', new Date(r.fila.vence).toISOString() === '2026-12-02T05:00:00.000Z', r.fila.vence);
t('el código ya no sirve una segunda vez', (await crear('100001', cod['100001'], '593017')).error === 'codigo_invalido');
t('el PIN se guarda cifrado (bcrypt), no en claro', /^\$2[aby]\$/.test((await uno(`select pin_hash from empleado_pin where empno='100001'`)).pin_hash));
t('el token se guarda como hash, no en claro', (await uno(`select count(*)::int n from sesiones where token_hash = $1`, [tok1])).n === 0);

console.log('— la sesión abre la puerta de escritura');
t('escritura_ok_ con el token de la sesión: sí', await okEsc('1217', tok1));
t('…pero no en OTRA tienda', !(await okEsc('9999', tok1)));

console.log('— entrar al día siguiente con el PIN');
await db.exec(`set test.ahora = '2026-12-02T05:00:00Z'`);   // 23:00 de México
t('a las 23:00 la sesión ya no abre nada', !(await okEsc('1217', tok1)));
await db.exec(`set test.ahora = '2026-12-02T15:30:00Z'`);   // 09:30 del día siguiente
r = await login('100001', '482913');
t('PIN correcto: entra con una sesión nueva', r.ok === true && r.fila.gas_token !== tok1);
const tok2 = r.fila.gas_token;
t('la nueva abre, la de ayer no', (await okEsc('1217', tok2)) && !(await okEsc('1217', tok1)));

console.log('— PIN equivocado: 5 intentos y bloqueo de 15 minutos');
r = await login('100001', '000001');
t('1.er fallo: dice cuántos quedan (4)', r.ok === false && r.error === 'pin_incorrecto' && r.quedan === 4, JSON.stringify(r));
for (let i = 0; i < 3; i++) await login('100001', '000001');
r = await login('100001', '000001');
t('5.º fallo: bloqueado', r.ok === false && r.error === 'pin_bloqueado', JSON.stringify(r));
r = await login('100001', '482913');
t('bloqueado: ni con el PIN bueno entra', r.ok === false && r.error === 'pin_bloqueado');
await db.exec(`set test.ahora = '2026-12-02T15:46:00Z'`);
r = await login('100001', '482913');
t('pasados 15 minutos, el PIN bueno entra', r.ok === true);
const tok3 = r.fila.gas_token;

console.log('— límite por IP (el mismo del login por número)');
await db.exec(`set request.headers = '{"cf-connecting-ip":"9.9.9.9"}'`);
for (let i = 0; i < 15; i++) await login('55555' + (i % 10), '482913');
r = await login('100001', '482913');
t('15 fallos desde la misma conexión: bloqueada aunque el PIN sea bueno', r.ok === false && r.error === 'demasiados_intentos', JSON.stringify(r));
await db.exec(`set request.headers = '{"cf-connecting-ip":"1.2.3.4"}'`);

console.log('— salir, dar de baja y gerencia');
await q(`select public.sesion_cerrar($1)`, [tok3]);
t('salir cierra la sesión en el servidor', !(await okEsc('1217', tok3)));
r = await crear('100002', cod['100002'], '731905');            // la subgerente (admin) crea su PIN
const tokSub = r.fila.gas_token;
t('la subgerente entra con su PIN', r.ok === true && r.fila.emp_admin === true);
r = await uno(`select public.alta_pin_generar('1217',$1,'100003') r`, [tok1]).then((x) => x.r);
t('un asesor NO puede generar códigos de alta', r.ok === false && r.error === 'sin_permiso');
r = await uno(`select public.alta_pin_generar('1217',$1,'100003') r`, [tokSub]).then((x) => x.r);
t('la subgerente (con su sesión) SÍ genera el código de otra persona', r.ok === true && /^\d{8}$/.test(r.codigo));
t('el código anterior de esa persona deja de servir', (await crear('100003', cod['100003'], '604817')).error === 'codigo_invalido');
r = await crear('100003', r.codigo, '604817');
t('…y el nuevo sí', r.ok === true);
const tokMaria = r.fila.gas_token;
r = await uno(`select public.alta_pin_generar('9999',$1,'900001') r`, [tokSub]).then((x) => x.r);
t('gerencia de la 1217 NO genera códigos en otra tienda', r.ok === false && r.error === 'sin_permiso');
r = await uno(`select public.sesiones_cerrar_de('1217',$1,'100003') r`, [tokSub]).then((x) => x.r);
t('gerencia cierra las sesiones de alguien (teléfono perdido)', r.ok === true && r.cerradas === 1 && !(await okEsc('1217', tokMaria)));
r = await login('100003', '604817'); const tokM2 = r.fila.gas_token;
await db.exec(`update empleados set activo = false where empno = '100003'`);
t('dar de baja invalida su sesión al momento', !(await okEsc('1217', tokM2)));
t('…y ya no puede entrar', (await login('100003', '604817')).ok === false);
await db.exec(`set test.uid='11111111-1111-1111-1111-111111111111'`);
r = await uno(`select public.alta_pin_generar('1217','', '100002') r`).then((x) => x.r);
t('el gerente con su CORREO (admin_de) también genera códigos', r.ok === true);
await db.exec(`set test.uid=''`);
t('un PIN nuevo cierra las sesiones viejas de esa persona', await (async () => { const a = (await crear('100002', r.codigo, '846210')); return a.ok && !(await okEsc('1217', tokSub)) && (await okEsc('1217', a.fila.gas_token)); })());

console.log('— reinicio de UNA persona desde el SQL Editor');
const pend = await q(`select * from public.altas_pin_todos_('1217')`);           // códigos nuevos para todos
const r1 = (await q(`select * from public.alta_pin_de_('1217','100001')`))[0];
t('alta_pin_de_ da un código solo para esa persona', r1 && r1.empno === '100001' && /^\d{8}$/.test(r1.codigo));
const otro = pend.find((c) => c.empno === '100002');
t('…y NO invalida el código pendiente de los demás', (await crear('100002', otro.codigo, '258036')).ok === true);
t('número inexistente: error claro', await falla(`select * from public.alta_pin_de_('1217','555555')`, [], /No hay nadie activo/));

console.log('— permisos (GOBERNANZA)');
await db.exec('set role anon');
for (const tabla of ['empleado_pin', 'sesiones', 'altas_pin']) t('anon no lee ' + tabla, await falla(`select * from ${tabla}`, [], /permission denied/));
t('anon no llama altas_pin_todos_ ni alta_pin_de_', (await falla(`select * from public.altas_pin_todos_('1217')`, [], /permission denied/)) && (await falla(`select * from public.alta_pin_de_('1217','100001')`, [], /permission denied/)));
t('anon no llama escritura_ok_ ni sesion_valida_ directo', (await falla(`select public.escritura_ok_('1217','x')`, [], /permission denied/)) && (await falla(`select public.sesion_valida_('1217','x')`, [], /permission denied/)));
t('anon SÍ puede intentar entrar (login_pin)', !(await falla(`select public.login_pin('100001','111222')`)));
await db.exec('reset role; set role authenticated');
for (const tabla of ['empleado_pin', 'sesiones', 'altas_pin']) t('authenticated tampoco lee ' + tabla, await falla(`select * from ${tabla}`, [], /permission denied/));
await db.exec('reset role');

console.log(`\n${ok} ok, ${mal} mal`);
process.exit(mal ? 1 : 0);
