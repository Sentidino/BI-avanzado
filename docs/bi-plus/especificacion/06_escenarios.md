# Escenarios, demos y planes de negocio integrados

**Sentidiño BI+ · extensión de Sentidiño BI · especificación propuesta v1.0 · 25/11/2026**

## Contrato transversal obligatorio
Leer primero 00 y 01. Este documento especifica una extensión del monorepo existente, no otra aplicación. Reutilizar componentes, tema, tokens, shell, navegación, permisos, cliente servidor, catálogo, editor de informes, asistente y motor existentes. Los nombres de entidades y rutas de este documento son contratos lógicos propuestos: localizar equivalentes antes de crear nada. No modificar Odoo. No introducir secretos, float monetario, nuevas librerías ni servicios. Datos reales solo desde snapshot PostgreSQL; importes NUMERIC/Decimal y cadenas JSON. Toda cifra de IA procede del motor, se valida por referencia y alcance. Una rama y PR por fase, pruebas y revisión humana antes de fusionar.

## Objetivo y límites
Ampliar el simulador y previsiones existentes, no crear otro motor. Dos modos: REAL_BASED_SCENARIO (snapshot autorizado e inmutable de empresa real, proyección separada), SYNTHETIC_DEMO (empresa, registros y supuestos ficticios aislados). Ningún supuesto cambia datos reales ni Odoo. Etiqueta visible «SIMULACIÓN — NO REAL» en pantallas, informes y exportaciones; distinguir histórico real, previsión estadística y escenario de usuario. No entrenar IA con datos privados ni copiar clientes reales a fixtures. Demos reproducibles, sin conexión Odoo.

## Flujo de trabajo
1. Elegir base, compañía, moneda, fecha de corte, modelo y horizonte. Por defecto 36 meses mensuales, ampliable a 60 y vista anual; 13 semanas reutiliza módulo existente para corto plazo. No mezclar mensual/semanal ni sumar saldos. Año fiscal configurable.
2. Capturar supuestos con versión, origen (usuario, histórico, benchmark, cálculo), unidad, fecha, calendario, método, rango y confianza; estado faltante explícito. Base/optimista/pesimista no son probabilidades. Clonar escenario, versionar y comparar contra misma base; edición de versión publicada crea nueva revisión. 
3. Validar supuestos y restricciones: unidades/moneda, tasas, calendarios, capacidad, cantidades, márgenes, deuda, capital mínimo operativo, coherencia del balance inicial y políticas fiscales. Contradicciones devuelven error por campo. No rellenar con cero silencioso.
4. Calcular servidor→motor Decimal; guardar resultados versionados, hash de inputs y versión modelo. Si base cambia, avisar de obsolescencia; recálculo explícito, no sustituir histórico. Visualizar PyG, balance y caja reconciliados; comparar escenarios, sensibilidad y alertas. Exportación por mecanismos existentes.

## Supuestos editables
| Grupo | Campos y comportamiento |
|---|---|
| Ingresos | unidades×precio por línea o ingresos directos (mutuamente excluyentes), descuentos, devoluciones, mix, ramp-up, estacionalidad normalizada, recurrencia/churn, cobro anticipado, ventas a crédito |
| Costes | coste unitario, coste variable % o importe, inflación, compras/consumos, stock inicial/objetivo, mermas, costes fijos y escalones de capacidad, calendario devengo/pago |
| Personal | FTE por rol, salario bruto, coste empresarial adicional, fecha alta/baja, pagas, incrementos, contratación por demanda; tasas como hipótesis verificadas, no legislación implícita |
| Circulante | DSO/DPO/DIO o curvas de cobro/pago por cohortes (elegir método), saldos iniciales y vencimientos, impagos, anticipos, IVA y calendario liquidación |
| CAPEX | activo, importe, fecha pago, puesta en servicio, vida útil, residual, método amortización; venta y baja separadas |
| Financiación | aportación, préstamo, disposición, tipo, comisiones, vencimientos, principal/intereses, carencia, amortización, póliza límite/utilización; financiación automática solo opt-in con límite y reglas |
| Fiscalidad | régimen, tipos y pagos explícitos por periodo, ajuste fiscal y pérdidas compensables solo con soporte; estimación diferenciada de obligación real |
| Restricciones | caja mínima, capacidad, covenant contractual, límite deuda, dividendos explícitos, objetivo EBITDA, inversión máxima |

