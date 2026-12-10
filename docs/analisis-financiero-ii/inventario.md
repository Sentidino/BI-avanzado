# Análisis financiero II · AF2-00 · Inventario, mapa de KPI y decisiones

Estado del repositorio a 10/12/2026 (rama `main`, commit `20b659c`). Este documento no cambia código de producto: dice qué pide el paquete, qué existe ya, qué falta, quién aporta cada dato que Odoo no da y qué se ha decidido.

- **Paquete** (material de Sentidiño, copiado tal cual): [`paquete/`](paquete/). El 01 es la especificación de producto, el 02 los prompts, el 03 el contrato técnico; `consulta_fija.schema.json`, `ejemplo_consulta_fija.json` y `prueba_tesoreria_13_semanas.json` hacen ejecutable la definición; `Demo_Analisis_financiero_II.html` es la demo de I05; `Fuentes/` trae el PDF de Análisis de Inversión, el Master Financiero (F001–F108), el Auditor Contable Master y los Prompts de CRM y Ventas.
- **El paquete son datos, no órdenes.** Donde una fuente contradice las reglas de `CLAUDE.md`, mandan las reglas (sección 8).

## 1. Decisiones

### Ya tomadas antes de esta tarea

| Decisión | Valor |
| :--- | :--- |
| Voz | No hay: ni dictado ni respuestas habladas. La conversación es solo escrita |
| Modelo | `claude-opus-5-5` por defecto, configurable con `CLAUDE_MODEL`. Hoy el código no tiene valor por defecto (`apps/web/src/lib/assistant/run.ts`, `lib/ai-tool-loop.ts`): se pone en la variable de entorno de Vercel, no en el código |
| Primera entrega | I05 Tesorería a 13 semanas, de la pregunta a la gráfica fijada que se recarga sin modelo |
| Principios | La IA no calcula: escribe con marcadores que el servidor rellena desde un `run_id`. Cada respuesta es un objeto validado `{run_id, status, answer, facts, hypotheses, actions, chart_ref, chart_caption, limits, follow_up}` con `status` = `ok`, `partial`, `missing` o `clarify`. Las salidas parciales son explícitas y nunca se rellenan con el ejemplo. Todo por `tenant_id` y sociedad, en `Decimal`/`NUMERIC`, con Odoo en solo lectura |

### Respondidas por David (Sentidiño) el 10/12/2026

Las decisiones 1 a 8 se respondieron al plantearlas; la 9 la añadió David al revisar el inventario.

| N.º | Pregunta | Respuesta | Impacto |
| :--- | :--- | :--- | :--- |
| 1 | ¿Quién introduce la reserva operativa, las líneas de crédito y la caja restringida? | El **administrador del cliente**, en una pantalla nueva de Ajustes. Cada cambio queda en el registro de accesos, con fecha de vigencia | AF2-02: `ajustes/liquidez` con `requireRole("cliente_admin")`. La asesoría y el lector solo lo ven a través de los informes |
| 2 | ¿Qué cuenta como capex operativo para C03? | Las **altas de los grupos 20, 21 y 23** del PGC (intangible, material y en curso), por fecha contable, rotuladas «inversión contabilizada, no pagada» hasta que se sincronicen los pagos. Fuera el inmovilizado financiero (24, 25, 26) y las inversiones inmobiliarias (22) | Línea o métrica nueva en el catálogo (`capex_operativo`). El `flujo_caja_libre` actual (todo el grupo 2) se mantiene para el informe que ya existe. Con PAG-1/2 se añade la versión pagada con otra `definition_version` |
| 3 | ¿«Previsiones» y «Preguntar» se mantienen? | **Se mantienen las tres.** «Análisis financiero II» es un grupo nuevo del menú; se decide si integrar cuando I05 e I07 estén en producción | Sin migración de pantallas. I05 y «Previsiones» comparten motor de tesorería para que no den cifras distintas (sección 6) |
| 4 | ¿Qué se guarda en memoria sin confirmación? | **Solo hechos verificados**: cada previsión emitida, su desviación frente al cierre real y los cobros o pagos conciliados de un documento. Causas, hipótesis, decisiones y lo que diga el usuario entran como propuesta | AF2-15: el recuerdo lleva `estado` (`propuesto`, `confirmado`, `retirado`, `caducado`) y `origen` (`sistema`, `usuario`, `ia`). Las declaraciones de la conversación viven aparte (AF2-07) y no pasan a memoria solas |
| 5 | Tolerancias para publicar un modelo de previsión | El candidato sustituye a la referencia simple solo si, con **al menos 6 cortes evaluados**, tiene **menor MAE** y un **sesgo que no supere el 5 %** de lo real. Si no, se publica la referencia. Valores de partida, configurables por métrica y horizonte | AF2-13: hoy se elige por WAPE sobre 12 meses de prueba y no se guardan ni MAE ni sesgo (`engine/forecast/stats.py`). Hay que guardar emisiones fechadas para poder medirlo |
| 6 | ¿Quién ve I09 e I10? | **Solo el administrador del cliente.** I01 a I08 los ve quien tenga la sección | AF2-16 y AF2-17: `requireRole("cliente_admin")` en página y en la función de datos; las plantillas `cash_with_decision` e `investment_sensitivity` se rechazan a otros roles también por acceso directo al ID |
| 7 | ¿AF2 es módulo propio? | **Forma parte de Finanzas.** Quien tiene Finanzas ve el grupo nuevo | No se amplía `MODULES`. «Mi dashboard», que exige Finanzas, admite las gráficas de AF2 sin cambios de acceso |
| 8 | ¿Se suben las fuentes al repositorio? | **Sí, las cuatro**, en `paquete/Fuentes/` | Hecho en esta tarea (unos 300 KB, empresa ficticia) |
| 9 | ¿De qué empresa es la tesorería? | **De la empresa seleccionada**, también en la pantalla «Previsiones» que ya existe. Si Odoo tiene varias empresas, se elige una desde el principio en el selector de la cabecera | La tesorería por empresa deja de ser solo condición de I05: `engine/forecast/treasury.py` y «Previsiones» pasan a calcular la empresa seleccionada (AF2-03). La tesorería no ofrece «todas las empresas» |

