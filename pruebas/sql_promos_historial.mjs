/* Prueba de supabase_promos_historial.sql con Postgres embebido (PGlite):
     node pruebas/sql_promos_historial.mjs
   Usa la PGlite de ../arqueo (este repo no tiene node_modules); se corre a mano antes de pegar el SQL.

   La base de partida es la del DIAGNÓSTICO del 11-dic-2026 (supabase_promos_historial_diagnostico.sql):
   PK (store_id, sku), las DOS carga_promos (3 y 4 argumentos), promos_vigentes con candado que llama a
   promos_vigentes_filas_, tablero_todo que llama a la interna, política promos_admin, trigger promos_touch
   y 158 filas de las que 27 rigen hoy. Sus cuerpos están copiados del diagnóstico.

   Las fechas son RELATIVAS a hoy (hora de México): la función lee now() y no se puede adelantar el
   reloj. Para ver «el día 22» de un ejemplo, el ejemplo se corre hacia atrás hasta que hoy caiga ahí.

   Además se puede pasar otro .sql como primer argumento (los cebos):
     node pruebas/sql_promos_historial.mjs ruta/al/otro.sql                                         */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';

const rutaSql = process.argv[2] || new URL('../supabase_promos_historial.sql', import.meta.url);
const sql = fs.readFileSync(rutaSql, 'utf8');
const reversa = fs.readFileSync(new URL('../supabase_promos_historial_reversa.sql', import.meta.url), 'utf8');
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; } else { mal++; console.log('  MAL ', n, extra); } };

