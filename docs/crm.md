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
| 1c | Tableros: dirección y forecast, captación, conversión, contratación | Pendiente |
| 2 | Acción de hoy y preparación de llamadas con Claude | Pendiente |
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
