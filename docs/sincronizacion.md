# Sincronización y modelo de datos

Cómo se copia Odoo a PostgreSQL, cómo se organiza el modelo analítico y cómo se comprueba que la copia coincide con el ERP.

## Recorrido de una sincronización

```mermaid
flowchart LR
    O["Odoo"] -->|lectura por páginas| R["raw<br/>una tabla por modelo"]
    R -->|vistas materializadas| M["mart<br/>hechos, dimensiones y agregados"]
    M -->|sumas y saldos| C{"Cuadre<br/>con Odoo"}
    O -->|sumas y saldos| C
```

Cada sincronización pasa por cuatro etapas: copiar los datos de Odoo, detectar borrados, refrescar el modelo analítico y comprobar el cuadre.

Las funciones de Vercel tienen un límite de duración, así que el trabajo se reparte en **tramos de unos 40 segundos**. Cada tramo confirma lo que ha hecho y guarda por dónde va; el siguiente continúa desde ahí. Una carga interrumpida no pierde nada ni duplica filas.

## Esquema `raw`: la copia de Odoo

Una tabla por modelo, con `tenant_id`, `odoo_id`, `company_id`, `write_date` y los campos que usan los informes. La lista está en `apps/engine/engine/sync/spec.py`.

| Módulo de Odoo | Modelos |
| :--- | :--- |
| Base | `res.company`, `res.currency`, `res.currency.rate`, `res.partner` |
| Productos | `product.product`, `product.category` |
| Contabilidad | `account.move`, `account.move.line`, `account.account`, `account.journal` |
| Analítica | `account.analytic.account`, `account.analytic.line` |
| Ventas | `sale.order`, `sale.order.line` |
| Compras | `purchase.order`, `purchase.order.line` |
| Inventario | `stock.quant` |
| CRM | `crm.lead` |

- **Solo se sincronizan los módulos instalados.** Si un modelo no existe en el Odoo del cliente, se marca «No instalado» y se salta.
- **Solo los campos que existen.** Antes de leer, la lista de campos se cruza con la de esa versión de Odoo; los que falten quedan vacíos.
- **Mínimos datos personales.** De los contactos se copian nombre, NIF, ciudad, código postal y país. No se copian email, teléfono ni dirección.
- **Los archivados también se copian**: un cliente archivado sigue teniendo facturas.

## Carga incremental

La primera vez se copia todo. Después, solo lo modificado desde la última pasada, usando la fecha de modificación de Odoo (`write_date`).

Tres detalles que evitan errores silenciosos:

- **Margen de seguridad.** Cada pasada relee los últimos diez minutos, por si una operación larga de Odoo confirmó registros con una fecha anterior al cursor. Como la escritura sustituye la fila existente, releer no duplica.
- **Cargas masivas.** Odoo devuelve la fecha con precisión de segundos. Si miles de registros comparten el mismo segundo, ese segundo se recorre por identificador hasta agotarlo.
- **Borrados.** Al final de cada modelo se comparan los identificadores por tramos: lo que ya no está en Odoo se borra de la copia.

## Esquema `mart`: el modelo en estrella

Vistas materializadas que se refrescan tras cada sincronización. Los informes leen de aquí, nunca de Odoo.

| Vista | Contenido |
| :--- | :--- |
| `fact_asientos` | Un apunte contable por fila, solo de asientos contabilizados |
| `fact_asientos_borrador` | Apuntes de asientos en borrador. No entran en ninguna métrica |
| `fact_ventas`, `fact_compras` | Líneas de pedido, en su moneda y en la de la empresa |
| `fact_stock` | Existencias en ubicaciones internas |
| `fact_oportunidades` | Oportunidades del CRM |
| `dim_fecha` | Calendario con ejercicio fiscal configurable |
| `dim_cuenta`, `dim_diario`, `dim_empresa`, `dim_analitica` | Dimensiones contables |
| `dim_cliente`, `dim_proveedor`, `dim_producto` | Dimensiones de negocio |
| `agg_asientos_mes` | Debe, haber y saldo por empresa, cuenta, diario y mes |

