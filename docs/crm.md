# Módulo de CRM y Ventas

Responde a tres preguntas de cada comercial:

- ¿Llegaré a mi objetivo con las operaciones que tengo?
- ¿Qué actividad debo generar esta semana para vender dentro de tres meses?
- ¿Con quién debo hablar hoy y qué necesito conseguir?

Se construye por partes:

| Parte | Contenido | Estado |
| :--- | :--- | :--- |
| 1a | Módulos visibles por rol y por usuario | Hecho |
| 1b | Datos de CRM de Odoo, objetivos de contratación e instantáneas semanales | Hecho |
| 1c | Tableros: dirección y forecast, captación, conversión, contratación | Hecho |
| 2a | «Acción de hoy»: motor de reglas y avisos con estado | Hecho |
| 2b | Preparar la llamada con Claude | Pendiente |
| 3 en adelante | Informes redactados por Claude, seguimiento, fiabilidad del forecast, LinkedIn | Pendiente |

## Decisiones de negocio

| Decisión | Valor |
| :--- | :--- |
| Para quién es | Para cualquier cliente. Cada rol o usuario ve los módulos que elija un administrador |
| Qué llega a Claude | Solo campos estructurados y actividades. Ni notas ni cuerpos de correo |
| Probabilidad para ponderar la cartera | La de Odoo. Cuando haya historia, se mostrará al lado la tasa histórica |
| Preventa | No hay partes de horas: el coste de preventa no se calcula |
| Origen de los pedidos | Desde la oportunidad o desde Ventas directamente. Los pedidos sin oportunidad cuentan como contratado y se muestran aparte |
| Tablero de dirección | Solo para administradores |
| Cuándo interviene Claude en los avisos | Solo al pedirlo («Preparar la llamada»). Las tarjetas de «Acción de hoy» salen de reglas fijas, sin coste |
| Umbrales de los avisos | Estándar: parada más de 30 días, propuesta sin respuesta más de 10 días, cierre próximo en 14 días, probabilidad alta desde el 70 % en las dos primeras etapas |

## Qué se copia de Odoo

Comprobado en el código fuente de Odoo 17, 19 y 20. Un campo que no exista en una versión se queda vacío: la sincronización cruza la lista con los campos de cada Odoo.

| Modelo | Campos nuevos | Notas |
| :--- | :--- | :--- |
| `crm.lead` | Fecha de conversión, último cambio de etapa, origen, medio, campaña, referido, empresa y persona de contacto, correo, teléfono, probabilidad automática, ingreso recurrente | `won_status` no existe en Odoo 17: el resultado se deduce. Archivada es perdida y al 100 % es ganada |
| `crm.stage` | Nombre, orden, si es ganada, si está plegada | El equipo de la etapa cambia de tipo entre versiones y no se copia |
| `mail.activity` | Tipo, resumen, fecha límite, fecha de realización, responsable, si está activa | Solo las actividades de oportunidades. La nota es texto libre y no se copia |
| `sale.order` | Oportunidad de la que sale el pedido | Con el módulo `sale_crm` |

**Actividades realizadas.** Odoo 19 y 20 las archivan, así que la app las ve. Odoo 17 las borra salvo en los tipos marcados para conservarlas. Con Odoo 17 el historial de actividades realizadas es incompleto, y las pantallas lo dirán: «Sin actividad realizada registrada en el historial disponible».

**Correo y teléfono.** Se guardan para saber qué canal hay para contactar. A Claude solo le llegará si existe cada canal, nunca el dato.

## Modelo analítico

| Vista | Contenido |
| :--- | :--- |
| `mart.fact_oportunidades` | Una fila por oportunidad, con estado (abierta, ganada o perdida), etapa y su orden, origen, canales disponibles y fecha del último cambio de etapa |
| `mart.fact_actividades` | Una fila por actividad de oportunidad: tipo, fecha límite, si está realizada y cuándo |
| `mart.fact_ventas` | Ahora con la oportunidad de cada pedido |

## Objetivos de contratación

En **Ajustes > Objetivos**, un administrador fija lo que cada comercial debe contratar cada mes, sin IVA. La fila «Toda la empresa» es el objetivo global.

- **Casilla vacía:** significa «sin objetivo», no cero. Con ella el cumplimiento sale como «No evaluable».
- **Formato:** los importes se escriben en formato español («12.000» o «12.500,50»). Se rechaza lo ambiguo, como «12.00», que podría ser doce o mil doscientos.
- **Qué es contratado:** la suma sin IVA de los pedidos de venta confirmados, por fecha de confirmación. Es la métrica `importe_pedidos` del catálogo.