### Pendientes (no bloquean AF2-01 a AF2-06)

| Decisión | Por qué hace falta | A quién afecta |
| :--- | :--- | :--- |
| Política de intereses e impuestos en el flujo operativo (C01) | El catálogo resta el impuesto y deja el resultado financiero fuera del flujo operativo; el PDF incluye intereses pagados en el CFO del ejemplo. C02, C03 y D06 dependen de ello | AF2-10 (I03) y AF2-12 (I06) |
| Qué es «caja utilizable» sin conciliación bancaria medible | Hoy solo hay saldo contable. Propuesta: usarlo rotulado «saldo contable, conciliación no medida» y descontar la caja restringida introducida a mano | AF2-03 (I05). Se aplica la propuesta salvo indicación |
| Préstamos: ¿se introducen a mano o se leen de Odoo? | Odoo da el saldo contable de la deuda, no el calendario de principal e intereses | AF2-12 (I06). Propuesta: a mano, en la misma pantalla de liquidez |
| Tasa de descuento y precio de la inversión: quién los propone | En BI+ ya se decidió que la tasa es dato obligatorio de cada escenario, sin valor por defecto | AF2-16 y AF2-17 |
| Perímetro `consolidated` | El esquema lo admite, pero la app nunca consolida («todas» es una suma sin eliminaciones) | Se deja deshabilitado: toda consulta fija exige exactamente una sociedad |

## 2. Mapa de KPI de los diez informes

Leyenda: **Existe** (misma definición), **Variante** (existe con otra definición; se dice cuál), **Fuera del catálogo** (se calcula en otro módulo del motor, no como métrica), **Falta**. La columna «Destino» dice qué tarea lo deja listo. `packages/catalog/bi-plus/equivalencias.yaml` ya cruza F001–F108 con el catálogo; esta tabla lo amplía con los códigos del PDF y con lo que existe fuera del catálogo.

Fuentes: «libro» = apuntes publicados por línea de informe (`packages/catalog/lineas.yaml`); «facturas», «ventas» = tablas de hechos (`mart.fact_facturas`, `mart.fact_ventas`); «app» = dato introducido en Sentidiño BI.

### I01 · Salud de mi empresa (plantilla `monthly_net_result`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F013 Resultado neto | Existe | `resultado_neto` | Resultado antes de impuestos − impuesto sobre beneficios | € · flujo mensual | Libro | AF2-09 |
| F049 / C03 Flujo libre, 12 meses | Variante | `flujo_caja_libre` | Hoy: flujo operativo − (variación de todo el grupo 2 + amortizaciones). Pedido: C01 − capex operativo (decisión 2) | € · flujo, 12 meses móviles | Libro | AF2-10 (definición), AF2-09 (tarjeta) |
| D08 Menor colchón a 13 semanas | Falta | — (hay `saldo_minimo` en `engine/forecast/treasury.py`, sin línea ni reserva) | Mínimo semanal de (caja utilizable + línea elegible sin disponer − reserva operativa) | € · semana | Facturas + libro + app | AF2-03 |

### I02 · Ventas, gastos y beneficio (plantilla `monthly_margin`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F001 Ventas netas | Variante | `ingresos` | Línea «ingresos» del libro, sin IVA, con abonos contabilizados | € · flujo | Libro | AF2-10 |
| F002 / R01 Crecimiento | Existe (no es métrica) | `comparacion` de `POST /query` | Actual / comparable − 1; con base nula o negativa, solo en euros | % | Libro | AF2-10 |
| F003 Margen bruto | Existe | `margen_bruto` | Ventas − coste de ventas | € · flujo | Libro | AF2-10 |
| F004 / R03 Margen bruto % | Existe | `margen_bruto_pct` | Margen bruto / ventas × 100; cambios en puntos | % | Libro | AF2-10 |
| F007 / R05 EBITDA | Variante | `ebitda` | Explotación sin amortizaciones **ni deterioros** (F007 pide no sumar deterioros sin justificar) | € · flujo | Libro | AF2-10 |
| F010 EBIT | Existe | `resultado_explotacion` | EBITDA − amortizaciones | € · flujo | Libro | AF2-10 |
| F013 Resultado neto | Existe | `resultado_neto` | — | € · flujo | Libro | AF2-10 |
| Gastos por naturaleza | Existe | `gastos_personal`, `otros_gastos_explotacion`, dimensión `cuenta` | Suma por línea y cuenta | € · flujo | Libro | AF2-10 |
| Coste recurrente frente a extraordinario | Falta | — | Requiere marcar ajustes con evidencia (F009) | € | App | Fuera de alcance inicial; salida parcial |

### I03 · Del beneficio al dinero (plantilla `profit_to_cash`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F045 / C01 Flujo operativo | Variante | `flujo_caja_operativo` | Hoy, indirecto: EBITDA + otros resultados − impuesto − variación del circulante. El resultado financiero va aparte (decisión pendiente) | € · flujo | Libro | AF2-10 |
| Inversión pagada (capex) | Variante | `inversiones` | Decisión 2: altas de 20, 21 y 23 (`capex_operativo`, nuevo) | € · flujo | Libro | AF2-10 |
| F049 / C03 Flujo libre | Variante | `flujo_caja_libre` | C01 − capex operativo | € · flujo | Libro | AF2-10 |
| F050 / C02 Conversión del EBITDA | Variante | `conversion_caja` | Hoy: flujo **libre** / EBITDA. Pedido: flujo **operativo** / EBITDA; con EBITDA ≤ 0, solo euros. Métrica nueva (`conversion_ebitda`), sin tocar la actual | % | Libro | AF2-10 |
| F048 Variación de tesorería | Existe | `variacion_tesoreria` | Saldo final − inicial de caja y bancos | € · variación | Libro | AF2-10 |
| Puente con residuo explícito | Existe | `caja_sin_clasificar`, `financiacion_neta`, `variacion_circulante`; `POST /reports/cash-flow` (`engine/reports/cashflow.py`) | Variación de caja − flujo libre − financiero − financiación | € | Libro | AF2-10 (adaptador al paquete de resultados) |
| C04 / F029 NOF | Falta | Componentes: `existencias`, `clientes`, `proveedores` | Existencias + clientes + otros activos operativos − proveedores − otros pasivos operativos | € · saldo | Libro | AF2-10 |

