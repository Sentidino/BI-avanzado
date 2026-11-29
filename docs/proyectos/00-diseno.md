# Tablero de rentabilidad de proyecto

Diseño del módulo nuevo. Estado: **aprobado para construir** (29/11/2026): Sentidiño respondió las seis preguntas de la sección 10. PRO-1 (sincronización) está construida; el resto, no.

## 1. Para qué sirve

Un gerente quiere abrir un proyecto y saber, sin pedir un informe a nadie:

- **¿En qué estado está?** ¿Va en plazo? ¿Qué hitos y tareas faltan?
- **¿Cuánto ha avanzado?** Y si ese avance es creíble: ¿se corresponde con las horas y el dinero gastados?
- **¿Cuánto debería ganar y cuánto está ganando?** Rentabilidad **teórica** (lo vendido y presupuestado) frente a la **real** (lo facturado y lo gastado hasta hoy), y lo que se espera ganar al cerrar.
- **¿Dónde se desvía?** Qué coste se dispara, qué horas se pasan, qué se factura por detrás del trabajo hecho.

Y, en la cartera, ordenar todos los proyectos por margen, retraso o riesgo para saber cuál mirar primero.

## 2. Reglas que no se rompen (de `CLAUDE.md`)

| Regla | Cómo se cumple |
| :--- | :--- |
| Exactitud | Importes en `NUMERIC` y `Decimal`; en JSON viajan como cadenas; la web solo da formato. Todas las cifras y los porcentajes los calcula el motor. |
| Los paneles leen de PostgreSQL | Todo sale de la copia de Odoo, nunca de Odoo en vivo. |
| La IA no calcula | El asistente consulta el proyecto con una herramienta de solo lectura y sus cifras pasan el verificador. |
| Un informe es configuración | Los umbrales de alerta y el presupuesto propio del proyecto son datos validados, no código. |
| Solo lectura sobre Odoo | El módulo nunca escribe en Odoo. Lo que se teclee (presupuesto propio, umbrales) vive solo en la app. |
| `tenant_id` en todo | Todas las tablas nuevas lo llevan; entran en la exportación y el borrado de datos del cliente. |

Además: **lo real y lo teórico se distinguen siempre**, **sin dato no se inventa** (un coste que no consta es «no evaluable», nunca un cero ni un 100 % de margen) y **cada cifra dice de dónde sale** (Odoo, presupuesto propio o estimación).

## 3. Qué es un proyecto

Hay dos niveles, y el tablero funciona con cualquiera de los dos:

1. **Proyecto = cuenta analítica con cliente.** Es lo que ya usa el ranking de clientes: cada cuenta analítica lleva su cliente y un cliente puede tener varios. Da **rentabilidad real** (ingresos y costes contabilizados), pero no avance.
2. **Proyecto de Odoo (`project.project`) con su cuenta analítica.** Añade avance (tareas, hitos, horas, estado y actualizaciones) y la venta vinculada. Es el caso completo.

Si un proyecto de Odoo no tiene cuenta analítica, se enseña su avance y se avisa de que no hay economía que medir. Si una cuenta analítica no tiene proyecto de Odoo, se enseña la economía y se avisa de que no hay avance.

## 4. Qué se copia de Odoo (solo lectura, Odoo 19 y 20)

Contrastado con el código de la rama 19.0 de `odoo/odoo` (Community). Odoo 20 solo está contrastado para los campos básicos de `project.project`; el resto se confirma al sincronizar contra un Odoo real, y un campo que no exista queda vacío sin hacer fallar nada.

| Modelo | Campos que se copiarían | Estado |
| :--- | :--- | :--- |
| `project.project` | `name`, `partner_id`, `account_id`, `user_id`, `date_start`, `date`, `stage_id`, `last_update_status`, `last_update_id`, `allocated_hours`, `task_count`, `closed_task_count`, `task_completion_percentage`, `sale_line_id`, `active`, `is_template`, `company_id` | Community 19 contrastado |
| `project.task` | `name`, `project_id`, `stage_id`, `state`, `allocated_hours`, `effective_hours`, `progress`, `date_deadline`, `date_end`, `parent_id`, `milestone_id`, `sale_line_id`, `user_ids` | Community 19 contrastado; claves de `state` por confirmar |
| `project.update` | `project_id`, `status`, `progress`, `date`, `name` | Community 19 contrastado |
| `project.milestone` | `project_id`, `name`, `deadline`, `is_reached`, `reached_date` | Community 19 contrastado |
| `account.analytic.line` | ya se copia; añadir `project_id`, `task_id`, `employee_id`, `category`, `so_line` | Community 19 contrastado |
| `purchase.order.line` | ya se copia; añadir `analytic_distribution` (compras comprometidas por proyecto) | Campo estándar, por confirmar |

