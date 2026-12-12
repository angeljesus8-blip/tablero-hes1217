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
   Datos de mentira: este repo es público.
   ============================================================ */
'use strict';
process.env.TZ = 'America/Mexico_City';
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
function pintar(ent, { publicada = true, empno = '900003', gerente = false, hoyTurno = 'apertura' } = {}) {
  ent.correr('aplicarEquipo(' + JSON.stringify(EQUIPO) + ');');
  ent.correr(gerente ? `fijarSesion({ store_id:"1217", nombre:"A" }, { puedeEditar:true }); _empnoPin = "900001";`
                     : `fijarSesion({ store_id:"1217", nombre:"A" }, { empno:"${empno}", puesto:"Asesor" }); _empnoPin = null;`);
  ent.correr(`_dPrueba = generarSemana(_semana, null, null);
    _dPrueba[new Date().getDay()].A1 = ${JSON.stringify(hoyTurno)};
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
    ok('sin escanear: se dice que hay que escanear el QR del checador', /escanea con la cámara de tu teléfono el QR/.test(movil()));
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
      /Entrada a tienda \d{2}:\d{2}/.test(movil()) && !/data-ch=/.test(movil()) && /escanea con la cámara/.test(movil()));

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
    ent.correr('renderPanelCh_(true)'); await espera();
    const panel = ent.htmlDe('panel-ch');
    ok('el panel de gerencia sale con el equipo de hoy', /Checadas de hoy/.test(panel) && /CARO ASESORA/.test(panel), panel.slice(0, 200));
    ok('el panel trae la checada de Caro', /Entrada \d{2}:\d{2} → \d{2}:\d{2}/.test(panel));
    ok('el panel enseña el intento con el QR retirado', /QR que ya se cambió/.test(panel) && /· Salida a comer · \d{2}:\d{2} · QR v1/.test(panel), panel.slice(-400));
    ok('el panel NO trae botones ni campos (no se corrige)', !/<button|<input/.test(panel));
    ok('el panel de checadas queda VISIBLE (block, no \'\': el CSS lo oculta por id)', ent.el('panel-ch').style.display === 'block', ent.el('panel-ch').style.display);
    const eq = rpcs.find(r => r.fn === 'checadas_equipo');
    ok('el panel pide con la llave de la sesión', eq && eq.args.p_token === TOKEN);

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

  if (fallos.length) {
    console.log('horario checadas: FALLA');
    fallos.forEach(f => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('horario checadas: ok (QR: escaneo de 10 min y una checada, código fuera de la dirección, sin escaneo no hay botones; Ley Silla por QR; doble toque; sin número al servidor; panel de solo lectura con intentos de QR viejo; generar QR)');
})().catch(e => { console.log('horario checadas: se cayó -> ' + ((e && e.stack) || e)); process.exit(1); });
