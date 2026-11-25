# Arquitectura, inventario y contratos

**Sentidiño BI+ · extensión de Sentidiño BI · especificación propuesta v1.0 · 25/11/2026**

## Contrato transversal obligatorio
Leer primero 00 y 01. Este documento especifica una extensión del monorepo existente, no otra aplicación. Reutilizar componentes, tema, tokens, shell, navegación, permisos, cliente servidor, catálogo, editor de informes, asistente y motor existentes. Los nombres de entidades y rutas de este documento son contratos lógicos propuestos: localizar equivalentes antes de crear nada. No modificar Odoo. No introducir secretos, float monetario, nuevas librerías ni servicios. Datos reales solo desde snapshot PostgreSQL; importes NUMERIC/Decimal y cadenas JSON. Toda cifra de IA procede del motor, se valida por referencia y alcance. Una rama y PR por fase, pruebas y revisión humana antes de fusionar.

## Arquitectura invariable
Monorepo pnpm, Node 22; apps/web Next.js 16 App Router, React 19, TS estricto; apps/engine Python 3.12, FastAPI, Pydantic 2, SQLAlchemy 2, psycopg 3, Alembic (última comunicada 0029, verificar head), uv; packages/catalog YAML compartido. Neon PostgreSQL raw/mart (estrella y vistas materializadas) y tablas propias; tenant_id obligatorio; una base/despliegue por cliente. Odoo JSON-RPC/JSON-2 vía httpx solo lectura; cryptography para credenciales. pandas/numpy/statsmodels para estadística sin convertir dinero en float para cálculo oficial. UI server→motor, jamás navegador→motor. pg servidor, Auth.js 5/bcryptjs, zod 4, exceljs, @anthropic-ai/sdk con modelo env. Tailwind 4, Radix, CVA, tailwind-merge, Lucide, Geist, ECharts 6, TanStack Table 9. Ruff/mypy/pytest; eslint/tsc/vitest/Playwright. Dos proyectos Vercel, preview PR, producción main, CI GitHub Actions. Verificar lockfiles en vez de instalar versiones declaradas a ciegas.

## Inventario obligatorio de fase 01
Buscar rutas y layouts, tokens CSS y tema ECharts, wrappers de tabla/gráfico, filtros y selector compañía, permisos, consultas servidor, catálogo YAML y validadores, editor de informes, herramientas Claude y verificador, sincronización y snapshot, modelos SQL y migraciones, tests y fixtures. Entregar matriz de capacidades con ruta real, owner, contrato actual, reutilizar/extender/no tocar, riesgo, prueba existente y brecha. Capturar baseline visual de Resumen/Resultados/Tesorería en claro/oscuro y baseline de latencia. No crear tablas ni endpoints hasta conocer sus equivalentes.

## Contrato de contexto lógico
`tenant_id` derivado de sesión servidor; `company_ids` autorizados; `mode` REAL/DEMO; `snapshot_id`, `as_of`, `synced_at`, `period_start`, `period_end`, `comparison`, `currency`, `framework`, `timezone`, `filters`, `catalog_version`, `rule_version`. Fechas ISO; zona Europe/Madrid por defecto configurable, fecha contable no convertir como timestamp. Moneda funcional por compañía; no sumar divisas ni consolidar sin eliminaciones. Asientos publicados para real; borradores solo previsión identificada. Contexto inmutable por ejecución.

```json
{"metric_id":"F007","value":"684000.00","unit":"EUR","status":"OK","scope_ref":"scope-demo-01","calculation_ref":"calc-demo-01","evidence_refs":["ev-demo-01"],"coverage":{"eligible":100,"evaluated":100,"excluded":0},"method_version":"1","limitations":[]}
```
Estados OK/PARTIAL/NO_DATA/NOT_APPLICABLE/ERROR/STALE; value null si no evaluable; denominador cero null; recuentos enteros; porcentaje Decimal cadena. Importes formato decimal canónico sin separador miles ni exponente; precisión según moneda y cálculo, redondeo al presentar/contabilizar según política. En gráfico solo coordenadas visuales no autoritativas; tooltip, tabla, exportación y verificaciones usan cadenas exactas. Si la regla de dinero impide convertir a coordenadas, usar escala visual adimensional calculada en motor y etiquetas exactas. No hacer aritmética monetaria JS.

