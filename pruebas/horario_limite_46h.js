/* Tope de 46 h semanales para asesores desde 2027 (27-dic-2026).
   Mantiene la rotación (quién abre y quién cierra cada día no cambia) y compensa
   el excedente en bloques de 30 min: salir 30 min antes en apertura (11:00–19:30)
   o entrar 30 min después en cierre (13:00–21:00).
   Nombres inventados a propósito: este repo es público. */
'use strict';
process.env.TZ = 'America/Mexico_City';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(process.env.HORARIO_HTML || path.join(__dirname, '..', 'horarios.html'), 'utf8');
const { crearEntorno } = require('./dom.js');

const EQUIPO_2 = {
  horaApertura: 10, horaCierre: 21, rotacion: 'diaria',
  gerentes: [
    { key: 'G1', nombre: 'ANA GERENTE', cargo: 'Gerente de Tienda', emp: '900001', descFijo: 5 },
    { key: 'G2', nombre: 'BENI SUBGER', cargo: 'Subgerente',        emp: '900002', descFijo: 1 },
  ],
  asesores: [
    { key: 'A1', nombre: 'CARO ASESORA', cargo: 'Asesor', emp: '900003', descFijo: 3 },
    { key: 'A2', nombre: 'DANI ASESOR',  cargo: 'Asesor', emp: '900004', descFijo: 4 },
  ],
};

const EQUIPO_3 = {
  ...EQUIPO_2,
  asesores: [
    ...EQUIPO_2.asesores,
    { key: 'A3', nombre: 'ELENA ASESORA', cargo: 'Asesor', emp: '900005', descFijo: 2 },
  ],
};

const reloj = { t: new Date('2027-01-04T18:00:00Z').getTime() };
class RelojDate extends Date {
  constructor(...a) { a.length ? super(...a) : super(reloj.t); }
  static now() { return reloj.t; }
}

const SUPABASE_FALSO = {
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: null } }), signOut: async () => ({}) },
    from: () => ({
      select() { return this; }, eq() { return this; }, or() { return this; }, order() { return this; },
      maybeSingle: async () => ({ data: null }),
      upsert: async () => ({ error: null }),
      then(res) { return Promise.resolve({ data: [], error: null }).then(res); },
    }),
    rpc: async (fn) => ({ data: fn === 'avisos_semana_guardar' ? { ok: true } : [] }),
  }),
};

const fallos = [];
const ok = (t, c, extra) => {
  if (!c) fallos.push(t + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : ''));
};

function abrir(iso, equipo = EQUIPO_2, sesion = { puedeEditar: true }) {
  reloj.t = new Date(iso).getTime();
  const ent = crearEntorno({ html, ruta: '/tablero-hes1217/horarios.html', extras: { supabase: SUPABASE_FALSO, Date: RelojDate } });
  if (ent.err) throw new Error('la página se cae al cargar: ' + ent.err);
  ent.correr('aplicarEquipo(' + JSON.stringify(equipo) + ');fijarSesion({ store_id:"1217", nombre:"A" }, ' + JSON.stringify(sesion) + ');');
  return ent;
}