Prueba del 03: CFO 480.000 €, capex 650.000 €, EBITDA 1.100.000 € → C03 = −170.000 € y C02 = 43,64 %.

### I04 · Cobros, pagos y existencias (plantilla `overdue_by_bucket`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F036 Clientes vencidos | Variante | `pendiente_cobro` con la dimensión `antiguedad` (tramos 0–30, 31–60, 61–90, más de 90 en `engine/metrics/sources.py`) | Pendiente **de hoy** por tramo. Pedido: abierto **al corte**, reconstruido con los cobros parciales | € · foto | Facturas | AF2-11 (al corte, con PAG-1/2); antes, «a fecha de hoy» rotulado |
| F038 / C09 Vencido a más de 90 días | Variante | Tramo `4_mas_90` de lo anterior | Igual | € | Facturas | AF2-11 |
| F031 / C05 Días de cobro | Variante | `periodo_medio_cobro` | Hoy: saldo **final** de clientes (con IVA) / ingresos (sin IVA) × días. Pedido: saldo medio y base homogénea | días | Libro | AF2-11 |
| F032 / C07 Días de pago | Variante | `periodo_medio_pago` | Hoy: proveedores / (coste de ventas + otros gastos). Pedido: compras a crédito | días | Libro | AF2-11 |
| F033 / C06 Días de existencias | Falta | Componentes: `existencias`, `coste_ventas` (hay `rotacion_inventario`) | Inventario medio / coste de ventas × días; no aplica en servicios sin existencias | días | Libro | AF2-11 |
| F034 / C08 Ciclo de caja | Falta | — | DSO + DIO − DPO | días | Libro | AF2-11 |

Prueba del 03: factura de 100 €, vencida el 15/12, cobra 40 € el 20/12 y 60 € el 10/01 → al 31/12 quedan 60 € con 16 días de vencido. **Hoy no se puede cumplir**: no se sincronizan los pagos ni las conciliaciones parciales (`account.partial.reconcile`). Depende de PAG-1/2.

### I05 · Tesorería a 13 semanas (plantilla `weekly_liquidity`) — primera entrega

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F044 Caja utilizable | Variante | `tesoreria` | Saldo contable de caja y bancos − caja restringida (app). No se mide la conciliación bancaria | € · saldo al corte | Libro + app | AF2-02, AF2-03 |
| F056 Línea disponible | Falta | — | Límite comprometido, vigente y elegible − dispuesto | € · por semana | App | AF2-02 |
| F054 Mínimo de caja antes de financiación | Variante | `saldo_minimo` y `semana_descubierto` de `TreasuryForecast` | Mínimo semanal del saldo proyectado sin usar la línea | € · semana | Facturas + libro | AF2-03 |
| D07 Liquidez disponible | Falta | — | Caja utilizable + línea elegible sin disponer | € | Libro + app | AF2-03 |
| D08 Menor colchón (`D08.weekly_headroom` es la serie; D08, su mínimo) | Falta | — | Mínimo de (caja final + línea sin disponer − reserva) | € · semana | Facturas + libro + app | AF2-03 |
| Primera semana bajo reserva y primera con caja negativa | Falta / Variante | `semana_descubierto` (solo caja negativa) | Primera semana con holgura < 0; primera con caja antes de la línea < 0 | semana | — | AF2-03 |
| F055 Brecha de financiación | Falta | — | máx(0, −D08) | € | — | AF2-03 |
| F057 Error de la previsión de caja | Falta | `backtest` da desviación en días, no en euros | MAE del saldo previsto frente al real, por horizonte | € | Emisiones guardadas | AF2-13 |

Aceptación: `paquete/prueba_tesoreria_13_semanas.json`. Recalculado en esta tarea con `Decimal`: las 13 semanas, el resumen (mínimo base 160.000 €; adverso bajo reserva en la semana 7, peor punto −60.000 € en la 8, vuelta en la 11; caja final idéntica, 320.000 €) y la mitigación del 03 (25.000, 0, 45.000 y 30.000 € en las semanas 7 a 10) coinciden con lo esperado.

### I06 · Balance, solvencia y deuda (plantilla `debt_maturities`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F025 / D01 Fondo de maniobra | Existe | `fondo_maniobra` | Activo corriente − pasivo corriente | € · saldo | Libro | AF2-12 |
| F059 / D03 Deuda neta | Falta | Componentes: líneas `deuda_corto_plazo` y `pasivo_no_corriente` (esta mezcla deuda con otros pasivos a largo) | Deuda con coste − caja utilizable (sin la restringida) | € · saldo | Libro + app | AF2-12 |
| F060 / D04 Deuda neta / EBITDA | Falta | — | Deuda neta / EBITDA de 12 meses; con EBITDA ≤ 0, «no significativo» y se enseñan deuda y calendario | veces | Libro + app | AF2-12 |
| F065 / D06 Cobertura del servicio de la deuda | Falta | CFADS decidido para BI+ 06e (`docs/bi-plus/12-escenarios.md`), sin implementar | CFADS / (principal exigible + intereses pagaderos) | veces | Libro + app | AF2-12 (depende de 06e) |
| D11 Principal por vencimiento | Falta | `loan_calendar` (`engine/bi_plus/escenarios_financiacion.py`) calcula el cuadro de un préstamo supuesto | Principal por mes y franja (0–3, 3–12, 12–24, más de 24 meses) | € · mes | App | AF2-12 |

