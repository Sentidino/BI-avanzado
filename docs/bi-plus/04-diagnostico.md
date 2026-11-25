# Fase 04: auditoría de negocio

## 04a: diagnóstico de negocio

Primera parte de la auditoría de negocio de Sentidiño BI+. Reutiliza el motor, el catálogo de líneas, los permisos, la gráfica de puente y la tabla de datos actuales; no añade librerías ni migraciones.

### Qué hace

- **Puente de ventas**: ventas de los últimos 12 meses frente a los 12 anteriores, por empresa y en su moneda (nunca se suman empresas). Para los productos comparables usa el método secuencial de la especificación:
  - **volumen**: variación del total de unidades, a la mezcla y los precios del periodo anterior;
  - **mezcla**: efecto de vender más de lo caro o de lo barato, con el volumen actual y los precios anteriores;
  - **precio**: cambio del precio de cada producto con las cantidades actuales.
- **Bloques aparte**: productos nuevos, productos retirados, no comparables (cantidad nula o negativa, por ejemplo devoluciones netas) y ventas sin producto.
- **El puente cierra exactamente** con la variación de ingresos de explotación publicados: el redondeo a céntimos queda en un «Residuo de redondeo» visible. Si no cerrara, el motor falla en vez de enseñar un puente roto.
- **Liberación de circulante**: capital que se liberaría una sola vez por los días de cobro, de inventario o de pago que el usuario indique (por defecto 10). Es una estimación sobre ventas y coste de ventas sin IVA, como si todo fuera a crédito: un máximo teórico, **nunca EBITDA ni caja recurrente**.
- **Punto de equilibrio**: costes fijos entre la tasa de contribución. Convención declarada en pantalla: el coste de ventas es variable; personal, otros gastos de explotación y amortizaciones son fijos. Con tasa no positiva o sin ventas, «No evaluable» con su motivo.
- Interfaz: **Sentidiño BI+ > Diagnóstico de negocio**, con KPI, el puente (gráfica y tabla), el detalle por producto, la estimación de circulante y el equilibrio. El motor entrega los efectos ya calculados; la interfaz solo los dibuja.

### Endpoint del motor

`GET /bi-plus/diagnostico?empresa=&dias_cobro=&dias_inventario=&dias_pago=`

### Límites conocidos

- La clasificación de costes variables y fijos es una convención; no hay todavía un mapeo validado por cliente.
- No hay benchmark sectorial: la especificación exige fuente, vigencia y muestra comparables, y ninguna cifra se importa sin ellas.
- Las ventas por producto salen de las líneas de ingresos publicadas; los pedidos no cuentan como ventas.
- No se calcula el puente de margen (coste unitario) ni el árbol de causas: son la siguiente parte.

### Verificado

Motor: puente con cifras calculadas a mano (volumen 0, mezcla −200, precio +120, nuevos +500, retirados −300, sin producto +60, residuo 0), redondeo con residuo ≤ 3 céntimos, bloque de no comparables, ejemplo de la especificación (10 días sobre 4.800.000 = 131.506,85), equilibrio y endpoint con empresas separadas y validación de los días. Web: esquemas del diagnóstico y recorrido e2e (abrir la pantalla y recalcular con otros días).

### Siguiente

04b: puente de margen (coste unitario), cobertura de costes por cliente y producto, y el plan de mejora con acciones sin solapamientos.
