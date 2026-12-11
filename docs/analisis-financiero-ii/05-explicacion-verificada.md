# AF2-05 · Explicación verificada de un análisis

La explicación en texto de un análisis de «Análisis financiero II». Claude redacta; **las cifras no las escribe Claude**. Cada importe, fecha de semana o número sale del paquete de resultados de esa ejecución, y cada frase se comprueba antes de enseñarla.

## Qué ve el usuario

En la pantalla de cada análisis (hoy, Tesorería a 13 semanas) aparece la sección **Explicación**:

| Parte | Qué contiene |
| :--- | :--- |
| Respuesta | La respuesta a la pregunta del análisis, en dos o tres frases |
| Qué dicen los datos | Hechos con su naturaleza (dato real, previsión o dato registrado a mano) y sus fuentes |
| Hipótesis a comprobar | Lo que podría ser cierto, con el dato que lo confirmaría. Nunca se presenta como hecho |
| Acciones propuestas | Responsable, plazo y condición. Si ningún hecho mide su impacto, se dice «pendiente de simular» |
| Lo que no se puede afirmar | Las limitaciones del análisis, en palabras |
| En la gráfica | Qué punto de la gráfica conviene mirar |

El botón **Explicar con IA** pide la explicación. **Volver a explicar** la rehace. Recargar la pantalla enseña la última explicación guardada **sin volver a llamar a la IA**.

Si la explicación viene de la plantilla, la sección lo dice: «Texto de plantilla, sin IA». Es el mismo contenido, escrito por el motor con los mismos hechos.

## Cómo se verifica

Claude responde con una herramienta (`redactar_explicacion`) con claves cerradas. Antes de guardar nada, el servidor (`apps/web/src/lib/af2-narrative.ts`, `verifyDraft`) comprueba:

1. **Forma.** Solo las claves previstas, con sus límites de longitud.
2. **Estado.** La explicación no dice nada que el análisis no permita: el estado lo pone el paquete, no el modelo.
3. **Cifras solo por marcadores.** Un número escrito a mano en cualquier texto hace rechazar la respuesta. Un marcador `{id}` solo puede usar un hecho citado en ese mismo texto, y ese hecho debe tener valor: un dato que falta se dice que falta, nunca como cero.
4. **Referencias.** Cada hecho, evidencia, hipótesis, impacto y gráfica existe en el paquete de la misma ejecución.
5. **Tipo por naturaleza.** Cada frase toma el tipo (observado, estimado, declarado) del hecho que cita; el modelo no lo elige.

Si algo falla, Claude recibe los motivos y vuelve a intentarlo (hasta tres intentos, el bucle común del asistente).

Después, un segundo modelo con el prompt de revisión de cifras (P09) compara cada frase con los valores de sus hechos y da un veredicto: **pass**, **revise** o **insufficient**. Lo que no es *pass* **no se enseña** y la pantalla dice cuántas frases no han pasado. Si la respuesta principal no pasa, se cambia por la de plantilla y se dice.

Si la redacción o la revisión no llegan a pasar, se muestra el **texto de plantilla** con un aviso. Si la IA no está configurada, la explicación es de plantilla desde el principio.

Si la llamada a Claude no llega a tener respuesta (clave, límite de peticiones, red), no se guarda nada y la pantalla muestra el motivo.

## Dónde se guarda

Tabla `af2_claims` (migración `0064`), una fila por frase, agrupadas por `narracion`. Solo crece: un trigger impide modificar una fila, igual que las ejecuciones. Cada fila lleva sus referencias, su veredicto, su fuente (IA o plantilla) y el aviso.

El motor vuelve a comprobar las referencias al recibir la explicación (`engine/af2/narracion.py`): si una referencia no existe en el paquete de esa ejecución, o el estado no coincide, la explicación se rechaza con 422. Una explicación pertenece a una ejecución: si los datos cambian, la pantalla calcula una ejecución nueva y **no** enseña la explicación de la anterior.

| Ruta | Qué hace |
| :--- | :--- |
| `POST /af2/run/{id}/narracion` | Guarda una explicación verificada. Rechaza lo que no cuadra con su ejecución |
| `GET /af2/run/{id}/narracion` | La última explicación guardada de la ejecución, o `null` |

## Registro de uso y auditoría

Cada explicación pedida a Claude queda en `assistant_log` con sus tokens, su coste y su resultado, y en la auditoría como `analisis.explicado` (quién, qué ejecución y de qué fuente salió el texto).

## Qué no hace

- **No hay preguntas libres.** La explicación responde a la pregunta fija del análisis. Preguntar durante el análisis, y las declaraciones del usuario, son AF2-07.
- **No simula.** Las acciones quedan como propuestas; el efecto de un cambio se calcula en el simulador (AF2-08).
- **No cambia cifras.** Si la conversación pide otro periodo o parecer, el análisis conserva su corte y sus importes.

## Desviaciones respecto al plan

- La revisión de cifras es un **segundo modelo**, no un control solo determinista: el plan lo pedía (P09) y la verificación determinista no alcanza el sentido de una frase.
- El bucle de redacción tiene **tres intentos** (el común del asistente), no dos.
- El prompt del consultor es la versión condensada del documento 02 (sección B, con la política de la sección E). Las plantillas P01 y P07 no se usan aquí: P01 es la conversación y P07 la fijación, que ya existe en AF2-04.

## Verificado

- Motor: `tests/test_af2_narracion.py` (8): guardar y releer, la explicación más reciente es la vigente, lo que no cuadra con la ejecución no se guarda (estado, gráfica, referencias inventadas, afirmación sin motivo), aislamiento entre clientes y registro que solo crece.
- Web: `src/lib/af2-narrative.test.ts` (13): cifras escritas a mano, marcadores sin cita, marcadores a hechos sin dato, referencias inexistentes, gráfica y frase juntas, esquema cerrado, límites de texto, hipótesis con comprobación, acciones sin impacto medido, plantilla que solo usa hechos del análisis, sin dato de colchón no se inventa una semana, y que solo se enseña lo que pasa la revisión.
- Extremo a extremo (`e2e/recorrido.spec.ts`, pantalla de tesorería): el servidor de pruebas (`e2e/fake-anthropic.mjs`) escribe primero una cifra a mano, que debe rechazarse, y después marcadores; el revisor marca la acción como no sostenida. Se comprueba el texto con su cifra resuelta (`−130.000,00 €`), que la acción no se enseña, el aviso y que recargar no pide otra explicación.
