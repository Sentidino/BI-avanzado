# Fiscalidad y tablero: decisiones de arquitectura

Decisiones tomadas el 26/11/2026 al reestructurar el plan de las fases 05 a 08, tras revisar el código real. Continúan la numeración de `01-inventario.md` (D1 a D4).

| N.º | Decisión | Por qué |
| :--- | :--- | :--- |
| D5 | **La clave de una ejecución incluye una huella de la configuración.** Además de sincronización, catálogo, versión de reglas y día, entra una huella de todo lo que cambia el resultado sin venir de Odoo: ajustes de auditoría, plan de cuentas, ajustes fiscales y reglas fiscales. Cada tabla nueva que lea un control (parámetros, declaraciones) se añade a `CONFIG_SOURCES` en `engine/bi_plus/audit.py`. | Antes, cambiar la materialidad o el territorio y volver a revisar el mismo día devolvía la ejecución anterior. |
| D6 | **Un control por periodos pone el periodo en la clave del hallazgo** (`303\|2026-T3`). La huella sigue siendo regla, empresa y clave. Cada regla decide qué periodos evalúa. | Un trimestre no debe pisar el hallazgo de otro, y no hace falta cambiar la firma de las 24 reglas existentes. |
| D7 | **Permisos por capacidad** para lo nuevo (`fiscal.ver`, `fiscal.cargar_declaracion`, …) y rol `asesoria`. La escala lineal actual se mantiene para lo que ya existe. | La asesoría puede más que un lector y menos que un administrador: no cabe en una escala. |
| D8 | **Perfil fiscal por empresa y periodo**, no por cliente. | Un cliente puede tener empresas de Odoo en territorios y regímenes distintos. |
| D9 | **Parámetros y reglas en dos capas**: catálogo común en `packages/catalog/fiscal/`, que llega a todos los clientes con el despliegue, y ajuste manual por cliente en su base de datos. Solo calcula lo verificado; un borrador deja el control en «pendiente de regla». Ningún tipo, porcentaje o plazo se escribe de memoria: sale de la fuente oficial y lo verifica un revisor. | Hay una base de datos por cliente: «propagar a todos» no puede ser una escritura en base de datos. |
| D10 | **Los controles fiscales usan los identificadores que ya existen** en el catálogo de 116 (F02, F04, F06, F08, F10). | Las etiquetas de la guía fiscal no son identificadores del proyecto. |
| D11 | **La extracción de documentos con Claude se hace en la interfaz**, que es donde está la clave; al motor solo llegan campos confirmados por una persona. El fichero no se guarda: solo su huella y los campos. Exige consentimiento del cliente. | El motor no tiene clave de Anthropic, y los modelos 111 y 190 llevan datos personales. |
| D12 | **Los datos sintéticos solo existen en las pruebas** (confirma D4). No hay modo demo ni empresas ficticias en el producto; los escenarios parten de datos reales con la base congelada al crearlos. | Decisión de Sentidiño. |
| D13 | **El tablero y sus recomendaciones los calcula el motor**; Claude redacta y responde con esas cifras. El chat del tablero es el asistente existente con contexto y rol de consultor y auditor, no otro chat. | Regla del producto: la IA no calcula ni inventa cifras. |

## Orden de entrega

Cada punto es una rama y un pull request, con su migración encadenada a la anterior.

1. Clave de ejecución y hallazgos por periodo (este cambio).
2. Tablero «Situación de la empresa», tablero «Mejoras y recomendaciones» y chat experto.
3. Permisos por capacidad y rol asesoría; perfil fiscal por empresa; parámetros en dos capas; impuestos y etiquetas fiscales de Odoo.
4. Declaraciones con versión eficaz y carga manual; casos de prueba fiscales.
5. Controles de IVA, retenciones e impuesto sobre sociedades; carga por documento; deuda y pagos; pantalla fiscal; tablero con fiscalidad.
6. Aplicabilidad territorial y sectorial; puente de margen; escenarios; plantillas de informe y narrativa verificada.
7. Fase 08: seguridad, calidad, rendimiento y entrega.

## Pendiente de Sentidiño

- Acceso de red a boe.es y a la sede de la Agencia Tributaria, y nombre del revisor profesional, para cargar parámetros (D9).
- Texto legal del consentimiento para enviar documentos a Claude (D11).

## 05b-2 · Permisos por capacidad y rol de asesoría (hecho)

Rol nuevo `asesoria` (migración 0037, que solo amplía los valores admitidos en `users.role`). En la escala lineal vale lo mismo que un lector: consulta y no administra. Lo que puede de más se decide por capacidad en `apps/web/src/lib/capabilities.ts`:

