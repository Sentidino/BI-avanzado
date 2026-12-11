/** Paquete de prueba de una tesorería parcial: sin líneas de crédito, con colchón de −130.000 €. */
export const PACKAGE = {
  run_id: "5f0c2f6e-6a7b-4a8e-9f0a-1b2c3d4e5f60",
  plantilla: "weekly_liquidity",
  version_plantilla: "1",
  informe: "I05",
  estado: "partial",
  perimetro: { tipo: "company", empresa_id: 1, empresa: "Empresa Demo" },
  corte: "2026-12-10",
  moneda: "EUR",
  sincronizado: "2026-12-10T07:30:00+00:00",
  parametros: {},
  periodo_comparable: null,
  fuentes: ["Odoo: saldo contable de caja y bancos"],
  conciliacion: "no_medida",
  supuestos_version: "base",
  hechos: [
    { id: "caja_utilizable", etiqueta: "Caja utilizable al corte", valor: "20000.00", unidad: "moneda", naturaleza: "observado", fecha: "2026-12-10", comparacion: null, cobertura: null, evidencias: ["saldo_bancos"] },
    { id: "base_min", etiqueta: "Menor colchón sobre la reserva (base)", valor: "-130000.00", unidad: "moneda", naturaleza: "estimado", fecha: "2026-12-17", comparacion: null, cobertura: null, evidencias: ["calendario"] },
    { id: "base_argmin", etiqueta: "Semana del menor colchón (base)", valor: "1", unidad: "semanas", naturaleza: "estimado", fecha: "2026-12-17", comparacion: null, cobertura: null, evidencias: ["calendario"] },
    { id: "linea_disponible", etiqueta: "Línea de crédito disponible", valor: null, unidad: "moneda", naturaleza: "observado", fecha: "2026-12-10", comparacion: null, cobertura: null, evidencias: [] },
  ],
  series: [
    { id: "holgura_base", etiqueta: "Colchón sobre la reserva (base)", grano: "semana", eje: "Semana", unidad: "moneda", escenario: "base", puntos: [{ x: "2026-12-17", etiqueta: "Semana 1", valor: "-130000.00", estado: "previsto" }] },
  ],
  graficas: [{ id: "headroom_by_week", tipo: "lineas", titulo: "Colchón semanal sobre la reserva", series: ["holgura_base"], umbral: "0.00", umbral_etiqueta: "Reserva operativa cubierta" }],
  evidencias: [
    { id: "saldo_bancos", tipo: "consulta", etiqueta: "Saldo contable de caja y bancos", referencia: {} },
    { id: "calendario", tipo: "consulta", etiqueta: "Cobros y pagos previstos", referencia: {} },
  ],
  limitaciones: [{ codigo: "sin_lineas_de_credito", mensaje: "Faltan las líneas de crédito: se da la caja antes de financiación.", afecta: ["linea_disponible"], detalle: null }],
  huella: "a".repeat(64),
  creado: "2026-12-10T08:00:00+00:00",
};