## Persistencia lógica propuesta
Reutilizar tablas existentes si equivalentes. Entidades: audit_run (scope, snapshot, versiones, estado, timestamps); audit_rule_result (run, regla, población, cobertura, estado); finding (fingerprint estable por regla/compañía/objeto, severidad, confianza, ciclo); evidence (source, model, record_id, fecha, hash, permiso); finding_event (actor, estado anterior/nuevo, motivo); action (owner, plazo, impacto, cierre); scenario/version (base, supuestos, estado, parent); scenario_result (version, periodo, métricas, hash); report_run (config versionada, scope, references, salida). Todas tenant_id, constraints y FK que impidan relaciones cruzadas; índices por tenant/compañía/snapshot y claves de idempotencia. No almacenar documentos sensibles sin política de retención. Migración siguiente head real, transacción/rollback probado, nunca editar migraciones aplicadas. 

## Operaciones lógicas servidor
Listar controles y cobertura; iniciar ejecución idempotente; consultar progreso y resultados paginados; obtener evidencia autorizada; registrar revisión/acción; reejecutar control; crear/versionar/calcular escenario; comparar versiones; generar informe mediante editor existente. Adoptar convenciones de endpoints reales. 400/422 validación, 401 sesión, 403 permiso, 404 objeto no visible según política, 409 conflicto de versión, 429 límite, 503 indisponibilidad. Errores con código, mensaje español y correlation_id, sin secretos. Consultas parametrizadas, ordenación allowlist, límites y paginación existentes. Autorización en cada acceso, no solo menú. Idempotencia por contexto+versión+parámetros; concurrencia con optimistic locking. Para trabajos largos reutilizar mecanismo actual, no crear colas sin aprobación; evitar dependencia de procesos vivos tras respuesta serverless.

## Catálogo
Cada métrica: ID estable, versión, nombre, unidad, fórmula determinista, grano, filtros, dimensiones, fuentes, requisitos de disponibilidad, comportamiento null, comparación válida, dirección deseable contextual, evidencia y tests. Cada control: ID, versión, categoría, población, exclusiones, predicado, tolerancia, cobertura mínima, naturaleza objetiva/juicio, severidad y prompt. Plantillas YAML solo metadatos/configuración, no código ejecutable. Validación compartida y prueba de paridad motor/web.


## Prompt de implementación para el agente de código
```text
Inspecciona monorepo y genera mapa de reutilización. Define adaptaciones a contratos actuales sin romper consumidores. Crea únicamente infraestructura imprescindible, prueba dinero exacto, aislamiento tenant y permisos servidor, versionado y compatibilidad de catálogo.
Antes de editar inspecciona el repositorio, enumera rutas reales, equivalentes reutilizables, contratos, riesgos y tests. Implementa solo esta fase, con migración si es imprescindible, fixtures, documentación, lint, tipos y pruebas. No declares completado lo que no hayas ejecutado. Entrega diff resumido, resultados verificables, limitaciones y plan de reversión.
```

## Anexo funcional: convenciones y diccionario maestro de métricas

## 3. Convenciones contables y temporales

