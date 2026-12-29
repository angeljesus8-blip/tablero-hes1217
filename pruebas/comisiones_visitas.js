/* ============================================================
   Estadística de visitas a Comisiones (solo gerente) — 29-dic-2026
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Qué vigila:
     1 · `comisiones.html` (asesor con PIN) registra la visita en
         `comisiones_visita_registrar` con `p_store` y `p_token`, DESPUÉS de
         pedir `comisiones_lista`, y solo una vez por apertura.
     2 · `comisiones.html` (gerente por correo sin ficha) firma el registro con
         el JWT de la sesión (`Bearer <JWT>`).
     3 · `comisiones.html` (desconocido o sesión ajena) NO llama al registro.
     4 · Si `comisiones_visita_registrar` falla o devuelve 404 (SQL sin pegar),
         la pantalla de comisiones se pinta normal sin aviso de error.
     5 · `admin.html` (gerente) carga `comisiones_visitas_resumen` con la llave,
         muestra la tarjeta con visitas, días, personas con 0 visitas y últimas
         entradas, y cambia el rango al elegir 7 d / 15 d / 30 d.
     6 · `admin.html` (subgerente / rechazo `solo_gerente`) mantiene la tarjeta
         completamente oculta (`display:none`).
     7 · Si el SQL aún no está pegado (PGRST202): el gerente ve el aviso del
         SQL pendiente y el subgerente sigue sin ver la tarjeta.
   Datos inventados: el repo es público.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const raiz = path.join(__dirname, '..');
const htmlComis = fs.readFileSync(path.join(raiz, 'comisiones.html'), 'utf8');
const htmlAdmin = fs.readFileSync(path.join(raiz, 'admin.html'), 'utf8');
const { crearEntorno } = require('./dom.js');

const TOKEN = 'S' + 'v'.repeat(64);
const JWT = 'jwt-gerente-visitas';
const STORE = {
  store_id: '1217', nombre: 'Angelopolis', gas_url: '', gas_token: TOKEN,
  vendedores: [], vence: new Date(Date.now() + 3600000).toISOString()
};
const GERENTE = { empno: '900001', nombre: 'ANA GERENTE', puesto: 'Gerente de Tienda', admin: true };
const SUBGER  = { empno: '900002', nombre: 'BENI SUBGER', puesto: 'Subgerente de Tienda', admin: true };
const ASESOR  = { empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor de Tienda' };

const FILA_ASESOR = [{
  empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor de Tienda',
  venta: 100000, ppto_pct: 35, alcance: 80, gar_pct: 25, gar_pzas: 2,
  gar_elegible: 8, gar_monto: 5000, periodo: 'DIC', periodo_gar: 'DIC',
  actualizado: '2026-12-29T10:00:00Z'
}];

const RESUMEN_OK = {
  ok: true,
  dias: 7,
  desde: '2026-12-27',
  hasta: '2026-12-29',
  inicio_registro: '2026-12-27',
  total_visitas: 3,
  total_faltas: 1,
  total_pendientes_hoy: 1,
  total_laborales_evaluados: 4,
  total_laborales_cumplidos: 3,
  activos_que_entraron: 2,
  total_activos: 3,
  por_persona: [
    {
      empno: '900004', nombre: 'DANI ASESOR', puesto: 'Asesor de Tienda',
      visitas: 1, dias_distintos: 1, faltas: 1, laborales_cumplidos: 1, laborales_evaluados: 2,
      pendiente_hoy: true, tiene_horario: true, ultima_vez: '2026-12-27T16:10:00Z',
      dias_detalle: [
        { dia: '2026-12-27', estado: 'entro',     turno: 'apertura', visto_en: '2026-12-27T16:10:00Z' },
        { dia: '2026-12-28', estado: 'falto',     turno: 'cierre',   visto_en: null },
        { dia: '2026-12-29', estado: 'pendiente', turno: 'cierre',   visto_en: null }
      ]
    },
    {
      empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor de Tienda',
      visitas: 2, dias_distintos: 2, faltas: 0, laborales_cumplidos: 2, laborales_evaluados: 2,
      pendiente_hoy: false, tiene_horario: true, ultima_vez: '2026-12-29T16:10:00Z',
      dias_detalle: [
        { dia: '2026-12-27', estado: 'entro',    turno: 'cierre',   visto_en: '2026-12-27T15:00:00Z' },
        { dia: '2026-12-28', estado: 'descanso', turno: 'descanso', visto_en: null },
        { dia: '2026-12-29', estado: 'entro',    turno: 'apertura', visto_en: '2026-12-29T16:10:00Z' }
      ]
    },
    {
      empno: '900005', nombre: 'LUIS ASESOR', puesto: 'Asesor de Tienda',
      visitas: 0, dias_distintos: 0, faltas: 0, laborales_cumplidos: 0, laborales_evaluados: 0,
      pendiente_hoy: false, tiene_horario: false, ultima_vez: null,
      dias_detalle: [
        { dia: '2026-12-27', estado: 'sin_horario', turno: null, visto_en: null },
        { dia: '2026-12-28', estado: 'sin_horario', turno: null, visto_en: null },
        { dia: '2026-12-29', estado: 'sin_horario', turno: null, visto_en: null }
      ]
    }
  ],
  recientes: [
    { empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor de Tienda', visto_en: '2026-12-29T16:10:00Z', via: 'pin' },
    { empno: '900004', nombre: 'DANI ASESOR',  puesto: 'Asesor de Tienda', visto_en: '2026-12-27T16:10:00Z', via: 'pin' }
  ]
};

const esperar = () => new Promise(r => setTimeout(r, 35));

function supaComis(manda){
  return {
    createClient: () => ({
      auth: { getSession: () => Promise.resolve({ data: { session: { access_token: JWT, user: { email: 'gerente@tienda.mx' } } } }) },
      rpc: (nombre) => Promise.resolve({ data: nombre === 'admin_de' ? manda : null })
    })
  };
}

function abrirComis(opts){
  const llamadas = [];
  const fetchFalso = (url, opciones) => {
    const body = JSON.parse((opciones && opciones.body) || '{}');
    const auth = ((opciones && opciones.headers) || {}).Authorization || '';
    llamadas.push({ url, auth, body });
    if(/\/rpc\/comisiones_visita_registrar$/.test(url)){
      if(opts.fallaVisita === 'red') return Promise.reject(new Error('offline'));
      if(opts.fallaVisita === '404') return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(FILA_ASESOR) });
  };
  const ls = { hes1217_store: JSON.stringify(STORE) };
  if(opts.quien) ls.hes1217_empleado = JSON.stringify(opts.quien);
  const extras = opts.sesion ? { supabase: supaComis(opts.sesion === 'manda') } : {};
  const ent = crearEntorno({ html: htmlComis, ruta: '/t/comisiones.html', fetch: fetchFalso, ls, extras });
  return { ent, llamadas };
}

function abrirAdmin(opts){
  const llamadas = [];
  const supa = {
    createClient: () => ({
      auth: { getSession: async () => ({ data: { session: null }, error: null }) },
      rpc: async (fn, args) => {
        llamadas.push({ fn, args });
        if(fn === 'comisiones_lista') return { data: FILA_ASESOR, error: null };
        if(fn === 'comisiones_visitas_resumen'){
          if(opts.modo === 'pgrst202') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.comisiones_visitas_resumen' } };
          if(opts.modo === 'subgerente') return { data: { ok: false, error: 'solo_gerente' }, error: null };
          return { data: Object.assign({}, RESUMEN_OK, { dias: args.p_dias || 7 }), error: null };
        }
        return { data: [], error: null };
      }
    })
  };
  const ls = {
    hes1217_store: JSON.stringify(STORE),
    hes1217_empleado: JSON.stringify(opts.quien || GERENTE)
  };
  const ent = crearEntorno({ html: htmlAdmin, ruta: '/t/admin.html', ls, extras: { supabase: supa } });
  return { ent, llamadas };
}

(async () => {
  const fallos = [];
  const ok = (t, c, extra) => { if(!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };

  /* ── 1 · Asesor con PIN registra visita después de comisiones_lista ── */
  {
    const { ent, llamadas } = abrirComis({ quien: ASESOR });
    ok('comisiones.html arranca', !ent.err, ent.err);
    await esperar();
    ok('primero pide comisiones_lista', /comisiones_lista$/.test((llamadas[0] || {}).url || ''), JSON.stringify(llamadas));
    const vis = llamadas.filter(x => /comisiones_visita_registrar$/.test(x.url));
    ok('registra 1 visita con p_store y p_token', vis.length === 1 && vis[0].body.p_store === '1217' && vis[0].body.p_token === TOKEN, JSON.stringify(vis));
    ent.correr('registrarVisitaComisiones_()');
    const vis2 = llamadas.filter(x => /comisiones_visita_registrar$/.test(x.url));
    ok('no duplica el registro en la misma apertura', vis2.length === 1, 'total=' + vis2.length);
  }

  /* ── 2 · Gerente dueño por correo firma el registro con su JWT ─────── */
  {
    const { ent, llamadas } = abrirComis({ quien: null, sesion: 'manda' });
    ok('comisiones.html (correo) arranca', !ent.err, ent.err);
    await esperar();
    const vis = llamadas.find(x => /comisiones_visita_registrar$/.test(x.url));
    ok('gerente por correo registra firmando con su JWT', vis && vis.auth === 'Bearer ' + JWT, JSON.stringify(vis));
  }

  /* ── 3 · Desconocido o sesión ajena NO registra visita ─────────────── */
  {
    const { llamadas: l1 } = abrirComis({ quien: null, sesion: null });
    const { llamadas: l2 } = abrirComis({ quien: null, sesion: 'ajena' });
    await esperar();
    ok('sin ficha ni sesión no registra visita', !l1.some(x => /comisiones_visita_registrar/.test(x.url)));
    ok('con sesión ajena no registra visita', !l2.some(x => /comisiones_visita_registrar/.test(x.url)));
  }

  /* ── 4 · Falla de red o 404 en el registro no afecta la pantalla ───── */
  for(const fallaVisita of ['red', '404']){
    const { ent } = abrirComis({ quien: ASESOR, fallaVisita });
    await esperar();
    ok('con fallo ' + fallaVisita + ' en visitas, la comisión sigue pintada', ent.htmlDe('app').indexOf('CARO ASESORA') >= 0);
    ok('y no aparece aviso de error', !ent.els.avisoNube || !ent.els.avisoNube.textContent);
  }

  /* ── 5 · Admin (gerente) ve calendario día por día, faltas y descansos */
  {
    const { ent, llamadas } = abrirAdmin({ quien: GERENTE, modo: 'gerente' });
    ok('admin.html arranca', !ent.err, ent.err);
    await ent.correr('cargarComisionesCloud()');
    await esperar();
    const ll = llamadas.find(x => x.fn === 'comisiones_visitas_resumen');
    ok('Admin llama comisiones_visitas_resumen con llave y 7 días por defecto',
       ll && ll.args.p_store === '1217' && ll.args.p_token === TOKEN && ll.args.p_dias === 7,
       JSON.stringify(ll));
    ok('la tarjeta es visible para el gerente', ent.el('comisVisitasCard').style.display === '');
    const resTxt = ent.htmlDe('comisVisitasResumen');
    ok('pinta resumen laboral (3 de 4, 1 falta, 1 pendiente hoy, desde 27 dic)',
       /3 de 4<\/b> días laborales/.test(resTxt) && /1 falta/.test(resTxt) && /1<\/b> pendiente hoy/.test(resTxt) && /27 dic/.test(resTxt),
       resTxt);
    const listTxt = ent.htmlDe('comisVisitasLista');
    ok('marca falta roja en el día trabajado sin revisión (Lun 28) y hoy pendiente (Mar 29)',
       /DANI ASESOR/.test(listTxt) && /vis-dia falto/.test(listTxt) && /Faltó revisar: Lun 28/.test(listTxt) && /vis-dia pend/.test(listTxt),
       listTxt);
    ok('marca descanso en gris (D) sin contar falta (CARO ASESORA al corriente)',
       /CARO ASESORA/.test(listTxt) && /2\/2 al corriente/.test(listTxt) && /vis-dia desc/.test(listTxt),
       listTxt);
    ok('marca sin horario sin inventar falta (LUIS ASESOR)',
       /LUIS ASESOR/.test(listTxt) && /Sin horario/.test(listTxt) && /vis-dia sin/.test(listTxt),
       listTxt);
    ok('muestra desplegable de últimos días revisados', ent.el('comisVisitasRecWrap').style.display === '' && /DANI ASESOR/.test(ent.htmlDe('comisVisitasRecientes')));

    // Cambiar a 30 días
    await ent.correr('cargarVisitasComisiones(30)');
    const ll30 = llamadas.filter(x => x.fn === 'comisiones_visitas_resumen').pop();
    ok('al tocar 30 d vuelve a pedir con p_dias=30', ll30 && ll30.args.p_dias === 30 && /30 días/.test(ent.htmlDe('comisVisitasResumen')));
  }

  /* ── 6 · Admin (subgerente): tarjeta oculta por respuesta del servidor */
  {
    const { ent } = abrirAdmin({ quien: SUBGER, modo: 'subgerente' });
    await ent.correr('cargarComisionesCloud()');
    await esperar();
    ok('subgerente NO ve la tarjeta de visitas', ent.el('comisVisitasCard').style.display === 'none', ent.el('comisVisitasCard').style.display);
  }

  /* ── 7 · SQL sin pegar (PGRST202): avisa al gerente, oculta al subger */
  {
    const g = abrirAdmin({ quien: GERENTE, modo: 'pgrst202' });
    await g.ent.correr('cargarComisionesCloud()');
    await esperar();
    ok('sin SQL, gerente ve aviso del archivo SQL', g.ent.el('comisVisitasCard').style.display === '' && /comisiones_visitas\.sql/.test(g.ent.el('comisVisitasResumen').textContent || ''));

    const s = abrirAdmin({ quien: SUBGER, modo: 'pgrst202' });
    await s.ent.correr('cargarComisionesCloud()');
    await esperar();
    ok('sin SQL, subgerente sigue sin ver la tarjeta', s.ent.el('comisVisitasCard').style.display === 'none');
  }

  if(fallos.length){
    console.log('comisiones · visitas: ' + fallos.length + ' fallo(s)');
    fallos.forEach(f => console.log('   · ' + f));
    process.exit(1);
  }
  console.log('comisiones · visitas: registro con sesión (PIN y correo), anti-fallo y tarjeta solo gerente OK');
})();
