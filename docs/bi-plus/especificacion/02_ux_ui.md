# UX/UI: mismo diseño, mismas librerías

**Sentidiño BI+ · extensión de Sentidiño BI · especificación propuesta v1.0 · 25/11/2026**

## Contrato transversal obligatorio
Leer primero 00 y 01. Este documento especifica una extensión del monorepo existente, no otra aplicación. Reutilizar componentes, tema, tokens, shell, navegación, permisos, cliente servidor, catálogo, editor de informes, asistente y motor existentes. Los nombres de entidades y rutas de este documento son contratos lógicos propuestos: localizar equivalentes antes de crear nada. No modificar Odoo. No introducir secretos, float monetario, nuevas librerías ni servicios. Datos reales solo desde snapshot PostgreSQL; importes NUMERIC/Decimal y cadenas JSON. Toda cifra de IA procede del motor, se valida por referencia y alcance. Una rama y PR por fase, pruebas y revisión humana antes de fusionar.

## Mandato visual no negociable
La extensión debe parecer parte nativa de Sentidiño BI. Copiar patrón del shell, sidebar, header, breadcrumbs, espaciado, breakpoints, bordes, sombras, tarjetas, densidad, estados, formularios, diálogos y tipografía Geist de las pantallas reales. Reutilizar tokens semánticos Tailwind 4, Radix, CVA, tailwind-merge y Lucide React. ECharts 6 único motor, tema propio y wrapper actual; TanStack Table 9 y componentes de tabla actuales. No añadir Recharts, Chart.js, shadcn externo, Storybook, otro router ni otro sistema visual. No inventar colores corporativos. Modo claro y oscuro desde mecanismo existente; no introducir selector global alternativo.

## Navegación propuesta (validar ubicación con app real)
Añadir un grupo o entrada Auditoría y consultoría según patrón actual. Subvistas: Centro de auditoría, Hallazgos, Diagnóstico de negocio, Plan de mejora, Fiscalidad preventiva, Escenarios/Demos. Accesos contextuales desde Resultados, Tesorería, Clientes, Ventas y Compras; no clonar esos dashboards. Informes dentro del editor actual; asistente dentro de UI actual. Permiso ausente oculta acceso y servidor rechaza navegación directa. Filtros compartidos compañía, periodo, snapshot, moneda, comparativo; filtros locales preservados con navegación atrás, reset explícito. Demo con banda persistente y salida clara; no confiar únicamente en color.

| Vista | Jerarquía y componentes | Interacción |
|---|---|---|
| Centro | cabecera contexto, cobertura, controles conformes/fallidos/no evaluables, severidad, evolución, cola priorizada | filtrar dominio/estado, ejecutar/reintentar, abrir control |
| Hallazgos | tabla con regla, título, compañía, importe observado, impacto confirmado, confianza, severidad, estado, responsable, vencimiento | ordenar, buscar, filtros, paginar servidor, detalle lateral o ruta según patrón existente |
| Detalle | resumen, regla, evidencia, cronología, hipótesis alternativas, impacto, propuesta y prueba de cierre | abrir registro autorizado, asignar, revisar, descartar motivado, reejecutar |
| Diagnóstico | KPIs existentes, árbol de causas, puente EBITDA y caja, concentración, benchmark | drill-down al origen, comparar, crear acción |
| Plan | tabla/kanban solo si ya existe componente; responsable, fecha, coste, beneficio, dependencia, seguimiento | filtrar, cambiar estado autorizado, verificar resultado |
| Fiscalidad | cobertura por obligación, calendario, riesgos y normativa fechada | abrir evidencia, exportar informe, solicitar datos |
| Escenarios | selector base, supuestos, comparación, PyG/balance/caja, sensibilidad, alertas | editar, validar, calcular, duplicar versión, exportar con marca demo |

## Componentes y gráficos
KPI reutilizable con nombre, valor, unidad, comparativa válida, estado de dato, tooltip fórmula/fuente, clic al detalle; nunca verde/rojo por signo sin dirección de negocio. Waterfall de variaciones con inicio/fin y efectos calculados por motor; líneas actual/previsión con trazos distintos y fecha de corte; barras agrupadas real/presupuesto; aging apilado con tramos configurables; heatmap mensual solo con leyenda y missing separado de cero; scatter rentabilidad/riesgo con etiquetas y población; tablas de evidencia y escenarios. ECharts recibe datos ya calculados; no sumar series en frontend para mostrar dinero. Tooltip exacto y tabla alternativa accesible. Desactivar animación con prefers-reduced-motion. Evitar 3D, velocímetros decorativos y doble eje sin unidad visible. 

## Estados y diseño adaptable
Loading skeleton con geometría estable; empty sin datos distingue filtro sin resultados de falta de sincronización; partial muestra cobertura/exclusiones; stale muestra fecha última sync; error ofrece reintento y correlation_id; forbidden no revela entidad; running muestra progreso real o indeterminado; cancel solo si soportado. A 360/768/1440 px comprobar legibilidad, sidebar según comportamiento actual, columnas prioritarias y scroll interno de tablas, sin scroll horizontal global. Teclado, focus visible, etiquetas ARIA, contraste WCAG 2.2 AA como objetivo, no color único. Formato es-ES, moneda explícita, negativos legibles, fechas coherentes. 

## Laboratorio de diseño sin otra app
Usar mecanismo de previews/fixtures existente, o ruta de desarrollo protegida por feature flag solo si no hay equivalente. Mostrar variantes A/B de tarjeta, tabla, navegación y gráfico usando mismos tokens y componentes; selector claro/oscuro actual. No almacenar configuraciones de prueba en preferencias reales; no exponer route dev en producción. Capturas de referencia y comparación antes/después en preview PR. Criterios: un usuario identifica problema, evidencia y siguiente acción sin buscar en varios módulos; ninguna regresión visual de pantallas existentes.


## Prompt de implementación para el agente de código
```text
Actúa como diseñador UX financiero y frontend senior. Inspecciona primero el sistema visual real. Construye prototipos navegables con fixtures autorizados, reutilizando componentes y tema ECharts. Documenta qué se reutilizó, variantes, estados y accesibilidad. No diseñes otra marca ni otro dashboard general.
Antes de editar inspecciona el repositorio, enumera rutas reales, equivalentes reutilizables, contratos, riesgos y tests. Implementa solo esta fase, con migración si es imprescindible, fixtures, documentación, lint, tipos y pruebas. No declares completado lo que no hayas ejecutado. Entrega diff resumido, resultados verificables, limitaciones y plan de reversión.
```
