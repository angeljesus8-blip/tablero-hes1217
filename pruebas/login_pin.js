/* ============================================================
   Entrar con número + PIN personal, y la sesión del día (30-nov-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`. El servidor está probado aparte
   (pruebas/sql_pin_diario.mjs, con Postgres de verdad); aquí se prueba la
   PANTALLA contra respuestas con la forma exacta que da la base.

     1 · Primera vez en el teléfono: número → PIN, sin preguntarle nada al
         servidor hasta tener los dos.
     2 · PIN bueno: la sesión guarda la llave PERSONAL (en gas_token, que es lo
         que leen las demás pantallas), su vencimiento, quién entró, y el número
         queda recordado.
     3 · Sin PIN todavía: código de alta (8) → PIN nuevo → confirmarlo; si no
         coinciden, se vuelve a pedir; luego `pin_crear` con lo tecleado.
     4 · Con el número recordado arranca en el PIN; «Cambiar número» lo olvida.
     5 · Al abrir: sesión sin vencimiento (de antes del PIN) o vencida → pide
         el PIN y lo dice; vigente → entra al menú.
     6 · Salir cierra la sesión EN EL SERVIDOR (sesion_cerrar con su llave).
     7 · continuidad.js: una pantalla con la sesión vencida manda al menú; con
         sesión vigente, o sin sesión del tablero, o ya en el menú, no hace nada.
   Datos de mentira: este repo es público.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { crearEntorno } = require('./dom.js');
const raiz = path.join(__dirname, '..');
const fallos = [];
const ok = (t, c, extra) => { if(!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };

const TOKEN = 'S' + 'a'.repeat(64);
const FILA = { store_id:'1217', nombre:'Angelópolis', ciudad:'Puebla', gas_url:null,
  vendedores:['Jorge Medina Rejón','Elena Navarro Gálvez'], emp_no:'100001', emp_nombre:'Jorge Medina Rejón',
  emp_puesto:'asesor', emp_admin:false, gas_token:TOKEN, hoja_auth:'', sheet_url:'', sku_reparacion:'',
  vence: new Date(Date.now() + 3600000).toISOString() };

(async () => {
  const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
  function entorno(ls, respuestas){
    const llamadas = [];
    const sbFalso = {
      rpc: (fn, args) => { llamadas.push([fn, args]); const r = (respuestas || {})[fn]; return Promise.resolve(typeof r === 'function' ? r(args) : (r || { data: null, error: null })); },
      from: () => { llamadas.push(['from']); return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }), maybeSingle: () => Promise.resolve({ data: null }) }) }) }; },
      auth: { getSession: () => Promise.resolve({ data: { session: null } }), signOut: () => Promise.resolve({}),
              onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) }
    };
    const ent = crearEntorno({ html, ruta: '/t/index.html', ls: ls || {}, extras: { supabase: { createClient: () => sbFalso } } });
    return { ent, llamadas, nombres: () => llamadas.map((x) => x[0]) };
  }
  // pinKey manda al servidor sin esperar (como un dedo en la pantalla): entre tecla y tecla se dejan terminar las promesas
const respira = () => new Promise((r) => setTimeout(r, 0));
const teclea = async (ent, digitos) => { for (const d of digitos) { ent.correr("pinKey('" + d + "')"); await respira(); await respira(); } };

  /* 1 y 2 · Número, luego PIN */
  {
    const { ent, llamadas, nombres } = entorno({}, { login_pin: { data: { ok: true, fila: FILA }, error: null } });
    ok('index.html arranca', !ent.err, ent.err);
    if (!ent.err) {
      await ent.correr('init()');
      ok('sin número recordado, pide el número', ent.correr('modo') === 'numero' && /número de empleado/.test(ent.el('pinSub').textContent), ent.correr('modo'));
      await teclea(ent, '100001');
      ok('al completar el número pasa al PIN, sin llamar al servidor', ent.correr('modo') === 'pin' && nombres().length === 0, nombres().join(','));
      ok('el PIN dice para qué número es', /100001/.test(ent.el('pinSub').textContent), ent.el('pinSub').textContent);
      await teclea(ent, '482913');
      const l = llamadas.find((x) => x[0] === 'login_pin');
      ok('manda número y PIN a login_pin', l && l[1].p_empno === '100001' && l[1].p_pin === '482913', JSON.stringify(l));
      const cfg = ent.lsJson('hes1217_store'), quien = ent.lsJson('hes1217_empleado');
      ok('la sesión guarda la llave PERSONAL en gas_token', cfg && cfg.gas_token === TOKEN, JSON.stringify(cfg));
      ok('…y su vencimiento', cfg && cfg.vence === FILA.vence);
      ok('…la tienda y la lista del equipo', cfg && cfg.store_id === '1217' && cfg.vendedores.length === 2);
      ok('quién entró queda guardado', quien && quien.empno === '100001' && quien.nombre === 'Jorge Medina Rejón');
      ok('el número queda recordado para mañana', ent.LS.hes1217_numero === '100001');
      ok('entra al menú', ent.el('mainMenu').style.display === 'block');
    }
  }

  /* 3 · Primera vez: código de alta, PIN nuevo, confirmación */
  {
    const { ent, llamadas } = entorno({ hes1217_numero: '100002' }, {
      login_pin: { data: { ok: false, error: 'sin_pin' }, error: null },
      pin_crear: { data: { ok: true, fila: Object.assign({}, FILA, { emp_no: '100002', emp_nombre: 'Elena Navarro Gálvez' }) }, error: null } });
    if (!ent.err) {
      await ent.correr('init()');
      ok('con número recordado arranca en el PIN', ent.correr('modo') === 'pin');
      await teclea(ent, '111222');
      ok('sin PIN todavía → pide el código de alta (8 dígitos visibles)', ent.correr('modo') === 'codigo' && ent.el('pd7').style.display === '', ent.correr('modo'));
      await teclea(ent, '12345678');
      ok('después del código, pide crear el PIN', ent.correr('modo') === 'nuevo' && ent.el('pd7').style.display === 'none');
      await teclea(ent, '731905');
      ok('y confirmarlo', ent.correr('modo') === 'confirmar');
      await teclea(ent, '731906');
      ok('si no coinciden, lo vuelve a pedir y lo dice', ent.correr('modo') === 'nuevo' && /No coinciden/.test(ent.el('pinErr').textContent));
      ok('…sin haber llamado a pin_crear', !llamadas.some((x) => x[0] === 'pin_crear'));
      await teclea(ent, '731905'); await teclea(ent, '731905');
      const c = llamadas.find((x) => x[0] === 'pin_crear');
      ok('pin_crear con número, código y PIN', c && c[1].p_empno === '100002' && c[1].p_codigo === '12345678' && c[1].p_pin === '731905', JSON.stringify(c));
      ok('y entra con su sesión', (ent.lsJson('hes1217_store') || {}).gas_token === TOKEN);
    }
  }

  /* 3b · Código inválido y PIN débil: se dicen y se vuelve al paso correcto */
  {
    const { ent } = entorno({ hes1217_numero: '100002' }, {
      login_pin: { data: { ok: false, error: 'sin_pin' }, error: null },
      pin_crear: { data: { ok: false, error: 'codigo_invalido' }, error: null } });
    if (!ent.err) {
      await ent.correr('init()'); await teclea(ent, '111222'); await teclea(ent, '12345678'); await teclea(ent, '731905'); await teclea(ent, '731905');
      ok('código inválido → de vuelta al código, con aviso', ent.correr('modo') === 'codigo' && /no es válido/.test(ent.el('pinErr').textContent));
    }
  }

  /* 3c · «¿Primera vez?» lleva directo al código, sin inventar un PIN */
  {
    const { ent, llamadas } = entorno({ hes1217_numero: '100003' });
    if (!ent.err) {
      await ent.correr('init()');
      ok('en el PIN se ofrece «¿Primera vez?»', ent.el('pinPrimeraVez').style.display === '');
      await ent.correr('irACodigo()');
      ok('«¿Primera vez?» lleva al código de alta sin llamar al servidor', ent.correr('modo') === 'codigo' && llamadas.length === 0);
      ok('…y ahí ya no se ofrece', ent.el('pinPrimeraVez').style.display === 'none');
    }
  }

  /* 4 · Cambiar número */
  {
    const { ent } = entorno({ hes1217_numero: '100001' });
    if (!ent.err) {
      await ent.correr('init()');
      ok('se ofrece «¿No eres tú?»', ent.el('pinCambiarNum').style.display === '');
      await ent.correr('cambiarNumero()');
      ok('«Cambiar número» olvida el número y lo pide', ent.correr('modo') === 'numero' && !('hes1217_numero' in ent.LS));
    }
  }

  /* 5 · Al abrir la app */
  const conSesion = (vence) => ({ hes1217_numero: '100001', hes1217_role: 'asesor',
    hes1217_store: JSON.stringify(Object.assign({ store_id: '1217', nombre: 'x', gas_token: TOKEN, vendedores: ['a'] }, vence === undefined ? {} : { vence })),
    hes1217_empleado: JSON.stringify({ empno: '100001', nombre: 'Jorge Medina Rejón' }) });
  for (const [caso, vence, esperaMenu, texto] of [
    ['sesión SIN vencimiento (de antes del PIN)', undefined, false, /PIN personal/],
    ['sesión vencida', new Date(Date.now() - 60000).toISOString(), false, /23:00/],
    ['sesión vigente', new Date(Date.now() + 3600000).toISOString(), true, null]]) {
    const { ent } = entorno(conSesion(vence));
    if (ent.err) continue;
    await ent.correr('init()');
    const enMenu = ent.el('mainMenu').style.display === 'block';
    ok(caso + (esperaMenu ? ': entra al menú' : ': pide el PIN y lo dice'), enMenu === esperaMenu && (!texto || texto.test(ent.el('pinErr').textContent)), ent.el('pinErr').textContent);
    if (!esperaMenu) ok(caso + ': borra la sesión vieja del teléfono', !('hes1217_store' in ent.LS));
  }

  /* 6 · Salir cierra en el servidor */
  {
    const { ent, llamadas } = entorno(conSesion(new Date(Date.now() + 3600000).toISOString()));
    if (!ent.err) {
      await ent.correr('init()'); await ent.correr('doLogout()');
      const s = llamadas.find((x) => x[0] === 'sesion_cerrar');
      ok('salir llama sesion_cerrar con la llave de la sesión', s && s[1].p_token === TOKEN, JSON.stringify(llamadas.map((x) => x[0])));
      ok('…y vuelve a la pantalla del PIN, recordando el número', ent.correr('modo') === 'pin' && ent.LS.hes1217_numero === '100001');
    }
  }

  /* 7 · continuidad.js: la revisión de las 23:00 en las demás pantallas */
  {
    const cont = fs.readFileSync(path.join(raiz, 'continuidad.js'), 'utf8');
    const bloque = cont.slice(cont.indexOf('La sesión del día'));
    const js = bloque.slice(bloque.indexOf('(function(){'));
    function corre(ruta, ls) {
      let fue = null;
      const caja = { console, Date, JSON, setInterval(){}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null) },
        location: { pathname: ruta, replace: (u) => { fue = u; } },
        document: { hidden: false, addEventListener(){} }, window: { addEventListener(){} } };
      vm.createContext(caja); vm.runInContext(js, caja);
      return fue;
    }
    const vencida = conSesion(new Date(Date.now() - 60000).toISOString()), vigente = conSesion(new Date(Date.now() + 3600000).toISOString());
    ok('tablero con sesión vencida → al menú', corre('/t/tablero.html', vencida) === 'index.html');
    ok('captura con sesión SIN vencimiento → al menú', corre('/t/captura_series.html', conSesion(undefined)) === 'index.html');
    ok('tablero con sesión vigente → se queda', corre('/t/tablero.html', vigente) === null);
    ok('sin sesión del tablero (Horarios con su propio login) → no hace nada', corre('/t/horarios.html', {}) === null);
    ok('en el menú no redirige (ahí init pide el PIN)', corre('/t/index.html', vencida) === null && corre('/t/', vencida) === null);
  }

  if(fallos.length){
    console.error('FALLA · login_pin:\n  - ' + fallos.join('\n  - '));
    process.exit(1);
  }
  console.log('login pin: número y luego PIN, primera vez con código de alta, la sesión del día vence a las 23:00 en todas las pantallas y salir la cierra en el servidor');
})();
