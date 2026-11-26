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

## Qué queda fuera (fases siguientes)

- Gráficas de escenarios: hoy se muestran tablas.
- 06d: CAPEX, préstamos, IVA y curvas de cobro por cohortes, métricas de financiación (DSCR,
  VAN/TIR) y exportación. Necesita decisiones de negocio (tasa de descuento, definición de CFADS).
- Pruebas con un Odoo real: nada comprobado sobre datos reales de un cliente.
