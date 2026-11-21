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

## Crear un informe con IA

En «Nuevo informe» hay un cuadro «Crear con IA». El usuario describe lo que quiere ver («el margen
por comercial y familia, con los diez peores clientes en cobro») y Claude devuelve la configuración
con la herramienta `proponer_informe` (`lib/reports/propose.ts`).

- Claude no escribe cifras ni código: solo una configuración con métricas del catálogo.
- El servidor la pasa por la misma validación que cualquier informe. Si falla, devuelve los
  errores a Claude y admite hasta dos correcciones. Nunca llega al editor algo sin validar.
- Lo propuesto se carga en el editor como borrador, con su vista previa. No se guarda hasta que el
  usuario pulsa Guardar, y se puede deshacer.
- Cuenta contra el límite diario del asistente y queda en su registro de uso con su coste.

## Métricas a medida

Ajustes > Métricas (solo administradores de Sentidiño). Dos formas de definir una:

| Forma | Ejemplo | Qué admite |
| :--- | :--- | :--- |
| Fórmula | `gastos_personal / ingresos * 100` | Sumas, restas, multiplicaciones, divisiones y paréntesis entre métricas y números |
| Métrica filtrada | Otros gastos, solo de la cuenta 621 | Una métrica existente limitada a unas cuentas o diarios |

El motor las valida al guardar (`engine/metrics/custom.py`): operaciones permitidas, métricas que
existen, sin dependencias circulares, filtros que la métrica admite, y sin mezclar fotos de hoy con
métricas de un periodo. Se guardan en `custom_metrics` y se suman al catálogo de ese cliente, así
que aparecen en el editor de informes y en el asistente sin desplegar. Una definición que deja de
ser válida se ignora: no tumba el catálogo. No se puede borrar una métrica que usa otra métrica o
un informe.

No disponible todavía: filtrar por cuenta analítica o por etiqueta. El modelo de datos actual no
lleva esas dimensiones en los apuntes.

## Plantillas por sector

`packages/catalog/plantillas/*.yaml`: distribución, servicios profesionales, fabricación y comercio
minorista. Cada una trae sus informes y sus métricas propias. Se aplican desde Ajustes > Informes
(administradores de Sentidiño) al dar de alta a un cliente: el motor crea las métricas y la
interfaz valida y guarda los informes. Aplicarla dos veces no duplica nada. Una plantilla mal
escrita detiene el despliegue del motor, no falla después.

## Avisos por umbral

Ajustes > Avisos (administradores): «avisar si la tesorería prevista baja de 20.000 €». Se puede
vigilar cualquier métrica del catálogo en un periodo, o el saldo mínimo de caja previsto a 13
semanas (escenario esperado o prudente).

- No hay envío por correo. Los avisos se comprueban al abrir el Resumen y se enseñan arriba.
- La comparación es entre decimales exactos, sin coma flotante. En el umbral exacto no salta.
- El valor se pide con el ámbito de datos de quien mira: un comercial con cartera asignada no ve
  avisos sobre cifras que no puede ver.

## Fuera de la fase 8

El envío programado por correo queda fuera por decisión de producto: los informes se descargan en
PDF con el botón que ya existe, y los avisos se ven dentro de la app.
