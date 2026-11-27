// Simulación de seguridad (Ola 3 / Paso 3A): lista blanca Api_Offline, límite de códigos Auth,
// permiso LECTURA_CORTANA solo lectura y escapes XSS en js_nucleo.html. No toca Google Sheets.
// Uso: node pruebas/sim_seguridad.js apps-script
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const crypto = require('crypto');

const DIR = process.argv[2] || 'apps-script';

function crearLibro(def) {
  const hojas = {};
  for (const n in def) hojas[n] = hojaMem(n, def[n]);
  return {
    getSheetByName: (n) => hojas[n] || null,
    insertSheet: (n) => (hojas[n] = hojaMem(n, [[]])),
    _h: hojas,
  };
}

function hojaMem(nombre, datos) {
  const d = datos.map((r) => r.slice());
  const sh = {
    getName: () => nombre,
    getLastRow: () => d.length,
    getLastColumn: () => (d.length ? d[0].length : 0),
    getRange: (r, c, nr, nc) => {
      nr = nr || 1;
      nc = nc || 1;
      return {
        getValues: () => {
          const o = [];
          for (let i = 0; i < nr; i++) {
            const fila = [];
            for (let j = 0; j < nc; j++) {
              const v = (d[r - 1 + i] || [])[c - 1 + j];
              fila.push(v === undefined ? '' : v);
            }
            o.push(fila);
          }
          return o;
        },
        setValues: (v) => {
          for (let i = 0; i < nr; i++) {
            d[r - 1 + i] = d[r - 1 + i] || [];
            for (let j = 0; j < nc; j++) d[r - 1 + i][c - 1 + j] = v[i][j];
          }
        },
        setValue: (v) => {
          d[r - 1] = d[r - 1] || [];
          d[r - 1][c - 1] = v;
        },
        setFontWeight() { return this; },
        setBackground() { return this; },
        setFontColor() { return this; },
      };
    },
    appendRow: (row) => { d.push(row.slice()); },
    deleteRow: (idx) => { d.splice(idx - 1, 1); },
    setFrozenRows() {},
    insertColumnAfter() {},
    _d: d,
  };
  return sh;
}

