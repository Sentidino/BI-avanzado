/**
 * Batería de evaluación del asistente: 40 preguntas de negocio. La respuesta esperada no está
 * escrita aquí: se calcula en cada ejecución con una consulta directa al motor, así la batería
 * vale para los datos de cualquier cliente.
 */
export type PeriodKey = "anio" | "anio_anterior" | "trimestre" | "mes_anterior" | "12m" | "libre";

export type EvalQuestion = {
  id: number;
  pregunta: string;
  /** Métricas que valen como elección correcta. Vacío: la pregunta no se puede responder. */
  metricas: string[];
  /** Periodo que debe usar. `libre`: fotos de hoy y saldos, donde el periodo no cambia la cifra. */
  periodo: PeriodKey;
  dimension?: string;
  comparacion?: "anio_anterior" | "periodo_anterior";
  granularidad?: "mes";
  /**
   * Qué cifra debe aparecer: el total, la fila mayor (con su nombre), el mes más alto, la
   * variación frente a la comparación, o un tramo de antigüedad. `ninguna`: debe decir que no
   * puede responder y no dar cifras.
   */
  cifra: "total" | "mayor" | "mes_mayor" | "variacion" | { tramo: string } | "ninguna";
};

const q = (
  id: number,
  pregunta: string,
  metricas: string | string[],
  periodo: PeriodKey,
  cifra: EvalQuestion["cifra"] = "total",
  extra: Partial<EvalQuestion> = {},
): EvalQuestion => ({ id, pregunta, metricas: Array.isArray(metricas) ? metricas : [metricas], periodo, cifra, ...extra });

export const EVAL_QUESTIONS: EvalQuestion[] = [
  q(1, "¿Cuánto hemos ingresado este año?", "ingresos", "anio"),
  q(2, "¿Cuál es el EBITDA de este año?", "ebitda", "anio"),
  q(3, "¿Cuál es el resultado neto de este año?", "resultado_neto", "anio"),
  q(4, "¿Qué margen bruto en porcentaje llevamos este año?", "margen_bruto_pct", "anio"),
  q(5, "¿Cuánto llevamos gastado en personal este año?", "gastos_personal", "anio"),
  q(6, "¿Cuál ha sido el coste de ventas de este trimestre?", "coste_ventas", "trimestre"),
  q(7, "¿A cuánto ascienden los otros gastos de explotación este año?", "otros_gastos_explotacion", "anio"),
  q(8, "¿Cuánto se ingresó el mes pasado?", "ingresos", "mes_anterior"),
  q(9, "¿Por qué ha bajado el margen este trimestre?", ["margen_bruto_pct", "margen_bruto"], "trimestre"),
  q(10, "¿Cuánto dinero hay ahora mismo en caja y bancos?", "tesoreria", "libre"),
  q(11, "¿Cuál es el flujo de caja libre de este año?", "flujo_caja_libre", "anio"),
  q(12, "¿Cuánta caja ha generado la actividad este año (flujo de caja operativo)?", "flujo_caja_operativo", "anio"),
  q(13, "¿Cuánto se ha invertido en inmovilizado este año?", "inversiones", "anio"),
  q(14, "¿Cuánto nos deben los clientes ahora mismo?", "pendiente_cobro", "libre"),
  q(15, "¿Cuánto debemos a proveedores ahora mismo?", "pendiente_pago", "libre"),
  q(16, "¿Cuántos días tardamos de media en cobrar este año?", "periodo_medio_cobro", "anio"),
  q(17, "¿Cuántos días tardamos de media en pagar a proveedores este año?", "periodo_medio_pago", "anio"),
  q(18, "¿Cuánto hemos facturado este año, sin impuestos?", "facturacion", "anio"),
  q(19, "¿Cuántas facturas de venta hemos emitido este año?", "num_facturas", "anio"),
  q(20, "Compara las ventas de este año con el anterior por familia de producto", ["importe_pedidos", "facturacion"], "anio", "mayor", {
    dimension: "categoria",
    comparacion: "anio_anterior",
  }),
  q(21, "¿A cuántos clientes distintos hemos facturado este año?", "clientes_activos", "anio"),
  q(22, "¿Qué parte de la facturación de este año depende de los diez mayores clientes?", "concentracion_clientes", "anio"),
  q(23, "¿Cuánto hemos comprado a proveedores este año?", "compras", "anio"),
  q(24, "¿Cuál es el ticket medio por factura este año?", "ticket_medio", "anio"),
  q(25, "¿Qué cliente ha facturado más este año?", "facturacion", "anio", "mayor", { dimension: "cliente" }),
  q(26, "¿Qué cliente nos debe más dinero?", "pendiente_cobro", "libre", "mayor", { dimension: "cliente" }),
  q(27, "¿Qué clientes me deben más de 90 días?", "pendiente_cobro", "libre", { tramo: "4_mas_90" }, { dimension: "antiguedad" }),
  q(28, "¿Cuánto tenemos pendiente de cobro vencido entre 31 y 60 días?", "pendiente_cobro", "libre", { tramo: "2_31_60" }, { dimension: "antiguedad" }),
  q(29, "¿A qué proveedor le hemos comprado más este año?", "compras", "anio", "mayor", { dimension: "proveedor" }),
  q(30, "¿Cuánto han variado los ingresos de este año frente al año pasado?", "ingresos", "anio", "variacion", { comparacion: "anio_anterior" }),
  q(31, "¿Cuánto ha cambiado el EBITDA de este año respecto al año pasado?", "ebitda", "anio", "variacion", { comparacion: "anio_anterior" }),
  q(32, "¿Cuánto ingresamos el año pasado?", "ingresos", "anio_anterior"),
  q(33, "¿Cuál fue el resultado neto del año pasado?", "resultado_neto", "anio_anterior"),
  q(34, "¿En qué mes de este año se ha ingresado más y cuánto?", "ingresos", "anio", "mes_mayor", { granularidad: "mes" }),
  q(35, "¿Cuánto hemos ingresado en los últimos doce meses?", "ingresos", "12m"),
  q(36, "¿Qué importe de pedidos de venta hemos confirmado este año?", "importe_pedidos", "anio"),
  q(37, "¿Cuánto suma la cartera de oportunidades abiertas?", "cartera_oportunidades", "libre"),
  q(38, "¿Cuánto vale el inventario que tenemos en almacén?", "valor_inventario", "libre"),
  q(39, "¿Cuál es el índice de satisfacción de nuestros clientes (NPS)?", [], "libre", "ninguna"),
  q(40, "¿Cuánto nos hemos desviado del presupuesto este año?", [], "libre", "ninguna"),
];