| Capacidad | Administrador del cliente | Asesoría | Lector | Sentidiño |
| :--- | :---: | :---: | :---: | :---: |
| `fiscal.configurar` (territorio y régimen) | Sí | Sí | No | Sí |
| `fiscal.cargar_declaracion` (se usará en 05b-6) | Sí | Sí | No | Sí |
| `fiscal.verificar_regla` (crear, verificar y retirar reglas) | No | No | No | Sí |

- Lo que ya existía (revisiones, hallazgos, plan de mejora, usuarios, ajustes) sigue con la escala lineal: la asesoría no lo gestiona.
- Una capacidad no sustituye al acceso al módulo: se comprueban las dos cosas. Por defecto la asesoría ve Finanzas y Sentidiño BI+; el cliente puede cambiarlo en Ajustes > Usuarios.
- La asesoría no tiene «Ajustes» en el menú; llega a Ajustes > Fiscalidad desde la pantalla de Fiscalidad y allí solo ve esa pestaña.
- De paso: en el alta de usuario, «Los de su rol» muestra ahora los módulos del rol elegido (antes, siempre los del lector).

Verificado: 6 pruebas unitarias de roles y capacidades; una prueba del motor (el rol se admite y uno desconocido no); y en el recorrido de extremo a extremo se crea una asesoría que entra, guarda el territorio fiscal, no ve el formulario de reglas y es rechazada en Usuarios y al crear acciones del plan.

## 05b-3 · Perfil fiscal por empresa y fecha (hecho)

Decisión D8. El territorio y el régimen (criterio de caja, SII, prorrata) dejan de ser del cliente y pasan a ser de cada empresa de Odoo, con fecha de inicio.

| Pieza | Qué hace |
| :--- | :--- |
| Migración 0038 | Crea `tax_profiles (tenant_id, empresa_id, vigente_desde, …)` con clave única por empresa y fecha, copia el ajuste que tenía el cliente a todas sus empresas «desde siempre» (1900-01-01) y elimina `tax_settings`. Se puede deshacer |
| `GET /bi-plus/fiscal/perfiles` | Perfil vigente hoy e historial de cada empresa |
| `PUT /bi-plus/fiscal/perfiles` | Guarda el perfil de una empresa desde una fecha: la misma fecha lo corrige, otra añade uno nuevo |
| `GET /bi-plus/fiscal?empresa=` | La matriz de obligaciones es de una empresa |

Reglas:

- **Perfil vigente:** el más reciente cuya fecha de inicio ya ha llegado. Uno con fecha futura queda en el historial y no se aplica todavía.
- **F01 evalúa cada factura con el perfil de su empresa en la fecha de la factura.** Una empresa foral, canaria, ceutí o melillense no recibe la regla estatal de IVA. Si falta el perfil de alguna empresa, sus facturas no se evalúan y el control no puede salir «conforme».
- **Nada se supone:** una empresa sin perfil tiene todas sus obligaciones «pendientes».
- La huella de configuración de la revisión incluye los perfiles: cambiarlos da una ejecución nueva.
- El tablero «Situación de la empresa», las recomendaciones y el asistente (`fiscal` con `empresa`) usan el perfil de la empresa elegida.
- Guardar exige la capacidad `fiscal.configurar` (administración o asesoría) y queda en el registro de auditoría.

Verificado: 5 pruebas nuevas del motor (perfil por empresa, 404 y 422, fecha de inicio e historial, F01 por empresa y por fecha de factura, sin perfil no hay «conforme», copia de datos de la migración y su vuelta atrás); pruebas del esquema en la interfaz; y en el recorrido de extremo a extremo la administración guarda el perfil y la asesoría añade uno futuro que queda en el historial sin sustituir al vigente.

## 05b-4 · Parámetros y reglas fiscales en dos capas (hecho)

Decisión D9. Hay una base de datos por cliente, así que «propagar a todos» no puede ser una escritura: la capa común vive en el repositorio y llega con el despliegue.

| Capa | Dónde | Quién la cambia |
| :--- | :--- | :--- |
| 1. Común | `packages/catalog/fiscal/parametros.yaml` y `reglas.yaml` | Sentidiño, por pull request, con revisor profesional |
| 2. Cliente | `tax_parameter_overrides` (migración 0039) y `tax_rules` | Administración del cliente o su asesoría (parámetros); Sentidiño (reglas) |

Qué valor se usa para calcular, para un parámetro, una empresa y una fecha (`parametros.resolve`):

1. El ajuste manual del cliente vigente en esa fecha (el de la empresa antes que el de todas).
2. Si no hay, el del catálogo que esté verificado, en vigor y sea del territorio de la empresa.
3. Si no hay, ninguno: el control que lo necesite queda «pendiente de regla».

Reglas:

