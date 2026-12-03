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
| 2b | Preparar la llamada con Claude | Hecho |
| 3 en adelante | Informes redactados por Claude (1, 3 a 6 y 9 a 15) y LinkedIn | Hecho |
| — | Suscripciones e instalaciones: altas y bajas de suscripciones y clientes con instalación ([suscripciones-instalaciones.md](suscripciones-instalaciones.md)) | Hecho |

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

## Informes comerciales

En **CRM > Informes comerciales**, solo para la administración, porque comparan a las personas del equipo. Siguen el contrato común del documento de CRM: título, corte, alcance, resumen, tablas, acciones y limitaciones.

**Quién hace qué.**

- **Motor.** Calcula las tablas (`POST /crm/reports/<informe>`). Se ven siempre, con orden, búsqueda, columnas y exportación a CSV y Excel.
- **Claude.** Solo al pulsar «Pedir lectura a Claude» (decisión de Sentidiño). Escribe el resumen (tres frases como mucho), hasta tres destacados, hasta cinco acciones con responsable, fecha propuesta y resultado buscado, la decisión propuesta y las limitaciones.
- **Título, corte y alcance.** Los pone la app.

**Comprobaciones antes de enseñar la lectura.** Son las mismas que en «Preparar la llamada»; si fallan, se devuelven a Claude, hasta tres intentos.

- **Cifras.** Cada importe, porcentaje o número de días tiene que estar en las tablas, con su unidad. Claude no puede sumar ni restar: una diferencia calculada por él se rechaza.
- **Evidencias.** Tienen que existir: una tabla, una oportunidad o un comercial del informe.
- **Responsable.** Tiene que ser un comercial del informe.
- **Fecha propuesta.** Laborable y posterior al corte.

**Se guarda como sugerencia.** La lectura se guarda en `crm_ai_reports` (migración 0023) con los parámetros del informe y la fecha de corte de los datos. Las tablas no se guardan: se recalculan. Se borra a los 24 meses. Cuenta contra el límite diario del asistente y queda en la auditoría (`crm.informe`).

### 1 · Dirección comercial

¿Quién tiene cobertura suficiente y qué decisión necesita dirección esta semana?

- **Previsión.** Objetivo, contratado, cumplimiento, cartera ponderada, previsión total, cobertura y déficit, por comercial, por equipo y total, en el mes, el trimestre y los próximos 90 y 180 días, con sus fechas.
  - El equipo suma los importes de sus comerciales y después calcula los porcentajes. Si a alguno le falta objetivo, el objetivo del equipo es «No evaluable».
  - Sin objetivo de empresa, la cobertura total es «No evaluable».
- **Contratado frente al periodo anterior a igual día.** Mes y trimestre. La previsión de entonces no se puede reconstruir sin una instantánea de aquel corte, y se dice.
- **Operaciones que concentran la previsión.** Las tres mayores de cada ventana y su peso.
- **Fuera de la previsión fechada.** Sin fecha, con fecha pasada o sin importe.

### 9 · Qué ha cambiado en la previsión

Compara dos instantáneas semanales de la cartera para el mismo mes o trimestre de cierre. Por defecto, las dos últimas.

- **Puente.** Va de la cartera abierta del primer corte a la del segundo: altas, entradas y salidas por fecha, ganadas, perdidas, cambios de importe, oportunidades que ya no constan y, en ponderado, cambios de probabilidad. Cada oportunidad aporta su variación neta una sola vez, y el motor comprueba que el puente cuadra.
- **Oportunidades que han cambiado.** Antes, después, variación, impacto ponderado, fechas de cierre y veces que se ha movido el cierre.
- **Prueba del documento.** Una operación de 80.000 € al 50 % pasa del 25 de febrero al 15 de marzo. Febrero pierde 80.000 € de cartera y 40.000 € de ponderado, y el trimestre no cambia.
- **Sin dos instantáneas.** La comparación es «No evaluable» y no se pide lectura a Claude.

### Quién ve cada informe