Notas de Odoo 19 que condicionan el diseño:

- **`effective_hours` y `remaining_hours` del proyecto no se guardan**: se recalculan desde los partes de horas. Las horas realizadas se calculan en el motor a partir de los apuntes analíticos (`unit_amount`), no se leen del proyecto.
- **El coste de un parte de horas ya viene valorado** en el apunte analítico (`amount`, negativo, a coste hora del empleado). No hace falta saber el coste hora. Dónde vive el coste hora en 19 (cambió con `hr.version`) queda sin confirmar, y no hace falta mientras se use el importe del apunte.
- **El estado de Odoo** (`last_update_status`: en plazo, en riesgo, fuera de plazo, en pausa, por definir, hecho) y el **avance declarado** de la última actualización son datos de una persona, no medidos. Se enseñan, pero no sustituyen al avance medido.
- **Presupuesto de Odoo:** no hay modelo de presupuesto en Community 19 (por confirmar: el módulo de presupuestos analíticos parece ser Enterprise). Por eso la economía teórica no puede depender de él (sección 6).

## 5. Qué se mide: indicadores

### Estado y plazo
- Estado de Odoo, fase, responsable, cliente, fechas de inicio y fin.
- **Días de retraso o de margen** frente a la fecha de fin.
- Hitos cumplidos sobre totales y próximos hitos; tareas cerradas sobre totales, abiertas y **vencidas**.

### Avance (tres medidas, y se avisa si no coinciden)
- **Por horas:** horas realizadas sobre horas asignadas (con tope del 100 % y aviso de sobreconsumo).
- **Por tareas:** avance ponderado por horas asignadas (el que calcula Odoo) y tareas cerradas sobre totales.
- **Por hitos:** hitos cumplidos sobre totales.
- **Declarado:** el último avance que escribió una persona.
- **Avance de referencia** del tablero: por tareas ponderadas por horas si hay horas asignadas; si no, por tareas cerradas; si no, por hitos; si no hay nada, «sin avance medible». Se dice cuál se usa. *(Decisión S3.)*

### Economía real (hasta hoy)
- **Ingresos:** facturado (apuntes de ingresos de la cuenta analítica y facturas de venta del proyecto), pendiente de facturar (pedido vendido menos facturado) y **cobrado** frente a pendiente de cobro.
- **Costes por tipo:** compras y gastos de proveedor, personal y horas, otros gastos. Mismas reglas que el ranking de clientes: cuentas de coste de ventas, personal y otros gastos de explotación; un abono de proveedor resta; sin duplicar lo que viene de las facturas de venta.
- **Margen real** en euros y en porcentaje sobre lo facturado.
- **Comprometido:** pedidos de compra confirmados y aún no facturados del proyecto. No es coste real, pero se enseña aparte porque va a serlo.

### Economía teórica (presupuesto)
- **Ingresos teóricos:** el importe vendido del pedido vinculado al proyecto (o del presupuesto propio si no hay venta vinculada), sin impuestos.
- **Costes teóricos** por tipo: de horas asignadas × coste hora medio, de compras previstas y de otros. Ver sección 6.
- **Margen teórico** en euros y en porcentaje.

### Desviaciones y previsión
- **Desviación de margen** = margen real previsto al cierre menos margen teórico, con su causa: ingresos, horas, compras u otros.
- **Desviación de coste por tipo**, con signo, icono y palabras (a favor, en contra), nunca solo color.
- **Valor ganado** (método estándar de gestión de proyectos), siempre con sus hipótesis a la vista:
  - Valor planificado: lo que debería haberse hecho a hoy según el calendario y el presupuesto.
  - Valor ganado = avance de referencia × presupuesto de coste.
  - Coste real = lo gastado.
  - **Índice de coste** = valor ganado ÷ coste real (por debajo de 1: cuesta más de lo previsto) e **índice de plazo** = valor ganado ÷ valor planificado.
  - **Coste previsto al cierre** = presupuesto ÷ índice de coste, y **margen previsto al cierre** = ingresos teóricos menos ese coste. Solo con avance medible y un mínimo de avance (10 %), si no: «aún no estimable».
- **Facturación frente a avance:** trabajo hecho (avance × importe vendido) menos lo facturado. Positivo: se ha trabajado más de lo que se ha facturado (dinero que reclamar). Negativo: se ha facturado por delante del trabajo.