(async () => {
  // 1 · 2026 (Semana 53: 27-dic-2026) no aplica el tope de 46 h.
  const e26 = abrir('2026-12-28T18:00:00Z');
  const r26 = JSON.parse(e26.correr(`(() => {
    const d = generarSemana(53, {}, {});
    const c = calcularComidas(d, {});
    return JSON.stringify({
      tope: topeHorasAsesor_(53),
      h1: horasSemanaPersona_(d, c, {}, 'A1', {}),
      h2: horasSemanaPersona_(d, c, {}, 'A2', {}),
      comps: d.map(x => x.A1).filter(t => String(t).startsWith('comp_')),
    });
  })()`));
  ok('2026 no tiene tope de 46 h', r26.tope === null && r26.h1 === 46.5 && r26.h2 === 46 && r26.comps.length === 0, r26);

  // 2 · Semana 1 de 2027 (semana 54: 3-ene-2027): ambos <= 46 h y rotación intacta.
  const e27 = abrir('2027-01-04T18:00:00Z');
  const r27 = JSON.parse(e27.correr(`(() => {
    const d53 = generarSemana(53, {}, {});
    const d54 = generarSemana(54, {}, {});
    const c54 = calcularComidas(d54, {});
    const h1 = horasSemanaPersona_(d54, c54, {}, 'A1', {});
    const h2 = horasSemanaPersona_(d54, c54, {}, 'A2', {});
    const rol = t => ['apertura','apertura_10','comp_apertura','comp_apertura_10'].includes(t) ? 'A'
                   : ['cierre','comp_cierre'].includes(t) ? 'C' : t;
    const mismaRot = [0,1,2,3,4,5,6].every(d => rol(d53[d].A1) === rol(d54[d].A1) && rol(d53[d].A2) === rol(d54[d].A2));
    const diasCompA1 = [0,1,2,3,4,5,6].filter(d => d54[d].A1 === 'comp_apertura');
    const infComp = infoTurno('A1', 'comp_apertura', diasCompA1[0], {}, c54[diasCompA1[0]].A1);
    return JSON.stringify({ h1, h2, mismaRot, diasCompA1, label: infComp.label, cls: infComp.cls, ls1: infComp.ls1, ls2: infComp.ls2, ls3: infComp.ls3 });
  })()`));
  ok('2027: ambos asesores quedan en <= 46 h', r27.h1 === 46 && r27.h2 === 46, r27);
  ok('2027: rotación de apertura/cierre intacta', r27.mismaRot === true, r27);
  ok('2027: compensa entre semana (no Sáb/Dom) con 11:00–19:30',
    r27.diasCompA1.length === 1 && r27.diasCompA1[0] >= 1 && r27.diasCompA1[0] <= 5 && r27.label === 'APERTURA 11:00–19:30' && r27.cls === 'comp', r27);
  ok('2027: Ley Silla calcula descansos válidos sobre 11:00–19:30', !!(r27.ls1 && r27.ls2), r27);

  // 3 · Con 3 asesores (donde varios caen con 4+ aperturas = 47 h) y con solicitudes apertura_10, nadie rebasa 46 h.
  const e3 = abrir('2027-01-04T18:00:00Z', EQUIPO_3);
  const r3 = JSON.parse(e3.correr(`(() => {
    const exc = { semana_54: { turno_especial: { A1: { '1':'apertura', '2':'apertura', '4':'apertura', '5':'apertura' } } } };
    const d = generarSemana(54, {}, exc);
    const c = calcularComidas(d, {});
    const hrs = ASESORES.map(a => horasSemanaPersona_(d, c, {}, a, exc.semana_54.turno_especial));
    const tareas = repartirTareas(d, 54);
    const avDias = [0,1,2,3,4,5,6].flatMap(dia => revisarDia_(d, dia));
    const cal = eventosCalendario_('A1', d, c, domingoCorrido_(54));
    const av = filasAvisosSemana_(d, domingoCorrido_(54), {});
    return JSON.stringify({ hrs, tieneComp10: d.some(x => x.A1 === 'comp_apertura_10'), avDias, nTareas: tareas.length, calTurnos: cal.filter(x => x.tipo === 'turno').length, avFilas: av.filas.length });
  })()`));
  ok('3 asesores + solicitudes: nadie rebasa 46 h', r3.hrs.every(h => h <= 46), r3);
  ok('comp_apertura_10 se usa cuando el excedente viene de apertura_10', r3.tieneComp10 === true, r3);
  ok('sin alertas de cobertura ni fallos en tareas/calendario/avisos', r3.avDias.length === 0 && r3.nTareas > 0 && r3.calTurnos === 6 && r3.avFilas > 0, r3);

  // 4 · Jornada corta no se recorta y las horas se cuentan con la duración real del día.
  const eCorta = abrir('2027-01-04T18:00:00Z');
  const rCorta = JSON.parse(eCorta.correr(`(() => {
    const exc = { semana_54: { apertura_dia: { '2': 10 }, cierre_dia: { '2': 18 } } };
    const ci = horasSemana_(exc.semana_54.cierre_dia, exc.semana_54.apertura_dia);
    const d = generarSemana(54, {}, exc);
    const c = calcularComidas(d, ci);
    return JSON.stringify({
      h1: horasSemanaPersona_(d, c, ci, 'A1', {}),
      h2: horasSemanaPersona_(d, c, ci, 'A2', {}),
      marA1: d[2].A1,
    });
  })()`));
  ok('jornada corta: A1 queda en 45.5 h sin compensación innecesaria', rCorta.h1 === 45.5 && rCorta.marA1 === 'apertura', rCorta);

  // 5 · Modo cambios manuales: ofrece comp_apertura y comp_cierre, avisa si pasa de 46 h, y permite compensar en cierre (13:00–21:00).
  const eMan = abrir('2027-01-04T18:00:00Z');
  let popActual = null;
  const origGetById = eMan.caja.document.getElementById;
  eMan.caja.document.body.appendChild = node => {
    if (node && node.id === 'pop-dia') {
      popActual = node;
      node.remove = () => { popActual = null; };
    }
  };
  eMan.caja.document.getElementById = id => (id === 'pop-dia' ? popActual : origGetById(id));
  eMan.caja.document.querySelector = sel => (sel === '#pop-dia .pop-caja' ? popActual : null);

  eMan.correr(`_cache = { historial:{}, excepciones:{}, semanas_guardadas:{} }; _semana = 54; _domingo = domingoCorrido_(54); renderSemana(); toggleModoCambios(true);`);
  const diaComp = eMan.correr(`[0,1,2,3,4,5,6].find(d => _diasActuales[d].A1 === 'comp_apertura')`);
  eMan.correr(`abrirCambioDia('A1', ${diaComp});`);
  const popTxt = popActual?.innerHTML || '';
  ok('menú de Cambiar días ofrece 11:00–19:30 y 13:00–21:00',
    popTxt.includes('APERTURA 11:00–19:30') && popTxt.includes('CIERRE 13:00–21:00'), popTxt.slice(0, 300));

  // Subir esa apertura compensada a apertura normal → 46.5 h → debe avisar y marcar exceso en badge.
  await eMan.correr(`aplicarCambioDia([{ d: ${diaComp}, p: 'A1', a: 'apertura' }])`);
  const avisoExceso = popActual?.innerHTML || '';
  const tablaHtml = eMan.el('cuerpo')?.innerHTML || '';
  ok('editar a mano arriba de 46 h muestra aviso rojo con Deshacer',
    avisoExceso.includes('46.5 h') && avisoExceso.includes('máximo 46 h') && avisoExceso.includes('Deshacer'), avisoExceso);
  ok('tabla muestra badge de horas en exceso', tablaHtml.includes('46.5 h ⚠ máx 46 h'), tablaHtml.slice(0, 400));

  // Compensar entrando 30 min tarde en un cierre (comp_cierre = 13:00–21:00) → 46 h exactas y sin aviso.
  const diaCierre = eMan.correr(`[0,1,2,3,4,5,6].find(d => _diasActuales[d].A1 === 'cierre')`);
  await eMan.correr(`aplicarCambioDia([{ d: ${diaCierre}, p: 'A1', a: 'comp_cierre' }])`);
  const postComp = JSON.parse(eMan.correr(`(() => {
    const c = calcularComidas(_diasActuales, _cierreActual);
    return JSON.stringify({
      hrs: horasSemanaPersona_(_diasActuales, c, _cierreActual, 'A1', _espActual),
      popAbierto: !!document.getElementById('pop-dia'),
      tablaTiene46: (document.getElementById('cuerpo')?.innerHTML || '').includes('46 h'),
      tablaSinAlerta: !(document.getElementById('cuerpo')?.innerHTML || '').includes('hrs-exceso'),
      labelCierre: infoTurno('A1', 'comp_cierre', ${diaCierre}).label,
    });
  })()`));
  ok('compensar 30 min en cierre (13:00–21:00) deja 46 h exactas sin aviso',
    postComp.hrs === 46 && !postComp.popAbierto && postComp.tablaTiene46 && postComp.tablaSinAlerta && postComp.labelCierre === 'CIERRE 13:00–21:00', postComp);

  // 6 · Guardar historial preserva apertura/cierre para la rotación de la semana siguiente aunque haya compensación en fin de semana.
  const rotSig = JSON.parse(await eMan.correr(`(async () => {
    const d = generarSemana(54, {}, {});
    d[0].A1 = 'comp_apertura';
    d[6].A1 = 'comp_cierre';
    await guardarDiasSemana_(d, null, 54);
    const h = _cache.historial.semana_54;
    return JSON.stringify({ domAp: h.domingo.apertura.includes('A1'), sabCi: h.sabado.cierre.includes('A1') });
  })()`));
  ok('historial guarda comp_apertura como apertura y comp_cierre como cierre', rotSig.domAp && rotSig.sabCi, rotSig);

  if (fallos.length) {
    console.log('horario limite 46h:\n  - ' + fallos.join('\n  - '));
    process.exit(1);
  }
  console.log('horario limite 46h: en 2027+ los asesores no rebasan 46 h manteniendo rotación (compensación 30 min en apertura o cierre), 2026 intacto y aviso en cambios manuales');
})().catch(e => { console.log('horario limite 46h: se cayó -> ' + (e && e.stack || e)); process.exit(1); });
