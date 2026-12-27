/* ============================================================
   Horario: cierre por día (22:00 algunos días)
   ============================================================
   Corre en cada commit desde `verificar.py`. 9-dic-2026.

   La tienda cerraba siempre a la misma hora (Admin → Equipo). Desde hoy
   algunos días cierran más tarde, y gerencia hace el doble de 10 a 10. Se
   exige que:
     1. ese día el doble diga 10:00–22:00 y el cierre 13:30–22:00, y la Ley
        Silla del cierre se recorra 1 h; los demás días no cambian;
     2. «Próx. semana» guarde `cierre_dia` sin colarlo en `turno_especial`
        (los dos selectores viven en la misma pantalla);
     3. al publicar se congele en la semana guardada, y un cambio posterior a
        la configuración NO mueva la semana ya publicada;
     4. los avisos push salgan con las horas del cierre tarde;
     5. el encabezado de la tabla diga «cierra 22:00» ese día.
   ============================================================ */
'use strict';
process.env.TZ = 'America/Mexico_City';
const fs = require('fs'), path = require('path');
const ruta = process.env.HORARIO_HTML || path.join(__dirname, '..', 'horarios.html');
const html = fs.readFileSync(ruta, 'utf8');
const { crearEntorno } = require('./dom.js');

const EQUIPO = {
  horaApertura: 10, horaCierre: 21,
  gerentes: [
    { key:'G1', nombre:'ANA GERENTE', cargo:'Gerente de Tienda', emp:'900001', descFijo:5 },
    { key:'G2', nombre:'BENI SUBGER', cargo:'Subgerente',        emp:'900002', descFijo:4 }
  ],
  asesores: [
    { key:'A1', nombre:'CARO ASESORA', cargo:'Asesor', emp:'900003', descFijo:3 },
    { key:'A2', nombre:'DANI ASESOR',  cargo:'Asesor', emp:'900004', descFijo:1 }
  ]
};
const SUPABASE_FALSO = { createClient: () => ({
  auth: { getSession: async () => ({ data:{ session:null } }), signOut: async () => ({}) },
  from: () => ({ select(){ return this; }, eq(){ return this; }, maybeSingle: async () => ({ data:null }),
                 upsert: async () => ({ error:null }) }),
  rpc: async () => ({ data:null }) }) };

const fallos = [];
const ok = (cond, msg) => { if (!cond) fallos.push(msg); };

