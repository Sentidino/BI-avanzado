# Catálogo de métricas y motor de KPIs

Todas las cifras de la app salen de un único punto: un catálogo de métricas en YAML y el endpoint `POST /query` del motor. Los dashboards, los informes y el asistente de IA piden métricas por su identificador; ninguno calcula por su cuenta.

## Dónde está cada cosa

| Archivo | Contenido |
| :--- | :--- |
| `packages/catalog/metricas.yaml` | Las métricas: nombre, descripción, unidad, sentido y cálculo |
| `packages/catalog/lineas.yaml` | Líneas de informe y asignación por defecto del Plan General Contable |
| `apps/engine/engine/metrics/` | El motor que las evalúa |

El build del motor copia el catálogo dentro del despliegue. La página **Estado** muestra cuántas métricas hay cargadas.

## Cómo se define una métrica

```yaml
- id: margen_bruto_pct
  nombre: Margen bruto (%)
  descripcion: Margen bruto como porcentaje de los ingresos.
  categoria: resultados
  unidad: porcentaje        # moneda | porcentaje | dias | unidades | veces
  sentido: sube_bueno       # sube_bueno | sube_malo | neutro
  calculo: {tipo: formula, expresion: margen_bruto / ingresos * 100}
```

Hay cuatro tipos de cálculo:

| Tipo | Qué hace | Ejemplo |
| :--- | :--- | :--- |
| `lineas` | Suma saldos contables de una o varias líneas de informe, como flujo del periodo, saldo a fin de periodo o variación | Ingresos, tesorería |
| `hecho` | Suma, cuenta o cuenta distintos sobre una tabla de hechos | Facturación, clientes activos |
| `formula` | Opera con otras métricas: `+ - * /` y paréntesis | EBITDA, margen bruto |
| `concentracion` | Peso de los N mayores valores de una dimensión | Concentración en los 10 mayores clientes |

Las dimensiones y la granularidad que admite cada métrica no se escriben: el motor las deduce del cálculo y las publica en `GET /catalog`.

## Reglas de cálculo

- **Decimal de principio a fin.** PostgreSQL devuelve `NUMERIC`, Python opera con `Decimal` y la respuesta lleva los importes como texto. No hay coma flotante en ningún paso.
- **Los porcentajes se calculan sobre totales.** Una fórmula evalúa sus componentes ya agregados y los divide; nunca promedia porcentajes.
- **Sin redondeo.** El motor no redondea; la presentación decide cuántos decimales enseñar.
- **División entre cero.** No da cero ni error: la métrica queda sin valor (`null`).
- **Solo asientos contabilizados.** Los borradores no entran en ninguna métrica.

## Plan de cuentas

Ninguna fórmula lleva números de cuenta. Cada cuenta contable se asigna a una **línea de informe** (ingresos, coste de ventas, personal, clientes, tesorería…) y las métricas se definen sobre líneas.

- **Asignación por defecto**: por prefijo del código según el Plan General Contable, ganando el prefijo más largo (`630`, impuesto sobre beneficios, prevalece sobre `63`). Si el código no sigue el PGC, se usa el tipo de cuenta de Odoo.
- **Ajuste por cliente**: en la pantalla **Plan de cuentas**. Un cambio manual se aplica al momento y no lo pisa ninguna sincronización.
- **Cuentas sin asignar**: no entran en ningún informe. La pantalla y la sincronización lo avisan.

La misma pantalla muestra una **cuenta de resultados de comprobación**, para compararla con el informe de Pérdidas y ganancias de Odoo.

## El endpoint de consulta

`POST /query` recibe una petición validada. No acepta SQL.

```json
{
  "metricas": ["ingresos", "ebitda"],
  "dimensiones": ["empresa"],
  "filtros": {"empresa": [1]},
  "periodo": {"desde": "2026-01-01", "hasta": "2026-03-31"},
  "comparacion": "anio_anterior",
  "granularidad": "mes",
  "orden": {"por": "ingresos", "sentido": "desc"},
  "limite": 10
}
```

Devuelve las filas y los metadatos necesarios para explicar la cifra: unidad, sentido y fórmula de cada métrica, periodo efectivo, periodo de comparación, fecha de la última sincronización, si los datos son fiables según el cuadre y las consultas SQL ejecutadas.

| Comparación | Qué compara |
| :--- | :--- |
| `periodo_anterior` | El periodo inmediatamente anterior de la misma duración |
| `anio_anterior` | Las mismas fechas un año antes |
| `acumulado_ejercicio` | Desde el inicio del ejercicio fiscal hasta el final del periodo |
| `presupuesto` | Todavía no disponible: no se sincronizan los presupuestos de Odoo |

### Seguridad

Los nombres que llegan en una petición (métricas, dimensiones, campos) solo sirven para elegir entre fragmentos de SQL escritos en `engine/metrics/sources.py`; nunca se insertan en la consulta. Los valores viajan siempre como parámetros. Toda consulta filtra por `tenant_id`.

## Añadir una métrica

1. Escribirla en `metricas.yaml`. Si necesita una cuenta contable nueva, se asigna a una línea en la pantalla Plan de cuentas, no en la fórmula.
2. Añadir un test en `apps/engine/tests/test_metrics.py` con el resultado calculado a mano sobre el libro de `tests/support/ledger.py`.
3. Ejecutar los tests. Un catálogo incoherente (métrica inexistente, dependencia circular, línea desconocida) no carga y hace fallar el despliegue.

## Límites conocidos

- **Presupuesto.** La comparación con presupuesto no está: habría que sincronizar los modelos de presupuesto de Odoo.
- **Asientos de cierre.** Si se contabilizan asientos de regularización a fin de ejercicio, las cuentas de gastos e ingresos quedan a cero y el resultado de ese mes sale distorsionado. Odoo no los genera por defecto; si un cliente los usa, habrá que excluir su diario.
- **Fotos actuales.** El pendiente de cobro y pago, el inventario y la cartera de oportunidades reflejan la última sincronización. No tienen histórico, evolución ni comparación.
- **Periodos medios de cobro y pago.** Usan saldos con impuestos frente a ingresos y gastos sin impuestos, así que sobreestiman ligeramente. Es la simplificación habitual y está indicada en la descripción de la métrica.
- **Antigüedad de saldos por factura.** Se calcula sobre el vencimiento de la factura, no sobre cada plazo de pago.

## Detalle de apuntes

`POST /reports/entries` devuelve los apuntes contabilizados que componen una cifra: periodo, filtros
por empresa, línea de informe, cuenta, contacto o diario, búsqueda, orden y paginación (máximo 1.000
filas por petición). Incluye los totales de debe, haber y saldo de todo el conjunto, no solo de la
página, y el enlace a cada asiento en Odoo. Lo usa la tabla de detalle de los dashboards.

## Detalle de facturas

`POST /reports/invoices` devuelve las facturas de venta o de compra del periodo, o solo las que
tienen saldo pendiente hoy (`pendientes: true`, sin importar su fecha). Admite filtros por empresa,
contacto y comercial, búsqueda, orden y paginación. Incluye los días de retraso de cada factura
vencida, los totales de base, total y pendiente, y el enlace a la factura en Odoo.
