# Fase 03: auditoría contable (03a ejecución y hallazgos · 03b resultados y bancos)

Primera parte de la auditoría contable de Sentidiño BI+. Reutiliza el motor, la base de datos, los permisos y los componentes actuales; no añade librerías.

## Qué hace

- **Ejecutar la revisión** (botón en el Centro de auditoría, solo `cliente_admin`): `POST /bi-plus/ejecuciones` corre los controles implementados sobre la última sincronización completada. Sin sincronización, el motor responde 409 y la interfaz lo explica.
- **Idempotente.** La clave de una ejecución junta sincronización, versión del catálogo, versión de las reglas, día y una huella de la configuración (ajustes de auditoría, plan de cuentas, ajustes y reglas fiscales). Repetirla el mismo día sin datos ni ajustes nuevos devuelve la misma ejecución, sin duplicar nada; si cambia un ajuste, es una ejecución nueva.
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

# 03b: resultados, bancos y ajustes por cliente

## Qué añade

- **Copia de `account.bank.statement.line`** (solo lectura, migración 0032): fecha, importe, referencia del banco, diario, asiento, extracto, identificador de importación y si está conciliado. No se copia el titular ni la cuenta de la contraparte.
- **Ajustes por cliente** (Ajustes > Auditoría contable, `cliente_admin`): **materialidad** (importe mínimo de un hallazgo; 0 = solo se ignora lo inferior a medio céntimo) y **marco contable** (PGC, PGC pymes o NIIF). Importes `NUMERIC`, como cadena en JSON. Cada cambio queda en el registro de accesos y se aplica desde la siguiente revisión.
- **Seis controles nuevos** (en `rules_pb.py`), todos con la materialidad del cliente:

| Control | Qué comprueba | Resultado típico |
| :--- | :--- | :--- |
| P01 | Cuentas de ventas (tipo «Ingreso» o código 70) con apuntes que no están en la línea de ingresos. | En revisión |
| P02 | Ingresos con saldo neto deudor o gastos con saldo neto acreedor en 12 meses (se excluye la variación de existencias, 61 y 71). | En revisión |
| P20 | Ventas de 12 meses que suben más de un 5 % y resultado que baja por encima de la materialidad. Exige 24 meses de historia: sin ella, «No probado». | En revisión |
| B04 | Mismo diario e identificador de importación repetido: extracto importado dos veces. | Incidencia |
| B05 | Mismo diario, importe igual, fechas a menos de 3 días y misma referencia normalizada con distinto identificador. | En revisión |
| B18 | Cuentas de caja y bancos con saldo contable negativo a hoy. | En revisión |

- B04 y B05 dicen «No probado» mientras no haya apuntes de extracto copiados (modelo sin sincronizar o sin permiso de lectura). P01, P02, P20 y B18 no concluyen si el último cuadre con Odoo tiene diferencias.
- 12 controles implementados de 116. El resto sigue como «No disponible todavía».

## Verificado

Motor: pruebas de cada control con su caso positivo y su caso conforme, el efecto de la materialidad, la sincronización de extractos y los ajustes (validación, aislamiento por cliente). Web: esquemas de ajustes y recorrido e2e (guardar, recargar y rechazar un importe mal escrito).

# 03c: clientes, proveedores, caja y asignación

## Qué añade

- **Siete controles nuevos** (en `rules_terceros.py`), con la materialidad del cliente. De un tercero solo se guarda su nombre comercial en la evidencia: nunca NIF, correo ni teléfono.

| Control | Qué comprueba | Resultado típico |
| :--- | :--- | :--- |
| R01 | Facturas de cliente con saldo abierto y vencimiento de hace más de un año. | En revisión |
| R04 | Clientes cuya cuenta a cobrar suma a su favor (cobrado de más o anticipo sin aplicar). | En revisión |
| R06 | Facturas de cliente con mismo cliente, importe, fecha, moneda y referencia u origen. | En revisión |
| A01 | Facturas de proveedor con mismo NIF, tipo, moneda y referencia normalizada (sin signos ni mayúsculas). | En revisión |
| A03 | Proveedores cuya cuenta a pagar suma a nuestro favor (pagado de más o anticipo sin aplicar). | En revisión |
| A10 | Proveedores activos que comparten NIF o nombre normalizado. | En revisión |
| C01 | Cajas físicas (cuentas 570) con saldo diario acumulado negativo en algún día; se muestra el peor día. | En revisión |

- 19 controles implementados de 116. R04, A03 y C01 no concluyen si el último cuadre con Odoo tiene diferencias.
- **Responsable y vencimiento** por hallazgo (`POST /bi-plus/hallazgos/{id}/asignacion`, migración 0033): solo usuarios activos del mismo cliente; cada cambio, también quitar la asignación, queda en la cronología con un evento `asignacion`; un hallazgo cerrado no se reasigna sin reabrirlo; mismo bloqueo optimista por revisión. La lista de Hallazgos muestra responsable y vencimiento.

## Verificado

Motor: cada control con su caso positivo y su caso que no debe saltar (otra referencia, otra moneda, otro importe, archivado), evidencia sin NIF, saldos de signo contrario, peor día de caja, asignación (conflicto, usuario ajeno, quitar) y su endpoint. Web: esquemas y recorrido e2e (abrir un hallazgo, asignar, recargar y pasarlo a revisión).

## Siguiente

# 03d: balance, gasto anual, terceros y avisos

## Qué añade

- **Cuatro controles** (en `rules_balance.py`), con la materialidad del cliente:

| Control | Qué comprueba | Resultado típico |
| :--- | :--- | :--- |
| G05 | Activo = pasivo + patrimonio + resultado por empresa, usando la línea de informe de cada cuenta. Si hay cuentas sin línea, lo dice y baja la confianza. | Incidencia |
| P09 | Cuentas de gasto cuyo importe de 12 meses cae entero en un solo mes, con al menos 6 meses de gasto en la empresa. Se excluye la variación de existencias. Sin 6 meses de gasto, «No probado». | En revisión (leve, confianza baja) |
| R03 | Apuntes de la cuenta de clientes sin cliente asignado. | En revisión |
| R08 | Clientes cuyo saldo pendiente supera el 40 % de la cartera pendiente de la empresa. | En revisión (leve) |

- 23 controles implementados de 116.
- **Avisos**: el Centro de auditoría muestra cuántos hallazgos quedan por resolver, cuántos han vencido y cuántos no tienen responsable, con enlace a Hallazgos; en la lista, el vencimiento pasado sale marcado como «Vencido». Un hallazgo vence solo si no está cerrado ni descartado.

## Verificado

Motor: cada control con su caso positivo y su caso que no debe saltar (libro cuadrado, seis meses sin gasto), resumen de pendientes, vencidos y sin responsable. Web: esquemas y recorrido e2e (el resumen aparece tras ejecutar la revisión).
