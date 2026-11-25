# Dashboard

Seis páginas más el informe de flujo de caja libre. Todas leen de PostgreSQL a través del motor
(`POST /query` y los detalles de `POST /reports/*`); el navegador no calcula cifras de negocio.

| Página | Ruta | Para qué |
| :--- | :--- | :--- |
| Resumen ejecutivo | `/resumen` | La situación en una pantalla y lo más urgente |
| Resultados | `/resultados` | De los ingresos al resultado, por partida y cuenta |
| Tesorería | `/tesoreria` | Saldo, cuentas bancarias y lo pendiente de entrar y salir |
| Clientes y cobros | `/clientes` | Quién compra, quién debe y cuánto lleva vencido |
| Ventas | `/ventas` | Pedidos, margen, categorías, comerciales y cartera |
| Compras y stock | `/compras` | Proveedores, pagos pendientes e inventario |
| Flujo de caja libre | `/informes/flujo-de-caja-libre` | Ver `flujo-de-caja-libre.md` |

## Filtros

El estado vive entero en la URL, así que un enlace reproduce la vista exacta:

| Parámetro | Valores |
| :--- | :--- |
| `periodo` | `mes`, `trimestre`, `anio`, `12m` |
| `desde`, `hasta` | Fechas `AAAA-MM-DD` para un rango a medida |
| `comparar` | `periodo_anterior` (por defecto) o `anio_anterior` |
| `empresa` | Identificador de la empresa en Odoo |
| `detalle` | `mes` (por defecto), `trimestre` o `anio` en las gráficas de evolución |
| `linea`, `cuenta`, `cliente`, `proveedor`, `comercial`, `categoria`, `producto` | Filtros cruzados |

Un clic en una barra pone un filtro cruzado; aparece como etiqueta bajo los filtros y se quita con
otro clic. Un clic en un punto de una gráfica de evolución baja un nivel: año, trimestre, mes y, por
último, la tabla de apuntes o facturas de ese mes.

## Tablas de detalle

Apuntes y facturas comparten tabla: orden y búsqueda resueltos en el motor, columnas a elegir, total
de todo el conjunto (no solo de lo que se ve), enlace al registro en Odoo y exportación a CSV y a
Excel (hasta 1.000 filas). En ambos formatos, un texto que empieza como una fórmula se guarda como
texto.

## Informe de facturas pendientes

`/informes/facturas-pendientes` (menú «Pendientes»). Foto de la última sincronización, con dos
vistas: por cobrar y por pagar.

- **Indicadores:** total pendiente, importe ya vencido, lo que vence en 7 días y los días de la
  factura más atrasada.
- **Según vencimiento y por contacto:** un clic en una barra filtra todo el informe por ese tramo
  o por ese cliente o proveedor. Los filtros van en la URL (`tipo`, `empresa`, `tramo`, `contacto`).
- **A quién reclamar primero** (o qué pagar primero): los contactos con más importe vencido.
- **Tabla de facturas:** el número de cada factura abre la factura en Odoo. Se ordena, se busca y
  se exporta a CSV y Excel como el resto de tablas de detalle.

El resumen sale de `POST /reports/pending-invoices` y la tabla de `POST /reports/invoices`, que
acepta `tramos` para filtrar por antigüedad.

## PDF

El botón **PDF** abre el diálogo de impresión del navegador con una hoja pensada para A4 apaisado:
sin cabecera ni controles, con todas las gráficas dibujadas y siempre en fondo claro.

## Marca del cliente

En **Ajustes > Marca** un administrador cambia el nombre visible, el color de acento y el logotipo
(PNG, JPEG o WebP de hasta 100 KB). El color se ajusta solo si no contrasta lo suficiente con el
fondo. Las gráficas no cambian de color: en ellas cada color tiene un significado.

## Rendimiento y accesibilidad

Las gráficas se dibujan cuando están a punto de verse, cada una en un hueco libre del navegador.
Medido con Lighthouse 12 en local, con datos de demostración:

| | Rendimiento | Accesibilidad |
| :--- | :--- | :--- |
| Escritorio, siete páginas | 98 a 100 | 100 |
| Móvil, siete páginas | 90 a 95 | 100 |

En móvil la medida varía unos puntos entre pasadas: en tres repeticiones de las dos páginas más
pesadas salió una vez 86.

## Categoría o producto en la misma tarjeta

Las tarjetas «Qué se vende» (Ventas) y «Qué se compra» (Compras y stock) llevan un selector «Por categoría / Por producto». Las dos vistas se cargan con la página, sin pasar por el asistente. En el informe es configuración: el campo `alternativa` de una gráfica de barras (dimensión, etiquetas y límite de filas). La vista por categoría sigue filtrando el resto de la página al pulsar una barra; la vista por producto es solo de consulta.

«Qué se compra» usa la métrica `importe_pedidos_compra`: base sin impuestos de las líneas de pedidos de compra confirmados (estados `purchase` y `done`), por fecha del pedido. No son facturas de proveedor.

Un cliente que ya haya personalizado su informe de Ventas o de Compras conserva su versión guardada; el selector se añade desde el editor o restableciendo el informe.
