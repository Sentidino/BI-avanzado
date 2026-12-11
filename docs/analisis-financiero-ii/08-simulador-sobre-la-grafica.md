# AF2-08 · Simulador sobre la gráfica

Mover uno o varios cobros del horizonte de 13 semanas a otra semana, y ver cómo cambia el colchón sobre la reserva. Es una **copia**: Odoo y el análisis abierto no cambian.

## Qué ve el usuario

En la pantalla de la tesorería, debajo de la gráfica, la sección **Simular un cobro**:

| Paso | Qué hace |
| :--- | :--- |
| Elegir cobro | Lista de los cobros del horizonte (de cobros y de cobros recurrentes), del mayor al menor, con su importe y su semana |
| Pasarlo a la semana | Una semana de la 1 a la 13, distinta de la original |
| Cantidad a mover | Opcional: vacío mueve el cobro entero; una cantidad menor mueve solo esa parte |
| Añadir otro movimiento | Hasta tres movimientos en la misma simulación |
| Ver el efecto | Calcula el escenario con el cambio, del mismo corte que el análisis abierto |

El resultado muestra los movimientos en palabras, una tabla **sin el cambio / con el cambio** (menor colchón, semana del menor colchón, semanas por debajo de la reserva, primera semana por debajo de la reserva), la gráfica del colchón con las dos líneas, y lo que falta según el motor. «Quitar la simulación» vuelve al análisis.

## Cómo se calcula

Cada movimiento es un **supuesto de tipo mover** del motor (AF2-03): la partida pasa a otra fecha por el mismo importe. El destino es el último día de la semana elegida, así cae en esa semana. Los movimientos se guardan como un conjunto de supuestos de la copia (`POST /af2/supuestos`) y el análisis se vuelve a ejecutar con ese conjunto. El escenario con el cambio es el que el motor llama «adverso» (`downside`); en la pantalla se rotula «Con el cambio», porque una mitigación no es necesariamente un empeoramiento.

Reglas que se comprueban antes de guardar (`web/src/lib/af2-simulador.ts`):

- Solo cobros del horizonte, con clave del motor; un pago no se puede mover desde aquí.
- La semana de destino está entre la 1 y la 13 y no es la original.
- Una cantidad es positiva y no supera el cobro; igual al cobro es mover el cobro entero.
- Como máximo tres movimientos.
- Si los datos han cambiado desde que se abrió el análisis (otro corte), no se muestra una comparación de dos cortes distintos: se pide volver a abrirlo.

Los importes se escriben en formato español (`2.500,00`) y se normalizan antes de enviarse.

## Qué no cambia

- **Odoo**: nada se escribe en el ERP.
- **El análisis abierto y su explicación**: no cambian. La simulación no se guarda como análisis ni entra en el panel.
- **Las declaraciones de la conversación** (AF2-07): no alimentan la simulación todavía.
- **El escenario base**: es el mismo que sin la simulación.

## Qué queda fuera (todavía)

- **Mitigaciones que no son cobros** (financiación nueva, un pago que se aplaza, una póliza que se dispone). Son otros tipos de supuesto y llegan con el resto de AF2-08 cuando se decidan.
- **Un cobro que sale del horizonte** (a la semana 14 o después): no se ofrece.
- **Guardar la simulación en el panel** o decir su efecto en la conversación: se decidirá aparte.

## Permisos y auditoría

Cualquier usuario con el módulo de Finanzas (y sin ámbito comercial) puede simular, igual que puede ver el análisis. Cada simulación queda en la auditoría como `analisis.simulado` con el número de movimientos y el conjunto de supuestos, sin nombres de contactos.

## Verificado

- `src/lib/af2-simulador.test.ts` (5): cobros del horizonte ordenados; traducción a supuesto con el último día de la semana y con cantidad completa o parcial; errores (cobro que no existe, semana de destino inválida, misma semana, importe mayor, cero o no numérico, más de tres movimientos); comparación con lo pendiente y lo que no ocurre; y los importes en formato español (`2500,00`, que fallaba antes y se corrigió en `parseAmount`).
- Extremo a extremo: el recorrido de la tesorería abre el simulador y comprueba que, sin cobros que mover, lo dice. Auditoría de accesibilidad pasa.
- Motor: el mecanismo de supuestos «mover» y el escenario con ellos ya están cubiertos por las pruebas de AF2-03 (`tests/test_af2_tesoreria.py`).

## Lo que no está probado de extremo a extremo

**La simulación completa no está en el recorrido**: el Odoo falso no tiene cobros pendientes en las 13 semanas, así que no hay nada que mover. Se prueba la traducción (unitarias) y el motor (AF2-03), pero no el camino completo desde el botón hasta la tabla y la gráfica. Lo cubriremos cuando el conjunto de datos de pruebas tenga una factura abierta en el horizonte, sin cambiar las cifras de las pruebas que ya existen.