### Alertas (umbrales por cliente, en configuración)
Sobrecoste frente al avance; horas por encima de lo asignado; retraso; tareas vencidas; margen previsto por debajo del mínimo; facturación muy por detrás del avance; proyecto sin presupuesto o sin cuenta analítica; hitos vencidos sin cumplir.

## 6. Presupuesto teórico: de dónde sale

Es la parte con más incertidumbre, porque Odoo Community no tiene un presupuesto de proyecto. Por orden de preferencia, y cada cifra dice cuál se ha usado:

1. **Presupuesto propio del proyecto en la app:** ingresos previstos y costes previstos por tipo, que se teclean o se copian desde el pedido de venta. Se congela como el presupuesto del simulador y no se edita sin dejar versión. *(Recomendado.)*
2. **Derivado de Odoo:** ingresos del pedido vinculado; costes de horas asignadas × coste hora medio de los partes de ese proyecto; compras previstas de los pedidos de compra confirmados.
3. **Sin presupuesto:** la rentabilidad teórica es «no evaluable» y se enseñan solo los indicadores que no la necesitan (real, plazo, avance, horas).

## 7. Pantallas

- **Cartera de proyectos** (`/proyectos`): tarjetas con facturado, margen real y previsto, avance y estado, y una tabla ordenable y filtrable por cliente, responsable, estado de Odoo y periodo. Semáforos con icono y texto. Ordenar por margen, retraso o desviación.
- **Ficha del proyecto** (`/proyectos/[id]`):
  1. Cabecera: cliente, responsable, fechas, estado de Odoo y estado medido, con las alertas.
  2. Tarjetas: avance, ingresos facturados, costes, margen real, margen previsto al cierre y desviación.
  3. **Gráfica «Del margen teórico al real»:** cascada con las causas de la desviación.
  4. **Gráfica «Avance frente a gasto»:** curva acumulada de avance, coste real y presupuesto en el tiempo, para ver si se gasta por delante del avance.
  5. **Ventas frente a costes:** ingresos y costes por tipo en el mismo eje, con el margen entre ambos (como en el ranking de clientes).
  6. Horas por empleado y por tarea frente a lo asignado; hitos y tareas vencidas; facturas pendientes de cobro del proyecto.
  7. Cada gráfica con su tabla alternativa, y la descarga a Excel y PDF.
- **En la ficha del cliente y en el ranking:** enlace a sus proyectos y su rentabilidad por proyecto.
- **Asistente:** herramienta `proyectos` de solo lectura («¿qué proyectos pierden dinero?», «¿por qué se desvía este?»).
- Diseño visual y accesibilidad: el sistema de diseño de la app y los mismos criterios medibles que el simulador (WCAG 2.1 AA con axe en claro y oscuro, sin desbordamiento a 390 px, pantalla en menos de 1,5 s).

## 8. Modelo del motor

`apps/engine/engine/proyectos/` (puro y con `Decimal`, como el simulador):

- `economia.py`: ingresos, costes por tipo, comprometido y margen real de un proyecto en un periodo.
- `presupuesto.py`: presupuesto propio con versiones y derivación desde Odoo.
- `avance.py`: avance por horas, tareas, hitos y declarado, con la medida de referencia.
- `desviaciones.py`: valor ganado, índices, previsión al cierre, facturación frente a avance y la explicación de la desviación.
- `alertas.py`: reglas y umbrales.

Endpoints tras `X-Engine-Secret`: `GET /proyectos` (cartera), `GET /proyectos/{id}` (ficha), `GET/PUT /proyectos/{id}/presupuesto` y `GET/PUT /proyectos/ajustes` (umbrales). Tablas nuevas con `tenant_id`: copia de proyectos, tareas, actualizaciones e hitos (esquema `raw`), presupuesto propio con versiones y ajustes de umbrales.

## 9. Fases (una rama y un PR cada una)

| Fase | Contenido | Aceptación |
| :--- | :--- | :--- |
| **PRO-1** | Sincronizar proyectos, tareas, actualizaciones, hitos y los campos nuevos de apuntes y compras; migración | Un Odoo sin el módulo de proyectos sincroniza igual; los campos que no existen quedan vacíos |
| **PRO-2** | Economía real por proyecto (ingresos, costes por tipo, comprometido, cobrado) | Los costes cuadran con los del ranking de clientes; nada se cuenta dos veces |
| **PRO-3** | Presupuesto teórico (propio y derivado) con versiones | Sin presupuesto, «no evaluable» y no un cero |
| **PRO-4** | Avance, plazo y alertas | Las cuatro medidas de avance con casos a mano; la de referencia se explica |
| **PRO-5** | Desviaciones, valor ganado y previsión al cierre | Golden tests a mano de cada índice; la suma de causas cuadra con la desviación total |
| **PRO-6** | Cartera y ficha en la web, con las gráficas | Las cifras de pantalla coinciden con las del motor; sin errores de consola |
| **PRO-7** | Herramienta del asistente y exportación a Excel y PDF | Ninguna cifra sin verificar |
| **PRO-8** | Calidad (accesibilidad, claro y oscuro, 390 px, rendimiento), manual y guion de demostración | Lista de aceptación cerrada |

