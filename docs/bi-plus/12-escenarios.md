# Escenarios sobre datos reales (06a)

Simulación de una empresa real a partir de una **base congelada**. Pantalla: Sentidiño BI+ →
Escenarios. Todo lo que se muestra lleva la etiqueta «SIMULACIÓN — NO REAL». No existe modo demo
(D4/D12): los datos sintéticos solo viven en las pruebas.

## Piezas

| Pieza | Qué es |
| :--- | :--- |
| Base (`scenario_bases`) | Para una empresa y una fecha de corte (último día de un mes): histórico mensual de 12 meses de la cuenta de resultados y balance de apertura, tomados del libro publicado y asignados a líneas con el Plan de cuentas. **Inmutable**: un disparador de PostgreSQL impide modificarla. |
| Escenario (`scenarios`) | Cuelga de una base. |
| Versión (`scenario_versions`) | Supuestos, hash de las entradas (base + supuestos + versión del modelo), horizonte y resultados. 06a crea la versión 1; 06b añade revisiones. |

Para congelar una base el libro tiene que **cuadrar al céntimo**: debe estar balanceado y ninguna
cuenta con saldo puede quedar sin línea de informe. Si no, se dice cuánto falta y dónde arreglarlo;
nunca se completa.

## Modelo (`engine/bi_plus/escenarios_modelo.py`)

Horizonte de 1 a 36 meses (12 por defecto). Ritmo de partida: media de los tres últimos meses de la
base. Ventas con crecimiento mensual; coste por margen bruto (histórico o del usuario); personal y
otros gastos con variación; amortización limitada al inmovilizado neto; clientes y proveedores por
días de cobro y de pago (por defecto, los que implican los saldos de apertura, para no inventar un
salto de caja); impuesto como tipo del usuario sobre el BAI positivo (supuesto, no estimación).

Los importes que mandan se redondean a céntimos al calcularse y todo lo demás son sumas y restas:
**el balance cuadra y la caja directa coincide con la indirecta exactamente**, sin cuenta de cuadre.
Si no cuadra es un defecto (`ModelError`). La caja negativa se muestra como déficit: no se cubre
con financiación ficticia.

Golden tests (`tests/test_bi_plus_escenarios_modelo.py`): caso A de la especificación (EBITDA 3.000,
EBIT 2.500, resultado 2.400, caja operativa 2.900, cierre 12.900 / 4.500 / 17.400), caso B (cobro a
mes siguiente), caso D (déficit sin financiar), caso F (mismas entradas, mismos resultados), 36
meses con importes que no dividen exactamente.

## Versiones, clonado y comparación (06b)

- **Revisar los supuestos** crea una versión nueva (`POST /bi-plus/escenarios/{id}/versiones`) con
  su motivo; una versión publicada no se modifica nunca y se puede ver con `?version=n`. Si las
  entradas son idénticas a las de la última versión (mismo hash) no se crea nada.
- Validación por campo: el error nombra el supuesto («Supuesto «dias_cobro»: …»). Un intento
  fallido no deja ninguna versión.
- **Clonar** (`POST …/clonar`) crea un escenario nuevo sobre la misma base con los supuestos de la
  versión elegida.
- **Comparar** (`GET /bi-plus/escenarios/comparar?ref=3&ref=4:2`) acepta de 2 a 3 versiones de la
  **misma base**, a un horizonte común (el menor). Las cifras salen de los resultados guardados, sin
  recalcular; las diferencias son contra la primera columna. No hay probabilidades: base, optimista
  y pesimista no se ponderan. Migración 0047 (`motivo`).

## Sensibilidad (06c)

`GET /bi-plus/escenarios/{id}/sensibilidad?x=…&y=…&metrica=…&version=…` (`escenarios_sensibilidad.py`).
Se calcula al pedirla, con el mismo modelo, y no se guarda: es determinista a partir de la versión.

- **Matriz** de 1 o 2 variables: 5 valores por variable, centrados en el valor del escenario y
  separados por un paso fijo (margen y personal, 5 y 10 puntos; días, 15; crecimiento, 1 punto).
  Cada celda es una ejecución completa del modelo. Una celda cuyo valor cae fuera del rango
  admitido queda **sin valor** («fuera de rango»); nunca se recorta en silencio.
- **Tornado**: cada variable por separado a -2 y +2 pasos, con las demás en el valor del escenario.
  Los efectos son **aislados, no aditivos**. Las variables sin valor (por ejemplo, días de pago sin
  compras) no se pueden variar y se dice por qué.
- Métricas: EBITDA, resultado, flujo de caja del horizonte y caja mínima. No son probabilidades.

## CAPEX y préstamos (06d)

`engine/bi_plus/escenarios_financiacion.py` calcula los calendarios y el modelo los integra. Supuestos
nuevos: `capex` (hasta 10) y `prestamos` (hasta 5); en la pantalla, 3 y 2 filas opcionales.

- **CAPEX:** se paga entero en su mes, sale de caja y entra en el inmovilizado. **No es gasto del
  mes.** Se amortiza de forma lineal desde la puesta en servicio (por defecto, el mes de pago)
  durante su vida útil, hasta el valor residual; la última cuota se ajusta para que el total sea
  exacto.
- **Préstamo:** el importe entra en caja y en deuda el mes de la disposición. Interés mensual = tipo
  anual / 12 sobre el saldo con que empieza el mes (el mes de la disposición no devenga). Carencia
  solo de principal. Cuota de sistema francés (principal constante si el tipo es cero) con la
  **última cuota ajustada** para dejar el saldo en cero. La comisión de apertura se paga y va a
  resultado financiero ese mes. **El principal devuelto no es gasto.** El saldo se reparte entre
  corto plazo (lo que vence en 12 meses) y largo plazo con el calendario completo, aunque pase del
  horizonte.
- El flujo de caja separa operativo, inversión y financiación; el balance y la caja directa e
  indirecta siguen cuadrando al céntimo. Sin préstamo, un CAPEX que deja la caja negativa es un
  déficit explícito: no se inventa deuda.
- Un CAPEX o un préstamo fuera del horizonte, con residual mayor que el importe o con carencia
  igual o mayor que el plazo se rechaza con un mensaje que nombra el elemento.
- Golden tests: caso A con CAPEX de 6.000 y préstamo de 4.000 (caja 10.900, inmovilizado 10.500,
  deuda 4.000, patrimonio 17.400, balance 21.400) y caso C (interés cero, cuota 83,33 y última de
  83,49).

Decisiones tomadas para las métricas de financiación (06e), por delegación de Sentidiño el
28/11/2026: la **tasa de descuento es un dato obligatorio de cada escenario**, sin valor por
defecto, y el **CFADS** es el flujo operativo después de impuestos y circulante, antes de intereses
y principal, **menos todo el CAPEX**.

## Qué queda fuera (fases siguientes)

- Gráficas de escenarios: hoy se muestran tablas.
- 06e: VAN, TIR y DSCR. 06f: exportación a Excel y PDF. Sin fecha: IVA, curvas de cobro por
  cohortes y restricciones (caja mínima, covenant).
- Pruebas con un Odoo real: nada comprobado sobre datos reales de un cliente.
