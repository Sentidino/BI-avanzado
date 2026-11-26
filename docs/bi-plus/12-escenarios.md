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

## Qué queda fuera (fases siguientes)

- 06b: supuestos editables con versiones, validación por campo, clonado y comparación de hasta 3
  versiones, y gráficas.
- 06c: sensibilidad, métricas de financiación (DSCR, VAN/TIR), exportación y CAPEX, préstamos,
  IVA y curvas de cobro por cohortes.
- Pruebas con un Odoo real: nada comprobado sobre datos reales de un cliente.
