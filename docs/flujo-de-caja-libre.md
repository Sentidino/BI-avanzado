# Informe de flujo de caja libre

Pantalla: **Flujo de caja** (`/informes/flujo-de-caja-libre`). La ve cualquier usuario con sesión.

Responde a tres preguntas: cuánta caja genera de verdad el negocio, dónde se queda por el camino y
qué pasará en los próximos doce meses según lo que se decida.

## Qué muestra

| Bloque | Contenido |
| :--- | :--- |
| Lo más importante | Las tres recomendaciones más urgentes, con enlace al detalle |
| Indicadores | Flujo de caja libre, operativo, EBITDA, conversión en caja, inversiones, variación de caja, caja de hoy, autonomía y punto de equilibrio. Cada uno frente al periodo anterior |
| Del EBITDA a la caja | Cascada que explica, partida a partida, por qué el beneficio no coincide con la variación del banco |
| Evolución | Flujo de caja libre y EBITDA de los últimos doce meses, y saldo de caja a fin de mes |
| Dónde está la caja que falta | Pendiente de cobro y de pago, plazos medios, antigüedad de los cobros y mayores deudores |
| Hacia dónde va la caja | Proyección a doce meses en tres escenarios, con controles para cambiar los supuestos |
| Qué decidir ahora | Recomendaciones con las cifras que las disparan |

Todas las gráficas tienen tooltip, leyenda y la misma información en tabla (botón **Tabla**).
El periodo y la empresa van en la URL, así que un enlace reproduce exactamente la misma vista.

## Cómo se calcula

Método indirecto, sobre los asientos contabilizados que se copiaron de Odoo:

```
flujo de caja operativo = EBITDA + otros resultados − impuesto sobre beneficios − variación del circulante
inversiones             = variación del inmovilizado neto + amortizaciones
flujo de caja libre     = flujo de caja operativo − inversiones
variación de caja       = flujo de caja libre + resultado financiero + financiación neta
```

La variación del circulante suma clientes, existencias, proveedores y el resto de saldos corrientes
(IVA, Seguridad Social, anticipos). La deuda financiera a corto plazo (grupos 50 a 52 del PGC) no es
circulante operativo: va en financiación.

**Control de cuadre.** La variación de caja calculada se compara con el movimiento real de las
cuentas de tesorería. Si no coinciden al céntimo, la cascada añade un paso «Sin clasificar» y aparece
un aviso: hay cuentas sin línea asignada en *Ajustes > Plan de cuentas*.

Las métricas están en `packages/catalog/metricas.yaml`. El informe se sirve en
`POST /reports/cash-flow` del motor.

## Proyección

No es una previsión estadística (esa llega en la fase 7). Es una simulación con supuestos explícitos:

- **Punto de partida:** la media de los tres últimos meses completos con datos (ingresos, margen
  bruto, gastos de estructura, inversiones) y los saldos reales de caja, clientes y proveedores.
- **Cada mes:** los ingresos crecen al ritmo indicado, el coste mantiene el margen bruto, y los
  saldos de clientes y proveedores acompañan al volumen y a los días de cobro y pago.
- **Escenarios:** el *esperado* usa los supuestos tal cual. El *prudente* resta 2 puntos de
  crecimiento al mes, retrasa el cobro hasta 15 días y sube los gastos un 5 %. El *optimista* suma
  2 puntos, adelanta el cobro hasta 10 días y baja los gastos un 3 %. El cambio de plazo de los
  escenarios se aplica de forma gradual en tres meses.
- **No incluye** impuestos, intereses ni devolución de deuda.

Controles: crecimiento mensual de ventas, variación de gastos de estructura, días de cobro, días de
pago, gasto mensual nuevo, inversión puntual y financiación puntual (con su mes). Al mover un control,
la interfaz pide la proyección al motor: el navegador no hace ninguna cuenta.

## Recomendaciones

Son reglas fijas y auditables (`apps/engine/engine/reports/cashflow.py`), no texto generado. Cada una
devuelve las cifras que la activan. El asistente de IA de la fase 6 las ampliará, sin sustituirlas.

| Regla | Cuándo salta | Gravedad |
| :--- | :--- | :--- |
| Sin caja | El saldo es cero o negativo y se sigue consumiendo caja | Urgente |
| Autonomía | Quedan menos de 6 meses de caja al ritmo actual (menos de 3, urgente) | Urgente o atención |
| Ruptura en el escenario esperado | La proyección esperada pasa a negativo | Urgente |
| Ruptura en el escenario prudente | Solo el escenario prudente pasa a negativo | Atención |
| Por debajo del punto de equilibrio | Los ingresos mensuales no cubren los gastos de estructura | Atención |
| Conversión en caja | Menos de la mitad del EBITDA llega a caja; indica la partida que más absorbe | Atención |
| Cobros vencidos | El 20 % o más de lo pendiente está vencido (el 40 % o más, urgente) | Urgente o atención |
| Plazo de cobro | Se cobra más tarde de lo que se paga; calcula la caja que liberan 10 días menos | Oportunidad |
| Sin clasificar | El puente no cuadra con el banco | Atención |
| Genera caja | El flujo de caja libre medio es positivo | Va bien |

## Gráficas

Apache ECharts (licencia Apache 2.0), importado por módulos. El tema está en
`apps/web/src/components/charts/theme.ts`:

- azul y rojo indican signo (aporta o consume caja); los subtotales van en tinta neutra;
- los tres escenarios tienen color fijo (prudente naranja, esperado azul, optimista verde);
- los estados (urgente, atención…) llevan siempre icono y texto, nunca solo color;
- claro y oscuro tienen tonos propios, validados contra su fondo para daltonismo y contraste.

Nunca hay dos escalas en una misma gráfica: dos medidas distintas son dos gráficas con el cursor
sincronizado.
