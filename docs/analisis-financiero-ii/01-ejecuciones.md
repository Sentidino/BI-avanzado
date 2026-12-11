# AF2-01 · Ejecuciones y paquete de resultados

Primera pieza de código de «Análisis financiero II», solo en el motor. No hay pantalla todavía ni ninguna plantilla activa: esta tarea deja el contrato sobre el que se apoyan las siguientes.

## Qué hace

1. **Registro de plantillas de cálculo** (`engine/af2/plantillas.py`). Una plantilla es un cálculo con nombre, versión y parámetros admitidos. Están registradas las diez de los informes I01 a I10, **todas desactivadas**: cada una se activa dándole su cálculo cuando esté implementado y verificado (AF2-03 en adelante). Una plantilla desactivada responde 409 y no devuelve cifras de ejemplo.
2. **Ejecución** (`engine/af2/ejecuciones.py`). El motor resuelve lo que no decide ni la IA ni el navegador (la empresa, su moneda, la fecha de corte y el estado de los datos), llama al cálculo y guarda el resultado.
3. **Paquete de resultados** (`engine/af2/paquete.py`). Lo único que verán quien redacta y quien dibuja.
4. **Previsiones emitidas** (`engine/af2/emisiones.py`). Cada previsión se guarda tal como salió, con su fecha, para poder medir después el acierto (I07).

## Rutas

Todas exigen el secreto compartido y `X-Tenant-Id`, como el resto del motor.

| Ruta | Qué hace |
| :--- | :--- |
| `GET /af2/templates` | Plantillas registradas (identificador, informe, pregunta, alias de métrica, grano, series, gráficas, versión, si está disponible y el esquema de sus parámetros) y los códigos de salida parcial |
| `POST /af2/run` | Ejecuta una plantilla. Cuerpo: `plantilla`, `empresa` (obligatoria, una sola), `parametros`, `corte` (opcional) y `user_id` (opcional). Responde 201 con el paquete |
| `GET /af2/run/{id}` | Devuelve el paquete de una ejecución. Con `?empresa=`, solo si es de esa empresa |

Respuestas que no son un paquete: 404 (plantilla desconocida, empresa que no existe o ejecución que no es de este cliente o de esa empresa), 409 (plantilla desactivada o cliente sin ninguna sincronización correcta) y 422 (parámetros que la plantilla no admite, fecha mal escrita o campos de más).

**Conocer el identificador no basta.** El de una ejecución es un UUID aleatorio, y otro cliente u otra empresa reciben 404, igual que si no existiera.

## El paquete

```json
{
  "run_id": "…", "plantilla": "weekly_liquidity", "version_plantilla": "1", "informe": "I05",
  "estado": "partial",
  "perimetro": {"tipo": "company", "empresa_id": 1, "empresa": "…"},
  "corte": "2026-12-09", "moneda": "EUR", "sincronizado": "2026-12-09T07:30:00+00:00",
  "parametros": {}, "periodo_comparable": null, "fuentes": [], "conciliacion": "no_medida",
  "supuestos_version": null,
  "hechos": [{"id": "colchon_min", "etiqueta": "…", "valor": null, "unidad": "moneda",
              "naturaleza": "estimado", "fecha": null, "comparacion": null, "cobertura": null,
              "evidencias": ["reserva_v1"]}],
  "series": [{"id": "caja_base", "etiqueta": "…", "grano": "semana", "eje": "Semana",
              "unidad": "moneda", "escenario": "base",
              "puntos": [{"x": "2027-01-10", "etiqueta": "Semana 1", "valor": "380000.00",
                          "estado": "previsto"}]}],
  "graficas": [{"id": "caja_semanal", "tipo": "lineas", "titulo": "…", "series": ["caja_base"],
                "umbral": "0.00", "umbral_etiqueta": "Reserva operativa cubierta"}],
  "evidencias": [{"id": "reserva_v1", "tipo": "configuracion", "etiqueta": "…", "referencia": {}}],
  "limitaciones": [{"codigo": "sin_reserva_operativa", "mensaje": "…", "afecta": ["colchon_min"],
                    "detalle": "reserva operativa"}],
  "huella": "…64 caracteres…", "creado": "…"
}
```

Reglas que el motor comprueba al construirlo (si una plantilla las incumple es un error de programación y no se guarda nada):

- **Importes y demás valores, en `Decimal`** y, en JSON, como cadenas con los decimales de su unidad (dos en moneda, porcentaje, puntos y veces; ninguno en días, semanas, meses y unidades). Un `float` se rechaza.
- **Lo desconocido es `null`**, nunca cero. No sale «-0.00».
- **Identificadores únicos** de hechos, series, gráficas y evidencias, en minúsculas.
- **Toda referencia existe en el mismo paquete**: las evidencias de un hecho, las series de una gráfica y lo que afecta una limitación. Es lo que permitirá a AF2-05 comprobar que la narración solo cita hechos de su ejecución.
- **Una gráfica no mezcla unidades** (sin dobles ejes).
- **Los códigos de limitación son una lista cerrada** (`LIMIT_CODES`), cada uno con su explicación en lenguaje llano.

### Estado

| Estado | Cuándo |
| :--- | :--- |
| `ok` | Hay cifras y ninguna limitación |
| `partial` | Hay cifras y alguna limitación: se conserva lo acreditado y se dice qué falta |
| `missing` | No hay ninguna cifra que enseñar (ningún hecho con valor ni punto con valor). Una serie sin valores no se dibuja como una línea de ceros |

`clarify` es un estado de la narración (AF2-05 y AF2-07), no de la ejecución.

### Códigos de salida parcial