- Contabilidad por devengo: utilizar asientos publicados, fecha contable, compañía y moneda funcional. Los borradores aparecen solo en una vista de previsión. Pedidos no son ingresos, facturas no son cobros y compras no son coste de ventas.
- Balance: saldos acumulados hasta la fecha de corte, incluidos saldos iniciales. PyG: movimientos del intervalo; gestionar cierre y traspaso del resultado sin duplicarlo. Balance debe cumplir activo = pasivo + patrimonio neto.
- Ingresos con signo positivo a partir de haber menos debe; gastos positivos para cálculos a partir de debe menos haber. Usar clasificación semántica validada, no únicamente prefijos de cuenta. Abonos y devoluciones conservan su efecto económico.
- Importes de ventas/costes sin IVA recuperable; saldos de clientes/proveedores normalmente incluyen impuestos. En ratios de días, numerador y denominador deben tener base fiscal homogénea.
- Comparativas: mes, trimestre, ejercicio, YTD a fecha equivalente, últimos 12 meses (LTM), presupuesto, período anterior y mismo período previo. Separar cerrado, provisional y previsto. No comparar mes parcial con mes completo sin advertencia.
- Saldos medios: preferir promedio diario/mensual cuando exista; alternativa (inicio + cierre)/2 con etiqueta. D = días reales del intervalo. No anualizar períodos estacionales sin explicarlo.
- Divisiones por cero: null, no infinito ni cero ficticio. Con denominador negativo, mostrar importes y marcar ratio no interpretable cuando corresponda. Variaciones con base negativa requieren explicación, no porcentajes engañosos.
- Consolidación: no equivale a sumar empresas. Definir perímetro, moneda de presentación, conversión, eliminaciones intragrupo (saldos, operaciones y resultados no realizados), participaciones y diferencias; sin eliminaciones etiquetar agregado no consolidado. No presentar consolidación fiscal como equivalente a la contable.

## 4. Diccionario de KPIs

Cada fila define un KPI de negocio. Implementar con ID estable, fórmula versionada, unidad, fuente, filtros, disponibilidad, dirección deseable (contextual), frecuencia, owner, objetivo configurable, benchmark, calidad y drill-down. Las fórmulas son convenciones de gestión propuestas, no definiciones legales universales. Validar contra el PGC, políticas internas y metodología del benchmark.

Abreviaturas: V = ingresos netos ordinarios; CV = coste de ventas; MC = margen de contribución; AC/PC = activo/pasivo corriente; PN = patrimonio neto; EBIT = resultado operativo según mapeo; D&A = amortización y depreciación; CFO = flujo de caja operativo; CAPEX = inversión pagada en inmovilizado; DF = deuda financiera; NOF = necesidades operativas de fondos; FTE = equivalentes a jornada completa; LTM = últimos doce meses. Todos los porcentajes se multiplican por 100.

### 4. Rentabilidad y resultados

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F001 | Ventas netas: ingresos ordinarios menos devoluciones y descuentos reconocidos | € | PyG; no incluir IVA ni pedidos |
| F002 | Crecimiento ventas: (V actual / V comparable - 1) × 100 | % | Base positiva y período equivalente |
| F003 | Margen bruto: V - CV | € | CV reconciliado con inventario y contabilidad |
| F004 | Margen bruto %: margen bruto / V × 100 | % | Por producto, cliente, canal |
| F005 | Margen contribución: V - costes variables atribuibles | € | Clasificación variable validada |
| F006 | Tasa contribución: MC / V × 100 | % | Mezcla de ventas relevante |
| F007 | EBITDA: EBIT + D&A operativas | € | Puente a PyG; no sumar deterioros sin justificar |
| F008 | Margen EBITDA: EBITDA / V × 100 | % | No es flujo de caja |
| F009 | EBITDA ajustado: EBITDA + ajustes documentados con signo | € | Separar recurrente y no recurrente; reconciliar |
| F010 | EBIT: ingresos operativos - gastos operativos | € | Mapeo consistente con resultado explotación |
| F011 | Margen EBIT: EBIT / V × 100 | % | Incluye amortizaciones |
| F012 | Resultado antes impuestos: resultado contable antes del impuesto sobre beneficios | € | PyG |
| F013 | Resultado neto: resultado después de impuesto sobre beneficios | € | PyG |
| F014 | Margen neto: resultado neto / V × 100 | % | Resultado final |
| F015 | ROA: resultado neto LTM / activo medio × 100 | % | Declarar variante; no mezclar con ROA operativo |
| F016 | ROE: resultado neto LTM / PN medio × 100 | % | PN positivo; alertar apalancamiento |
| F017 | ROIC: NOPAT LTM / capital invertido medio × 100 | % | NOPAT = EBIT × (1 - tasa fiscal normalizada); capital invertido operativo definido |
| F018 | ROCE: EBIT LTM / capital empleado medio × 100 | % | Capital empleado = activo - pasivo corriente, variante declarada |
| F019 | Rotación activo: V LTM / activo medio | veces | Eficiencia de activos |
| F020 | EVA: NOPAT - WACC × capital invertido medio | € | WACC con hipótesis explícitas |
| F021 | DuPont: margen neto × rotación activo × activo medio / PN medio | ratio | Descomposición ROE con períodos homogéneos |
| F022 | Punto equilibrio: costes fijos / tasa contribución decimal | € | Mix y costes estables; tasa positiva |
| F023 | Margen seguridad: (V - ventas equilibrio) / V × 100 | % | Riesgo operativo |
| F024 | Apalancamiento operativo: MC / EBIT | veces | EBIT positivo; sensibilidad local |