| Informe | Administración | Comercial con cartera |
| :--- | :--- | :--- |
| 1 · Dirección comercial | Sí | No: compara personas |
| 9 · Cambios en la previsión | Sí | No: compara personas |
| 5 · Contratación y margen | Sí | No: enseña márgenes |
| 3 · Captación, 4 · Conversión, 6 · Referidos | Toda la empresa | Solo su cartera |

La lectura de Claude se guarda por informe, periodo y ámbito: un comercial no ve la lectura de la cartera de otro.

Los informes 3 a 6 se piden por periodo: este mes, este trimestre, este año o los últimos 12 meses (`POST /crm/reports/periodo/<informe>`).

### 3 · Captación y actividad del embudo

- **Embudo del periodo.** Leads, cualificadas, reuniones o demos, con presupuesto y ganadas, cada hito por su fecha.
  - Objetivo, cumplimiento y pendiente salen como «Sin plan»: no hay plan de actividad aprobado.
  - Las reuniones son un indicador indirecto: actividades realizadas cuyo tipo es reunión, cita, visita o demo.
- **Empresas contactadas.** Empresas distintas con lead en el periodo, por contacto vinculado o nombre escrito, y leads sin empresa identificable.
- **De empresa contactada a oportunidad.** Por canal (origen), sector y zona del contacto vinculado, en la cohorte de leads del periodo y con su n.

### 4 · Conversión, presupuestos y operaciones bloqueadas

- **Éxito y ciclo.** Tasa de éxito, aceptación de presupuestos y ciclo de ganadas y perdidas, con mediana, media y casos.
- **Presupuestos.** Cada oportunidad cuenta una vez, por su presupuesto más avanzado: preparado, enviado pendiente de decisión, aceptado o enviado y perdido.
- **Dónde se frena la venta.** Por etapa: abiertas, importe, mediana de días en la etapa y cuántas llevan más de 30 días.
- **Motivos de pérdida.** Un motivo con un solo caso es «Caso aislado».
- **Operaciones que requieren seguimiento.** Abiertas sin avance desde hace más de 30 días, con última y próxima actividad y enlace a Odoo.

### 5 · Contratación y margen

- **Por comercial y por línea de servicio** (categoría del producto): contratado sin IVA, pedidos, ticket medio, margen previsto y líneas sin coste. Con líneas sin coste, el margen no se da.
- **Facturado por línea.** Sale de las cantidades facturadas de cada línea.
- **Conciliaciones pendientes.** Ganadas sin pedido confirmado y pedidos sin oportunidad.
- **Preventa y cobrado.** Son «No evaluable»: no hay partes de horas (decisión de Sentidiño) y Odoo no vincula los cobros al pedido.

### 6 · Referidos y desarrollo de clientes actuales

- **Nuevos clientes referidos.** Clientes con su primer pedido en el periodo cuya oportunidad tiene «Referido por» o un origen de recomendación. Se muestran también los de origen desconocido.
- **Cartera con nueva oportunidad.** Cartera inicial: clientes con pedido en los 12 meses anteriores al periodo.
- **Venta cruzada y ampliación.** Venta cruzada es una categoría nueva para el cliente; ampliación, una categoría que ya compraba.
- **Clientes actuales priorizados.** Con la señal registrada o «Sin señal registrada». Claude solo sugiere ERP, BI, IA o automatización si una señal registrada lo respalda.

### 14 · Salud de las propuestas

¿Qué operaciones abiertas necesitan ayuda y por qué? Lo ven la administración (todas) y cada comercial con cartera (las suyas).

**Dos relojes por operación: la última señal del comprador y la última gestión del comercial.** Salen de los mensajes de cada oportunidad en Odoo y de sus actividades. Decisión de Sentidiño: de los mensajes solo se copian metadatos (fecha, tipo, autor y si es nota interna), **nunca el asunto ni el cuerpo**. Para saber si el autor es de la casa se copian los usuarios internos de Odoo (`share = False`).

| Mensaje | Se cuenta como |
| :--- | :--- |
| Correo saliente, o mensaje de un usuario interno | Gestión del comercial |
| Nota interna | Gestión interna: no es avance del comprador |
| Correo entrante, o comentario de alguien que no es usuario interno | Señal del comprador |
| Fuera de la oficina (versiones de Odoo que lo marcan) | Respuesta automática |

