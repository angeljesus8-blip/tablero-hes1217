/* ============================================================
   Horario: solicitudes de cambio de horario (27-dic-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Comprueba:
     1 · Asesor con PIN en la 1217: ve sus solicitudes (por `solicitudes_horario_mias`
         con `p_token`), escapa HTML, crea solicitud (`solicitud_horario_crear`),
         cancela pendiente (`solicitud_horario_cancelar`) y nunca llama la lista
         de gerencia ni lee tablas directo.
     2 · Gerente y Subgerente con PIN en la 1217: ven la bandeja con contador
         (`solicitudes_horario_lista`), aprueban/rechazan con nota opcional
         (`solicitud_horario_resolver`) y despliegan las resueltas recientes.
     3 · Otra tienda (planeador multi-tienda): el panel queda oculto y no hace
         ninguna llamada RPC de solicitudes.
     4 · Sin el SQL pegado (PGRST202): el panel se oculta sin romper el horario.
     5 · Mientras el formulario está abierto, `solEnUso_()` protege contra
         repintados automáticos.
   Datos de mentira: este repo es público.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'horarios.html'), 'utf8');
const { crearEntorno } = require('./dom.js');

const TOKEN = 'S' + 'b'.repeat(64);
const EQUIPO = {
  horaApertura: 10, horaCierre: 21,
  gerentes: [
    { key: 'G1', nombre: 'ANA GERENTE', cargo: 'Gerente de Tienda', emp: '900001', descFijo: 5 },
    { key: 'G2', nombre: 'LUIS SUBGERENTE', cargo: 'Subgerente de Tienda', emp: '900002', descFijo: 2 },
  ],
  asesores: [
    { key: 'A1', nombre: 'CARO ASESORA', cargo: 'Asesor', emp: '900003', descFijo: 3 },
  ],
};

async function arrancarCon({ storeId = '1217', emp, gerenciaOk = false, mias = [], lista = [], sinSql = false }) {
  const rpcs = [], tablas = [];
  let miasAct = mias.slice();
  let listaAct = lista.slice();
  const supa = {
    createClient: () => ({
      auth: {
        getSession: async () => ({ data: { session: null } }),
        getUser: async () => ({ data: { user: null } }),
        signOut: async () => ({}),
      },
      from: (t) => {
        tablas.push(t);
        const q = {
          select() { return q; }, eq() { return q; }, or() { return q; },
          order() { return Promise.resolve({ data: [], error: null }); },
          maybeSingle: async () => ({ data: null, error: null }),
          upsert: async () => ({ error: null }),
        };
        return q;
      },
      rpc: async (fn, args) => {
        rpcs.push({ fn, args });
        if (fn === 'gerencia_ok') return { data: gerenciaOk === true, error: null };
        if (fn === 'horario_config_leer') return { data: args.p_clave === 'equipo' ? EQUIPO : null, error: null };
        if (fn === 'encargos_gerencia_lista' || fn === 'tareas_hechas_gerencia_lista' || fn === 'tareas_asignadas_mias') {
          return { data: [], error: null };
        }
        if (fn === 'horario_equipo') return { data: { equipo: EQUIPO, historial: {}, excepciones: {}, semanas_guardadas: {} }, error: null };
        if (fn === 'solicitudes_horario_mias') {
          if (sinSql) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
          return { data: miasAct, error: null };
        }
        if (fn === 'solicitudes_horario_lista') {
          if (sinSql) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
          return { data: listaAct, error: null };
        }
        if (fn === 'solicitud_horario_crear') {
          const nueva = {
            id: 99, fecha: args.p_fecha, tipo: args.p_tipo, detalle: args.p_detalle,
            estado: 'pendiente', creada_en: '2026-12-27T18:00:00Z',
          };
          miasAct = [nueva, ...miasAct];
          return { data: { ok: true, id: 99 }, error: null };
        }
        if (fn === 'solicitud_horario_cancelar') {
          miasAct = miasAct.map(x => x.id === args.p_id ? { ...x, estado: 'cancelada' } : x);
          return { data: { ok: true }, error: null };
        }
        if (fn === 'solicitud_horario_resolver') {
          listaAct = listaAct.map(x => x.id === args.p_id
            ? { ...x, estado: args.p_estado, nota_gerencia: args.p_nota, resuelta_por_nombre: 'LUIS' }
            : x);
          return { data: { ok: true, estado: args.p_estado }, error: null };
        }
        return { data: null, error: null };
      },
    }),
  };
  const store = JSON.stringify({
    store_id: storeId, nombre: storeId === '1217' ? 'Angelopolis' : 'Otra',
    gas_token: TOKEN, vence: new Date(Date.now() + 3600000).toISOString(),
  });
  const ent = crearEntorno({
    html,
    ruta: '/tablero-hes1217/horarios.html',
    ls: { hes1217_store: store, hes1217_role: 'asesor', hes1217_empleado: JSON.stringify(emp) },
    extras: { supabase: supa, confirm: () => true },
  });
  if (ent.err) return { error: ent.err };
  try { await ent.correr('arrancar()'); } catch (e) { return { error: (e && e.message) || String(e) }; }
  await new Promise(r => setTimeout(r, 20));
  return { ent, rpcs, tablas };
}

(async () => {
  const fallos = [];
  const ok = (t, c, extra) => { if (!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };

  /* 1 · Asesor con PIN en la 1217 */
  {
    const r = await arrancarCon({
      emp: { empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor', admin: false },
      mias: [
        { id: 10, fecha: '2026-12-30', tipo: 'turno', detalle: 'Cita <img src=x onerror=1>', estado: 'pendiente' },
        { id: 11, fecha: '2026-12-28', tipo: 'permiso', detalle: 'Trámite', estado: 'aprobada', resuelta_por_nombre: 'ANA', nota_gerencia: 'Sin problema' },
      ],
    });
    ok('1 arranca asesor', !r.error, r.error);
    if (!r.error) {
      ok('1 pide solicitudes_horario_mias con p_token', r.rpcs.some(x => x.fn === 'solicitudes_horario_mias' && x.args.p_token === TOKEN));
      ok('1 nunca llama solicitudes_horario_lista ni tablas', !r.rpcs.some(x => x.fn === 'solicitudes_horario_lista') && r.tablas.length === 0);
      const panelHtml = r.ent.correr("document.getElementById('panel-sol').innerHTML");
      ok('1 muestra el panel y escapa HTML en detalle', panelHtml.includes('Solicitud de cambio de horario') && panelHtml.includes('&lt;img src=x onerror=1&gt;') && !panelHtml.includes('<img src=x'));
      ok('1 muestra nota y quién aprobó', panelHtml.includes('Aprobada por ANA') && panelHtml.includes('Sin problema'));

      // Abrir formulario, revisar solEnUso_, y crear solicitud
      r.ent.correr('solToggleForm_(true)');
      ok('5 solEnUso_ protege mientras el formulario está abierto', r.ent.correr('solEnUso_()') === true);
      r.ent.correr("document.getElementById('sol-fecha').value = '2027-01-03'; document.getElementById('sol-tipo').value = 'descanso'; document.getElementById('sol-detalle').value = 'Cambiar descanso al sábado';");
      await r.ent.correr('solEnviar_()');
      const cr = r.rpcs.find(x => x.fn === 'solicitud_horario_crear');
      ok('1 crear manda p_token, fecha, tipo y detalle', cr && cr.args.p_token === TOKEN && cr.args.p_fecha === '2027-01-03' && cr.args.p_tipo === 'descanso' && cr.args.p_detalle === 'Cambiar descanso al sábado', JSON.stringify(cr));
      ok('1 al enviar cierra formulario y avisa', r.ent.correr('_sol.formAbierto') === false && r.ent.correr("document.getElementById('panel-sol').innerHTML").includes('Solicitud enviada'));

      // Cancelar solicitud pendiente
      await r.ent.correr('solCancelar_(10)');
      const ca = r.rpcs.find(x => x.fn === 'solicitud_horario_cancelar');
      ok('1 cancelar manda p_token y p_id', ca && ca.args.p_token === TOKEN && ca.args.p_id === 10, JSON.stringify(ca));
    }
  }

  /* 2 · Subgerente con PIN en la 1217: ve bandeja, puede pedir, NO puede autoaprobarse y SÍ puede cancelar la suya */
  {
    const r = await arrancarCon({
      emp: { empno: '900002', nombre: 'LUIS SUBGERENTE', puesto: 'Subgerente de Tienda', admin: true },
      gerenciaOk: true,
      lista: [
        { id: 20, empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor', fecha: '2026-12-30', tipo: 'intercambio', detalle: 'Cambio con <b>compañero</b>', estado: 'pendiente' },
        { id: 22, empno: '900002', nombre: 'LUIS SUBGERENTE', puesto: 'Subgerente de Tienda', fecha: '2027-01-02', tipo: 'descanso', detalle: 'Mover descanso propio', estado: 'pendiente' },
        { id: 21, empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor', fecha: '2026-12-26', tipo: 'permiso', detalle: 'Médico', estado: 'rechazada', resuelta_por_nombre: 'ANA', nota_gerencia: 'Sin cobertura' },
      ],
    });
    ok('2 arranca subgerente con PIN', !r.error, r.error);
    if (!r.error) {
      ok('2 llama solicitudes_horario_lista con p_token', r.rpcs.some(x => x.fn === 'solicitudes_horario_lista' && x.args.p_token === TOKEN));
      const htmlGer = r.ent.correr("document.getElementById('panel-sol').innerHTML");
      ok('2 subgerente SÍ ve el botón + Pedir cambio', r.ent.correr('solPuedePedir_()') === true && htmlGer.includes('+ Pedir cambio'));
      ok('2 muestra bandeja con contador de pendientes y escapa HTML', htmlGer.includes('Solicitudes de cambio') && htmlGer.includes('2 pendientes') && htmlGer.includes('&lt;b&gt;compañero&lt;/b&gt;'));
      ok('2 en su propia solicitud NO ve Aprobar/Rechazar y SÍ ve Cancelar', htmlGer.includes('Tu solicitud · esperando respuesta de gerencia') && htmlGer.includes('solCancelar_(22,this)') && !htmlGer.includes("solResolver_(22,"));
      ok('2 oculta resueltas hasta desplegarlas', !htmlGer.includes('Sin cobertura') && htmlGer.includes('Ver resueltas recientes (1)'));
      r.ent.correr('solToggleResueltas_()');
      ok('2 al desplegar muestra resueltas', r.ent.correr("document.getElementById('panel-sol').innerHTML").includes('Sin cobertura'));

      // Aprobar solicitud de asesora con nota
      r.ent.correr("document.getElementById('sol-nota-20').value = 'Aprobado, ajusto el martes';");
      await r.ent.correr("solResolver_(20, 'aprobada')");
      const res = r.rpcs.find(x => x.fn === 'solicitud_horario_resolver');
      ok('2 resolver manda p_token, id, estado y nota', res && res.args.p_token === TOKEN && res.args.p_id === 20 && res.args.p_estado === 'aprobada' && res.args.p_nota === 'Aprobado, ajusto el martes', JSON.stringify(res));
      ok('2 recuerda ajustar el horario', r.ent.correr("document.getElementById('panel-sol').innerHTML").includes('Cambiar días'));
    }
  }

  /* 2b · Gerente con PIN en la 1217: NO ve + Pedir cambio y SÍ resuelve la del subgerente */
  {
    const r = await arrancarCon({
      emp: { empno: '900001', nombre: 'ANA GERENTE', puesto: 'Gerente de Tienda', admin: true },
      gerenciaOk: true,
      lista: [
        { id: 22, empno: '900002', nombre: 'LUIS SUBGERENTE', puesto: 'Subgerente de Tienda', fecha: '2027-01-02', tipo: 'descanso', detalle: 'Mover descanso', estado: 'pendiente' },
      ],
    });
    ok('2b arranca gerente con PIN', !r.error, r.error);
    if (!r.error) {
      const htmlG = r.ent.correr("document.getElementById('panel-sol').innerHTML");
      ok('2b gerente NO ve + Pedir cambio', r.ent.correr('solPuedePedir_()') === false && !htmlG.includes('+ Pedir cambio'));
      ok('2b gerente SÍ puede aprobar/rechazar la del subgerente', htmlG.includes("solResolver_(22,'aprobada'") && htmlG.includes("solResolver_(22,'rechazada'"));
    }
  }

  /* 3 · Otra tienda (multi-tienda): panel oculto, cero llamadas */
  {
    const r = await arrancarCon({
      storeId: '9999',
      emp: { empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor', admin: false },
    });
    ok('3 arranca otra tienda', !r.error, r.error);
    if (!r.error) {
      ok('3 oculta panel y no llama RPCs de solicitudes', r.ent.correr("document.getElementById('panel-sol').style.display") === 'none' && !r.rpcs.some(x => x.fn.startsWith('solicitud')));
    }
  }

  /* 4 · SQL sin pegar (PGRST202): se oculta sin error visible */
  {
    const r = await arrancarCon({
      emp: { empno: '900003', nombre: 'CARO ASESORA', puesto: 'Asesor', admin: false },
      sinSql: true,
    });
    ok('4 arranca sin SQL', !r.error, r.error);
    if (!r.error) {
      ok('4 se oculta limpio ante PGRST202', r.ent.correr('_sol.sinSql') === true && r.ent.correr("document.getElementById('panel-sol').style.display") === 'none');
    }
  }

  if (fallos.length) {
    console.error('FALLA · horario_solicitudes:\n  - ' + fallos.join('\n  - '));
    process.exit(1);
  }
  console.log('horario solicitudes: equipo y subgerente piden con su PIN; nadie aprueba su propia solicitud; gerente no pide y resuelve las del equipo y subgerente; oculto fuera de 1217 y sin SQL');
})();
