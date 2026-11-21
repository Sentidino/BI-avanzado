# Asistente de IA

Panel de chat disponible en toda la aplicación (botón **Preguntar**, abajo a la derecha), página
**Preguntar** y botón **Preguntar** en cada gráfica. El usuario pregunta en lenguaje normal y recibe
una conclusión, una gráfica o tabla y el desplegable «Cómo se ha calculado».

## Cómo funciona

```
navegador ── POST /api/asistente ──▶ apps/web (route handler)
                                        │  SDK oficial de Anthropic, streaming
                                        ▼
                                     Claude ◀── herramientas de solo lectura ──▶ motor (POST /query…)
                                        │
                                        ▼
                         verificación de cifras ──▶ respuesta al navegador
```

La clave (`ANTHROPIC_API_KEY`) y el modelo (`CLAUDE_MODEL`) se leen en el servidor y no llegan al
navegador. Claude no tiene acceso a la base de datos ni a Odoo: solo a estas herramientas, que
pasan por el motor con el cliente de la sesión del usuario.

| Herramienta | Qué hace |
| :--- | :--- |
| `consultar` | Llama a `POST /query`. Es la única fuente de cifras |
| `valores_dimension` | Resuelve un nombre («el cliente Acme») a su identificador |
| `detalle` | Apuntes o facturas que componen una cifra |
| `mostrar_grafica` | Enseña una consulta ya hecha con los componentes del dashboard |

`prevision` y `proponer_informe` no existen todavía: llegan con las fases 7 y 8.

## Verificación de cifras

El texto de Claude no se enseña hasta comprobarlo. El servidor extrae cada número de la respuesta
(«1.234,56 €», «12,5 %», «45,8 k€») y exige que coincida, con el redondeo con que está escrito, con
algún valor devuelto por una herramienta en esa conversación. No se exigen los números que el
usuario escribió en su pregunta ni los enteros pequeños sin unidad.

Si alguna cifra no tiene respaldo, se le devuelve la respuesta a Claude para que la corrija, hasta
dos veces. Si insiste, la respuesta no se muestra: el usuario ve un aviso y los datos tal como los
devolvió el motor. Mientras tanto ve el progreso («Consultando ingresos…»), no el texto.

Consecuencia: el asistente no puede dar una diferencia o un porcentaje que haya calculado él. Los
pide con `comparacion`, que los devuelve ya calculados por el motor.

## Contexto

Con cada pregunta viajan la página, el periodo, la comparación, la empresa y los filtros cruzados
activos, y el elemento sobre el que se pulsó «Preguntar». Si la pregunta no dice periodo, Claude usa
el del panel y lo declara.

## Coste y abuso

| Control | Valor por defecto | Variable |
| :--- | :--- | :--- |
| Preguntas por usuario y día | 50 | `ASSISTANT_DAILY_LIMIT` |
| Tokens por pregunta | 250.000 | `ASSISTANT_TOKEN_LIMIT` |
| Pasos por pregunta | 10 | — |
| Profundidad de razonamiento | `medium` | `ASSISTANT_EFFORT` |

Cada pregunta deja una fila en `assistant_log` (cliente, usuario, pregunta, modelo, tokens, coste,
herramientas, resultado y duración). La respuesta no se guarda. **Ajustes > Asistente** resume el
uso de los últimos 30 días. El coste se calcula con las tarifas públicas de Anthropic.

Las instrucciones, las herramientas y el catálogo de métricas forman un prefijo fijo que se guarda
en la caché de prompts de Anthropic; el contexto de cada pregunta va aparte para no invalidarla. El
catálogo va en las instrucciones, no como herramienta, porque es igual en todas las preguntas.

Todos los roles ven hoy las mismas páginas, así que el asistente responde lo mismo a todos, siempre
dentro del cliente de su sesión. Si en el futuro un rol deja de ver una página, hay que restringir
aquí las métricas correspondientes.

## Evaluación

`apps/web/src/lib/assistant/eval-questions.ts` tiene 40 preguntas de negocio. La cifra esperada no
está escrita: se calcula en cada ejecución con una consulta directa al motor, así la batería vale
para los datos de cualquier cliente. Se mide, por pregunta:

- **cifra**: la respuesta contiene la cifra esperada (y el nombre, en las preguntas de «quién»);
- **métrica**: alguna consulta usó una de las métricas válidas;
- **periodo**: esa consulta usó el periodo esperado;
- **verificada**: no quedó ninguna cifra sin respaldo.

Se ejecuta en **Ajustes > Asistente**, con la clave del servidor. Objetivo: al menos 36 correctas y
ninguna sin verificar.

### Resultado

Primera ejecución con una clave real, el 21 de noviembre de 2026, con `claude-sonnet-5-5` y esfuerzo
`medium`, sobre los datos reales del primer cliente:

| Medida | Resultado |
| :--- | :--- |
| Correctas | 37 de 40 (objetivo: 36) |
| Cifra | 38 de 40 |
| Métrica | 39 de 40 |
| Periodo | 40 de 40 |
| Sin verificar (cifras sin respaldo) | 0 |
| Coste medio por pregunta | 0,068 $ |
| Coste de la pasada completa | 2,73 $ |

Los tres fallos y qué se hizo con cada uno:

- **16 y 17, plazos medios de cobro y de pago.** El asistente consultó «del 1 de enero a hoy» y la
  batería esperaba «el año completo». La diferencia destapó un error del motor: multiplicaba por
  todos los días del periodo, incluidos los que aún no han pasado, e inflaba el plazo. Corregido en
  el motor: solo cuentan los días transcurridos. La respuesta del asistente era la buena.
- **27, clientes que deben más de 90 días.** La respuesta era correcta, pero la obtuvo leyendo las
  facturas pendientes en vez de con la métrica. La batería acepta ahora los dos caminos.

Segunda ejecución el mismo día, tras corregir el motor y pasar el catálogo de métricas a las
instrucciones en caché:

| Medida | Primera | Segunda |
| :--- | :--- | :--- |
| Correctas | 37 de 40 | 39 de 40 |
| Cifra | 38 de 40 | 40 de 40 |
| Métrica | 39 de 40 | 40 de 40 |
| Periodo | 40 de 40 | 39 de 40 |
| Sin verificar | 0 | 0 |
| Coste medio por pregunta | 0,068 $ | 0,0105 $ |
| Coste de la pasada completa | 2,73 $ | 0,42 $ |

El coste por pregunta baja un 85 %. El único fallo:

- **35, ingresos de los últimos doce meses.** El asistente tomó 365 días hacia atrás desde hoy y
  la batería esperaba lo mismo que el filtro «Últimos 12 meses» del panel: los doce meses naturales
  que terminan en el mes en curso. La cifra coincidía porque no había ingresos en los días de
  diferencia. Las instrucciones dicen ahora que «últimos N meses» son meses naturales, como en el
  panel, para que el asistente y el dashboard den siempre la misma cifra.

Entre 31.000 y 63.000 tokens por pregunta. La mayor parte era el catálogo de métricas, que el
asistente pedía entero en casi todas las preguntas.

Tras esa pasada el catálogo se movió a las instrucciones, en caché. **El efecto en el coste y en el
acierto está sin medir**: hay que volver a ejecutar la batería.
