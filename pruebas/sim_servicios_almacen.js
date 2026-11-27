// Simulación Paso 3B: rol CORTANA, resumen/PDF de Almacén y extracción de Servicios (Probador OCR)
// Uso: node pruebas/sim_servicios_almacen.js apps-script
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
  return {
    getName: () => nombre,
    getLastRow: () => d.length,
    getLastColumn: () => (d.length ? d[0].length : 0),
    getDataRange: () => ({ getValues: () => d.map((r) => r.slice()) }),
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
        setValues: function (v) {
          for (let i = 0; i < nr; i++) {
            d[r - 1 + i] = d[r - 1 + i] || [];
            for (let j = 0; j < nc; j++) d[r - 1 + i][c - 1 + j] = v[i][j];
          }
          return this;
        },
        setValue: function (v) {
          d[r - 1] = d[r - 1] || [];
          d[r - 1][c - 1] = v;
          return this;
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
}

const memCache = {};
const props = {};
const archivosDrive = [];
const correosEnviados = [];

const H = {
  USUARIOS: [[
    'id_usuario', 'nombre_completo', 'correo', 'usuario', 'rol', 'codigo_personal',
    'estado', 'horario_id', 'password_hash', 'password_salt', 'cuenta_activada',
    'token_codigo', 'token_expira', 'intentos_fallidos', 'bloqueado_hasta'
  ]],
  // Arranca SIN columna CORTANA y SIN fila LECTURA_CORTANA para probar prepararRolCortana_()
  ROLES_PERMISOS: [[
    'clave_permiso', 'descripcion', 'ADMIN', 'TECNICO'
  ]],
  SESIONES: [['token_sesion', 'id_usuario', 'creada', 'expira']],
  SESIONES_DISPOSITIVO: [['token_dispositivo', 'id_usuario', 'dispositivo', 'creada', 'expira', 'ultimo_uso', 'activa']],
  SYNC_LOG: [['op_id', 'id_usuario', 'tipo', 'ts_dispositivo', 'recibida', 'resultado', 'detalle']],
  HORARIOS: [['horario_id', 'nombre_horario', 'dias_aplicables', 'hora_entrada', 'hora_salida', 'usuario_id_asignado', 'activo']],
  CONFIG_SISTEMA: [['clave', 'valor']],
  LOG_AUDITORIA: [['timestamp', 'id_usuario', 'correo_ejecuta', 'accion', 'entidad', 'id_entidad_afectada', 'valor_anterior', 'valor_nuevo']],
  CATALOGO_TAREAS_DIARIAS: [
    ['tarea_id', 'nombre_tarea', 'tipo', 'area_o_equipo_asociado', 'orden_cola', 'activo', 'requiere_pasos', 'bloqueo_estricto', 'periodicidad_dias', 'fecha_referencia'],
    ['T-001', 'Mantenimiento bombas', 'Diaria', 'Cuarto bombas', 10, true, false, false, 1, '']
  ],
  CATALOGO_PASOS_TAREA: [['paso_id', 'tarea_id', 'orden_paso', 'descripcion']],
  CATALOGO_MATERIALES_POR_TAREA: [['relacion_id', 'tarea_id', 'material_id', 'cantidad']],
  COLA_TRABAJO_DIARIO: [
    ['registro_id', 'fecha', 'tarea_id', 'estado', 'usuario_asignado_actual', 'hora_inicio', 'hora_fin', 'tiempo_total_minutos', 'codigo_salto', 'codigo_salto_confirmado', 'descripcion_realizada', 'tipo_origen', 'origen_id', 'tiempo_acumulado_segundos', 'rollover_desde', 'posicion_manual', 'orden_manual', 'motivo_salto', 'motivo_pausa', 'pausado_por', 'pausado_en', 'motivo_reapertura', 'fotos_reapertura_urls', 'reabierto_por', 'reabierto_en', 'reabierto_veces'],
    ['COL-001', '2026-11-27', 'T-001', 'Completada', 'U2', '', '', 25, '', false, 'Revisado', 'Catalogo', '', 1500, '', '', '', '', '', '', '', '', '', '', '', '']
  ],
  TRABAJOS_EXTRA_PROGRAMADOS: [['id', 'descripcion', 'estado', 'prioridad', 'usuario_asignado', 'tipo_trabajo', 'registro_cola_id', 'fecha_programada']],
  TICKETS_INDICACIONES: [['ticket_id', 'fecha_hora_creacion', 'creado_por', 'dirigido_a', 'mensaje', 'prioridad', 'estado', 'fecha_hora_atendido', 'era_abierto', 'fotos_antes_urls']],
  ALMACEN_CATALOGO_MATERIALES: [
    ['material_id', 'nombre', 'unidad_medida', 'stock_actual', 'stock_minimo', 'ubicacion', 'tipo', 'categoria'],
    ['ALM-0001', 'Teflón <script>alert(1)</script>', 'rollo', 2, 5, 'Estante A', 'Consumible', 'Plomería'],
    ['ALM-0002', 'Fusible 30A', 'pz', 20, 4, 'Estante B', 'Consumible', 'Eléctrico'],
    ['ALM-0003', 'Pinza amperimétrica', 'pz', 1, 1, 'Tablero 1', 'Herramienta', 'Eléctrico']
  ],
  ALMACEN_MOVIMIENTOS: [
    ['movimiento_id', 'fecha_hora', 'material_id', 'tipo', 'cantidad', 'usuario_id', 'tarea_relacionada_id', 'notas'],
    ['MOV-0001', '2026-11-25T10:00:00Z', 'ALM-0001', 'Consumo', 3, 'U2', 'COL-001', 'Sellado <img src=x>'],
    ['MOV-0002', '2026-11-26T12:00:00Z', 'ALM-0002', 'Entrada', 10, 'U1', '', 'Reposición'],
    ['MOV-0003', '2026-11-26T15:00:00Z', 'ALM-0003', 'Salida', 1, 'U2', 'COL-001', 'Préstamo diario']
  ],
  ALMACEN_PRESTAMOS_HERRAMIENTA: [['prestamo_id', 'herramienta_id', 'usuario_id', 'fecha_prestamo', 'fecha_devolucion_esperada', 'fecha_devolucion_real', 'estado']],
  EQUIPO_CATALOGO: [['equipo_id', 'nombre', 'hoja_relacionada', 'frecuencia_revision', 'activo']],
  EVIDENCIAS_FOTOS: [['evidencia_id', 'fecha_hora', 'usuario_id', 'tipo', 'entidad_relacionada_id', 'url_drive']],
  COMIDAS_REGISTRO: [['comida_id', 'fecha', 'usuario_id', 'hora_inicio', 'hora_fin']],
  HISTORIAL_TRABAJOS: [['fecha', 'registro_id', 'origen', 'trabajo', 'tipo', 'area', 'estado_final', 'tecnico', 'minutos', 'archivado_en']],
};

const H_PROBADOR = {
  Periodos: [
    ['PeriodoId', 'Servicio', 'Mes', 'FechaSubida', 'SubidoPor', 'Archivo', 'Estado'],
    ['PER-AGUA-202611', 'agua', '2026-11', '2026-11-01 09:00:00', 'admin@ejemplo.com', 'agua_nov.xlsx', 'activo'],
    ['PER-GAS-202611', 'gas', '2026-11', '2026-11-01 09:05:00', 'admin@ejemplo.com', 'gas_nov.xlsx', 'activo'],
  ],
  Medidores: [
    ['MedidorId', 'Servicio', 'Torre', 'Codigo', 'Nombre', 'Modelo', 'Estado', 'UsaMedidorDe', 'Notas', 'ActualizadoEn', 'GiroFoto'],
    ['agua|A|101', 'agua', 'A', '101', 'Depto A-101', 'M1', 'activo', '', '', '', 0],
    ['agua|A|102', 'agua', 'A', '102', 'Depto A-102', 'M1', 'activo', '', '', '', 0],
    ['agua|B|201', 'agua', 'B', '201', 'Depto B-201', 'M1', 'activo', '', '', '', 0],
    ['gas|A|101', 'gas', 'A', '101', 'Depto A-101', 'G1', 'activo', '', '', '', 0],
    ['gas|B|201', 'gas', 'B', '201', 'Depto B-201', 'G1', 'activo', '', '', '', 0],
  ],
  Lecturas: [
    ['PeriodoId', 'MedidorId', 'Servicio', 'Torre', 'Codigo', 'Nombre', 'Inicial', 'FechaInicial', 'Final', 'Consumo', 'Estado', 'FechaHora', 'Email', 'Usuario', 'Origen', 'FotoId', 'Confianza', 'Version', 'Alerta', 'Notas'],
    ['PER-AGUA-202611', 'agua|A|101', 'agua', 'A', '101', 'Depto A-101', 100, '2026-11-01', 110, 10, 'capturada', '2026-11-26 10:00:00', 'secreto1@probador.com', 'Luis Lectura', 'ocr', 'FOTO_SECRET_1', '0.98', 1, '', 'ok'],
    ['PER-AGUA-202611', 'agua|A|102', 'agua', 'A', '102', 'Depto A-102', 200, '2026-11-01', 210, 10, 'capturada', '2026-11-26 10:05:00', 'secreto2@probador.com', 'Luis Lectura', 'ocr', 'FOTO_SECRET_2', '0.97', 1, '', 'ok'],
    // B-201 tiene consumo 100 vs promedio (10+10+100)/3 = 40 -> 100 > 2*40 -> atípico!
    ['PER-AGUA-202611', 'agua|B|201', 'agua', 'B', '201', 'Depto B-201', 300, '2026-11-01', 400, 100, 'corregida', '2026-11-26 11:00:00', 'secreto3@probador.com', 'Supervisor', 'correccion', 'FOTO_SECRET_3', '', 2, 'revision fuga', 'fuga wc'],
    ['PER-GAS-202611', 'gas|A|101', 'gas', 'A', '101', 'Depto A-101', 50, '2026-11-01', 62.5, 12.5, 'capturada', '2026-11-26 12:00:00', 'secreto4@probador.com', 'Luis Lectura', 'ocr', 'FOTO_SECRET_4', '0.95', 1, '', ''],
    ['PER-GAS-202611', 'gas|B|201', 'gas', 'B', '201', 'Depto B-201', 80, '2026-11-01', '', '', 'pendiente', '', '', '', '', '', '', '', '', ''],
  ],
  CierreImportes: [
    ['Id', 'FechaHora', 'Email', 'Usuario', 'Archivo', 'Filas', 'UnidadesGas', 'Umbral', 'TotalGas', 'Detalle'],
    ['IMP-1', '2026-11-20 08:00:00', 'yau@ejemplo.com', 'Admin', 'morosidad.xlsx', 2, 2, 200, 1800, 'ok'],
  ],
  CierreMontos: [
    ['Unidad', 'Torre', 'Codigo', 'Monto', 'Detalle'],
    ['A|101', 'A', '101', 1500, 'Adeudo nov'],
    ['B|201', 'B', '201', 300, 'Adeudo menor con prorroga'],
  ],
  CierreEstado: [
    ['Servicio', 'Unidad', 'Estado', 'FechaHora', 'Email', 'Usuario', 'Nota', 'Comentario'],
    ['gas', 'A|101', 'ABIERTO', '2026-11-15 09:00:00', 'tec_privado@probador.com', 'Juan Tec', 'Operando', ''],
    ['gas', 'B|201', 'CERRADO', '2026-11-15 09:10:00', 'tec_privado@probador.com', 'Juan Tec', 'Estaba cerrado', ''],
  ],
  CierreProrrogas: [
    ['Id', 'Unidad', 'Hasta', 'Motivo', 'Estado', 'Email', 'Usuario', 'CreadaEn', 'CierreEn', 'Origen'],
    ['PR-1', 'B|201', '2099-12-31', 'Convenio pago', 'vigente', 'admin_priv@probador.com', 'Ernesto', '2026-11-20 10:00:00', '', 'app'],
  ],
  CierreSolicitudes: [
    ['Id', 'Servicio', 'Unidad', 'Accion', 'Fecha', 'Propietario', 'Nota', 'Estado', 'Email', 'Usuario', 'CreadaEn', 'CanceladaEn'],
    ['SOL-1', 'gas', 'A|101', 'cerrar', '2026-11-25', 'Propietario A101', 'Vacaciones', 'activa', 'owner@probador.com', 'Admin', '2026-11-24 11:00:00', ''],
  ],
  Bitacora: [
    ['Id', 'FechaHora', 'Email', 'Nombre', 'Rol', 'Accion', 'PeriodoId', 'MedidorId', 'Detalle'],
    ['BIT-1', '2026-11-26 10:00:00', 'privado_bit@probador.com', 'Luis Lectura', 'lecturista', 'captura', 'PER-AGUA-202611', 'agua|A|101', '{"origen":"ocr"}'],
  ],
};

const libro = crearLibro(H);
const libroProbador = crearLibro(H_PROBADOR);

const carpetaMock = {
  getId: () => 'FOLDER_MOCK',
  createFile: (blob) => {
    archivosDrive.push(blob);
    return { getUrl: () => 'https://drive.google.com/file/d/MOCK_' + archivosDrive.length };
  },
};

const ctx = {
  console, Date, Math, JSON, Object, Array, String, Number, isNaN, isFinite, parseInt, parseFloat, RegExp, Error,
  SpreadsheetApp: {
    getActiveSpreadsheet: () => libro,
    openById: (id) => {
      if (id === '1eaqB0TXHblsG5iCqBTd7FBUGWtxG-srEB0B9VoUDu-o') return libroProbador;
      throw new Error('ID inesperado: ' + id);
    },
    getUi: () => ({ alert: () => {} }),
  },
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
    parseDate: (s) => new Date(String(s).replace(' ', 'T') + '-06:00'),
    base64Encode: (buf) => Buffer.from(buf).toString('base64'),
    base64Decode: (s) => Array.from(Buffer.from(String(s), 'base64')),
    newBlob: (data, tipo, nombre) => {
      const str = typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
      return {
        _str: str,
        _tipo: tipo,
        _nombre: nombre,
        getAs: (nuevoTipo) => ({
          _str: str,
          _tipo: nuevoTipo,
          _nombre: nombre,
          setName(n) { this._nombre = n; return this; },
          getBytes: () => Buffer.from(str, 'utf8'),
        }),
        setName(n) { this._nombre = n; return this; },
        getBytes: () => Buffer.from(str, 'utf8'),
      };
    },
  },
  ContentService: {
    MimeType: { JSON: 'JSON' },
    createTextOutput: (txt) => ({ setMimeType() { return this; }, getContent: () => txt }),
  },
  HtmlService: {
    createTemplateFromFile: () => ({ evaluate: () => ({ getContent: () => '<html><body>ok</body></html>' }) }),
  },
  MailApp: { sendEmail: (o) => correosEnviados.push(o) },
  GmailApp: { sendEmail: (to, sub, body) => correosEnviados.push({ to, sub, body }) },
  DriveApp: {
    getFolderById: () => carpetaMock,
    createFolder: () => carpetaMock,
  },
};
ctx.globalThis = ctx;

