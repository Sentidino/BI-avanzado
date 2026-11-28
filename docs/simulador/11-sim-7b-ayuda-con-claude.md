# SIM-7b: ayuda con Claude en el simulador

Segunda mitad de SIM-7 (la primera, la exportación, es SIM-7a). Sección 4.5 del diseño: un «Pregúntame»
que **explica** los resultados y **guía** la entrada de datos, sin calcular nada.

- Código: herramienta `simulador` en `lib/assistant/tools.ts`, lo que ve Claude en
  `lib/assistant/simulador-compact.ts`, instrucciones en `lib/assistant/prompt.ts`, contexto de la
  página en `components/assistant/chat.tsx`, y el panel `components/simulador/ask-help.tsx`.
- Pruebas: `lib/assistant/simulador-tool.test.ts` (21, con el bucle completo y un modelo guionado) y el
  recorrido de extremo a extremo del simulador, con el Claude falso de las pruebas.
- No hay llamadas nuevas a la API de Anthropic: la herramienta usa el mismo bucle, SDK y opciones que el
  resto del asistente. Lo que cambia es una herramienta más y el texto de las instrucciones.

## Cómo funciona

El usuario pulsa una pregunta de partida («¿Qué ha cambiado y por qué?», «¿Dónde pongo la paga
extra?»…) en el laboratorio o en el asistente de siete pasos, o abre el botón «Preguntar» de siempre
estando en la página de un plan. La pregunta sale con el **plan** de la página y, desde el laboratorio, con
las **palancas que tiene movidas**. Claude lee con la herramienta `simulador` y responde; la respuesta
no se enseña hasta que **cada cifra** sale de lo que devolvió una herramienta.

| `tipo` | Qué devuelve (todo del motor) |
| :--- | :--- |
| `plan` | El plan simulado sin tocar nada, mes a mes (ventas, resultado, caja), avisos y datos del plan |
| `escenario_actual` | Lo que el usuario tiene movido ahora, frente al plan: diferencias y efecto de cada palanca |
| `escenarios` | Los escenarios guardados, con si siguen vigentes y sus cifras de cuando se guardaron |
| `comparar` | De 2 a 3 escenarios recalculados con el plan actual y con las diferencias frente al primero |
| `probar` | Una hipótesis que propone Claude («¿y si subo los precios un 5 %?»): se simula y **no se guarda** |

## Reglas que se respetan

- **La IA no calcula ni inventa** (regla 3). Las cifras salen de `simulador`; las instrucciones
  prohíben sumar, restar o sacar porcentajes («No sumes, no restes…»). Una cifra sin respaldo se rechaza,
  se pide corregir y, si insiste, no se enseña. Hay pruebas del bucle completo: la correcta se enseña, la
  inventada no llega a pantalla y la corregida sí.
- **Solo lectura.** Claude no mueve palancas ni guarda: `probar` simula y avisa de que es una hipótesis
  que el usuario puede reproducir en el laboratorio y guardar con su botón.
- **Quién la usa.** Exige el módulo del simulador (por usuario), no existe con ámbito de cartera
  comercial, usa el **usuario de la sesión** (nunca uno que venga en la petición) y los planes ajenos no
  existen (404 del motor, que la herramienta devuelve como texto sin inventar nada).
- **Se puede apagar.** Ajustes → Simulador → «Ayuda con Claude»: apagada, la herramienta responde que
  está desactivada y el panel no se pinta.
- **Sin clave, el módulo funciona entero.** «Pregúntame» solo se pinta con la ayuda activada **y** con
  clave y modelo de Claude configurados. El e2e comprueba que apagarla deja el laboratorio completo.
- **Límite diario.** Cuenta contra el límite del asistente (misma ruta, `dailyLimit`) y queda
  registrada y auditada como cualquier otra pregunta.
- **Contexto acotado.** El plan y las palancas llegan validados en tamaño; las palancas no se copian en
  el texto del mensaje (solo se avisa de que hay), y el motor las valida enteras al simular.
- **Cada cifra, con su etiqueta.** Las respuestas llaman «simulación» a lo que es y no dan consejo fiscal.

## Guía de entrada de datos

Las instrucciones recogen los siete pasos del asistente (Tu empresa, Lo que vendes, Lo que te cuesta
vender, Tu equipo, Tus gastos fijos, Inversiones y préstamos, Cobros y pagos) y los conceptos del glosario
de la propia pantalla (pagas, coste de empresa, caja, resultado…), para que la explicación de Claude sea la
misma que la ayuda de cada paso. **No se escribe ningún porcentaje legal**: del coste de empresa se explica
qué es y, si el usuario no lo sabe, se le manda a su histórico o a su asesoría (decisión del diseño).

## Decisiones tomadas (por delegación)

1. **Una herramienta con cinco tipos** y no cinco herramientas: el modelo elige por la pregunta y las
   instrucciones quedan en un solo sitio.
2. **`probar` sí se permite** aunque el diseño dice «propone la palanca»: la cuenta la hace el motor
   igualmente y el resultado se marca como hipótesis no guardada. Responde a «¿y si…?» sin que Claude
   calcule nada.
3. **Las palancas del usuario viajan del navegador**, no se guardan en el servidor: así Claude explica lo
   que se ve en pantalla aunque no esté guardado, y se revalidan en el motor.
4. **Reutiliza el panel del asistente** (el mismo chat, verificador y límite) en lugar de un chat nuevo
   dentro del módulo.

## Fuera de esta fase

Que Claude guarde escenarios o rellene el plan (sería escritura: no). Ayuda en la pantalla del plan sin
laboratorio ni asistente, y la evaluación con la batería de preguntas reales, que se hace en SIM-9 junto
con la medición de coste.
