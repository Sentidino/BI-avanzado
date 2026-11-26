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

## Verificado

- Motor: `tests/test_bi_plus_situacion.py` (8 pruebas) con el libro de prueba y cifras a mano: ingresos 3.400 frente a 1.000, EBITDA 2.610 frente a 700, resultado neto 2.505, margen bruto 90,59 %, bancos 12.875 frente a 11.210; empresas sin mezclar; hallazgos filtrados por empresa; cliente sin datos; 404 de una empresa inexistente; importes como cadenas.
- Interfaz: esquema de la respuesta (acepta `null`, rechaza números y lecturas desconocidas) y menú.
- Extremo a extremo: la página carga tras sincronizar y revisar, con sus cuatro bloques y sin errores. Revisada a mano en claro, oscuro y 390 px (sin desbordamiento horizontal).