- **Un borrador se enseña, pero no calcula.** `verified` exige revisor, fecha de verificación y fecha de entrada en vigor; la fuente tiene que ser el BOE o la sede de la AEAT. Un catálogo que no lo cumpla detiene el despliegue.
- **Un cambio legal no edita la línea:** añade otra versión con su `vigente_desde` y cierra la anterior. Dos versiones no pueden solaparse.
- **El ajuste manual exige motivo** (10 caracteres o más), autor y vigencia; no caben dos vigentes a la vez para lo mismo; no se borra, se anula. Quien lo hace responde de él: Sentidiño no lo verifica. Capacidad `fiscal.ajustar_parametro`, con registro de auditoría.
- **Parámetros propios del cliente:** identificador con prefijo `cliente.`, con nombre y unidad.
- Los ajustes entran en la huella de configuración de la revisión.
- Una regla común verificada activa su obligación en todos los clientes del territorio; las del cliente siguen valiendo.

Contenido inicial: 12 parámetros (IVA, Impuesto sobre Sociedades y retenciones) copiados del texto consolidado del BOE el 26/11/2026, con su artículo y enlace, **todos en borrador**. No cubren regímenes especiales, tipos transitorios ni territorios forales, y varios no tienen contrastada la fecha de efectos. Ninguna regla común todavía.

Pendiente de Sentidiño: el revisor profesional que verifique estos valores. Hasta entonces solo calculan los ajustes manuales de cada cliente. Desde este entorno no se llega a la sede de la AEAT.

Pantalla: `/bi-plus/fiscalidad/parametros` (valor del catálogo con su fuente, valor que se aplica hoy y ajustes del cliente). Todavía ningún control consume estos parámetros: los usarán F04, F06 y F08.

Verificado: 7 pruebas del motor (catálogo real válido y en borrador; validaciones de verificado, fuente y solapes; borrador no calcula y verificado sí, por territorio y por fecha; versión nueva desde su fecha; el ajuste gana, por empresa, sin duplicados y anulable; parámetro propio y ajuste con fecha de fin; regla común verificada activa la obligación); esquema en la interfaz (rechaza fuentes no oficiales); y en el recorrido de extremo a extremo el 21 % aparece en borrador y «no se aplica», se ajusta a mano, pasa a aplicarse y se anula.

## 05b-5 · Impuestos y etiquetas fiscales de Odoo (hecho)

Solo lectura sobre Odoo. Los controles fiscales necesitan saber qué impuesto lleva cada línea, a qué casilla apunta y cuál es su base; hasta ahora solo se copiaba el impuesto de las líneas de cuota.

| Qué se copia | Modelo de Odoo | Para qué |
| :--- | :--- | :--- |
| Impuestos y sus grupos | `account.tax`, `account.tax.group` | Tipo, uso (venta o compra), si va incluido en el precio, exigibilidad |
| Etiquetas fiscales | `account.account.tag` | Las casillas de los modelos (por ejemplo, las del 303) |
| Reparto de cada impuesto | `account.tax.repartition.line` | Qué parte es base y qué parte cuota, a qué cuenta y con qué etiquetas |
| En cada apunte | `account.move.line` | `tax_ids`, `tax_tag_ids`, `tax_base_amount`, `tax_group_id`, `tax_repartition_line_id`, `tax_tag_invert` |

- **Tipo de campo nuevo `m2m`** en la especificación de la sincronización: una lista de identificadores guardada como JSONB. Una lista vacía significa «ninguno»; NULL, «sin dato».
- **Nombres de campo contrastados con el código de Odoo 16, 17, 18 y 19.** Los que no existan en la versión del cliente quedan a NULL, como en el resto de la sincronización (por ejemplo, `tax_negate` y `tax_tag_invert` ya no existen en la 19, y `invoice_label` y `price_include_override` no existen en la 16).
- **Relectura única de los apuntes.** La migración 0040 reinicia el cursor de `account.move.line`: la siguiente sincronización vuelve a leer todos los apuntes para rellenar las columnas nuevas. En un cliente con mucho volumen esa sincronización tarda más que las habituales.
- No se copia ningún dato personal nuevo. La lista de campos de `/privacidad` se actualiza sola, porque sale de la misma especificación.

Verificado: prueba de la conversión del tipo nuevo; sincronización completa con un impuesto, sus etiquetas y su reparto, comprobando lo que queda en cada apunte y la suma exacta de bases por casilla; y la migración reinicia solo el cursor de los apuntes. Falta comprobarlo contra un Odoo real con la localización española instalada.

## 05b-6 · Declaraciones presentadas: modelo de datos, versión eficaz y carga manual (hecho)

Una declaración presentada es un dato externo a Odoo que carga la empresa o su asesoría (capacidad `fiscal.cargar_declaracion`). Es el dato con el que los controles fiscales concilian la contabilidad (F04, F06, F08, que vienen después).

