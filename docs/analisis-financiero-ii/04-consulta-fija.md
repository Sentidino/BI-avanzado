# AF2-04 · Consulta fija y tarjeta en «Mi dashboard»

Cierra el primer recorrido completo de «Análisis financiero II» sin IA: **cálculo en servidor → gráfica y tabla → fijar en el panel → recargar**. La conversación (plan y explicación verificada) llega con AF2-05 y AF2-06 y se apoya en lo mismo.

## Qué ve el usuario

| Pantalla | Qué hace |
| :--- | :--- |
| **Finanzas → Análisis financiero II** (`/analisis-financiero`) | Lista de los análisis que ya tienen pantalla. Hoy, uno |
| **Tesorería a 13 semanas** (`/analisis-financiero/tesoreria`) | Ejecuta `weekly_liquidity` para la empresa seleccionada y enseña el estado (completo, parcial o sin datos), los cuatro hechos de resumen, qué falta, las gráficas con su tabla y todas las cifras con su naturaleza (dato real, previsión o dato registrado a mano). Botón **«Añadir a mi panel»** |
| **Mi dashboard → Análisis fijados** | Una tarjeta por consulta: título, pregunta, empresa, corte, cuándo se actualizó, hechos de resumen, la gráfica principal con su tabla y lo que falta. Botones **Actualizar**, **Quitar** y **Abrir análisis** |

Con varias empresas en Odoo hay que elegir una en la cabecera: con «Todas las empresas» la pantalla lo pide y no calcula nada. Un usuario limitado a su cartera comercial no ve estos análisis: son de toda la empresa.

## Qué se guarda al fijar

Se guarda **la definición, no el resultado**: ni cifras, ni SQL, ni texto del modelo. La compone el servidor (`engine/af2/consultas.py::build_definition`) y la valida contra `packages/catalog/af2/consulta_fija.schema.json`, que es el esquema del paquete tal cual.

| Campo | Valor |
| :--- | :--- |
| `scope` | El cliente, la conexión `odoo`, **una** empresa, su moneda y `Europe/Madrid` |
| `cutoff` | `latest_valid_cutoff` (el último corte válido en cada actualización) o `fixed` con su fecha |
| `query` | Plantilla, métrica, versión de la definición, grano, 13 periodos, series y `assumption_set_version` (`base` o la etiqueta del conjunto de supuestos) |
| `render` | Umbral cero rotulado «Reserva operativa cubierta» y tabla |
| `refresh` | `on_data_change` o `manual` |

La interfaz solo envía la plantilla, la empresa, el título y una clave; la pregunta, si no se da, es la de la plantilla. Hoy solo se puede fijar `weekly_liquidity`.

La tabla es `af2_pinned_queries` (migración 0063): por cliente y **por usuario**, con la empresa fijada, la huella de la definición, una revisión para detectar ediciones cruzadas y la última ejecución válida.

## Reglas

- **Idempotente.** Fijar dos veces con la misma clave devuelve la misma tarjeta. La pantalla usa una clave por análisis y empresa (`i05-empresa-<id>-base`), así que no se pueden acumular duplicados; si ya está fijado, el botón pasa a ser un enlace a la tarjeta.
- **La empresa no cambia.** La tarjeta enseña la empresa con la que se fijó aunque se cambie el selector de la cabecera.
- **Actualizar no usa IA.** Vuelve a ejecutar la definición con los datos de ahora. Si los datos no han cambiado, el motor devuelve la misma ejecución (misma huella y corte) en vez de crear otra.
- **Si actualizar falla, no se pierde nada.** La tarjeta conserva su última ejecución válida y dice por qué ha fallado.
- **«Abrir análisis» abre la ejecución guardada** (`?ejecucion=<id>`), tal como se calculó: la pantalla avisa de que es un análisis guardado y enlaza al de hoy.
- **Quitar borra la tarjeta, no las ejecuciones**, que son el rastro de lo que se enseñó.
- **Límite**: 24 consultas fijadas por usuario.
- Editar el título (`PUT /af2/pins/{id}`) exige la revisión sobre la que se edita; si ya no es la vigente, responde 409. Todavía no hay botón en la interfaz.

## Rutas del motor

| Ruta | Qué hace |
| :--- | :--- |
| `GET /af2/pins?usuario=` | Consultas fijadas del usuario con su último resultado. No ejecuta nada |
| `POST /af2/pins` | Fija y calcula el primer resultado |
| `GET /af2/pins/{id}?usuario=` | Una consulta |
| `POST /af2/pins/{id}/refresh` | Vuelve a ejecutar |
| `PUT /af2/pins/{id}` | Cambia el título |
| `DELETE /af2/pins/{id}?usuario=` | Quita la tarjeta |

Una consulta de otro usuario o de otro cliente responde 404, como si no existiera.

## Validación del esquema

`engine/af2/esquema.py` es un validador propio del subconjunto de JSON Schema que usa `consulta_fija.schema.json`, para no añadir una dependencia al motor en producción. Si el esquema usara una palabra clave que el validador no entiende, falla al cargarlo en vez de validar a medias. Las pruebas comparan su veredicto con el de `jsonschema` (dependencia solo de desarrollo) sobre el ejemplo del paquete y unas 46 variantes inválidas.

## Datos de prueba del recorrido

El Odoo falso del recorrido de extremo a extremo (`tests/e2e_server.py`) tiene ahora un asiento de apertura de 20.000 € en el banco de Empresa Demo. Sin él la tesorería salía «sin datos» y no se probaban la gráfica ni la tabla. Sus facturas de prueba no llevan importe pendiente, así que la previsión del recorrido es plana: los cobros y pagos se prueban en `tests/test_af2_tesoreria.py`.

## Qué no hace

- No hay conversación ni explicación en texto: AF2-05 y AF2-06.
- No se elige un conjunto de supuestos desde la pantalla: el escenario adverso se ejecuta por API hasta que exista el simulador (AF2-08).
- Las tarjetas de análisis no entran en «Personalizar» (ordenar y ocultar): van siempre debajo de los elementos de informes, por orden de alta.
- No se actualizan solas al sincronizar: `on_data_change` queda guardado en la definición, pero hoy se actualiza con el botón.
