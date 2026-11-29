# PRO-4: avance, plazo y alertas de cada proyecto (motor)

Cuarta fase del tablero de proyectos. Mide cuánto ha avanzado cada proyecto, si va en plazo y avisa cuando se pasa de los umbrales. Sin pantalla todavía (PRO-6).

- Código: `apps/engine/engine/proyectos/avance.py` y las rutas de `engine/routers/proyectos.py`.
- Migración 0058: tabla `project_settings` (los umbrales de cada cliente).
- Pruebas: `tests/test_proyectos_avance.py` (8), con las medidas calculadas a mano.

## Cuatro medidas de avance (y se avisa si no coinciden)

Cada una engaña de una forma distinta, así que no se elige una a ciegas:

| Medida | Cómo se calcula | Su trampa |
| :--- | :--- | :--- |
| **Por tareas** (la de referencia) | Tareas hechas, ponderadas por sus horas asignadas (por número si ninguna tiene horas). Las canceladas y las archivadas no cuentan | Una tarea gorda sin cerrar tapa mucho trabajo hecho |
| **Por horas** | Horas imputadas en los partes entre las horas asignadas | Pasa del 100 % con sobreconsumo, y se enseña tal cual |
| **Por hitos** | Hitos cumplidos entre hitos totales | Pocos hitos dan saltos grandes |
| **Declarado** | El avance y el estado de la última actualización de estado de Odoo | Es una opinión, no una medida |

La **referencia** es la de tareas; sin tareas, la de hitos; sin hitos, la de horas; sin nada medible, **«no medible»** y no un cero. Si las medidas se separan más de **15 puntos**, se marca `medidas_discrepan` y hay una alerta informativa. *(Decisión P3 del diseño.)*

## Plazo, hitos y tareas vencidas

- **Plazo:** días hasta el fin o de retraso (si no está terminado), avance esperado por calendario (lineal entre inicio y fin) y el desfase en puntos frente a él.
- **Hitos:** cumplidos sobre totales, vencidos sin cumplir, el próximo, y la lista con su enlace a Odoo.
- **Tareas vencidas:** abiertas con la fecha límite pasada, las diez más atrasadas con su enlace a Odoo.

## Alertas y umbrales

Los tres umbrales son los que indicasteis, **por cliente**; valores iniciales hasta que los fijéis: **margen mínimo 15 %, retraso 7 días, sobrecoste 10 %**.

| Alerta | Salta cuando | Crítica si |
| :--- | :--- | :--- |
| Fuera de plazo | Retraso superior al umbral y sin terminar | Más del doble del umbral |
| Más horas de las asignadas | Horas imputadas superan las asignadas en más del umbral | Más del doble |
| Sobrecoste frente al presupuesto | Coste real supera el presupuestado en más del umbral (se dice si el presupuesto es parcial) | Más del doble |
| Margen por debajo del mínimo | Margen real sobre lo facturado por debajo del mínimo | Margen negativo |
| El presupuesto ya prevé un margen bajo | Margen teórico por debajo del mínimo | (aviso) |
| Hitos vencidos / tareas vencidas | Alguno pasó su fecha límite sin cumplirse | (aviso) |
| Las medidas de avance no coinciden | Diferencia de más de 15 puntos | (informativa) |
| Sin cuenta analítica, sin presupuesto, sin horas asignadas | Falta el dato para medir | (informativa) |

El proyecto lleva la gravedad de su peor alerta. Cada alerta dice el valor, el umbral y por qué.

## Endpoints

| Ruta | Devuelve |
| :--- | :--- |
| `GET /proyectos/{id}/avance` | Medidas de avance, plazo, hitos, tareas vencidas, alertas y los umbrales vigentes |
| `GET /proyectos/alertas` | Alertas de todos los proyectos visibles, con un resumen por gravedad, de más a menos grave |
| `GET/PUT /proyectos/ajustes` | Los umbrales del cliente (porcentajes como texto decimal; validados) |

Con `responsable`, un responsable de proyecto solo ve sus proyectos; un proyecto ajeno o de otro cliente da 404. Quién puede cambiar los umbrales lo decide la interfaz (propuesta: solo la gerencia).

## Límites

- Los estados de tarea (`1_done`, `1_canceled`) están contrastados con Odoo 18 y con un resumen del código de la 19, no con la clave técnica de la 19: **confirmar con un Odoo 19 o 20 real**.
- El avance esperado por calendario es lineal; un proyecto con una carga muy desigual lo llevará mal. Se enseña como referencia, no genera alerta.
- Los umbrales son únicos por cliente; no hay umbral por proyecto todavía.
- No hay alertas por correo ni por la app: aparecen en las pantallas (PRO-6).
