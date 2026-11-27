# Tablero de BI+ para la gerencia

Tres entregas para una persona con conocimientos medios de finanzas y fiscalidad: ver cómo está la empresa (TAB-1), ver qué mejorar (TAB-2) y preguntar sobre ello (TAB-3). Decisión D13: todo lo calcula el motor; el chat es el asistente existente.

## TAB-1 · Situación de la empresa (`/bi-plus/situacion`)

`GET /bi-plus/situacion?empresa=` compone lo que el motor ya calcula. No define métricas ni umbrales nuevos y no necesita migración.

| Bloque | De dónde sale |
| :--- | :--- |
| Resultados de los últimos doce meses | Catálogo de métricas: `ingresos`, `margen_bruto_pct`, `ebitda`, `resultado_neto` |
| Caja y circulante | `tesoreria`, `fondo_maniobra`, `periodo_medio_cobro`, `periodo_medio_pago` |
| Qué conviene atender | Hallazgos por resolver de la empresa y los que no son de ninguna en concreto; los tres más graves |
| Fiabilidad de los datos | Última sincronización, cuadre con Odoo y cobertura de la última revisión |
| Situación fiscal | Territorio y obligaciones por estado de la matriz fiscal |

Reglas:

- **Una sola empresa.** Nunca se suman empresas; sin elegir, se muestra la primera por nombre.
- **Periodo.** Doce meses naturales hasta el fin del mes en curso, frente a los doce anteriores.
- **Lectura.** «Mejora» o «Empeora» sale del campo `sentido` del catálogo, no del signo: que suba el periodo medio de cobro es peor. Una métrica `neutro` no se califica. No hay semáforos, medias del sector ni umbrales.
- **Sin comparación falsa.** Si la contabilidad sincronizada no cubre enteros los doce meses anteriores (el primer apunte es posterior al primer mes de ese periodo), no se compara: la cifra se muestra «Sin comparación» y la pantalla dice desde cuándo hay apuntes.
- **Sin dato no es cero.** Un indicador que no se puede calcular llega como `null` y se muestra «No evaluable».
- **Cómo se calcula.** Cada tarjeta lleva la descripción y la fórmula del catálogo.
- **Permisos.** Los del módulo BI+ (`requireModuleData("bi_plus")`).

Limitación conocida: la situación fiscal es todavía el marco de 05a (sin declaraciones cargadas ni conciliaciones); TAB-4 la amplía cuando exista la pantalla fiscal por empresa y periodo.

## TAB-2 · Mejoras y recomendaciones (`/bi-plus/recomendaciones`)

Las recomendaciones son datos: `packages/catalog/bi-plus/recomendaciones.yaml` (15, de consultor y de auditor). El motor calcula los hechos de una empresa y evalúa las condiciones; ni el catálogo ni la IA calculan cifras.

| Pieza | Qué hace |
| :--- | :--- |
| `GET /bi-plus/recomendaciones?empresa=` | Recomendaciones que aplican hoy, con los hechos que las disparan como evidencia, y las que no se han podido evaluar con su motivo |
| `POST /bi-plus/recomendaciones/{id}/accion` | Crea la acción en el plan de mejora (estado «propuesta», importes a cero) con el texto del catálogo y la evidencia del día |
| Migración 0036 | `improvement_actions.origen` (`REC-…:empresa`), para no proponer dos veces la misma |

Reglas:

- **Condiciones objetivas.** Un saldo negativo, un indicador que empeora frente a los doce meses anteriores, un recuento mayor que cero, un hecho mayor que otro. Sin umbrales ni medias del sector.
- **Tres resultados.** Aplica, no aplica o no evaluable. Si falta un hecho (o no hay año anterior completo) no se afirma nada y se dice por qué.
- **Sin importes inventados.** Los textos del catálogo no llevan cifras (hay una prueba que lo impide). El ahorro lo cuantifica quien asume la acción en el plan.
- **Cada recomendación explica** por qué importa, en qué datos se basa, qué hacer, cómo saber si funciona y sus límites.
- **Una sola vez.** Una recomendación con acción abierta enlaza a ella; si la acción se descarta, vuelve a poder proponerse.
- **Permisos.** Ver: módulo BI+. Llevar al plan: administrador del cliente, con registro de auditoría.
- **Catálogo validado al cargar.** Un hecho u operador desconocido impide arrancar la evaluación.

Añadir o cambiar una recomendación es editar el YAML; un hecho nuevo sí requiere código en `engine/bi_plus/recomendaciones.py`.