async function baseDelDiagnostico(){
  const db = new PGlite();
  await db.exec(`
   create role anon; create role authenticated; grant usage on schema public to anon, authenticated;
   create table public.tiendas(store_id text primary key, gas_token text);
   insert into public.tiendas values ('1217','llave-1217'), ('9999','llave-9999');
   create function public.escritura_ok_(p_store text, p_token text) returns boolean language sql stable security definer set search_path=public as $$
     select exists(select 1 from public.tiendas where store_id=p_store and gas_token=p_token) $$;
   create function public.candado_ok_(p_store text, p_token text, p_funcion text) returns boolean language sql security definer set search_path=public as $$
     select public.escritura_ok_(p_store, p_token) $$;
   -- gerencia: su sesión es 'sesion-gerente'; la del asesor, 'sesion-asesor'
   create function public.es_gerencia_(p_store text, p_token text) returns boolean language sql stable security definer set search_path=public as $$
     select p_store = '1217' and p_token = 'sesion-gerente' $$;
   create function public.admin_de(p_store text) returns boolean language sql stable as $$ select false $$;
   create function public.toca_updated_at() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

   CREATE TABLE public.promos (
     store_id text NOT NULL REFERENCES public.tiendas(store_id) ON DELETE CASCADE,
     sku text NOT NULL, producto text NOT NULL DEFAULT '',
     precio_reg numeric(12,2), precio_pro numeric(12,2), estatus text, msi text,
     vigente_desde date, vigente_hasta date NOT NULL,
     updated_at timestamptz NOT NULL DEFAULT now(), subido_por text,
     PRIMARY KEY (store_id, sku),
     CONSTRAINT promo_menor_que_regular CHECK (precio_pro IS NULL OR precio_reg IS NULL OR precio_pro < precio_reg),
     CONSTRAINT vigencia_coherente CHECK (vigente_desde IS NULL OR vigente_desde <= vigente_hasta));
   CREATE INDEX promos_vigentes ON public.promos (store_id, vigente_hasta);
   ALTER TABLE public.promos ENABLE ROW LEVEL SECURITY;
   CREATE POLICY promos_admin ON public.promos FOR ALL TO authenticated USING (public.admin_de(store_id)) WITH CHECK (public.admin_de(store_id));
   CREATE TRIGGER promos_touch BEFORE UPDATE ON public.promos FOR EACH ROW EXECUTE FUNCTION public.toca_updated_at();

   -- 158 filas como en la base: 27 vigentes hoy y 131 vencidas
   INSERT INTO public.promos (store_id, sku, producto, precio_reg, precio_pro, vigente_desde, vigente_hasta)
   SELECT '1217', (100200000 + g)::text, 'VIEJA ' || g, 5000, 4000,
          CASE WHEN g <= 27 THEN (now() AT TIME ZONE 'America/Mexico_City')::date - 5
               ELSE (now() AT TIME ZONE 'America/Mexico_City')::date - 60 END,
          CASE WHEN g <= 27 THEN (now() AT TIME ZONE 'America/Mexico_City')::date + 5
               ELSE (now() AT TIME ZONE 'America/Mexico_City')::date - 30 END
     FROM generate_series(1, 158) g;
  `);
  // Las funciones vivas, tal cual el diagnóstico.
  await db.exec(`
CREATE OR REPLACE FUNCTION public.carga_promos(p_store text, p_token text, p_filas jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE n int; sin_fecha int; precio_malo int;
BEGIN
  IF NOT public.escritura_ok_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'no_autorizado'); END IF;
  CREATE TEMP TABLE _pro ON COMMIT DROP AS
  SELECT DISTINCT ON (sku) * FROM (
    SELECT trim(x->>'sku') AS sku, coalesce(x->>'desc','') AS producto,
           nullif(regexp_replace(coalesce(x->>'pr',''),'[^0-9.]','','g'),'')::numeric AS precio_reg,
           nullif(regexp_replace(coalesce(x->>'pp',''),'[^0-9.]','','g'),'')::numeric AS precio_pro,
           nullif(trim(coalesce(x->>'est','')),'') AS estatus, nullif(trim(coalesce(x->>'msi','')),'') AS msi,
           nullif(trim(coalesce(x->>'d1','')),'')::date AS vigente_desde, nullif(trim(coalesce(x->>'d2','')),'')::date AS vigente_hasta
    FROM jsonb_array_elements(p_filas) x WHERE trim(coalesce(x->>'sku','')) <> ''
  ) p ORDER BY sku, vigente_hasta DESC NULLS LAST;
  SELECT count(*) INTO sin_fecha FROM _pro WHERE vigente_hasta IS NULL;
  SELECT count(*) INTO precio_malo FROM _pro WHERE vigente_hasta IS NOT NULL AND precio_pro IS NOT NULL AND precio_reg IS NOT NULL AND precio_pro >= precio_reg;
  INSERT INTO public.promos (store_id, sku, producto, precio_reg, precio_pro, estatus, msi, vigente_desde, vigente_hasta)
  SELECT p_store, sku, producto, precio_reg, precio_pro, estatus, msi, vigente_desde, vigente_hasta FROM _pro
  WHERE vigente_hasta IS NOT NULL AND (precio_pro IS NULL OR precio_reg IS NULL OR precio_pro < precio_reg) AND (vigente_desde IS NULL OR vigente_desde <= vigente_hasta)
  ON CONFLICT (store_id, sku) DO UPDATE SET producto = excluded.producto, precio_reg = excluded.precio_reg, precio_pro = excluded.precio_pro,
        estatus = excluded.estatus, msi = excluded.msi, vigente_desde = excluded.vigente_desde, vigente_hasta = excluded.vigente_hasta;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'promos', n, 'sin_fecha', sin_fecha, 'precio_invalido', precio_malo);
EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('ok', false, 'error', SQLSTATE || ': ' || left(SQLERRM, 140));
END $function$;
`);
  // La lectura y la carga de 4 argumentos de antes viven dentro de la reversa (en su DO).
  const tramo = (ini, fin) => reversa.slice(reversa.indexOf(ini), reversa.indexOf(fin, reversa.indexOf(ini)));
  await db.exec(tramo('CREATE OR REPLACE FUNCTION public.promos_vigentes_filas_', '\n  $f1$') + ';');
  await db.exec(tramo('CREATE OR REPLACE FUNCTION public.carga_promos', '\n  $f2$') + ';');
  await db.exec(`
CREATE OR REPLACE FUNCTION public.promos_vigentes(p_store text, p_token text DEFAULT NULL::text)
 RETURNS TABLE(sku text, producto text, precio_reg numeric, precio_pro numeric, estatus text, msi text, vigente_desde date, vigente_hasta date)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
      BEGIN
        IF NOT public.candado_ok_(p_store, p_token, 'promos_vigentes') THEN
          RETURN;
        END IF;
        RETURN QUERY SELECT * FROM public.promos_vigentes_filas_(p_store);
      END $function$;
   create function public.tablero_todo(p_store text, p_token text default null) returns jsonb language plpgsql security definer set search_path = public as $$
   begin
     return jsonb_build_object('promos', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.promos_vigentes_filas_(p_store) t));
   end $$;
   grant execute on all functions in schema public to anon, authenticated;
  `);
  return db;
}

