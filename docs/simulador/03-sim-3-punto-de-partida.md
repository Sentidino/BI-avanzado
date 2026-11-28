# SIM-3: punto de partida desde los datos reales

Tercera fase del Simulador de gestión (diseño en `00-diseno.md`, sección 5). Rellena un plan con lo que
la empresa ha hecho de verdad en los últimos 12 meses, para que el usuario no empiece de cero: lo revisa,
lo ajusta y simula. Todavía no hay pantalla que lo muestre (llega con el asistente de SIM-4 y el
laboratorio de SIM-6); esta fase deja el cálculo y la ruta.

- Código: `apps/engine/engine/simulador/punto_partida.py`.
- Ruta: `GET /simulador/punto-de-partida?empresa=1[&corte=AAAA-MM-DD][&horizonte=12]`. No guarda nada.
- Pruebas: `tests/test_simulador_punto_partida.py` (12, con cifras hechas a mano).

## De dónde sale cada cosa

Todo sale del **libro publicado en PostgreSQL** (nunca de Odoo en vivo), con las líneas de informe del
Plan de cuentas del cliente, igual que las bases de escenarios de BI+. El corte por defecto es el último
día del mes anterior; tiene que ser fin de mes y no futuro.

| Parte del plan | Cómo se rellena | Origen |
| :--- | :--- | :--- |
| Ventas | Una línea por **familia de producto** (máximo 12; el resto en «Otras familias»), con los 12 meses reales como serie («como el año pasado») | `odoo` |
| Coste de ventas | Por línea, % = coste de la familia / sus ventas. El coste sin producto se reparte por peso en ventas | `odoo` |
| Proveedor de cada línea | El que más ha facturado en compras de esa familia | `odoo` |
| Personal | Un solo puesto, «Plantilla actual», con el coste total del año (Odoo no guarda nóminas por persona) | `odoo` + aviso |
| Gastos fijos | Los 15 mayores por cuenta, mes a mes; el resto en «Otros gastos» | `odoo` |
| Caja, clientes y proveedores iniciales | Saldos del libro al corte | `odoo` |
| Días de cobro y de pago | Los que explican esos saldos con la regla del modelo: saldo = flujo del mes x días / 30, es decir saldo x 360 / flujo de 12 meses (limitados a 365) | `sugerido` |
| Tipo de impuesto | Impuesto / beneficio antes de impuestos del último año, solo si hubo beneficio; si no, 0 % y un aviso | `sugerido` |

Si el plan dura más de 12 meses, la serie se repite («como el año pasado»). El plan arranca el mes
siguiente al corte.

## Lo que no se inventa

- **Avisos** en lenguaje llano: libro sin balancear (con la diferencia), cuentas con saldo sin línea de
  informe, coste sin familia, familias con ventas netas negativas que se dejan fuera, saldos negativos de
  clientes o proveedores, año sin beneficio y la falta de nóminas por persona. Con libro descuadrado o
  cuentas sin línea, `fiable` es `false`.
- **`fuera_del_plan`**: otros ingresos, amortizaciones, financieros, otros resultados e impuestos que
  Odoo tiene y el modelo del simulador no recoge (las amortizaciones solo salen de los CAPEX del plan).
- **Sin ventas en 12 meses** no hay punto de partida (422): se crea el plan desde cero.

## Cuadre con el informe de Pérdidas y Ganancias

La respuesta incluye `cuadre`: con un plan de 12 meses, simula el plan y compara ventas, coste de ventas,
personal y gastos con lo real de cada bloque. En la prueba con cifras hechas a mano la diferencia es
**0,00** en los cuatro. Solo el porcentaje de coste, que el modelo guarda con 4 decimales, puede dejar una
diferencia de redondeo, y se enseña tal cual en `diferencia`. Si hay familias descartadas por ventas
negativas, la diferencia de ventas lo refleja (la prueba lo comprueba: 500,00).

## Seguridad

La ruta cuelga del secreto compartido y del cliente de la sesión (las pruebas de autorización de 08a la
recorren). Las consultas mencionan `tenant_id` en todas las tablas (lo vigila el escáner de SQL, que ya
recorre `engine/simulador/*.py`), y otro cliente que pida la empresa del primero recibe 404.

## Decisiones tomadas (por delegación)

1. El personal parte de **un solo puesto** con el coste total, con aviso, en lugar de inventar puestos.
2. Las ventas **negativas por familia** se dejan fuera y se avisa, en lugar de restar a otras familias.
3. El coste de ventas sin producto se reparte **por peso en ventas**, y se dice.
4. Los días de cobro y de pago se calculan **con la regla del propio modelo**, para que el primer mes no
   tenga un salto de caja artificial.
5. Los pagos reales (plazo real de cobro) llegan con PAG-1 a PAG-4: hasta entonces los días son una
   estimación sobre saldos, y así se marca (`sugerido`).

## Siguiente

SIM-6 (laboratorio interactivo sobre este punto de partida) y SIM-4 (asistente paso a paso).