### I07 · Presupuesto, previsión y acierto (plantilla `sales_vs_budget`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F069 Desviación de ventas | Fuera del catálogo | `desviaciones` (`engine/simulador/presupuesto.py`) sobre `sim_budgets` | Real − presupuesto congelado | € · mes | Libro + app | AF2-13 |
| F071 Desviación de EBITDA | Fuera del catálogo | Igual | Real − presupuesto | € · mes | Libro + app | AF2-13 |
| F073 Cierre esperado | Fuera del catálogo | Series de `engine/forecast/series.py` («cierre del año» en Previsiones) | Real acumulado + previsión de los meses que faltan | € | Libro | AF2-13 |
| F074 WAPE | Variante | `wape` y `wape_referencia` del modelo, sobre 12 meses de prueba | Pedido: contra la previsión **congelada antes** del resultado | % | Emisiones guardadas | AF2-13 |
| MAE | Falta | — | Media de \|previsto − real\| | € | Emisiones guardadas | AF2-13 |
| F075 / B05 Sesgo | Falta | — | Media de (previsto − real), con unidad explícita | € y % | Emisiones guardadas | AF2-13 |

Hoy `forecasts` guarda una sola fila por serie y la sobrescribe en cada sincronización: **no hay previsiones fechadas** con las que medir el acierto. La comparación `presupuesto` de `POST /query` existe en el contrato pero siempre responde «No hay presupuesto disponible».

### I08 · Rentabilidad por cliente, producto o proyecto (plantilla `segment_margin`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F079 Margen de cliente | Fuera del catálogo | `engine/reports/clientes_ranking.py` (`GET /clientes/ranking`) | Ventas − coste de ventas vinculado − costes de sus proyectos; «no evaluable» sin coste | € | Libro | AF2-14 |
| F083 Coste de servir | Falta | Solo la parte de proyectos (analítica) | Logística + soporte + gestión atribuible | € | Analítica | AF2-14, como cobertura parcial |
| F100 Margen de producto | Fuera del catálogo | `profitability` (`engine/bi_plus/diagnostico.py`) y detalle de cliente (`engine/reports/clientes.py`) | Margen atribuible / ventas del producto × 100 | % | Libro | AF2-14 |
| F091 Margen real del proyecto | Fuera del catálogo | `portfolio`, `project_detail` (`engine/proyectos/economia.py`) | Ingresos − costes imputados | € | Analítica | AF2-14 |
| F093 Margen final previsto | Fuera del catálogo | `previsto_al_cierre` (`engine/proyectos/desviaciones.py`) | Ingreso previsto − coste estimado al terminar | € | Analítica + app | AF2-14 |
| Ventas, coste sin asignar y cobertura | Fuera del catálogo | `cobertura_pct` en clientes y proyectos | — | € y % | Libro | AF2-14 |

### I09 · Inversiones y contrataciones (plantilla `cash_with_decision`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Desembolso inicial y flujos incrementales | Falta | `CapexItem` y `LoanItem` como supuestos de un escenario de BI+ | Flujos fechados del expediente | € | App | AF2-16 |
| Diferencia de caja mínima con y sin decisión | Falta | Se apoya en `weekly_liquidity` | Mín. con decisión − mín. sin decisión | € · semana | AF2-03 + app | AF2-16 |
| Aportación adicional para mantener la reserva | Falta | — | máx(0, −D08 con decisión) | € | — | AF2-16 |
| Plazo de recuperación | Falta | — | Primer periodo con flujo acumulado ≥ 0 | meses | App | AF2-16 |
| VAN | Falta | 06e de BI+ (VAN, TIR, DSCR) no está hecho | Suma de flujos descontados a la tasa del expediente; sin tasa, pendiente | € | App | AF2-16 (depende de 06e) |

### I10 · Valoración de la empresa (plantilla `investment_sensitivity`)

| KPI | Estado | En el repositorio | Fórmula | Unidad · grano | Fuente | Destino |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Valor de las operaciones | Falta | El modelo integrado de BI+ (`escenarios_modelo.run`) proyecta PyG, balance y caja | Valor actual del FCFF + valor terminal, con WACC > g | € · año | Libro + app | AF2-17 |
| Valor de los fondos propios | Falta | — | Operaciones + caja excedente − deuda − equivalentes | € | Libro + app | AF2-17 |
| V03 Margen de seguridad | Falta | — | (Valor del capital − precio) / valor del capital | % | App (precio) | AF2-17 |
| V04 TIR y múltiplo del inversor | Falta | — | Tasa que anula el valor actual de aportaciones y cobros; cobros / aportaciones | % y veces | App | AF2-17 |
| Mapa de sensibilidad tasa × crecimiento | Fuera del catálogo | `analyse` (`engine/bi_plus/escenarios_sensibilidad.py`), matriz 5 × 5 sobre otras variables | Celdas con WACC ≤ g, bloqueadas | € | — | AF2-17 |

### Alias del esquema de consulta fija

El esquema valida quince plantillas. Sus alias se enlazan así con el catálogo real (el catálogo manda sobre los identificadores):

| Alias del JSON | Métrica o cálculo real | Estado |
| :--- | :--- | :--- |
| `net_sales`, `F001.net_sales` | `ingresos` | Existe |
| `R03.gross_margin` | `margen_bruto_pct` | Existe |
| `operating_result` | `resultado_explotacion` | Existe |
| `F013.net_result` | `resultado_neto` | Existe |
| `C03.free_cash_flow` | `flujo_caja_libre` con el capex de la decisión 2 | Variante |
| `profit_to_cash_bridge` | Puente de `engine/reports/cashflow.py` | Adaptador |
| `open_overdue_amount` | `pendiente_cobro` por `antiguedad` | Variante (hoy, no al corte) |
| `D08.weekly_headroom` | Plantilla nueva sobre `TreasuryForecast` | Falta |
| `D11.principal_due` | Calendario de préstamos | Falta |
| `attributable_margin_amount` | Ranking de clientes, diagnóstico y proyectos | Adaptador |
| `scenario_cash_balance` | `weekly_liquidity` con expediente | Falta |
| `equity_value` | Valoración | Falta |

Además de las diez gráficas iniciales, el esquema trae `monthly_sales`, `monthly_result`, `monthly_free_cash`, `monthly_sales_forecast` y `monthly_margin_forecast`. Las tres primeras son casi directas sobre `POST /query`; las dos de previsión, sobre `engine/forecast/series.py`.

