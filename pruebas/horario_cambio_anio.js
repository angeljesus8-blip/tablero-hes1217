/* El horario cruza el año sin perder semanas (17-dic-2026).
   La semana se guarda por número, sin año. Con el número ISO, lo publicado en
   diciembre para el 3-ene se guardaba como «54» y en enero se buscaba como «1».
   Nombres inventados a propósito: este repo es público. */
'use strict';
process.env.TZ = 'America/Mexico_City';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(process.env.HORARIO_HTML || path.join(__dirname, '..', 'horarios.html'), 'utf8');
const { crearEntorno } = require('./dom.js');
const EQUIPO = { horaApertura:10, horaCierre:21,
  gerentes:[ { key:'G1', nombre:'ANA GERENTE', cargo:'Gerente de Tienda', emp:'900001', descFijo:5 },
             { key:'G2', nombre:'BENI SUBGER', cargo:'Subgerente', emp:'900002', descFijo:4 } ],
  asesores:[ { key:'A1', nombre:'CARO ASESORA', cargo:'Asesor', emp:'900003', descFijo:3 },
             { key:'A2', nombre:'DANI ASESOR', cargo:'Asesor', emp:'900004', descFijo:1 } ] };
const reloj = { t:0 };
class RelojDate extends Date { constructor(...a){ a.length ? super(...a) : super(reloj.t); } static now(){ return reloj.t; } }
const rpcs = [];
const SUPABASE_FALSO = { createClient: () => ({
  auth: { getSession: async () => ({ data:{ session:null } }), signOut: async () => ({}) },
  from: () => ({ select(){ return this; }, eq(){ return this; }, maybeSingle: async () => ({ data:null }), upsert: async () => ({ error:null }) }),
  rpc: async (fn, args) => { rpcs.push({ fn, args }); return { data: fn === 'avisos_semana_guardar' ? { ok:true } : [] }; } }) };
const fallos = [];
const ok = (t, c, extra) => { if (!c) fallos.push(t + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); };
function abrir(iso, sesion) {
  reloj.t = new Date(iso).getTime();
  const ent = crearEntorno({ html, ruta:'/tablero-hes1217/horarios.html', extras:{ supabase:SUPABASE_FALSO, Date:RelojDate } });
  if (ent.err) throw new Error('la página se cae al cargar: ' + ent.err);
  ent.correr('aplicarEquipo(' + JSON.stringify(EQUIPO) + ');fijarSesion({ store_id:"1217", nombre:"A" }, ' + JSON.stringify(sesion) + ');');
  return ent;
}
const badge = e => e.el('badge-semana').textContent;
const JUE = '2026-12-31T18:00:00Z', GER = { puedeEditar:true }, ASE = { empno:'900003', puesto:'Asesor' };

