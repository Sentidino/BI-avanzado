# Auditoría de negocio y consultoría financiera

**Sentidiño BI+ · extensión de Sentidiño BI · especificación propuesta v1.0 · 25/11/2026**

## Contrato transversal obligatorio
Leer primero 00 y 01. Este documento especifica una extensión del monorepo existente, no otra aplicación. Reutilizar componentes, tema, tokens, shell, navegación, permisos, cliente servidor, catálogo, editor de informes, asistente y motor existentes. Los nombres de entidades y rutas de este documento son contratos lógicos propuestos: localizar equivalentes antes de crear nada. No modificar Odoo. No introducir secretos, float monetario, nuevas librerías ni servicios. Datos reales solo desde snapshot PostgreSQL; importes NUMERIC/Decimal y cadenas JSON. Toda cifra de IA procede del motor, se valida por referencia y alcance. Una rama y PR por fase, pruebas y revisión humana antes de fusionar.

## Objetivo
Evaluar cómo la operación genera o destruye margen, caja, capacidad y valor, más allá de detectar asientos erróneos. No confundir correlación con causalidad ni estimaciones con pérdidas. Los diagnósticos deben traducirse a decisiones, responsables y seguimiento medible. Reutilizar métricas y dashboards actuales; extender catálogo solo para brechas demostradas.

## Proceso de diagnóstico
1. Validar modelo de negocio, sector/CNAE, tamaño, canales, estructura societaria, estacionalidad y disponibilidad de fuentes. Recoger información cualitativa del usuario como hipótesis declarada, no hecho de ERP.
2. Diagnosticar resultados, circulante, liquidez, endeudamiento, productividad, clientes, proveedores y procesos. Comparar periodos homogéneos y presupuesto. Separar recurrente/no recurrente con puente a resultado oficial.
3. Construir árbol de causas con métricas observadas y evidencias operativas. Precio, volumen, mix, coste, estructura, utilización, morosidad y stock deben explicarse mediante cálculos deterministas; residuo explícito.
4. Formular alternativas, cuantificar impacto por escenario y elegir según restricciones. Mostrar efecto anualizado y efectivo del periodo, costes iniciales/recurrentes, plazo, inversión y riesgo.
5. Plan de 30/60/90 días, seguimiento y verificación contra baseline congelada; ajustar por cambios de volumen/estacionalidad cuando sea posible. Separar ahorro presupuestado, realizado y atribución validada.

## Matriz funcional de auditoría operativa
| Dominio | Pruebas / señales | Decisión y evidencia |
|---|---|---|
| Ventas | precio efectivo, descuentos, mix, devolución, concentración, recurrencia, pipeline maduro | revisión tarifa y cartera; factura, pedido y coste vinculados sin duplicar; pedidos no ingresos |
| Compras | evolución coste unitario homogéneo, dependencia proveedor, plazo, compras urgentes, condiciones | negociación, alternativas, stock; distinguir coste comprado de consumido |
| Almacén | cobertura, rotación, inmovilizado, caducidad, merma, stock negativo, ruptura | ABC por valor/consumo, compras y liquidación; método valoración y lote verificados |
| Fabricación | BOM vs consumo, rendimiento, merma, horas estándar/reales, capacidad, coste unitario | investigar variación coste, cuello de botella; no calcular OEE sin disponibilidad, rendimiento y calidad |
| Proyectos | presupuesto, comprometido, incurrido, horas, facturación, coste pendiente, avance | estimación a terminación con supuestos, margen y facturación separados de caja |
| Personal | coste/FTE, horas productivas, utilización, absentismo agregado, ingresos/FTE | capacidad y dimensionamiento; no inferir productividad individual sin base, permiso y contexto |
| Servicios/SAT | SLA, backlog, tiempo resolución, repetición, horas facturables y recuperadas | reducir retrabajo; solo métricas si eventos y calendario completos |
| Retail/POS | ticket medio, devoluciones, ventas por tienda y franja, merma, diferencias caja | ajuste de surtido/horarios con base de demanda; no confundir liquidación TPV con venta |
| Financiero | DSO/DPO/DIO, NOF, margen, deuda, DSCR, interés, caja mínima | cobro, inventario, financiación; distinguir flujo y saldo, y separar IVA |
| Gobierno y control | segregación funciones, aprobaciones, cierres, accesos, riesgos | checklist de evidencias y owner; ausencia de log no prueba ausencia de control |