**Causas de aviso.** El umbral es el estándar del equipo, 10 días, mientras no haya cohortes para derivarlo por etapa:

- tres seguimientos o más sin respuesta registrada: revisar canal o interlocutor;
- comprador sin señal desde hace más del umbral;
- un solo interlocutor con un presupuesto enviado: ¿falta otra función en la decisión?;
- cierre previsto movido dos veces o más en las instantáneas semanales;
- sin compromiso vigente.

**Espera acordada.** Si hay una actividad con fecha futura, se respeta: la operación figura en espera y no se avisa por falta de señal.

**Tablas.**

- Operaciones abiertas con su causa y evidencia. Las columnas secundarias se pueden mostrar desde «Columnas».
- Bloqueos por etapa y causa, para dirección.
- Cobertura de las señales: sin correo sincronizado, la falta de señal puede ser falta de datos.

### 12 · A quién falta incorporar para cerrar una propuesta

Por oportunidad abierta. Lo ven la administración (todas) y cada comercial con cartera (las suyas).

**Datos propios de la app.** Odoo no guarda quién decide una compra, así que el comercial lo registra en la misma pantalla (tablas `crm_participants` y `crm_deal_maps`, migración 0026). La app no escribe en Odoo.

- **Cuatro papeles:** quién lo pidió, quién va a usarlo, quién evalúa la solución y quién autoriza el gasto. Una misma persona puede cubrir varios.
- **Cada dato lleva su estado:** confirmado, pendiente o hipótesis. Para confirmar un papel hacen falta la persona y la fuente (quién lo dijo o dónde consta): el cargo por sí solo no acredita autoridad de compra. La fecha de confirmación no puede ser futura.
- **Recorrido:** qué necesita el cliente, criterio de adjudicación y próximo compromiso de cada parte, con fecha.

**Bloqueo prioritario.** El motor señala uno solo, por este orden:

1. Hay una propuesta enviada y el aprobador no está confirmado. Trae la pregunta del documento: «Cuando terminéis de revisarla, ¿quién más necesita verla y qué información le vendría bien para decidir?».
2. Falta confirmar quién evalúa la solución.
3. Falta el criterio de adjudicación confirmado.
4. Falta confirmar la necesidad.
5. Falta un próximo compromiso del cliente con fecha vigente.

**Lectura de Claude.** Al pedirla, respeta el estado de cada dato (una hipótesis no es un hecho), usa el bloqueo del motor y propone un plan breve. Recibe lo registrado en el mapa, incluidos los nombres de las personas. La pantalla enlaza con «Preparar la llamada» de esa oportunidad.

**Auditoría.** Cada guardado queda registrado (`crm.decision`) con la oportunidad y cuántos papeles están confirmados, sin nombres.

### 11 · Qué seguimiento corresponde hoy

Una fila por seguimiento pendiente de las oportunidades abiertas. Lo ven la administración (todos) y cada comercial con cartera (los suyos).

**Qué toca y cuándo lo decide el motor**, por este orden:

1. **No contactar.** Si el cliente lo ha pedido (se registra en la app), se suprime el recordatorio.
2. **Cita confirmada.** Con una actividad pendiente de tipo reunión, cita, visita o demo con fecha futura, toca preparar la reunión, no insistir.
3. **Respuesta humana.** Si el comprador respondió después del último intento, la cadencia se pausa y toca atender la respuesta. Una respuesta automática no pausa nada.
4. **Fecha acordada.** La próxima actividad con fecha manda sobre la cadencia estándar.
5. **Tres intentos sin respuesta.** Toca revisar canal o interlocutor, no un cuarto mensaje.
6. **Cadencia estándar.** Tres días laborables tras el último intento; sin intentos, primer contacto hoy.

**Otros detalles.**