| Pieza | Qué hace |
| :--- | :--- |
| Migración 0041 | `tax_declarations` (empresa, modelo, ejercicio, periodo, tipo, alcance, fecha, justificante, versión del formulario, origen, anulación) y `tax_declaration_boxes` (casilla e importe `NUMERIC(24,2)`) |
| `GET /bi-plus/fiscal/declaraciones` | Por empresa y ejercicio: cada periodo con su versión eficaz y todo su historial |
| `POST /bi-plus/fiscal/declaraciones` | Carga manual de una declaración |
| `POST /bi-plus/fiscal/declaraciones/{id}/anular` | Anula con motivo (10 caracteres o más) |
| `/bi-plus/fiscalidad/declaraciones` | Pantalla con el historial y el formulario de carga |

**Reglas**

- **Declarado = desconocido** mientras no haya una declaración cargada: nunca se supone cero.
- **No se edita ni se borra.** Una declaración mal cargada se anula con motivo; queda quién, cuándo y por qué.
- **Versión eficaz de un periodo** (`declaraciones.effective_version`): la cadena se ordena por fecha de presentación y, a igual fecha, por orden de carga.
  1. Una declaración de alcance `completa` (el original, una sustitutiva, o una complementaria que repite todos los datos) sustituye a todo lo anterior.
  2. Una complementaria de alcance `incremental` suma su importe, casilla a casilla, a la base de la última completa, y solo puede tocar casillas que ya constan en ella.
  Nunca se suma el original a una declaración que ya trae todos los datos: con un original de 1.000 y una sustitutiva de 1.200, vale 1.200, no 2.200. Ambas versiones se conservan.
- **El alcance lo indica quien carga.** La aplicación no presupone la semántica legal de cada modelo (depende del formulario y de su versión).
- **Validaciones:** un solo original por periodo; una sustitutiva o complementaria necesita el original; la fecha no puede ser futura, anterior al ejercicio ni anterior a la última declaración del periodo; importes como texto decimal con dos decimales como máximo; casillas sin repetir. No se puede anular la base de una incremental sin anular antes la incremental.
- La matriz fiscal indica por obligación si hay declaración cargada. **Cargada no es «cumple»**: sin la fecha límite de una regla verificada no se marca cumplimiento.
- Las declaraciones entran en la huella de configuración de la revisión: cargar o anular una cambia el resultado y obliga a una ejecución nueva.
- Carga y anulación quedan en el registro de auditoría.

**Limitaciones**

- Los números de casilla se guardan como los escribe quien carga. No se validan contra el formulario oficial (no hay acceso a su definición): la correspondencia entre casillas y conceptos la fijará cada control con su regla verificada.
- Los periodos admitidos son trimestre (`1T` a `4T`), mes (`01` a `12`), anual (`0A`) y pago fraccionado (`1P` a `3P`), iguales para todos los modelos. La correspondencia entre modelo y periodicidad no se ha contrastado con la AEAT.
- La carga desde documento con Claude (`origen = documento`) es la tarea 05b-11; el campo ya existe.

**Verificado:** 10 pruebas del motor con cifras a mano (original; sustitutiva que reemplaza; incremental que suma 1.000 + 300 y 210 - 10,50 exactos; complementaria completa posterior; reglas de la cadena; 12 validaciones de entrada; anulación con vuelta al original y periodo sin versión; no anular la base de una incremental; matriz y huella; suma 0,10 + 0,20 + 0,30 = 0,60 sin coma flotante); esquema en la interfaz; y en el recorrido de extremo a extremo se carga un original de 1.000, una sustitutiva de 1.200 (vale 1.200, no 2.200) y se anula.

## 05b-7 · Fábrica de casos fiscales para pruebas (hecho)

`apps/engine/tests/support/fiscal_cases.py`: tres casos numéricos de la guía de auditoría fiscal, con datos ficticios y sus cifras esperadas escritas a mano. Son el oráculo contra el que se probarán los controles reales.

| Caso | Qué reproduce | Cifras esperadas |
| :--- | :--- | :--- |
| A | Distribuidora alimentaria, IVA repercutido del tercer trimestre | Libro 12.810,00; declarado 12.600,00; residuo **210,00**, que coincide con la factura V-184 |
| B | Ingeniería, Impuesto sobre Sociedades | Resultado 80.000,00 + sanción no deducible 2.000,00 = base 82.000,00; cuota al 25 % 20.500,00; menos 6.000,00 de pagos fraccionados y 500,00 de retenciones, **14.000,00** a ingresar |
| D | Empresa de servicios, deuda y pagos | Declarado 3.200,00; pagos de 2.000,00 y 1.200,00: pendiente **0,00**; con solo el primero, 1.200,00 pendientes de acreditar |