vm.createContext(ctx);
for (const f of [
  'Código.js', 'Utilidades.js', 'Auth_Usuarios.js', 'Tareas_Cola.js', 'Checklist_Equipos.js',
  'Almacen.js', 'Control_Gas.js', 'Tickets_Comidas.js', 'Reapertura.js', 'Reportes.js',
  'Historial.js', 'Comparativa.js', 'Enlace_Probador.js', 'Servicios_Probador.js',
  'Icono.js', 'Lecturas.js', 'Api_Offline.js'
]) {
  vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f });
}

// Sembrar permisos iniciales (SIN CORTANA ni LECTURA_CORTANA) y 3 usuarios
vm.runInContext(`
  ['ALTA_BAJA_USUARIOS', 'EDITAR_PERMISOS_ROLES', 'EJECUTAR_TAREAS_COLA'].forEach(function (k) {
    libro._h.ROLES_PERMISOS._d.push([k, k, true, k === 'EJECUTAR_TAREAS_COLA']);
  });
  function addUsr(id, nom, cor, usr, rol, pass) {
    var sal = generarSal_();
    var h = hashPassword_(pass, sal);
    libro._h.USUARIOS._d.push([id, nom, cor, usr, rol, '1234', 'Activo', '', h, sal, true, '', '', 0, '']);
  }
  addUsr('U1', 'Admin', 'admin@ejemplo.com', 'admin1', 'ADMIN', 'AdminClave123');
  addUsr('U2', 'Tecnico', 'tec@ejemplo.com', 'tec1', 'TECNICO', 'ClaveTec1234');
  addUsr('U3', 'Cortana', 'cortana@ejemplo.com', 'cortana', 'CORTANA', 'CortanaClave123');
`, Object.assign(ctx, { libro }));

