/* ============================================================
   Horario: checadas con el QR del checador (11-dic-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Regla de gerencia: «las checadas no se corrigen, son a la hora que las
   registran y listo». Bajo el reloj checador de la empresa va un QR impreso;
   se checa en el reloj y se escanea el QR para registrar aquí lo mismo
   (entrada, comida, regreso, salida y la Ley Silla). Lo que se exige:
     1. El semáforo compara contra lo planeado: a tiempo, tarde, sin checar,
        comida larga, salida temprano; un día futuro es pendiente.
     2. Abrir la página desde el QR guarda el escaneo y BORRA el código de la
        dirección.
     3. Sin escaneo vigente (o con uno de más de 10 min) NO hay botones: ni de
        checadas ni de Ley Silla. Con un QR que el servidor dice retirado,
        tampoco, y se explica.
     4. Botones solo en la tarjeta PROPIA, solo HOY, solo con la semana
        PUBLICADA y solo si ese día hay turno con horas.
     5. Un toque arma el botón; el segundo checa. Al servidor va el código del
        QR y NUNCA un número de empleado. Un escaneo = una checada.
     6. La Ley Silla va por ley_silla_marcar_qr, nunca por la directa.
     7. Gerencia con PIN también checa; su panel de checadas es de solo
        lectura y enseña los intentos con un QR retirado.
     8. Gerencia genera el QR: si ya hay uno pegado pide dos toques; la hoja
        trae el QR, el logo y la dirección del horario con el código.
     9. (12-dic-2026) La cámara del teléfono abre el NAVEGADOR, no la app
        instalada. Por eso funcionan los dos caminos:
          · lector DENTRO de la app: lee el QR, ignora uno ajeno, guarda el
            escaneo y apaga la cámara; con BarcodeDetector o con jsqr.js;
          · el navegador sin sesión manda al PIN (una vez por escaneo) y el
            menú, ya dentro, regresa a checar (una vez por escaneo).
        Y jsqr.js lee de verdad el QR que dibuja qrcode.js.
   Datos de mentira: este repo es público.
   ============================================================ */
'use strict';
process.env.TZ = 'America/Mexico_City';
/* Estas pruebas usan la hora real. El sábado desde las 5 p. m. la app ya enseña
   la semana siguiente (eso lo cubre horario_sabado_tarde.js) y aquí fallaba todo:
   ese rato se corre con el reloj un día atrás, para no frenar una publicación. */
if (new Date().getDay() === 6 && new Date().getHours() >= 17) {
  const Real = Date;
  global.Date = class extends Real {
    constructor(...a) { a.length ? super(...a) : super(Real.now() - 864e5); }
    static now() { return Real.now() - 864e5; }
  };
}
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'horarios.html'), 'utf8');
const { crearEntorno } = require('./dom.js');
const qrcodeLib = require(path.join(__dirname, '..', 'qrcode.js'));

const TOKEN = 'S' + 'e'.repeat(64);
const QR = 'a1'.repeat(16);
const STORE = JSON.stringify({ store_id:'1217', nombre:'Angelopolis', gas_token:TOKEN, vence:new Date(Date.now() + 3600000).toISOString() });
const EQUIPO = {
  horaApertura: 10, horaCierre: 21,
  gerentes: [ { key:'G1', nombre:'ANA GERENTE', cargo:'Gerente de Tienda', emp:'900001', descFijo:5 } ],
  asesores: [ { key:'A1', nombre:'CARO ASESORA', cargo:'Asesor', emp:'900003', descFijo:3 },
              { key:'A2', nombre:'DANI ASESOR',  cargo:'Asesor', emp:'900004', descFijo:1 } ]
};

const fallos = [];
const ok = (t, c, extra) => { if (!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };
const espera = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };

function entorno(respuestas, { hash = '', ls = {} } = {}) {
  const rpcs = [], historial = [];
  const supa = { createClient: () => ({
    auth: { getSession: async () => ({ data:{ session:null } }), signOut: async () => ({}) },
    from: () => ({ select(){ return this; }, eq(){ return this; }, or(){ return this; }, order: async () => ({ data:[], error:null }),
                   maybeSingle: async () => ({ data:null }), upsert: async () => ({ error:null }) }),
    rpc: async (fn, args) => { rpcs.push({ fn, args }); return (respuestas[fn] || (() => ({ data:null, error:null })))(args); }
  })};
  const ent = crearEntorno({ html, ruta:'/tablero-hes1217/horarios.html',
    ls: Object.assign({ hes1217_store: STORE, hes1217_role:'asesor' }, ls),
    extras:{ supabase: supa,
      location:{ href:'https://x.test/tablero-hes1217/horarios.html' + hash, origin:'https://x.test', search:'', hash,
                 pathname:'/tablero-hes1217/horarios.html', replace(){}, reload(){}, assign(){} },
      history:{ replaceState: (a, b, url) => historial.push(url), pushState(){}, back(){} } } });
  if (ent.err) { console.log('horario checadas: la página se cae al cargar -> ' + ent.err); process.exit(1); }
  ent.correr('var _dPrueba;');
  /* dom.js corre cada setTimeout en el acto; aquí los largos (el botón armado
     se desarma a los 5 s) no se disparan, o el segundo toque nunca llegaría. */
  ent.caja.setTimeout = (f, ms) => { if (ms >= 1000) return 1; if (typeof f === 'function') f(); return 0; };
  ent.caja.qrcode = qrcodeLib;
  return { ent, rpcs, historial };
}
// Pinta la semana en curso; `hoyTurno` fuerza el turno de A1 y G1 hoy.
// Dani (A2) descansa los lunes: ese día se le pone cierre, o la prueba falla cada lunes (28-dic-2026).
function pintar(ent, { publicada = true, empno = '900003', gerente = false, hoyTurno = 'apertura' } = {}) {
  ent.correr('aplicarEquipo(' + JSON.stringify(EQUIPO) + ');');
  ent.correr(gerente ? `fijarSesion({ store_id:"1217", nombre:"A" }, { puedeEditar:true }); _empnoPin = "900001";`
                     : `fijarSesion({ store_id:"1217", nombre:"A" }, { empno:"${empno}", puesto:"Asesor" }); _empnoPin = null;`);
  ent.correr(`_dPrueba = generarSemana(_semana, null, null);
    _dPrueba[new Date().getDay()].A1 = ${JSON.stringify(hoyTurno)};
    if (_dPrueba[new Date().getDay()].A2 === 'descanso') _dPrueba[new Date().getDay()].A2 = 'cierre';
    _dPrueba[new Date().getDay()].G1 = ${JSON.stringify(hoyTurno)};
    _cache = { historial:{}, excepciones:{}, semanas_guardadas: ${publicada ? '{ ["semana_" + _semana]: { dias: _dPrueba, cierre: {} } }' : '{}'} };
    renderTabla(_semana, _domingo, _dPrueba, calcularComidas(_dPrueba));`);
  ent.correr('cargarLsMias_()');   // la pantalla la pide al arrancar
}
const reset = (ent) => ent.correr(`Object.assign(_ch, { cargado:false, cargando:false, fecha:'', mias:{}, error:'', armado:null, enviando:false,
  equipo:null, rechazos:[], equipoHora:0, equipoError:'', qrRevisado:null, qrVigente:null, qrRevisando:false, qrError:'' });
  Object.assign(_ls, { cargado:false, mias:{}, error:'' });`);
const escanear = (ent, hace = 0) => ent.LS.hes1217_qr = JSON.stringify({ c: QR, t: Date.now() - hace });

