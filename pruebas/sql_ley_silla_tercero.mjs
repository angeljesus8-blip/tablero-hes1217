/* Prueba de supabase_ley_silla_tercer_descanso.sql (PGlite + pgcrypto):
     node tablero-hes1217/pruebas/sql_ley_silla_tercero.mjs
   Monta la cadena REAL de la 1217 hasta hoy:
     pin_diario → exige_pin → ley_silla → avisos_horario_fase2 →
     horario_gerencia_pin → sesion_resto → avisos_entrada → checadas → checadas_paso2
   Luego pega supabase_ley_silla_tercer_descanso.sql DOS veces y verifica:
     - datos previos intactos;
     - periodo 3 en ley_silla_marcar_qr, ley_silla_capturar, ley_silla_mias y ley_silla_equipo;
     - ls3 en horario_avisos, avisos_semana_guardar y avisos_tick (mensaje «3er descanso», 5 min antes);
     - app vieja (solo 1, 2 y ls1/ls2) sigue funcionando igual;
     - permisos y candados intactos (quien_sesion_, es_gerencia_, REVOKE de ley_silla_marcar y avisos_tick);
     - error claro y rollback limpio si falta algo esperado.
   Usa la PGlite de ../arqueo. Datos inventados: este repo es público. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../../arqueo/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';

const leer = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8')
  .split('now()').join("(current_setting('test.ahora')::timestamptz)");

let ok = 0, mal = 0;
const t = (n, c, extra = '') => {
  if (c) { ok++; console.log('  ok  ', n); }
  else { mal++; console.log('  MAL ', n, extra); }
};

async function crearBase() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema extensions;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select '{}'::jsonb $$;
    grant usage on schema auth, public, extensions to anon, authenticated;

    create table tiendas(store_id text primary key, nombre text, ciudad text, gas_url text, vendedores text[], gas_token text,
                         hoja_auth text, sheet_url text, sku_reparacion text, activo bool default true, user_id uuid, asesor_pin text);
    create table empleados(id bigserial primary key, store_id text, empno text, nombre text, puesto text, admin bool, activo bool, user_id uuid, email text);
    create table login_intentos(ip text not null, en timestamptz not null default now());
    create table login_bloqueos(ip text primary key, hasta timestamptz not null);
    create table horarios_config(store_id text, clave text, contenido jsonb, updated_at timestamptz, primary key(store_id, clave));
    create table tareas_asignadas(id bigserial primary key, store_id text, fecha date, para_empno text, texto text, hecha_en timestamptz, hecha_por text);
    create table tareas_hechas(store_id text, anio int, semana int, tarea text, dia int check (dia between 0 and 6), hecha_por text, primary key(store_id,anio,semana,tarea,dia));
    create table avisos_log(store_id text, empnos text[], msg text);

    create function public.ip_cliente_() returns text language sql stable as $$ select null::text $$;
    create function public.admin_de(p text) returns boolean language sql stable security definer as $$
      select exists(select 1 from tiendas t where t.store_id=p and t.user_id=auth.uid())
          or exists(select 1 from empleados e where e.store_id=p and e.user_id=auth.uid() and e.activo and e.admin) $$;
    create function public.puede_gestionar_(p_store text, p_emp text) returns boolean language sql stable security definer as $$
      select exists(select 1 from empleados e where e.store_id=p_store and e.empno=p_emp and e.activo and e.admin) $$;
    create function public.escritura_ok_(p_store text, p_token text) returns boolean language sql stable security definer as $$
      select exists(select 1 from tiendas t where t.store_id=p_store and t.gas_token=p_token) $$;
    create function public.avisar_a_(p_store text, p_empnos text[], p_msg text, p_titulo text default null, p_url text default null)
    returns jsonb language plpgsql security definer set search_path = public as $$
    begin
      insert into avisos_log(store_id, empnos, msg) values (p_store, p_empnos, p_msg);
      return jsonb_build_object('ok', true, 'destinatarios', array_length(p_empnos, 1));
    end $$;
    create function public.login_empleado_filas_(p_pin text)
    returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                   emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
    language sql security definer set search_path = public as $$
      select t.store_id, t.nombre, t.ciudad, t.gas_url, to_jsonb(t.vendedores), e.empno, e.nombre, e.puesto, e.admin,
             t.gas_token, t.hoja_auth, t.sheet_url, t.sku_reparacion
        from empleados e join tiendas t on t.store_id = e.store_id
       where e.activo and e.empno = p_pin limit 1 $$;
    create function public.login_empleado(p_pin text)
    returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                   emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
    language sql security definer set search_path = public as $$ select * from public.login_empleado_filas_(p_pin) $$;

    -- Stubs para que supabase_sesion_resto.sql corra íntegro
    create function public.comisiones_lista(p_store text, p_token text, p_empno text)
    returns jsonb language sql security definer set search_path = public as $$ select to_jsonb(p_empno) $$;
    create function public.concurso_participante(p_store text, p_token text, p_empno text, p_dentro boolean)
    returns jsonb language plpgsql security definer set search_path = public as $$
    BEGIN
      return jsonb_build_object('ok', true);
    END $$;

    insert into tiendas(store_id,nombre,gas_token,user_id) values ('1217','Angelopolis','llave-tienda-1217','11111111-1111-1111-1111-111111111111');
    insert into empleados(store_id,empno,nombre,puesto,admin,activo,user_id) values
      ('1217','100010','Jorge Medina Rejón','Gerente de Tienda',true,true,'55555555-5555-5555-5555-555555555555'),
      ('1217','100030','María Fuentes Bravo','Asesor de Tienda',false,true,null),
      ('1217','100040','Luis Ortega Vidal','Asesor de Tienda',false,true,null);
    set test.ahora = '2026-12-26T16:00:00Z';
  `);
  // Nota: supabase_pin_diario.sql ya redefine escritura_ok_ usando sesiones de PIN;
  // quien_sesion_ viene de supabase_quien_por_sesion.sql.
  for (const f of [
    'supabase_pin_diario.sql',
    'supabase_exige_pin.sql',
    'supabase_ley_silla.sql',
    'supabase_avisos_horario_fase2.sql',
    'supabase_horario_gerencia_pin.sql',
  ]) await db.exec(leer(f));

  // Definir quien_sesion_ tal cual supabase_quien_por_sesion.sql (sin las tablas de Mr Fix)
  await db.exec(`
    CREATE OR REPLACE FUNCTION public.quien_sesion_(p_store text, p_token text, p_quien text)
    RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT coalesce(
        public.sesion_empno_(p_store, p_token),
        CASE WHEN EXISTS (SELECT 1 FROM public.tiendas t
                           WHERE t.store_id = p_store AND coalesce(t.exige_pin, false))
             THEN '#sin-sesion#'
             ELSE p_quien END);
    $$;
    REVOKE ALL ON FUNCTION public.quien_sesion_(text, text, text) FROM PUBLIC, anon, authenticated;
  `);

  for (const f of [
    'supabase_sesion_resto.sql',
    'supabase_avisos_entrada.sql',
    'supabase_checadas.sql',
    'supabase_checadas_paso2.sql',
  ]) await db.exec(leer(f));

  return db;
}

const db = await crearBase();
const q = async (s, p) => (await db.query(s, p)).rows;
const r1 = async (s, p) => (await q(s, p))[0].r;

// Tokens de gerente y dos asesores
const cods = Object.fromEntries((await q(`select empno, codigo from public.altas_pin_todos_('1217')`)).map(r => [r.empno, r.codigo]));
const tok = {};
for (const [n, pin] of [['100010', '482913'], ['100030', '604817'], ['100040', '731905']]) {
  tok[n] = (await r1(`select public.pin_crear($1,$2,$3,'x') r`, [n, cods[n], pin])).fila.gas_token;
}
const qr = (await r1(`select public.checador_qr_generar('1217', $1) r`, [tok['100010']])).codigo;

// Datos previos antes de migrar (app vieja con 1 y 2)
await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 1, 'salgo') r`, [tok['100030'], qr]);
await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 1, 'regreso') r`, [tok['100030'], qr]);
await r1(`select public.avisos_semana_guardar('1217', '2026-12-26', '2026-12-28', $1::jsonb, $2) r`, [
  JSON.stringify([{ fecha:'2026-12-26', empno:'100030', tipo:'ls1', hora:'12:30' }]), tok['100010']
]);
t('antes de migrar: periodo 3 se rechaza',
  (await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 3, 'salgo') r`, [tok['100030'], qr])).error === 'datos_invalidos');

// Pegar la migración DOS veces (idempotencia)
const sqlMig = leer('supabase_ley_silla_tercer_descanso.sql');
await db.exec(sqlMig);
await db.exec(sqlMig);
t('se pega sobre la cadena real y dos veces sin error', true);

console.log('— A · Datos previos y comprobación final');
t('no borró la marca previa del periodo 1', (await q(`select count(*)::int n from ley_silla_marcas where periodo = 1`))[0].n === 1);
t('no borró el aviso previo de ls1', (await q(`select count(*)::int n from horario_avisos where tipo = 'ls1'`))[0].n === 1);
const comp = (await q(`
  SELECT
    EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class t ON t.oid = con.conrelid
             WHERE t.relname = 'ley_silla_marcas' AND con.contype = 'c' AND pg_get_constraintdef(con.oid) LIKE '%3%') AS marcas_acepta_3,
    EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class t ON t.oid = con.conrelid
             WHERE t.relname = 'horario_avisos' AND con.contype = 'c' AND pg_get_constraintdef(con.oid) LIKE '%ls3%') AS avisos_acepta_ls3,
    (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
      WHERE s.nspname = 'public'
        AND ((p.proname IN ('ley_silla_marcar','ley_silla_capturar') AND pg_get_functiondef(p.oid) LIKE '%(1, 2, 3)%')
          OR (p.proname = 'avisos_semana_guardar' AND pg_get_functiondef(p.oid) LIKE '%''ls3''%')
          OR (p.proname = 'avisos_tick' AND pg_get_functiondef(p.oid) LIKE '%3er descanso de Ley Silla%'))) AS funciones_4
`))[0];
t('consulta de comprobación: true, true, 4', comp.marcas_acepta_3 && comp.avisos_acepta_ls3 && comp.funciones_4 === 4, JSON.stringify(comp));

console.log('— B · Periodo 3 en marcas (QR, captura gerencia, lectura y candados)');
const m3s = await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 3, 'salgo') r`, [tok['100030'], qr]);
t('asesor marca salida periodo 3 con QR', m3s.ok === true && m3s.periodo === 3, JSON.stringify(m3s));
const m2mientras = await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 2, 'salgo') r`, [tok['100030'], qr]);
t('no deja abrir periodo 2 mientras periodo 3 sigue abierto', m2mientras.error === 'otro_abierto', JSON.stringify(m2mientras));
const m3r = await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 3, 'regreso') r`, [tok['100030'], qr]);
t('asesor marca regreso periodo 3 con QR', m3r.ok === true && m3r.regreso !== null, JSON.stringify(m3r));
t('periodo 4 y 0 siguen rechazados',
  (await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 4, 'salgo') r`, [tok['100030'], qr])).error === 'datos_invalidos'
  && (await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 0, 'salgo') r`, [tok['100030'], qr])).error === 'datos_invalidos');

// Lectura mías y equipo devuelven periodo 3
const mias = await r1(`select public.ley_silla_mias('1217', $1, '100030') r`, [tok['100030']]);
t('ley_silla_mias devuelve periodo 1 y 3', mias.ok && mias.marcas.map(x => x.periodo).join(',') === '1,3', JSON.stringify(mias));
const eq = await r1(`select public.ley_silla_equipo('1217', '2026-12-26', '2026-12-26', $1) r`, [tok['100010']]);
t('ley_silla_equipo devuelve periodo 3', eq.ok && eq.marcas.some(x => x.periodo === 3), JSON.stringify(eq));

// Captura gerencia periodo 3 (y borrar)
const cap3 = await r1(`select public.ley_silla_capturar('1217', '2026-12-26', '100040', 3, '18:00', '18:10', $1) r`, [tok['100010']]);
t('gerencia captura periodo 3 con PIN', cap3.ok === true, JSON.stringify(cap3));
t('gerencia rechaza periodo 4', (await r1(`select public.ley_silla_capturar('1217', '2026-12-26', '100040', 4, '18:00', '18:10', $1) r`, [tok['100010']])).error === 'datos_invalidos');
t('asesor NO puede capturar periodo 3', (await r1(`select public.ley_silla_capturar('1217', '2026-12-26', '100040', 3, '18:00', '18:10', $1) r`, [tok['100030']])).error === 'no_autorizado');
const bor3 = await r1(`select public.ley_silla_capturar('1217', '2026-12-26', '100040', 3, null, null, $1) r`, [tok['100010']]);
t('gerencia borra captura periodo 3', bor3.ok === true && bor3.borrada === true, JSON.stringify(bor3));

// QR retirado con periodo 3 anota rechazo ley_silla_3_salgo
const qr2 = (await r1(`select public.checador_qr_generar('1217', $1) r`, [tok['100010']])).codigo;
const ret3 = await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 3, 'salgo') r`, [tok['100040'], qr]);
t('QR retirado en periodo 3 rechaza y registra ley_silla_3_salgo',
  ret3.error === 'qr_retirado' && (await q(`select que from checadas_rechazos where empno='100040'`))[0]?.que === 'ley_silla_3_salgo');
t('QR nuevo sigue funcionando', (await r1(`select public.ley_silla_marcar_qr('1217', $1, $2, 2, 'salgo') r`, [tok['100040'], qr2])).ok === true);

console.log('— C · Avisos push (ls3 y compatibilidad con app vieja)');
// App vieja: manda solo comida, ls1, ls2, entrada
const avVieja = await r1(`select public.avisos_semana_guardar('1217', '2026-12-26', '2026-12-28', $1::jsonb, $2) r`, [
  JSON.stringify([
    { fecha:'2026-12-26', empno:'100030', tipo:'entrada', hora:'10:00' },
    { fecha:'2026-12-26', empno:'100030', tipo:'comida',  hora:'13:00' },
    { fecha:'2026-12-26', empno:'100030', tipo:'ls1',     hora:'12:30' },
    { fecha:'2026-12-26', empno:'100030', tipo:'ls2',     hora:'15:30' },
  ]), tok['100010']
]);
t('app vieja (sin ls3) sigue guardando igual', avVieja.ok === true && avVieja.guardados === 4, JSON.stringify(avVieja));

// App nueva: incluye ls3 (y descarta ls4)
const avNueva = await r1(`select public.avisos_semana_guardar('1217', '2026-12-26', '2026-12-28', $1::jsonb, $2) r`, [
  JSON.stringify([
    { fecha:'2026-12-26', empno:'100030', tipo:'entrada', hora:'13:00' },
    { fecha:'2026-12-26', empno:'100030', tipo:'comida',  hora:'13:00' },
    { fecha:'2026-12-26', empno:'100030', tipo:'ls1',     hora:'12:30' },
    { fecha:'2026-12-26', empno:'100030', tipo:'ls2',     hora:'15:30' },
    { fecha:'2026-12-26', empno:'100030', tipo:'ls3',     hora:'18:00' },
    { fecha:'2026-12-26', empno:'100030', tipo:'ls4',     hora:'20:00' },
  ]), tok['100010']
]);
t('app nueva guarda ls3 y descarta ls4', avNueva.ok === true && avNueva.guardados === 5, JSON.stringify(avNueva));
t('asesor NO puede guardar avisos', (await r1(`select public.avisos_semana_guardar('1217', '2026-12-26', '2026-12-28', '[]'::jsonb, $1) r`, [tok['100030']])).error === 'no_autorizado');

// avisos_tick redacta bien cada tipo y manda ls3 5 min antes (17:55 CDMX = 23:55Z)
await db.exec(`set test.ahora = '2026-12-26T18:25:00Z'`);   // 12:25 CDMX → ls1 (12:30)
await r1(`select public.avisos_tick() r`);
await db.exec(`set test.ahora = '2026-12-26T21:25:00Z'`);   // 15:25 CDMX → ls2 (15:30)
await r1(`select public.avisos_tick() r`);
await db.exec(`set test.ahora = '2026-12-26T23:55:00Z'`);   // 17:55 CDMX → ls3 (18:00)
await r1(`select public.avisos_tick() r`);
const msgs = (await q(`select msg from avisos_log`)).map(x => x.msg);
t('avisos_tick manda 1er, 2º y 3er descanso con su texto correcto',
  msgs.some(m => /1er descanso.*12:30/.test(m))
  && msgs.some(m => /2º descanso.*15:30/.test(m))
  && msgs.some(m => /3er descanso.*18:00/.test(m)), JSON.stringify(msgs));

console.log('— D · Permisos y candados intactos');
const pMarcar = (await q(`select has_function_privilege('anon', 'public.ley_silla_marcar(text,text,text,int,text)', 'EXECUTE') a,
                                 has_function_privilege('authenticated', 'public.ley_silla_marcar(text,text,text,int,text)', 'EXECUTE') u`))[0];
t('ley_silla_marcar sigue cerrada para anon y authenticated', pMarcar.a === false && pMarcar.u === false, JSON.stringify(pMarcar));
const pTick = (await q(`select has_function_privilege('anon', 'public.avisos_tick()', 'EXECUTE') a,
                               has_function_privilege('authenticated', 'public.avisos_tick()', 'EXECUTE') u`))[0];
t('avisos_tick sigue cerrada para anon y authenticated', pTick.a === false && pTick.u === false, JSON.stringify(pTick));
// Quien_sesion_ intacto: llamar ley_silla_marcar con token de 100030 pasando empno='100040' marca a 100030 (ya tiene 3 → ya_salio)
const suplant = await r1(`select public.ley_silla_marcar('1217', $1, '100040', 3, 'salgo') r`, [tok['100030']]);
t('ley_silla_marcar sigue tomando el número de la sesión (no el del teléfono)', suplant.error === 'ya_salio', JSON.stringify(suplant));

console.log('— E · Freno con error claro si falta algo esperado');
{
  const db2 = await crearBase();
  // Simular que alguien repegó una versión vieja de avisos_semana_guardar sin `entrada`
  await db2.exec(`CREATE OR REPLACE FUNCTION public.avisos_semana_guardar(p_store text, p_desde date, p_hasta date, p_filas jsonb, p_token text DEFAULT NULL)
                  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
                  BEGIN IF NOT public.es_gerencia_(p_store, p_token) THEN RETURN '{}'::jsonb; END IF;
                  RETURN jsonb_build_object('ok', true); END $$;`);
  let errMsg = '';
  try { await db2.exec(sqlMig); } catch (e) { errMsg = e.message || String(e); }
  t('si avisos_semana_guardar no dice lo esperado, falla con error claro',
    /no dice lo que esperaba/.test(errMsg), errMsg);
  // Gracias a BEGIN/COMMIT, tampoco dejó cambiada la tabla ley_silla_marcas a medias
  const c2 = (await db2.query(`SELECT pg_get_constraintdef(con.oid) d FROM pg_constraint con JOIN pg_class t ON t.oid = con.conrelid
                                WHERE t.relname = 'ley_silla_marcas' AND con.contype = 'c' AND pg_get_constraintdef(con.oid) ~ 'periodo'`)).rows[0]?.d || '';
  t('y el rollback deja la tabla intacta (no queda a medias)', !c2.includes('3'), c2);
}

console.log(`\n${ok} ok, ${mal} mal`);
process.exit(mal ? 1 : 0);