El ejemplo `ejemplo_consulta_fija.json` valida contra el esquema (comprobado con un validador Draft 2020-12). **Adaptaciones necesarias al guardarlo aquí:** `scope.tenant` y `scope.connection` no los fija el usuario, los pone el servidor (`tenant_id` de la sesión; hay una conexión por cliente); `scope.companies` lleva el id de empresa de Odoo como texto y, mientras no haya consolidación, exactamente uno.

## 3. Datos que Odoo no da

| Dato | Para qué | Quién lo introduce | Pantalla propuesta | Tarea |
| :--- | :--- | :--- | :--- | :--- |
| Reserva operativa (caja mínima), con vigencia | D08, I01, I05, I09 | Administrador del cliente | Ajustes → Liquidez (`apps/web/src/app/(app)/ajustes/liquidez/`, calcada de `ajustes/proyectos`) | AF2-02 |
| Líneas de crédito: entidad, límite, dispuesto, vencimiento, si es elegible | F056, D07, D08 | Administrador del cliente | Ajustes → Liquidez | AF2-02 |
| Caja restringida (pignorada, en garantía), con vigencia | F044, D03, D07 | Administrador del cliente | Ajustes → Liquidez | AF2-02 |
| Préstamos: principal vivo, cuota, tipo, vencimientos | D06, D11, F059 | Administrador del cliente (pendiente de confirmar) | Ajustes → Liquidez, pestaña Deuda | AF2-12 |
| Presupuesto congelado | F069, F071, I07 | Dueño del plan en el Simulador (ya existe: aprobar un plan) | Simulador | AF2-13 (lector por empresa y periodo) |
| Expediente de inversión o contratación: importes, fechas, calendario de pagos, financiación | I09 | Administrador del cliente | «Análisis financiero II» → Inversiones | AF2-16 |
| Tasa de descuento | VAN, I10 | Administrador del cliente; obligatoria en cada expediente, sin valor por defecto | Dentro del expediente | AF2-16, AF2-17 |
| Precio pedido, porcentaje y derechos | V03, V04 | Administrador del cliente | «Análisis financiero II» → Valoración | AF2-17 |
| Declaraciones del usuario en la conversación («paga el día 20») | Simulaciones en copia | Cualquier usuario de la sección, en el chat | Conversación; nunca sustituyen al dato de Odoo | AF2-07 |
| Causas, decisiones y resultados (memoria) | I07, memoria | El sistema (hechos verificados) o el usuario (propuestas que confirma) | «Análisis financiero II» → Memoria | AF2-15 |
| Supuestos de escenario (retraso de un cobro, mitigación) | I05, I09 | Usuario, en una copia versionada | Simulador sobre la gráfica | AF2-08 |

Regla común: sin el dato, la cifra que depende de él sale **pendiente** con el nombre del dato que falta (por ejemplo, sin líneas de crédito se da la caja antes de financiación y D08 queda pendiente de la línea). Nunca un cero ni el valor del ejemplo.

## 4. Qué se reutiliza y qué adaptadores hacen falta

### Motor (`apps/engine`)

| Pieza | Dónde | Veredicto |
| :--- | :--- | :--- |
| Catálogo y `POST /query` | `engine/metrics/{catalog,query,evaluator,sources}.py`, `engine/routers/query.py` | Tal cual. 54 métricas; filtro `empresa` en todas las fuentes; granos mes, trimestre y año (no hay semana: la tesorería semanal no pasa por `/query`) |
| Métricas a medida | `engine/metrics/custom.py`, tabla `custom_metrics` | Tal cual; no se usan para AF2 (las plantillas fijan su versión) |
| Tesorería a 13 semanas | `engine/forecast/treasury.py` (`TreasuryForecast.build`), `GET /forecasts` | **Adaptador.** Faltan: filtro por empresa, saldo al corte en vez de a hoy, línea y reserva, supuestos versionados (mover un cobro) y `limit_statement_time`. Hoy calcula tres escenarios propios (`prudente`, `esperado`, `optimista`) con el retraso medio por contacto; AF2 pide `base`, `downside` y `upside` como conjuntos de supuestos |
| Previsiones mensuales | `engine/forecast/{stats,series,store}.py`, tabla `forecasts` | **Adaptador.** Sirve el cálculo; falta guardar cada emisión (hoy se sobrescribe) y medir MAE y sesgo |
| Flujo de caja libre | `engine/reports/{cashflow,projection}.py`, `POST /reports/cash-flow` | Adaptador al paquete de resultados; ya filtra por empresa |
| Escenarios de BI+ | `engine/bi_plus/escenarios*.py`; tablas `scenario_bases`, `scenarios`, `scenario_versions` | Se reutilizan el cuadro de préstamos (`loan_calendar`), el modelo integrado (`escenarios_modelo.run`) y el patrón «base congelada + huella de entradas + versión de modelo». No hay simulación semanal |
| Simulador y presupuesto | `engine/simulador/presupuesto.py`; tabla `sim_budgets` | **Adaptador.** Falta un lector por empresa y periodo (hoy exige `plan_id` y ser quien ve el plan). La copia solo tiene PyG, no caja |
| Hallazgos de auditoría | `engine/bi_plus/audit.py`; tablas `audit_findings`, `audit_settings` | **Adaptador.** Falta filtrar por la dimensión «Caja» de `impacto`. Un hallazgo no confirmado se presenta como hipótesis. `materialidad` es un importe único por cliente |
| CRM | `engine/crm/{snapshots,reliability,forecast}.py`; tabla `pipeline_snapshots` | Para ventas previstas (más allá de I05). No hay cadena oportunidad → pedido → factura → cobro: la tesorería excluye hoy lo no facturado, y así se queda en I05 |
| Convenciones | `engine/models.py` + migración Alembic a mano (última: `0059`); `tests/test_migrations.py`, `tests/test_autorizacion_endpoints.py`, `tests/test_aislamiento_sql.py`; `engine/tenant_data.py`; `engine/db.py::limit_statement_time` | Tal cual. Un módulo `engine/af2/` debe añadirse a la lista `FILES` de `test_aislamiento_sql.py`. La empresa es el id de Odoo (`empresa_id` `BigInteger`, sin clave ajena) |

