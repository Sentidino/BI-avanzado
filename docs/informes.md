# Informes como configuración

Un informe es un JSON validado, no código. Añadir o cambiar un informe de un cliente es guardar
una configuración: no hay que desplegar.

## Qué es un informe

`apps/web/src/lib/reports/schema.ts` define el formato. Un informe tiene título, entradilla,
filtros por defecto y una lista de elementos colocados en una rejilla de 12 columnas.

| Elemento | Qué muestra | Opciones principales |
| :--- | :--- | :--- |
| `kpi` | Tarjetas con valor, variación y minigráfica | `grupos` de métricas, `destacado`, `enlace` |
| `grafica` · `evolucion` | Líneas por mes, trimestre o año, con profundización | `metricas`, `rango`, `detalle`, `fondo` |
| `grafica` · `barras` | Ranking de una métrica por una dimensión | `metrica`, `dimension`, `limite`, `filtra`, `requiere` |
| `grafica` · `antiguedad` | Saldos por tramo de vencimiento | `metrica` |
| `grafica` · `cascada` | Cuenta de resultados, de ingresos a resultado | `destino`, `salto` |
| `grafica` · `partidas` | Gastos por partida de la cuenta de resultados | `salto` |
| `tabla` · `apuntes` | Apuntes contables con enlace a Odoo | `lineas` |
| `tabla` · `facturas` | Facturas de venta o de compra con enlace a Odoo | `clase`, `pendientes` |
| `texto` | Una nota, con enlace opcional | `cuerpo`, `enlace` |
| `decisiones` | Recomendaciones más urgentes del flujo de caja | `maximo` |

Todos los elementos comparten `id`, `pos` (`x`, `y`, `w`, `h`), `titulo`, `descripcion`, `ancla`,
`aplica` (qué filtros cruzados le afectan) y `con_filtro` (textos alternativos cuando hay un
filtro activo, con `{valor}` como nombre de lo filtrado).

Lo que el formato no admite, a propósito: SQL, fórmulas, rutas externas y campos desconocidos. Un
elemento solo nombra métricas y dimensiones del catálogo; las cifras las calcula el motor.

## Validación

Antes de guardar se comprueba:

1. La forma, con el esquema. Un campo mal escrito se rechaza: no pasa en silencio.
2. Que cada métrica exista en el catálogo y admita el desglose que se le pide.
3. Que el identificador no sea una ruta reservada de la aplicación.

## Dónde se guarda

Tablas `reports` y `report_versions` (migración 0008). Cada guardado crea una versión nueva y deja
la configuración completa en el historial. Restaurar una versión anterior no borra nada: la
restaurada pasa a ser la más reciente.

## Los seis informes de partida

Resumen, Resultados, Tesorería, Clientes, Ventas y Compras ya no tienen código propio: son seis
configuraciones en `apps/web/src/lib/reports/defaults.ts`, pintadas por el mismo componente que
cualquier otro informe (`components/reports/view.tsx`). Si un cliente modifica uno, su versión
guardada sustituye a la de partida; «Restablecer» la quita.

La migración se comprobó comparando lo que mostraban antes y después: indicadores, títulos y
tablas idénticos en 10 vistas (las seis páginas más variantes con filtros, otro periodo y otro
detalle temporal).

## Gestión

Ajustes > Informes (administradores):

- **Exportar JSON** de cualquier informe, para llevarlo a otro cliente. Solo lleva configuración.
- **Importar** un JSON, desde archivo o pegado. Si el identificador existe, es una versión nueva.
- **Historial** con autor, fecha y nota, y **Restaurar** cualquier versión.
- **Restablecer** un informe de partida o **Borrar** uno propio. Pide confirmación.

Los informes propios se ven en `/informes/<identificador>` y aparecen en el índice de Informes.

## Pendiente en la fase 8

- **8b:** editor visual (añadir, mover y redimensionar), duplicar, deshacer, permisos por informe
  y rol, y filtro de datos por usuario.
- **8c:** métricas a medida, plantillas por sector, creación con IA y alertas dentro de la app.

El envío programado por correo queda fuera por decisión de producto: los informes se descargan en
PDF con el botón que ya existe.