(async () => {
  /* ── 1 · El semáforo ── */
  {
    const { ent } = entorno({});
    const plan = { entrada:'11:00', salida:'20:00', comida:'15:00', comidaFin:'16:00' };
    const iso = (h, m) => new Date(2026, 11, 1, h, m).toISOString();
    const ev = (m, ahora, fecha = '2026-12-01') =>
      ent.correr(`evaluarCh_(${JSON.stringify(plan)}, ${JSON.stringify(m)}, ${JSON.stringify(fecha)}, new Date(${ahora}))`);
    const A = (h, m) => new Date(2026, 11, 1, h, m).getTime();
    let r = ev({}, A(10, 0));
    ok('antes de su hora y sin checar: ⚪ pendiente', r.c === '⚪', JSON.stringify(r));
    r = ev({}, A(11, 20));
    ok('pasada su hora + tolerancia sin checar: 🔴 no checó entrada', r.c === '🔴' && /no checó entrada/.test(r.t), JSON.stringify(r));
    r = ev({ entrada: iso(11, 5) }, A(12, 0));
    ok('llegó 5 min tarde (dentro de la tolerancia): 🟢', r.c === '🟢', JSON.stringify(r));
    r = ev({ entrada: iso(11, 25) }, A(12, 0));
    ok('llegó 25 min tarde: 🟡 con los minutos', r.c === '🟡' && /llegó 25 min tarde/.test(r.t), JSON.stringify(r));
    r = ev({ entrada: iso(11, 0), sale_comida: iso(15, 0) }, A(15, 30));
    ok('en comida dentro de su hora: ⏳', r.c === '⏳' && /en comida \(30 min\)/.test(r.t), JSON.stringify(r));
    r = ev({ entrada: iso(11, 0), sale_comida: iso(15, 0), regresa_comida: iso(16, 25) }, A(17, 0));
    ok('comida de 85 min: 🟡', r.c === '🟡' && /comida de 85 min/.test(r.t), JSON.stringify(r));
    r = ev({ entrada: iso(11, 0), sale_comida: iso(15, 0), regresa_comida: iso(16, 0), salida: iso(19, 30) }, A(21, 0));
    ok('se fue 30 min antes: 🟡', r.c === '🟡' && /salió 30 min antes/.test(r.t), JSON.stringify(r));
    r = ev({ entrada: iso(11, 0), sale_comida: iso(15, 0), regresa_comida: iso(16, 0), salida: iso(20, 2) }, A(21, 0));
    ok('día completo a tiempo: 🟢 Bien', r.c === '🟢' && r.t === 'Bien', JSON.stringify(r));
    r = ent.correr(`evaluarCh_(${JSON.stringify(plan)}, { entrada: ${JSON.stringify(iso(11, 0))} }, '2026-12-01', new Date(2026, 11, 2, 9, 0))`);
    ok('día pasado con solo la entrada: 🔴 sin comida ni salida', r.c === '🔴' && /no checó comida/.test(r.t) && /no checó salida/.test(r.t), JSON.stringify(r));
    r = ev({}, A(12, 0), '2026-12-03');
    ok('día futuro: ⚪ pendiente', r.c === '⚪', JSON.stringify(r));
    const p = ent.correr(`planCh_({ label:'APERTURA 11:00–20:00' }, 'Com. 15:00 a 16:00')`);
    ok('planCh_ lee entrada, salida y comida de las etiquetas',
      p && p.entrada === '11:00' && p.salida === '20:00' && p.comida === '15:00' && p.comidaFin === '16:00', JSON.stringify(p));
    ok('planCh_ sin horas (descanso) → null', ent.correr(`planCh_({ label:'DESCANSO' }, '')`) === null);
  }

  /* ── 2 · Abrir desde el QR ── */
  {
    const { ent, historial } = entorno({}, { hash: '#qr=' + QR });
    const g = JSON.parse(ent.LS.hes1217_qr || 'null');
    ok('abrir desde el QR guarda el escaneo', g && g.c === QR && Math.abs(Date.now() - g.t) < 5000, ent.LS.hes1217_qr);
    ok('y borra el código de la dirección', historial.length === 1 && !/qr=/.test(historial[0]) && /horarios\.html$/.test(historial[0]), JSON.stringify(historial));
    const { ent: e2, historial: h2 } = entorno({}, { hash: '#qr=no-es-codigo' });
    ok('una dirección con un qr que no tiene forma de código no guarda nada', !e2.LS.hes1217_qr && !h2.length);
  }

  /* ── 3 a 6 · La tarjeta del asesor ── */
  {
    let marcar = (a) => ({ data:{ ok:true, tipo:a.p_tipo, hora:new Date().toISOString() }, error:null });
    let mias = () => ({ data:{ ok:true, checadas:[] }, error:null });
    let valido = () => ({ data:{ ok:true, vigente:true, retirado:false }, error:null });
    const { ent, rpcs } = entorno({ checadas_mias: () => mias(), checada_marcar: (a) => marcar(a), checador_qr_valido: () => valido(),
      ley_silla_mias: () => ({ data:{ ok:true, marcas:[] }, error:null }),
      ley_silla_marcar_qr: (a) => ({ data:{ ok:true, periodo:a.p_periodo, salida:new Date().toISOString(), regreso:null }, error:null }) });
    const movil = () => ent.htmlDe('vista-movil');

    escanear(ent);
    pintar(ent, { publicada:false }); await espera();
    ok('semana SIN publicar: no hay checadas', !/Checadas de hoy|Entrada a tienda/.test(movil()));
    reset(ent); pintar(ent, { hoyTurno:'descanso' }); await espera();
    ok('hoy descansa: no hay checadas', !/Entrada a tienda/.test(movil()));

    delete ent.LS.hes1217_qr;
    reset(ent); pintar(ent); await espera();
    ok('sin escanear: no hay botones de checada', /Checadas de hoy/.test(movil()) && !/data-ch=/.test(movil()));
    ok('sin escanear: se dice que hay que escanear el QR del checador', /escanea el QR pegado bajo el reloj checador/.test(movil()));
    ok('sin escanear: tampoco hay botones de Ley Silla', !/lsMarcar\(/.test(movil()) && /escanea el QR del checador para marcarla/.test(movil()));

    escanear(ent, 11 * 60000);
    reset(ent); pintar(ent); await espera();
    ok('escaneo de hace 11 min: ya no hay botones', !/data-ch=/.test(movil()));

    valido = () => ({ data:{ ok:true, vigente:false, retirado:true }, error:null });
    escanear(ent);
    reset(ent); pintar(ent); await espera();
    ok('QR retirado (foto vieja): sin botones y se explica', !/data-ch=/.test(movil()) && /ya se cambió y no sirve/.test(movil()), movil().slice(movil().indexOf('ch-box') - 20, movil().indexOf('ch-box') + 600));
    ok('QR retirado: el escaneo se descarta', !ent.LS.hes1217_qr);

    valido = () => ({ data:{ ok:true, vigente:true, retirado:false }, error:null });
    escanear(ent);
    reset(ent); pintar(ent); await espera();
    ok('con escaneo vigente: sale «Entrada a tienda»', /data-ch="entrada"/.test(movil()), movil().slice(0, 800));
    ok('antes de entrar no ofrece comida ni salida', !/data-ch="sale_comida"|data-ch="salida"/.test(movil()));
    ok('con escaneo vigente: salen los botones de Ley Silla', /lsMarcar\(1,'salgo'/.test(movil()));
    ok('solo hay botones en UNA tarjeta (la suya)', (movil().match(/data-ch="entrada"/g) || []).length === 1);

    rpcs.length = 0;
    ent.correr(`chTocar('entrada')`); await espera();
    ok('UN toque no checa', !rpcs.some(r => r.fn === 'checada_marcar'));
    ok('UN toque pide confirmar', /Toca otra vez para confirmar/.test(movil()));
    ent.correr(`chTocar('entrada')`); await espera();
    const llamada = rpcs.find(r => r.fn === 'checada_marcar');
    ok('el segundo toque checa la entrada', llamada && llamada.args.p_tipo === 'entrada', JSON.stringify(rpcs));
    ok('va el código del QR', llamada && llamada.args.p_codigo === QR);
    ok('al servidor NO se le manda número de empleado', llamada && !('p_empno' in llamada.args) && !('p_quien' in llamada.args), JSON.stringify(llamada && llamada.args));
    ok('va con la llave de la sesión', llamada && llamada.args.p_token === TOKEN);
    ok('un escaneo, una checada: el escaneo se gasta', !ent.LS.hes1217_qr);
    ok('tras entrar: se ve la hora y para lo siguiente hay que volver a escanear',
      /Entrada a tienda \d{2}:\d{2}/.test(movil()) && !/data-ch=/.test(movil()) && /escanea el QR pegado bajo el reloj checador/.test(movil()));

    escanear(ent); ent.correr('_ch.qrRevisado = null'); ent.correr('repintarCh_()'); await espera();
    ok('con otro escaneo: ofrece comida y salida', /data-ch="sale_comida"/.test(movil()) && /data-ch="salida"/.test(movil()));
    rpcs.length = 0;
    ent.correr(`chTocar('sale_comida')`); ent.correr(`chTocar('salida')`); await espera();
    ok('tocar «comer» y luego «salida de tienda» no checa ninguno', !rpcs.some(r => r.fn === 'checada_marcar'));
    ent.correr(`_ch.armado = null`);

    // Ley Silla por el QR
    rpcs.length = 0;
    await ent.correr(`lsMarcar(1, 'salgo', null)`); await espera();
    const ls = rpcs.find(r => r.fn === 'ley_silla_marcar_qr');
    ok('la Ley Silla va por ley_silla_marcar_qr con el código', ls && ls.args.p_codigo === QR && ls.args.p_periodo === 1, JSON.stringify(rpcs));
    ok('nunca por la directa', !rpcs.some(r => r.fn === 'ley_silla_marcar'));
    ok('ni con número de empleado', ls && !('p_empno' in ls.args));
    ok('la marca de Ley Silla también gasta el escaneo', !ent.LS.hes1217_qr);

    // El servidor dice que no: se explica y se relee
    escanear(ent); ent.correr('_ch.qrRevisado = null');
    marcar = () => ({ data:{ ok:false, error:'ya_salio' }, error:null });
    mias = () => ({ data:{ ok:true, checadas:[{ tipo:'entrada', hora:new Date().toISOString() }, { tipo:'salida', hora:new Date().toISOString() }] }, error:null });
    ent.correr('repintarCh_()'); await espera();
    rpcs.length = 0;
    ent.correr(`chTocar('sale_comida')`); ent.correr(`chTocar('sale_comida')`); await espera(5);
    ok('rechazo del servidor: se explica', /Ya checaste tu salida de tienda de hoy/.test(movil()));
    ok('rechazo del servidor: se relee lo que hay', rpcs.some(r => r.fn === 'checadas_mias'));
    ok('con la salida checada: ya no hay botones', !/data-ch=/.test(movil()));

    // Sin poder leer: sin botones
    mias = () => ({ data:null, error:{ message:'sin red' } });
    escanear(ent);
    reset(ent); pintar(ent); await espera();
    ok('sin poder leer: NO hay botones y se dice', !/data-ch=/.test(movil()) && /No se pudieron leer tus checadas/.test(movil()));
  }

  /* ── 7 y 8 · Gerencia con PIN ── */
  {
    const hoy = new Date();
    let info = { ok:true, version:null, creado:null };
    const { ent, rpcs } = entorno({
      checadas_mias: () => ({ data:{ ok:true, checadas:[] }, error:null }),
      checador_qr_valido: () => ({ data:{ ok:true, vigente:true, retirado:false }, error:null }),
      checadas_equipo: () => ({ data:{ ok:true,
        checadas:[{ fecha: ent.correr('fechaLocal_(new Date())'), empno:'900003', tipo:'entrada', hora: hoy.toISOString(), qr:2 }],
        rechazos:[{ fecha: ent.correr('fechaLocal_(new Date())'), empno:'900004', que:'sale_comida', hora: hoy.toISOString(), qr:1 }] }, error:null }),
      checador_qr_info: () => ({ data: info, error:null }),
      checador_qr_generar: () => ({ data:{ ok:true, codigo:'b2'.repeat(16), version:(info.version || 0) + 1 }, error:null }),
      avisos_semana_guardar: () => ({ data:{ ok:true }, error:null }),
      ley_silla_equipo: () => ({ data:{ ok:true, marcas:[] }, error:null }),
    });
    escanear(ent);
    pintar(ent, { gerente:true }); await espera(5);
    ok('gerencia con PIN: su bloque de checadas sale arriba', /data-ch="entrada"/.test(ent.htmlDe('cal-propio')), ent.htmlDe('cal-propio').slice(0, 300));
    // Por el camino real (renderSemana), no llamándolo a mano (12-dic-2026: a Ángel no le salía)
    ent.el('panel-ch').innerHTML = ''; ent.el('panel-ch').style.display = '';
    ent.correr('_ch.equipo = null; renderSemana()'); await espera(8);
    const panel = ent.htmlDe('panel-ch');
    ok('el panel de gerencia sale con el equipo de hoy (vía renderSemana)', /Checadas del equipo · hoy/.test(panel) && /Caro Asesora/.test(panel) && /Dani Asesor/.test(panel), panel.slice(0, 200));
    ok('arriba, en su tarjeta, un botón lleva al panel del equipo', /onclick="irAChecadasEquipo\(\)"[^>]*>👥 Ver checadas del equipo/.test(ent.htmlDe('cal-propio')));
    ok('el panel trae la checada de Caro en su casilla', /<span class="chq-l">Entrada<\/span><b>\d{2}:\d{2}<\/b>/.test(panel));
    ok('arriba, el resumen: 1 de 3 entraron', /<b>1<small>\/3<\/small><\/b><span>entraron/.test(panel), panel.slice(0, 900));
    ok('el panel enseña el intento con el QR retirado', /QR que ya se cambió/.test(panel) && /· Salida a comer · \d{2}:\d{2} · QR v1/.test(panel), panel.slice(-400));
    ok('el panel NO trae botones ni campos (no se corrige)', !/<button|<input/.test(panel));
    ok('el panel de checadas queda VISIBLE (block, no \'\': el CSS lo oculta por id)', ent.el('panel-ch').style.display === 'block', ent.el('panel-ch').style.display);
    const eq = rpcs.find(r => r.fn === 'checadas_equipo');
    ok('el panel pide con la llave de la sesión', eq && eq.args.p_token === TOKEN);
    // Sin nadie a quién enseñar: lo dice, no se esconde
    ent.correr(`_cache.semanas_guardadas = {}`); await ent.correr('renderPanelCh_(true)');
    ok('semana sin publicar: el panel lo dice (no se esconde callado)',
      ent.el('panel-ch').style.display === 'block' && /no está publicada/.test(ent.htmlDe('panel-ch')), ent.htmlDe('panel-ch'));
    ent.correr(`_dPrueba[new Date().getDay()].A1 = 'descanso'; _dPrueba[new Date().getDay()].A2 = 'descanso'; _dPrueba[new Date().getDay()].G1 = 'descanso';
      _cache.semanas_guardadas = { ["semana_" + _semana]: { dias: _dPrueba, cierre: {} } }`);
    await ent.correr('renderPanelCh_(true)');
    ok('nadie con turno hoy: el panel lo dice', ent.el('panel-ch').style.display === 'block' && /nadie tiene turno/.test(ent.htmlDe('panel-ch')), ent.htmlDe('panel-ch'));

    // QR: sin ninguno pegado, un toque genera
    await ent.correr('renderPanelQr_(true)'); await espera();
    ok('sin QR todavía: lo dice y ofrece generarlo', /Todavía no hay QR/.test(ent.htmlDe('panel-qr')));
    ok('el panel del QR queda VISIBLE (block)', ent.el('panel-qr').style.display === 'block', ent.el('panel-qr').style.display);
    rpcs.length = 0;
    ent.correr('qrGenerarTocar()'); await espera(5);
    ok('sin QR pegado, un toque genera', rpcs.some(r => r.fn === 'checador_qr_generar'));
    const hoja = ent.htmlDe('qr-hoja');
    ok('la hoja trae el QR (svg) y el logo Odemás', /<svg/.test(hoja) && /logo_odemas\.png/.test(hoja), hoja.slice(0, 200));
    ok('la hoja dice la versión', /QR v1/.test(hoja));
    const url = ent.correr(`urlQr_('${'b2'.repeat(16)}')`);
    ok('el QR lleva la dirección del horario con el código', url === 'https://x.test/tablero-hes1217/horarios.html#qr=' + 'b2'.repeat(16), url);
    // Con uno pegado: dos toques
    info = { ok:true, version:1, creado:new Date().toISOString() };
    await ent.correr('renderPanelQr_(true)'); await espera();
    ok('con QR vigente: lo dice', /Vigente: <b>QR v1<\/b>/.test(ent.htmlDe('panel-qr')));
    rpcs.length = 0;
    ent.correr('qrGenerarTocar()'); await espera();
    ok('con uno pegado, UN toque no genera', !rpcs.some(r => r.fn === 'checador_qr_generar'));
    ok('y avisa que el pegado dejará de servir', /el QR pegado dejará de servir/.test(ent.htmlDe('panel-qr')));
    ent.correr('qrGenerarTocar()'); await espera(5);
    ok('el segundo toque genera', rpcs.some(r => r.fn === 'checador_qr_generar'));
  }

  /* ── 8b · Las casillas del panel del equipo (12-dic-2026) ──
     Mismas reglas que evaluarCh_: el color de cada casilla no puede contradecir la etiqueta. */
  {
    const { ent } = entorno({});
    const plan = { entrada:'11:00', salida:'20:00', comida:'15:00', comidaFin:'16:00' };
    const iso = (h, m) => new Date(2026, 11, 1, h, m).toISOString();
    const cas = (m, h, mi) => ent.correr(`JSON.stringify(casillasCh_(${JSON.stringify(plan)}, ${JSON.stringify(m)}, '2026-12-01', new Date(2026, 11, 1, ${h}, ${mi})))`);
    const k = (m, h, mi) => JSON.parse(cas(m, h, mi)).map(c => c.k).join(',');
    ok('antes de su hora: todo pendiente', k({}, 10, 0) === 'pend,pend,pend,pend', k({}, 10, 0));
    ok('pasada su hora sin entrada: Entrada en rojo', k({}, 11, 20) === 'falta,pend,pend,pend', k({}, 11, 20));
    ok('5 min tarde (tolerancia): verde', k({ entrada: iso(11, 5) }, 12, 0).startsWith('ok,'));
    const t = JSON.parse(cas({ entrada: iso(11, 25) }, 12, 0))[0];
    ok('25 min tarde: ámbar y dice +25 min', t.k === 'tarde' && t.d === '+25 min', JSON.stringify(t));
    const c = JSON.parse(cas({ entrada: iso(11, 0), sale_comida: iso(15, 0) }, 15, 30))[2];
    ok('en comida: «comiendo · lleva 30 min» en azul', c.k === 'curso' && c.v === 'comiendo' && /lleva 30 min/.test(c.p), JSON.stringify(c));
    const r = JSON.parse(cas({ entrada: iso(11, 0), sale_comida: iso(15, 0), regresa_comida: iso(16, 25) }, 17, 0))[2];
    ok('comida de 85 min: Regresa en ámbar con los minutos', r.k === 'tarde' && /85 min/.test(r.d), JSON.stringify(r));
    const sal = JSON.parse(cas({ entrada: iso(11, 0), sale_comida: iso(15, 0), regresa_comida: iso(16, 0), salida: iso(19, 30) }, 21, 0))[3];
    ok('salió 30 min antes: Salida en ámbar con −30 min', sal.k === 'tarde' && sal.d === '−30 min', JSON.stringify(sal));
    ok('día completo a tiempo: cuatro verdes', k({ entrada: iso(11, 0), sale_comida: iso(15, 0), regresa_comida: iso(16, 0), salida: iso(20, 0) }, 21, 0) === 'ok,ok,ok,ok');
    ok('sin comida planeada: solo Entrada y Salida',
      JSON.parse(ent.correr(`JSON.stringify(casillasCh_({ entrada:'11:00', salida:'15:00', comida:'', comidaFin:'' }, {}, '2026-12-01', new Date(2026, 11, 1, 10, 0)))`)).length === 2);
    ok('nombre a dos palabras con mayúscula inicial', ent.correr(`nombrePanelCh_('ÁNGEL JESÚS PÉREZ')`) === 'Ángel Jesús');
    // Orden: lo que pide atención, arriba
    const html = ent.correr(`[['Bien', '🟢'], ['Falta', '🔴'], ['Tarde', '🟡']].map(([n, c]) => ({ o: CH_ORDEN[c], h: n })).sort((a, b) => a.o - b.o).map(x => x.h).join(',')`);
    ok('orden: rojo, ámbar, luego bien', html === 'Falta,Tarde,Bien', html);
  }

  /* ── 9 · Escanear DENTRO de la app (12-dic-2026) ── */
  {
    const { ent, rpcs } = entorno({ checadas_mias: () => ({ data:{ ok:true, checadas:[] }, error:null }),
      checador_qr_valido: () => ({ data:{ ok:true, vigente:true, retirado:false }, error:null }),
      ley_silla_mias: () => ({ data:{ ok:true, marcas:[] }, error:null }) });
    const movil = () => ent.htmlDe('vista-movil');
    reset(ent); pintar(ent); await espera();
    ok('navegador sin cámara: no se ofrece el lector (solo la cámara del teléfono)', !/escanearQr\(\)/.test(movil()));
    const parado = [], pedido = [], zoom = [];
    const pista = { stop: () => parado.push(1), getCapabilities: () => ({ zoom: { min: 1, max: 8 } }),
                    applyConstraints: async (c) => { zoom.push(c); } };
    ent.caja.navigator.mediaDevices = { getUserMedia: async (c) => { pedido.push(c); return { getTracks: () => [pista], getVideoTracks: () => [pista] }; } };
    reset(ent); pintar(ent); await espera();
    ok('con cámara: botón «Escanear QR del checador»', /onclick="escanearQr\(\)"[^>]*>📷 Escanear QR del checador/.test(movil()), movil().slice(0, 600));

    const v = ent.el('ql-video'); v.readyState = 4; v.videoWidth = 640; v.videoHeight = 480; v.play = async () => {};
    const lecturas = ['https://otra.cosa/promo', 'https://x.test/tablero-hes1217/horarios.html#qr=' + QR.toUpperCase()];
    ent.caja.BarcodeDetector = class { static async getSupportedFormats(){ return ['qr_code']; }
                                       async detect(){ const t = lecturas.shift(); return t ? [{ rawValue:t }] : []; } };
    rpcs.length = 0;
    await ent.correr('escanearQr()'); await espera(10);
    const g = JSON.parse(ent.LS.hes1217_qr || 'null');
    ok('el lector guarda el escaneo (el código, en minúsculas)', g && g.c === QR && Math.abs(Date.now() - g.t) < 5000, ent.LS.hes1217_qr);
    ok('un QR ajeno no se toma: sigue buscando hasta el del checador', lecturas.length === 0);
    ok('pide la cámara trasera en resolución grande (sin recorte que parezca zoom)',
      pedido[0] && pedido[0].video.width.ideal >= 1280 && pedido[0].video.facingMode.ideal === 'environment', JSON.stringify(pedido[0]));
    ok('pone el zoom al mínimo cuando el teléfono lo permite', zoom.length === 1 && zoom[0].advanced[0].zoom === 1, JSON.stringify(zoom));
    ok('el video se ve completo (contain, no cover)', /#qr-lector video \{[^}]*object-fit: contain/.test(html));
    ok('al leerlo apaga la cámara y cierra el lector',
      parado.length === 1 && ent.el('qr-lector').style.display === 'none' && ent.correr('_lector.activo') === false);
    ok('con lo leído, se pregunta al servidor y salen los botones',
      rpcs.some(r => r.fn === 'checador_qr_valido' && r.args.p_codigo === QR) && /data-ch="entrada"/.test(movil()));

    // Sin BarcodeDetector: jsqr.js
    delete ent.LS.hes1217_qr; delete ent.caja.BarcodeDetector;
    ent.caja.jsQR = () => ({ data: 'https://x.test/tablero-hes1217/horarios.html#qr=' + 'c3'.repeat(16) });
    ent.correr(`_lector.canvas = { getContext: () => ({ drawImage(){}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) }`);
    await ent.correr('escanearQr()'); await espera(10);
    ok('sin BarcodeDetector lee con jsqr.js', (JSON.parse(ent.LS.hes1217_qr || 'null') || {}).c === 'c3'.repeat(16), ent.LS.hes1217_qr);

    // Sin permiso
    ent.caja.navigator.mediaDevices = { getUserMedia: async () => { const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; } };
    await ent.correr('escanearQr()'); await espera();
    ok('sin permiso de cámara: se dice cómo darlo', /No diste permiso a la cámara/.test(ent.el('ql-txt').textContent));
    ok('y el lector no se queda «activo»', ent.correr('_lector.activo') === false);
  }

  /* ── 9b · jsqr.js lee el QR que dibuja qrcode.js ── */
  {
    const jsQR = require(path.join(__dirname, '..', 'jsqr.js'));
    const url = 'https://x.test/tablero-hes1217/horarios.html#qr=' + QR;
    const q = qrcodeLib(0, 'M'); q.addData(url); q.make();
    const n = q.getModuleCount(), cel = 6, borde = 4, lado = (n + 2 * borde) * cel;
    const px = new Uint8ClampedArray(lado * lado * 4).fill(255);
    for (let y = 0; y < lado; y++) for (let x = 0; x < lado; x++) {
      const my = Math.floor(y / cel) - borde, mx = Math.floor(x / cel) - borde;
      if (my >= 0 && mx >= 0 && my < n && mx < n && q.isDark(my, mx)) { const i = (y * lado + x) * 4; px[i] = px[i + 1] = px[i + 2] = 0; }
    }
    const r = jsQR(px, lado, lado);
    ok('jsqr.js lee el QR de la hoja (mismo nivel M que qrGenerar_)', r && r.data === url, r && r.data);
    ok('la hoja usa el nivel M', /window\.qrcode\(0, 'M'\)/.test(html));
  }

  /* ── 10 · La cámara del teléfono abrió el navegador sin sesión ── */
  {
    const { ent } = entorno({});
    const ss = {}, fueA = [];
    ent.caja.sessionStorage = { getItem: k => (k in ss ? ss[k] : null), setItem: (k, v) => { ss[k] = String(v); }, removeItem: k => { delete ss[k]; } };
    ent.caja.location.replace = (u) => fueA.push(u);
    escanear(ent);
    ok('con escaneo y sin quién entró: se manda al PIN', ent.correr('irAlPinPorQr_(sesionDelTablero())') === true && fueA[0] === 'index.html', JSON.stringify(fueA));
    ok('una sola vez por escaneo (no da vueltas)', ent.correr('irAlPinPorQr_(sesionDelTablero())') === false && fueA.length === 1);
    const emp = JSON.stringify({ empno:'900003', nombre:'CARO ASESORA', puesto:'Asesor' });
    ent.LS.hes1217_empleado = emp; escanear(ent, 1000);
    ok('con sesión vigente: se queda a checar', ent.correr('irAlPinPorQr_(sesionDelTablero())') === false && fueA.length === 1);
    ent.LS.hes1217_store = JSON.stringify(Object.assign(JSON.parse(STORE), { vence: new Date(Date.now() - 60000).toISOString() }));
    ok('con la sesión vencida (23:00): se manda al PIN', ent.correr('irAlPinPorQr_(sesionDelTablero())') === true && fueA.length === 2);
    delete ent.LS.hes1217_qr; ent.LS.hes1217_store = STORE; delete ent.LS.hes1217_empleado;
    ok('sin escaneo no se manda a ningún lado', ent.correr('irAlPinPorQr_(sesionDelTablero())') === false && fueA.length === 2);
    ok('el arranque lo revisa antes que nada', /async function arrancar\(\) \{\s*const heredada = sesionDelTablero\(\);\s*if \(irAlPinPorQr_\(heredada\)\) return;/.test(html));

    // El menú: ya dentro, regresa a checar
    const vm = require('vm');
    const idx = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const f1 = idx.match(/function qrDelChecador\(\) \{[\s\S]*?\n\}/), f2 = idx.match(/function volverAChecar\(\) \{[\s\S]*?\n\}/);
    ok('index.html tiene qrDelChecador y volverAChecar', f1 && f2);
    if (f1 && f2) {
      const LS = {}, SS = {}, cx = { Date, JSON, location:{ href:'index.html' },
        localStorage:{ getItem: k => (k in LS ? LS[k] : null) },
        sessionStorage:{ getItem: k => (k in SS ? SS[k] : null), setItem: (k, v) => { SS[k] = String(v); } } };
      vm.createContext(cx); vm.runInContext(f1[0] + '\n' + f2[0], cx);
      ok('menú sin escaneo: se queda en el menú', cx.volverAChecar() === false && cx.location.href === 'index.html');
      LS.hes1217_qr = JSON.stringify({ c: QR, t: Date.now() - 11 * 60000 });
      ok('menú con escaneo de hace 11 min: se queda', cx.volverAChecar() === false && cx.location.href === 'index.html');
      LS.hes1217_qr = JSON.stringify({ c: QR, t: Date.now() });
      ok('menú con escaneo vigente: regresa a checar', cx.volverAChecar() === true && cx.location.href === 'horarios.html');
      cx.location.href = 'index.html';
      ok('y solo una vez por escaneo', cx.volverAChecar() === false && cx.location.href === 'index.html');
    }
    ok('las tres entradas al menú regresan a checar', (idx.match(/sc\('menu'\);\n  volverAChecar\(\);/g) || []).length === 3);
    ok('la pantalla del PIN dice por qué se pide', /Escaneaste el QR del checador: escribe tu PIN para checar/.test(idx));
  }


  /* ── 11 · La versión nueva no recarga encima de quien está mirando (12-dic-2026) ──
     Ángel: «se ve como un pestañeo y me mueve al principio de la página». */
  {
    const { ent } = entorno({});
    const ss = {};
    ent.caja.sessionStorage = { getItem: k => (k in ss ? ss[k] : null), setItem: (k, v) => { ss[k] = String(v); }, removeItem: k => { delete ss[k]; } };
    ok('recién tocada la pantalla: NO recarga', ent.correr('recargaPermitida_(false)') === false);
    ok('a los 10 s de tocarla: todavía no', ent.correr('recargaPermitida_(false, Date.now() + 10 * 1000)') === false);
    ok('20 s sin tocarla: sí recarga', ent.correr('recargaPermitida_(false, Date.now() + 20 * 1000 + 1)') === true);
    ok('al salir o volver a la app: sí recarga', ent.correr('recargaPermitida_(true)') === true);
    ent.caja.scrollY = 900;
    ent.correr('guardarScroll_()');
    ok('antes de recargar guarda dónde estaba', JSON.parse(ss.hor_scroll || '{}').y === 900, ss.hor_scroll);
    const fue = [];
    ent.caja.scrollTo = (x, y) => fue.push(y);
    ent.caja.innerHeight = 800;
    ent.caja.document.documentElement.scrollHeight = 2400;
    ent.caja.setInterval = (f) => { Promise.resolve().then(f); return 1; };   // como el real: nunca en el acto
    const r1 = ent.correr('restaurarScroll_()'); await espera();
    ok('al cargar regresa a donde estaba', r1 === true && fue[0] === 900, JSON.stringify(fue));
    ok('y lo usa una sola vez', !ss.hor_scroll && ent.correr('restaurarScroll_()') === false);
    ss.hor_scroll = JSON.stringify({ y: 900, t: Date.now() - 120000 });
    const r2 = ent.correr('restaurarScroll_()'); await espera();
    ok('una posición de hace 2 min no se usa', r2 === false && fue.length === 1);
    // El cableado: al volver a la app sí; el reloj de 15 s y la versión nueva, solo si está quieta; guarda antes de recargar
    ok('cableado: visibilidad → recargar(true); 15 s y controllerchange → recargar(false); guarda antes',
      /recargar\(true\);\s*\}\);/.test(html) && /setInterval\(\(\) => recargar\(false\), 15000\)/.test(html)
      && /controllerchange', \(\) => \{ nueva = true; recargar\(false\); \}/.test(html)
      && /guardarScroll_\(\);\s*location\.reload\(\);/.test(html)
      && /if \(!nueva \|\| ocupado\(\) \|\| !recargaPermitida_\(volvio\)\) return;/.test(html));
  }

  if (fallos.length) {
    console.log('horario checadas: FALLA');
    fallos.forEach(f => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('horario checadas: ok (QR: escaneo de 10 min y una checada, código fuera de la dirección, sin escaneo no hay botones; Ley Silla por QR; doble toque; sin número al servidor; panel de solo lectura con intentos de QR viejo; generar QR; lector dentro de la app; navegador sin sesión -> PIN -> checar; la versión nueva no recarga encima de quien mira y vuelve a su lugar)');
})().catch(e => { console.log('horario checadas: se cayó -> ' + ((e && e.stack) || e)); process.exit(1); });
