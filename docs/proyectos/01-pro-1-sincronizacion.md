# PRO-1: sincronizar los proyectos de Odoo

Primera fase del tablero de rentabilidad de proyecto (`00-diseno.md`). Solo lectura sobre Odoo 19 y 20. No hay pantalla todavía: esta fase trae los datos.

## Qué se copia

| Modelo de Odoo | Módulo | Qué aporta |
| :--- | :--- | :--- |
| `project.project` | project | El proyecto: cliente, cuenta analítica, responsable, fechas, fase, estado de la última actualización y horas asignadas |
| `project.task` | project, hr_timesheet | Tareas: estado, horas asignadas y realizadas, avance, vencimiento, hito y personas |
| `project.milestone` | project | Hitos: fecha límite, si está cumplido y cuándo |
| `project.update` | project | Actualizaciones de estado: estado declarado, avance declarado y fecha |
| `account.analytic.line` (campos nuevos) | hr_timesheet, sale_timesheet | A qué proyecto y tarea va cada parte de horas, de quién es y qué línea de pedido lo factura |
| `sale.order` y `sale.order.line` (campos nuevos) | sale_project | El proyecto de cada pedido y de cada línea, y su reparto analítico |
| `purchase.order.line` (campo nuevo) | purchase | Reparto analítico de las compras, para lo comprometido por proyecto |

Los nombres de campo están contrastados con el código de la rama 19.0 de Odoo Community. Para Odoo 20 solo están contrastados los campos básicos de `project.project`. La sincronización cruza cada campo con el Odoo del cliente: lo que no exista queda vacío y **un Odoo sin el módulo de proyectos sincroniza igual**, con esas tablas vacías.

## Decisiones

- **Las horas realizadas del proyecto no se copian**: Odoo no las guarda, las recalcula. Se sumarán de los partes de horas en el motor (PRO-2 y PRO-4).
- **El coste de cada parte de horas ya viene valorado** por Odoo en el apunte analítico (importe negativo, a coste hora del empleado). No hace falta copiar el coste hora.
- **Del empleado solo se copia el nombre** que aparece en el parte de horas, lo mínimo para repartir horas por persona. No se copia la ficha de empleado, ni su salario, ni su coste hora.

## Migración 0056

Crea las cuatro tablas de proyecto en el esquema `raw`, añade las columnas nuevas e índices por proyecto y por cuenta analítica, y obliga a **releer una vez** apuntes analíticos, pedidos de venta con sus líneas y líneas de compra. Tiene `downgrade`: borra las tablas y columnas nuevas, que se reconstruyen sincronizando de nuevo.

## Pruebas

- `test_proyectos_tareas_hitos_y_partes_de_horas` (contra las dos API de Odoo): el proyecto con su cliente y su cuenta analítica, tres tareas, dos hitos, una actualización, los partes de horas con su proyecto y tarea, y el pedido vinculado.
- `test_un_odoo_sin_el_modulo_de_proyectos_sincroniza_igual`.
- La cadena de migraciones sube y baja entera.

## Pendiente

Confirmar los campos contra un Odoo 19 o 20 real con proyectos, partes de horas e hitos. Siguiente fase: PRO-2, economía real por proyecto.
