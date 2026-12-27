/* ============================================================
   Horario: Ley Silla calculada desde entrada y comida (sin empalmes)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Regla:
     - 10 min cada 2.5 h contadas desde la entrada del asesor.
     - La cuenta vuelve a empezar al inicio de su comida.
     - Si un descanso tocaría su comida (o no termina antes), se omite.
     - No se pone un descanso que empiece a menos de 30 min de la salida.
     - Máximo 3 descansos (ls1, ls2, ls3); solo asesores.
     - En horario especial, si coincidir deja la tienda sola, adelanta un
       descanso en pasos de 10 min (nunca atrasa).
     - Tabla, tarjeta, HOY aparte, botones, panel gerencia, avisos,
       calendario y Excel (oficial + Ley Silla real) deben coincidir.

   Datos inventados a propósito: este repo es público.
   ============================================================ */
'use strict';
process.env.TZ = 'America/Mexico_City';
const fs = require('fs'), path = require('path');
const ruta = process.env.HORARIO_HTML || path.join(__dirname, '..', 'horarios.html');
const html = fs.readFileSync(ruta, 'utf8');
const { crearEntorno } = require('./dom.js');

const SUPABASE_FALSO = { createClient: () => ({
  auth: { getSession: async () => ({ data:{ session:null } }), signOut: async () => ({}) },
  from: () => ({ select(){ return this; }, eq(){ return this; }, or(){ return this; },
                 order: async () => ({ data:[], error:null }),
                 maybeSingle: async () => ({ data:null }), upsert: async () => ({ error:null }) }),
  rpc: async (fn) => {
    if (fn === 'ley_silla_equipo') return { data:{ ok:true, marcas:[] }, error:null };
    if (fn === 'ley_silla_mias')   return { data:{ ok:true, marcas:[] }, error:null };
    if (fn === 'checadas_mias')    return { data:{ ok:true, checadas:[] }, error:null };
    if (fn === 'checadas_equipo')  return { data:{ ok:true, checadas:[], rechazos:[] }, error:null };
    if (fn === 'checador_qr_valido') return { data:{ ok:true, vigente:true, retirado:false }, error:null };
    if (fn === 'checador_qr_info') return { data:{ ok:true, version:1, creado:new Date().toISOString() }, error:null };
    return { data:null, error:null };
  } }) };

function equipoCon(nAs, { hOpen = 10, hClose = 21, gVac = false } = {}) {
  const NOMS = [
    { key:'A1', nombre:'CARO ASESORA',  cargo:'Asesor', emp:'900003', descFijo:3 },
    { key:'A2', nombre:'DANI ASESOR',   cargo:'Asesor', emp:'900004', descFijo:1 },
    { key:'A3', nombre:'ELENA ASESORA', cargo:'Asesor', emp:'900005', descFijo:2 },
    { key:'A4', nombre:'LUIS ASESOR',   cargo:'Asesor', emp:'900006', descFijo:4 },
  ];
  const gerentes = [
    { key:'G1', nombre:'ANA GERENTE', cargo:'Gerente de Tienda', emp:'900001', descFijo:5 },
    { key:'G2', nombre:'BENI SUBGER', cargo:'Subgerente',        emp:'900002', descFijo:4, vacante: gVac },
  ];
  return { horaApertura: hOpen, horaCierre: hClose, gerentes, asesores: NOMS.slice(0, nAs) };
}

const aMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const rango = s => {
  const m = /(\d{1,2}:\d{2})\s*(?:–|-|a)\s*(\d{1,2}:\d{2})/.exec(String(s || ''));
  return m ? [aMin(m[1]), aMin(m[2])] : null;
};

function mockExcelJS() {
  const hojas = {};
  class Worksheet {
    constructor(nombre) {
      this.nombre = nombre;
      this.celdas = {};
      this.filas = [];
      this.merges = [];
      this.columns = [];
      this._rows = {};
    }
    getColumn(n) { return { letter: String.fromCharCode(64 + n) }; }
    mergeCells(r) { this.merges.push(r); }
    getRow(n) { return this._rows[n] || (this._rows[n] = {}); }
    getCell(a, b) {
      const k = b !== undefined ? `${String.fromCharCode(64 + b)}${a}` : a;
      return this.celdas[k] || (this.celdas[k] = { value: null });
    }
    addRow(arr) { this.filas.push(arr); return {}; }
    addImage() { return 1; }
  }
  class Workbook {
    constructor() {
      this.xlsx = { writeBuffer: async () => new Uint8Array(0) };
    }
    addWorksheet(n) { const ws = new Worksheet(n); hojas[n] = ws; return ws; }
    addImage() { return 1; }
  }
  return { ExcelJS: { Workbook }, hojas };
}