## Instantáneas semanales

Cada sincronización guarda una foto de la cartera en `pipeline_snapshots` para la semana en curso, de lunes a domingo en hora de Madrid. La siguiente sincronización de esa misma semana la sustituye, así que cada semana queda con su último estado.

- **Qué entra:** las oportunidades abiertas y las ganadas o perdidas desde el lunes anterior. Así, entre dos semanas seguidas se ve qué se ganó y qué se perdió.
- **Qué guarda de cada una:** importe, probabilidad, etapa, comercial y fecha prevista de cierre.
- **Para qué sirve:** para explicar qué ha cambiado en la previsión de una semana a otra (prompt 9) y para medir la fiabilidad del forecast cuando venzan los horizontes (prompt 15).

**La historia empieza al activarse.** Odoo no guarda cómo estaba la cartera cada semana, así que no se puede reconstruir hacia atrás.

## Tableros

En el menú **CRM**, que solo aparece a quien tiene el módulo. Tres páginas:

| Página | Qué responde |
| :--- | :--- |
| Previsión (`/crm`) | ¿Llegaremos al objetivo? Por ventana: objetivo, contratado, cartera ponderada, previsión, cobertura y déficit o excedente |
| Actividad (`/crm/actividad`) | Embudo del periodo, conversión por origen, tasa de éxito, ciclo de venta, motivos de pérdida y operaciones estancadas con enlace a Odoo |
| Contratación (`/crm/contratacion`) | Contratado por comercial: pedidos, ticket medio, margen y parte sin oportunidad |

**Quién ve qué.** El desglose por comercial solo lo ven los administradores. Un usuario vinculado a un comercial ve solo lo suyo. El resto de usuarios con el módulo ve los totales de la empresa.

### Reglas de cálculo

- **Contratado:** pedidos confirmados (`sale` o `done`) por fecha de confirmación, sin IVA. No es lo facturado ni lo cobrado.
- **Cartera ponderada:** para cada oportunidad abierta con cierre previsto en la ventana, (ingreso esperado − pedidos confirmados ya ligados a ella) × probabilidad de Odoo. Así un pedido parcial no se cuenta dos veces.
- **Previsión:** contratado más cartera ponderada. **Cobertura:** previsión entre objetivo.
- **Ventanas:** mes y trimestre en curso, próximos 90 y 180 días. Las de 90 y 180 días parten meses y no hay reparto aprobado del objetivo mensual, así que su objetivo, cobertura y déficit salen «No evaluable».
- **Objetivo de la empresa:** la fila «Toda la empresa» de Ajustes > Objetivos, no la suma de los comerciales. Si no está fijada, sale «No evaluable».
- **Fuera de la previsión:** las oportunidades abiertas sin fecha, con la fecha vencida o sin importe se muestran aparte. No se trasladan solas al mes actual.
- **Concentración:** peso de las tres mayores oportunidades en la cartera ponderada de la ventana.
- **Embudo:** cada hito se cuenta por su propia fecha (leads por creación, cualificadas por conversión, propuestas por el primer presupuesto no cancelado, ganadas y perdidas por cierre). Varias revisiones de un presupuesto cuentan como una propuesta. Odoo no registra reuniones realizadas: no se cuentan.
- **Estancadas:** abiertas sin cambiar de etapa en más de 30 días, de mayor a menor importe, con sus actividades vencidas y la última realizada.
- **Margen:** «No evaluable» si alguna línea no tiene coste en Odoo.
- **Nombre del comercial:** el del registro más reciente, para que un cambio de nombre en Odoo no muestre dos nombres.

## Acción de hoy

En **CRM > Acción de hoy**. Un comercial vinculado a su usuario ve sus avisos; los administradores ven los de todos, con el nombre de cada comercial. El resto de usuarios ve una explicación de cómo vincularse.

Las reglas se evalúan cada vez que se abre la página, con los datos ya copiados de Odoo:

| Regla | Cuándo avisa | Prioridad |
| :--- | :--- | :--- |
| Compromiso vencido | Una tarea de la oportunidad venció y sigue pendiente | Alta |
| Cierre próximo sin camino claro | Cierre en 14 días o menos, sin próximo paso o con tareas vencidas | Alta |
| Oportunidad parada | Más de 30 días sin cambiar de etapa | Media |
| Propuesta sin respuesta | Presupuesto enviado hace más de 10 días, sin respuesta ni cita futura | Media |
| Probabilidad alta sin evidencia | 70 % o más en una de las dos primeras etapas | Media |
| Fecha de cierre pasada | La fecha prevista ya ha pasado | Media |
| Previsión del mes por debajo del objetivo | Cobertura del mes inferior al 100 %, por comercial y para la empresa | Media |
| Sin próximo paso | Ninguna tarea pendiente | Baja |
| Importe sin fecha | Importe sin fecha prevista de cierre | Baja |

