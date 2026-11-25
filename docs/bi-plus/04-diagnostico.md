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

## 04b: plan de mejora

### Qué hace

- **Acciones** con problema, hipótesis causal (declarada como hipótesis), qué se hará, responsable (usuario activo del cliente), vencimiento, prioridad, esfuerzo, confianza, métrica de validación, límites de la cuantificación y hallazgo de origen. Tabla `improvement_actions` (migración 0034): importes `NUMERIC(24,2)`, con comprobaciones en base de datos de estados, niveles, mes e importes no negativos.
- **Cuantificación calculada en el motor**: el beneficio bruto anual se prorratea por los meses de efecto del primer año (desde el mes de inicio hasta diciembre); al coste inicial se suma el coste recurrente de esos meses. Neto anualizado = bruto anual − coste recurrente anual, sin el coste inicial (que es único). Ejemplo de la especificación: 60.000 de ahorro anual, 15.000 de coste inicial y efecto desde julio dan 30.000 brutos y 15.000 netos en el primer año.
- **Cartera sin doble conteo**: las acciones con el mismo **grupo de solape** comparten base de ahorro. De cada grupo solo cuenta la de mayor neto del primer año; las demás se muestran como «no sumadas». Regla conservadora y visible.
- **Previsto y realizado aparte**: lo previsto cubre propuesta, aprobada, en curso y completada; lo realizado, solo las verificadas con su resultado medido y su fecha. Una verificada no cuenta como prevista.
- **Ciclo de vida**: propuesta → aprobada → en curso → completada → verificada; desde cualquier estado abierto se puede descartar y una descartada vuelve a propuesta. No se saltan etapas. Verificar exige resultado y fecha. Solo se editan las acciones propuestas, aprobadas o en curso. Bloqueo optimista por revisión.
- Interfaz: **Sentidiño BI+ > Plan de mejora** (lista con cartera, alta y ficha con edición y cambio de estado). Solo el administrador del cliente crea, edita y cambia el estado; el resto lo consulta. Cada alta, edición y cambio de estado queda en el registro de accesos.
- No hay puntuación automática de prioridad: la especificación pide fórmula y pesos configurables y visibles, y todavía no se definen.

### Endpoints del motor

`GET /bi-plus/plan`, `GET /bi-plus/plan/{id}`, `POST /bi-plus/plan`, `PUT /bi-plus/plan/{id}`, `POST /bi-plus/plan/{id}/estado`.

### Verificado

Motor: ejemplo de la especificación, coste recurrente prorrateado, cartera con solapes (1.500 + 400, nunca 1.000 + 1.500 + 400; lo verificado aparte), ciclo de vida completo con rechazo de saltos y de una verificación sin resultado, edición, conflicto de revisión, validación de importes y responsable ajeno, aislamiento por cliente. Web: esquemas y recorrido e2e (crear dos acciones con el ejemplo de la especificación, ver el aviso de solape y aprobar).

### Siguiente

## 04c: rentabilidad y cobertura de costes

### Qué hace

- En **Diagnóstico de negocio**, una sección por empresa con el **margen por producto y por cliente** de los últimos 12 meses: ventas, coste de ventas vinculado, margen y margen %.
- **Sin coste vinculado no hay margen**: un producto o cliente sin ningún apunte de coste de ventas muestra «Sin coste» y «No evaluable», nunca un margen del 100 %. Un margen negativo se muestra tal cual y, con ventas nulas, el porcentaje es «No evaluable».
- **Cobertura de costes**: qué parte de las ventas de la empresa (en euros y en %) pertenece a productos con coste vinculado.
- Todo se calcula en el motor con `Decimal` y viaja como cadenas decimales; la interfaz solo dibuja. El margen es ventas menos coste de ventas del mismo producto o cliente.

### Límites conocidos

- El coste de ventas de Odoo no siempre lleva cliente: el margen por cliente solo cubre los clientes con coste contabilizado a su nombre.
- Si el coste vinculado es solo una parte del real, el margen sale sobrestimado: se muestra tal cual se contabiliza, sin completarlo. La cobertura ayuda a ver ese riesgo.
- No hay todavía puente de margen por coste unitario ni árbol de causas.

### Verificado

Motor: producto sin coste sin margen ficticio, cobertura de 1.000 de 1.800 (55,56 %), margen negativo y ventas nulas, y el endpoint con coste vinculado a producto y cliente. Web: esquemas (cliente sin coste con margen nulo) y recorrido e2e (aparece la cobertura de costes).

### Siguiente

Puente de margen por coste unitario y árbol de causas; después, la fase 05 (fiscalidad).