## 10. Decisiones

**Tomadas por defecto (cámbialas si no encajan):**

| Id | Decisión |
| :--- | :--- |
| P1 | Un proyecto es una cuenta analítica con cliente; si además hay proyecto de Odoo, se enlaza por su cuenta analítica. |
| P2 | Todo en solo lectura sobre Odoo; el presupuesto propio y los umbrales viven en la app. |
| P3 | El avance de referencia es el de tareas ponderado por horas, y se avisa si difiere del de horas o hitos en más de 15 puntos. |
| P4 | La previsión al cierre usa el valor ganado y exige al menos un 10 % de avance. |
| P5 | El margen se mide sobre lo facturado; la facturación por delante o por detrás del avance se enseña aparte. |
| P6 | Los costes de proyecto siguen las mismas reglas que el ranking de clientes. |

**Respondidas por Sentidiño el 29/11/2026:**

| Id | Pregunta | Respuesta | Qué implica |
| :--- | :--- | :--- | :--- |
| P7 | ¿Módulo Proyecto de Odoo con tareas y partes de horas? | **Sí, y con hitos.** Importa ver el avance y las alertas cuando se pasan los objetivos de tiempo y de presupuesto. | Caso completo: avance medido por tareas, horas e hitos, y alertas de horas y de presupuesto. |
| P8 | ¿De dónde sale el presupuesto? | **Del presupuesto y la factura hechos en Odoo**: un pedido de venta o factura normal, que luego se relaciona con el proyecto. | El ingreso teórico es lo vendido en los pedidos vinculados. El **coste teórico** no existe como tal en Odoo: se deriva de las horas asignadas y de las compras previstas, o se teclea en la app (sección 6). |
| P9 | ¿Los ingresos son siempre un pedido vinculado? | **Sí, y puede haber varios pedidos** por proyecto. | Se suman todos los pedidos del proyecto (`sale.order.project_id`, las líneas con su proyecto y el reparto analítico). |
| P10 | ¿Varios clientes o empresas? | **Sí:** el presupuesto puede estar en una empresa y las facturas en otras, relacionadas con el proyecto por la facturación o por el plan o la cuenta analítica. | **La cuenta analítica es lo que une todo**: se suman ingresos y costes de todas las empresas con esa cuenta, y se enseña el desglose por empresa. El cliente del proyecto es el de la cuenta o el del proyecto, aunque facture otra empresa. |
| P11 | ¿Qué umbrales alertan? | **Los tres:** margen mínimo, retraso en días y sobrecoste en porcentaje. | Configurables por cliente. Valores iniciales propuestos hasta que los fijéis: margen mínimo 15 %, retraso 7 días, sobrecoste 10 %. |
| P12 | ¿Quién lo ve? | **La gerencia y los responsables de proyecto.** | La gerencia ve la cartera entera; un responsable ve sus proyectos (`project.project.user_id`). |

**Requisito añadido el 29/11/2026: las mejores gráficas posibles.** Muy explicativas y dinámicas, y con referencia a Odoo:

- Cada gráfica responde una pregunta y lo dice en su título; lleva leyenda, tabla alternativa y descarga.
- **Interactivas:** al pasar el cursor se ve el detalle; un clic filtra el resto de la pantalla (filtro cruzado) o profundiza (de proyecto a tarea, de tipo de coste a sus apuntes, de mes a semana), con «volver».
- **Con referencia a Odoo:** desde cada proyecto, tarea, hito, pedido, factura o apunte se abre su registro en Odoo, y cada cifra dice de qué dato de Odoo sale.
- Gráficas previstas: curva de avance frente a gasto y presupuesto (curva S); cascada del margen teórico al real; ventas frente a costes por tipo; horas asignadas frente a realizadas por tarea y por persona; línea de tiempo de hitos con sus retrasos; mapa de la cartera (margen frente a avance, tamaño por importe) para ver de un vistazo qué proyecto mirar.
