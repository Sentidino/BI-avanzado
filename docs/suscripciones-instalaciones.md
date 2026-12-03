# Suscripciones e instalaciones

Pantalla del módulo de CRM (`/crm/suscripciones`), con entrada fija en el menú lateral, grupo «CRM y ventas». La ve quien tiene el módulo de CRM. Tiene dos informes con el mismo periodo:

1. **Altas y bajas de suscripciones**: cuántos contratos entran y salen y cuánto ingreso mensual recurrente suponen.
2. **Clientes con instalación**: quién ha comprado algún producto de instalación.

## Periodo, empresa y cartera

- **Periodo**: por defecto, el **mes pasado** (el último mes completo). También «Este mes», «Este trimestre», «Este año», «Últimos 12 meses» o unas fechas a medida, de tres años como mucho. El periodo va en la URL, así que un enlace reproduce la vista.
- **Empresa**: la seleccionada en la cabecera (cookie `empresa`, ver [multiempresa.md](multiempresa.md)). Se aplica en `lib/subscriptions.ts`, no en la página. Con «Todas las empresas» se suman sin consolidar, como en el resto de pantallas.
- **Cartera**: quien solo ve su cartera comercial solo ve sus contratos y sus pedidos (el comercial del pedido). Ven la columna «Comercial» los administradores y el propio comercial; el resto ve las mismas cifras sin el nombre del comercial, igual que en los demás informes de CRM.

## Altas y bajas de suscripciones

| Concepto | Regla |
| :--- | :--- |
| Alta | Suscripción **nueva**: pedido de venta marcado como suscripción (`is_subscription`), confirmado (`sale` o `done`), con fecha de inicio (`start_date`) en el periodo y que **no sale de otro contrato** (`subscription_id` y `origin_order_id` vacíos) |
| Renovación | No es un alta. En Odoo 19 la renovación es un pedido nuevo que apunta al contrato anterior (`subscription_id`) y al primero de la cadena (`origin_order_id`). El contrato renovado pasa a `5_renewed` |
| Baja | Suscripción cerrada (`subscription_state` = `6_churn`) con fecha de fin (`end_date`) en el periodo. Un contrato renovado no es una baja |
| Motivo de la baja | `close_reason_id` (modelo `sale.order.close.reason`). Si no hay, «Sin motivo» |
| Importe mensual | `recurring_monthly` del contrato, sin IVA, en la moneda de la empresa (dividido por el tipo de cambio del pedido). Si Odoo no lo tiene, la fila dice «Sin dato en Odoo» y no suma: no se pone un cero |
| Cliente | El contacto comercial (la empresa, no la persona de contacto), con enlace a su ficha en la app |

En pantalla:

- Totales del periodo: altas, bajas y saldo neto, en número de contratos y en ingreso mensual.
- Gráfica de barras (ECharts): altas y bajas **por semana** si el periodo tiene menos de 92 días y **por mes** si tiene más, en el **mismo eje** (número de contratos), sin doble eje. El ingreso mensual va en el tooltip.
- Dos tablas (TanStack Table), una de altas y otra de bajas: cliente, pedido con enlace a Odoo, plan, fecha, importe mensual, comercial y, en las bajas, el motivo. Se pueden ordenar y exportar.

Avisos:

- Si este Odoo no ha enviado datos de suscripciones (módulo no instalado o pendiente de sincronizar), no hay altas ni bajas que contar y se dice.
- Si hay contratos renovados pero ningún pedido trae el enlace al contrato anterior (campo inexistente en esa versión o sincronización pendiente), se avisa de que **las renovaciones pueden contarse como altas**.

## Clientes con instalación

| Concepto | Regla |
| :--- | :--- |
| Producto de instalación | Producto cuyo nombre empieza por «Instalación», sin distinguir mayúsculas. No tienen referencia interna ni categoría propia, así que se identifican por el nombre |
| Qué cuenta | Pedido de venta **confirmado** (`sale` o `done`) con alguna línea de esos productos, por **fecha del pedido** dentro del periodo. Cuentan también las líneas a 0 € |
| Importe | Base sin IVA de las líneas de instalación (no del pedido entero), en la moneda de la empresa |

En pantalla: resumen (clientes, pedidos e importe), gráfica de pedidos por producto (solo si hay más de un producto) y una tabla por cliente con los productos de instalación comprados, número de pedidos, importe sin IVA, fecha del último pedido y enlace a ese pedido en Odoo.

## Datos

Todo sale de la copia de Odoo en PostgreSQL, nunca de Odoo en vivo. La interfaz llama al motor (`POST /crm/suscripciones`) solo desde el servidor. Solo lectura sobre Odoo.

Campos nuevos que se copian de `sale.order` (migración `0059`): `subscription_id`, `origin_order_id` y `close_reason_id` (con su nombre). Al aplicar la migración se relee `sale.order` entero una vez. Si un campo no existe en el Odoo del cliente, queda vacío: la sincronización cruza la lista con `fields_get`.

Los nombres de campo se han contrastado con el código del módulo `sale_subscription` de la versión 19. Es un módulo Enterprise cuyo código no es público: se usó una copia no oficial y coincide con copias de la 18. En la 19, `set_close` escribe `end_date` (hoy, o una fecha anterior si ya la tenía) y pone el contrato en `6_churn`; si se cierra a fin de periodo, el estado no cambia hasta esa fecha. **Pendiente: confirmarlo contra un Odoo 19 real con suscripciones**, incluido si Odoo conserva `recurring_monthly` en un contrato dado de baja.

## Límites

- El enlace al cliente lleva a su ficha, que es del módulo de Finanzas: quien solo tiene CRM verá el aviso de que no tiene acceso.
- Un contrato que se reabre en Odoo vuelve a no tener fecha de fin y deja de contar como baja.
- El cambio de nombre de un producto cambia lo que cuenta como instalación, también hacia atrás.

## Verificado

- Motor, `tests/test_crm_suscripciones.py` (8), con importes calculados a mano: alta nueva frente a renovación y presupuesto sin confirmar, alta en otra moneda, bajas dentro y fuera del periodo y contrato renovado que no es baja, baja sin importe, gráfica por semanas y por meses, instalaciones con líneas a 0 € y productos que no cuentan, empresa seleccionada, cartera del comercial, Odoo sin el módulo, aviso cuando falta el enlace de renovación y fechas al revés.
- Interfaz: el menú (Vitest) y el periodo por defecto, a medida y no válido (Vitest).
- e2e: la entrada del menú abre el mes pasado, en enero de 2026 sale el alta de la suscripción del Odoo simulado con enlace a la ficha del cliente, y la pantalla pasa la auditoría de accesibilidad en claro, en oscuro y a 390 px.