## Modelo determinista enlazado
PyG mensual: ventas netas − coste ventas − gastos personal − otros gastos = EBITDA; − amortización = EBIT; ± resultado financiero = BAI; − impuesto estimado = resultado neto. Mapear otros ingresos/gastos explícitos; EBITDA ajustado separado. Balance: caja, clientes, stock, otros activos, inmovilizado neto, proveedores, impuestos, deuda CP/LP, patrimonio, resultados acumulados; apertura + movimientos = cierre. Flujo directo: caja inicial + cobros − pagos operativos − impuestos ± inversión ± financiación = caja final. Flujo indirecto: resultado + no monetarios − variación activos operativos + variación pasivos operativos y reclasificaciones = CFO; conciliar con directo con políticas homogéneas. No duplicar principal/interés, IVA, amortización, CAPEX ni saldo inicial.

Cohortes: aplicar curva cobro a factura bruta cuando IVA aplicable; calendario suma 100% incluyendo impagos/pendiente residual, no adelantar cobros sin anticipo declarado. Proveedores idem. Inventario final = inicial + compras − consumo − bajas; si objetivo genera compras negativas, no simular venta/retorno sin regla explícita; ajustar restricciones. Deuda final = inicial + disposiciones − principal; intereses sobre saldo según calendario contractual; separar CP/LP por vencimientos. Activo neto = inicial + altas − amortización − bajas netas. PN final = inicial + aportaciones + resultado − dividendos ± ajustes explícitos. Caja negativa se muestra como déficit, no se tapa con préstamo ficticio; balance conserva representación del déficit claramente o reclasificación según política aprobada. Cuadrar activo = pasivo + PN y caja directa/indirecta por periodo al céntimo. Redondeo de cuotas con ajuste final documentado, nunca cuenta de cuadre artificial.

## Métricas y sensibilidad
EBITDA, margen, beneficio, CFO/FCF (definición), deuda neta, DSCR (definir CFADS y servicio contractual), liquidez, NOF, punto equilibrio, caja mínima, déficit máximo y primer periodo, inversión/financiación requerida, payback, VAN/TIR. VAN con tasa y periodicidad coherentes; TIR sin raíz o raíces múltiples, advertencia; no calcular con flujos insuficientes. Usar motor existente y Decimal para importes; precisión/tolerancia declarada para soluciones numéricas, sin convertir dinero en float. Sensibilidad 1–2 variables en matriz con resultados calculados; tornado por efectos aislados, no aditivos. Monte Carlo solo si existe soporte estadístico, distribuciones, correlación, semilla y aprobación; no presentar probabilidades sin calibración.

## Demos de referencia (propuestas, todas ficticias)
| Caso | Base y pregunta | Condición de éxito |
|---|---|---|
| D01 Distribución | ventas anuales 4,8 M€, margen bruto 55%, personal 1,4 M€, otros 0,6 M€; subir precio 3% y reducir DSO | mostrar efecto precio, EBITDA y caja por separado |
| D02 Industria | inversión 300.000 €, vida 10 años, financiación 200.000 €, carencia configurable | CAPEX no gasto inmediato; amortización desde servicio; principal no PyG |
| D03 Servicios | contratar 4 FTE en julio, capacidad facturable y tarifa explícitas | coste y capacidad desde fecha; ingresos no automáticos sin demanda |
| D04 Retail | caída ventas 15%, inventario y alquiler rígido | déficit y mes crítico; sin financiar automáticamente |
| D05 Construcción | certificaciones por hitos, anticipos, retenciones, coste pendiente | devengo, factura y cobro separados; riesgo de margen final |
| D06 Empresa en tensión | EBITDA positivo y aumento stock/clientes, vencimiento deuda | puente resultado-caja y escenarios de recuperación |
| D07 Grupo | dos sociedades con ventas y saldos intragrupo | agregado etiquetado; consolidado solo con eliminaciones explícitas |
| D08 Auditoría | duplicados, bancos sin conciliar, periodificación, falta de extracto | evidencia, distintos estados y ausencia de falsas conformidades |

