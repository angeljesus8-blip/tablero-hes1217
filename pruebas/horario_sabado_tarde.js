/* ============================================================
   Horario: el sábado después de las 5 p. m. HOY sigue a la vista
   ============================================================
   19-dic-2026. Corre en cada commit desde `verificar.py`.
   Desde esa hora el equipo ve la semana siguiente, y con la tarjeta de hoy se
   iban los botones de Ley Silla, comida y salida. Se exige: HOY aparte hasta
   medianoche, esté o no publicada la semana siguiente; una sola vez; que marque
   de verdad; y nada de eso en otro momento ni a quien no le toca.
   Datos de mentira: este repo es público.
   ============================================================ */
'use strict';
process.env.TZ = 'America/Mexico_City';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'horarios.html'), 'utf8');
const { crearEntorno } = require('./dom.js');

const reloj = { t: 0 };
class RelojDate extends Date {
  constructor(...a) { a.length ? super(...a) : super(reloj.t); }
  static now() { return reloj.t; }
}
const en = iso => { reloj.t = new Date(iso + '-06:00').getTime(); };
const QR = 'a1'.repeat(16);
const EQUIPO = { horaApertura: 10, horaCierre: 21,
  gerentes: [{ key:'G1', nombre:'ANA GERENTE', cargo:'Gerente de Tienda', emp:'900001', descFijo:5 }],
  asesores: [{ key:'A1', nombre:'CARO ASESORA', cargo:'Asesor', emp:'900003', descFijo:3 },
             { key:'A2', nombre:'DANI ASESOR', cargo:'Asesor', emp:'900004', descFijo:1 }] };