## TAB-3 · Chat experto

No es un asistente nuevo: es el de siempre (mismas herramientas, misma verificación de cifras, mismos límites y registro de uso), con contexto y papel.

| Pieza | Qué hace |
| :--- | :--- |
| Herramienta `auditoria` | Dos tipos nuevos de solo lectura: `situacion` y `recomendaciones`, con `empresa` opcional |
| Instrucciones | Sección «Tablero de gerencia: consultor y auditor»: explicar en llano, no comparar con el sector, recomendar solo lo que da el catálogo, no estimar ahorros, separar lo fiable de lo que no, como mucho tres puntos, no sustituir a la asesoría |
| Contexto | En las pantallas de BI+ la pregunta viaja con la pantalla y la empresa elegida (`?empresa=`) |
| «Pregunta al experto» | Bloque con preguntas de partida en las dos pantallas del tablero; abren el panel con la pregunta escrita |

Reglas que se mantienen: la IA no calcula ni inventa cifras (el servidor rechaza cualquier número que no venga de una herramienta), no ejecuta revisiones ni crea acciones, y quien solo ve su cartera comercial no accede a nada de BI+.

Pendiente: repetir la batería de evaluación contra el modelo real con preguntas del tablero. Necesita la clave de Anthropic de producción; aquí solo se prueba con el sustituto local.

## Verificado

- Motor: `tests/test_bi_plus_situacion.py` (8 pruebas) con el libro de prueba y cifras a mano: ingresos 3.400 frente a 1.000, EBITDA 2.610 frente a 700, resultado neto 2.505, margen bruto 90,59 %, bancos 12.875 frente a 11.210; empresas sin mezclar; hallazgos filtrados por empresa; cliente sin datos; 404 de una empresa inexistente; importes como cadenas.
- Interfaz: esquema de la respuesta (acepta `null`, rechaza números y lecturas desconocidas) y menú.
- Extremo a extremo: la página carga tras sincronizar y revisar, con sus cuatro bloques y sin errores. Revisada a mano en claro, oscuro y 390 px (sin desbordamiento horizontal).

TAB-2:

- Motor: `tests/test_bi_plus_recomendaciones.py` (8 pruebas): catálogo válido y sin cifras; operadores, incluido «sin dato no se decide»; libro de prueba (aplican sin revisión, sin territorio y margen bruto del 100 % al 90,59 %); un gasto de 9.000 deja el EBITDA en -6.390 y dispara las de resultados; convertir en acción una sola vez (409 la segunda, 422 si no aplica, 404 de empresa inexistente, vuelve a proponerse al descartar).
- Interfaz: esquema (rechaza importes numéricos y enlaces externos) y menú.
- Extremo a extremo: la recomendación de asignar responsable aparece con su evidencia, se lleva al plan y enlaza a la acción creada. Revisada en claro y a 390 px sin desbordamiento horizontal.

TAB-3:

- Interfaz: 5 pruebas nuevas (la herramienta devuelve la situación de una sola empresa con cifras exactas y su lectura; sin año anterior completo no ofrece periodo de comparación; las recomendaciones llegan con evidencia y sin importes de ahorro; quien solo ve su cartera no accede; las instrucciones fijan el papel y sus límites).
- Extremo a extremo: desde «Mejoras y recomendaciones», la pregunta sugerida abre el asistente, este consulta `recomendaciones` y responde con una del motor; el sustituto local comprueba que la pregunta lleva el contexto de la pantalla.

## Segunda versión: conciliaciones fiscales, deuda y documentación pendiente (TAB-4)

El bloque «Situación fiscal» del tablero resume lo que ya calcula la pantalla de Fiscalidad
(`resumen_fiscal`), sin cálculo nuevo:

- **Conciliaciones con lo declarado:** cuántos controles fiscales de la última revisión están
  conformes, cuántos tienen hallazgos abiertos (con su importe y enlace a los hallazgos) y cuántos
  no se pueden concluir. Un control «no probado» o «sin ejecutar» no cuenta como conforme.
- **Deuda tributaria** del ejercicio en curso **y del anterior** (lo declarado el año pasado puede
  seguir sin pagar): cuántas declaraciones tienen saldo y por cuánto. Las que no tienen el importe
  a ingresar conocido se cuentan aparte: no son cero. No se afirma que nada esté vencido.
- **Documentación pendiente** del ejercicio en curso, con el enlace a donde se resuelve cada cosa.

El asistente recibe lo mismo en `auditoria` tipo `situacion`.