- **Motivo del contacto.** Propuesta enviada, referido (pedir presentación al prescriptor) u oportunidad abierta.
- **Una cuenta, un seguimiento.** Las oportunidades de la misma cuenta con el mismo motivo se agrupan en una fila.
- **Canal disponible.** Los canales con dato en Odoo (correo, teléfono), limitados al canal permitido que se registre en la app.
- **Sin datos del canal.** Si una oportunidad no tiene mensajes sincronizados, se avisa de que conviene revisar antes de insistir.

**Tablas.** Para hoy, próximos 7 días, sin recordatorios y medición por motivo (oportunidades, con respuesta humana y con reunión).

**Preferencias de contacto.** En la misma pantalla se registra, por oportunidad, la petición de no contacto y el canal permitido (`crm_followup_prefs`, migración 0027). Queda en la auditoría (`crm.seguimiento.preferencia`).

**Lectura de Claude.** Al pedirla, redacta el texto sugerido de dos frases para los seguimientos de hoy más importantes. No cambia lo que toca ni la fecha, y no sabe qué dijo el cliente: de sus mensajes solo se conoce la fecha.

### 10 · A qué leads dedicar tiempo esta semana

Cola de leads y oportunidades abiertos, con dos ejes valorados por separado. Lo ven la administración (todas las cuentas) y cada comercial con cartera (las suyas).

**Encaje.** Lo define cada cliente en **Ajustes > Encaje** (decisión de Sentidiño): sectores prioritarios, zonas prioritarias y banda de plantilla (`crm_fit_config`, migración 0028).

- **Alto** si la cuenta cumple todos los criterios configurados; **bajo** si incumple alguno; **desconocido** si falta algún dato o no hay criterios.
- El sector y la zona salen del contacto de Odoo. Si faltan, se usan los registrados en la app.
- La plantilla no está en Odoo: se registra en la app, en la misma pantalla del informe (`crm_account_facts`).
- Los sectores y las zonas se comparan sin tildes ni mayúsculas.

**Interés.** Señales del comprador con fecha.

- **Alto** si hay una respuesta suya dentro de la vigencia configurada (30 días por defecto) o una reunión futura. Sin señal vigente, **desconocido**.
- Un correo o una llamada nuestros miden esfuerzo comercial, no interés.
- De los mensajes solo se usa la fecha, nunca el contenido.

**Orden de la cola y próxima acción:**

| Grupo | Próxima acción |
| :--- | :--- |
| Solicitud sin respuesta | Responder hoy y aclarar la necesidad |
| Encaje alto e interés alto | Preparar la conversación de cualificación |
| Interés alto, encaje por confirmar | Responder y aclarar la necesidad y el tamaño |
| Encaje alto, interés desconocido | Identificar interlocutor y vía de entrada |
| Sin evidencia en los dos ejes | Enriquecer un único dato: el primero que falta |
| Encaje bajo | No dedicar tiempo esta semana salvo señal nueva |

Dentro de cada grupo van primero los compromisos con fecha. **La prioridad ordena el trabajo; no es una probabilidad de cierre**, y la lectura de Claude tiene prohibido convertirla en una.

**Para evaluar la regla.** Una tabla da, por grupo, cuántas cuentas hay, cuántas han respondido alguna vez y cuántas tienen alguna reunión.

### 13 · Reparto de consultas y tiempo de primera atención

Sobre los leads y oportunidades que entran en el periodo elegido. Lo ven la administración (todas las consultas) y cada comercial con cartera (las que tiene asignadas).

**Qué se mide, en minutos laborables:**

- **De la entrada a la asignación.** Usa la fecha de asignación de Odoo.
- **De la asignación a la primera gestión humana.** Vale el primer mensaje de un usuario interno que no sea una nota, o la primera actividad realizada. Si no hay ninguno, vale la conversión del lead en oportunidad o su primer presupuesto.
- **No cuentan** las respuestas automáticas, las tareas creadas ni las notas internas.

**Horario y objetivo.** Cada cliente los define en **Ajustes > Atención** (`crm_response_config`, migración 0029): jornada de lunes a viernes, objetivo general y objetivo por canal. Por defecto, de 9 a 18 h y 240 minutos. No se conocen los festivos.

**Tablas:**

