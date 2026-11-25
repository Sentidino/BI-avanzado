# Fase 03a: ejecución de controles y hallazgos

Primera parte de la auditoría contable de Sentidiño BI+. Reutiliza el motor, la base de datos, los permisos y los componentes actuales; no añade librerías.

## Qué hace

- **Ejecutar la revisión** (botón en el Centro de auditoría, solo `cliente_admin`): `POST /bi-plus/ejecuciones` corre los controles implementados sobre la última sincronización completada. Sin sincronización, el motor responde 409 y la interfaz lo explica.
- **Idempotente.** La clave de una ejecución junta sincronización, versión del catálogo, versión de las reglas y día. Repetirla el mismo día sin datos nuevos devuelve la misma ejecución, sin duplicar nada.
- **Resultado por regla**, con población elegible, casos evaluados y excepciones: `conforme` solo si se evaluó toda la población (y no es cero); `incidencia` si alguna excepción es un fallo; `revision` si todas son de juicio; `no_probado` si no hubo cobertura o el último cuadre con Odoo tiene diferencias; `no_aplica` si no hay población. Un control sin implementar figura como «No disponible todavía», nunca como conforme.
- **Hallazgos** con huella estable (regla, empresa y tipo). Se actualizan en cada ejecución en lugar de duplicarse. Cada uno guarda hechos, explicaciones alternativas, evidencia (registro de Odoo, fecha, importe), impacto por estado financiero, propuesta y prueba de cierre. Los importes son `NUMERIC`/`Decimal` y viajan como cadena.
- **Ciclo de vida**: abierto → en revisión → confirmado | descartado; confirmado → acción pendiente → pendiente de verificación → cerrado | acción pendiente. Descartado y cerrado se pueden reabrir.
  - Descartar exige un motivo de al menos 10 letras. Cerrar exige lo mismo salvo que la última ejecución que probó la regla ya no lo detecte.
  - Un cerrado que reaparece se reabre solo; un descartado se reabre solo si cambian los casos (huella de la evidencia).
  - Un hallazgo que desaparece **no** se da por resuelto: la pantalla dice que no ha vuelto a salir y una persona lo cierra con evidencia.
  - Bloqueo optimista: cada cambio lleva la `revision` leída; si alguien lo cambió antes, 409.
- **Cronología inmutable** (`audit_finding_events`): un disparador impide los UPDATE. El borrado queda para la eliminación completa de los datos del cliente.
- Nada se escribe en Odoo. La propuesta de cada hallazgo es un texto para quien lo revisa.

## Controles implementados

| Control | Qué comprueba |
| :--- | :--- |
| G01 | Cada asiento publicado suma cero (tolerancia de medio céntimo; la diferencia se muestra firmada). |
| G03 | Apuntes sin asiento, cuenta o diario accesible. |
| G04 | Cada mes del último cuadre con Odoo (fase 03 de la app) coincide al céntimo; los meses con diferencia son hallazgo. Las reglas que dependen del cuadre no concluyen mientras haya diferencias. |
| G07 | Cuentas con apuntes publicados sin línea de informe asignada. |
| G11 | Reversiones publicadas cuyo asiento original no está en la copia, o que tienen más de una reversión publicada. |
| G14 | Asientos publicados con fecha posterior al día de la ejecución. |

Las reglas viven en `apps/engine/engine/bi_plus/rules.py`; `packages/catalog/bi-plus/controles.yaml` marca como `implementado` exactamente esas seis, y `tests/test_bi_plus_catalog.py` vigila que coincidan.

## Tablas (migración 0031)

`audit_runs`, `audit_rule_results`, `audit_findings`, `audit_evidence`, `audit_finding_events`. Todas llevan `tenant_id` y entran en la exportación y el borrado de datos del cliente.

## Endpoints del motor

`POST /bi-plus/ejecuciones`, `GET /bi-plus/ejecuciones/ultima`, `GET /bi-plus/hallazgos` (filtros `estado`, `severidad`, `regla`, `orden`, paginación), `GET /bi-plus/hallazgos/{id}`, `POST /bi-plus/hallazgos/{id}/estado`.

## Interfaz

- **Centro de auditoría**: cobertura real de la última revisión, botón «Ejecutar revisión», estado y detalle de cada control en el catálogo.
- **Hallazgos**: lista filtrable (por defecto, los pendientes), ordenada por gravedad, y ficha por hallazgo con evidencia, impacto, cronología y formulario de cambio de estado.
- Cada ejecución y cada cambio de estado quedan en «Registro de accesos».

## Verificado

Pruebas del motor con un libro cuadrado y un descuadre de 100,01 contra 100,00 (diferencia 0,01), idempotencia, inmutabilidad de la cronología, reapertura, motivos obligatorios, conflicto de revisión, aislamiento por cliente y los endpoints; pruebas de esquemas y de la ficha en la web; recorrido e2e (ejecutar, repetir y abrir Hallazgos).

## Siguiente

03b: pérdidas y ganancias, bancos (con copia de `account.bank.statement.line`), caja, clientes y proveedores, y los ajustes de materialidad y marco contable por cliente.