- El caso A carga facturas con su cuota en la cuenta 477 y el modelo 303 por la API de declaraciones (así también se prueba la versión eficaz); lo declarado sale de esa versión, no de una constante del test.
- Los casos B y D son simulaciones en `Decimal` (`simulate_corporate_tax`, `settle_debt`); los controles de 05b-9 a 05b-12 se compararán con ellas. El 25 % es un parámetro del ejemplo, no un valor verificado del producto.
- La casilla del caso A se llama `CUOTA-DEV`, ficticia a propósito: el número oficial de cada casilla lo fijará la regla verificada de cada control.

**Decisión D12, hecha cumplir con pruebas:**

- La fábrica se niega a escribir en una base que no sea local (`NotATestDatabase`).
- Ningún módulo de `engine/` importa código de `tests/` (se comprueba recorriendo el árbol de sintaxis).
- El producto no contiene modo demo ni datos ficticios: se busca en `engine/` cualquier referencia a la fábrica o a un modo demo.

Verificado: 9 pruebas; incluyen un tipo con decimales (1.000,10 al 17 % da 170,02, sin coma flotante), la sustitutiva que cierra el residuo (vale 12.810, no 12.600 + 12.810) y que sin declaración el residuo no existe (ni cero ni 12.810).

## 05b-8 · Controles de IVA: F04 contra el 303 y F10 rectificativas (hecho)

Dos controles nuevos en `engine/bi_plus/rules_iva.py` (versión de reglas `2026-11-27.1`; ya son 26 implementados de 116) y una tabla para que el cliente indique las casillas.

### F04 · Libro de IVA distinto de la declaración presentada

Compara, por empresa y periodo (trimestre o mes), la cuota repercutida reconstruida del libro (cuentas 477 de las facturas de cliente publicadas, abonos incluidos) con la declarada en la **versión eficaz** del modelo 303.

- **Residuo = reconstruido − declarado − explicado.** Todavía no se registran desfases explicados: el explicado es siempre 0,00. Con el caso A de las pruebas: 12.810,00 − 12.600,00 = 210,00.
- **Una coincidencia aritmética es una pista, no una causa.** Si una factura del periodo tiene exactamente la cuota de la diferencia, se enseña como evidencia («pista»); el hallazgo no atribuye la causa y lista otras hipótesis (desfase de devengo, rectificativas, otra casilla, sustitutiva sin cargar).
- **Qué casillas forman la cuota devengada lo indica el cliente** (`tax_box_map`, migración 0042, con fecha de inicio y capacidad `fiscal.configurar`). Depende del formulario y de su versión: no se escribe de memoria.
- **Qué queda «no probado» y nunca se supone:** sin declaración del 303 cargada; sin la correspondencia de casillas; periodos de empresas sin territorio fiscal en ese periodo; periodos que no son trimestre o mes; declaraciones a las que les falte alguna de las casillas indicadas. En régimen foral, Canarias, Ceuta y Melilla el control no aplica.
- **La población no puede salir «conforme» si algún periodo no se evaluó.**
- Una diferencia inferior a la materialidad del cliente no abre hallazgo, pero queda dicha en el motivo. Un hallazgo por empresa y periodo (`303|2026-3T`): un trimestre no pisa a otro.
- Entra la correspondencia de casillas en la huella de configuración de la revisión.

### F10 · Rectificativa sin tratamiento coherente

- **Sentido de la cuota** (error confirmado, alta): una rectificativa de venta debe llevar la 477 al debe y una de compra, la 472 al haber. En sentido contrario, la cuota suma en vez de restar.
- **Sin factura de origen enlazada** (mejora de trazabilidad, leve, confianza baja, en revisión): la rectificativa no apunta a la factura que corrige.
- Solo empresas con IVA estatal en la fecha del documento.

### Lo que no entra

- **F04 contra el 390** (el resumen anual no se explica sumando trimestres) y **F02** (IVA soportado deducible sin soporte, que necesita clasificar gastos y justificantes que Odoo no da). Quedan en la tarea 05b-8b.
- **Los parámetros fiscales siguen en borrador:** ninguno de estos controles calcula con tipos o porcentajes, solo compara importes.

**Verificado:** 15 pruebas nuevas (periodos de una declaración; F04 sin declaración y sin casillas; caso A con residuo 210,00 y la pista V-184; se cierra con la sustitutiva de 12.810, no 12.600 + 12.810; varias casillas; materialidad; sin perfil y foral; casillas vigentes en el periodo; validaciones e historial de la correspondencia; F10 sin rectificativas, conforme, sentido contrario con 31,50 observados, sin origen, empresas sin IVA estatal; un registro por ejecución), esquema en la interfaz y, en el recorrido de extremo a extremo, la correspondencia de casillas se guarda y queda a la vista.

## 05b-9 · Retenciones: F06 contra los modelos 111 y 115 (hecho)