### 4. Liquidez y circulante

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F025 | Fondo maniobra: AC - PC | € | Balance a fecha corte |
| F026 | Liquidez corriente: AC / PC | veces | Contextualizar calidad de existencias y cobros |
| F027 | Prueba ácida: (AC - existencias - anticipos no líquidos) / PC | veces | Definición explícita |
| F028 | Ratio caja: efectivo y equivalentes disponibles / PC | veces | Excluir efectivo restringido |
| F029 | NOF: existencias + deudores operativos - acreedores operativos | € | Excluir deuda financiera y efectivo; política de impuestos explícita |
| F030 | Exceso fondo maniobra: fondo maniobra - NOF | € | Interpretar según clasificación |
| F031 | DSO: saldo medio clientes comerciales / ventas a crédito homogéneas × D | días | Crédito e IVA consistentes; aproximación si faltan datos |
| F032 | DPO: saldo medio proveedores comerciales / compras a crédito homogéneas × D | días | No sustituir compras por CV sin etiqueta |
| F033 | DIO: inventario medio / CV × D | días | Valuación de inventario compatible |
| F034 | Ciclo caja: DSO + DIO - DPO | días | Mismo período y perímetro |
| F035 | Rotación inventario: CV / inventario medio | veces | Usar período declarado |
| F036 | Clientes vencidos: saldo residual comercial con vencimiento anterior al corte | € | Reconstruir conciliaciones históricas |
| F037 | Morosidad: saldo clientes vencido / saldo comercial pendiente × 100 | % | No equivale a impago definitivo |
| F038 | Vencido >90 días: residual de facturas vencidas más de 90 días | € | Aging histórico |
| F039 | Cobertura deterioro: corrección valorativa clientes / exposición deteriorada definida × 100 | % | No usar saldo total sin avisar |
| F040 | Concentración cobros: saldo top 5 clientes / saldo total clientes × 100 | % | Excluir saldos acreedores o mostrar aparte |
| F041 | Inventario lento: valor stock sin movimiento según umbral / inventario total × 100 | % | Umbral por familia, no legal |
| F042 | Capital liberable por DSO: ventas crédito diarias × reducción DSO objetivo | € | Escenario, no cobro garantizado |
| F043 | Capital liberable por DIO: CV diario × reducción DIO objetivo | € | Escenario, proteger servicio |

