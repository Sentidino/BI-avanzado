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
| `listar_metricas` | Catálogo con descripciones, fórmulas y dimensiones |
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

Instrucciones y herramientas son texto fijo y se guardan en la caché de prompts de Anthropic; el
contexto de cada pregunta va aparte para no invalidarla.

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

Pendiente de la primera ejecución con una clave real. Las pruebas automáticas usan un modelo
simulado: comprueban el mecanismo (herramientas, verificación, límites), no la calidad de las
respuestas.