(async () => {
  const ent = crearEntorno({ html, ruta:'/tablero-hes1217/horarios.html', extras:{ supabase: SUPABASE_FALSO } });
  if (ent.err) { console.log('horario cierre por día: la página se cae al cargar -> ' + ent.err); process.exit(1); }
  const R = c => ent.correr(c);
  R('aplicarEquipo(' + JSON.stringify(EQUIPO) + ');');
  R('guardarConfig = async () => {}; sincronizarAvisos_ = () => {};');

  // ── 1 · turnos del día que cierra a las 22:00 (viernes = 5) ──
  const label = (p, t, d, c) => R(`infoTurno(${JSON.stringify(p)}, ${JSON.stringify(t)}, ${d}, ${JSON.stringify(c)})`);
  const C = { '5': 22 };
  ok(label('G2','doble',5,C).label === 'TURNO DOBLE 10:00–22:00', 'doble del viernes: ' + label('G2','doble',5,C).label);
  ok(label('G2','cierre',5,C).label === 'CIERRE 13:30–22:00',     'cierre ger del viernes: ' + label('G2','cierre',5,C).label);
  ok(label('A1','cierre',5,C).label === 'CIERRE 13:30–22:00',     'cierre asesor del viernes: ' + label('A1','cierre',5,C).label);
  ok(label('A1','cierre',5,C).ls1 === '16:00 a 16:10',            'Ley Silla 1 del cierre tarde: ' + label('A1','cierre',5,C).ls1);
  ok(label('A1','cierre',5,C).ls2 === '18:30 a 18:40',            'Ley Silla 2 del cierre tarde: ' + label('A1','cierre',5,C).ls2);
  ok(label('A1','cierre',5,C).ls3 === '21:00 a 21:10',            'Ley Silla 3 del cierre tarde: ' + label('A1','cierre',5,C).ls3);
  ok(label('A1','apertura',5,C).label === 'APERTURA 11:00–20:00', 'la apertura no se mueve: ' + label('A1','apertura',5,C).label);
  ok(label('G2','doble',4,C).label === 'TURNO DOBLE 10:00–21:00', 'el jueves sigue a las 21:00: ' + label('G2','doble',4,C).label);
  ok(label('A1','cierre',4,C).ls1 === '15:00 a 15:10',            'Ley Silla del jueves cambió: ' + label('A1','cierre',4,C).ls1);
  ok(label('G2','doble',5,{}).label === 'TURNO DOBLE 10:00–21:00', 'sin dato el viernes debe cerrar a las 21:00');

  // ── 2 · el formulario guarda cierre_dia aparte ──
  R(`_base = { semana: _semana }; _semProxOffset = 1; _datosAdmin = { historial:{}, excepciones:{} };
     renderFormProxima();`);
  const area = ent.htmlDe('admin-proxima-area');
  const selsCierre = area.match(/<select class="[^"]*cierre-dia-sel[^"]*"/g) || [];
  ok(selsCierre.length === 7, 'Próx. semana debe tener 7 selectores de cierre y tiene ' + selsCierre.length);
  // Leer el formulario toma TODO `.esp-sel` como solicitud especial: el de cierre no puede llevar esa clase.
  ok(!selsCierre.some(s => /\besp-sel\b/.test(s)), 'el selector de cierre lleva la clase esp-sel y se leería como solicitud especial');
  ok(/<option value="22">22:00<\/option>/.test(area), 'falta la opción 22:00');
  // El DOM de prueba no arma elementos desde innerHTML: se le dan los 7 selectores con el viernes en 22.
  R(`document.querySelectorAll = sel => sel === '.cierre-dia-sel'
       ? [0,1,2,3,4,5,6].map(d => ({ value: d === 5 ? '22' : '21', dataset: { dia: String(d) } })) : [];`);
  const leido = R(`JSON.stringify(leerFormProxima())`);
  R(`document.querySelectorAll = () => [];`);
  const datos = JSON.parse(leido).data;
  ok(JSON.stringify(datos.cierre_dia) === '{"5":22}', 'cierre_dia leído: ' + JSON.stringify(datos.cierre_dia));
  ok(!Object.keys(datos.turno_especial || {}).length, 'el cierre se coló en turno_especial: ' + JSON.stringify(datos.turno_especial));

  // ── 3 · al publicar se congela; cambiar la configuración después no la mueve ──
  await R(`(async () => {
    const sem = _semana + 1;
    _cache = { historial:{}, excepciones:{ ['semana_' + sem]: { cierre_dia: { '5': 22 } } }, semanas_guardadas:{} };
    const dias = generarSemana(sem, {}, _cache.excepciones);
    await guardarDiasSemana_(dias, null, sem);
    _cache.excepciones['semana_' + sem].cierre_dia = { '5': 23 };
    await guardarDiasSemana_(dias, null, sem);   // como «Guardar semana» o un cambio de día
  })()`);
  const cong = R(`JSON.stringify(_cache.semanas_guardadas['semana_' + (_semana + 1)].cierre)`);
  ok(cong === '{"5":22}', 'cierre congelado en la semana publicada: ' + cong);
  ok(R(`JSON.stringify(cierresDe_(_semana + 1))`) === '{"5":22}', 'cierresDe_ no lee lo publicado');

  // ── 4 · avisos push con la hora recorrida ──
  const filas = JSON.parse(R(`(() => { const g = _cache.semanas_guardadas['semana_' + (_semana + 1)];
    return JSON.stringify(filasAvisosSemana_(g.dias, new Date(2026, 11, 13), g.cierre).filas); })()`));
  const dias = JSON.parse(R(`JSON.stringify(_cache.semanas_guardadas['semana_' + (_semana + 1)].dias[5])`));
  const quienCierra = ['A1','A2'].find(p => dias[p] === 'cierre');
  ok(!!quienCierra, 'el viernes no salió ningún asesor de cierre: ' + JSON.stringify(dias));
  if (quienCierra) {
    const emp = EQUIPO.asesores.find(a => a.key === quienCierra).emp;
    const ls = filas.filter(f => f.fecha === '2026-12-18' && f.empno === emp && f.tipo === 'ls1');
    ok(ls.length === 1 && ls[0].hora === '17:30', 'aviso de Ley Silla del viernes: ' + JSON.stringify(ls));
  }

  // ── 4b · doble por operación: gerencia 10–22 aunque la pareja trabaje ──
  // G1 descansa el viernes (5) y G2 el jueves (4): el miércoles (3) trabajan los dos.
  const dob = JSON.parse(R(`(() => {
    const sem = _semana + 2;
    const exc = { ['semana_' + sem]: { cierre_dia: { '3': 22 }, turno_especial: { G1: { '3': 'doble' }, A1: { '2': 'doble' } } } };
    const sinEsp = generarSemana(sem, {}, { ['semana_' + sem]: { cierre_dia: { '3': 22 } } });
    const dias = generarSemana(sem, {}, exc);
    return JSON.stringify({ dias, sinEsp, lbl: infoTurno('G1', dias[3].G1, 3, { '3': 22 }).label });
  })()`));
  ok(dob.dias[3].G1 === 'doble', 'G1 pidió doble el miércoles y salió ' + dob.dias[3].G1);
  ok(dob.lbl === 'TURNO DOBLE 10:00–22:00', 'doble por operación con cierre 22: ' + dob.lbl);
  ok(['apertura','cierre'].includes(dob.dias[3].G2), 'la pareja debe conservar su turno y salió ' + dob.dias[3].G2);
  const comps = d => [0,1,2,3,4,5,6].flatMap(i => ['G1','G2'].filter(g => /^comp_/.test(d[i][g])).map(g => g + '@' + i)).join(',');
  ok(comps(dob.dias) === comps(dob.sinEsp), 'el doble por operación movió compensaciones: ' + comps(dob.sinEsp) + ' → ' + comps(dob.dias));
  ok(dob.dias[2].A1 !== 'doble', 'un asesor no puede salir en doble');
  const filaAs = area.split('<tr>').find(t => /CARO/.test(t)) || '';
  const filaGer = area.split('<tr>').find(t => /ANA GERENTE/.test(t)) || '';
  ok(/value="doble"/.test(filaGer), 'la gerente no tiene la opción Doble');
  ok(!/value="doble"/.test(filaAs), 'el asesor tiene la opción Doble');

  // ── 5 · encabezado de la tabla ──
  R(`fijarSesion({ store_id:"1217", nombre:"A" }, { empno:"900001", puesto:"Gerente de Tienda" });`);
  R(`_semana = _semana + 1; _domingo = new Date(2026, 11, 13);
     _cierreActual = cierresDe_(_semana);
     const _g = _cache.semanas_guardadas['semana_' + _semana];
     renderTabla(_semana, _domingo, _g.dias, calcularComidas(_g.dias));`);
  const f5 = R(`document.getElementById('f5').textContent`), f4 = R(`document.getElementById('f4').textContent`);
  ok(/cierra 22:00/.test(f5), 'encabezado del viernes: «' + f5 + '»');
  ok(!/cierra/.test(f4), 'encabezado del jueves: «' + f4 + '»');

  if (fallos.length) {
    console.log('horario cierre por día: ' + fallos.length + ' fallo(s)');
    fallos.forEach(f => console.log('   · ' + f));
    process.exit(1);
  }
  console.log('horario cierre por día: doble 10–22, cierre 13:30–22, Ley Silla recorrida, congelado al publicar, avisos y encabezado bien');
})().catch(e => { console.log('horario cierre por día: se cayó -> ' + (e && e.stack || e)); process.exit(1); });