const fallos = [];
const ok = (cond, msg) => { if (!cond) fallos.push(msg); };

function nuevoEntorno(extras = {}, ls = {}) {
  const ent = crearEntorno({ html, ruta:'/tablero-hes1217/horarios.html', ls,
    extras: Object.assign({ supabase: SUPABASE_FALSO }, extras) });
  if (ent.err) { console.log('horario silla comida: la página se cae al cargar -> ' + ent.err); process.exit(1); }
  return ent;
}

function validarInvariantesDia(etiqueta, ent, dias, comidas, leySilla, d, cierres, esEspecial) {
  const eq = ent.correr('EQUIPO');
  const ases = ent.correr('ASESORES');
  const gers = ent.correr('GERENTES');
  const dia = dias[d];

  // Gerentes nunca llevan Ley Silla
  for (const g of gers) {
    const inf = ent.correr(`infoTurno(${JSON.stringify(g)}, ${JSON.stringify(dia[g])}, ${d}, ${JSON.stringify(cierres)}, ${JSON.stringify(leySilla[d][g] || null)})`);
    ok(!inf.ls1 && !inf.ls2 && !inf.ls3, `${etiqueta} d=${d} gerente ${g} lleva Ley Silla: ${JSON.stringify([inf.ls1, inf.ls2, inf.ls3])}`);
  }

  const presentes = [];
  for (const p of gers.concat(ases)) {
    if (eq[p].vacante) continue;
    const t = dia[p];
    if (!t || ['descanso','vacante','ausente','permiso','capacitacion'].includes(t)) continue;
    const inf = ent.correr(`infoTurno(${JSON.stringify(p)}, ${JSON.stringify(t)}, ${d}, ${JSON.stringify(cierres)}, ${JSON.stringify(leySilla[d][p] || null)})`);
    const sh = rango(inf.label);
    const co = rango(comidas[d][p]);
    const ls = [inf.ls1, inf.ls2, inf.ls3].filter(Boolean).map(rango);
    presentes.push({ p, tipo: eq[p].tipo, sh, co, ls });
  }

  for (const x of presentes) {
    if (x.tipo !== 'as') continue;
    const [entM, salM] = x.sh;
    ok(x.ls.length <= 3, `${etiqueta} d=${d} ${x.p}: más de 3 descansos (${x.ls.length})`);

    for (let i = 0; i < x.ls.length; i++) {
      const [a, b] = x.ls[i];
      ok(b - a === 10, `${etiqueta} d=${d} ${x.p} ls${i+1}: duración ${b - a} != 10`);
      ok(a >= entM && b <= salM, `${etiqueta} d=${d} ${x.p} ls${i+1}: fuera de turno [${a},${b}] vs [${entM},${salM}]`);
      ok(a <= salM - 30, `${etiqueta} d=${d} ${x.p} ls${i+1}: a menos de 30 min de la salida (${a} vs ${salM})`);
      if (i > 0) ok(a >= x.ls[i - 1][1], `${etiqueta} d=${d} ${x.p}: ls${i} y ls${i+1} se empalman`);
      if (x.co) {
        const [c1, c2] = x.co;
        ok(!(a < c2 && b > c1), `${etiqueta} d=${d} ${x.p} ls${i+1}: se empalma con SU comida [${a},${b}] vs [${c1},${c2}]`);
      }
    }

    // Nunca más de 2.5 h (150 min) entre entrada, descanso o salida a comer y el siguiente evento
    const eventos = [entM, ...x.ls.map(r => r[0])];
    if (x.co && x.co[0] > entM && x.co[0] < salM) eventos.push(x.co[0]);
    eventos.sort((a, b) => a - b);
    for (let i = 0; i < eventos.length - 1; i++) {
      const brecha = eventos[i + 1] - eventos[i];
      ok(brecha <= 150, `${etiqueta} d=${d} ${x.p}: brecha de ${brecha} min (>150) entre ${eventos[i]} y ${eventos[i + 1]}`);
    }
  }

  // En día especial, si hay >= 2 personas en tienda a la hora de un descanso, revisar que no quede vacío cuando era evitable
  if (esEspecial) {
    for (const x of presentes) {
      if (x.tipo !== 'as') continue;
      for (const [a, b] of x.ls) {
        const disponibles = presentes.filter(o => o.p !== x.p && a >= o.sh[0] && b <= o.sh[1]);
        if (!disponibles.length) continue;
        const algunoSinComer = disponibles.some(o => !(o.co && a < o.co[1] && b > o.co[0]));
        if (!algunoSinComer) continue;
        const enPiso = disponibles.some(o =>
          !(o.co && a < o.co[1] && b > o.co[0]) &&
          !o.ls.some(([la, lb]) => a < lb && b > la));
        ok(enPiso, `${etiqueta} d=${d} ${x.p}: descanso [${a},${b}] dejó la tienda sola habiendo otro sin comer`);
      }
    }
  }
}