const memCache = {};
const props = {};
const H = {
  USUARIOS: [[
    'id_usuario', 'nombre_completo', 'correo', 'usuario', 'rol', 'codigo_personal',
    'estado', 'horario_id', 'password_hash', 'password_salt', 'cuenta_activada',
    'token_codigo', 'token_expira', 'intentos_fallidos', 'bloqueado_hasta'
  ]],
  ROLES_PERMISOS: [[
    'clave_permiso', 'descripcion', 'ADMIN', 'TECNICO', 'CORTANA'
  ]],
  SESIONES: [['token_sesion', 'id_usuario', 'creada', 'expira']],
  SESIONES_DISPOSITIVO: [['token_dispositivo', 'id_usuario', 'dispositivo', 'creada', 'expira', 'ultimo_uso', 'activa']],
  SYNC_LOG: [['op_id', 'id_usuario', 'tipo', 'ts_dispositivo', 'recibida', 'resultado', 'detalle']],
  HORARIOS: [['horario_id', 'nombre_horario', 'dias_aplicables', 'hora_entrada', 'hora_salida', 'usuario_id_asignado', 'activo']],
  CONFIG_SISTEMA: [['clave', 'valor']],
  LOG_AUDITORIA: [['timestamp', 'id_usuario', 'correo_ejecuta', 'accion', 'entidad', 'id_entidad_afectada', 'valor_anterior', 'valor_nuevo']],
  CATALOGO_TAREAS_DIARIAS: [['tarea_id', 'nombre_tarea', 'tipo', 'area_o_equipo_asociado', 'orden_cola', 'activo', 'requiere_pasos', 'bloqueo_estricto', 'periodicidad_dias', 'fecha_referencia'],
    ['T1', 'Revisar bombas', 'Diaria', 'Bombas', 10, true, false, false, 1, '']],
  CATALOGO_PASOS_TAREA: [['paso_id', 'tarea_id', 'orden_paso', 'descripcion']],
  CATALOGO_MATERIALES_POR_TAREA: [['relacion_id', 'tarea_id', 'material_id', 'cantidad']],
  COLA_TRABAJO_DIARIO: [['registro_id', 'fecha', 'tarea_id', 'estado', 'usuario_asignado_actual', 'hora_inicio', 'hora_fin', 'tiempo_total_minutos', 'codigo_salto', 'codigo_salto_confirmado', 'descripcion_realizada', 'tipo_origen', 'origen_id', 'tiempo_acumulado_segundos', 'rollover_desde', 'posicion_manual', 'orden_manual', 'motivo_salto', 'motivo_pausa', 'pausado_por', 'pausado_en', 'motivo_reapertura', 'fotos_reapertura_urls', 'reabierto_por', 'reabierto_en', 'reabierto_veces'],
    ['COLA-1', '2026-11-27', 'T1', 'Pendiente', '', '', '', '', '', false, '', 'Catalogo', '', 0, '', '', '', '', '', '', '', '', '', '', '', '']],
  TRABAJOS_EXTRA_PROGRAMADOS: [['id', 'descripcion', 'estado', 'prioridad', 'usuario_asignado', 'tipo_trabajo', 'registro_cola_id', 'fecha_programada']],
  TICKETS_INDICACIONES: [['ticket_id', 'fecha_hora_creacion', 'creado_por', 'dirigido_a', 'mensaje', 'prioridad', 'estado', 'fecha_hora_atendido', 'era_abierto', 'fotos_antes_urls'],
    ['TCK-00001', '2026-11-27T10:00:00Z', 'U1', 'U2', 'Revisar fuga', 'Alta', 'Abierto', '', false, '[]']],
  ALMACEN_CATALOGO_MATERIALES: [['material_id', 'nombre', 'unidad_medida', 'existencia_actual', 'stock_minimo', 'ubicacion', 'tipo', 'categoria'],
    ['MAT-001', 'Cinta aislante', 'pz', 10, 2, 'Bodega', 'Consumible', 'Eléctrico']],
  ALMACEN_MOVIMIENTOS: [['movimiento_id', 'fecha_hora', 'material_id', 'tipo_movimiento', 'cantidad', 'usuario_id', 'tarea_relacionada_id', 'notas']],
  ALMACEN_PRESTAMOS_HERRAMIENTA: [['prestamo_id', 'material_id', 'usuario_id', 'fecha_prestamo', 'fecha_devolucion_esperada', 'estado', 'notas']],
  EQUIPO_CATALOGO: [['equipo_id', 'nombre', 'hoja_relacionada', 'frecuencia_revision', 'activo']],
  EVIDENCIAS_FOTOS: [['evidencia_id', 'fecha_hora', 'usuario_id', 'tipo', 'entidad_relacionada_id', 'url_drive']],
  COMIDAS_REGISTRO: [['comida_id', 'fecha', 'usuario_id', 'hora_inicio', 'hora_fin']],
  HISTORIAL_TRABAJOS: [['fecha', 'registro_id', 'origen', 'trabajo', 'tipo', 'area', 'estado_final', 'tecnico', 'minutos', 'archivado_en']],
};

const libro = crearLibro(H);
const correosEnviados = [];

const ctx = {
  console, Date, Math, JSON, Object, Array, String, Number, isNaN, parseInt, parseFloat, RegExp, Error,
  SpreadsheetApp: { getActiveSpreadsheet: () => libro },
  CacheService: {
    getScriptCache: () => ({
      get: (k) => (Object.prototype.hasOwnProperty.call(memCache, k) ? memCache[k] : null),
      put: (k, v) => { memCache[k] = String(v); },
      remove: (k) => { delete memCache[k]; },
      removeAll: () => { for (const k in memCache) delete memCache[k]; },
    }),
  },
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: (k) => (props[k] || null),
      setProperty: (k, v) => { props[k] = String(v); },
    }),
  },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {}, tryLock() { return true; } }) },
  Session: { getScriptTimeZone: () => 'America/Mexico_City' },
  Utilities: {
    getUuid: () => crypto.randomUUID(),
    DigestAlgorithm: { SHA_256: 'SHA_256', MD5: 'MD5' },
    Charset: { UTF_8: 'UTF_8' },
    computeDigest: (alg, val) => {
      const h = alg === 'MD5' ? 'md5' : 'sha256';
      return Array.from(crypto.createHash(h).update(String(val), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b));
    },
    formatDate: (d, tz, fmt) => {
      const x = new Date(d.getTime() - 6 * 3600e3);
      if (fmt === 'yyyy-MM-dd') return x.toISOString().slice(0, 10);
      return x.toISOString().slice(0, 16).replace('T', ' ');
    },
  },
  ContentService: {
    MimeType: { JSON: 'JSON' },
    createTextOutput: (txt) => ({
      setMimeType() { return this; },
      getContent: () => txt,
    }),
  },
  HtmlService: {
    createTemplateFromFile: () => ({
      evaluate: () => ({ getContent: () => '<html><body>ok</body></html>' }),
    }),
  },
  MailApp: { sendEmail: (o) => correosEnviados.push(o) },
  GmailApp: { sendEmail: (to, sub, body) => correosEnviados.push({ to, sub, body }) },
  DriveApp: {},
};
ctx.globalThis = ctx;