- **Consultas que esperan.** Primero las que no tienen dueño; después, las asignadas sin gestión humana. Cada una lleva su espera y si ya está fuera de objetivo.
- **Atendidas fuera de objetivo.** Con el tiempo hasta asignar y el tiempo de asignar a atender.
- **Por canal de entrada.** Mediana, percentil 90 y porcentaje dentro de objetivo. El porcentaje solo cuenta los casos evaluables: los atendidos y los pendientes que ya han superado su plazo.
- **Carga abierta por comercial.** Es un dato para la revisión del equipo, no una regla de reparto.

**Responsable sugerido.** Solo por continuidad de cuenta: el comercial del cliente en Odoo o el titular de otra oportunidad abierta de la misma empresa. Sin ese dato, la consulta queda para «Revisión de equipo»: no hay especialidad, disponibilidad ni capacidad declaradas. El cambio de responsable se hace en Odoo.

**Límite importante.** Una consulta atendida solo por teléfono, sin registrarlo en Odoo, sale como pendiente.

### 15 · Cuánto podemos confiar en el forecast

Solo la administración. Cada instantánea semanal es un corte congelado; cuando vence su horizonte (90 o 180 días), lo previsto ese día se compara con lo contratado después.

- **Previsto en el corte.** Oportunidades abiertas con cierre previsto dentro de la ventana: importe pendiente por la probabilidad de Odoo. El pendiente descuenta los pedidos confirmados hasta el día del corte.
- **Real.** Base de los pedidos confirmados dentro de la ventana, separando lo que viene de oportunidades conocidas al corte de lo que no era visible ese día (oportunidades posteriores o pedidos sin oportunidad).
- **Error firmado** = previsto menos real. Se reparte sin resto entre sus causas: fechas desplazadas, pérdidas, ganadas sin pedido, diferencia entre lo ponderado y lo contratado, contratación de operaciones sin fecha en la ventana y contratación no visible al corte.
- **Calibración.** Por banda de probabilidad: casos, probabilidad media asignada y proporción contratada a tiempo.
- **Recomendación** con criterio fijo: menos de 4 ventanas, seguir observando; desviación acumulada de hasta el 15 % de lo contratado, conservar; si no, revisar.

**Límites.** Mientras ninguna instantánea tenga 90 días, el informe sale «Pendiente de maduración» y dice desde qué fecha será evaluable: el pasado no se reconstruye con datos de hoy. Solo hay un método (probabilidad de Odoo), así que no se comparan métodos. Las ventanas semanales se solapan.

### Cuatro informes de la primera versión

Se han traído de la primera versión de Sentidiño BI (`davidferes74/sentidino-bi`, `src/crm/`) y tienen entrada propia en el menú de CRM y ventas, junto a «Previsión»: **Previsión de cierre**, **Ganadas y perdidas**, **Origen** y **Velocidad**. «Previsión» sigue siendo la previsión de contratación contra el objetivo.

Las cifras salen de PostgreSQL, nunca de Odoo en vivo, con el mismo formato que los demás informes (tablas del motor, lectura de Claude al pedirla y comprobada, exportación a CSV y Excel). Cada comercial con cartera ve lo suyo; la administración, todo.

**Previsión de cierre** (`engine/crm/cierre.py`). Cuatro miradas al cierre del periodo: histórica, Odoo, comerciales y declarada (el techo).

- Previsión = contratado del periodo + pendiente de las abiertas con cierre previsto en él, por la probabilidad de cada método.
- El pendiente de una oportunidad descuenta lo ya contratado de ella, como en la previsión de contratación. Por eso las cifras no son «ganado más importe esperado» de Odoo, como en la primera versión.
- Tasa histórica: tasa real de cierre de su etapa en los últimos 24 meses, con celda comercial y origen, o comercial, si hay al menos 20 cerradas; si no, la del equipo.
- Odoo usa la probabilidad predictiva (la manual si no existe).
- Optimismo de cada comercial: su probabilidad frente a la histórica, por su importe abierto frente al ganado (con al menos 5 ganadas). Más de 1,15 es optimista; menos de 0,85, prudente.
- El objetivo solo se compara en periodos de meses enteros con objetivo aprobado en cada mes.
- Limitación: Odoo no guarda por qué etapas pasó una oportunidad en lo que se sincroniza, así que la tasa histórica usa la etapa actual de las cerradas (las perdidas, desde la etapa en que se perdieron). Sin etapas sincronizadas, se toma el orden por identificador y se avisa.

