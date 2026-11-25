# Sentidiño BI+ · Fase 01: inventario real y contratos

Sentidiño BI+ es una sección de Sentidiño BI, no otra aplicación. Esta fase no añade funcionalidad: localiza en el monorepo lo que la especificación (`especificacion/00` a `08`) da por existente, decide qué se reutiliza, qué se extiende y qué no se toca, y deja por escrito las decisiones que faltan antes de la fase 02.

Revisado sobre `main` en `3fbb3a9`, con la última migración en la **0029** (la 0030 está en un pull request aparte, sin relación con BI+).

## 1. Matriz de capacidades

| Capacidad | Ruta real | Contrato actual | Decisión | Riesgo | Prueba existente | Brecha para BI+ |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Shell y menú | `apps/web/src/app/(app)/layout.tsx`, `components/app-shell/*`, `lib/nav.ts` | Grupos de menú por módulo (Finanzas, CRM y ventas, Herramientas) | Extender | El menú crece en móvil | `lib/nav.test.ts`, e2e «módulos» | Grupo «Sentidiño BI+» |
| Tema | `lib/theme.ts`, `app/globals.css`, `components/charts/theme.ts` | Tres fondos (claro, cielo, oscuro) guardados en el navegador | Reutilizar | La especificación habla de dos modos: hay tres | `lib/theme.test.ts` | Ninguna |
| Gráficas | `components/charts/echart.tsx`, `dashboard/blocks.tsx`, `trend-chart.tsx`, `sparkline.tsx`, cascada en `reports/view.tsx` | ECharts 6 con tema propio; líneas, barras, cascada, anillo | Reutilizar | — | e2e del dashboard | Faltan dispersión, mapa de calor y antigüedad apilada (fase 02) |
| Tablas | `components/data-table/*` | TanStack Table 9: orden, columnas, CSV y Excel | Reutilizar | Tablas largas de evidencia | `data-table.test.ts` | Paginación en servidor para hallazgos |
| Tarjeta KPI | `components/dashboard/kpi-card.tsx` | Valor, comparación y sentido de la métrica (`sentido` del catálogo) | Extender | — | e2e | Estado del dato (parcial, sin datos, desfasado) y fórmula |
| Estados | `components/dashboard/states.tsx` | Esqueleto, error con reintento, vacío | Reutilizar | — | e2e | Estado «en ejecución» y «parcial» |
| Filtros | `dashboard/filter-bar.tsx`, `lib/filters.ts`, `lib/periods.ts`, `GET /reports/companies` | Periodo, comparación y empresa en la URL | Reutilizar | — | `filters.test.ts`, `periods.test.ts` | Corte (sincronización) y materialidad |
| Roles | `lib/roles.ts` | `sentidino_admin` > `cliente_admin` > `lector` | Reutilizar | — | `roles.test.ts` | Ninguna |
| Módulos | `lib/modules.ts`, tabla `role_modules` | Módulos `finanzas` y `crm` por rol y por usuario | Extender | — | `modules.test.ts`, e2e | Módulo nuevo para BI+ |
| Alcance de datos | `lib/scope.ts`, `lib/users.ts` | Filtro de datos por usuario: solo por comercial | Reutilizar | Un hallazgo puede citar datos fuera del alcance; no hay filtro por empresa | `scope.test.ts` | Aplicarlo a hallazgos y evidencias |
| Interfaz → motor | `lib/engine.ts`, `engine/security.py` | Solo desde el servidor, con `ENGINE_SHARED_SECRET` y `X-Tenant-Id` | Reutilizar | — | `engine.test.ts`, `test_security.py` | Ninguna |
| Catálogo | `packages/catalog/metricas.yaml` (54 métricas), `lineas.yaml`, `plantillas/` (4 sectores), `engine/metrics/catalog.py`, `lib/metrics.ts`, tabla `custom_metrics` | Métricas por líneas, hechos y fórmulas; validación en motor y web | Extender | El catálogo no lleva versión | `test_metrics*.py`, `metrics.test.ts` | Versión de catálogo y de regla |
| Consulta | `POST /query` (`engine/metrics/query.py`) | Métricas, periodo, comparación, dimensiones, filtros; importes como cadena | Reutilizar | — | `test_metrics.py` | Ninguna |
| Informes | `lib/reports/schema.ts`, `store.ts`, `components/reports/editor.tsx`; tablas `reports`, `report_versions`, `report_drafts`, `report_layouts` | Informe como JSON validado, con historial y personalización por usuario | Extender | — | `schema.test.ts`, e2e | Bloques de hallazgos y escenarios (fase 07) |
| Exportación | `lib/xlsx.ts` (exceljs), `lib/csv.ts`, impresión a PDF del navegador | Excel, CSV y PDF | Reutilizar | El PDF es impresión del navegador, no un generador | `xlsx.test.ts`, `csv.test.ts` | Marca y numeración de informe |
| Asistente | `app/api/asistente/route.ts`, `lib/assistant/{tools,run,prompt,numbers}.ts`, `lib/ai-tool-loop.ts`, `lib/ai-checks.ts` | Herramientas `consultar`, `valores_dimension`, `detalle`, `prevision`, `mostrar_grafica`; cada cifra del texto se comprueba | Extender | — | `run.test.ts`, `numbers.test.ts`, e2e | Herramientas de hallazgos y escenarios |
| Sincronización | `engine/sync/{spec,loader,runner,mart,reconcile}.py`; tablas `sync_runs`, `sync_state`, `reconciliations`; cron `/api/cron/sync` | 22 modelos de Odoo a `raw`, 18 vistas en `mart`, cuadre al céntimo por empresa y mes; trabajo por tramos con presupuesto de tiempo | Extender (modelos) / no tocar (cuadre) | Más modelos alargan la sincronización | `test_sync.py` | Extractos bancarios, impuestos, fechas de bloqueo |
| Previsión y simulador | `engine/forecast/*`, `engine/reports/projection.py`, `app/(app)/previsiones`; tabla `forecasts` | Previsión estadística, tesorería a 13 semanas, proyección de caja a 12 meses con supuestos | Extender en fase 06 | — | `test_forecast*.py` | Balance y PyG enlazados, versiones de escenario |
| Avisos | Tablas `alerts` (umbral de métrica) y `crm_alerts` (episodios con estado) | Estados pendiente, pospuesto, realizado, descartado, resuelto, con motivo | Reutilizar el patrón | — | `test_crm_alerts.py` | Ciclo de vida de hallazgo |
| Registro de accesos | `lib/audit.ts`, tabla `audit_log`, **Ajustes > Auditoría** | Quién vio o cambió qué | No tocar | **Choca de nombre con «Centro de auditoría»** | `audit-labels.test.ts` | Ver decisión D9 |
| Datos del cliente | `engine/tenant_data.py`, `lib/retention.ts` | Exportar y borrar todo lo de un cliente; plazos de conservación | Extender | Tablas nuevas olvidadas | `test_tenant_data.py` | Incluir las tablas de BI+ |
| Errores | `lib/errors.ts`, tabla `error_log` | Error con identificador `digest`, sin datos personales | Reutilizar como `correlation_id` | — | — | Ninguna |
| Pruebas | `apps/engine/tests` (pytest), `apps/web/**/*.test.ts` (vitest), `apps/web/e2e` (Playwright, Odoo simulado en `tests/e2e_server.py`) | Fixtures contables en `tests/support/ledger.py` y `crm.py` | Reutilizar | — | — | Fixtures con anomalías por control |

