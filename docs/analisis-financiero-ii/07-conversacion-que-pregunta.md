# AF2-07 · Conversación que pregunta y declaraciones del usuario

La conversación de un análisis acepta preguntas libres. La respuesta sale de los datos de esa ejecución: Claude redacta con marcadores, el servidor pone las cifras y un segundo modelo revisa cada cifra. Si falta un dato que cambia la respuesta, Claude lo pide con sus opciones. Lo que la persona registra se guarda aparte y **nunca cambia las cifras del análisis**.

## Qué ve el usuario

| Parte | Qué hace |
| :--- | :--- |
| Campo «Tu pregunta» | Pregunta libre sobre el análisis abierto (500 caracteres). La empresa es la del análisis, no la del selector |
| Respuesta | Texto con sus cifras resueltas por el motor, las limitaciones del análisis y, si hace falta, la aclaración |
| Aclaración | La pregunta concreta, por qué cambia la respuesta y lo que se desbloquearía. Opciones: botón, o un campo de importe o de fecha con «Registrar». «No lo sé» está siempre |
| Declaraciones | Lo que la persona registra aparece como «Declaración anterior» al volver a la pantalla. Cada una dice que afecta solo a esta conversación |

Las acciones de AF2-06 («Explícame el cambio», «Enséñame el cálculo», «Probar otro escenario») siguen igual.

## Cómo se responde

Claude recibe el paquete de la ejecución, la pregunta, la semana elegida y las declaraciones, todo como datos. Responde con la herramienta `responder_pregunta`, de claves cerradas (`web/src/lib/af2-pregunta.ts`). El servidor comprueba:

1. **Estado.** Solo hay aclaración si el estado es `clarify`. Un `ok` no se acepta si el análisis está parcial o sin datos.
2. **Cifras solo por marcadores.** Un número escrito a mano en la respuesta o en la aclaración hace rechazar la respuesta. Un marcador solo usa un hecho citado, con valor.
3. **Referencias.** Cada hecho citado existe en el análisis.
4. **Revisión de cifras.** Si la respuesta cita hechos, un segundo modelo la compara con sus valores. Si no pasa, no se enseña: se dice que no se puede responder con garantía.

Si Claude no consigue una respuesta válida en tres intentos, o no hay IA configurada, la respuesta es la de «no puedo responder con garantía», con el cálculo y la explicación guardada como alternativa. Nunca se enseña una cifra sin comprobar.

## Declaraciones

Tabla `af2_statements` (migración `0065`), solo de añadir. Cada declaración tiene texto, cantidad y unidad (moneda, días o fecha) o fecha referida, y su alcance: `conversacion` (la de ahora) o `propuesta_memoria` (reservado para la memoria, AF2-15).

| Regla | Dónde |
| :--- | :--- |
| Una cantidad lleva unidad, y la unidad, cantidad; una fecha necesita la fecha; un importe nunca es negativo | `engine/af2/declaraciones.py` |
| Máximo 50 por análisis | `engine/af2/declaraciones.py` |
| Un análisis de otro cliente responde 404 | `POST` y `GET /af2/run/{id}/declaraciones` |
| Ninguna cifra del análisis cambia por una declaración | Por diseño: las cifras salen de Odoo y del cálculo, no de la conversación |

Lo que la persona escribe como importe o fecha se entiende en formato español (`40.000,50`), se normaliza antes de guardarse y se muestra con su formato.

## Qué no hace (todavía)

- **No simula.** Una declaración como «pagan el 20» queda registrada, pero su efecto en la caja se verá en una simulación en copia (AF2-08).
- **No llega a la memoria.** `alcance = propuesta_memoria` existe en la tabla, pero nada lo usa hasta AF2-15.
- **No guarda la conversación.** Recargar muestra las declaraciones; los mensajes y las respuestas son de la sesión de la pantalla.
- **No cambia de empresa.** Si se cambia el selector de la cabecera, el análisis abierto sigue siendo el de su empresa.

## Desviaciones y límites conocidos

- La revisión de cifras es un segundo modelo, como en AF2-05. Una cifra correcta asociada a **otro concepto** (el caso «la caja creció un 10 %» del documento 03) solo la para la revisión, no una comprobación determinista. Eso es un límite real.
- Las preguntas se registran en `assistant_log` con su texto, como las del asistente. La auditoría (`analisis.preguntado`) no guarda el texto de la pregunta.
- La prueba de cambio de empresa con una semana elegida (el caso del documento 03) queda cubierta por diseño, pero **no está probada** con dos empresas en extremo a extremo.

## Verificado

- Motor: `tests/test_af2_declaraciones.py` (8 pruebas) y `tests/test_migrations.py`, `test_aislamiento_sql.py`, `test_autorizacion_endpoints.py`: 386 pruebas en verde.
- Interfaz: `src/lib/af2-pregunta.test.ts` (7): respuesta con marcadores, aclaración solo con `clarify`, `ok` no permitido en análisis parcial, cifras a mano rechazadas (también en la aclaración), marcadores solo sobre hechos citados, máximo tres opciones. `src/lib/af2-conversation.test.ts` (importes en formato español). 569 pruebas en verde.
- Extremo a extremo: pregunta sobre nóminas (la primera respuesta con una cifra a mano se rechaza y la segunda pasa); pregunta sobre el cobro grande (aclaración con importe, registro, «Afecta solo a esta conversación», declaración anterior tras recargar). Auditoría de accesibilidad en claro y oscuro pasa sobre el panel con la aclaración.
