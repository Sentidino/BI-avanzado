/**
 * Resúmenes de Sentidiño BI+ para el asistente. Aquí no se calcula nada: se recorta lo que ya ha
 * calculado el motor para que quepa en el contexto, conservando las cifras tal como vienen
 * (cadenas decimales exactas). Lo que no está evaluado se dice, nunca se rellena.
 */
import type { AuditRun, Diagnostic, FindingDetailData, FindingList, FiscalOverview, ImprovementPlan } from "@/lib/bi-plus-schema";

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
    territorio: data.ajustes.territorio,
    criterio_caja: data.ajustes.criterio_caja,
    sii: data.ajustes.sii,
    prorrata: data.ajustes.prorrata,
    obligaciones: data.obligaciones.map((o) => ({ id: o.id, nombre: o.nombre, estado: o.estado, motivo: o.motivo, reglas: o.reglas, declaracion: o.declaracion, cumplimiento: o.cumplimiento, fecha_limite: o.fecha_limite })),
    reglas_registradas: byStatus,
    nota: "Control preventivo, no asesoramiento. Sin declaración cargada no hay cumplimiento ni fecha límite verificada.",
  };
}
