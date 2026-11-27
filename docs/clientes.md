# Clientes: buscador y ficha (Finanzas)

Entrada «Buscar un cliente» en Finanzas (`/clientes/buscar`) y ficha de un cliente
(`/clientes/[id]`). Es la base del informe detallado del cliente (tareas CLI-2 a CLI-4).

## Qué es un cliente

El **contacto comercial de las facturas de venta publicadas** (`mart.fact_facturas`, tipo «venta»),
el mismo identificador que usan las métricas con el filtro de cliente: lo que se elige aquí es lo
que filtra después la ficha. Un contacto hijo de una empresa se agrupa en su empresa y no aparece
aparte. Un contacto sin facturas de venta (un proveedor, por ejemplo) no es cliente y no sale. Los
borradores no cuentan; los abonos restan.

## Búsqueda (`GET /clientes/buscar?q=&limite=&comercial=`)

- Sin tildes ni mayúsculas, y **cada palabra** tiene que aparecer en el nombre.
- Por NIF, sin espacios, puntos ni guiones, a partir de 3 caracteres alfanuméricos.
- Sin búsqueda: los 10 clientes que más han facturado en los últimos 12 meses.
- Orden: primero los que empiezan por la primera palabra; después, por facturación.
- `%`, `_` y la barra del texto buscado son literales, no comodines. Máximo 80 caracteres y 50
  resultados.
- Cada resultado: facturación de 12 meses (sin impuestos), número de facturas, última factura y
  pendiente de cobro. Importes como cadenas a céntimos.
- No hay referencia interna del contacto porque la sincronización no la copia.

## Ámbito de datos

Quien solo ve su cartera comercial solo encuentra los clientes de **sus** facturas
(`comercial` = su identificador) y solo abre fichas de esa cartera (404 en otro caso). El ámbito se
aplica en `lib/clients.ts`, no en la página, como en `queryMetrics`.

## Ficha del cliente (`/clientes/[id]`)

Todo con cifras del motor sobre la copia de PostgreSQL y con los filtros de periodo, comparación y
empresa de siempre. Reutiliza `getKpis`, `getSeries`, `getPendingSummary` y `getInvoices`: en las
métricas el cliente es el filtro `cliente` y en las facturas el `contacto`, el mismo identificador
(el contacto comercial). Una prueba de contrato (`tests/test_clientes_ficha.py`) comprueba que las
métricas de la ficha admiten ese filtro.

- **Indicadores:** facturación, número de facturas y ticket medio, con comparación y minigráfica de
  12 meses, y el pendiente de cobro de hoy.
- **Evolución de la facturación** por mes, trimestre o año.
- **Lo que debe hoy:** pendiente, vencido, facturas vencidas, días de la más antigua, antigüedad por
  tramos y la lista de facturas pendientes con enlace a cada una en Odoo (ordenable, con búsqueda y
  exportable a Excel).
- **Facturas del periodo**, con la misma tabla.

## Qué no se puede calcular todavía

- **Plazo real de cobro por cliente.** El periodo medio de cobro (DSO) del catálogo es de toda la
  empresa, no de un cliente, y la sincronización no copia los pagos ni las conciliaciones, así que
  no se sabe cuándo se cobró cada factura. En su lugar se muestran los días que lleva vencido lo
  pendiente. Calcularlo de verdad exige sincronizar los pagos de Odoo (decisión de alcance).

## Qué falta (CLI-2b, CLI-3 y CLI-4)

Los productos que compra, los abonos, el peso y la posición entre los clientes, y el margen del
cliente (solo con coste vinculado y con su cobertura a la vista); después, el análisis de experto
con la IA y el riesgo de cobro, y la exportación a Excel y PDF.