`engine/bi_plus/rules_retenciones.py` (versión de reglas `2026-11-27.2`; ya son 27 implementados de 116). Mismo patrón que F04.

- **Qué compara.** Por empresa y periodo (trimestre o mes): las retenciones contabilizadas en el libro frente a las declaradas en la versión eficaz del modelo. Residuo = contabilizado − declarado − explicado (el explicado es 0,00 hasta que se registren desfases). Una coincidencia con un asiento es una pista, no una causa.
- **Lo contabilizado es el haber** de las cuentas indicadas en el periodo (las retenciones practicadas). El debe mezcla pagos a Hacienda y regularizaciones y no se cuenta: pagar no cambia lo practicado.
- **El cliente indica las cuentas del libro y las casillas del modelo** (migración 0043 añade `cuentas` a `tax_box_map`): el plan de cuentas no distingue por sí solo qué retenciones van al 111 y cuáles al 115, y las casillas dependen del formulario. Se indican por modelo y con fecha de inicio. Cuentas: prefijos numéricos, entre una y 20, sin repetir.
- **Qué queda «no probado»:** sin declaraciones del 111 o 115; sin la correspondencia; periodos de empresas sin territorio fiscal; periodos que no son trimestre o mes; declaraciones a las que les falte alguna casilla indicada. En régimen foral el control no aplica; en Canarias, Ceuta y Melilla sí, porque las retenciones de IRPF las gestiona la hacienda estatal. La población no puede salir «conforme» si algún periodo no se evaluó.
- Un hallazgo por empresa, modelo y periodo (`111|2026-2T`). Una diferencia inferior a la materialidad no abre hallazgo, pero queda dicha.

**Lo que no entra:** la comparación con los **pagos** (tarea 05b-12) y con el **modelo 190 anual** (necesita los datos de cada perceptor, con datos personales y especialmente sensibles). El catálogo lo dice en la nota del control. Los parámetros fiscales siguen en borrador; este control solo compara importes.

**Verificado:** 9 pruebas nuevas con el caso D (1.800 + 900 + 300 + 200 = 3.200 contabilizados): sin declaración y sin correspondencia; conforme con 3.200 declarados; residuo de 200,00 con una declaración de 3.000 y la pista del asiento PRO/0602, sin que un pago de 3.200 en el debe lo cambie; se cierra con una sustitutiva de 3.200 (no 3.000 + 3.200); 111 y 115 sin mezclarse; sin perfil, foral y Canarias; materialidad y casillas que faltan; validaciones de la correspondencia. Esquema en la interfaz y recorrido de extremo a extremo con las correspondencias del 303 y del 111.

## 05b-10 · Impuesto sobre sociedades: puente fiscal y F08 contra el modelo 200 (hecho)

`engine/bi_plus/sociedades.py` (puente) y `engine/bi_plus/rules_sociedades.py` (control F08; versión de reglas `2026-11-27.3`; ya son 28 implementados de 116). Migración 0044: `tax_adjustments`.

### El puente

```
resultado contable antes de impuestos   (del libro, por el catálogo de métricas)
+ ajustes a la base, con soporte        (los registra una persona)
= base imponible reconstruida
× tipo de gravamen                      (solo con un valor verificado o un ajuste del cliente)
= cuota
− pagos a cuenta con soporte            (pagos fraccionados y retenciones soportadas)
= importe a ingresar simulado
```

- **Sin soporte no hay ajuste:** un ajuste o un pago a cuenta exige su justificación (10 caracteres o más), importe `NUMERIC` con dos decimales como máximo y distinto de cero; un pago a cuenta va en positivo. No se borran: se anulan con motivo y queda quién y cuándo. Capacidad `fiscal.registrar_ajuste` (administración o asesoría), con registro de auditoría.
- **El tipo sale de la capa de parámetros** (`is.tipo_general` por `parametros.resolve`): un borrador no calcula. Mientras el catálogo común esté sin verificar, la cuota y el importe a ingresar solo se calculan si el cliente indica su propio valor con motivo. Sin tipo, el puente llega hasta la base y lo demás es «no evaluable».
- **Es una simulación estatal con un solo tipo,** sin otras reducciones, bases imponibles negativas ni deducciones; ejercicio = año natural. Sin territorio fiscal, en régimen foral o sin un solo apunte publicado en el ejercicio, no hay puente (un resultado de 0,00 sin datos sería un cero inventado).
- Pantalla: `/bi-plus/fiscalidad/sociedades`.

### F08