(async () => {
  const ent = nuevoEntorno();
  const R = c => ent.correr(c);
  R('aplicarEquipo(' + JSON.stringify(equipoCon(2)) + ');');

  // ── 1 · Ejemplos obligatorios de Ángel y casos borde ──
  const lsDe = (turno, d, cierres, com) =>
    R(`infoTurno('A1', ${JSON.stringify(turno)}, ${d}, ${JSON.stringify(cierres)}, ${JSON.stringify(com)})`);

  // Ejemplo textual de Ángel: entra 10:00, come 13:00 → 12:30, 15:30 y 18:00
  const ej1 = lsDe('apertura_10', 2, {}, 'Com. 13:00 a 14:00');
  ok(ej1.ls1 === '12:30 a 12:40' && ej1.ls2 === '15:30 a 15:40' && ej1.ls3 === '18:00 a 18:10',
     'ejemplo Ángel (10–19, come 13:00): ' + JSON.stringify([ej1.ls1, ej1.ls2, ej1.ls3]));

  // Turno 12:30–21:00, come 14:00 → 16:30 y 19:00
  const ej2 = lsDe('cierre', 2, {}, 'Com. 14:00 a 15:00');
  ok(ej2.ls1 === '16:30 a 16:40' && ej2.ls2 === '19:00 a 19:10' && ej2.ls3 === '',
     'ejemplo 12:30–21:00, come 14:00: ' + JSON.stringify([ej2.ls1, ej2.ls2, ej2.ls3]));

  // Turno 13:30–22:00, come 16:00 → 18:30 y 21:00
  const ej3 = lsDe('cierre', 5, { '5': 22 }, 'Com. 16:00 a 17:00');
  ok(ej3.ls1 === '18:30 a 18:40' && ej3.ls2 === '21:00 a 21:10' && ej3.ls3 === '',
     'ejemplo 13:30–22:00, come 16:00: ' + JSON.stringify([ej3.ls1, ej3.ls2, ej3.ls3]));

  // Turno 11:00–20:00, come 14:00 → 13:30, 16:30 y 19:00
  const ej4 = lsDe('apertura', 2, {}, 'Com. 14:00 a 15:00');
  ok(ej4.ls1 === '13:30 a 13:40' && ej4.ls2 === '16:30 a 16:40' && ej4.ls3 === '19:00 a 19:10',
     'ejemplo 11:00–20:00, come 14:00: ' + JSON.stringify([ej4.ls1, ej4.ls2, ej4.ls3]));

  // Sin comida asignada: solo desde entrada (11:00–20:00 → 13:30, 16:00, 18:30)
  const sinCom = lsDe('apertura', 2, {}, '');
  ok(sinCom.ls1 === '13:30 a 13:40' && sinCom.ls2 === '16:00 a 16:10' && sinCom.ls3 === '18:30 a 18:40',
     'sin comida (11–20): ' + JSON.stringify([sinCom.ls1, sinCom.ls2, sinCom.ls3]));

  // Comida antes o igual a la entrada (cierre 23:00 entra 14:30, comida 14:00): solo desde entrada → 17:00, 19:30, 22:00
  const comAntes = lsDe('cierre', 5, { '5': 23 }, 'Com. 14:00 a 15:00');
  ok(comAntes.ls1 === '17:00 a 17:10' && comAntes.ls2 === '19:30 a 19:40' && comAntes.ls3 === '22:00 a 22:10',
     'comida antes de entrada (14:30–23:00, come 14:00): ' + JSON.stringify([comAntes.ls1, comAntes.ls2, comAntes.ls3]));

  // Permiso, capacitación, descanso, vacante y gerencia: sin Ley Silla
  for (const t of ['descanso', 'vacante', 'ausente', 'permiso', 'capacitacion']) {
    const inf = lsDe(t, 2, {}, 'Com. 14:00 a 15:00');
    ok(!inf.ls1 && !inf.ls2 && !inf.ls3, `${t} no debe llevar Ley Silla: ${JSON.stringify(inf)}`);
  }
  const infGer = R(`infoTurno('G1', 'apertura', 2, {}, 'Com. 13:00 a 14:00')`);
  ok(!infGer.ls1 && !infGer.ls2 && !infGer.ls3, 'gerente no debe llevar Ley Silla');

  // ── 2 · Combinaciones: 2, 3 y 4 asesores × cierres 21, 22 y 23 × días especiales ──
  const escenariosCierre = [
    ['normal-21', {}],
    ['cierre-22', { '0':22, '1':22, '2':22, '3':22, '4':22, '5':22, '6':22 }],
    ['cierre-23', { '0':23, '1':23, '2':23, '3':23, '4':23, '5':23, '6':23 }],
    ['especiales', {
      '0': { abre: 10, cierra: 18 },
      '1': { abre: 10, cierra: 16 },
      '2': { abre: 10, cierra: 15 },
      '3': { abre: 12, cierra: 18 },
      '4': { abre: 9,  cierra: 21 },
      '5': { abre: 9,  cierra: 22 },
      '6': { abre: 10, cierra: 14 },
    }],
  ];

  for (const nAs of [2, 3, 4]) {
    R('aplicarEquipo(' + JSON.stringify(equipoCon(nAs)) + ');');
    for (const [nomEsc, cierres] of escenariosCierre) {
      const dias = R(`generarSemana(40, {}, {})`);
      // También probar con un asesor en apertura_10 el miércoles
      dias[3].A1 = 'apertura_10';
      const comidas = R(`calcularComidas(${JSON.stringify(dias)}, ${JSON.stringify(cierres)})`);
      const leySilla = R(`typeof calcularLeySilla === 'function' ? calcularLeySilla(${JSON.stringify(dias)}, ${JSON.stringify(comidas)}, ${JSON.stringify(cierres)}) : new Array(7).fill({})`);
      for (let d = 0; d < 7; d++) {
        validarInvariantesDia(`1217/${nAs}as/${nomEsc}`, ent, dias, comidas, leySilla, d, cierres, nomEsc === 'especiales');
      }
    }
  }

  // Caso extremo en jornada corta: 2 asesores y 1 gerente en vacante, ambos entran 10:00–17:00
  {
    R('aplicarEquipo(' + JSON.stringify(equipoCon(2, { gVac: true })) + ');');
    const cierres = { '2': { abre: 10, cierra: 17 } };
    const dias = new Array(7).fill(null).map(() => ({ G1: 'descanso', G2: 'vacante', A1: 'apertura', A2: 'cierre' }));
    const comidas = R(`calcularComidas(${JSON.stringify(dias)}, ${JSON.stringify(cierres)})`);
    const leySilla = R(`typeof calcularLeySilla === 'function' ? calcularLeySilla(${JSON.stringify(dias)}, ${JSON.stringify(comidas)}, ${JSON.stringify(cierres)}) : new Array(7).fill({})`);
    validarInvariantesDia('1217/corta-solo-2as', ent, dias, comidas, leySilla, 2, cierres, true);
    ok(leySilla[2].A1 && leySilla[2].A2 && leySilla[2].A1.ls1 !== leySilla[2].A2.ls1,
       'con solo 2 asesores en jornada corta sus primeros descansos no deben coincidir: ' + JSON.stringify([leySilla[2].A1, leySilla[2].A2]));
  }

  // ── 3 · Comidas de días normales NO cambian ──
  {
    R('aplicarEquipo(' + JSON.stringify(equipoCon(3)) + ');');
    const dias = new Array(7).fill(null).map(() => ({ G1:'apertura', G2:'cierre', A1:'apertura_10', A2:'apertura', A3:'cierre' }));
    const comidas = R(`calcularComidas(${JSON.stringify(dias)}, {})`);
    // Orden por entrada (10: G1 ger, A1 as; 11: A2; 12.5: G2 ger, A3 as) → 13, 14, 15, 16, 17
    ok(comidas[0].G1 === 'Com. 13:00 a 14:00' && comidas[0].A1 === 'Com. 14:00 a 15:00'
       && comidas[0].A2 === 'Com. 15:00 a 16:00' && comidas[0].G2 === 'Com. 16:00 a 17:00'
       && comidas[0].A3 === 'Com. 17:00 a 18:00',
       'comidas normales cambiaron: ' + JSON.stringify(comidas[0]));
  }

  // ── 3b · Nadie come antes de cumplir 1 h de haber entrado (26-dic-2026) ──
  // Con cierre 22 o 23, y con el compensado de gerencia que entra 14:30, la
  // comida caía antes de la entrada o recién llegados.
  for (const [base, cierra] of [[21, 21], [21, 22], [21, 23], [22, 22], [23, 23]]) {
    R('aplicarEquipo(' + JSON.stringify(equipoCon(2, { hClose: base })) + ');');
    const cierres = base === cierra ? {} : Object.fromEntries([0,1,2,3,4,5,6].map(d => [d, cierra]));
    const et = '1217/base' + base + '/cierra' + cierra, arg = ', ' + JSON.stringify(cierres);
    const casos = [
      { G1:'apertura', G2:'cierre',   A1:'cierre', A2:'cierre' },
      { G1:'apertura', G2:'descanso', A1:'cierre', A2:'cierre' },
      { G1:'apertura', G2:'cierre',   A1:'cierre', A2:'descanso' },
      { G1:'doble',    G2:'descanso', A1:'cierre', A2:'descanso' },
      { G1:'comp_apertura', G2:'comp_cierre', A1:'cierre',   A2:'descanso' },
      { G1:'comp_apertura', G2:'comp_cierre', A1:'descanso', A2:'descanso' },
    ];
    for (const dia of casos) {
      const co = R('calcularComidas(' + JSON.stringify(new Array(7).fill(dia)) + arg + ')')[0];
      const gente = Object.keys(dia).filter(p => dia[p] !== 'descanso').map(p => ({ p, co: rango(co[p]),
        sh: rango(R('infoTurno(' + JSON.stringify(p) + ', ' + JSON.stringify(dia[p]) + ', 0' + arg + ')').label) }));
      const txt = et + ' ' + JSON.stringify(dia) + ' → ' + JSON.stringify(co);
      for (const g of gente) {
        ok(!!g.co && g.co[0] >= g.sh[0] + 60 && g.co[1] <= g.sh[1], 'comida de ' + g.p + ' fuera de lugar: ' + txt);
      }
      ok(new Set(gente.map(g => g.co && g.co[0])).size === gente.length, 'dos comen a la misma hora: ' + txt);
      // Con el cierre recorrido, quien abre espera a que llegue alguien para irse a comer.
      if (base !== cierra && gente.length > 1 && /^(apertura|doble)$/.test(dia.G1)) {
        const g1 = gente.find(g => g.p === 'G1');
        ok(gente.some(o => o.p !== 'G1' && o.sh[0] <= g1.co[0]), 'quien abre come con la tienda sola: ' + txt);
      }
    }
  }

  // ── 4 · Consistencia entre TODAS las vistas (con caso de 3 descansos!) ──
  // Día con A1 en apertura_10 (10–19) y comida 13:00 → ls1=12:30, ls2=15:30, ls3=18:00
  {
    const reloj = new Date('2026-12-19T18:00:00-06:00').getTime();   // sábado 6 p. m. → HOY aparte
    class RelojDate extends Date {
      constructor(...a) { a.length ? super(...a) : super(reloj); }
      static now() { return reloj; }
    }
    const { ExcelJS, hojas } = mockExcelJS();
    const TOKEN = 'S' + 'e'.repeat(64);
    const STORE = JSON.stringify({ store_id:'1217', nombre:'Angelopolis', gas_token:TOKEN,
      vence: new Date(reloj + 3600000).toISOString() });
    const eV = nuevoEntorno({ Date: RelojDate, ExcelJS },
      { hes1217_store: STORE, hes1217_qr: JSON.stringify({ c: 'a1'.repeat(16), t: reloj }) });
    const RV = c => eV.correr(c);
    const eq2 = equipoCon(2);
    // Hacemos que el sábado (d=6) G1 descanse, G2 descanse? No, G1 cierre (12:30) y A1 apertura_10 (10:00), A2 cierre (12:30)
    // → A1 entra primero (10:00), come 13:00 → 12:30, 15:30, 18:00 (TRES descansos!)
    const semHoy = RV(`semanaCorrida_(domingoDeSemanaDe(new Date()))`);
    const dias = new Array(7).fill(null).map(() => ({ G1:'cierre', G2:'descanso', A1:'apertura_10', A2:'cierre' }));
    RV('aplicarEquipo(' + JSON.stringify(eq2) + ');');
    RV(`_cache = { historial:{}, excepciones:{}, semanas_guardadas: {
      ['semana_' + ${semHoy}]: { dias: ${JSON.stringify(dias)}, cierre: {} },
      ['semana_' + (${semHoy} + 1)]: { dias: ${JSON.stringify(dias)}, cierre: {} }
    } };`);
    RV(`_diasActuales = ${JSON.stringify(dias)}; _cierreActual = {};`);

    // A · Vista de asesor (tabla, tarjeta, HOY aparte, botones de marcar, calendario)
    RV(`fijarSesion({ store_id:"1217", nombre:"Angelopolis" }, { empno:"900003", puesto:"Asesor" });`);
    RV(`_semana = ${semHoy} + 1; _domingo = domingoCorrido_(_semana);
        _ls.cargado = true; _ls.mias = {};
        _ch.cargado = true; _ch.fecha = fechaLocal_(new Date()); _ch.mias = {}; _ch.qrRevisado = '${'a1'.repeat(16)}'; _ch.qrVigente = true;
        renderTabla(_semana, _domingo, _diasActuales, calcularComidas(_diasActuales));`);

    const tabla = eV.htmlDe('cuerpo');
    const movil = eV.htmlDe('vista-movil');
    ok(/Ley Silla — Desc\.3/.test(tabla), 'tabla: falta la fila «Ley Silla — Desc.3»');
    for (const h of ['12:30 a 12:40', '15:30 a 15:40', '18:00 a 18:10']) {
      ok(tabla.includes(h), `tabla: falta ${h}`);
      ok(movil.includes(h), `tarjeta celular: falta ${h}`);
    }
    // HOY aparte + botones para los 3 descansos
    ok(/HOY<small>/.test(movil), 'HOY aparte no salió el sábado a las 6 p. m.');
    ok(/lsMarcar\(1,'salgo'/.test(movil) && /lsMarcar\(2,'salgo'/.test(movil) && /lsMarcar\(3,'salgo'/.test(movil),
       'botones de marcar: deben salir los 3 periodos (1, 2 y 3)');
    // Calendario (.ics y enlaces Google)
    const evCal = RV(`eventosCalendario_('A1', _diasActuales, calcularComidas(_diasActuales), _domingo)`);
    const ls3Cal = evCal.filter(e => e.tipo === 'ls3' && e.d === 6);
    ok(ls3Cal.length === 1 && ls3Cal[0].r[0][0] === 18 && ls3Cal[0].r[0][1] === 0,
       'calendario: falta evento ls3 a las 18:00 -> ' + JSON.stringify(ls3Cal));
    const ics = RV(`icsSemana_('A1', eventosCalendario_('A1', _diasActuales, calcularComidas(_diasActuales), _domingo))`);
    ok(/SUMMARY:Ley Silla 3/.test(ics), 'calendario .ics: falta Ley Silla 3');
    ok(/🪑 LS 3/.test(movil), 'calendario Google: falta botón 🪑 LS 3');

    // B · Vista de gerencia (avisos push, panel «Ley Silla de hoy», Excel oficial + hoja Ley Silla real)
    RV(`fijarSesion({ store_id:"1217", nombre:"Angelopolis" }, { puedeEditar:true });`);
    const av = RV(`filasAvisosSemana_(_diasActuales, domingoCorrido_(${semHoy}), {})`).filas;
    const avA1Sab = av.filter(f => f.empno === '900003' && f.fecha === '2026-12-19' && /^ls/.test(f.tipo))
                      .sort((a, b) => a.tipo.localeCompare(b.tipo));
    ok(avA1Sab.length === 3 && avA1Sab[0].tipo === 'ls1' && avA1Sab[0].hora === '12:30'
       && avA1Sab[1].tipo === 'ls2' && avA1Sab[1].hora === '15:30'
       && avA1Sab[2].tipo === 'ls3' && avA1Sab[2].hora === '18:00',
       'avisos push: deben salir ls1 12:30, ls2 15:30 y ls3 18:00 -> ' + JSON.stringify(avA1Sab));

    await RV(`renderPanelLs_(true)`);
    const panelLs = eV.htmlDe('panel-ls');
    ok(/LS 1 · plan 12:30/.test(panelLs) && /LS 2 · plan 15:30/.test(panelLs) && /LS 3 · plan 18:00/.test(panelLs),
       'panel gerencia Ley Silla de hoy: faltan los 3 descansos -> ' + panelLs.slice(0, 600));
    ok(/lsAbrirCaptura\('900003\|3'\)/.test(panelLs), 'panel gerencia: falta botón de captura para periodo 3');

    await RV(`exportarExcel()`);
    const wsOf = Object.values(hojas).find(w => /^HES /.test(w.nombre));
    const wsReal = hojas['Ley Silla real'];
    ok(!!wsOf && !!wsReal, 'Excel: faltan hojas oficial o Ley Silla real');
    if (wsOf) {
      const vals = Object.values(wsOf.celdas).map(c => c.value);
      ok(vals.includes('LEY SILLA -3er. Periodo de  descanso '),
         'Excel oficial: falta renglón «LEY SILLA -3er. Periodo de  descanso »');
      // Encontrar la fila de A1 y revisar que sus 3 filas de Ley Silla traen 12:30, 15:30 y 18:00 el domingo (cols D/E)
      const filaA1 = Object.keys(wsOf.celdas).find(k => /^C\d+$/.test(k) && wsOf.celdas[k].value === 'CARO ASESORA');
      ok(!!filaA1, 'Excel oficial: no encontré fila de CARO ASESORA');
      if (filaA1) {
        const r0 = Number(filaA1.slice(1));
        ok(wsOf.celdas[`D${r0+2}`]?.value === '12:30' && wsOf.celdas[`E${r0+2}`]?.value === '12:40'
           && wsOf.celdas[`D${r0+3}`]?.value === '15:30' && wsOf.celdas[`E${r0+3}`]?.value === '15:40'
           && wsOf.celdas[`D${r0+4}`]?.value === '18:00' && wsOf.celdas[`E${r0+4}`]?.value === '18:10',
           'Excel oficial: horas de Ley Silla de A1 no cuadran -> '
           + JSON.stringify([wsOf.celdas[`D${r0+2}`]?.value, wsOf.celdas[`D${r0+3}`]?.value, wsOf.celdas[`D${r0+4}`]?.value]));
      }
    }
    if (wsReal) {
      const deA1 = wsReal.filas.filter(f => f[2] === 'CARO ASESORA' && f[3] === 3);
      ok(deA1.length === 7 && deA1[0][4] === '18:00',
         'Excel hoja Ley Silla real: falta periodo 3 a las 18:00 -> ' + JSON.stringify(deA1.slice(0, 2)));
    }
  }

  if (fallos.length) {
    console.log('horario silla comida (1217): ' + fallos.length + ' fallo(s)');
    fallos.slice(0, 20).forEach(f => console.log('   · ' + f));
    process.exit(1);
  }
  console.log('horario silla comida (1217): regla 2.5 h + comida, 2/3/4 asesores, cierres 21/22/23, especiales y todas las vistas coinciden');
})().catch(e => { console.log('horario silla comida (1217): se cayó -> ' + ((e && e.stack) || e)); process.exit(1); });
