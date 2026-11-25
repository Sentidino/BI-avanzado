# Calidad, seguridad, aceptación y despliegue

**Sentidiño BI+ · extensión de Sentidiño BI · especificación propuesta v1.0 · 25/11/2026**

## Contrato transversal obligatorio
Leer primero 00 y 01. Este documento especifica una extensión del monorepo existente, no otra aplicación. Reutilizar componentes, tema, tokens, shell, navegación, permisos, cliente servidor, catálogo, editor de informes, asistente y motor existentes. Los nombres de entidades y rutas de este documento son contratos lógicos propuestos: localizar equivalentes antes de crear nada. No modificar Odoo. No introducir secretos, float monetario, nuevas librerías ni servicios. Datos reales solo desde snapshot PostgreSQL; importes NUMERIC/Decimal y cadenas JSON. Toda cifra de IA procede del motor, se valida por referencia y alcance. Una rama y PR por fase, pruebas y revisión humana antes de fusionar.

## Estrategia de pruebas obligatoria
| Capa | Pruebas |
|---|---|
| Engine pytest | cálculos Decimal, signos, corte, monedas, null, cobertura, reglas, conciliación, fixtures, escenarios y golden outputs |
| Engine integración | PostgreSQL real de test, migraciones upgrade/downgrade donde seguro, FK tenant, idempotencia, consultas y snapshots |
| Web vitest | validadores zod, formateo es-ES exacto, permisos, estados de carga/error, referencias y configuración |
| Playwright | navegación, filtros, auditoría→evidencia→acción, escenario→cálculo→informe, claro/oscuro, responsive, permisos y demo |
| Catálogo | YAML válido, IDs únicos, referencias existentes, versión, compatibilidad web/motor, plantillas sin código |
| IA | cifra inventada, referencia inexistente, scope cruzado, instrucciones maliciosas en documento, cambio unidad/periodo, error SDK |
| Regresión | dashboards existentes, CRM, editor, previsiones, sincronización y cuadre al céntimo |

Pruebas unitarias positivas, negativas, de límite, missing, y de autorización para cada control. No usar el propio cálculo como único oráculo: expected fixtures calculados independientemente y revisados. Pruebas de propiedades: total de asientos publicado cuadra, balance cumple identidad, caja concilia, agregación no duplica, orden de filas no cambia resultado, misma versión/snapshot reproduce cifras. Para reglas de juicio probar candidatos legítimos y falsos positivos. No exigir cero hallazgos en una demo deliberadamente anómala.

## Matriz de seguridad
Roles existentes se extienden con permisos lógicos ver auditoría, ejecutar, revisar, gestionar acciones, ver evidencia, escenarios crear/editar/calcular/exportar, informes generar/exportar, reglas administrar. No conceder por defecto acceso a más compañías. Cada endpoint y query comprueba tenant y ámbito del usuario; tests de acceso por ID adivinado, filtros manipulados, enlaces de exportación y cache cross-tenant. Cache key incluye tenant, compañías, permisos relevantes, snapshot, modo, versión, filtros. Secretos en env Vercel, credenciales cifradas según mecanismo actual, logs sin token/IBAN completo/NIF personal/documentos. No enviar a Claude datos más allá de lo necesario. Retención y borrado según política cliente; historial de auditoría inmutable dentro de dicha política. No ejecutar SQL arbitrario, ni interpolar filtros, ni hacer fetch de URL arbitraria desde documentos (allowlist oficial para fuentes). Validar ficheros por tamaño/tipo y mecanismos existentes. Limitar abuso, concurrencia y volumen; no asumir que una base por cliente sustituye autorización.

## Rendimiento y operación
Medir baseline en fase 01 con volúmenes reales anonimizados o sintéticos representativos. Definir SLO con equipo antes de aceptar: propuesta inicial p95 carga de vistas cacheadas <=2 s y consultas de detalle <=3 s en dataset acordado; ejecución integral asíncrona solo mediante mecanismo durable existente, sin prometer duración fija. Medir p95, filas, consultas, memoria, coste IA, errores, timeouts, cache hit; prevenir N+1 y joins multiplicativos. Paginación/virtualización según componentes existentes; no cargar mayor completo al navegador. Para fallos parciales, conservar estado y permitir reintento idempotente. Logs con correlation_id, scope pseudonimizado, versión y duración; alertas operativas sin datos sensibles.

## PR y release por fase
1. Crear rama desde main actualizado; revisar dependencias y head Alembic real; no tocar 0029 aplicada.
2. Implementar detrás de flag/módulo y permisos según infraestructura actual; migraciones backward compatible cuando posible; documentar cambios de contratos y catálogo.
3. Ejecutar comandos reales de CI del repo (descubrir scripts pnpm, uv, ruff, mypy, pytest, eslint, tsc, vitest, Playwright; no inventar nombres). Guardar resultados y casos omitidos.
4. Preview Vercel para web y engine del mismo PR, entorno y base de test aislados, no producción ni datos cliente. Validar visual y funcional con responsable financiero y técnico.
5. Revisar migración, backups, compatibilidad entre versiones web/engine/catalog, seguridad, rollback y restauración. No desplegar migración destructiva sin plan específico. Fusionar solo tras revisión y checks verdes.
6. Producción por mecanismo main existente; smoke tests, monitorización y rollback conforme procedimientos reales. Desactivar flag si anomalía; no revertir esquema automáticamente si hay riesgo de pérdida. No fusionar ni desplegar por cuenta del agente sin autorización.

## Checklist de aceptación final
- [ ] Inventario real y matriz trazable aprobados; ningún duplicado de módulo o librería.
- [ ] Diseño y componentes coinciden con app en claro/oscuro, responsive y teclado.
- [ ] Catálogo de controles con estado verificable por ID, cobertura y evidencias.
- [ ] Datos contables y proyecciones cuadran; dinero exacto; sin float monetario.
- [ ] Fiscalidad fechada y validada; sin garantía legal ni fechas inventadas.
- [ ] Auditoría de negocio con causas verificables y plan de acciones sin solapamientos.
- [ ] Demos aisladas y escenarios reproducibles, supuestos explícitos, tres estados enlazados.
- [ ] Informes config JSON y exportadores existentes, cifras verificadas por motor.
- [ ] Aislamiento tenant/compañía, permisos, logs, IA segura y secretos protegidos.
- [ ] CI verde, preview revisada, migraciones y rollback documentados, no regresión.

## Entrega del agente por PR
Informe breve con fase, requisitos cumplidos, rutas reales modificadas, migraciones, cambios de catálogo, screenshots claro/oscuro, resultados exactos de comandos, casos pendientes/no ejecutados y motivo, riesgos, decisiones no autorizadas (deben quedar como propuestas), limitaciones de datos, plan rollback y enlace al PR si creado. Nunca afirmar tests verdes si no se ejecutaron.


## Prompt de implementación para el agente de código
```text
Actúa como QA lead, responsable de seguridad y release. Ejecuta pruebas y revisión integral del monorepo, verifica cada criterio de aceptación y bloquea release ante errores de precisión, aislamiento, permisos o cifras IA. No fusionar ni desplegar sin aprobación.
Antes de editar inspecciona el repositorio, enumera rutas reales, equivalentes reutilizables, contratos, riesgos y tests. Implementa solo esta fase, con migración si es imprescindible, fixtures, documentación, lint, tipos y pruebas. No declares completado lo que no hayas ejecutado. Entrega diff resumido, resultados verificables, limitaciones y plan de reversión.
```