Compara el puente con la versión eficaz del modelo 200 anual en tres puntos, cada uno solo si el cliente ha indicado sus casillas: **resultado contable**, **base imponible** e **importe a ingresar** (este último, solo con tipo). El hallazgo de la base dice cuánta diferencia entre el resultado y lo declarado **no tiene ajuste con soporte registrado**: es el impuesto deducido sin ajustes justificados. Residuo = reconstruido − declarado; una coincidencia aritmética es una pista, no una causa. Sin declaración, sin casillas, sin territorio o sin resultado, queda «no probado»; la población no sale «conforme» si alguna comparación no se evaluó. Un hallazgo por empresa, ejercicio y concepto (`200|2025|base_imponible`).

**Lo que no entra:** la comparación con los pagos fraccionados presentados (modelo 202) y con el pago efectivo (tarea 05b-12). Los pagos a cuenta del puente los registra una persona; no se leen todavía de las declaraciones del 202.

**Verificado:** 12 pruebas nuevas con el caso B de la guía, esta vez a través del motor y no solo de la simulación: resultado 80.000,00 (700,00 del libro de pruebas más 79.300,00), sanción de 2.000,00, base 82.000,00, cuota 20.500,00 al 25 % indicado por el cliente, menos 6.000,00 y 500,00, 14.000,00 a ingresar; sin tipo verificado la cuota no se evalúa; ajustes sin soporte, con cero, con coma o negativos en un pago se rechazan; F08 conforme cuando la declaración cuadra; una base sin ajuste registrado deja 2.000,00 sin soporte y se cierra al registrarlo con su soporte; un importe a ingresar de 13.500,00 deja 500,00 y se cierra con la sustitutiva de 14.000,00; sin tipo no se concilia el importe; materialidad, régimen foral y casillas que faltan. Esquema en la interfaz y recorrido de extremo a extremo con el puente y un ajuste registrado y anulado.

## 05b-12 · Deuda tributaria y pagos: declarado, pagado, compensado y aplazado (hecho)

`engine/bi_plus/deuda.py`, migración 0045 (`tax_debt_events`) y la pantalla `/bi-plus/fiscalidad/deuda`.

La deuda de un periodo es lo que su declaración dice a ingresar (la casilla que indica el cliente, en la versión eficaz de la declaración; hay un concepto «importe a ingresar» para el 303, 111, 115 y 200). Lo que la extingue son eventos con referencia y evidencia que registra una persona (capacidad `fiscal.registrar_pago`, con registro de auditoría):

```
cierre = declarado − pagos acreditados − compensaciones acreditadas + ajustes
```

- **Un pago pendiente de acreditar no cuenta.** Una orden de domiciliación acredita una instrucción, no el cargo efectivo. Caso D de la guía: «pago identificado 2.000 €; pendiente de acreditar 1.200 €», saldo 1.200 €; cuando consta el cargo, saldo 0,00.
- **Un aplazamiento cambia el calendario, no extingue la deuda.** Lleva su nueva fecha, posterior a la del evento.
- **Un pago puede enlazarse a un apunte del extracto bancario** (identificador en Odoo): se comprueba que existe, que es una salida por ese importe y que no respalda otro evento. Nunca se empareja por importe. Un enlace válido acredita el pago.
- **Referencia y evidencia obligatorias** (referencia de 3 caracteres o más, evidencia de 10 o más); importes `NUMERIC` con dos decimales como máximo; solo un ajuste puede ser negativo; la fecha no puede ser futura.
- **No se borran: se anulan** con motivo (quién y cuándo). El cierre se recalcula con los eventos vigentes.
- **Estados:** saldada, con saldo pendiente, pagado de más (a revisar), sin deuda a ingresar (cero o a devolver: no admite pagos) y «lo declarado es desconocido» (sin declaración o sin la casilla indicada: no se supone cero, y no se puede registrar nada).
- **La aplicación no afirma que una deuda esté vencida.** No hay fechas límite verificadas: para decirlo harían falta la fecha, el estado de la deuda y los posibles acuerdos. Por eso este paso no crea hallazgos de auditoría.

**Lo que no entra:** ningún control nuevo (un saldo pendiente no es un error si no se sabe que venció), la devolución de resultados negativos, ni la lectura automática de los pagos desde el extracto.

**Verificado:** 12 pruebas con el caso D (3.200 con pagos de 2.000 y 1.200) comparado con la simulación independiente de la fábrica de pruebas; suma de céntimos exacta (0,10 + 0,20 + 0,30 = 0,60); sin declaración o sin casilla; pago pendiente que no cuenta y se sustituye al llegar el cargo; aplazamiento; compensación y ajuste con exceso; 11 validaciones de entrada; resultado a devolver; enlace al extracto (importe distinto, entrada de caja, apunte inexistente o reutilizado); anulación con historial; y que la respuesta no tiene ningún campo de vencimiento. Esquema en la interfaz y recorrido de extremo a extremo: la casilla del 303 se indica, un pago de 600 deja 400 de saldo y una orden de 400 queda pendiente de acreditar sin reducirlo.

## 05b-13 · Situación fiscal por empresa y ejercicio, y asistente fiscal (hecho)

