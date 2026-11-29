# PRO-2: economía real de cada proyecto (motor)

Segunda fase del tablero de proyectos. Calcula, sobre la copia de Odoo, lo que cada proyecto ha ingresado y gastado. No hay pantalla todavía (PRO-6).

- Código: `apps/engine/engine/proyectos/economia.py` y `engine/routers/proyectos.py`.
- Pruebas: `tests/test_proyectos_economia.py` (7), con los importes calculados a mano.

## Endpoints

| Ruta | Devuelve |
| :--- | :--- |
| `GET /proyectos` | La cartera: cada proyecto con ingresos, costes por tipo, margen, horas, vendido y pendiente de facturar; y los totales |
| `GET /proyectos/{id}` | La ficha: lo mismo, más el desglose por empresa, mes a mes y acumulado, sus pedidos de venta y sus compras comprometidas |

Parámetros: `hasta` (corta a una fecha) y `responsable` (solo los proyectos de ese usuario de Odoo). El identificador es `p-12` (proyecto de Odoo) o `c-7` (cuenta analítica con cliente y sin proyecto).

## De dónde sale cada cifra

| Cifra | Origen en Odoo |
| :--- | :--- |
| Ingresos y costes | Apuntes analíticos de la cuenta analítica del proyecto. Odoo crea uno por cada línea de factura repartida a la cuenta, así que el reparto analítico ya viene aplicado y nada se cuenta dos veces |
| Tipo de coste | La línea de informe de la cuenta contable del apunte: compras (coste de ventas), personal, otros gastos. Un parte de horas es personal, valorado por Odoo al coste hora del empleado |
| Horas realizadas | Suma de los partes de horas del proyecto |
| Vendido | Pedidos de venta confirmados vinculados al proyecto, sin impuestos. Puede haber varios: un pedido del proyecto cuenta entero; de los demás, solo las líneas del proyecto |
| Pendiente de facturar | Vendido menos ingresos |
| Comprometido | Pedidos de compra confirmados repartidos a la cuenta, por la parte aún sin facturar |

Cada proyecto, pedido de venta y pedido de compra lleva su **enlace al registro en Odoo**.

## Reglas

- **La cuenta analítica une todo.** Se suman los apuntes de todas las empresas que la usan y se da el desglose por empresa: el pedido puede estar en una empresa y las facturas en otras.
- **Lo financiero, los impuestos y las amortizaciones no son coste del proyecto.** Se dan aparte (`excluido`).
- **Sin apuntes, el margen es «no evaluable»**, no un cero. Un proyecto sin cuenta analítica lo avisa.
- Un apunte sin cuenta contable que no es un parte de horas cuenta por su signo: positivo como ingreso, negativo como «coste sin cuenta contable», visible aparte.
- Si dos proyectos comparten cuenta analítica, comparten economía: se marca (`cuenta_compartida`) y en los totales la cuenta cuenta una vez.
- Las plantillas de proyecto no aparecen. Quien solo ve sus proyectos no ve las cuentas sin proyecto.
- Un identificador de otro cliente o de un proyecto ajeno da 404.

## Límites

- **Moneda:** los pedidos se suman en su importe, sin convertir. Con pedidos en otra moneda el «vendido» no sería comparable.
- **Cobrado y pendiente de cobro por proyecto** no está: llega con la sincronización de pagos.
- **Coste teórico y avance** son las fases siguientes (PRO-3 y PRO-4).
- Falta contrastarlo con un Odoo real: en particular, que cada factura repartida a la cuenta genera su apunte analítico.