Cada fixture debe incluir apertura cuadrada, 24 meses históricos reproducibles si se necesitan comparativas, catálogo de cuentas, mayor publicado, vencimientos, inventario y datos operativos coherentes con sector. Registrar semilla/versión y expected outputs independientes; introducir anomalías intencionadas etiquetadas solo en test metadata, no en inputs del agente. Demos con datos en mecanismo de aislamiento existente; si no existe, proponer namespace/tenant demo y validar aislamiento antes de implantar; no usar credenciales reales ni sincronización. 

## UI de escenarios
Editor lateral de supuestos por grupo, unidad y fuente visible; validación inline, campos avanzados plegados, guardar borrador, calcular explícito, comparar hasta 3 versiones como propuesta inicial, tabla mensual/anual, ECharts líneas y waterfall existentes, matriz sensibilidad, alertas y ficha de supuestos; descarga de informe con base, versión, fecha y limitaciones. Sin cálculo monetario navegador. Permisos de crear/editar/ver/exportar por escenario y compañía.

## Prompts de demo y planificación
**Construcción de hipótesis:** «Convierte la pregunta del usuario en cambios de supuestos permitidos, sin calcular. Devuelve campos, valores canónicos introducidos por usuario, unidades, horizonte, origen y dudas. Si propone un valor, etiquétalo hipótesis y exige aprobación antes de calcular.»
**Interpretación:** «Compara resultados del motor con base idéntica, cita métricas y versiones. Explica efecto en resultado, caja, balance y riesgo; separa impacto único y recurrente. No extrapoles sin datos.»
**Plan de negocio:** «Redacta mercado y operación usando información facilitada y fuentes verificadas; distingue previsiones, supuestos y hechos. Integra resultados del motor, financiación, sensibilidad, hitos y riesgos. No declares viabilidad si falta balance, demanda o liquidez.»
**Demo comercial:** «Guía al usuario por una empresa ficticia; plantea una decisión, solicita supuestos, ejecuta motor autorizado y explica resultados. Mantén etiqueta de simulación. No introduzcas cifras como datos reales ni hagas cambios en Odoo.»

## Golden tests mínimos
Caso A: ventas mensuales 10.000,00, coste ventas 4.000,00, personal 2.000,00, otros 1.000,00, amortización 500,00, interés 100,00, impuesto supuesto 0: EBITDA 3.000,00, EBIT 2.500,00, BAI y resultado 2.400,00. Sin circulante y pago inmediato, CFO 2.900,00 si interés operativo y sin otros ajustes; CAPEX 6.000,00 y préstamo 4.000,00 implican incremento caja 900,00. Apertura caja 10.000,00, inmovilizado 5.000,00, PN 15.000,00; cierre caja 10.900,00, inmovilizado 10.500,00, deuda 4.000,00, PN 17.400,00; balance 21.400,00 ambos lados. 
Caso B: cobro a mes siguiente de factura 121,00 (base 100,00, IVA hipotético 21,00), mes 1 ingreso 100,00, cliente 121,00 y cobro 0; mes 2 cobro 121,00, ingreso adicional 0. IVA separado según hipótesis. Caso C: tipo de interés cero, cuota principal exacta y última cuota ajustada. Caso D: caja mínima incumplida con financiación desactivada, alerta y déficit explícito. Caso E: snapshot real y demo no se cruzan; exportación con etiqueta. Caso F: versión idéntica produce mismos resultados y hash; cambio de supuesto recalcula solo nueva versión. Caso G: escenarios sin datos obligatorios no producen informe de viabilidad.


## Prompt de implementación para el agente de código
```text
Actúa como especialista FP&A, modelización financiera y desarrollador del motor. Amplía el simulador existente con estados integrados y escenarios aislados, usando Decimal y contratos del monorepo. Implementa fixtures sintéticos y golden tests independientes; no crees otro motor ni simules en navegador. Valida balance, caja y trazabilidad de cada supuesto.
Antes de editar inspecciona el repositorio, enumera rutas reales, equivalentes reutilizables, contratos, riesgos y tests. Implementa solo esta fase, con migración si es imprescindible, fixtures, documentación, lint, tipos y pruebas. No declares completado lo que no hayas ejecutado. Entrega diff resumido, resultados verificables, limitaciones y plan de reversión.
```
