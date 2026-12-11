# AF2-09 · Salud de mi empresa (I01)

Tres cifras para la dirección, con su gráfica y sus limitaciones: cómo ha terminado el último mes, cuánto dinero libre ha generado el último año y cuál es el colchón más bajo de tesorería en las próximas 13 semanas.

## Qué ve el usuario

Pantalla **Salud de mi empresa** (`/analisis-financiero/salud`), en el índice de Análisis financiero II junto al resto de análisis:

| Bloque | Qué muestra |
| :--- | :--- |
| Resumen | Resultado neto del último mes cerrado (con el cambio frente al mes anterior), flujo de caja libre de 12 meses cerrados y menor colchón a 13 semanas, con la semana en que ocurre |
| Gráfica | Resultado neto de cada uno de los últimos 12 meses cerrados, con la línea del beneficio cero |
| Explicación | La misma explicación verificada que en AF2-05: Claude redacta con marcadores y el servidor pone las cifras |
| Qué falta | Limitaciones del análisis, con su aviso |
| Tabla | Las cifras y las fuentes de cada hecho |

El flujo de caja libre aparece rotulado como **«definición actual, provisional»**: la definición de C01 y C03 está pendiente de AF2-10 (política de intereses e impuestos), y no se presenta como cerrada.

Se puede fijar en **Mi dashboard** con el mismo botón que los demás análisis, y reabrirse desde la tarjeta con `?ejecucion=`.

## Cómo se calcula

Todo sale del mismo evaluador de métricas que usa el resto de la aplicación, para que cada cifra concilie con su informe de origen (`engine/af2/resultados.py`):

- **Resultado neto del último cierre**: métrica `resultado_neto` en grano mensual, sobre el último mes completo antes del corte. El mes en curso no cuenta. La comparación con el mes anterior va en euros; el porcentaje solo si la base es positiva.
- **Flujo de caja libre, 12 meses cerrados**: métrica `flujo_caja_libre` sobre los 12 meses que terminan el último día del mes cerrado. Es la definición actual del catálogo.
- **Menor colchón a 13 semanas**: el hecho `base_min` (y `base_argmin` como detalle) de la tesorería de AF2-03, sin cambios.
- **Serie y gráfica**: 12 puntos mensuales, todos de tipo «real».

Reglas que se comprueban antes de enseñar una cifra:

- **Un mes que el libro no cubre entero no es un cero.** Si el mes es anterior al primer apunte de la empresa, o el primer apunte cae a mitad de ese mes, la cifra es «Pendiente» y el paquete dice que faltan datos. Un mes cubierto que no tiene movimientos sí es cero, como en el catálogo.
- Los importes viajan como texto decimal y se muestran en formato español.

## Qué no cambia

- **Odoo**: nada se escribe en el ERP.
- **Los dashboards y los demás análisis**: no cambian; I01 añade una pantalla y una plantilla más.
- **La tesorería a 13 semanas**: el colchón de I01 es el mismo cálculo de AF2-03.

## Qué queda fuera (todavía)

- **Definición de C01, C02 y C03** (flujo operativo, conversión y flujo libre con capex): AF2-10. Hasta entonces, el flujo de 12 meses es la definición actual y así se rotula.
- **Conversación lado a lado y preguntas libres** para I01: no están en esta fase; la pantalla tiene explicación y limitaciones.
- **Resultado del último cierre con impuestos e intereses definidos**: lo decide AF2-10 junto con C01.

## Verificación

- **Motor** (`apps/engine`): tests de `tests/test_af2_resultados.py` (7) y de `tests/test_af2_ejecuciones.py`. Comprueban que:
  - el resultado de marzo de 2026 concilia con el evaluador del catálogo;
  - el flujo de 12 meses es el del catálogo y lleva la limitación `definicion_provisional`;
  - la serie tiene 12 meses, con el primero y el último en su orden;
  - un mes cubierto sin movimientos vale cero;
  - un mes anterior al primer apunte no vale cero y se marca como sin datos.
- **Web** (`apps/web`): `src/lib/af2-package.test.ts` comprueba que I01 tiene pantalla, gráfica y resumen, y que el resumen sale del paquete sin inventar hechos.
- **E2E** (`e2e/recorrido.spec.ts`): la pantalla carga con su resumen, la etiqueta provisional, la tabla de 12 meses y la auditoría de accesibilidad; un usuario sin Finanzas recibe «no encontrada».
