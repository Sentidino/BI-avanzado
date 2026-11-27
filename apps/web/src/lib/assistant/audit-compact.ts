/**
 * Resúmenes de Sentidiño BI+ para el asistente. Aquí no se calcula nada: se recorta lo que ya ha
 * calculado el motor para que quepa en el contexto, conservando las cifras tal como vienen
 * (cadenas decimales exactas). Lo que no está evaluado se dice, nunca se rellena.
 */
import type { Applicability, MarginBridge, AuditRun, Diagnostic, FindingDetailData, FindingList, FiscalOverview, FiscalSummary, ImprovementPlan, Recommendations, Situation } from "@/lib/bi-plus-schema";

const EVIDENCE_ROWS = 10;
const PRODUCT_ROWS = 5;

export function compactAuditSummary(latest: { ejecucion: AuditRun | null; hallazgos: { pendientes: number; vencidos: number; sin_responsable: number } }) {
  const run = latest.ejecucion;
  if (!run) {
    return {
      ejecutada: false,
      motivo: "Todavía no se ha ejecutado ninguna revisión: ningún control tiene resultado, y un control sin ejecutar no aprueba nada.",
      hallazgos: latest.hallazgos,
    };
  }
  return {
    ejecutada: true,
    corte: run.corte,
    sincronizacion_id: run.sincronizacion_id,
    version_reglas: run.version_reglas,
    cobertura: run.cobertura,
    nota: "«no_probado» y «no_aplica» no son «conforme»: son controles sin conclusión. Solo cuentan como conformes los que dicen «conforme».",
    controles: run.resultados.map((r) => ({ regla: r.regla, nombre: r.nombre, estado: r.estado, poblacion: r.poblacion, evaluados: r.evaluados, excepciones: r.excepciones, motivo: r.motivo })),
    hallazgos: latest.hallazgos,
  };
}

export function compactFindingList(list: FindingList) {
  return {
    total: list.total,
    mostrados: list.hallazgos.length,
    hallazgos: list.hallazgos.map((f) => ({
      id: f.id,
      regla: f.regla,
      titulo: f.titulo,
      empresa: f.empresa,
      naturaleza: f.naturaleza,
      severidad: f.severidad,
      confianza: f.confianza,
      estado: f.estado,
      importe_observado: f.importe_observado,
      responsable: f.responsable,
      vence: f.vence,
      vencido: f.vencido,
      no_reaparece_en_la_ultima_revision: f.no_reaparece,
    })),
  };
}

export function compactFinding(finding: FindingDetailData) {
  return {
    id: finding.id,
    regla: finding.regla,
    nombre_de_la_regla: finding.regla_nombre,
    titulo: finding.titulo,
    empresa: finding.empresa,
    naturaleza: finding.naturaleza,
    severidad: finding.severidad,
    confianza: finding.confianza,
    estado: finding.estado,
    importe_observado: finding.importe_observado,
    impacto_confirmado: finding.impacto_confirmado,
    responsable: finding.responsable,
    vence: finding.vence,
    hechos_comprobados: finding.hechos,
    explicaciones_alternativas: finding.hipotesis,
    falta_evidencia: finding.falta_evidencia,
    impacto_por_estado_financiero: finding.impacto,
    propuesta: finding.propuesta,
    prueba_de_cierre: finding.prueba_cierre,
    evidencia: { total: finding.evidencia.length, primeras: finding.evidencia.slice(0, EVIDENCE_ROWS) },
    cronologia_reciente: finding.cronologia.slice(-5),
    no_reaparece_en_la_ultima_revision: finding.no_reaparece,
  };
}

export function compactPlan(plan: ImprovementPlan) {
  return {
    cartera: plan.cartera,
    acciones: plan.acciones.map((a) => ({
      id: a.id,
      titulo: a.titulo,
      estado: a.estado,
      prioridad: a.prioridad,
      esfuerzo: a.esfuerzo,
      confianza: a.confianza,
      responsable: a.responsable,
      vence: a.vence,
      grupo_solape: a.grupo_solape,
      neto_primer_anio: a.cuantificacion.neto_primer_anio,
      neto_anualizado: a.cuantificacion.neto_anualizado,
      resultado_verificado: a.resultado_verificado,
      fecha_verificacion: a.fecha_verificacion,
    })),
    nota: "Lo previsto y lo verificado van aparte. Las acciones con el mismo grupo de solape no se suman.",
  };
}