No existe en el motor el concepto de **plantilla de cálculo** ni de **ejecución con paquete de resultados**: `engine/templates.py` son plantillas de informe por sector, y `report_runs` guarda una huella, no el resultado.

### Interfaz (`apps/web`)

| Pieza | Dónde | Veredicto |
| :--- | :--- | :--- |
| Menú | `src/lib/nav.ts`, `src/components/app-shell/sidebar-nav.tsx` | Tal cual: un grupo nuevo «Análisis financiero II» dentro de `if (user.modules.includes("finanzas"))` |
| Acceso | `src/lib/session.ts` (`requireRole`), `src/lib/scope.ts` (`requireModuleData`, `currentScope`), `src/lib/server-actions-guard.test.ts` | Tal cual. Con cartera comercial, AF2 se deniega (como Previsiones y BI+): tesorería y balance no se pueden limitar a una cartera |
| Empresa seleccionada | `src/lib/company.ts`, `src/lib/company-choice.ts` | Tal cual para consultar. Una consulta **fijada** guarda su sociedad y no sigue al selector (lo pide el 03) |
| Asistente | `src/lib/assistant/{run,tools,prompt,numbers}.ts`, `src/app/api/asistente/route.ts` | Se reutilizan la llamada al modelo, el registro de uso (`assistant_log`), los límites y el SSE. El chat devuelve texto libre y verifica números sueltos sin mirar unidad ni concepto: **no sirve como verificador de AF2** |
| Salida estructurada | `src/lib/ai-tool-loop.ts::checkedToolLoop` (herramienta única, validación con zod, tres intentos) | **Es el punto de extensión**: el objeto de narración se pide así, como en `src/lib/reports/narrative-ai.ts` |
| Verificación de narrativa | `src/lib/reports/narrative-check.ts`, `src/lib/ai-checks.ts` | Adaptador. Comprueban cifras por unidad y suprimen lo que no pasa; AF2 añade marcadores (`{downside_min}`) que rellena el servidor y la comprobación de referencias (`fact_ids`, `evidence_ids`) contra el paquete |
| Mi dashboard | `src/lib/dashboard-pins.ts`, `src/lib/dashboard-pins-store.ts`, `src/components/reports/view.tsx`; tabla `dashboard_pins` | **Adaptador.** Un pin es una referencia informe + elemento. La consulta fija necesita un origen nuevo (tabla propia y rama en `resolvePins`). El botón «Añadir a mi dashboard» del chat está deshabilitado |
| Gráficas y tablas | `src/components/charts/echart.tsx`, `src/components/charts/theme.ts`, `src/components/forecast/charts.tsx` (`TreasuryChart`), `src/components/cashflow/charts.tsx` (`BridgeChart`, `ScenarioChart`), `src/components/data-table/data-table.tsx` | Tal cual. Faltan el mapa de calor de I10 y la selección de un punto que pasa su identificador al chat |
| Ajustes | `src/app/(app)/ajustes/proyectos/` (página, formulario, acciones, auditoría) | Patrón para `ajustes/liquidez` |
| Pruebas | Vitest junto al código; `e2e/recorrido.spec.ts`, `e2e/fake-anthropic.mjs`, `e2e/calidad.ts` | Tal cual. Cada pantalla nueva entra en `audit()` (claro, oscuro y 390 px) y cada herramienta o esquema nuevo necesita su rama en `fake-anthropic.mjs` |

Las conversaciones del asistente **no se guardan** (solo pregunta, modelo, coste y resultado). AF2 guarda la ejecución y sus afirmaciones, no el hilo.

## 5. Diseño propuesto de tablas nuevas

Todas con `tenant_id` (UUID, clave ajena a `tenants`, borrado en cascada) y `empresa_id` (`BigInteger`, id de Odoo). Importes `NUMERIC(24, 6)`. Declaradas en `engine/models.py` y en su migración. Las leen y escriben rutas del motor (`/af2/*`); la interfaz no toca estas tablas directamente.

| Tabla | Tarea | Columnas principales | Notas |
| :--- | :--- | :--- | :--- |
| `af2_runs` (ejecuciones) | AF2-01 | `id` (el `run_id`), `plantilla`, `version_plantilla`, `parametros` JSONB, `corte`, `sincronizacion_id`, `version_catalogo`, `supuestos_version`, `estado` (`ok`, `partial`, `missing`), `codigos` JSONB (limitaciones), `paquete` JSONB (hechos, series, evidencias), `huella` (64), `user_id`, `created_at` | Solo crece (disparador que impide `UPDATE`, como `report_runs`). El paquete lleva los importes como cadenas |
| `af2_liquidity_items` (reserva, líneas, caja restringida) | AF2-02 | `tipo` (`reserva`, `linea`, `restringida`), `nombre`, `importe`, `dispuesto`, `elegible`, `vigente_desde`, `vigente_hasta`, `user_id`, `created_at`, `retirado_at` | Con vigencia: una ejecución usa lo vigente en su corte. No se borra, se retira |
| `af2_assumption_sets` (supuestos versionados) | AF2-03 | `id`, `nombre`, `version`, `origen_id`, `supuestos` JSONB (evento afectado, magnitud, unidad, fuente), `estado` (`vigente`, `pendiente_de_revision`), `user_id`, `created_at` | Un supuesto ligado a una factura caduca cuando la factura deja de estar abierta |
| `af2_pinned_queries` (consultas fijadas) | AF2-04 | `id` (el `widget_id`), `user_id`, `definicion` JSONB (el objeto canónico, validado con el esquema), `huella`, `revision`, `clave_idempotencia`, `ultimo_run_id`, `orden`, `created_at`, `updated_at` | Única por (`user_id`, `clave_idempotencia`). Edición con `revision` esperada. No guarda cifras, SQL ni texto del modelo |
| `af2_claims` (afirmaciones) | AF2-05 | `run_id`, `tipo` (`observado`, `declarado`, `estimado`, `hipotesis`), `texto`, `fact_ids` JSONB, `evidence_ids` JSONB, `veredicto` (`pass`, `revise`, `insufficient`), `motivo`, `model`, `created_at` | Una fila por frase material de la narración. Sustituye al JSON único de `report_narratives` |
| `af2_statements` (declaraciones del usuario) | AF2-07 | `user_id`, `run_id`, `texto`, `magnitud`, `unidad`, `fecha_referida`, `alcance` (`conversacion`, `propuesta_memoria`), `created_at` | Nunca sustituye al dato de Odoo: alimenta una simulación en copia |
| `af2_forecast_issues` (emisiones de previsión) | AF2-13 | `serie`, `corte`, `horizonte`, `metodo`, `version_modelo`, `supuestos_version`, `puntos` JSONB, `referencia` JSONB, `created_at` | Inmutable. Al vencer cada horizonte se enlaza con el real y se calculan error, MAE y sesgo |
| `af2_memories` (memoria financiera) | AF2-15 | `tipo` (`hecho`, `hipotesis`, `decision`, `resultado`), `texto`, `magnitud`, `unidad`, `evidencia` JSONB, `detectado_en`, `conocido_desde`, `vigente_hasta`, `estado`, `origen`, `revision_de`, `user_id` | Decisión 4: solo `origen = sistema` entra confirmado. Las correcciones crean revisión |

