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

## Editor

Ajustes > Informes > Editar (o «Nuevo informe»). Solo para administradores.

- **Distribución:** cada elemento es un bloque en la rejilla de 12 columnas. Se mueve arrastrando,
  cambia de tamaño arrastrando su esquina, y también con botones y campos para quien no use ratón.
  Al mover uno, los que pisa bajan: nunca se solapan.
- **Elementos:** se añaden por tipo, se duplican y se quitan.
- **Propiedades:** la métrica se elige del catálogo, agrupada por área; el desglose solo ofrece
  las dimensiones que esa métrica admite, y «le afectan los filtros de» solo los filtros que admite.
- **Deshacer y rehacer**, hasta 100 pasos. Arrastrar cuenta como un solo paso.
- **Vista previa con datos reales** sin guardar: el borrador se valida, se guarda aparte (tabla
  `report_drafts`, uno por usuario) y se pinta en `/vista-previa-informe`, dentro del editor, con
  sus filtros y sus clics funcionando.
- **Guardar** valida contra el esquema y el catálogo y crea una versión, con una nota opcional.
- **Duplicar** un informe desde la lista abre la copia en el editor.

El editor no calcula nada: solo cambia la configuración. La validación que decide es la del
servidor.

## Quién puede ver un informe

Cada informe lleva un rol mínimo (`acceso`): todos los usuarios, administradores del cliente o
administradores de Sentidiño. Quien no llega a ese rol no lo ve en el índice y recibe un «no
encontrado» si entra por la dirección.

## Usuarios y filtro de datos por usuario

Ajustes > Usuarios (administradores): crear usuarios, cambiar su rol, quitarles el acceso, cambiar
su contraseña y decidir qué datos ven.

A un lector se le puede asignar **la cartera de un comercial de Odoo**. Lo elige el administrador
en la app, de la lista de comerciales que figuran en pedidos, facturas o fichas de cliente.

Con una cartera asignada:

- Todo lo que se puede limitar a esa cartera llega filtrado por ella: pedidos, facturación,
  pendiente de cobro, oportunidades y las tablas de facturas.
- Lo que no se puede limitar **no se ve**: resultados, tesorería, apuntes contables, flujo de caja
  y previsiones son de toda la empresa. Los informes ocultan esos elementos y lo dicen.
- No puede pedir la cartera de otro comercial cambiando la dirección: su comercial manda.
- El asistente tiene el mismo límite, porque usa las mismas funciones.

El filtro se aplica en un solo sitio, las funciones que hablan con el motor
(`lib/scope.ts`, `lib/metrics.ts`, `lib/dashboard.ts`), no en cada pantalla. Una pantalla nueva
queda cubierta sin hacer nada.

Reglas de la gestión de usuarios: nadie se cambia su propio rol ni se desactiva; un administrador
del cliente no puede dar ni tocar el rol de administrador de Sentidiño; cada cambio queda en el
registro de auditoría.

## Pendiente en la fase 8

- **8c:** métricas a medida, plantillas por sector, creación con IA y alertas dentro de la app.

El envío programado por correo queda fuera por decisión de producto: los informes se descargan en
PDF con el botón que ya existe.