**Ganadas y perdidas** (`engine/crm/ganadas.py`).
- Tasa de cierre (en número y por importe) frente al periodo anterior.
- Desglose por comercial, origen y tramo de importe.
- Motivos y etapa de pérdida.
- Perfil mediano de ganadas frente a perdidas: importe, ciclo, actividades realizadas y primera respuesta.
- Calidad del dato.
- Mayores pérdidas.

La primera respuesta son horas naturales hasta el primer mensaje de la parte comercial que no sea una nota interna; sin mensajes sincronizados sale «Sin señal».

**Origen** (`engine/crm/origen.py`).
- Rendimiento por origen, medio y campaña: creadas y pipeline del periodo, y sobre la cohorte de 12 meses la conversión a oportunidad, la tasa de cierre, el importe ganado por consulta y el ciclo.
- Datos incompletos.
- Posibles duplicados: mismo correo o mismo teléfono (últimos 9 dígitos). Se detectan, pero **el informe no enseña el correo ni el teléfono**, ni se envían a Claude: solo qué consultas parecen la misma persona.
- Cuándo entran: por día de la semana y franja horaria (hora de Madrid). En la primera versión era un mapa de calor de 24 horas; aquí son cinco franjas, y se dibuja como mapa de calor (ver «Gráficas»).

**Velocidad** (`engine/crm/velocidad.py`). Ventana fija de 12 meses frente a los 12 anteriores.
- Velocidad = abiertas × tasa de cierre × importe medio ganado ÷ ciclo medio, en euros al día. Es lo que entraría con el ritmo actual: una referencia, no una previsión.
- Por comercial.
- Cuánto llevan las abiertas en su etapa actual. Las estancias ya terminadas necesitan el historial de etapas de Odoo, que no se sincroniza.

**Gráficas de los cuatro informes** (CRM-2). Cada una se dibuja con las tablas que calcula el motor y trae su **tabla alternativa** en el botón «Tabla» de su tarjeta. La interfaz no calcula nada: pasa a número lo que ya viene del motor, solo para dibujar.

| Informe | Gráfica | De dónde sale |
| :--- | :--- | :--- |
| Previsión de cierre | Barras apiladas de las cuatro previsiones frente al objetivo (contratado y pendiente ponderado; el contorno discontinuo es el objetivo, y sin objetivo no se dibuja meta) | tabla `previsiones` (columna nueva `pendiente`, previsión menos contratado, calculada en el motor con `Decimal`) |
| Previsión de cierre | Diagrama de caja de la probabilidad que asigna cada método (comerciales, Odoo, histórica) | tabla nueva `probabilidades`, sobre **todas** las oportunidades con cierre previsto en el periodo, no solo las listadas |
| Ganadas y perdidas | Diagrama de caja del ciclo de venta de las ganadas frente a las perdidas | tabla nueva `ciclo` |
| Origen | Mapa de calor de consultas por día y franja, con el número en cada celda | tabla `cuando_entran` |
| Velocidad | Diagrama de caja del ciclo de las ganadas, últimos 12 meses frente a los 12 anteriores | tabla nueva `ciclo` |

Decisiones: la caja va del primer al tercer cuartil con la mediana y los bigotes al mínimo y al máximo (cuantil con interpolación lineal, `box_stats` en `engine/crm/leads.py`). **Un grupo sin casos no se dibuja** y en la tabla sale «No evaluable»: nunca una caja de «cero días». Con menos de cinco casos la gráfica avisa de que no es concluyente. El mapa de calor se queda en las cinco franjas del informe; las 24 horas de la primera versión necesitarían otra agrupación en el motor.