**Una tarjeta por oportunidad.** Las señales de una misma oportunidad se agrupan y se ordenan por prioridad, después por lo más antiguo que vence y después por importe. Refrescar no cambia el orden.

**Estados.** Cada señal se guarda en `crm_alerts` con una clave de regla, entidad y episodio:

- **Hecho** y **Descartar** (con motivo) la cierran. Solo vuelve con un episodio nuevo, como otra tarea vencida o otro cambio de etapa.
- **Posponer** la oculta hasta mañana, el próximo lunes o una semana después.
- Si los datos de Odoo dejan de cumplir la regla, se marca como **resuelta** sola.

Atender un aviso no escribe nada en Odoo: el resultado se registra allí.

**Qué no se evalúa todavía.** Actividad inferior al plan semanal, porque aún no hay plan de captación. Margen y preventa, porque no hay mínimo de margen ni partes de horas. La pantalla lo dice.


Cada tarjeta enlaza con **Preparar la llamada** para esa oportunidad.

## Preparar la llamada

En **CRM > Preparar la llamada**. Mismo ámbito que «Acción de hoy»: un comercial ve sus oportunidades abiertas y la administración las de todos.

**Selector.** Una línea por oportunidad abierta, con nombre, cuenta («sin cliente asociado» si no está vinculada en Odoo), comercial e importe. Las que están en «Acción de hoy» llevan ● y salen primero; después van por importe.

**Ficha.** La reúne el motor (`POST /crm/call`) con los datos ya copiados de Odoo, hasta la fecha de corte:

| Bloque | Qué enseña |
| :--- | :--- |
| Ficha | Etapa y días en ella, comercial y equipo, importe y probabilidades. Junto a la de la oportunidad van la automática de Odoo y la tasa histórica de éxito del equipo o de la empresa en 12 meses, con su n. También días abierta, cierre previsto, origen, presupuestos y canales disponibles |
| Actividad | Vencidas (con días de retraso), pendientes y realizadas |
| Cliente | Cuenta vinculada o nombre escrito en la ficha, contacto y motivos de pérdida previos del comercial, con su n |

Incluye el enlace «Abrir en Odoo».

**Guion con Claude, solo al pedirlo.** El botón «Preparar con Claude» envía la ficha y los avisos abiertos de la oportunidad con las instrucciones del prompt 8. Solo campos estructurados y títulos de actividades: nunca cuerpos de correo ni notas. El guion se enseña en el orden pactado: Objetivo, Antes de marcar, Para abrir, Preguntas, Objeciones posibles, Siguiente paso y Riesgos. Lleva el pie «Generado por Claude con los datos disponibles. Registra el resultado de la llamada en Odoo. La app solo consulta el CRM».

**Comprobaciones antes de enseñarlo.** El servidor valida el guion y, si algo falla, se lo devuelve a Claude para que lo corrija, hasta tres intentos. Nunca se enseña un guion que no las haya pasado.

- **Forma.** Claves fijas, hasta cuatro preguntas, dos objeciones y tres riesgos, y textos de longitud acotada.
- **Cifras.** Cada importe, porcentaje o número de días que escribe Claude tiene que estar en los datos enviados, con la misma unidad. Se acepta redondearlo, por ejemplo 70,59 % como 71 %, pero los 10 días en etapa no justifican un «10 %».
- **Evidencias.** Solo se pueden citar registros de la ficha: actividades, presupuestos y avisos.
- **Fecha propuesta.** Laborable y posterior al corte.
- **Sin teléfono.** Tiene que proponer un correo previo para concertar la llamada.

**Se guarda como sugerencia.** Cada guion queda en `crm_call_preps` (migración 0022), con la fecha de corte de los datos, quién lo pidió y el modelo. Al volver a la oportunidad se ve el último guion sin repetir la petición. Si los datos son posteriores, se avisa de que conviene volver a prepararlo. Se borra a los 24 meses, como el registro del asistente, y entra en la exportación y el borrado de datos del cliente.

**Uso y coste.** Cada preparación cuenta contra el límite diario del asistente (`ASSISTANT_DAILY_LIMIT`) y queda en su registro de uso con su coste. También queda en la auditoría (`crm.llamada`).

**Qué no hace.** No escribe nada en Odoo. No ve correos ni notas. En Odoo no existe como dato aparte la valoración propia del comercial, así que se dice que falta en lugar de inventarla.