## 2. Contrato de contexto: equivalencias

| Contrato lógico (doc. 01) | Equivalente real | Nota |
| :--- | :--- | :--- |
| `tenant_id` | Sesión del servidor y cabecera `X-Tenant-Id` hacia el motor | Igual |
| `company_ids` | Filtro «Empresa» de las pantallas | Hoy no se puede limitar a un usuario por empresa, solo por comercial |
| `mode` REAL/DEMO | Solo REAL | Sin empresas ficticias (decisión D4) |
| `snapshot_id`, `as_of`, `synced_at` | `sync_runs.id` y `finished_at` de la última sincronización completada | `mart` se recalcula en cada sincronización: no hay copias inmutables (D1) |
| `period_start`, `period_end`, `comparison` | `desde`, `hasta`, `comparar` | Igual |
| `currency` | `tenants.currency` (EUR por defecto) y moneda de cada empresa en `res.company` | No se suman monedas distintas |
| `framework` PGC / PGC-PYMES | No existe | Ajuste por cliente (D8) |
| `timezone` | Europe/Madrid fijo en el motor | Igual |
| `catalog_version`, `rule_version` | No existen | Se añaden al ejecutar controles (fase 03) |
| Estados OK/PARTIAL/NO_DATA/NOT_APPLICABLE/ERROR/STALE | Hoy: valor `null` = «No evaluable» y bandera `evaluable` en los informes | Se adopta el vocabulario de la especificación solo en BI+ |
| Importes como cadena decimal | Ya es así en `/query` y en todos los informes | Igual |