## Cálculos y descomposición
Usar diccionario maestro completo y mapear IDs existentes. Para variación ingresos con productos comparables, método secuencial fijo: efecto volumen total a mix y precios base; efecto mix con volumen actual y precios base; efecto precio con cantidades actuales. Productos nuevos/retirados y UOM/divisas incompatibles en bloques separados. El puente debe cerrar exactamente a diferencia total; política de residual documentada. Para margen, añadir variaciones de coste unitario y costes fijos con mismo método y puente reproducible; no sumar efectos calculados con bases incompatibles.
Circulante: reducción DSO estimada = ventas anuales a crédito sobre base fiscal homogénea × días reducidos / días del año; DIO = coste de ventas homogéneo × días reducidos / días; DPO = compras a crédito homogéneas × días ampliados / días. Son estimaciones de liberación única de capital, no EBITDA ni caja recurrente; validar estacionalidad, IVA, morosidad, restricciones de proveedor y horizonte. No confundir NOF y fondo de maniobra.
Punto de equilibrio = costes fijos / tasa contribución positiva. Si mix/capacidad cambia, escenario recalcula. Coste completo y marginal separados. ROIC y WACC solo si metodología y datos suficientes. Benchmark: Banco de España RSE, Central de Balances e INE como referencias a verificar por CNAE, tamaño, año, definición, muestra y percentil; no importar cifras sin fuente y vigencia. No presentar media sectorial como objetivo obligatorio.

## Plan de acción: contrato
`action_id`, problema, baseline_ref, target_ref, causal_hypothesis, actions, owner, due_date, priority, dependencies, effort, cost_refs, gross_benefit_refs, net_benefit_refs, cash_effect_refs, confidence, scenario_ref, overlap_group, status, validation_metric, verification_date, limitations. No sumar acciones que comparten base de ahorro; motor calcula cartera de medidas bajo escenario conjunto. Priorizar por impacto, urgencia, viabilidad y confianza separados; si score, fórmula y pesos configurables visibles. No automatizar decisiones laborales, bancarias ni fiscales. 

## Ejemplo de demo (cifras sintéticas)
Ventas 4.800.000,00 y EBITDA 600.000,00. Reducción 10 días DSO con ventas íntegramente a crédito, sin IVA y 365 días: 131.506,85 de liberación teórica, no beneficio. Ahorro anual proveedor 60.000,00 con coste de implantación 15.000,00 y efecto desde julio: 30.000,00 bruto en primer año, 15.000,00 neto si gasto íntegro ese año. Validar en motor, no usar texto de ejemplo como resultado real. 

## Prompts funcionales
**Diagnóstico integral:** «Utiliza solo métricas verificadas. Ordena problemas por impacto y evidencia. Por cada causa indica hechos, hipótesis alternativas, datos faltantes y acción medible. No atribuyas causalidad sin contraste. Distingue resultado y caja.»
**Rentabilidad:** «Compara margen por cliente/producto/proyecto con cobertura de costes. Explica puente precio/volumen/mix/coste calculado. Identifica pérdidas recurrentes y propuestas, sin equiparar margen bruto a contribución.»
**Auditoría operativa:** «Evalúa procesos con evidencia autorizada; distingue incumplimiento objetivo, debilidad de control y oportunidad. Propón prueba adicional y responsable de validación. Si falta módulo, no evaluable.»
**Benchmark:** «Compara solo ratios de definición, sector, tamaño y periodo compatibles. Expón fuente, fecha, muestra y limitación; no inventes percentiles.»
**Plan 90 días:** «Selecciona medidas con mayor valor verificable y viabilidad, usa referencias a escenarios, evita dobles conteos y define baseline, objetivo, owner, plazo y prueba de cierre.»

## Criterios de aceptación
Puente de ventas y margen cierra al céntimo, residual visible; la estimación de DSO no aumenta EBITDA; cliente sin coste no recibe margen ficticio; benchmark no comparable queda bloqueado; medidas solapadas no se agregan; el plan distingue realizado y previsto; el asistente nunca inventa responsable, atribución ni fuente.


## Prompt de implementación para el agente de código
```text
Actúa como controller y consultor de operaciones. Amplía métricas y diagnósticos reutilizando dashboards y motor actuales. Implementa árbol causal, planes de mejora y trazabilidad, con especial atención a cobertura de costes y cuantificación sin solapamientos. Valida con casos de industria, servicios, distribución y retail.
Antes de editar inspecciona el repositorio, enumera rutas reales, equivalentes reutilizables, contratos, riesgos y tests. Implementa solo esta fase, con migración si es imprescindible, fixtures, documentación, lint, tipos y pruebas. No declares completado lo que no hayas ejecutado. Entrega diff resumido, resultados verificables, limitaciones y plan de reversión.
```
