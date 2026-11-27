// ============================================================================
// MÓDULO Servicios_Probador — Paso 3B (solo lectura sobre Probador OCR medidores)
// Extrae lecturas de agua y gas, comparativa de consumo entre departamentos,
// resumen por torre, estado de cierres de gas, prórrogas, solicitudes y bitácora
// directamente desde PROBADOR_SHEET_ID sin modificar ningún dato del Probador.
// Privacidad: nunca expone correos (Email) ni identificadores de foto (FotoId).
// ============================================================================

function leerTablasProbadorServicios_(nombres) {
  var out = {};
  try {
    var ss = SpreadsheetApp.openById(PROBADOR_SHEET_ID);
    nombres.forEach(function (n) {
      out[n] = filasProbador_(ss, n);
    });
  } catch (e) {
    throw new Error('No se pudo leer el Probador OCR medidores: ' + String(e && e.message ? e.message : e));
  }
  return out;
}

function numServOpcional_(v) {
  if (v === '' || v === null || v === undefined || typeof v === 'boolean') return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

function redondear2Serv_(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function servicioNormServ_(s) {
  var v = String(s || '').trim().toLowerCase();
  if (v === 'agua' || v === 'gas') return v;
  return 'todos';
}

function torreDeUnidadServ_(unidad) {
  var s = String(unidad || '').trim();
  var idx = s.indexOf('|');
  return idx !== -1 ? s.substring(0, idx).trim() : '';
}

function periodoOrdenTexto_(p) {
  return String(p.Mes || '') + '|' + String(p.FechaSubida || '') + '|' + String(p.PeriodoId || '');
}

function esLecturaHechaServ_(l) {
  var est = String(l.Estado || '').trim().toLowerCase();
  if (est === 'comparte' || est === 'no_aplica') return false;
  if (est === 'capturada' || est === 'corregida' || est === 'ok' || est === 'hecha' || est === 'completada') return true;
  return numServOpcional_(l.Final) !== null;
}

function esLecturaCapturableServ_(l) {
  var est = String(l.Estado || '').trim().toLowerCase();
  return est !== 'comparte' && est !== 'no_aplica';
}

function construirDashboardServicios_(filtros) {
  filtros = filtros || {};
  var servicioFiltro = servicioNormServ_(filtros.servicio);
  var periodoFiltro = String(filtros.periodoId || '').trim();
  var torreFiltro = String(filtros.torre || '').trim().toUpperCase();
  var desde = String(filtros.desde || '').trim();
  var hasta = String(filtros.hasta || '').trim();
  if (desde && hasta && desde > hasta) { var sw = desde; desde = hasta; hasta = sw; }

  var t = leerTablasProbadorServicios_([
    'Periodos', 'Medidores', 'Lecturas', 'CierreImportes', 'CierreMontos',
    'CierreEstado', 'CierreProrrogas', 'CierreSolicitudes', 'Bitacora'
  ]);

  // Periodos disponibles (más reciente primero)
  var periodosOrd = (t.Periodos || []).slice().reverse().sort(function (a, b) {
    return periodoOrdenTexto_(b).localeCompare(periodoOrdenTexto_(a));
  });
  var periodosDisponibles = periodosOrd.map(function (p) {
    return {
      periodoId: String(p.PeriodoId || ''),
      servicio: String(p.Servicio || '').toLowerCase(),
      mes: String(p.Mes || ''),
      fechaSubida: String(p.FechaSubida || ''),
      estado: String(p.Estado || '')
    };
  });

  var periodosSeleccionados = [];
  var idsPeriodoSel = {};
  if (periodoFiltro) {
    var encP = periodosDisponibles.filter(function (p) { return p.periodoId === periodoFiltro; })[0];
    if (encP) {
      periodosSeleccionados.push(encP);
      idsPeriodoSel[encP.periodoId] = true;
    }
  } else {
    ['agua', 'gas'].forEach(function (srv) {
      if (servicioFiltro !== 'todos' && servicioFiltro !== srv) return;
      var activos = periodosDisponibles.filter(function (p) {
        return p.servicio === srv && String(p.estado).toLowerCase() === 'activo';
      });
      var elegido = activos[0] || periodosDisponibles.filter(function (p) { return p.servicio === srv; })[0];
      if (elegido && !idsPeriodoSel[elegido.periodoId]) {
        periodosSeleccionados.push(elegido);
        idsPeriodoSel[elegido.periodoId] = true;
      }
    });
  }

  var torresMapa = {};
  (t.Medidores || []).forEach(function (m) {
    var tr = String(m.Torre || '').trim().toUpperCase();
    if (tr) torresMapa[tr] = true;
  });

  // Lecturas filtradas por periodo seleccionado, servicio y torre
  var lecturasFiltradas = (t.Lecturas || []).filter(function (l) {
    var pid = String(l.PeriodoId || '');
    if (periodoFiltro) {
      if (pid !== periodoFiltro) return false;
    } else if (periodosSeleccionados.length) {
      if (!idsPeriodoSel[pid]) return false;
    }
    var srv = String(l.Servicio || '').trim().toLowerCase();
    if (servicioFiltro !== 'todos' && srv !== servicioFiltro) return false;
    var tr = String(l.Torre || '').trim().toUpperCase();
    if (tr) torresMapa[tr] = true;
    if (torreFiltro && tr !== torreFiltro) return false;
    return true;
  });

  // Totales y promedio por servicio para detectar consumos atípicos sin mezclar agua con gas
  var statsSrv = {
    agua: { total: 0, hechas: 0, pendientes: 0, no_aplica: 0, suma_consumo: 0, con_consumo: 0 },
    gas: { total: 0, hechas: 0, pendientes: 0, no_aplica: 0, suma_consumo: 0, con_consumo: 0 }
  };
  var lecturasSanitizadas = [];
  var alertasLectura = 0;

  lecturasFiltradas.forEach(function (l) {
    var srv = String(l.Servicio || '').trim().toLowerCase();
    if (srv !== 'agua' && srv !== 'gas') return;
    var tr = String(l.Torre || '').trim().toUpperCase();
    var cod = String(l.Codigo || '').trim();
    var nom = String(l.Nombre || '').trim();
    var ini = numServOpcional_(l.Inicial);
    var fin = numServOpcional_(l.Final);
    var con = numServOpcional_(l.Consumo);
    if (con === null && ini !== null && fin !== null) con = redondear2Serv_(fin - ini);
    var capturable = esLecturaCapturableServ_(l);
    var hecha = esLecturaHechaServ_(l);
    var st = statsSrv[srv];

    if (!capturable) {
      st.no_aplica++;
    } else {
      st.total++;
      if (hecha) st.hechas++;
      else st.pendientes++;
    }
    if (hecha && con !== null) {
      st.suma_consumo += con;
      st.con_consumo++;
    }
    var alertaTxt = String(l.Alerta || '').trim();
    if (alertaTxt) alertasLectura++;

    lecturasSanitizadas.push({
      periodoId: String(l.PeriodoId || ''),
      medidorId: String(l.MedidorId || ''),
      servicio: srv,
      torre: tr,
      codigo: cod,
      nombre: nom,
      departamento: tr + (cod ? '-' + cod : '') + (nom ? ' ' + nom : ''),
      inicial: ini,
      fechaInicial: String(l.FechaInicial || ''),
      final: fin,
      consumo: con,
      estado: String(l.Estado || ''),
      capturable: capturable,
      hecha: hecha,
      fechaHora: String(l.FechaHora || ''),
      usuario: String(l.Usuario || ''),
      origen: String(l.Origen || ''),
      confianza: String(l.Confianza || ''),
      alerta: alertaTxt,
      notas: String(l.Notas || '')
    });
  });

  var promAgua = statsSrv.agua.con_consumo ? redondear2Serv_(statsSrv.agua.suma_consumo / statsSrv.agua.con_consumo) : 0;
  var promGas = statsSrv.gas.con_consumo ? redondear2Serv_(statsSrv.gas.suma_consumo / statsSrv.gas.con_consumo) : 0;
  var promPorSrv = { agua: promAgua, gas: promGas };

  // Comparativa entre departamentos + resumen por torre
  var comparativa = [];
  var porTorreMapa = {};
  var atipicos = 0;

  lecturasSanitizadas.forEach(function (item) {
    var keyTorre = item.servicio + '|' + (item.torre || '(sin torre)');
    var pt = porTorreMapa[keyTorre] || (porTorreMapa[keyTorre] = {
      servicio: item.servicio,
      torre: item.torre || '(sin torre)',
      total: 0,
      hechas: 0,
      pendientes: 0,
      consumo_total: 0,
      con_consumo: 0,
      consumo_promedio: 0,
      consumo_max: 0,
      depto_max: ''
    });
    if (item.capturable) {
      pt.total++;
      if (item.hecha) pt.hechas++;
      else pt.pendientes++;
    }

    if (item.hecha && item.consumo !== null) {
      var prom = promPorSrv[item.servicio] || 0;
      var difPct = prom > 0 ? redondear2Serv_(((item.consumo - prom) / prom) * 100) : 0;
      var esAtipico = (prom > 0 && item.consumo > prom * 2) || !!item.alerta;
      if (esAtipico) atipicos++;

      pt.consumo_total = redondear2Serv_(pt.consumo_total + item.consumo);
      pt.con_consumo++;
      if (item.consumo >= pt.consumo_max) {
        pt.consumo_max = item.consumo;
        pt.depto_max = item.departamento;
      }

      comparativa.push({
        periodoId: item.periodoId,
        servicio: item.servicio,
        torre: item.torre,
        codigo: item.codigo,
        nombre: item.nombre,
        departamento: item.departamento,
        inicial: item.inicial,
        final: item.final,
        consumo: item.consumo,
        prom_servicio: prom,
        dif_pct: difPct,
        estado: item.estado,
        alerta: item.alerta,
        atipico: esAtipico,
        usuario: item.usuario,
        fechaHora: item.fechaHora
      });
    }
  });

  comparativa.sort(function (a, b) {
    return (b.consumo - a.consumo) || String(a.departamento).localeCompare(String(b.departamento));
  });

  var porTorre = Object.keys(porTorreMapa).map(function (k) {
    var x = porTorreMapa[k];
    x.consumo_promedio = x.con_consumo ? redondear2Serv_(x.consumo_total / x.con_consumo) : 0;
    return x;
  }).sort(function (a, b) {
    return String(a.servicio).localeCompare(String(b.servicio)) || String(a.torre).localeCompare(String(b.torre));
  });

  // Cierres de Gas (evaluación vigente + estados físicos + prórrogas + solicitudes, sin Email)
  var hoy = fechaHoy_();
  var ultImp = (t.CierreImportes && t.CierreImportes.length) ? t.CierreImportes[t.CierreImportes.length - 1] : null;
  var umbralGas = (ultImp && Number(ultImp.Umbral) > 0) ? Number(ultImp.Umbral) : 200;
  var pendientesHoy = gasEvaluarProbador_({
    Medidores: t.Medidores || [],
    CierreMontos: t.CierreMontos || [],
    CierreEstado: t.CierreEstado || [],
    CierreProrrogas: t.CierreProrrogas || [],
    CierreSolicitudes: t.CierreSolicitudes || [],
    CierreImportes: t.CierreImportes || []
  }, hoy).filter(function (p) {
    return !torreFiltro || String(p.torre || '').toUpperCase() === torreFiltro;
  });

  var gasCerrados = 0, gasAbiertos = 0;
  var estadosGas = [];
  (t.CierreEstado || []).forEach(function (e) {
    if (String(e.Servicio || '').toLowerCase() !== 'gas') return;
    var unidad = String(e.Unidad || '');
    var idxU = unidad.indexOf('|');
    var tr = idxU !== -1 ? unidad.substring(0, idxU).trim().toUpperCase() : '';
    var cod = idxU !== -1 ? unidad.substring(idxU + 1).trim() : unidad;
    if (tr) torresMapa[tr] = true;
    if (torreFiltro && tr !== torreFiltro) return;
    var estFis = String(e.Estado || '').toUpperCase();
    if (estFis === 'CERRADO') gasCerrados++;
    else if (estFis === 'ABIERTO') gasAbiertos++;
    estadosGas.push({
      unidad: unidad,
      torre: tr,
      codigo: cod,
      estado: estFis || '(sin estado)',
      fechaHora: String(e.FechaHora || ''),
      usuario: String(e.Usuario || ''),
      nota: String(e.Nota || ''),
      comentario: String(e.Comentario || '')
    });
  });
  estadosGas.sort(function (a, b) {
    return String(a.torre).localeCompare(String(b.torre)) || String(a.codigo).localeCompare(String(b.codigo));
  });

  var prorrogasVigentes = 0;
  var prorrogas = [];
  (t.CierreProrrogas || []).forEach(function (p) {
    var tr = torreDeUnidadServ_(p.Unidad).toUpperCase();
    if (torreFiltro && tr !== torreFiltro) return;
    var vigente = (String(p.Estado || '').toLowerCase() === 'vigente' && String(p.Hasta || '') >= hoy);
    if (vigente) prorrogasVigentes++;
    prorrogas.push({
      id: String(p.Id || ''),
      unidad: String(p.Unidad || ''),
      torre: tr,
      hasta: String(p.Hasta || ''),
      motivo: String(p.Motivo || ''),
      estado: String(p.Estado || ''),
      vigente: vigente,
      usuario: String(p.Usuario || ''),
      creadaEn: String(p.CreadaEn || '')
    });
  });
  prorrogas.sort(function (a, b) { return String(b.creadaEn).localeCompare(String(a.creadaEn)); });

  var solicitudesActivas = 0;
  var solicitudes = [];
  (t.CierreSolicitudes || []).forEach(function (s) {
    if (String(s.Servicio || '').toLowerCase() !== 'gas') return;
    var tr = torreDeUnidadServ_(s.Unidad).toUpperCase();
    if (torreFiltro && tr !== torreFiltro) return;
    var activa = String(s.Estado || '').toLowerCase() === 'activa';
    if (activa) solicitudesActivas++;
    solicitudes.push({
      id: String(s.Id || ''),
      unidad: String(s.Unidad || ''),
      torre: tr,
      accion: String(s.Accion || ''),
      fecha: String(s.Fecha || ''),
      estado: String(s.Estado || ''),
      nota: String(s.Nota || ''),
      usuario: String(s.Usuario || ''),
      creadaEn: String(s.CreadaEn || '')
    });
  });
  solicitudes.sort(function (a, b) { return String(b.creadaEn).localeCompare(String(a.creadaEn)); });

  // Bitácora de auditoría del Probador (más reciente primero, sin Email)
  var auditoria = [];
  (t.Bitacora || []).slice().reverse().forEach(function (b) {
    if (auditoria.length >= 100) return;
    if (desde || hasta) {
      var fClave = fechaClaveReporte_(b.FechaHora);
      if (fClave && !enRango_(fClave, desde, hasta)) return;
    }
    auditoria.push({
      fechaHora: String(b.FechaHora || ''),
      nombre: String(b.Nombre || ''),
      rol: String(b.Rol || ''),
      accion: String(b.Accion || ''),
      periodoId: String(b.PeriodoId || ''),
      medidorId: String(b.MedidorId || ''),
      detalle: String(b.Detalle || '')
    });
  });

  var totalLect = statsSrv.agua.total + statsSrv.gas.total;
  var hechasLect = statsSrv.agua.hechas + statsSrv.gas.hechas;
  var pendientesLect = statsSrv.agua.pendientes + statsSrv.gas.pendientes;

  var resumen = {
    total_lecturas: totalLect,
    lecturas_hechas: hechasLect,
    lecturas_pendientes: pendientesLect,
    avance_pct: totalLect ? Math.round((hechasLect * 100) / totalLect) : 0,
    consumo_agua_total: redondear2Serv_(statsSrv.agua.suma_consumo),
    consumo_agua_promedio: promAgua,
    consumo_gas_total: redondear2Serv_(statsSrv.gas.suma_consumo),
    consumo_gas_promedio: promGas,
    atipicos: atipicos,
    alertas_lectura: alertasLectura,
    gas_cerrados: gasCerrados,
    gas_abiertos: gasAbiertos,
    gas_pendientes_hoy: pendientesHoy.length,
    gas_pendientes_cerrar: pendientesHoy.filter(function (p) { return p.accion === 'Cerrar'; }).length,
    gas_pendientes_abrir: pendientesHoy.filter(function (p) { return p.accion === 'Abrir'; }).length,
    prorrogas_vigentes: prorrogasVigentes,
    solicitudes_activas: solicitudesActivas,
    umbral_gas: umbralGas
  };

  var torres = Object.keys(torresMapa).sort();

  return {
    ok: true,
    generado: fechaHoraTextoReporte_(new Date()),
    hoy: hoy,
    filtros: { servicio: servicioFiltro, periodoId: periodoFiltro, torre: torreFiltro, desde: desde, hasta: hasta },
    periodosDisponibles: periodosDisponibles,
    periodosSeleccionados: periodosSeleccionados,
    torres: torres,
    resumen: resumen,
    porTorre: porTorre,
    comparativaDepartamentos: comparativa,
    lecturasDetalle: lecturasSanitizadas,
    cierresGas: {
      umbral: umbralGas,
      pendientesHoy: pendientesHoy,
      estados: estadosGas,
      prorrogas: prorrogas,
      solicitudes: solicitudes
    },
    auditoria: auditoria
  };
}

/** Lista los periodos y torres disponibles en Probador OCR medidores (solo lectura). */
function listarPeriodosServicios(token) {
  requiereReportes_(token);
  var t = leerTablasProbadorServicios_(['Periodos', 'Medidores']);
  var periodos = (t.Periodos || []).slice().reverse().sort(function (a, b) {
    return periodoOrdenTexto_(b).localeCompare(periodoOrdenTexto_(a));
  }).map(function (p) {
    return {
      periodoId: String(p.PeriodoId || ''),
      servicio: String(p.Servicio || '').toLowerCase(),
      mes: String(p.Mes || ''),
      fechaSubida: String(p.FechaSubida || ''),
      estado: String(p.Estado || '')
    };
  });
  var torresMapa = {};
  (t.Medidores || []).forEach(function (m) {
    var tr = String(m.Torre || '').trim().toUpperCase();
    if (tr) torresMapa[tr] = true;
  });
  return { ok: true, periodos: periodos, torres: Object.keys(torresMapa).sort() };
}

/** Dashboard completo de Servicios (agua, gas, comparativa, cierres y auditoría). */
function obtenerDashboardServicios(token, filtros) {
  requiereReportes_(token);
  var r = construirDashboardServicios_(filtros);
  if (r.lecturasDetalle.length > 300) {
    r.lecturasDetalle = r.lecturasDetalle.slice(0, 300);
    r.lecturasRecortadas = true;
  }
  return r;
}

/** Devuelve las 6 hojas para exportar Servicios (Agua, Gas, Cierres y Auditoría) a Excel. */
function obtenerDatosServiciosExcel(token, filtros) {
  var usuario = requiereReportes_(token);
  var r = construirDashboardServicios_(filtros);
  var cg = r.cierresGas;
  var hojas = [
    {
      nombre: 'Lecturas',
      columnas: ['Periodo', 'Servicio', 'Torre', 'Codigo', 'Nombre', 'Inicial', 'Final', 'Consumo', 'Estado', 'Alerta', 'Origen', 'Usuario', 'FechaHora', 'Notas'],
      filas: r.lecturasDetalle.map(function (l) {
        return [l.periodoId, l.servicio, l.torre, l.codigo, l.nombre, l.inicial === null ? '' : l.inicial, l.final === null ? '' : l.final,
          l.consumo === null ? '' : l.consumo, l.estado, l.alerta, l.origen, l.usuario, l.fechaHora, l.notas];
      })
    },
    {
      nombre: 'Comparativa Consumo',
      columnas: ['Servicio', 'Torre', 'Departamento', 'Periodo', 'Inicial', 'Final', 'Consumo', 'Promedio servicio', 'Diferencia %', 'Atipico', 'Alerta', 'Usuario'],
      filas: r.comparativaDepartamentos.map(function (c) {
        return [c.servicio, c.torre, c.departamento, c.periodoId, c.inicial === null ? '' : c.inicial, c.final === null ? '' : c.final,
          c.consumo, c.prom_servicio, c.dif_pct, c.atipico ? 'SI' : 'NO', c.alerta, c.usuario];
      })
    },
    {
      nombre: 'Por Torre',
      columnas: ['Servicio', 'Torre', 'Medidores', 'Leidos', 'Pendientes', 'Consumo total', 'Consumo promedio', 'Consumo max', 'Depto mayor consumo'],
      filas: r.porTorre.map(function (pt) {
        return [pt.servicio, pt.torre, pt.total, pt.hechas, pt.pendientes, pt.consumo_total, pt.consumo_promedio, pt.consumo_max, pt.depto_max];
      })
    },
    {
      nombre: 'Cierres de Gas',
      columnas: ['Torre', 'Codigo', 'Unidad', 'Estado fisico', 'Pendiente hoy', 'FechaHora', 'Usuario', 'Nota', 'Comentario'],
      filas: (function () {
        var pendMapa = {};
        cg.pendientesHoy.forEach(function (p) { pendMapa[p.clave] = p.accion; });
        return cg.estados.map(function (es) {
          return [es.torre, es.codigo, es.unidad, es.estado, pendMapa[es.unidad] || 'Sin cambio', es.fechaHora, es.usuario, es.nota, es.comentario];
        });
      })()
    },
    {
      nombre: 'Prorrogas y Solicitudes',
      columnas: ['Tipo', 'Id', 'Torre', 'Unidad', 'Estado', 'Vigencia / Fecha', 'Accion / Motivo', 'Usuario', 'CreadaEn'],
      filas: cg.prorrogas.map(function (p) {
        return ['Prorroga', p.id, p.torre, p.unidad, p.vigente ? 'Vigente' : p.estado, p.hasta, p.motivo, p.usuario, p.creadaEn];
      }).concat(cg.solicitudes.map(function (s) {
        return ['Solicitud', s.id, s.torre, s.unidad, s.estado, s.fecha, s.accion + (s.nota ? ' — ' + s.nota : ''), s.usuario, s.creadaEn];
      }))
    },
    {
      nombre: 'Auditoria Servicios',
      columnas: ['FechaHora', 'Nombre', 'Rol', 'Accion', 'PeriodoId', 'MedidorId', 'Detalle'],
      filas: r.auditoria.map(function (a) {
        return [a.fechaHora, a.nombre, a.rol, a.accion, a.periodoId, a.medidorId, a.detalle];
      })
    }
  ];

  registrarAuditoria_(usuario.id_usuario, usuario.correo, 'EXPORTAR_SERVICIOS_EXCEL', 'SERVICIOS', '', '',
    r.filtros.servicio + (r.filtros.torre ? ' torre ' + r.filtros.torre : ''));

  return {
    ok: true,
    generado: r.generado,
    filtros: r.filtros,
    resumen: r.resumen,
    periodosSeleccionados: r.periodosSeleccionados,
    hojas: hojas
  };
}

/** Genera el PDF formal de Servicios (Agua, Gas, Comparativa, Cierres de Gas y Auditoría) y lo archiva en Drive. */
function generarServiciosPdf(token, filtros) {
  var usuario = requiereReportes_(token);
  var r = construirDashboardServicios_(filtros);
  var s = r.resumen;
  var cg = r.cierresGas;
  var e = escHtmlReporte_;
  function tabla_(titulo, columnas, filas, max) {
    if (!filas.length) return '<h3>' + e(titulo) + '</h3><p class="vacio">Sin registros.</p>';
    var cuerpo = filas.slice(0, max || filas.length).map(function (f) {
      return '<tr>' + f.map(function (v) { return '<td>' + e(v) + '</td>'; }).join('') + '</tr>';
    }).join('');
    var nota = (max && filas.length > max) ? '<p class="vacio">Se muestran ' + max + ' de ' + filas.length + ' registros; el detalle completo está en el Excel.</p>' : '';
    return '<h3>' + e(titulo) + '</h3><table><thead><tr>' + columnas.map(function (c) { return '<th>' + e(c) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + cuerpo + '</tbody></table>' + nota;
  }
  function kpi_(titulo, valor) { return '<td class="kpi"><div class="v">' + e(valor) + '</div><div class="t">' + e(titulo) + '</div></td>'; }

  var perDesc = r.periodosSeleccionados.map(function (p) { return p.servicio.toUpperCase() + ': ' + (p.mes || p.periodoId); }).join(' · ') || 'Sin periodo';
  var filtrosTxt = 'Servicio: ' + r.filtros.servicio.toUpperCase() + ' · Periodos: ' + perDesc +
    (r.filtros.torre ? ' · Torre: ' + r.filtros.torre : '');

  var html = '<html><head><meta charset="utf-8"><style>' +
    'body{font-family:Arial,sans-serif;font-size:10px;color:#222;margin:24px;}' +
    'h1{color:#1F4E78;font-size:18px;margin:0;}h2{color:#1F4E78;font-size:13px;margin:18px 0 6px;border-bottom:2px solid #1F4E78;padding-bottom:3px;}' +
    'h3{font-size:11px;margin:12px 0 4px;color:#333;}.sub{color:#555;margin:2px 0 10px;}' +
    'table{border-collapse:collapse;width:100%;margin-bottom:6px;}th{background:#1F4E78;color:#fff;text-align:left;padding:4px;font-size:9px;}' +
    'td{border-bottom:1px solid #ddd;padding:3px 4px;font-size:9px;vertical-align:top;}' +
    '.kpis td.kpi{border:1px solid #cfd8e3;text-align:center;padding:8px;width:16%;}.kpi .v{font-size:15px;font-weight:bold;color:#1F4E78;}.kpi .t{font-size:8px;color:#555;}' +
    '.vacio{color:#777;font-style:italic;}.pie{margin-top:20px;color:#777;font-size:8px;}' +
    '</style></head><body>' +
    '<h1>Condominio Maestro Meridiano 103</h1>' +
    '<div class="sub"><b>Auditoría y Lecturas de Servicios (Agua y Gas)</b> — ' + e(filtrosTxt) + '</div>' +
    '<h2>Indicadores generales</h2>' +
    '<table class="kpis"><tr>' +
    kpi_('Lecturas avance', s.lecturas_hechas + '/' + s.total_lecturas + ' (' + s.avance_pct + '%)') +
    kpi_('Consumo agua total', s.consumo_agua_total) +
    kpi_('Prom. agua / depto', s.consumo_agua_promedio) +
    kpi_('Consumo gas total', s.consumo_gas_total) +
    kpi_('Prom. gas / depto', s.consumo_gas_promedio) +
    kpi_('Consumos atípicos', s.atipicos) +
    '</tr><tr>' +
    kpi_('Gas cerrados', s.gas_cerrados) +
    kpi_('Gas abiertos', s.gas_abiertos) +
    kpi_('Pendientes cierre/ap.', s.gas_pendientes_hoy) +
    kpi_('Prórrogas vigentes', s.prorrogas_vigentes) +
    kpi_('Solicitudes activas', s.solicitudes_activas) +
    kpi_('Umbral corte gas', '$' + s.umbral_gas) +
    '</tr></table>' +
    '<h2>Resumen por Torre</h2>' +
    tabla_('Lecturas y consumo agrupados por torre', ['Servicio', 'Torre', 'Medidores', 'Leídos', 'Pendientes', 'Consumo total', 'Promedio', 'Máximo', 'Depto. mayor consumo'],
      r.porTorre.map(function (pt) {
        return [pt.servicio.toUpperCase(), pt.torre, pt.total, pt.hechas, pt.pendientes, pt.consumo_total, pt.consumo_promedio, pt.consumo_max, pt.depto_max];
      })) +
    '<h2>Comparativa de consumo entre departamentos</h2>' +
    tabla_('Departamentos ordenados de mayor a menor consumo', ['Servicio', 'Departamento', 'Inicial', 'Final', 'Consumo', 'Prom. servicio', 'Dif. %', 'Alerta'],
      r.comparativaDepartamentos.map(function (c) {
        var alerta = c.atipico ? ('ATÍPICO' + (c.alerta ? ' · ' + c.alerta : '')) : c.alerta;
        return [c.servicio.toUpperCase(), c.departamento, c.inicial === null ? '' : c.inicial, c.final === null ? '' : c.final,
          c.consumo, c.prom_servicio, (c.dif_pct > 0 ? '+' : '') + c.dif_pct + '%', alerta];
      }), 80) +
    '<h2>Control y cierres de Gas</h2>' +
    tabla_('Pendientes operativos de hoy (' + r.hoy + ')', ['Torre', 'Departamento', 'Acción requerida'],
      cg.pendientesHoy.map(function (p) { return [p.torre, p.departamento, p.accion]; })) +
    tabla_('Estado físico registrado de gas', ['Torre', 'Código', 'Estado', 'Fecha / Hora', 'Usuario', 'Nota'],
      cg.estados.map(function (es) { return [es.torre, es.codigo, es.estado, es.fechaHora, es.usuario, es.nota]; }), 80) +
    '<h2>Prórrogas y solicitudes de gas</h2>' +
    tabla_('Prórrogas de gas', ['Unidad', 'Vence', 'Estado', 'Motivo', 'Autorizó'],
      cg.prorrogas.map(function (p) { return [p.unidad, p.hasta, p.vigente ? 'Vigente' : p.estado, p.motivo, p.usuario]; }), 50) +
    tabla_('Solicitudes activas e historial reciente', ['Unidad', 'Acción', 'Fecha', 'Estado', 'Usuario', 'Nota'],
      cg.solicitudes.map(function (sl) { return [sl.unidad, sl.accion, sl.fecha, sl.estado, sl.usuario, sl.nota]; }), 40) +
    '<h2>Auditoría reciente de servicios</h2>' +
    tabla_('Últimos movimientos en Probador OCR', ['Fecha / Hora', 'Usuario', 'Rol', 'Acción', 'Periodo', 'Medidor', 'Detalle'],
      r.auditoria.map(function (a) { return [a.fechaHora, a.nombre, a.rol, a.accion, a.periodoId, a.medidorId, a.detalle]; }), 40) +
    '<div class="pie">Generado el ' + e(r.generado) + ' por ' + e(usuario.nombre_completo || usuario.correo) + ' desde Bitácora de Mantenimiento MM103 (solo lectura de Probador OCR).</div>' +
    '</body></html>';

  var sufijo = r.filtros.servicio + (r.filtros.torre ? '_' + r.filtros.torre : '') + '_' + r.hoy;
  var nombre = 'Reporte Servicios MM103 ' + sufijo + '.pdf';
  var pdf = Utilities.newBlob(html, 'text/html', 'reporte_servicios.html').getAs('application/pdf').setName(nombre);
  var url = '';
  try { url = carpetaReportes_().createFile(pdf).getUrl(); } catch (err) { url = ''; }
  registrarAuditoria_(usuario.id_usuario, usuario.correo, 'EXPORTAR_SERVICIOS_PDF', 'SERVICIOS', '', '', filtrosTxt);
  return { ok: true, nombre: nombre, base64: Utilities.base64Encode(pdf.getBytes()), url: url };
}
