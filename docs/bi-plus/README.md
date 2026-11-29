# Sentidiño BI+

Sección de Sentidiño BI para auditoría interna contable, financiera y operativa, diagnóstico de negocio y simulación de decisiones. No es otra aplicación: reutiliza el menú, el tema, los permisos, el catálogo, el editor de informes, el asistente y el motor existentes.

- **Especificación**: `especificacion/00` a `08`, tal como la entregó Sentidiño (25/11/2026). Los nombres de entidades y rutas que contiene son contratos lógicos; la equivalencia real está en el inventario.
- **Inventario y decisiones**: [`01-inventario.md`](01-inventario.md).
- **Diseño y pantallas**: [`02-ux.md`](02-ux.md).
- **Decisiones de arquitectura de fiscalidad y tablero**: [`05b-arquitectura.md`](05b-arquitectura.md).
- **Catálogo de controles y equivalencias de KPIs**: `packages/catalog/bi-plus/`. Lo vigila `apps/engine/tests/test_bi_plus_catalog.py`.

## Fases

Una rama y un pull request por fase, con vista previa y aprobación antes de pasar a la siguiente.

| Fase | Entrega | Estado |
| :--- | :--- | :--- |
| 01 | Inventario y contratos | Hecha |
| 02 | UX/UI: navegación, permisos, Centro de auditoría y laboratorio | Hecha |
| 03 | Auditoría contable ([03](03-auditoria.md): ejecución y hallazgos con 6 controles de integridad, 03a hecha; resultados, bancos y ajustes por cliente, 03b hecha; clientes, proveedores, caja y asignación, 03c hecha; balance, gasto anual y avisos, 03d) | En curso |
| 04 | Auditoría de negocio ([04](04-diagnostico.md): diagnóstico de negocio, 04a hecha; plan de mejora, 04b hecha; rentabilidad y cobertura de costes, 04c) | En curso |
| 05 | Fiscalidad ([05](05-fiscalidad.md): marco fiscal y control F01, 05a) | En curso |
| 06 | Escenarios (sin empresas ficticias) | Pendiente |
| 07 | Informes y Claude ([07](07-asistente.md): el asistente lee BI+, 07a) | En curso |
| 08 | Calidad, seguridad y entrega ([15](15-seguridad.md) seguridad, 08a hecha; [16](16-calidad.md) calidad, 08b hecha; [17](17-rendimiento.md) rendimiento, 08c hecha; [18](18-aceptacion-y-entrega.md) entrega, 08d hecha) | Hecha |
| TAB | Tablero para la gerencia ([09](09-tablero.md): situación de la empresa, TAB-1 hecha; mejoras y recomendaciones, TAB-2 hecha; chat experto, TAB-3 hecha) | En curso |
