# Previsiones

Dos previsiones distintas, cada una con su error histórico a la vista. Se calculan al terminar cada
sincronización (etapa `prever`), se guardan en la tabla `forecasts` y las pantallas solo las leen.

## Series mensuales (estadística)

`apps/engine/engine/forecast/stats.py` y `series.py`.

- **Series:** ingresos, gastos de explotación, margen bruto, EBITDA, resultado neto y los pedidos
  de venta de las seis familias de producto con más ventas. Suman todas las empresas.
- **Historia:** meses completos y seguidos, hasta cinco años. El mes en curso queda fuera del
  modelo y se enseña aparte con lo contabilizado hasta hoy.
- **Modelos comparados:** referencia ingenua (mismo mes del año anterior, o último valor si no hay
  estacionalidad), suavizado exponencial (ETS) y ARIMA/SARIMA, con statsmodels.
- **Elección:** cada modelo se ajusta sin los últimos 12 meses y se mide su WAPE al preverlos.
  Gana el de menor error. Si ninguno mejora a la referencia, se muestra la referencia y se dice.
- **Resultado:** valor central, intervalos al 80 % y al 95 %, modelo, WAPE, WAPE de la referencia,
  meses de historia y cierre previsto del ejercicio (real de los meses cerrados más lo previsto).

Reglas de honestidad:

| Historia | Qué se hace |
| :--- | :--- |
| Menos de 12 meses | No hay previsión; se explica por qué |
| De 12 a 23 meses | Sin estacionalidad, con aviso |
| De 24 a 35 meses | Con estacionalidad; la validación usa menos de 12 meses y se avisa |
| 36 meses o más | Validación completa sobre 12 meses |

Los modelos trabajan en coma flotante porque una previsión es una estimación, no un importe
contable. La historia sale de la contabilidad en `Decimal` y el resultado se devuelve en `Decimal`
redondeado al céntimo, como texto.

## Tesorería a 13 semanas (sin estadística)

`apps/engine/engine/forecast/treasury.py`.

Saldo de caja y bancos de hoy, más:

- **Cobros y pagos pendientes**, en su vencimiento corregido por el retraso medio real de cada
  cliente o proveedor. El retraso se mide con las facturas conciliadas del último año (días entre
  el vencimiento y el apunte que salda la factura), ponderado por importe y acotado entre −15 y
  120 días. Quien no tiene historial usa la media.
- **Nóminas:** media del gasto de personal de los tres últimos meses, a fin de mes.
- **Facturas recurrentes:** contactos que han facturado al menos cinco de los últimos seis meses
  con una variación menor del 25 %.
- **IVA trimestral:** cuentas 477 menos 472 del trimestre, a pagar el día 20 del mes siguiente
  (30 de enero para el cuarto trimestre). El trimestre en curso se estima en proporción.

No incluye ventas ni compras nuevas sin facturar (salvo las recurrentes), retenciones ni impuesto
sobre sociedades. La pantalla lo avisa.

| Escenario | Cobros | Pagos |
| :--- | :--- | :--- |
| Prudente | Vez y media el retraso habitual más una semana; lo vencido hace más de 90 días no se cobra; sin facturación recurrente | En su vencimiento |
| Esperado | Vencimiento más el retraso habitual del cliente | Vencimiento más el retraso habitual |
| Optimista | En el vencimiento | Vencimiento más el retraso habitual |

**Error histórico:** para cada factura cobrada en los últimos seis meses se predice la fecha con lo
que se sabía antes y se compara con el día real. Se enseña la desviación media en días y el
porcentaje cobrado en su semana. Hacen falta al menos diez facturas.

## Simulador

La página reutiliza el simulador del informe de flujo de caja libre: crecimiento de ventas, días
de cobro y de pago, gastos, inversión y financiación, con efecto sobre resultado y caja a doce
meses. La cuenta la hace el motor.

## Asistente

La herramienta `prevision` lee lo ya calculado. Es la única fuente de cifras de futuro: Claude no
extrapola. Cada cifra de la respuesta se verifica contra lo devuelto, igual que el resto.

## Rutas del motor

| Ruta | Qué hace |
| :--- | :--- |
| `GET /forecasts` | Devuelve lo guardado. No calcula nada |
| `POST /forecasts/recompute` | Rehace todas las previsiones. Lo usa el botón Recalcular (administradores) |

## Tiempos y despliegue

Con los datos de demostración (34 meses, 9 previsiones) el recálculo completo tarda menos de
2 segundos, y cada previsión es un paso de la sincronización, así que cabe en los límites de las
funciones de Vercel. statsmodels se importa solo al calcular, para no penalizar el arranque del
resto de rutas. Si un cliente lo desbordara, el motor es una aplicación FastAPI estándar: se puede
desplegar como contenedor en otro servicio cambiando solo `ENGINE_URL`.