### 4. Tesorería

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F044 | Caja disponible: bancos y caja utilizables conciliados | € | Mostrar no conciliado y restringido aparte |
| F045 | CFO: cobros operativos - pagos operativos | € | Clasificar movimientos reales sin duplicar traspasos |
| F046 | CFI: entradas inversión - salidas inversión | € | Clasificación consistente con marco aplicable |
| F047 | CFF: entradas financiación - salidas financiación | € | Separar principal, intereses según política |
| F048 | Variación caja: CFO + CFI + CFF + efecto tipo cambio | € | Conciliar saldo apertura y cierre |
| F049 | Flujo libre: CFO - CAPEX pagado | € | Convención de gestión; no FCFF de valoración automáticamente |
| F050 | Conversión caja: CFO / EBITDA × 100 | % | Período homogéneo, EBITDA positivo |
| F051 | Burn rate neto: salidas caja - entradas caja por mes | €/mes | Excluir financiación para burn operativo si se define así |
| F052 | Runway: caja disponible / burn mensual positivo | meses | Escenario con variabilidad y vencimientos |
| F053 | Cobertura pagos 30d: caja disponible / pagos previstos 30d | veces | Distinguir comprometido y estimado |
| F054 | Caja mínima proyectada: mínimo saldo diario/semanal simulado | € | Horizonte 13 semanas |
| F055 | Brecha financiación: máximo(0, caja mínima objetivo - caja mínima proyectada) | € | Antes de nuevas líneas no confirmadas |
| F056 | Disponibilidad líneas: límites comprometidos utilizables - dispuesto | € | Fuente contractual |
| F057 | Error previsión caja: media error absoluto de saldo previsto vs real | € | Backtesting por horizonte |

### 4. Solvencia y deuda

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F058 | Deuda bruta: principal financiero corto y largo plazo según perímetro | € | Mostrar arrendamientos incluidos/excluidos |
| F059 | Deuda neta: DF - efectivo disponible definido | € | No descontar caja restringida |
| F060 | Deuda neta / EBITDA LTM | veces | No interpretable EBITDA no positivo |
| F061 | Deuda / PN: DF / PN | veces | PN positivo |
| F062 | Endeudamiento total: pasivo total / activo × 100 | % | Pasivo excluye PN |
| F063 | Autonomía financiera: PN / activo × 100 | % | Balance |
| F064 | Cobertura intereses: EBIT / gasto financiero por intereses | veces | Excluir otros gastos financieros |
| F065 | DSCR: caja disponible servicio deuda / (principal + intereses exigibles) | veces | CFADS según contrato; no asumir EBITDA |
| F066 | Coste deuda: intereses devengados LTM / deuda media × 100 | % | No confundir con TAE |
| F067 | Deuda corto plazo: DF corriente / DF total × 100 | % | Perfil vencimientos |
| F068 | Holgura covenant: diferencia respecto límite contractual en dirección favorable | unidad pacto | Contrato, fecha test, definiciones |

### 4. Control presupuesto

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F069 | Desviación ventas: V real - V presupuesto | € | Mismo perímetro y versión aprobada |
| F070 | Desviación costes: coste presupuesto - coste real | € | Positivo favorable; explicar convención |
| F071 | Desviación EBITDA: EBITDA real - EBITDA presupuesto | € | Puente por partidas |
| F072 | Cumplimiento objetivo: real / objetivo × 100 | % | Para métricas donde mayor es mejor y objetivo positivo |
| F073 | Forecast cierre: real YTD + previsión meses restantes | € | Separar real y estimado |
| F074 | WAPE: suma abs(real - forecast) / suma abs(real) × 100 | % | Forecast congelado previo al resultado |
| F075 | Sesgo forecast: suma(forecast - real) / suma abs(real) × 100 | % | Positivo sobreestimación |
| F076 | Coste comprometido: pedidos compra abiertos pendientes de reconocer | € | No sumar duplicados con facturas recibidas |

