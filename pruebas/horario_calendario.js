/* ============================================================
   Horario: «Pasar a mi calendario» (11-dic-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   El asesor manda SU semana publicada a su calendario: turno, comida y Ley
   Silla. Lo que se exige:
     1. Sale solo en la semana PUBLICADA; un borrador no va a ningún calendario.
     2. Lleva turno, comida y las dos Ley Silla del asesor, con las MISMAS horas
        que su tarjeta (las del .ics y las de los enlaces de Google).
     3. Nunca el nombre ni el número de un compañero.
     4. Descanso no es evento.
     5. Quien no se reconoce (sin número) no recibe bloque.
   ============================================================ */
'use strict';
process.env.TZ = 'America/Mexico_City';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'horarios.html'), 'utf8');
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
const ent = crearEntorno({ html, ruta:'/tablero-hes1217/horarios.html', extras:{ supabase: SUPABASE_FALSO } });
if(ent.err){ console.log('horario calendario: la página se cae al cargar -> ' + ent.err); process.exit(1); }

const pintar = (publicada, empno) => {
  ent.correr('aplicarEquipo(' + JSON.stringify(EQUIPO) + ');');
  ent.correr(`fijarSesion({ store_id:"1217", nombre:"A" }, ${empno ? `{ empno:"${empno}", puesto:"Asesor" }` : 'null'});`);
  ent.correr(`_dPrueba = generarSemana(_semana, null, null);
    _cache = { historial:{}, excepciones:{}, semanas_guardadas: ${publicada ? '{ ["semana_" + _semana]: { dias: _dPrueba, cierre: {} } }' : '{}'} };
    renderTabla(_semana, _domingo, _dPrueba, calcularComidas(_dPrueba));`);
  return ent.htmlDe('vista-movil');
};
ent.correr('var _dPrueba;');