export function compactDiagnostic(data: Diagnostic) {
  return {
    periodo_actual: data.periodo_actual,
    periodo_anterior: data.periodo_anterior,
    aviso: data.aviso,
    empresas: data.empresas.map((c) => ({
      empresa_id: c.empresa_id,
      empresa: c.empresa,
      moneda: c.moneda,
      ventas_anterior: c.ventas_anterior,
      ventas_actual: c.ventas_actual,
      variacion: c.variacion,
      puente_de_ventas: c.puente,
      residuo_de_redondeo: c.residuo,
      productos_comparables: c.productos_comparables,
      productos_total: c.productos_total,
      productos_con_mas_efecto: c.productos.slice(0, PRODUCT_ROWS),
      cobertura_de_costes: c.rentabilidad.cobertura,
      margen_por_producto: c.rentabilidad.productos.slice(0, PRODUCT_ROWS),
      margen_por_cliente: c.rentabilidad.clientes.slice(0, PRODUCT_ROWS),
      notas_de_rentabilidad: c.rentabilidad.notas,
      es_una_estimacion_circulante: c.circulante,
      nota_circulante: "Los días (10 por palanca) son un supuesto de ejemplo, no un objetivo ni una previsión. Es capital liberado una sola vez, no beneficio ni caja recurrente.",
      equilibrio: c.equilibrio,
    })),
  };
}

export function compactFiscal(data: FiscalOverview) {
  const byStatus = { draft: 0, verified: 0, retired: 0 };
  for (const rule of data.reglas) byStatus[rule.estado] += 1;
  return {
    empresa: data.empresa,
    empresas_disponibles: data.empresas,
    nota_empresa: "El perfil fiscal es de cada empresa y tiene fecha de inicio; no lo extiendas a otras empresas.",
    perfil_vigente_desde: data.perfil.vigente_desde,
    territorio: data.perfil.territorio,
    criterio_caja: data.perfil.criterio_caja,
    sii: data.perfil.sii,
    prorrata: data.perfil.prorrata,
    obligaciones: data.obligaciones.map((o) => ({ id: o.id, nombre: o.nombre, estado: o.estado, motivo: o.motivo, reglas: o.reglas, declaracion: o.declaracion, declaraciones_cargadas: o.declaraciones, cumplimiento: o.cumplimiento, fecha_limite: o.fecha_limite })),
    reglas_registradas: byStatus,
    nota: "Control preventivo, no asesoramiento. Una declaración cargada no prueba cumplimiento: sin fecha límite de una regla verificada no hay cumplimiento. Sin declaración cargada, lo declarado es desconocido, no cero.",
  };
}

const TERMS = {
  lectura: "«mejora» o «empeora» compara la empresa consigo misma (doce meses frente a los doce anteriores) según el sentido de cada indicador; «neutro» no se califica; «no_evaluable» significa que no hay dato o no hay año anterior completo con el que comparar.",
};

export function compactSituation(data: Situation) {
  if (data.empresa === null || data.indicadores === null) {
    return { empresa: null, motivo: data.motivo, empresas_disponibles: data.empresas, fiabilidad: data.fiabilidad };
  }
  return {
    empresa: data.empresa,
    empresas_disponibles: data.empresas,
    nota: "Cifras de una sola empresa; nunca se suman empresas.",
    periodo: data.indicadores.periodo,
    periodo_comparacion: data.indicadores.comparacion_completa ? data.indicadores.periodo_comparacion : null,
    comparacion_completa: data.indicadores.comparacion_completa,
    primer_apunte_contable: data.indicadores.primer_apunte,
    como_leer: TERMS.lectura,
    indicadores: data.indicadores.bloques.flatMap((block) =>
      block.indicadores.map((i) => ({ bloque: block.titulo, id: i.id, nombre: i.nombre, que_es: i.descripcion, formula: i.formula, unidad: i.unidad, valor: i.valor, anterior: i.anterior, variacion: i.variacion, variacion_pct: i.variacion_pct, lectura: i.lectura })),
    ),
    fiabilidad: data.fiabilidad,
    hallazgos_por_resolver: data.atencion.resumen,
    hallazgos_principales: data.atencion.principales.map((f) => ({ id: f.id, regla: f.regla, titulo: f.titulo, severidad: f.severidad, estado: f.estado, importe_observado: f.importe_observado, responsable: f.responsable, vence: f.vence })),
    fiscal: {
      ...data.fiscal,
      documentacion_pendiente: data.fiscal.documentacion_pendiente.map((item) => item.texto),
      nota: "Un control «no_probado» o «sin_ejecutar» no está aprobado. En la deuda, «sin_declarado» es desconocido, no cero, y no se afirma que nada esté vencido: no hay fechas límite verificadas. Sin declaraciones cargadas no se concilia lo declarado con la contabilidad. Es control preventivo, no asesoramiento.",
    },
  };
}

