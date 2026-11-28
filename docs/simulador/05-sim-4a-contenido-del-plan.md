# SIM-4a: contenido del plan, copia desde Odoo y avisos de coherencia

Primera mitad de SIM-4 (el asistente paso a paso). La fase se parte en dos para que cada pull request
sea revisable y se pueda comprobar con su CI:

- **SIM-4a (esta fase, motor):** dónde se guarda lo que el asistente rellena, cómo se copia de Odoo y los
  avisos de coherencia.
- **SIM-4b (siguiente, web):** las siete pantallas del asistente, el glosario, «no lo sé», el resumen y el
  laboratorio sobre el plan guardado.

Hasta ahora un plan era solo una cabecera (SIM-1) y el laboratorio (SIM-6) siempre partía de los datos
reales. Con esta fase **un plan tiene contenido propio**, que es lo que luego edita el asistente y lo que
permitirá guardar y comparar escenarios.

## Qué hay

| Pieza | Qué es |
| :--- | :--- |
| `sim_plan_contents` (migración 0052) | Una fila por plan: el contenido (el `Plan` del simulador), el origen de cada valor, los pasos terminados |
| `GET /simulador/planes/{id}/contenido` | Lo guardado, con el origen de cada valor y los avisos de coherencia |
| `PUT /simulador/planes/{id}/contenido` | Guarda el contenido entero, validado con el modelo del simulador |
| `POST /simulador/planes/{id}/contenido/desde-odoo` | Rellena el contenido con los últimos 12 meses reales (SIM-3), alineados con el periodo del plan |
| `POST /simulador/coherencia` | Avisos de un plan que se está rellenando, sin guardar nada (el asistente los pide al teclear) |

## Reglas

- **Misma visibilidad que el plan**: privado de quien lo crea; compartido, solo lectura (403 al intentar
  cambiarlo); para quien no lo ve o desde otro cliente, **404**. Las tres rutas con identificador están
  en el registro de aislamiento de 08a y su prueba ataca con otro cliente real.
- **Editar exige la revisión** que se vio (409 «Vuelve a abrirlo»); guardar sube la revisión del plan,
  y un plan aprobado como presupuesto no se toca.
- **Validación completa en cada escritura** con el modelo de SIM-2: un decimal flotante, una línea
  repetida o un porcentaje fuera de rango se rechazan con su mensaje en lenguaje llano y no se guarda
  nada. El periodo del contenido (año, mes de inicio y duración) tiene que ser el de la cabecera.
- **Desde Odoo no pisa lo tecleado**: si el plan ya tiene contenido, responde 409 salvo que se confirme
  que se quiere reemplazar. Un plan «desde cero» no puede copiar de Odoo.
- **Origen de cada valor** (`odoo`, `usuario`, `sugerido`) guardado por clave («ventas.v_equipos»,
  «caja_inicial»…), para que el asistente enseñe «de Odoo» / «tuya» y deje volver al dato real.
- Cada cambio queda en el historial del plan. Todo se borra en cascada con el plan o el cliente y entra
  solo en la exportación y el borrado de datos del cliente (se descubre por `tenant_id`).

## Avisos de coherencia

Función pura (`engine/simulador/coherencia.py`). Cada aviso dice **qué pasa y cómo arreglarlo**, nombra
el elemento y apunta al paso donde se arregla; ninguno bloquea. Dos clases: `aviso` (algo raro) y
`falta` (algo que suele existir y no aparece).

| Código | Paso | Cuándo |
| :--- | :--- | :--- |
| `sin_ventas` | 2 | No hay ninguna línea de ventas |
| `sin_coste` | 3 | Una línea de venta sin coste (el margen saldría del 100 %) |
| `margen_negativo` | 3 | El coste de una línea es el 100 % o más de su venta |
| `sin_equipo` | 4 | Hay ventas y ningún puesto |
| `sueldo_bajo` | 4 | Un puesto con menos de 10.000 € brutos al año por persona |
| `sin_gastos_fijos` / `faltan_gastos` | 5 | No hay gastos fijos, o no veo alquiler, seguros, suministros o asesoría |
| `gastos_menores` | 5 | Con la referencia real: los gastos son menos del 60 % de los últimos 12 meses |
| `cobro_largo` | 7 | Más de 120 días de cobro |
| `caja_cero` / `sin_impuesto` | 7 | Caja inicial 0 € o tipo de impuesto 0 % con ventas |

**Los umbrales son heurísticas de aviso, no normativa**: no hay ningún mínimo legal escrito en el código
(decisión del diseño). Lo que se detecta por el nombre de un gasto se dice «no veo», no «no tienes».

## Cambio en el punto de partida (SIM-3)

Las series «como el año pasado» se alinean ahora **por mes del calendario**: un plan que empieza en
enero toma lo que se vendió el enero anterior, no «el mes siguiente al corte». Sin periodo explícito
se comporta igual que antes. Una prueba lo comprueba con un gasto de un solo mes.

## Decisiones tomadas (por delegación) y una para confirmar

1. **El contenido se guarda como JSON con los importes en texto decimal**, validado entero por el modelo
   del simulador, no en columnas `NUMERIC`. Es la misma forma que ya usan las bases de escenarios de
   BI+ y la que prevé el diseño (`plan_items`, parámetros «con importes como cadenas»), y nunca pasa por
   `float`. **Para confirmar con Sentidiño:** la regla 1 de `CLAUDE.md` pide `NUMERIC` para el dinero; si
   se prefiere normalizar el contenido en columnas (a costa de más tablas), se puede hacer antes de
   SIM-5, que añade la entrada mes a mes.
2. **Guardar el contenido sube la revisión del plan** (una sola revisión para cabecera y contenido), para
   que dos ventanas abiertas no se pisen.
3. **Un único contenido por plan.** Los escenarios guardados (palancas) llegan en su propia tabla con
   SIM-4b/SIM-5.

## Fuera de esta fase

Las pantallas del asistente, el glosario, «no lo sé», el resumen en frases y que el laboratorio use el
contenido guardado (SIM-4b); la entrada por tablas y Excel (SIM-5).
