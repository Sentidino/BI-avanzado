import type { ReportId } from "@/lib/crm-reports";

/** Informes comerciales: título y pregunta que responde cada uno. */
export const REPORTS: Record<ReportId, { title: string; lead: string; href: string }> = {
  direccion: { href: "/crm/informes/direccion", title: "Dirección comercial", lead: "¿Quién tiene cobertura suficiente y qué decisión necesita dirección esta semana? Previsión por comercial, equipo y total." },
  cambios: { href: "/crm/informes/cambios", title: "Qué ha cambiado en la previsión", lead: "Entre dos cortes semanales: altas, aplazamientos, ganadas, perdidas y cambios de importe y de probabilidad." },
  captacion: { href: "/crm/informes/captacion", title: "Captación y actividad del embudo", lead: "¿Qué etapa necesita actividad esta semana? Embudo, empresas contactadas y conversión por canal, sector y zona." },
  conversion: { href: "/crm/informes/conversion", title: "Conversión y operaciones bloqueadas", lead: "¿Dónde se frena la venta? Éxito, ciclo, presupuestos, etapas, motivos de pérdida y operaciones paradas." },
  contratacion: { href: "/crm/informes/contratacion", title: "Contratación y margen", lead: "¿Qué se ha contratado y con qué margen? Por comercial y línea de servicio, con las conciliaciones pendientes." },
  fiabilidad: { href: "/crm/informes/fiabilidad", title: "Cuánto podemos confiar en el forecast", lead: "Lo previsto en cada corte semanal frente a lo contratado 90 y 180 días después, y de dónde viene la diferencia." },
  salud: { href: "/crm/informes/salud", title: "Salud de las propuestas", lead: "¿Qué operaciones abiertas necesitan ayuda? Última señal del comprador y del comercial, compromiso vigente y causa del aviso." },
  decision: { href: "/crm/informes/decision", title: "A quién falta incorporar para cerrar", lead: "Por oportunidad: quién pide, usa, evalúa y aprueba la compra, qué falta por confirmar y cuál es el bloqueo prioritario." },
  seguimiento: { href: "/crm/informes/seguimiento", title: "Qué seguimiento corresponde hoy", lead: "A quién escribir o llamar hoy, por qué y por qué canal. Respeta fechas acordadas, respuestas y peticiones de no contacto." },
  prioridad: { href: "/crm/informes/prioridad", title: "A qué leads dedicar tiempo esta semana", lead: "Cola de cuentas por encaje e interés, valorados por separado, con la evidencia y el siguiente paso de cada una." },
  atencion: { href: "/crm/informes/atencion", title: "Reparto de consultas y primera atención", lead: "Qué consultas esperan dueño o atención, cuánto se tarda en horario laborable y a quién conviene asignarlas." },
  cierre: { href: "/crm/informes/cierre", title: "Previsión de cierre", lead: "Cuánto se cerrará en el periodo según el histórico, según Odoo y según los comerciales, con la declarada como techo y el optimismo de cada comercial." },
  ganadas: { href: "/crm/informes/ganadas", title: "Ganadas y perdidas", lead: "Tasa de cierre frente al periodo anterior, por comercial, origen e importe; motivos y etapa de pérdida; perfil de las ganadas frente a las perdidas." },
  origen: { href: "/crm/informes/origen", title: "Origen de las consultas", lead: "De dónde vienen las consultas y cuáles acaban en venta, por origen, medio y campaña; datos incompletos, posibles duplicados y cuándo entran." },
  velocidad: { href: "/crm/informes/velocidad", title: "Velocidad de ventas", lead: "Cuánto tarda en entrar el dinero: abiertas, tasa de cierre, importe medio y ciclo, de los últimos 12 meses frente a los 12 anteriores." },
  referidos: { href: "/crm/informes/referidos", title: "Referidos y clientes actuales", lead: "¿Cuánto llega por recomendación y qué clientes actuales muestran una señal para ampliar?" },
};