export function compactRecommendations(data: Recommendations) {
  return {
    empresa: data.empresa,
    empresas_disponibles: data.empresas,
    motivo: data.motivo,
    periodo: data.periodo ?? null,
    evaluadas: data.evaluadas,
    nota: "Recomendaciones de un catálogo fijo que el motor evalúa con condiciones objetivas. Ninguna lleva importe de ahorro: no lo estimes. «no_evaluables» no significa que no apliquen, sino que falta el dato.",
    recomendaciones: data.recomendaciones.map((r) => ({
      id: r.id,
      papel: r.rol,
      area: r.area,
      prioridad: r.prioridad,
      titulo: r.titulo,
      por_que: r.por_que,
      evidencias: r.evidencias.map((e) => ({ nombre: e.nombre, unidad: e.unidad, valor: e.valor, lectura: e.lectura })),
      que_hacer: r.acciones,
      como_medir: r.como_medir,
      limitaciones: r.limitaciones,
      ya_en_el_plan: r.accion_id !== null,
      accion_id: r.accion_id,
    })),
    no_evaluables: data.no_evaluables,
  };
}

export function compactFiscalSummary(data: FiscalSummary) {
  if (data.empresa === null) return { empresa: null, empresas_disponibles: data.empresas, faltan: [] };
  return {
    empresa: data.empresa,
    empresas_disponibles: data.empresas,
    ejercicio: data.ejercicio,
    nota_empresa: "La situación fiscal es de una sola empresa y un ejercicio; no la extiendas a otras.",
    perfil_fiscal: data.perfil,
    que_falta_para_concluir: data.faltan.map((item) => item.texto),
    controles_fiscales: data.controles.map((c) => ({ regla: c.regla, nombre: c.nombre, estado: c.estado, motivo: c.motivo, hallazgos_abiertos: c.hallazgos_abiertos, importe_observado_abierto: c.importe_abierto })),
    periodos: data.periodos.map((p) => ({
      modelo: p.modelo,
      periodo: p.periodo,
      declaracion_que_vale: p.declaracion,
      deuda: p.deuda === null ? "lo declarado a ingresar es desconocido: no es cero" : p.deuda,
    })),
    revision: data.revision ?? null,
    nota: "Un control «no_probado» o «sin_ejecutar» no está aprobado. Esta vista no afirma cumplimiento ni vencimiento: no hay fechas límite verificadas. Control preventivo, no asesoramiento.",
  };
}

export function compactApplicability(data: Applicability) {
  if (data.empresa === null) return { empresa: null, empresas_disponibles: data.empresas, senales: [] };
  return {
    empresa: data.empresa,
    empresas_disponibles: data.empresas,
    territorio_indicado: data.territorio,
    senales: data.senales.map((s) => ({ nivel: s.nivel, titulo: s.titulo, detalle: s.detalle, evidencia: s.evidencia.slice(0, 3) })),
    impuestos_usados: data.impuestos.slice(0, 12).map((t) => ({ nombre: t.nombre, lineas: t.lineas, documentos: t.documentos, desde: t.primera, hasta: t.ultima })),
    sector: data.sector,
    nota: data.nota,
  };
}

export function compactMarginBridge(data: MarginBridge) {
  return {
    periodo_actual: data.periodo_actual,
    empresas: data.empresas.map((c) => ({
      empresa: c.empresa,
      moneda: c.moneda,
      margen_anterior: c.margen_anterior,
      margen_actual: c.margen_actual,
      variacion: c.variacion,
      puente: c.puente,
      arbol: c.arbol.hijos
        .filter((n) => n.hipotesis.length > 0)
        .map((n) => ({ efecto: n.nombre, valor: n.valor, pesan_mas: n.productos, hipotesis: n.hipotesis, falta_evidencia: n.falta_evidencia })),
      productos_comparables: c.productos_comparables,
      productos_total: c.productos_total,
      cobertura_coste: c.cobertura,
      notas: c.notas,
    })),
    nota: "Las explicaciones son hipótesis con la evidencia que falta; no las presentes como causas confirmadas.",
  };
}
