# PRO-6: pantallas y gráficas de proyectos (web)

Sexta fase del tablero de proyectos. Pone cara a lo que calculan PRO-2 a PRO-5: la gerencia ve el estado, el avance y la rentabilidad teórica y real de cada proyecto, con enlaces a Odoo.

- Código: `apps/web/src/lib/projects.ts` (datos, validados con zod), `lib/project-view.ts` (lógica de presentación, con pruebas), `components/proyectos/*` y las rutas `app/(app)/proyectos/**`.
- Pruebas: `lib/project-view.test.ts` (7) y el recorrido e2e «proyectos: cartera, ficha con gráficas y alertas» (con auditoría axe en claro y oscuro).
- Menú: en Finanzas, «Proyectos» y «Alertas de proyectos».

## Pantallas

| Ruta | Qué enseña |
| :--- | :--- |
| `/proyectos` | La cartera: totales, alertas, gráfica de ingresos frente a costes por tipo, gráfica de margen frente al mínimo y tabla de todos los proyectos, de más a menos preocupante |
| `/proyectos/{id}` | La ficha: alertas, indicadores, curva S, avance frente a calendario y gasto, puente de margen, desviación por tipo de coste, mes a mes, reparto por empresa, hitos, tareas vencidas, pedidos de venta y compras comprometidas |
| `/proyectos/alertas` | Todas las alertas frente a los umbrales del cliente, por proyecto y de más a menos graves |

## Gráficas, y qué pregunta contesta cada una

| Gráfica | Pregunta | Cómo se lee |
| :--- | :--- | :--- |
| Ingresos frente a costes (cartera) | ¿Qué proyectos ganan y cuáles pierden? | Mismo eje: la distancia entre la barra de ingresos y la pila de costes es el margen. La pila separa personal, compras y otros |
| Margen frente al mínimo (cartera) | ¿Cuáles están por debajo de lo que fijamos? | Barras de margen % con la línea del mínimo; en rojo los que no llegan |
| Curva S | ¿Gasto e ingreso van al ritmo previsto? | Previsto (discontinuo) frente a real (continuo), acumulados, con el mes en curso marcado. Coste real por encima del previsto: gasta más rápido de lo planificado |
| Avance frente a calendario y gasto | ¿Pagamos más de lo que avanzamos? | Las medidas de avance, el porcentaje de presupuesto gastado y la línea del calendario |
| Margen teórico, real y previsto | ¿Cómo acabará el margen? | Tres barras: lo prometido, lo de hoy y lo previsto al cierre |
| Desviación por tipo de coste | ¿Qué partida explica el sobrecoste? | Presupuesto, «debería llevar» (valor ganado) y gastado, por tipo; la suma de desviaciones es la total |
| Ingresos y costes mes a mes | ¿Hay meses de trabajo sin facturar? | Barras de ingresos y costes del mes y línea de margen acumulado |
| Qué pone cada empresa | ¿Dónde se factura y dónde se gasta? | Solo aparece si el proyecto tiene apuntes en varias empresas |

## Qué las hace dinámicas

- **Leyenda que se pulsa** (curva S, mes a mes, cartera): oculta y muestra series; el estado se ve en la propia leyenda (`aria-pressed`) y no solo en color.
- **Profundización**: un clic en una barra de la cartera abre la ficha del proyecto; el cliente enlaza con su ficha; cada pedido, compra, hito y tarea enlaza con su registro en **Odoo** (pestaña nueva, anunciado a lectores de pantalla).
- **Tooltip** con el detalle de cada marca (desglose de costes, margen, estado frente al mínimo, diferencia previsto-real).
- **Zoom** en la curva S y en el mes a mes cuando hay más de 14 meses.
- **Tabla alternativa** de cada gráfica, con la misma información, y semáforos con icono y palabra, nunca solo color.

## Reglas que se respetan

- Los importes llegan como cadenas del motor; solo se convierten a número al dibujar. Ninguna cifra se calcula en la interfaz salvo el porcentaje de presupuesto gastado (coste real entre presupuesto de costes, ambos del motor) para la gráfica de avance.
- **Sin dato no hay cero:** margen no evaluable, avance no medible, sin presupuesto y sin cuenta analítica se dicen con palabras; las gráficas omiten lo que no se puede calcular.
- **Ámbito:** quien solo ve su cartera comercial ve los proyectos de los que es responsable en Odoo (`responsable`); el motor responde 404 a un proyecto ajeno y la ficha da 404, no cifras de otro.
- Solo lectura sobre Odoo: los enlaces abren Odoo, la app no escribe en él.

## Decisiones tomadas por defecto (cambiables)

- Se cuelga del módulo **Finanzas**, sin módulo propio. Un módulo «proyectos» activable por usuario es posible, pero toca permisos y ajustes; queda como mejora si se quiere ocultar a ciertos roles.
- Los umbrales y el presupuesto propio **no se editan todavía en pantalla** (siguen siendo `PUT` del motor); la edición por la gerencia es la siguiente pieza.

## Límites

- Los campos de Odoo de proyectos, horas, hitos y estados de tarea siguen sin contrastar con un Odoo 19/20 real (ver fases anteriores).
- La cartera pide las alertas de todos los proyectos al motor, que calcula el avance de cada uno: con muchos proyectos esa llamada es la más lenta (tiempo límite de 60 s). Si se nota, se precalculan.
- El avance no tiene histórico: la curva S es de coste e ingreso, no de avance.
- La curva S de proyectos largos usa un reparto lineal del presupuesto, como dice la nota de cada ficha.
