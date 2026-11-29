# Ranking de clientes y suscripciones

Informe de Finanzas (`/clientes/ranking`, entrada «Ranking de clientes» junto a «Clientes» y «Buscar un cliente»).

## Qué enseña

- **Dos vistas**, con el mismo filtro de periodo y empresa:
  - **Por rentabilidad** (`/clientes/ranking`): de más a menos margen.
  - **Por facturación** (`/clientes/ranking/facturacion`): de más a menos importe facturado.
- **Gráfica «Ventas frente a compras y gastos»**: por cliente, en el mismo eje, las ventas (apiladas en suscripción y venta puntual) y las compras y gastos vinculados. La distancia entre las dos barras es el margen. Con su tabla equivalente.
- **Suscripciones aparte**: columnas propias (facturado, margen y contratos de hoy con su ingreso mensual recurrente), con rótulo, icono y fondo distintos, y además sumadas en los totales.
- **Buscador de clientes**: cada resultado enseña si tiene suscripciones activas, cuánto de lo facturado en 12 meses es por suscripción y su ingreso mensual.

## De dónde sale (solo lectura sobre Odoo 19 y 20)

La sincronización copia, del módulo `sale_subscription`:

| Modelo | Campos |
| :--- | :--- |
| `sale.order` | `is_subscription`, `subscription_state`, `plan_id`, `recurring_monthly`, `next_invoice_date`, `start_date`, `end_date` |
| `account.move.line` | `subscription_id`, `sale_line_ids` |
| `product.product` | `recurring_invoice` |

`sale_line_ids` está contrastado con el código oficial de Odoo 19 y 20. Los demás son del módulo Enterprise, cuyo código no es público: se contrastaron con copias no oficiales de la versión 19, y para la 20 no hay fuente. La sincronización cruza cada campo con `fields_get` del Odoo del cliente, así que un campo que no exista queda vacío en vez de fallar, y la pantalla avisa de que no hay datos de suscripciones. **Pendiente: confirmarlo contra un Odoo 19 o 20 real con suscripciones.**

La migración 0055 añade las columnas y obliga a releer una vez pedidos, apuntes y productos.

## Reglas

- **Línea de suscripción**: la que Odoo vincula a un contrato (`subscription_id`) o, si no, la que sale de un pedido marcado como suscripción y tiene producto recurrente. Lo demás es venta puntual.
- **Contrato activo**: estado «en curso» o «pausado». El ingreso mensual recurrente solo suma los que están en curso. Son los de hoy, no los del periodo.
- **Facturación**: líneas de ingresos publicadas, sin impuestos y con abonos.
- **Compras y gastos vinculados**: el coste de ventas contabilizado con el producto en las facturas de ese cliente (lo mismo que la ficha del cliente). Si un producto se vende por suscripción y de forma puntual, su coste se reparte en proporción a sus ventas.
- **Sin coste vinculado, la rentabilidad es «no evaluable»**: no se dibuja barra de coste ni se inventa un margen del 100 %, y el cliente va al final de la vista por rentabilidad, sin número.
- Los importes los calcula el motor (`engine/reports/clientes_ranking.py`); la web solo ordena y da formato. Quien solo ve su cartera comercial ve solo sus clientes.

## Compras y gastos por proyecto

El cliente de cada **cuenta analítica** (el proyecto) es el cliente al que se imputan sus costes; un cliente puede tener varios proyectos. Se parte de que cada cuenta analítica lleva en Odoo el cliente rellenado (`partner_id`).

- **Cuenta**: apuntes analíticos de esas cuentas, en el periodo y la empresa elegidos, cuya cuenta contable es de coste de ventas, personal u otros gastos de explotación. Un abono de proveedor resta.
- **No cuenta**: los proyectos sin cliente; los ingresos; los gastos financieros y los impuestos; las amortizaciones; los apuntes de partes de horas sin cuenta contable; y los apuntes que vienen de una factura de venta del propio cliente, porque ese coste ya entra como coste de ventas ligado a sus productos (así no se cuenta dos veces).
- **Compras y gastos del cliente** = coste de ventas ligado a sus productos + costes de sus proyectos. La gráfica los apila en dos colores y la tabla enseña cuánto es de proyectos y de cuántos.
- **Cobertura**: sin costes de proyecto, el margen sigue cubriendo solo las ventas de productos con coste. Con costes de proyecto, cubre todas las ventas del cliente (los proyectos son el coste de servirle).
- El coste de proyecto se reparte entre suscripción y venta puntual según las ventas de cada una.

## Límites conocidos

- Las facturas de proveedor y los gastos que **no** pasan por una cuenta analítica de cliente no se atribuyen a ningún cliente.
- Los costes de personal solo entran si el apunte analítico tiene cuenta contable; un parte de horas valorado sin cuenta contable no cuenta.
## Pruebas

`tests/test_clientes_ranking.py` (8): facturación y rentabilidad con suscripciones aparte, las dos formas de reconocer una suscripción, estados, ámbito del comercial, Odoo sin el módulo y el buscador. El recorrido e2e abre el buscador y las dos vistas con una suscripción en los datos y les pasa la auditoría de accesibilidad.
