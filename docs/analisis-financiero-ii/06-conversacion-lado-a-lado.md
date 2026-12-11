# AF2-06 · Gráfica y conversación lado a lado

La pantalla de la tesorería a 13 semanas pone la gráfica a la izquierda y la conversación a la derecha, sobre el mismo análisis. Elegir una semana la marca en las dos.

## Qué ve el usuario

| Parte | Qué hace |
| :--- | :--- |
| Selector «Semana del análisis» | Elige una semana de la serie base. Es la alternativa accesible al clic |
| Gráfica | Clic en una columna (o en la semana del selector) marca la semana con una línea vertical |
| Valores de la semana | Caja antes de financiación y colchón de esa semana; lo que el paquete no trae sale como «Pendiente» |
| Conversación | Tres acciones: «Explícame el cambio», «Enséñame el cálculo» y «Probar otro escenario». Hablan de la semana elegida si la hay |
| Campo de pregunta | Visible y desactivado: las preguntas libres llegan con AF2-07 |

Con una semana elegida, el panel dice «Hablamos de Semana N» y se puede quitar la selección.

## De dónde sale cada respuesta

Nada pasa por un modelo: las respuestas salen del paquete de resultados y de la explicación ya guardada (`apps/web/src/lib/af2-conversation.ts`).

| Acción | Respuesta |
| :--- | :--- |
| «Explícame el cambio» | La respuesta y los datos verificados de la explicación de AF2-05. Si no hay explicación guardada, dice cómo pedirla («Explicar con IA») |
| «Enséñame el cálculo» sin semana | Los hechos del resumen con su naturaleza (dato real, previsión o dato registrado a mano) y sus fuentes, más la explicación de la fórmula en palabras |
| «Enséñame el cálculo» con semana | La caja antes de financiación y el colchón de esa semana, de la serie base del paquete |
| «Probar otro escenario» | Dice que el escenario adverso necesita un conjunto de supuestos guardado; eso llega con el simulador (AF2-08). No inventa un escenario |

## Reglas

- **Ninguna cifra se calcula en el panel.** Los valores son los del paquete; un valor que no viene es «Pendiente», nunca cero.
- **La reserva y la línea de cada semana no vienen en el paquete por separado.** La fórmula lo dice: el colchón ya las descuenta.
- **La conversación no guarda nada.** Recargar la pantalla empieza otra vez por el mensaje de apertura. Las declaraciones del usuario y su memoria son AF2-07 y AF2-15.
- **La conversación es accesible con teclado.** El registro de mensajes tiene foco propio y nombre; las acciones son botones, y la semana se elige también desde una lista.

## Qué no hace (todavía)

- **Preguntas libres.** El campo está desactivado a propósito hasta AF2-07 (pregunta del consultor, estado «clarify» y declaraciones).
- **«Preguntar sobre este punto» en una hoja inferior para móvil.** En móvil la conversación va debajo de la gráfica, sin hoja. Es un ajuste pendiente.
- **Detalle al pasar el puntero.** La selección se hace con el clic o con la lista; la tarjeta de detalle es la de valores de la semana.
- **Otras gráficas.** Solo la gráfica principal tiene conversación; las demás siguen debajo, cada una con su tabla.

## Verificado

- `src/lib/af2-conversation.test.ts` (8): semanas de la serie base; valores pendientes y no cero; «Enséñame el cálculo» por semana y del análisis completo; «Explícame el cambio» sin explicación y con ella (solo lo que pasó la revisión); «Probar otro escenario» honesto; mensaje de apertura.
- Extremo a extremo (`e2e/recorrido.spec.ts`, pantalla de tesorería): elegir la semana 1, pedir su cálculo (caja de 20.000,00 € y colchón de −130.000,00 €), probar el escenario y comprobar que la pregunta libre está desactivada. La auditoría de accesibilidad en claro, oscuro y 390 px pasa; antes de corregirla, marcó la lista de mensajes (elementos de lista sin lista y área con desplazamiento sin foco) y se corrigió.
