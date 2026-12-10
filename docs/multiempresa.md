# Multiempresa: una empresa cada vez

Cuando el Odoo del cliente tiene varias empresas, Sentidiño BI enseña **una cada vez**. Sumar empresas sin eliminar las operaciones entre ellas (y quizá en monedas distintas) da cifras que no son de nadie.

## Qué pasaba

La empresa se elegía en la barra de filtros de cada informe y viajaba en la URL. Al cambiar de pantalla desde el menú se perdía y todo volvía a «todas las empresas», sumadas. Varias pantallas ni siquiera tenían selector. Resultado: cifras mezcladas sin que se notara.

## Cómo funciona ahora (MULTI-1)

- **Selector único en la cabecera**, visible solo si Odoo tiene más de una empresa. Se elige una vez y se mantiene al navegar y entre visitas (cookie `empresa`, preferencia de vista, no un permiso).
- **Por defecto, la empresa principal** (la de identificador más bajo en Odoo), nunca la suma.
- **«Todas las empresas (suma sin consolidar)»** existe, pero hay que pedirla a propósito y va rotulada así.
- La barra de filtros de cada informe recuerda qué empresa se está viendo (también al imprimir). La empresa **ya no viaja en la URL**: un enlace antiguo con `?empresa=` no cambia de empresa a escondidas.

### Dónde se aplica

La empresa seleccionada se pone en las funciones que hablan con el motor, no en las páginas, para que ninguna pantalla ni el asistente se la salten (igual que el ámbito del comercial).

| Dato | Dónde se aplica | Comportamiento |
| :--- | :--- | :--- |
| Métricas del catálogo (dashboards, informes, Mi dashboard, avisos, asistente) | `lib/metrics.ts` → `queryMetrics` | La seleccionada **manda** sobre la que pida la consulta. Las 54 métricas admiten el filtro; si alguna no lo admitiera, se rechaza en vez de enseñarse como si fuera de la empresa |
| Asientos y facturas (detalles, pendientes de cobro y de pago) | `lib/dashboard.ts` | Igual |
| Flujo de caja libre | `lib/cashflow.ts` | Igual |
| Clientes: buscador, cabecera, detalle y ranking | `lib/clients.ts` y el motor (`/clientes/*`) | Igual. El buscador y la cabecera no filtraban; ahora sí, **también las suscripciones** (el contrato de la matriz no se atribuye a la filial) |
| Proyectos (cartera, ficha, presupuesto derivado, alertas y desviaciones) | `lib/projects.ts` y el motor (`/proyectos/*`) | Solo la parte de la empresa: sus apuntes analíticos, sus pedidos de venta y sus compras. Un proyecto con toda su actividad en otra empresa no aparece; uno sin actividad en ninguna, sí. El avance (tareas, horas, hitos) es del proyecto entero, y el presupuesto propio también: la ficha lo avisa |
| Sentidiño BI+ | `lib/bi-plus.ts` | Ya trabajaba empresa a empresa; ahora arranca en la seleccionada si la pantalla no pide otra |
| Tesorería a 13 semanas (Previsiones, avisos y asistente) | `lib/forecasts.ts` → `GET /forecasts?empresa=` | Se calcula en el momento solo para la empresa seleccionada (saldo, facturas pendientes, nóminas, recurrentes e IVA de esa empresa). Con «todas», la suma guardada |
| Análisis financiero II (ejecuciones, liquidez y supuestos) | Motor (`/af2/*`) | Siempre de una sola empresa: no existe «todas» |

### Lo que todavía suma todas las empresas (y lo dice)

Con una empresa seleccionada, estas pantallas muestran un aviso «Aquí se suman todas las empresas» en lugar de mezclar en silencio:

| Pantalla | Por qué | Siguiente paso |
| :--- | :--- | :--- |
| Previsiones: cierre del año (series mensuales) | Se precalculan para todo el cliente | MULTI-2: precalcular por empresa |
| CRM (previsión de contratación, actividad, informes comerciales, avisos) | Sus consultas propias no filtran por empresa; las cifras que vienen del catálogo sí | MULTI-2 |

El simulador tiene su propia elección de empresa al crear cada plan y no cambia.

## Empresas sin contabilidad

Si la empresa seleccionada no tiene asientos, las pantallas contables muestran el estado vacío habitual («Todavía no hay datos que mostrar»), no las cifras de otra empresa. Las pantallas que no dependen de la contabilidad (ventas, compras, clientes) siguen funcionando con sus datos.

## Verificado

- Vitest: resolución de la selección (5), inyección en `queryMetrics` (4: se añade, manda sobre la pedida, rechaza lo que no se puede limitar, no añade nada sin selección) y filtros de URL.
- Motor: el buscador y la cabecera de cliente por empresa, con importes calculados a mano, y los contratos de suscripción por empresa.
- e2e, con un Odoo simulado de dos empresas: por defecto la matriz (2.933,63 €), al elegir la filial solo lo suyo (999,99 €), la elección sigue en otra pantalla, «todas» suma (3.933,62 €), el aviso aparece donde toca y un enlace viejo con `?empresa=2` no cambia de empresa. Auditoría axe en claro, oscuro y 390 px.

## Límites

- No hay permisos por empresa: cualquier usuario puede elegir cualquier empresa. Si hace falta restringir, es una fase aparte.
- «Todas» suma tal cual: sin eliminaciones entre empresas ni conversión de moneda.
- Las alertas de umbral del Resumen se evalúan con la empresa que esté mirando quien abre la página.
- No se ha probado con un Odoo real multiempresa ni el caso concreto de una empresa sin contabilidad; el e2e usa dos empresas simuladas, ambas con asientos.