const fallos = [];
const ok = (t, c, extra) => { if (!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };
const espera = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const veces = (s, re) => (s.match(re) || []).length;

async function abrir(iso, { siguiente = true, estaSem = true, turno = 'cierre', empno = '900003', escaneo = true } = {}) {
  en(iso);
  const rpcs = [], srv = { ls: [], ch: [{ tipo:'entrada', hora:new RelojDate().toISOString() }], datos: null };
  const ahora = () => new Date(reloj.t).toISOString();
  const r = {
    ley_silla_mias: () => ({ ok:true, marcas: srv.ls }),
    checadas_mias: () => ({ ok:true, checadas: srv.ch }),
    checador_qr_valido: () => ({ ok:true, vigente:true, retirado:false }),
    ley_silla_marcar_qr: a => ({ ok:true, periodo:a.p_periodo, salida: ahora(), regreso: a.p_accion === 'regreso' ? ahora() : null }),
    checada_marcar: a => ({ ok:true, tipo:a.p_tipo, hora: ahora() }),
    horario_equipo: () => srv.datos,
  };
  const supa = { createClient: () => ({
    auth: { getSession: async () => ({ data:{ session:null } }), signOut: async () => ({}) },
    from: () => ({ select(){ return this; }, eq(){ return this; }, or(){ return this; }, order: async () => ({ data:[], error:null }),
                   maybeSingle: async () => ({ data:null }), upsert: async () => ({ error:null }) }),
    rpc: async (fn, args) => { rpcs.push({ fn, args }); return { data: r[fn] ? r[fn](args) : null, error:null }; } }) };
  const ls = { hes1217_role:'asesor', hes1217_store: JSON.stringify({ store_id:'1217', nombre:'A', gas_token:'S' + 'e'.repeat(64),
    vence: new Date(reloj.t + 36e5 * 6).toISOString() }) };
  const ent = crearEntorno({ html, ruta:'/tablero-hes1217/horarios.html', ls, extras:{ supabase: supa, Date: RelojDate } });
  if (ent.err) throw new Error('la página se cae al cargar: ' + ent.err);
  ent.caja.setTimeout = (f, ms) => { if (ms >= 1000) return 1; if (typeof f === 'function') f(); return 0; };
  const escanear = () => { ent.LS.hes1217_qr = JSON.stringify({ c: QR, t: reloj.t }); };
  if (escaneo) escanear();
  ent.correr(`aplicarEquipo(${JSON.stringify(EQUIPO)});
    fijarSesion({ store_id:"1217", nombre:"A" }, { empno:"${empno}", puesto:"Asesor" });`);
  srv.datos = ent.correr(`(function(){
    const n = semanaCorrida_(domingoDeSemanaDe(new Date())), sg = {};
    const a = generarSemana(n, null, null); a[6].A1 = ${JSON.stringify(turno)};
    const b = generarSemana(n + 1, null, null); b[6].A1 = 'descanso';
    if (${estaSem}) sg['semana_' + n] = { dias:a, cierre:{} };
    if (${siguiente}) sg['semana_' + (n + 1)] = { dias:b, cierre:{} };
    return { equipo:${JSON.stringify(EQUIPO)}, historial:{}, semanas_guardadas:sg,
             excepciones:{ ['semana_' + n]: { turno_especial:{ A1:{ 6:{ entrada:'12:00', salida:'19:00' } } } } } };
  })()`);
  ent.correr('mostrarHorarioEquipo(' + JSON.stringify(srv.datos) + ')');
  await espera();
  return { ent, rpcs, srv, escanear, v: () => ent.htmlDe('vista-movil') };
}
const APARTE = /HOY<small>/g, SALGO = /lsMarcar\(\d,'salgo'/g, REGRESO = /lsMarcar\(\d,'regreso'/g;

(async () => {
  for (const siguiente of [true, false]) {
    const n = siguiente ? 'siguiente publicada' : 'siguiente SIN publicar';
    const p = await abrir('2026-12-19T17:05:00', { siguiente });
    ok(n + ' · sale HOY una vez', veces(p.v(), APARTE) === 1, p.v().slice(0, 300));
    ok(n + ' · es el sábado 19', /SÁB<b>19</.test(p.v()));
    ok(n + ' · con los dos descansos', veces(p.v(), SALGO) === 2, veces(p.v(), SALGO));
    ok(n + ' · con comida y salida', /data-ch="sale_comida"/.test(p.v()) && /data-ch="salida"/.test(p.v()));
    ok(n + ' · la semana que sigue ' + (siguiente ? 'también sale' : 'no se inventa'), /TU SEMANA/.test(p.v()) === siguiente);
    // Salir y regresar de Ley Silla, cada marca con su escaneo.
    await p.ent.correr("lsMarcar(2,'salgo',null)"); await espera();
    ok(n + ' · la salida se ve y gasta el escaneo', /Ley Silla 2: saliste 17:05/.test(p.v()) && !REGRESO.test(p.v()));
    REGRESO.lastIndex = 0;
    en('2026-12-19T17:15:00'); p.escanear(); p.ent.correr('repintarCh_()'); await espera();
    ok(n + ' · al volver a escanear sale «Ya regresé»', veces(p.v(), REGRESO) === 1);
    await p.ent.correr("lsMarcar(2,'regreso',null)"); await espera();
    ok(n + ' · el regreso queda', /✓ Ley Silla 2:/.test(p.v()));
    // Salida de tienda: doble toque.
    p.escanear(); p.ent.correr('repintarCh_()'); await espera();
    p.ent.correr("chTocar('salida')"); ok(n + ' · el primer toque arma', /Toca otra vez/.test(p.v()));
    p.ent.correr("chTocar('salida')"); await espera();
    ok(n + ' · la salida de tienda se checa', p.rpcs.some(x => x.fn === 'checada_marcar' && x.args.p_tipo === 'salida') && /Día cerrado/.test(p.v()));
  }
  { // Pantalla abierta que cruza las 5 y luego la medianoche.
    for (const siguiente of [true, false]) {
      const p = await abrir('2026-12-19T16:59:00', { siguiente });
      ok('4:59 · la tarjeta de siempre, sin HOY aparte', veces(p.v(), APARTE) === 0 && veces(p.v(), SALGO) === 2);
      en('2026-12-19T17:00:05'); p.escanear(); await p.ent.correr('latidoEquipo_()'); await espera();
      ok('cruza las 5 · HOY aparte y botones sin repetir', veces(p.v(), APARTE) === 1 && veces(p.v(), SALGO) === 2, veces(p.v(), SALGO));
      en('2026-12-19T23:59:00'); p.ent.correr('repintarCh_()');
      ok('11:59 p. m. · sigue', veces(p.v(), APARTE) === 1);
      en('2026-12-20T00:02:00'); await p.ent.correr('latidoEquipo_()'); await espera();
      ok('domingo · ya no sale aparte', veces(p.v(), APARTE) === 0);
    }
  }
  { const p = await abrir('2026-12-19T18:00:00', { escaneo:false });
    ok('sin escaneo · HOY sin botones y pide el QR', veces(p.v(), APARTE) === 1 && !/lsMarcar\(|data-ch=/.test(p.v()) && /escanea el QR/.test(p.v())); }
  { const p = await abrir('2026-12-19T18:00:00', { turno:'descanso' });
    ok('descansa hoy · sin botones', !/lsMarcar\(|data-ch=/.test(p.v())); }
  { const p = await abrir('2026-12-19T18:00:00', { estaSem:false });
    ok('semana en curso sin publicar · no se inventa HOY', veces(p.v(), APARTE) === 0); }
  { const p = await abrir('2026-12-19T18:00:00', { turno:'capacitacion' });
    ok('capacitación · con las horas de ESTA semana', /CAPACITACIÓN 12:00–19:00/.test(p.v()), p.v().slice(0, 500)); }
  { const p = await abrir('2026-12-19T18:00:00', { empno:'999999' });
    ok('número sin ficha · sin HOY', veces(p.v(), APARTE) === 0); }
  { const p = await abrir('2026-12-26T18:00:00');
    ok('fin de año · también sale', veces(p.v(), APARTE) === 1 && veces(p.v(), SALGO) === 2); }

  if (fallos.length) { console.log('FALLAS en horario_sabado_tarde.js:\n  - ' + fallos.join('\n  - ')); process.exit(1); }
  console.log('horario sábado tarde: HOY sigue a la vista hasta medianoche, con Ley Silla, comida y salida, esté o no publicada la semana siguiente');
})().catch(e => { console.log('FALLA horario_sabado_tarde.js: ' + (e && e.stack || e)); process.exit(1); });