try{
  // 1. Borrador: sin bloque.
  if(/Pasar a mi calendario/.test(pintar(false, '900003')))
    fallos.push('una semana SIN publicar ofrece mandarse al calendario');

  // 2. Publicada: bloque con enlaces.
  const movil = pintar(true, '900003');
  if(!/Pasar a mi calendario/.test(movil)) fallos.push('la semana publicada no ofrece el calendario');

  const ev = ent.correr('eventosCalendario_("A1", _dPrueba, calcularComidas(_dPrueba), _domingo)');
  const ics = ent.correr('icsSemana_("A1", eventosCalendario_("A1", _dPrueba, calcularComidas(_dPrueba), _domingo))');
  const com = ent.correr('calcularComidas(_dPrueba)');
  let diasTrabajo = 0;
  for(let d = 0; d < 7; d++){
    const turno = ent.correr(`_dPrueba[${d}].A1`);
    const inf = ent.correr(`infoTurno("A1", _dPrueba[${d}].A1, ${d}, _cierreActual, ${JSON.stringify(com[d].A1 || '')})`);
    const delDia = ev.filter(e => e.d === d);
    if(turno === 'descanso'){
      if(delDia.length) fallos.push(`día ${d}: el descanso trae ${delDia.length} evento(s)`);
      continue;
    }
    diasTrabajo++;
    const esperados = ['comida', 'turno', ...(inf.ls1 ? ['ls1'] : []), ...(inf.ls2 ? ['ls2'] : []), ...(inf.ls3 ? ['ls3'] : [])].sort().join(',');
    const tipos = delDia.map(e => e.tipo).sort().join(',');
    if(tipos !== esperados) fallos.push(`día ${d} (${turno}): eventos «${tipos}», se esperaba «${esperados}»`);
    const hhmm = hm => String(hm[0]).padStart(2,'0') + ':' + String(hm[1]).padStart(2,'0');
    const de = t => delDia.find(e => e.tipo === t);
    const chk = (t, texto) => { const e = de(t); if(!e) return;
      const esperado = (texto.match(/\d{2}:\d{2}/g) || []).slice(0, 2).join('-');
      const dado = hhmm(e.r[0]) + '-' + hhmm(e.r[1]);
      if(esperado !== dado) fallos.push(`día ${d} ${t}: tarjeta ${esperado}, calendario ${dado}`); };
    chk('turno', inf.label); chk('comida', com[d].A1 || ''); chk('ls1', inf.ls1); chk('ls2', inf.ls2); chk('ls3', inf.ls3);
  }
  if(!diasTrabajo) fallos.push('la semana de prueba no tiene días de trabajo: la prueba no probó nada');
  const vevents = (ics.match(/BEGIN:VEVENT/g) || []).length;
  if(vevents !== ev.length) fallos.push(`el .ics trae ${vevents} eventos y deberían ser ${ev.length}`);
  if(!/Ley Silla 1/.test(ics) || !/Ley Silla 2/.test(ics)) fallos.push('el .ics no trae la Ley Silla');
  if(!/DTSTART;TZID=America\/Mexico_City:\d{8}T\d{6}/.test(ics)) fallos.push('el .ics no fija la zona de la tienda');
  const alarmas = (ics.match(/TRIGGER:-PT3H/g) || []).length;
  if(alarmas !== ev.filter(e => e.tipo === 'turno').length) fallos.push(`el .ics trae ${alarmas} alarmas de 3 h y debería una por turno`);

  // 3. Nada de compañeros (ni del propio número) en lo que sale de la página.
  const bloque = movil.slice(movil.indexOf('cal-det'));
  for(const s of ['ANA GERENTE','BENI SUBGER','DANI ASESOR','900001','900002','900004','900003','CARO ASESORA'])
    if(ics.includes(s) || bloque.includes(s)) fallos.push(`«${s}» aparece en lo que se manda al calendario`);
  const enlaces = (bloque.match(/calendar\.google\.com\/calendar\/render\?action=TEMPLATE/g) || []).length;
  if(enlaces !== ev.length) fallos.push(`hay ${enlaces} enlaces de Google y ${ev.length} eventos`);

  // El asesor lo tiene en SU tarjeta, no repetido arriba.
  if(/Pasar a mi calendario/.test(ent.htmlDe('cal-propio'))) fallos.push('el asesor ve el bloque dos veces (tarjeta y arriba)');

  // 5. Sin número que lo reconozca: sin bloque.
  if(/Pasar a mi calendario/.test(pintar(true, null) + ent.htmlDe('cal-propio'))) fallos.push('quien no se reconoce recibe el bloque de calendario');

  // 6. Gerencia (11-dic-2026: «a mí no me aparece el botón»). En modo gerente
  //    `_empno` queda vacío: con PIN se le reconoce por `_empnoPin`; por correo no hay número.
  const gerente = (pin) => {
    ent.correr('aplicarEquipo(' + JSON.stringify(EQUIPO) + ');');
    ent.correr(`fijarSesion({ store_id:"1217", nombre:"A" }, { puedeEditar:true }); _empnoPin = ${pin ? `"${pin}"` : 'null'};`);
    ent.correr(`_dPrueba = generarSemana(_semana, null, null);
      _cache = { historial:{}, excepciones:{}, semanas_guardadas: { ["semana_" + _semana]: { dias: _dPrueba, cierre: {} } } };
      renderTabla(_semana, _domingo, _dPrueba, calcularComidas(_dPrueba));`);
    return ent.htmlDe('cal-propio');
  };
  const gPin = gerente('900001');
  if(!/Pasar a mi calendario/.test(gPin)) fallos.push('el gerente con PIN no ve su bloque de calendario');
  const evG = ent.correr('eventosCalendario_("G1", _dPrueba, calcularComidas(_dPrueba), _domingo)');
  if(!evG.length) fallos.push('el gerente no tiene eventos que mandar');
  if(evG.some(e => /^ls/.test(e.tipo))) fallos.push('al gerente le salen Ley Silla que no tiene');
  for(const s of ['BENI SUBGER','CARO ASESORA','DANI ASESOR'])
    if(gPin.includes(s)) fallos.push(`el bloque del gerente nombra a «${s}»`);
  if(/Pasar a mi calendario/.test(gerente(null))) fallos.push('el gerente por correo (sin número) recibe bloque de calendario');
  ent.correr('_empnoPin = null;');

  // 7. Aviso push de ENTRADA (11-dic-2026: «3 horas antes»). La lista que la app
  //    manda al servidor lleva la entrada de cada día trabajado = la hora de la etiqueta.
  const av = ent.correr('filasAvisosSemana_(_dPrueba, _domingo, {})').filas;
  const fechaDe = d => ent.correr(`(() => { const f = new Date(_domingo); f.setDate(f.getDate() + ${d}); return fechaLocal_(f); })()`);
  for(const key of ['G1','G2','A1','A2']){
    const emp = EQUIPO.gerentes.concat(EQUIPO.asesores).find(x => x.key === key).emp;
    for(let d = 0; d < 7; d++){
      const turno = ent.correr(`_dPrueba[${d}].${key}`);
      const lab = ent.correr(`infoTurno("${key}", _dPrueba[${d}].${key}, ${d}).label`) || '';
      const esperada = (lab.match(/\d{2}:\d{2}/) || [])[0] || null;
      const fila = av.find(f => f.empno === emp && f.tipo === 'entrada' && f.fecha === fechaDe(d));
      if(esperada && (!fila || fila.hora !== esperada))
        fallos.push(`${key} día ${d} (${turno}): entrada ${esperada}, aviso ${fila ? fila.hora : 'NINGUNO'}`);
      if(!esperada && fila) fallos.push(`${key} día ${d} (${turno}): sin hora de entrada y aun así lleva aviso`);
    }
  }
  if(!av.some(f => f.tipo === 'entrada')) fallos.push('la lista de avisos no trae ninguna entrada');

  // El SQL: 3 h, mensaje, y que no se pegue sobre algo que no conoce.
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase_avisos_entrada.sql'), 'utf8');
  for(const [que, re] of [['3 horas', /WHEN 'entrada' THEN interval '3 hours'/],
                          ['el tipo en la tabla', /CHECK \(tipo IN \('comida','ls1','ls2','entrada'\)\)/],
                          ['el tipo en el guardado', /x\.tipo IN \('comida','ls1','ls2','entrada'\)/],
                          ['el freno si la función no es la esperada', /no dice lo que esperaba/]])
    if(!re.test(sql)) fallos.push('supabase_avisos_entrada.sql no tiene ' + que);
  // Y que lo que busca exista tal cual en la definición original (si no, el freno saltaría siempre).
  const fase2 = fs.readFileSync(path.join(__dirname, '..', 'supabase_avisos_horario_fase2.sql'), 'utf8');
  for(const t of ["x.tipo IN ('comida','ls1','ls2')", "CASE a.tipo WHEN 'comida' THEN interval '10 minutes'", 'v_msg := CASE r.tipo'])
    if(!fase2.includes(t)) fallos.push('la definición original ya no dice «' + t + '»: el SQL de entrada no encontraría qué cambiar');
}catch(e){ fallos.push('se cae -> ' + (e && e.message)); }

if(fallos.length){
  console.log('horario calendario: ' + fallos.length + ' fallo(s)');
  fallos.forEach(f => console.log('   · ' + f));
  process.exit(1);
}
console.log('horario calendario: solo lo publicado, turno + comida + 2 Ley Silla con las horas de la tarjeta, sin compañeros; gerencia con PIN; aviso de entrada 3 h antes en la lista');