const db = await baseDelDiagnostico();
const q = async (s, p) => (await db.query(s, p)).rows;
const hoyMx = (await q(`select (now() at time zone 'America/Mexico_City')::date::text d`))[0].d;
const d = n => { const x = new Date(hoyMx + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

const antes = (await q(`select count(*)::int n from promos_vigentes_filas_('1217')`))[0].n;
t('punto de partida · 27 vigentes como el diagnóstico', antes === 27, antes);

/* ── Se pega (y se vuelve a pegar) ─────────────────────────────────────── */
let notas = [];
db.onNotice?.((n) => notas.push(n.message));
try { await db.exec(sql); t('el SQL se pega', true); }
catch(e){ t('el SQL se pega', false, e.message); console.log('cea promos historial (SQL): no se pudo pegar -> ' + e.message); process.exit(1); }
try { await db.exec(sql); t('se puede pegar dos veces', true); } catch(e){ t('se puede pegar dos veces', false, e.message); }

t('la migración no pierde filas · 158', (await q(`select count(*)::int n from promos`))[0].n === 158);
t('la migración no cambia lo vigente · 27', (await q(`select count(*)::int n from promos_vigentes_filas_('1217')`))[0].n === 27);
t('las viejas quedan sin CEA y sin fecha de CEA',
  (await q(`select count(*)::int n from promos where cea = '' and cea_fecha is null`))[0].n === 158);
t('la carga_promos de 3 argumentos ya no existe',
  (await q(`select count(*)::int n from pg_proc where proname='carga_promos' and pg_get_function_identity_arguments(oid)='p_store text, p_token text, p_filas jsonb'`))[0].n === 0);
t('el trigger promos_touch sigue', (await q(`select count(*)::int n from pg_trigger where tgname='promos_touch'`))[0].n === 1);

const carga = async (filas, token = 'llave-1217') =>
  (await q(`select carga_promos('1217', $1, $2::jsonb, 'Admin 1217') r`, [token, JSON.stringify(filas)]))[0].r;
const hoy = async sku => (await q(`select * from promos_vigentes_filas_('1217') where sku = $1`, [sku]));
const precioHoy = async sku => { const r = await hoy(sku); return r.length ? Number(r[0].precio_pro) : null; };
const fila = (sku, pp, d1, d2, cea, num, fecha, pr = 19999) =>
  ({ sku, desc: 'P ' + sku, pr: String(pr), pp: String(pp), est: 'Activo', msi: '', d1, d2, cea, cea_num: num, cea_fecha: fecha });

/* ── Tu ejemplo: un SKU con dos vigencias en el mismo CEA ──────────────── */
/* 3–15 dic a $15,499 y 20–27 dic a $12,999. Corrido para que HOY caiga:
   (a) dentro del primer bloque, (b) en el hueco, (c) dentro del segundo. */
let r = await carga([fila('900000001', 15499, d(-2), d(+10), 'CEA 401', 401, d(-5)),
                     fila('900000001', 12999, d(+15), d(+22), 'CEA 401', 401, d(-5)),
                     fila('900000002', 15499, d(-14), d(-2), 'CEA 401', 401, d(-5)),
                     fila('900000002', 12999, d(+3), d(+10), 'CEA 401', 401, d(-5)),
                     fila('900000003', 15499, d(-20), d(-8), 'CEA 401', 401, d(-5)),
                     fila('900000003', 12999, d(-3), d(+4), 'CEA 401', 401, d(-5))]);
t('dos vigencias · se guardan las seis filas', r.ok && r.promos === 6, JSON.stringify(r));
t('dos vigencias · dentro del primer bloque cobra $15,499', await precioHoy('900000001') === 15499);
t('dos vigencias · en el hueco entre bloques, precio regular', await precioHoy('900000002') === null);
t('dos vigencias · dentro del segundo bloque cobra $12,999', await precioHoy('900000003') === 12999);

/* ── Tu otro ejemplo: A $17,499 23–27 · después B $18,999 24–30 ─────────── */
/* (a) hoy = el 23: sólo rige A. (b) hoy = el 25: se enciman, manda B (más nuevo). */
await carga([fila('900000010', 17499, d(0), d(+4), 'CEA 410', 410, d(-6)),
              fila('900000011', 17499, d(-2), d(+2), 'CEA 410', 410, d(-6))]);
await carga([fila('900000010', 18999, d(+1), d(+7), 'CEA 411', 411, d(-3)),
              fila('900000011', 18999, d(-1), d(+5), 'CEA 411', 411, d(-3))]);
t('encimados · el día que sólo cubre A, cobra A ($17,499) — antes se perdía', await precioHoy('900000010') === 17499);
t('encimados · el día que cubren los dos, manda el CEA más nuevo ($18,999)', await precioHoy('900000011') === 18999);

/* El orden de SUBIDA no manda: B se sube primero y A (más viejo) después. */
await carga([fila('900000020', 18999, d(-1), d(+5), 'CEA 421', 421, d(-3))]);
await carga([fila('900000020', 17499, d(-2), d(+2), 'CEA 420', 420, d(-6))]);
t('subir después un CEA más VIEJO no pisa al nuevo', await precioHoy('900000020') === 18999);

/* Mismo día de documento: decide el número de CEA. */
await carga([fila('900000025', 16000, d(-1), d(+5), 'CEA 431', 431, d(-3))]);
await carga([fila('900000025', 15000, d(-1), d(+5), 'CEA 430', 430, d(-3))]);
t('mismo día de documento · manda el número de CEA más alto', await precioHoy('900000025') === 16000);

/* ── Un CEA subido por adelantado no borra la promo de hoy ──────────────── */
await carga([fila('900000030', 14000, d(-3), d(+3), 'CEA 440', 440, d(-4))]);
await carga([fila('900000030', 13000, d(+5), d(+9), 'CEA 441', 441, d(-1))]);
t('CEA por adelantado · hoy sigue la promo actual', await precioHoy('900000030') === 14000);
t('CEA por adelantado · la futura quedó guardada',
  (await q(`select count(*)::int n from promos where sku='900000030'`))[0].n === 2);

/* ── El mismo CEA otra vez: se reemplaza, no se duplica ─────────────────── */
await carga([fila('900000040', 11000, d(-1), d(+5), 'CEA 450', 450, d(-2)),
             fila('900000041', 11000, d(-1), d(+5), 'CEA 450', 450, d(-2))]);
await carga([fila('900000040', 10500, d(-1), d(+5), 'CEA 450', 450, d(-2))]);
t('mismo CEA otra vez · no duplica', (await q(`select count(*)::int n from promos where cea='CEA 450'`))[0].n === 1);
t('mismo CEA otra vez · queda el precio corregido', await precioHoy('900000040') === 10500);
t('mismo CEA otra vez · lo que ya no trae se va (se reemplaza completo)', await precioHoy('900000041') === null);

/* ── Lo de antes del cambio (cea = '') pierde en lo encimado y sigue en lo demás ── */
t('fila vieja · antes de subir nada rige', await precioHoy('100200001') === 4000);
await carga([fila('100200001', 3500, d(+2), d(+8), 'CEA 460', 460, d(-1), 5000)]);
t('fila vieja · un CEA que empieza después no la quita hoy', await precioHoy('100200001') === 4000);
await carga([fila('100200002', 3500, d(-1), d(+8), 'CEA 461', 461, d(-1), 5000)]);
t('fila vieja · en lo encimado gana cualquier CEA', await precioHoy('100200002') === 3500);

/* ── Admin viejo (sin cea): como antes, reemplaza el SKU ───────────────── */
await carga([{ sku: '900000030', desc: 'X', pr: '19999', pp: '12000', est: 'Activo', msi: '', d1: d(-1), d2: d(+2) }]);
t('Admin viejo · reemplaza todas las del SKU (como antes)',
  (await q(`select count(*)::int n from promos where sku='900000030'`))[0].n === 1);
t('Admin viejo · y cobra lo que mandó', await precioHoy('900000030') === 12000);

/* ── Lo que se rechazaba, se sigue rechazando y contando ───────────────── */
r = await carga([fila('900000050', 20000, d(-1), d(+5), 'CEA 470', 470, d(-1)),          // promo >= regular
                 { sku: '900000051', desc: 'X', pr: '9', pp: '5', d1: d(-1), d2: '', cea: 'CEA 470' }]);
t('rechazos · cuenta la de precio inválido y la sin fecha',
  r.ok && r.precio_invalido === 1 && r.sin_fecha === 1 && r.promos === 0, JSON.stringify(r));
r = await carga([fila('900000052', 100, d(-1), d(+5), 'CEA 471', 471, d(-1))], 'llave-mala');
t('rechazos · sin llave no escribe', r.ok === false && r.error === 'no_autorizado', JSON.stringify(r));
const antesVacio = (await q(`select count(*)::int n from promos where cea='CEA 450'`))[0].n;
await carga([{ sku: '900000040', desc: 'X', pr: '9', pp: '50', d1: d(-1), d2: d(+2), cea: 'CEA 450', cea_num: 450 }]);
t('rechazos · un archivo sin ninguna buena NO borra lo que había de ese CEA',
  (await q(`select count(*)::int n from promos where cea='CEA 450'`))[0].n === antesVacio);

/* ── Lo que leen Captura, el tablero y promo-tracker ───────────────────── */
const vig = await q(`select sku from promos_vigentes('1217', 'llave-1217')`);
t('promos_vigentes · una fila por SKU', vig.length === new Set(vig.map(x => x.sku)).size);
t('promos_vigentes · sin llave no da nada', (await q(`select count(*)::int n from promos_vigentes('1217', null)`))[0].n === 0);
const tt = (await q(`select tablero_todo('1217','llave-1217') j`))[0].j.promos;
t('tablero_todo · una fila por SKU', tt.length === new Set(tt.map(x => x.sku)).size && tt.length === vig.length);
t('mismas columnas que antes',
  JSON.stringify(Object.keys(tt[0]).sort()) === JSON.stringify(['estatus','msi','precio_pro','precio_reg','producto','sku','vigente_desde','vigente_hasta']),
  Object.keys(tt[0]).join(','));

/* ── promos_cargadas: solo gerencia ────────────────────────────────────── */
const ger = await q(`select * from promos_cargadas('1217', 'sesion-gerente')`);
t('promos_cargadas · gerencia ve lo no vencido de todos los CEA', ger.some(x => x.cea === 'CEA 410') && ger.some(x => x.cea === 'CEA 411'));
const iso = x => (x instanceof Date ? x.toISOString() : String(x)).slice(0, 10);
t('promos_cargadas · no trae lo vencido', ger.length > 0 && ger.every(x => iso(x.vigente_hasta) >= hoyMx));
t('promos_cargadas · el asesor no ve nada', (await q(`select count(*)::int n from promos_cargadas('1217', 'sesion-asesor')`))[0].n === 0);
t('promos_cargadas · sin sesión no ve nada', (await q(`select count(*)::int n from promos_cargadas('1217', null)`))[0].n === 0);
t('promos_cargadas · otra tienda no ve nada', (await q(`select count(*)::int n from promos_cargadas('9999', 'sesion-gerente')`))[0].n === 0);

/* ── Y la reversa regresa todo ─────────────────────────────────────────── */
if(!process.argv[2]){
  const db2 = await baseDelDiagnostico();
  await db2.exec(sql);
  await db2.query(`select carga_promos('1217','llave-1217',$1::jsonb,'x')`, [JSON.stringify([
    fila('900000001', 15499, d(-2), d(+10), 'CEA 401', 401, d(-5)), fila('900000001', 12999, d(+15), d(+22), 'CEA 401', 401, d(-5))])]);
  /* Que sea de verdad todo o nada: el SQL Editor de Supabase no respeta BEGIN/COMMIT
     (11-dic-2026), así que la reversa va en UN solo DO. Se la hace fallar al final
     y no tiene que haber cambiado nada —ni la llave ni el historial—. */
  const filasAntes = (await db2.query(`select count(*)::int n from promos`)).rows[0].n;
  const rota = reversa.replace("RAISE NOTICE 'Reversa hecha", "RAISE EXCEPTION 'cebo'; RAISE NOTICE 'Reversa hecha");
  try { await db2.exec(rota); t('reversa rota · tenía que fallar', false); } catch(e){ /* esperado */ }
  const pkRota = (await db2.query(`select pg_get_constraintdef(oid) c from pg_constraint where conrelid='public.promos'::regclass and contype='p'`)).rows[0].c;
  t('reversa que falla al final · no deja la llave a medias', pkRota === 'PRIMARY KEY (id)', pkRota);
  t('reversa que falla al final · no borra historial',
    (await db2.query(`select count(*)::int n from promos`)).rows[0].n === filasAntes);
  try{
    await db2.exec(reversa);
    const pk = (await db2.query(`select pg_get_constraintdef(oid) c from pg_constraint where conrelid='public.promos'::regclass and contype='p'`)).rows[0].c;
    t('reversa · la llave vuelve a (store_id, sku)', pk === 'PRIMARY KEY (store_id, sku)', pk);
    const v = (await db2.query(`select precio_pro from promos_vigentes_filas_('1217') where sku='900000001'`)).rows;
    t('reversa · de cada SKU se queda la que rige hoy', v.length === 1 && Number(v[0].precio_pro) === 15499, JSON.stringify(v));
    const c = (await db2.query(`select carga_promos('1217','llave-1217',$1::jsonb,'x') r`, [JSON.stringify([fila('900000099', 100, d(-1), d(+1), '', null, null, 200)])])).rows[0].r;
    t('reversa · la carga vieja vuelve a funcionar', c.ok === true && c.promos === 1, JSON.stringify(c));
  }catch(e){ t('reversa · se pega', false, e.message); }
}

if(mal){
  console.log('promos historial (SQL): ' + mal + ' fallo(s) de ' + (ok + mal));
  process.exit(1);
}
console.log('promos historial (SQL): ' + ok + ' comprobaciones — dos vigencias del mismo SKU, el CEA más nuevo manda en lo encimado, lo subido por adelantado no borra lo de hoy, y la reversa regresa todo');