## 3. Persistencia y operaciones

- **Tablas nuevas** (fase 03): ejecución, resultado por regla, hallazgo, evidencia, evento del hallazgo y acción. Todas con `tenant_id`, como exige `test_todas_las_tablas_de_datos_llevan_tenant_id`. El evento del hallazgo será de solo inserción, como `audit_log`.
- **Ninguna tabla nueva en esta fase.**
- **Operaciones**: el motor expone `POST` con JSON por área (`/crm/...`, `/reports/...`); la interfaz las llama con `engineFetch` desde acciones de servidor. BI+ seguirá esa convención con el prefijo `/bi-plus/`.
- **Trabajos largos**: no hay colas. La sincronización ya avanza por tramos con un presupuesto de tiempo y guarda su cursor en `sync_runs`; la ejecución de controles usará el mismo patrón (D6).

## 4. Datos disponibles para los 116 controles

Evaluación inicial, control a control, en `packages/catalog/bi-plus/controles.yaml`. Ninguno está implementado.

| Datos | Controles | Qué significa |
| :--- | ---: | :--- |
| Disponibles | 51 | Se calculan con lo que ya se copia de Odoo |
| Parciales | 38 | Solo como aproximación o revisión; la conclusión queda limitada |
| Sincronizar | 11 | Falta copiar un modelo de Odoo, siempre en solo lectura |
| Externos | 16 | Necesitan un documento que no está en Odoo |

Modelos de Odoo que faltarían, por orden de valor:

1. **`account.bank.statement.line`** (líneas de extracto importadas): B04, B05 y la base de la conciliación bancaria.
2. **`account.tax` y etiquetas fiscales**: F01 y la fase 05.
3. **Fechas de bloqueo de `res.company`**: G09.
4. **`account.asset`** (solo algunas ediciones de Odoo): P16, E01.
5. **Punto de venta** (`pos.session`, `pos.order`, `pos.payment`): C03, C04, C08 a C10; solo clientes con TPV de Odoo.

Sin extracto bancario original, B01 a B03 y B12 solo pueden dar consistencia interna de Odoo; la especificación pide marcarlos «no probado».

## 5. KPIs: diccionario frente a catálogo

Detalle en `packages/catalog/bi-plus/equivalencias.yaml`. El catálogo existente es la autoridad sobre los identificadores.

| Relación | KPIs | Ejemplos |
| :--- | ---: | :--- |
| Igual | 9 | F003 margen bruto, F025 fondo de maniobra, F048 variación de caja |
| Variante | 12 | F031 DSO usa saldo final y no medio; F050 conversión parte del flujo libre, no del operativo |
| No existe | 87 | Se crean solo cuando una fase los necesite |