`sin_datos`, `sin_saldo_inicial`, `datos_desactualizados`, `cuadre_pendiente`, `balance_no_cuadra`, `periodo_incompleto`, `historia_insuficiente`, `sin_coste_fiable`, `sin_tipo_de_cambio`, `conciliacion_no_medida`, `pendiente_a_hoy`, `inversion_no_pagada`, `sin_reserva_operativa`, `sin_lineas_de_credito`, `sin_calendario_de_deuda`, `sin_presupuesto`, `sin_previsiones_guardadas`, `supuesto_caducado`, `ebitda_no_positivo`, `sin_tasa_de_descuento`, `sin_precio` y `perimetro_parcial`.

Dos los añade el propio motor, sin que la plantilla tenga que acordarse: `datos_desactualizados` (el corte pedido es posterior a la última sincronización correcta; el detalle dice de qué día es) y `cuadre_pendiente` (algún periodo no cuadra con Odoo).

### Corte

Sin `corte`, se usa el día de la última sincronización correcta (hora de Madrid) y se devuelve la fecha resuelta. Con `corte`, esa fecha de negocio.

### Empresa

Una ejecución es **siempre de una sola empresa**: no existe «todas». La interfaz pasará la seleccionada en la cabecera; una consulta fijada pasará la suya.

## Tablas (migración `0060`)

| Tabla | Qué guarda |
| :--- | :--- |
| `af2_runs` | Una fila por ejecución: empresa, plantilla y versión, parámetros, corte, versión de supuestos, estado, códigos, el paquete entero, su huella y quién la pidió |
| `af2_forecast_issues` | Una fila por previsión emitida: serie o tesorería, escenario, fecha de emisión, grano, horizonte, método, los puntos (periodo y valor) y un detalle (el error que tenía el modelo ese día) |

Las dos **solo crecen**: un disparador impide modificar una fila. La **huella** de una ejecución es la del contenido del paquete sin el identificador ni la hora: dos ejecuciones con el mismo resultado tienen la misma huella, y así se sabrá si un panel ha cambiado. Desde AF2-04, pedir una ejecución cuyo resultado ya existe (misma empresa, plantilla, versión, corte y huella) **devuelve la que había** en vez de guardar otra: recargar una pantalla o pulsar «Actualizar» sin datos nuevos no llena la tabla.

Las dos se borran al cambiar de Odoo o al empezar de cero (`ODOO_DERIVED_TABLES`), porque se calcularon con la copia borrada. Entran en la exportación y en el borrado completo del cliente como cualquier tabla con `tenant_id`.

## Previsiones emitidas

Hasta ahora cada sincronización recalculaba las previsiones y sobrescribía las anteriores. Desde esta tarea, `engine/forecast/store.py` guarda además una copia mínima de cada previsión recién calculada:

- Series mensuales: una emisión por serie, con su modelo y su error de validación.
- Tesorería a 13 semanas: una emisión por escenario (`prudente`, `esperado`, `optimista`), con el saldo de cada semana.
- Como mucho **una al día** por serie y escenario, y solo **si los puntos han cambiado**: una previsión que no cambia no es una emisión nueva.
- Si guardar la emisión falla, la previsión se calcula igual y queda un aviso en el registro.

`empresa_id` queda vacío en estas emisiones porque las previsiones de hoy suman todas las empresas. Cuando la tesorería pase a calcularse por empresa (AF2-03, decisión 9), cada emisión llevará la suya.

No se calcula todavía el acierto: eso es AF2-13. Aquí solo se empieza a guardar la historia.

## Qué no hace

- Ninguna plantilla calcula nada todavía: I05 llega con AF2-02 y AF2-03.
- No hay pantalla, ni IA, ni consulta fijada.
- No comprueba permisos de usuario: como en el resto del motor, eso lo hace la interfaz, que es la única que lo llama.

## Verificado

`tests/test_af2_ejecuciones.py` (23 pruebas), con una plantilla de pruebas que se registra solo durante el test:

- Formato de los valores: decimales por unidad, sin «-0.00», `null` para lo desconocido y rechazo de `float` y de valores no finitos.
- Estado `ok`, `partial` y `missing`, incluida la serie sin valores.
- Ocho paquetes con referencias rotas (evidencia, serie o destino de una limitación que no existe, identificador repetido o mal escrito, unidad o código desconocidos, gráfica con unidades mezcladas) se rechazan.
- La huella no depende del identificador ni de la hora.
- Las diez plantillas están registradas y desactivadas; ejecutarlas da 409 y no deja ninguna fila.
- Ejecutar guarda el paquete; leerlo devuelve exactamente lo mismo; el mismo cálculo da la misma huella.
- Salida parcial con el hecho pendiente a `null` y su limitación; salida sin cifras con estado `missing` y sin serie.
- Limitaciones que añade el motor: datos atrasados y cuadre pendiente.
- Otro cliente, otra empresa, un identificador inventado y uno mal escrito no leen la ejecución.
- Empresa que no existe, «todas», parámetros que la plantilla no admite, fecha mal escrita y campos de más se rechazan sin dejar fila.
- Sin ninguna sincronización correcta no hay ejecución.
- Una ejecución y una emisión no se pueden modificar.
- Emisiones: se guarda lo emitido con importes como cadenas; no se duplica el mismo día ni con los mismos puntos; una previsión no disponible no deja emisión.

Además: `tests/test_forecast.py` comprueba que recalcular las previsiones deja las emisiones de tesorería y que repetirlo no las duplica; las pruebas generales de migraciones (modelos y migración coinciden, se puede deshacer, toda tabla lleva `tenant_id`, nada es coma flotante), de autorización de todas las rutas y de aislamiento del SQL cubren el módulo nuevo.

No se ha probado contra un Odoo real ni en el despliegue de Vercel.
