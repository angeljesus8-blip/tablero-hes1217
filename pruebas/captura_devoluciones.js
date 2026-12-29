/* ============================================================
   Devoluciones en Captura de Series y Tablero (28-dic-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Comprueba la tubería completa en las dos pantallas:
     1. Permisos: solo gerencia ve y activa el modo devolución; un asesor no.
     2. Autollenado por serie (`venta_buscar_serie`): llena SKU, precio
        original, descripción, asesor original y avisa si ya fue devuelta.
     3. Guardado (`venta_guardar`):
        · devolución manda `p_tipo: 'devolucion'`, asesor original, sin
          exhibición y sin agrupar en la venta abierta; permite repetir serie
          el mismo día si antes hubo una venta; al terminar vuelve a modo normal.
        · venta normal NO manda `p_tipo` (compatibilidad antes de pegar el SQL).
        · rechazo del servidor (404 / permiso) limpia la lista local y avisa.
     4. «Ventas del día»: pinta pastilla roja `↩️ devolución`, precio `−$`,
        cuenta devoluciones aparte y calcula el attach neto.
     5. Tablero (`tablero.html`): `signo: -1` descuenta seguros, venta del día
        y piezas; `vendido: -1` regresa +1 al stock y pinta `+1 dev.`.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const htmlCap = fs.readFileSync(path.join(__dirname, '..', 'captura_series.html'), 'utf8');
const htmlTab = fs.readFileSync(path.join(__dirname, '..', 'tablero.html'), 'utf8');
const { crearEntorno } = require('./dom.js');

const EQUIPO  = ['Jorge Medina Rejon', 'Luis Ortega Vidal'];
const STORE   = { store_id:'1217', nombre:'Angelopolis', gas_url:'', gas_token:'tok12345',
                  vendedores:EQUIPO };
const GERENTE = { empno:'100', nombre:'Luis Ortega Vidal', puesto:'gerente' };
const ASESOR  = { empno:'200', nombre:'Jorge Medina Rejon',     puesto:'asesor' };

const esperar = () => new Promise(r => setTimeout(r, 35));

function crearCap(empleado, handlers){
  const llamadas = [];
  const fetchFalso = (url, opts) => {
    const fn = String(url).split('/rpc/')[1] || String(url);
    let params = {};
    try{ params = JSON.parse((opts && opts.body) || '{}'); }catch(e){}
    llamadas.push({ fn, params });
    if(handlers && handlers[fn]){
      const res = handlers[fn](params);
      const status = (res && res._status) || 200;
      const body = (res && res._body !== undefined) ? res._body : res;
      return Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(JSON.stringify(body))
      });
    }
    return Promise.resolve({
      ok:true, status:200,
      json: () => Promise.resolve([]),
      text: () => Promise.resolve('[]')
    });
  };
  const ent = crearEntorno({
    html: htmlCap, ruta:'/t/captura_series.html', fetch: fetchFalso,
    ls: { hes1217_store: JSON.stringify(STORE), hes1217_empleado: JSON.stringify(empleado) }
  });
  return { ent, llamadas };
}

(async () => {
  const fallos = [];
  const ok = (t, c, extra) => { if(!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };

  /* ── 1 · Permisos: asesor bloqueado, gerencia habilitada ─────────── */
  const as = crearCap(ASESOR);
  ok('asesor arranca sin error', !as.ent.err, as.ent.err);
  if(!as.ent.err){
    const visAs = as.ent.correr("document.getElementById('btnDevolucion').style.display");
    ok('el asesor NO ve el botón de devolución', visAs === 'none', visAs);
    as.ent.correr('entrarModoDevolucion();');
    ok('el asesor no puede activar modo devolución por consola',
       as.ent.correr('_modoDevolucion') === false, 'quedó activo');
  }

  /* ── 2 · Gerencia: autollenado + guardado venta + devolución mismo día ─ */
  const ger = crearCap(GERENTE, {
    venta_buscar_serie: (p) => ({
      ok: true, encontrada: true, ya_devuelta: false, ultima_devolucion: null,
      venta: {
        serie: p.p_serie, sku: '100269162', descripcion: 'HUAWEI PURA 80 PRO 12/512GB NG',
        precio: 24999, vendedor: 'Jorge Medina Rejon', con_seguro: true, seguro_anios: 1,
        dia_venta: '2026-12-20', de_exhibicion: false
      }
    }),
    venta_guardar: () => ({ ok: true, id: 9001 })
  });
  ok('gerente arranca sin error', !ger.ent.err, ger.ent.err);

  if(!ger.ent.err){
    const visGer = ger.ent.correr("document.getElementById('btnDevolucion').style.display");
    ok('el gerente SÍ ve el botón de devolución', visGer !== 'none', visGer);

    // 2a · Primero una venta normal de la serie SER-DEV-1: NO debe mandar p_tipo
    ger.ent.correr(`
      irPaso(2);
      document.getElementById('serie').value = 'SER-DEV-1';
      document.getElementById('sku').value = '100269162';
      document.getElementById('precio').value = '24999';
      document.getElementById('desc').value = 'HUAWEI PURA 80 PRO 12/512GB NG';
      document.getElementById('btnAdd').onclick();
      finalizarVenta(true, 1);
    `);
    await esperar();
    const callVenta = ger.llamadas.find(l => l.fn === 'venta_guardar');
    ok('venta normal llama venta_guardar', !!callVenta, 'no llamó');
    if(callVenta){
      ok('venta normal NO manda p_tipo (compatible antes del SQL)',
         !('p_tipo' in callVenta.params), JSON.stringify(callVenta.params));
    }

    // 2b · Ahora entra a modo devolución, busca la misma serie SER-DEV-1 hoy y guarda
    ger.ent.correr('entrarModoDevolucion(); irPaso(2);');
    ok('modo devolución queda activo', ger.ent.correr('_modoDevolucion') === true);
    ger.ent.correr("document.getElementById('serie').value = 'SER-DEV-1'; buscarSerieDevolucion_();");
    await esperar();

    ok('autollena SKU de la venta original',
       ger.ent.correr("document.getElementById('sku').value") === '100269162');
    ok('autollena precio original',
       ger.ent.correr("document.getElementById('precio').value") === '24999');
    ok('autollena asesor original en devVend',
       ger.ent.correr("document.getElementById('devVend').value") === 'Jorge Medina Rejon',
       ger.ent.correr("document.getElementById('devVend').value"));

    ger.ent.correr("document.getElementById('btnAdd').onclick();");
    ok('permite devolver hoy la misma serie ya vendida hoy (abre modal seguro)',
       ger.ent.correr("document.getElementById('modalSeguro').classList.contains('show')") === true);
    ok('modal seguro muestra pista de venta original con Assurant',
       ger.ent.correr("document.getElementById('segKpi').textContent").indexOf('1 año') >= 0,
       ger.ent.correr("document.getElementById('segKpi').textContent"));

    ger.ent.correr('finalizarVenta(true, 1);');
    await esperar();

    const callsGuardar = ger.llamadas.filter(l => l.fn === 'venta_guardar');
    const callDev = callsGuardar[1];
    ok('devolución llama venta_guardar', !!callDev, 'no llamó');
    if(callDev){
      ok('devolución manda p_tipo = devolucion',
         callDev.params.p_tipo === 'devolucion', JSON.stringify(callDev.params));
      ok('devolución se imputa al asesor original, no al gerente',
         callDev.params.p_vendedor === 'Jorge Medina Rejon', callDev.params.p_vendedor);
      ok('devolución no marca exhibición ni grupo',
         callDev.params.p_de_exhibicion === false && callDev.params.p_grupo === null,
         JSON.stringify(callDev.params));
    }
    ok('tras guardar la devolución, sale automáticamente del modo devolución',
       ger.ent.correr('_modoDevolucion') === false);
    const listaLocal = ger.ent.htmlDe('lista');
    ok('lista local pinta la devolución sin marcar REPETIDO',
       listaLocal.indexOf('devolución') >= 0 && listaLocal.indexOf('REPETIDO') < 0,
       listaLocal.slice(0, 350));
  }

  /* ── 3 · Rechazo del servidor (SQL pendiente 404) ────────────────── */
  const sinSql = crearCap(GERENTE, {
    venta_guardar: () => ({ _status: 404, _body: { code: 'PGRST202', message: 'not found' } })
  });
  if(!sinSql.ent.err){
    sinSql.ent.correr(`
      entrarModoDevolucion(); irPaso(2);
      document.getElementById('serie').value = 'SER-404';
      document.getElementById('sku').value = '100269162';
      document.getElementById('precio').value = '1000';
      document.getElementById('btnAdd').onclick();
      finalizarVenta(false);
    `);
    await esperar();
    ok('si falta SQL (404), saca la devolución de la lista local y avisa',
       sinSql.ent.correr('items.length') === 0 &&
       sinSql.ent.correr("document.getElementById('modalAviso').classList.contains('show')") === true);
  }

  /* ── 4 · «Ventas del día»: pastilla roja, precio negativo y attach neto ─ */
  const FILAS_VD = [
    { serie:'S-V1', sku:'100269162', descripcion:'PURA 80 PRO', precio:24999,
      vendedor:'Jorge Medina Rejon', con_seguro:true, seguro_anios:1, vendida_en:'2026-12-28T11:00:00',
      captura_id:'c1', tiene_foto:false, entrega:null, cobrado_en:null, clase:'venta', venta_num:1, tipo:'venta' },
    { serie:'S-V2', sku:'100288128', descripcion:'BAND 11', precio:1999,
      vendedor:'Jorge Medina Rejon', con_seguro:false, seguro_anios:null, vendida_en:'2026-12-28T12:00:00',
      captura_id:'c2', tiene_foto:false, entrega:null, cobrado_en:null, clase:'venta', venta_num:2, tipo:'venta' },
    { serie:'S-D1', sku:'100269162', descripcion:'PURA 80 PRO', precio:24999,
      vendedor:'Jorge Medina Rejon', con_seguro:true, seguro_anios:1, vendida_en:'2026-12-28T13:00:00',
      captura_id:'c3', tiene_foto:false, entrega:null, cobrado_en:null, clase:'devolucion', venta_num:3, tipo:'devolucion' }
  ];
  const vd = crearCap(GERENTE, { ventas_detalle: () => FILAS_VD });
  if(!vd.ent.err){
    vd.ent.correr('cargarVentasDia(new Date());');
    await esperar();
    const lista = vd.ent.htmlDe('vdLista');
    const ayuda = vd.ent.htmlDe('vdAyuda');
    const headN = vd.ent.correr("document.getElementById('vdN').textContent");
    ok('Ventas del día cuenta 2 equipos · 1 devolución',
       headN.indexOf('2 equipos') >= 0 && headN.indexOf('1 devolución') >= 0, headN);
    ok('Ventas del día pinta pastilla roja y monto negativo −$24,999',
       lista.indexOf('vd-dev') >= 0 && lista.indexOf('−$24,999') >= 0, lista.slice(0, 500));
    ok('attach neto descuenta la devolución (0 de 1 = 0%)',
       ayuda.indexOf('0 de 1') >= 0 && ayuda.indexOf('(0%)') >= 0, ayuda);
  }

  /* ── 5 · Tablero: descuenta seguros/venta y suma +1 dev. en stock ─── */
  const entTab = crearEntorno({
    html: htmlTab, ruta:'/t/tablero.html',
    ls: { hes1217_store: JSON.stringify(STORE), hes1217_empleado: JSON.stringify(GERENTE) }
  });
  ok('tablero arranca sin error', !entTab.err, entTab.err);
  if(!entTab.err){
    // Probar inventario con vendido = -1 (devolución del día sin ventas previas)
    const invHtml = entTab.correr(`
      D._invCloud = true;
      const item = { sku:'100269162', producto:'PURA 80 PRO', precio:24999, _onhand:3, _vendido:-1, _exhibeRaw:1, _ev:0 };
      finalizarStock(item);
      JSON.stringify({ stock: item.stock, row: rowInv(item) });
    `);
    const parsedInv = JSON.parse(invHtml);
    ok('tablero suma +1 al stock cuando vendido = -1 (3 - (-1) = 4)',
       parsedInv.stock === 4, String(parsedInv.stock));
    ok('tablero pinta insignia verde +1 dev. en inventario',
       parsedInv.row.indexOf('+1 dev.') >= 0, parsedInv.row);

    // Probar seguros con signo: -1 y venta negativa formateada
    const segRes = entTab.correr(`
      PROMOS = [{ sku:'100269162', pr:24999, pp:24999 }];
      const s1 = sumaSeguros({ seg: [{ sku:'100269162', anios:1 }, { sku:'100269162', anios:1, signo:-1 }] });
      const sNeg = sumaSeguros({ seg: [{ sku:'100269162', anios:1, signo:-1 }] });
      JSON.stringify({ neto: s1.monto, negTxt: textoSeguros(sNeg), venNeg: textoVenta({ monto:-21551, sin:0 }) });
    `);
    const parsedSeg = JSON.parse(segRes);
    ok('seguro vendido + seguro devuelto del mismo equipo da neto $0',
       parsedSeg.neto === 0, String(parsedSeg.neto));
    ok('seguro devuelto solo se formatea con signo menos limpio (−$...)',
       /^−\$/.test(parsedSeg.negTxt), parsedSeg.negTxt);
    ok('venta neta negativa se formatea con signo menos limpio (−$21,551)',
       parsedSeg.venNeg === '−$21,551', parsedSeg.venNeg);
  }

  if(fallos.length){
    console.log('captura devoluciones: ' + fallos.length + ' fallo(s)');
    fallos.forEach(f => console.log('   · ' + f));
    process.exit(1);
  }
  console.log('captura devoluciones: solo gerencia, autollenado por serie, guarda p_tipo, descuenta attach/venta y regresa +1 stock');
})();
