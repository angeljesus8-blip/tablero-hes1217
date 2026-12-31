// Prueba de lógica pura del calendario y reglas de vacaciones (horarios.html · v388).
// Sin datos reales del equipo: solo nombres de ejemplo.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'horarios.html'), 'utf8');

// Extraer las funciones puras para probarlas en Node
const ini = html.indexOf('function vacDiasEntre_');
const fin = html.indexOf('function vacNavMes_');
assert(ini > 0 && fin > ini, 'No se encontraron las funciones puras de vacaciones');

const _vac = { anio: 2027, datos: null };
const codigo = html.slice(ini, fin);
// eslint-disable-next-line no-new-func
const fn = new Function('_vac', codigo + '\nreturn { vacDiasEntre_, vacFechaLarga_, vacReglaTexto_, vacTipoSugerido_, vacValidarLocal_ };');
const api = fn(_vac);

assert.strictEqual(api.vacDiasEntre_('2027-02-01', '2027-02-06'), 6);
assert.strictEqual(api.vacDiasEntre_('2027-02-06', '2027-02-01'), 0);

_vac.datos = {
  bloqueos: [
    { nombre: 'Semana Santa 2027 (SEP/DOF)', fecha_inicio: '2027-03-22', fecha_fin: '2027-04-03', activo: true },
    { nombre: 'Diciembre 2027', fecha_inicio: '2027-12-01', fecha_fin: '2027-12-31', activo: true },
  ],
  mi_saldo: {
    dias_total: 14,
    dias_aprobados: 0,
    dias_pendientes: 0,
    bloques_fijos: [6, 6],
    dias_sueltos: 2,
    periodos6_usados: 0,
    sueltos_usados: 0,
    min_separacion: 0,
  },
  solicitudes: [
    { es_mia: false, nombre: 'Compa A', estado: 'aprobada', fecha_inicio: '2027-04-10', fecha_fin: '2027-04-15', creada_en: '2027-01-02T10:00:00Z' },
    { es_mia: false, nombre: 'Compa B', estado: 'pendiente', fecha_inicio: '2027-05-01', fecha_fin: '2027-05-06', creada_en: '2027-01-02T11:00:00Z' },
  ],
};

// Bloqueo por fecha restringida
assert.strictEqual(api.vacValidarLocal_('2027-12-05', '2027-12-10', 'periodo6').ok, false);
assert.strictEqual(api.vacValidarLocal_('2027-03-23', '2027-03-28', 'periodo6').ok, false);

// Bloque fijo debe ser 6
assert.strictEqual(api.vacValidarLocal_('2027-02-01', '2027-02-05', 'periodo6').ok, false);
assert.strictEqual(api.vacValidarLocal_('2027-02-01', '2027-02-06', 'periodo6').ok, true);

// Prioridad: aprobada de otro bloquea, pendiente de otro avisa
assert.strictEqual(api.vacValidarLocal_('2027-04-12', '2027-04-17', 'periodo6').ok, false);
const w = api.vacValidarLocal_('2027-05-01', '2027-05-06', 'periodo6');
assert.strictEqual(w.ok, true);
assert.strictEqual(w.warn, true);
assert(w.txt.includes('Compa B'));

// Sugerencia de tipo cuando ya usó 2x6
_vac.datos.mi_saldo.periodos6_usados = 2;
assert.strictEqual(api.vacTipoSugerido_(_vac.datos.mi_saldo), 'suelto');
assert.strictEqual(api.vacValidarLocal_('2027-06-10', '2027-06-11', 'suelto').ok, true);
assert.strictEqual(api.vacValidarLocal_('2027-06-10', '2027-06-12', 'suelto').ok, false);

// Modificar / liberar días de aprobadas: solo gerente
assert(/async function vacGuardarModif_\([^)]*\)\s*\{\s*if \(!esGerenteTienda_\(\)\) return;/.test(html), 'vacGuardarModif_ debe exigir gerente');
assert(/async function vacAnular_\([^)]*\)\s*\{\s*if \(!esGerenteTienda_\(\)\) return;/.test(html), 'vacAnular_ debe exigir gerente');

console.log('horario_vacaciones.js OK');
