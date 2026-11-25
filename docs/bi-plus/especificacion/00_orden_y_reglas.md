# Guía de ejecución y alcance

**Sentidiño BI+ · extensión de Sentidiño BI · especificación propuesta v1.0 · 25/11/2026**

## Contrato transversal obligatorio
Leer primero 00 y 01. Este documento especifica una extensión del monorepo existente, no otra aplicación. Reutilizar componentes, tema, tokens, shell, navegación, permisos, cliente servidor, catálogo, editor de informes, asistente y motor existentes. Los nombres de entidades y rutas de este documento son contratos lógicos propuestos: localizar equivalentes antes de crear nada. No modificar Odoo. No introducir secretos, float monetario, nuevas librerías ni servicios. Datos reales solo desde snapshot PostgreSQL; importes NUMERIC/Decimal y cadenas JSON. Toda cifra de IA procede del motor, se valida por referencia y alcance. Una rama y PR por fase, pruebas y revisión humana antes de fusionar.

## Objetivo y alcance
Convertir la app existente en un instrumento de auditoría interna contable, financiera y operativa, diagnóstico empresarial y simulación de decisiones. No construir otro BI, no duplicar CRM, dashboards, previsión, editor de informes, exportadores ni asistente. No emitir opinión legal de auditoría ni certificar cumplimiento tributario. La extensión tendrá permisos propios integrados en el sistema existente.

| Orden | Entrega | Dependencia | Resultado verificable |
|---|---|---|---|
| 01 | Inventario y contratos | ninguna | mapa real y decisión de reutilización |
| 02 | UX/UI | 01 | prototipos y componentes visuales compatibles |
| 03 | Auditoría contable | 01–02 | reglas y cola de hallazgos |
| 04 | Auditoría de negocio | 03 | diagnóstico causal y plan de mejora |
| 05 | Fiscalidad | 03 | riesgos preventivos y referencias fechadas |
| 06 | Escenarios y demos | 01–04 | proyecciones reconciliadas y aisladas |
| 07 | Informes y Claude | 03–06 | plantillas y textos verificables |
| 08 | Calidad, seguridad y entrega | todas | pruebas integrales y release |

Ejecutar secuencialmente; cada fase en una rama nueva desde main actualizado, un PR, preview Vercel y aprobación. No ejecutar todos los prompts de golpe. En cada fase inventariar cambios, dependencias, cobertura, pendientes y decisiones. Los anexos maestros preservan las especificaciones F001… y G/P/B/C/R/A/F/E/T y los prompts originales; no renumerarlos. El catálogo de código existente es autoridad sobre IDs efectivos, crear tabla de equivalencias si difieren. Los maestros son base funcional, la arquitectura del usuario prevalece sobre cualquier conflicto. 

## Definición de éxito
- Contabilidad: cobertura explícita, conciliación al céntimo, evidencia por hallazgo y cierre verificable.
- Negocio: cuantificación determinista de causas y acciones sin doble contabilización; separar caja, resultado y riesgo.
- Demos: escenarios reproducibles, supuestos editables, tres estados financieros enlazados, ningún dato de demo en real.
- UX: apariencia indistinguible del producto actual; estados y accesibilidad probados, no nueva identidad.
- IA: cero cifras sin referencia verificable; cuando falta dato, declarar no evaluable.

## Fuentes internas
Anexos íntegros en `referencias/`: maestro financiero, auditor contable y CRM. No asumir que todos los KPIs o controles están implementados. Los documentos 01–08 son una propuesta de implementación, no constatación del código. No se ha inspeccionado el monorepo ni comprobado versiones instaladas. Los supuestos de demos no son datos de clientes ni asesoramiento fiscal.


## Prompt de implementación para el agente de código
```text
Actúa como arquitecto responsable del producto existente. Lee todos los documentos y anexos. Crea un plan de fases con matriz de trazabilidad requisito→componente existente→cambio→test. No inicies desarrollo hasta resolver incompatibilidades de arquitectura y registrar decisiones de alcance.
Antes de editar inspecciona el repositorio, enumera rutas reales, equivalentes reutilizables, contratos, riesgos y tests. Implementa solo esta fase, con migración si es imprescindible, fixtures, documentación, lint, tipos y pruebas. No declares completado lo que no hayas ejecutado. Entrega diff resumido, resultados verificables, limitaciones y plan de reversión.
```