(async () => {
  // 1 · En diciembre se publica por adelantado la semana del 3 de enero.
  const ent = abrir(JUE, GER);
  ent.correr(`_cache = { historial:{}, excepciones:{}, semanas_guardadas:{} }; renderSemana();`);
  ok('31-dic es la Semana 53', /Semana 53 /.test(badge(ent)), badge(ent));
  await ent.correr(`(async () => { for (const n of [_semana, _semana + 1]) {
      const d = generarSemana(n, _cache.historial, {}); if (n !== _semana) for (const p in d[1]) d[1][p] = 'descanso';
      await guardarDiasSemana_(d, null, n); } })()`);
  await new Promise(r => setTimeout(r, 20));
  const av = rpcs.filter(r => r.fn === 'avisos_semana_guardar').map(r => r.args.p_desde);
  ok('los avisos van a la fecha correcta', av.includes('2027-01-03') && av.includes('2026-12-27'), av);
  ent.correr('navSemana(1)');
  ok('en pantalla dice Semana 1, no 54', /📌 Semana 1 /.test(badge(ent)), badge(ent));
  const ctx = JSON.parse(ent.correr('JSON.stringify(_tareasCtx)'));
  ok('tareas: año 2027 y semana 1', ctx && ctx.anio === 2027 && ctx.semana === 1, ctx);
  const guardado = JSON.parse(ent.correr('JSON.stringify(_cache)'));

  // 2 · En enero el equipo ve justo lo que se publicó.
  for (const iso of ['2027-01-02T23:05:00Z', '2027-01-03T16:00:00Z', '2027-01-06T18:00:00Z', '2027-01-09T18:00:00Z']) {
    const e = abrir(iso, ASE);
    e.correr('mostrarHorarioEquipo(' + JSON.stringify({ equipo:EQUIPO, ...guardado }) + ')');
    const l = JSON.parse(e.correr('JSON.stringify(_diasActuales && _diasActuales[1])'));
    ok(iso + ' el equipo ve lo publicado', l && Object.values(l).every(v => v === 'descanso'), l);
    ok(iso + ' hoy sale en el panel', iso < '2027-01-03' || e.correr('!!hoyEnHorario_()') === true);
  }

  // 3 · La rotación de la primera semana de enero toma en cuenta la última de diciembre.
  const en = abrir('2027-01-04T18:00:00Z', GER);
  const H = { G1:'', sabado:{ apertura:['G1','A1'], cierre:['G2','A2'] }, domingo:{ apertura:['G1','A1'], cierre:['G2','A2'] } };
  const domingo = h => JSON.parse(en.correr(`JSON.stringify(generarSemana(_semana, ${JSON.stringify({ semana_53: h })}, {})[0])`));
  const a = domingo(H), b = domingo({ sabado:{ apertura:H.sabado.cierre, cierre:H.sabado.apertura }, domingo:{ apertura:H.domingo.cierre, cierre:H.domingo.apertura } });
  ok('quien cerró el domingo anterior ahora abre', a.G2 === 'apertura' && b.G1 === 'apertura', { a, b });

  // 4 · Nada del año pasado se cuela en el nuevo.
  const viejo = JSON.parse(en.correr(`(() => { _cache = { historial:{}, excepciones:{ semana_1:{ cierre_dia:{ '4':17 } } },
      semanas_guardadas:{ semana_1:{ dias: generarSemana(1, {}, {}) } } };
    return JSON.stringify([!!hoyEnHorario_(), cierresDe_(_semana)]); })()`));
  ok('una semana 1 vieja no aparece en enero', viejo[0] === false && !Object.keys(viejo[1]).length, viejo);

  // 5 · Al publicar en enero se borran las más viejas, nunca la actual ni las futuras.
  const claves = JSON.parse(await en.correr(`(async () => { const d = generarSemana(_semana, {}, {});
    _cache = { historial:{}, excepciones:{}, semanas_guardadas:{} };
    for (let n = _semana - 12; n <= _semana + 3; n++) _cache.semanas_guardadas['semana_' + n] = { dias:d };
    await guardarDiasSemana_(d, null, _semana); return JSON.stringify(Object.keys(_cache.semanas_guardadas)); })()`));
  ok('quedan 7 pasadas, la actual y 3 futuras', claves.length === 11 && claves[0] === 'semana_47' && claves[10] === 'semana_57', claves);

  // 6 · 2026 conserva su número, y hasta 2040 la pantalla dice el número ISO.
  const mal = JSON.parse(en.correr(`(() => { const m = [];
    for (let f = new Date(2025, 11, 28), n = 1; f.getFullYear() < 2041; f.setDate(f.getDate() + 7), n++) {
      const iso = semanaISO(new Date(f.getFullYear(), f.getMonth(), f.getDate() + 1));
      if (semanaCorrida_(f) !== n || numSem_(n) !== iso || domingoCorrido_(n).getTime() !== f.getTime() || (n <= 53 && iso !== n)) m.push(n); }
    return JSON.stringify(m); })()`));
  ok('numeración', mal.length === 0, mal);

  if (fallos.length) { console.log('horario cambio de año:\n  - ' + fallos.join('\n  - ')); process.exit(1); }
  console.log('horario cambio de año: lo publicado en diciembre se ve en enero como Semana 1, con rotación, avisos y tareas en su fecha, y nada del año pasado se cuela');
})().catch(e => { console.log('horario cambio de año: se cayó -> ' + (e && e.stack || e)); process.exit(1); });