function post(body) {
  return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
}

let pasa = 0, falla = 0;
function ok(nombre, cond, extra) {
  if (cond) { pasa++; console.log('  OK  ' + nombre); }
  else { falla++; console.log('  FALLA ' + nombre + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}

console.log('1) prepararRolCortana idempotente + prepararRolCortanaAdmin');
const tokAdm = ctx.login('admin1', 'AdminClave123').token;
const tokTec = ctx.login('tec1', 'ClaveTec1234').token;

let errTecPrep = '';
try { ctx.prepararRolCortanaAdmin(tokTec); } catch (e) { errTecPrep = e.message; }
ok('TECNICO no puede preparar rol CORTANA', /no tiene el permiso/i.test(errTecPrep), errTecPrep);

const rPrep1 = ctx.prepararRolCortanaAdmin(tokAdm);
ok('1ra ejecución agrega columna CORTANA y fila LECTURA_CORTANA', rPrep1.ok === true && rPrep1.agregoColumna === true && rPrep1.agregoPermiso === true && rPrep1.roles.indexOf('CORTANA') !== -1, rPrep1);

// Admin edita un permiso extra en CORTANA para comprobar que 2da ejecución NO lo sobrescribe
ctx.actualizarPermiso(tokAdm, 'ALTA_BAJA_USUARIOS', 'CORTANA', false);
ctx.actualizarPermiso(tokAdm, 'EJECUTAR_TAREAS_COLA', 'CORTANA', true);
const rPrep2 = ctx.prepararRolCortana();
const permCortana = ctx.obtenerPermisos('CORTANA');
ok('2da ejecución es idempotente y respeta cambios del admin',
  rPrep2.ok === true && rPrep2.agregoColumna === false && rPrep2.agregoPermiso === false &&
  permCortana.LECTURA_CORTANA === true && permCortana.EJECUTAR_TAREAS_COLA === true && permCortana.ALTA_BAJA_USUARIOS === false,
  { rPrep2, permCortana });
// Devolver CORTANA a solo LECTURA_CORTANA
ctx.actualizarPermiso(tokAdm, 'EJECUTAR_TAREAS_COLA', 'CORTANA', false);

const tokCor = ctx.login('cortana', 'CortanaClave123').token;

console.log('2) Almacén dedicado (obtenerResumenAlmacen + generarReporteAlmacenPdf)');
const alm = ctx.obtenerResumenAlmacen(tokCor, { desde: '2026-11-01', hasta: '2026-11-30' });
ok('CORTANA obtiene resumen de Almacén', alm.ok === true && alm.resumen.total_movimientos === 3, alm.resumen);
ok('detecta alerta bajo stock mínimo (ALM-0001 stock 2 <= min 5 y ALM-0003 stock 1 <= min 1)',
  alm.bajoStock.length === 2 && alm.bajoStock[0].material_id === 'ALM-0001' && alm.bajoStock[0].faltante === 3, alm.bajoStock);
ok('desglosa consumo por técnico y por tarea',
  alm.porTecnico.some((p) => p.tecnico === 'Tecnico' && p.consumos === 3 && p.salidas === 1) &&
  alm.porTarea.some((t) => /Mantenimiento bombas/i.test(t.tarea) && t.cantidad === 4),
  { porTecnico: alm.porTecnico, porTarea: alm.porTarea });

const almPdf = ctx.generarReporteAlmacenPdf(tokCor, { desde: '2026-11-01', hasta: '2026-11-30' });
const almHtml = Buffer.from(almPdf.base64, 'base64').toString('utf8');
ok('PDF Almacén escapa XSS y genera base64',
  almPdf.ok === true && /Reporte Almacen MM103/.test(almPdf.nombre) &&
  almHtml.indexOf('<script>') === -1 && almHtml.indexOf('&lt;script&gt;') !== -1,
  almPdf.nombre);

let errTecAlm = '';
try { ctx.obtenerResumenAlmacen(tokTec, {}); } catch (e) { errTecAlm = e.message; }
ok('TECNICO rechazado en obtenerResumenAlmacen', /no tiene acceso/i.test(errTecAlm), errTecAlm);

console.log('3) Servicios Probador OCR solo lectura (agua, gas, comparativa, cierres, auditoría)');
const perSrv = ctx.listarPeriodosServicios(tokCor);
ok('listarPeriodosServicios devuelve 2 periodos y 2 torres', perSrv.ok === true && perSrv.periodos.length === 2 && perSrv.torres.length === 2, perSrv);

const dashSrv = ctx.obtenerDashboardServicios(tokCor, { servicio: 'todos' });
ok('consumo agua/gas calculado correctamente y separado',
  dashSrv.ok === true && dashSrv.resumen.consumo_agua_total === 120 && dashSrv.resumen.consumo_agua_promedio === 40 &&
  dashSrv.resumen.consumo_gas_total === 12.5 && dashSrv.resumen.lecturas_hechas === 4 && dashSrv.resumen.lecturas_pendientes === 1,
  dashSrv.resumen);
ok('comparativa ordena mayor a menor y marca B-201 como atípico (> 2x prom 40)',
  dashSrv.comparativaDepartamentos[0].codigo === '201' && dashSrv.comparativaDepartamentos[0].atipico === true && dashSrv.comparativaDepartamentos[0].consumo === 100,
  dashSrv.comparativaDepartamentos[0]);
ok('cierresGas incluye pendientes hoy (A-101 Cerrar por solicitud, B-201 Abrir por prórroga)',
  dashSrv.cierresGas.pendientesHoy.some((p) => p.clave === 'A|101' && p.accion === 'Cerrar') &&
  dashSrv.cierresGas.pendientesHoy.some((p) => p.clave === 'B|201' && p.accion === 'Abrir') &&
  dashSrv.cierresGas.prorrogas.some((p) => p.vigente === true),
  dashSrv.cierresGas);

const xlsSrv = ctx.obtenerDatosServiciosExcel(tokCor, { servicio: 'todos' });
const pdfSrv = ctx.generarServiciosPdf(tokCor, { servicio: 'todos' });
const dumpPrivacidad = JSON.stringify({ dashSrv, xlsSrv, pdfHtml: Buffer.from(pdfSrv.base64, 'base64').toString('utf8') });
ok('Privacidad: ningún Email ni FotoId del Probador se filtra en JSON/Excel/PDF',
  dumpPrivacidad.indexOf('@probador.com') === -1 && dumpPrivacidad.indexOf('FOTO_SECRET_') === -1);
ok('Excel Servicios trae 6 hojas y PDF Servicios OK',
  xlsSrv.ok === true && xlsSrv.hojas.length === 6 && pdfSrv.ok === true && /Reporte Servicios MM103/.test(pdfSrv.nombre));

let errTecSrv = '';
try { ctx.obtenerDashboardServicios(tokTec, {}); } catch (e) { errTecSrv = e.message; }
ok('TECNICO rechazado en obtenerDashboardServicios', /no tiene acceso/i.test(errTecSrv), errTecSrv);

console.log('4) Lista blanca API doPost (Paso 3B)');
for (const fn of [
  'obtenerResumenAlmacen', 'generarReporteAlmacenPdf',
  'listarPeriodosServicios', 'obtenerDashboardServicios',
  'obtenerDatosServiciosExcel', 'generarServiciosPdf'
]) {
  const r = post({ accion: 'call', fn, args: [tokCor, {}] });
  ok(`doPost call ${fn} permitido para CORTANA`, r.ok === true, r);
}
const rPrepNoPermit = post({ accion: 'call', fn: 'prepararRolCortana', args: [] });
ok('doPost bloquea prepararRolCortana sin auth', rPrepNoPermit.ok === false, rPrepNoPermit);
const rPrepAdminApi = post({ accion: 'call', fn: 'prepararRolCortanaAdmin', args: [tokAdm] });
ok('doPost permite prepararRolCortanaAdmin con ADMIN', rPrepAdminApi.ok === true, rPrepAdminApi);

console.log(`\nResultado: ${pasa} OK, ${falla} FALLA`);
process.exit(falla ? 1 : 0);