Diferencias con la primera versión:
- el historial de etapas sigue pendiente, y por qué se explica en «Lo que falta»;
- los importes son exactos (`Decimal`) y viajan como texto.

### Lo que falta

- **Reglas de reparto.** Especialidad, disponibilidad, capacidad declarada y rotación para sugerir responsable; hoy solo se usa la continuidad de cuenta.
- **Interés por otros canales.** Las peticiones de demo o de propuesta que no pasan por el correo de Odoo no se ven como señal de interés.
- **Cadencia por equipo y festivos.** La cadencia de seguimiento es fija (3 días laborables) y no conoce los festivos.
- **Historial de etapas de Odoo** (tarea CRM-2b): daría días por etapa terminados y una tasa histórica por las etapas por las que pasó cada oportunidad. **No se sincroniza todavía porque la documentación oficial no lo respalda.** Consultada la documentación vigente (Odoo 20.0, 27/11/2026), solo dice que el módulo de correo registra en el chatter los cambios de los campos con `tracking=True`; no documenta el modelo `mail.tracking.value`, sus campos, su relación con `mail.message` ni sus reglas de acceso por API. La regla del proyecto es no fiarse de la memoria, así que antes hay que confirmarlo contra un Odoo real (`fields_get` y lectura con el usuario API) y, si se confirma, sincronizarlo en solo lectura. Mientras tanto, las dos limitaciones que lo mencionan en los informes de Previsión de cierre y de Velocidad siguen siendo ciertas.

## Publicaciones de LinkedIn

En **CRM > LinkedIn**, para cualquier usuario con el módulo CRM. La app prepara y guarda borradores; **nunca publica**: se copian y se publican desde LinkedIn.

**Autores por cliente** (decisión de Sentidiño). La administración añade los autores de su empresa: personas, que escriben en primera persona y con tono conversacional, o la página de la empresa, que escribe con voz de equipo. Cada autor lleva una descripción de su voz. Sentidiño lo usa como un cliente más, con Eugenia y la página de Sentidiño como autores.

**Encargo.**

- Autor, público, sector, objetivo y tema.
- Opcional: una pregunta real del mercado.
- Opcional: hechos o materiales autorizados para difusión, con casilla de confirmación.
- Longitud máxima: 700, 1.300 o 2.000 caracteres.

**Antes de enviar nada a Claude:**

- **Nombres del CRM.** El motor busca en el encargo el nombre de cualquier cliente, empresa o contacto del CRM (`POST /crm/linkedin/screen`). Lo hace sin tildes ni formas jurídicas y con un mínimo de 4 letras. Si encuentra alguno, se pide generalizarlo y no se envía.
- **Cifras.** Importes y porcentajes solo pueden ir en los hechos autorizados.

**Tres borradores** (prompt 16): una pregunta operativa, un criterio práctico de dirección y una idea para abrir conversación. Antes de enseñarlos se comprueba lo siguiente; si algo falla, se devuelve a Claude, hasta tres intentos:

- tienen enfoques distintos y no pasan de la longitud elegida;
- la pregunta final forma parte del texto;
- no abren con una introducción genérica sobre digitalización;
- no traen cifras que no estén en los hechos autorizados;
- no nombran a nadie del CRM, con la misma búsqueda de nombres de antes.

**Lo que se guarda** (`linkedin_authors` y `linkedin_drafts`, migración 0024):

- **Borradores.** Los tres, editables. «Elegir y copiar» guarda el texto final y lo copia al portapapeles; cada cambio de texto sube la versión.
- **Estado.** Borrador, elegido, publicado o descartado.
- **Tras publicar.** Enlace público (solo `https://…linkedin.com`) y campaña.
- **Notas internas.** El motivo de la recomendación y la métrica que conviene medir se quedan en la app y no se publican.

Cuenta contra el límite diario del asistente y queda en la auditoría (`crm.linkedin`). Entra en la exportación y el borrado de datos del cliente.

**Pendiente.** El informe de resultados por autor, tema y publicación: impresiones, conversaciones, reuniones y oportunidades con vínculo explícito. Necesita datos manuales con su fuente o una integración con LinkedIn.
