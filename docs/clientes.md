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

## Qué falta

La ficha solo trae la cabecera. El informe detallado (evolución, antigüedad de lo pendiente,
cobros, productos, margen con su cobertura de coste), el análisis de experto y la exportación son
las tareas CLI-2, CLI-3 y CLI-4.