vm.createContext(ctx);
for (const f of [
  'Código.js', 'Utilidades.js', 'Auth_Usuarios.js', 'Tareas_Cola.js', 'Checklist_Equipos.js',
  'Almacen.js', 'Control_Gas.js', 'Tickets_Comidas.js', 'Reapertura.js', 'Reportes.js',
  'Historial.js', 'Comparativa.js', 'Enlace_Probador.js', 'Icono.js', 'Lecturas.js', 'Api_Offline.js'
]) {
  vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f });
}

// Sembrar roles y usuarios de prueba usando el propio hashPassword_ del código
vm.runInContext(`
  var perms = Object.keys(PERMISOS);
  perms.forEach(function (k) {
    libro._h.ROLES_PERMISOS._d.push([
      k, k,
      true,
      k === 'EJECUTAR_TAREAS_COLA',
      k === 'LECTURA_CORTANA'
    ]);
  });
  function addUsr(id, nom, cor, usr, rol, pass) {
    var sal = pass ? generarSal_() : '';
    var h = pass ? hashPassword_(pass, sal) : '';
    libro._h.USUARIOS._d.push([id, nom, cor, usr, rol, '1234', 'Activo', '', h, sal, !!pass, '', '', 0, '']);
  }
  addUsr('U1', 'Admin Prueba', 'admin@ejemplo.com', 'admin1', 'ADMIN', 'AdminClave123');
  addUsr('U2', 'Tecnico Prueba', 'tec1@ejemplo.com', 'tec1', 'TECNICO', 'ClaveValida123');
  addUsr('U3', 'Nuevo Sin Activar', 'nuevo@ejemplo.com', '', 'TECNICO', '');
  addUsr('U4', 'Cortana Bot', 'cortana@ejemplo.com', 'cortana', 'CORTANA', 'CortanaClave123');
`, Object.assign(ctx, { libro }));

function post(body) {
  const resTxt = ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent();
  return JSON.parse(resTxt);
}