`engine/bi_plus/resumen_fiscal.py` y `GET /bi-plus/fiscal/resumen?empresa=&ejercicio=`. No calcula nada nuevo: junta lo que ya existe en una vista.

| Bloque | Qué muestra |
| :--- | :--- |
| Qué falta para poder concluir | Lo que impide evaluar, en el orden en que conviene resolverlo, cada cosa con su enlace: territorio fiscal sin indicar, ninguna revisión ejecutada, sin declaraciones del ejercicio, sin las casillas de un modelo que sí se ha cargado (y qué control se desbloquea), sin tipo del impuesto sobre sociedades |
| Controles fiscales | F01, F04, F06, F08 y F10 con su estado en la última revisión, el motivo y los hallazgos abiertos con su importe observado |
| Periodos | Cada modelo y periodo con la declaración que vale (la versión eficaz) y la deuda: saldada, con saldo, pagada de más, sin deuda a ingresar o «lo declarado a ingresar es desconocido» |

- **Un control sin probar no es un control aprobado**, y la vista lo dice. Sin revisión, todos salen «sin ejecutar».
- **No afirma cumplimiento ni vencimiento:** no hay fechas límite verificadas. Lo dice la nota de la propia vista.
- Está al principio de `/bi-plus/fiscalidad`, con selector de empresa y de ejercicio (por defecto, el año en curso), y enlaces a declaraciones, parámetros, sociedades y deuda.

### Asistente fiscal

La herramienta `auditoria` tiene un tipo nuevo, `fiscal_resumen`, con `empresa` y `ejercicio`. Las instrucciones mandan empezar por él en cualquier pregunta fiscal y contar primero lo que falta; «no probado» no es «correcto»; sin declaración, lo declarado es desconocido y no cero; nunca decir que una deuda está vencida ni fuera de plazo; una orden de domiciliación no es el cargo efectivo; un aplazamiento no extingue la deuda. Las cifras salen de la herramienta (el servidor rechaza cualquier número que no venga de ella) y el asistente sigue sin ejecutar revisiones ni registrar nada. Las subpáginas fiscales llevan su nombre como contexto del chat.

**Verificado:** 5 pruebas del motor (sin nada cargado dice que falta cada cosa y ningún control tiene resultado; caso A con declaración y sin casillas → F04 no probado y lo pide, con las casillas → incidencia con 210,00 abiertos; la deuda del caso D aparece en la misma vista; sin tipo de sociedades lo dice y otro ejercicio está vacío; empresa inexistente); en la interfaz, esquema (rechaza enlaces externos y estados inventados), la herramienta del asistente (lo que falta, controles sin ejecutar y deuda desconocida sin cero) y las instrucciones; y en el recorrido de extremo a extremo la vista muestra lo que falta antes que nada.

## Parámetros fiscales: primera verificación (27/11/2026)

Revisor: **David Fernández Espada**, de Sentidiño Soluciones, S.L., que asume la responsabilidad de esta versión inicial. Se contrastó cada valor con el texto consolidado del BOE (valor, artículo y fecha desde la que está en vigor la redacción actual).

| Parámetro | Valor | Estado | Por qué |
| :--- | :---: | :--- | :--- |
| IVA, tipo general (art. 90.Uno) | 21 % | **Verificado** | El texto coincide y la redacción no cambia desde 2012 |
| Recargo de equivalencia, general, reducido y superreducido (art. 161) | 5,2 %, 1,4 % y 0,50 % | **Verificados** | Ídem |
| IVA, tipo reducido y superreducido (art. 91) | 10 % y 4 % | Borrador | El artículo tiene redacciones de octubre de 2026 y otra que entra en vigor el 1/12/2026: no se verifica hasta contrastar qué cambia cada una |
| Impuesto sobre Sociedades, tipo general (art. 29) | 25 % | Borrador | Es el tipo general, pero las entidades con cifra de negocios inferior a 1 millón de euros tributan por una escala del 17 % y el 20 % que no está parametrizada. Usarlo como único tipo daría un resultado equivocado a una pyme |
| Pago fraccionado del IS (art. 40.2) | 18 % | Borrador | Redacciones recientes sin contrastar |
| Retenciones (art. 101 de la ley del IRPF) | 15 %, 19 %, 19 %, 35 % | Borrador | Su redacción vigente cambia el 1/1/2027; sin contrastar |

Efecto: **el IVA general y los tres recargos ya calculan** (en el catálogo, en la pantalla de parámetros y para cualquier control que los use). Ningún control actual los usa todavía; F04, F06 y F08 solo comparan importes. Los ocho en borrador siguen sin calcular; el cliente puede ajustarlos a mano con motivo. Un cambio legal posterior añade una versión con su fecha en lugar de editar la línea.