### 4. Clientes y ventas

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F077 | Ticket medio: ventas netas / pedidos válidos comparables | € | Misma población; alternativa por factura |
| F078 | Concentración top 10: V diez mayores clientes / V total × 100 | % | Clientes agrupados por grupo económico si validado |
| F079 | Margen cliente: ingresos - costes directos - coste servir atribuible | € | Mostrar asignaciones y cobertura |
| F080 | Ventas recurrentes: ingresos recurrentes identificados / V × 100 | % | No inferir recurrencia por repetición aislada |
| F081 | Tasa devoluciones: valor devoluciones / ventas brutas × 100 | % | Excluir descuentos no devolución |
| F082 | Descuento efectivo: (valor tarifa - venta neta comparable) / valor tarifa × 100 | % | Requiere tarifa histórica |
| F083 | Coste servir: logística + soporte + gestión directa atribuible | € | Driver causal, no reparto arbitrario |

### 4. Personal y eficiencia

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F084 | Ventas por FTE: V / FTE medio | €/FTE | No usar número empleados como equivalente |
| F085 | Valor añadido por FTE: valor añadido / FTE medio | €/FTE | VA = producción - consumos externos según definición |
| F086 | Coste laboral sobre ventas: coste laboral completo / V × 100 | % | Incluye cargas empresa y conceptos definidos |
| F087 | Coste hora productiva: coste laboral atribuible / horas productivas | €/h | Separar presencia, productivas y facturables |
| F088 | Utilización: horas productivas / horas disponibles × 100 | % | Calendario, ausencias y política |
| F089 | Facturabilidad: horas facturables / horas disponibles × 100 | % | Servicios; distinguir facturadas |
| F090 | EBITDA por FTE: EBITDA / FTE medio | €/FTE | Período declarado |

### 4. Proyectos e industria

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F091 | Margen proyecto real: ingreso reconocido - costes imputados | € | No usar facturación como devengo sin validar |
| F092 | EAC coste: coste real + coste pendiente estimado | € | Forecast de finalización |
| F093 | Margen final previsto: ingreso contractual recuperable previsto - EAC | € | Cambios aprobados y riesgos |
| F094 | CPI: valor ganado / coste real | ratio | Solo con sistema earned value válido |
| F095 | SPI: valor ganado / valor planificado | ratio | No sustituye avance físico |
| F096 | Coste unitario fabricación: coste producción atribuible / unidades conformes | €/ud | Reparto indirectos y capacidad normal |
| F097 | Desviación coste fabricación: coste real - estándar para producción comparable | € | Separar materiales, mano obra, overhead |
| F098 | Merma: cantidad pérdida / cantidad entrada comparable × 100 | % | Unidad homogénea |
| F099 | Coste no calidad: reprocesos + desperdicio + garantías atribuibles | € | Evitar doble imputación |
| F100 | Rentabilidad SKU: margen atribuible SKU / ventas netas SKU × 100 | % | Identificar nivel de margen |

### 4. Fiscal y control

| ID | Indicador y cálculo | Unidad | Fuente / condición |
|---|---|---|---|
| F101 | Tipo efectivo contable: gasto impuesto beneficios / resultado antes impuestos × 100 | % | Base positiva; no equivale tipo legal |
| F102 | Tipo efectivo corriente: impuesto corriente / resultado antes impuestos × 100 | % | Separar diferido |
| F103 | IVA neto contable: IVA repercutido - IVA soportado deducible ± ajustes | € | No sustituye declaración; conciliar casillas |
| F104 | Brecha fiscal: importe calculado según reglas aplicables - importe declarado | € | Solo si declaración disponible y homologada |
| F105 | Cobertura conciliación: importe bancario conciliado / importe conciliable × 100 | % | Medir valores absolutos y excluir no aplicables |
| F106 | Asientos manuales: número manuales / número asientos publicados × 100 | % | Origen validado, no implica fraude |
| F107 | Partidas sin analítica: costes sujetos a analítica sin asignación / costes sujetos × 100 | % | Política por cuenta |
| F108 | Diferencia submayor: saldo contable - saldo auxiliar a corte | € | Clientes, proveedores, activos, inventario |