let pasa = 0, falla = 0;
function ok(nombre, cond, extra) {
  if (cond) { pasa++; console.log('  OK  ' + nombre); }
  else { falla++; console.log('  FALLA ' + nombre + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}

console.log('1) Lista blanca en Api_Offline.js');
for (const fn of [
  'configurarEnlaceProbador', 'configurarEnlaceProbador_', 'compararUsuariosProbador',
  'experimentoEnlaceProbador', 'regenerarIconoApp', 'prepararAutenticacion',
  'crearHojasLecturasMedidores', 'obtenerPadronMedidores', 'doPost', 'funcionInventada'
]) {
  const r = post({ accion: 'call', fn, args: [] });
  ok(`rechaza ${fn}`, r.ok === false && /no disponible/i.test(r.error || ''), r);
}
ok('SERV login por call funciona', (() => {
  const r = post({ accion: 'call', fn: 'login', args: ['tec1', 'ClaveValida123'] });
  return r.ok === true && r.resultado && r.resultado.ok === true && !!r.resultado.token;
})());
ok('rechaza llamada protegida sin token', (() => {
  const r = post({ accion: 'call', fn: 'listarAlmacen', args: [] });
  return r.ok === false && r.sesion_invalida === true;
})());

console.log('2) Límite de intentos en códigos (Auth_Usuarios.js)');
const sol = ctx.solicitarCodigoAcceso('tec1');
const rowTec = libro._h.USUARIOS._d.find((r) => r[0] === 'U2');
const codTec = rowTec[11];
ok('genera código de 6 dígitos seguro', sol.ok === true && /^\d{6}$/.test(codTec), codTec);

for (let i = 1; i <= 4; i++) {
  let msg = '';
  try { ctx.restablecerPassword('tec1', '000000', 'NuevaClave123'); } catch (e) { msg = e.message; }
  ok(`restablecerPassword fallo ${i}/5 no bloquea aún`, /no es correcto/i.test(msg), msg);
}
let msg5 = '';
try { ctx.restablecerPassword('tec1', '000000', 'NuevaClave123'); } catch (e) { msg5 = e.message; }
ok('restablecerPassword fallo 5/5 invalida código y bloquea', /Demasiados intentos/i.test(msg5) && rowTec[11] === '' && !!rowTec[14], { msg5, cod: rowTec[11], bloq: rowTec[14] });
const solBloq = ctx.solicitarCodigoAcceso('tec1');
ok('solicitarCodigoAcceso rechaza cuenta bloqueada', solBloq.ok === false && /bloqueada/i.test(solBloq.mensaje), solBloq);
let msgOrig = '';
try { ctx.restablecerPassword('tec1', codTec, 'NuevaClave123'); } catch (e) { msgOrig = e.message; }
ok('incluso con el código original queda bloqueado', /bloqueada/i.test(msgOrig), msgOrig);

const solNew = ctx.solicitarCodigoAcceso('nuevo@ejemplo.com');
const rowNew = libro._h.USUARIOS._d.find((r) => r[0] === 'U3');
const codNew = rowNew[11];
ok('activación genera código 6 dígitos', solNew.ok === true && /^\d{6}$/.test(codNew), codNew);
for (let i = 1; i <= 4; i++) {
  try { ctx.crearCredenciales('nuevo@ejemplo.com', '000000', 'nuevo_tec', 'NuevaClave123'); } catch (_) {}
}
let msgAct5 = '';
try { ctx.crearCredenciales('nuevo@ejemplo.com', '000000', 'nuevo_tec', 'NuevaClave123'); } catch (e) { msgAct5 = e.message; }
ok('crearCredenciales fallo 5/5 bloquea', /Demasiados intentos/i.test(msgAct5) && rowNew[11] === '' && !!rowNew[14], msgAct5);

console.log('3) Aislamiento rol CORTANA (LECTURA_CORTANA)');
const logC = post({ accion: 'login', usuario: 'cortana', password: 'CortanaClave123', dispositivo: 'MCP' });
ok('login cortana vía API funciona', logC.ok === true && !!logC.token, logC);
const tokC = logC.token;
for (const [fn, args] of [
  ['listarAlmacen', [tokC]],
  ['listarTickets', [tokC]],
  ['listarColaDelDia', [tokC, null]],
  ['obtenerDashboard', [tokC, {}]],
  ['obtenerHistorialTrabajos', [tokC, {}]],
]) {
  const r = post({ accion: 'call', fn, args });
  ok(`CORTANA lee ${fn}`, r.ok === true, r);
}
for (const [fn, args] of [
  ['crearTicket', [tokC, { dirigido_a: 'TODOS', mensaje: 'prueba' }]],
  ['guardarMaterialAlmacen', [tokC, { nombre: 'x' }]],
  ['tomarTarea', [tokC, 'COLA-1']],
  ['actualizarHistorialTrabajos', [tokC]],
  ['altaUsuario', [tokC, { nombre_completo: 'x', correo: 'x@x.com', rol: 'ADMIN' }]],
]) {
  const r = post({ accion: 'call', fn, args });
  ok(`CORTANA bloqueado en escritura ${fn}`, r.ok === false, r);
}

console.log('4) Escapes XSS en js_nucleo.html');
const nucleoHtml = fs.readFileSync(path.join(DIR, 'js_nucleo.html'), 'utf8');
ok('mostrarError usa escapar_()', /function mostrarError[\s\S]{0,200}escapar_\(/.test(nucleoHtml));
ok('mostrarExito usa escapar_()', /function mostrarExito[\s\S]{0,200}escapar_\(/.test(nucleoHtml));

console.log(`\nResultado: ${pasa} OK, ${falla} FALLA`);
process.exit(falla ? 1 : 0);