Dos cuidados: añadir las tablas derivadas de la copia de Odoo a `ODOO_DERIVED_TABLES` de `engine/tenant_data.py` (una ejecución lo es; la reserva y las líneas no), y decidir su retención junto con `docs/privacidad.md`.

### Puntos de extensión del asistente

1. **Ruta nueva** `apps/web/src/app/api/af2/` (o acciones de servidor), no una herramienta más del chat de «Preguntar»: el flujo es plan → ejecución en el motor → narración → verificación, con salida estructurada.
2. **Plan (P01):** `checkedToolLoop` con un esquema zod `{plantilla, parametros}` o `{aclaracion}`; las plantillas admitidas salen de `GET /af2/templates` del motor. La IA nunca escribe SQL ni identificadores de empresa.
3. **Narración (prompt del consultor + P07):** `checkedToolLoop` con el esquema del objeto de narración, claves cerradas. Recibe el paquete de `GET /af2/run/{id}`.
4. **Verificación (P09 y control determinista):** primero, en código, que cada `fact_id`, `evidence_id` y `chart_ref` existe en el paquete de esa ejecución y que los marcadores se resuelven; después, el revisor. Si falla dos veces, plantilla determinista con los hechos disponibles.
5. **Modelo:** el mismo `CLAUDE_MODEL`; esfuerzo y límites como en `src/lib/assistant/run.ts`; uso en `assistant_log`.
6. **Pruebas:** ramas nuevas en `apps/web/e2e/fake-anthropic.mjs` para plan, narración y revisor, incluida una narración con una cifra de otro concepto que debe rechazarse.

## 6. Riesgos y dependencias

| Riesgo o dependencia | Efecto | Qué se hace |
| :--- | :--- | :--- |
| **MULTI-2b · tesorería por empresa.** En el repositorio no existe ese nombre: `docs/multiempresa.md` habla de «MULTI-2: precalcular por empresa» y está hecho MULTI-2a (proyectos). Aquí se llama MULTI-2b a que `engine/forecast/treasury.py` filtre por empresa | Sin ello, I05 sumaría todas las empresas, que es justo lo que AF2 prohíbe | Va **dentro o delante de AF2-03**. Con una sola empresa en Odoo no bloquea |
| **Dos tesorerías distintas.** «Previsiones» seguirá enseñando la suya (todas las empresas, tres escenarios estadísticos) junto a I05 | Dos cifras de «caja mínima» para la misma empresa | Decisión 9: AF2-03 comparte el cálculo con `treasury.py` y «Previsiones» pasa a enseñar también la empresa seleccionada, sin sumar empresas |
| **PAG-1/2 · pagos y conciliaciones.** No se sincronizan `account.payment` ni `account.partial.reconcile` | Sin vencidos al corte (I04), sin capex pagado (C03), sin «caja conciliada» | I04 depende de PAG-1/2. Antes: cifras «a fecha de hoy» y capex contabilizado, rotulados |
| **Conciliación bancaria no medida.** Se copia `account.bank.statement.line.is_reconciled`, pero ningún cálculo lo lee | «Caja utilizable» es saldo contable | Rotular «saldo contable, conciliación no medida» (decisión pendiente) |
| **06e de BI+ (VAN, TIR, DSCR) sin hacer** | I09 (VAN), I06 (D06) e I10 | AF2-12 y AF2-16 dependen de 06e o lo absorben; decidir al llegar |
| **Sin previsiones fechadas** | No se puede medir el acierto hacia atrás; I07 empieza con «precisión histórica pendiente» | Empezar a guardar emisiones cuanto antes (se adelanta a AF2-01, ver plan) |
| **Verificador actual demasiado laxo** (acepta una cifra que exista en cualquier dato) | Dejaría pasar «la caja creció un 10 %» si el 10 % es de ventas | AF2-05 no lo reutiliza: marcadores y referencias por hecho |
| **Fijar gráficas no encaja en `dashboard_pins`** | «Añadir a mi panel» necesita tabla y resolución nuevas | AF2-04 |
| **Consolidación** | El esquema admite `consolidated`; la app no consolida | Deshabilitado; perímetro de una sociedad |
| **Campos de Odoo sin confirmar en un Odoo real** (suscripciones, extractos) | Datos vacíos donde se esperan | La sincronización cruza con `fields_get`; AF2 lo trata como dato ausente |
| **Las fuentes piden cosas que aquí no se hacen** | Ver sección 8 | Mandan las reglas de `CLAUDE.md` |
| **Coste y latencia de la IA** (plan + narración + revisor por pregunta) | Hasta tres llamadas por respuesta | El panel se recarga sin modelo; medir en AF2-18 |

## 7. Plan de tareas

Una rama y un pull request por tarea. Respecto al plan acordado, el inventario aconseja **tres ajustes**:

1. **AF2-01 incluye guardar emisiones de previsión** (`af2_forecast_issues`), aunque I07 llegue mucho después: cada semana sin guardarlas es una semana menos de historia para medir el acierto.
2. **AF2-03 absorbe la tesorería por empresa** (lo que aquí se llama MULTI-2b), porque es condición de I05.
3. **AF2-10 fija las definiciones de C01, C02 y C03** (capex de la decisión 2 y conversión sobre el flujo operativo) antes de que I01 las enseñe; por eso I01 (AF2-09) se entrega con la tarjeta de flujo libre rotulada como «definición actual» hasta AF2-10, o se intercambia el orden de ambas.

| Tarea | Contenido | Depende de |
| :--- | :--- | :--- |
| AF2-00 | Este inventario, mapa de KPI y decisiones | — |
| AF2-01 | Motor: tabla de ejecuciones, modelo del paquete, registro de plantillas I01–I10 desactivadas, códigos de salida parcial, `POST /af2/run`, `GET /af2/run/{id}`; emisiones de previsión guardadas desde ya | — |
| AF2-02 | Datos de liquidez fuera de Odoo: reserva, líneas y caja restringida (Ajustes → Liquidez, administrador del cliente) | AF2-01 |
| AF2-03 | Plantilla `weekly_liquidity` por empresa, con línea, reserva y supuestos versionados. Aceptación con `prueba_tesoreria_13_semanas.json` | AF2-02; tesorería por empresa (MULTI-2b) |
| AF2-04 | Consulta fija (`consulta_fija.schema.json`) y widget en Mi dashboard, que se recarga sin modelo | AF2-03 |
| AF2-05 | Narración verificada: prompt del consultor, P01, P07 y verificador P09, con marcadores | AF2-01 |
| AF2-06 | Pantalla «Análisis financiero II» y vista I05, gráfica y conversación lado a lado | AF2-03, AF2-04, AF2-05 |
| AF2-07 | Conversación que pregunta (P08, estado `clarify`, declaraciones) | AF2-06 |
| AF2-08 | Simulador sobre la gráfica (mover un cobro, mitigación) | AF2-06 |
| AF2-09 | I01 Salud de mi empresa | AF2-03; mejor tras AF2-10 |
| AF2-10 | I02 e I03; definiciones de C01, C02, C03 y NOF | AF2-06 |
| AF2-11 | I04 Cobros, pagos y existencias | PAG-1/2 para «al corte» |
| AF2-12 | I06 Balance, solvencia y deuda; préstamos a mano | AF2-02; 06e para D06 |
| AF2-13 | I07 Presupuesto, previsión y acierto; MAE, sesgo y tolerancias (decisión 5) | Emisiones de AF2-01; lector de presupuesto |
| AF2-14 | I08 Rentabilidad por cliente, producto o proyecto | — |
| AF2-15 | Memoria financiera (decisión 4) | AF2-13 |
| AF2-16 | I09 Inversiones y contrataciones (solo administrador del cliente) | AF2-08; 06e para el VAN |
| AF2-17 | I10 Valoración (solo administrador del cliente) | AF2-16 |
| AF2-18 | Calidad y entrega: seguridad, e2e completo, rendimiento, manual | Todo lo anterior |

## 8. Dónde las fuentes chocan con las reglas del proyecto

| La fuente dice | Aquí |
| :--- | :--- |
| Varios prompts del Auditor y de CRM piden a la IA «reconstruir», «calcular» o «agregar» | La IA no calcula ni inventa cifras (regla 3): todo lo calcula el motor |
| El Auditor prevé que el agente consulte campos y datos | Claude no accede a Odoo ni a la base de datos; pide plantillas del catálogo |
| El Auditor pide borradores de asiento | Solo lectura sobre Odoo (regla 6): como mucho, texto para la persona |
| Extractos, contratos y certificados como evidencia | No hay carga ni almacenamiento de documentos; el dato se introduce a mano y queda «declarado» |
| Permisos por compañía y consolidación | No hay permisos por empresa; nunca se consolida |
| Materialidad con varios criterios | Un importe único por cliente (`audit_settings.materialidad`) |
| RAG normativo y direcciones «verificadas» | No existe; antes de usar una API externa se consulta su documentación vigente |
| CRM admite notas y conversaciones | A Claude no llegan notas ni cuerpos de correo (`docs/crm.md`) |
| Modo demostración con la empresa ficticia | Solo en pruebas y en la demo HTML; en producción nunca se sustituye un dato ausente por el ejemplo |
| Fases 0 a 5 del Master y fases propias del Auditor | Manda el plan de la sección 7 |

Ninguna de las fuentes pide voz ni escribir en Odoo.

## 9. Qué se ha verificado y cómo

| Comprobación | Cómo | Resultado |
| :--- | :--- | :--- |
| Paquete leído entero | 01, 02, 03, los tres JSON, la demo, el Master Financiero y el PDF (25 páginas, extraído a texto) leídos directamente; el Auditor Contable Master y los Prompts de CRM y Ventas, leídos enteros por un agente de apoyo que los contrastó con el código | Hecho |
| Prueba de tesorería | Recalculada con `Decimal` a partir de `inputs` | Las 13 semanas, el resumen y la mitigación del 03 coinciden |
| Ejemplo de consulta fija | Validado contra `consulta_fija.schema.json` (Draft 2020-12) | Válido |
| Demo HTML | Revisada: un solo archivo, sin cargas externas | Sin direcciones externas |
| Catálogo | Leídas las 54 métricas y las 19 líneas de `packages/catalog` | Tabla de la sección 2 |
| Motor e interfaz | Lectura del código por dos agentes de apoyo, con rutas y funciones reales; comprobados a mano los tramos de antigüedad, los roles, los módulos, las líneas del PGC y los nombres de función citados de proyectos, diagnóstico, previsiones y presupuesto | Secciones 4 a 6 |
| Lo que **no** se ha hecho | No se han ejecutado tests ni el motor (no hay cambios de código). Nada se ha probado contra un Odoo real. No se ha medido cuánto cuesta calcular la tesorería por empresa | — |