`agg_asientos_mes` es lo que permite que una pantalla responda rápido aunque haya millones de apuntes: la mayoría de las consultas financieras se resuelven sobre él.

Todos los importes son `NUMERIC`. Un test recorre los tres esquemas y falla si aparece una columna de coma flotante.

### Vistas pobladas desde la instalación

Una vista materializada creada `WITH NO DATA` no se puede leer: PostgreSQL responde `materialized view "…" has not been populated`, y el motor devolvería 500 en lugar del estado vacío «Todavía no hay datos que mostrar». Por eso, tras `alembic upgrade head`, **todas las vistas de `mart` deben quedar pobladas**, aunque `raw` esté vacío y la primera sincronización no haya llegado:

- La migración `0017` calcula las vistas que siguen sin poblar (`pg_matviews.ispopulated`). Con datos cargados no toca nada; en una base vacía es instantánea.
- **Toda migración futura que cree o recree una vista de `mart` la deja poblada**: tras el `CREATE MATERIALIZED VIEW … WITH NO DATA` y sus índices, un `REFRESH MATERIALIZED VIEW mart.<vista>` (como hace la `0004` con `fact_facturas`). Si la vista depende de otras de `mart`, se refresca después de ellas, en el orden de `MART_VIEWS` (`engine/sync/mart.py`). Con muchos datos, el refresco alarga la migración; es preferible a dejar las pantallas en error hasta la siguiente sincronización.
- Un test de `tests/test_migrations.py` lo vigila: tras migrar una base vacía, ninguna vista de `mart` queda sin poblar y `POST /query` responde 200 con cifras a cero o vacías.

## Prueba de cuadre

Tras cada sincronización, para **cada empresa y cada mes**, se compara cuenta a cuenta el debe y el haber de los apuntes contabilizados: lo que calcula `mart` frente a lo que responde Odoo. Deben coincidir al céntimo.

Si un periodo no cuadra:

- La pantalla **Datos** lo avisa, con el periodo, la empresa y los importes de cada lado.
- El estado de los datos pasa a «no fiable» y la sincronización queda «con avisos».
- El detalle de las cuentas que difieren se guarda en la tabla `reconciliations`.

La causa más habitual es inocua: alguien contabilizó en Odoo entre la copia y la comprobación. Se resuelve volviendo a sincronizar. Si persiste, hay que diagnosticarlo sin tocar datos ni fórmulas.

## Programación

- **Automática**: Vercel Cron llama una vez al día (03:17 UTC) a `/api/cron/sync`, protegida con `CRON_SECRET`. Solo se ejecuta en el despliegue de producción.
- **Manual**: el botón «Sincronizar ahora» de la pantalla Datos. El navegador encadena los tramos y muestra el progreso; si se cierra la pestaña, al volver se continúa donde se quedó.
- **Frecuencia**: se configura por cliente (1, 6, 12 o 24 horas). En el plan Hobby de Vercel las tareas programadas solo pueden ejecutarse una vez al día, así que una frecuencia menor exige el plan Pro y cambiar el horario en `apps/web/vercel.json`.

Dos sincronizaciones del mismo cliente no se pisan: la segunda detecta que hay otra en marcha y espera.

## Límites conocidos

- **Refresco completo de `mart`.** Las vistas se recalculan enteras en cada sincronización. Es correcto y simple, pero con millones de apuntes habrá que pasar a un refresco incremental; se medirá en la prueba de volumen de la fase 9.
- **Descuadres transitorios.** En un Odoo en uso, el mes en curso puede descuadrar si se contabiliza durante la sincronización.
- **Ejercicio fiscal.** `dim_fecha` usa el mes de inicio configurado en el cliente (enero por defecto), no el de cada empresa de Odoo.