Las variantes no se cambian: alterarlas cambiaría cifras que los clientes ya ven en los dashboards. Si BI+ necesita la definición del diccionario, será una métrica nueva con otro identificador.

## 6. Referencia visual y de rendimiento

Capturas de Resumen, Resultados y Tesorería en claro y oscuro, a 1440 y 390 px, con el script `apps/web/scripts/referencia-visual.mjs`. Las imágenes no se guardan en el repositorio: el script las regenera desde cualquier commit.

Tiempos de carga completa (red inactiva) en local, `pnpm start`, base de desarrollo con un año de datos de demostración; mediana de tres cargas tras iniciar sesión:

| Pantalla | Claro 1440 | Oscuro 1440 | Claro 390 | Oscuro 390 |
| :--- | ---: | ---: | ---: | ---: |
| Resumen | 1.276 ms | 1.256 ms | 953 ms | 944 ms |
| Resultados | 1.291 ms | 1.223 ms | 933 ms | 924 ms |
| Tesorería | 914 ms | 1.236 ms | 931 ms | 911 ms |

Sin errores de consola ni desbordamiento horizontal en las doce combinaciones. No es una medida de producción: sirve para detectar regresiones de BI+ en las mismas condiciones.

## 7. Registro de decisiones

| Id | Decisión | Estado |
| :--- | :--- | :--- |
| D1 | El «snapshot» es la última sincronización completada (`sync_runs`). Cada ejecución guarda su identificador; repetir sobre la misma sincronización da las mismas cifras. No se hacen copias inmutables de `mart`. | Propuesta |
| D2 | BI+ es una sección dentro de `apps/web`, no un repositorio aparte. | Decidida por Sentidiño |
| D3 | Sin librerías nuevas: ECharts, TanStack Table, Radix y Lucide cubren lo pedido. | Decidida por Sentidiño |
| D4 | Sin empresas ficticias: el modo DEMO del documento 06 queda fuera; los escenarios parten de datos reales y los datos sintéticos solo existen en las pruebas. | Decidida por Sentidiño |
| D5 | Lo que ya existe (simulador, informes, asistente) se amplía; no se duplica. El cálculo vive en el motor Python. | Decidida por Sentidiño |
| D6 | Ejecución de controles por tramos con presupuesto de tiempo, como la sincronización, sin colas nuevas. | Propuesta |
| D7 | Permisos: módulo nuevo «Sentidiño BI+» en `lib/modules.ts`, activable por rol y usuario. Dentro, el lector ve; el administrador del cliente ejecuta, revisa y gestiona acciones. | Propuesta |
| D8 | Materialidad y marco contable (PGC o PGC-PYMES) por cliente en Ajustes. Sin materialidad, la severidad sale solo por naturaleza del control. | Decidida por Sentidiño |
| D9 | «Ajustes > Auditoría» (registro de accesos) se renombra a «Registro de accesos» para no confundirlo con el centro de auditoría. | Decidida por Sentidiño |
| D10 | Copiar `account.bank.statement.line` en la fase 03; el TPV solo cuando un cliente lo use. | Decidida por Sentidiño |
| D11 | Las vistas previas comparten la base de producción: las migraciones de BI+ se aplicarían a producción al abrir el PR. Antes de la fase 03, una rama de Neon por vista previa. | Decidida por Sentidiño; falta activarla en Vercel |
| D12 | Revisor profesional de las reglas fiscales (fase 05). | Pendiente de Sentidiño |
| D13 | Los anexos maestros en `referencias/` (maestro financiero, auditor contable, CRM) no se han recibido; se trabaja con los documentos 00 a 08, que incluyen el catálogo de controles y el diccionario de KPIs. | Pendiente de Sentidiño |

## 8. Reversión

Esta fase solo añade documentación, dos ficheros YAML que nada lee en ejecución, una prueba y un script. Se revierte deshaciendo el commit; no hay migración ni cambio de comportamiento.
