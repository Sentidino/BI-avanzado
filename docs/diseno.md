# Diseño de la interfaz

Evolución del diseño a partir de las instrucciones de diseño de dashboards (shadcn/ui, ECharts y TanStack Table). Se mejora la app existente por fases; no se sustituye por una plantilla.

## Diagnóstico de partida

Medido el 25 nov 2026 con la app en local, con 17 pantallas en escritorio (1440 px) y en móvil (390 px).

| Aspecto | Estado | Problema |
| :--- | :--- | :--- |
| Navegación | Barra superior con 11 enlaces; en móvil, tira con desplazamiento lateral | No escala con los módulos (Finanzas, CRM), no agrupa y en móvil esconde la mitad del menú |
| Barra de filtros | Periodo, fechas, comparación, empresa y PDF en una fila que se parte | El botón PDF quedaba suelto en su propia línea; en móvil los filtros ocupaban media pantalla |
| Tarjetas KPI | Valor, variación y minigráfica | La tarjeta destacada dejaba un hueco grande y el punto final de la minigráfica salía deformado |
| Gráficas | ECharts 6 con componente propio (`components/charts`), tema corporativo, es-ES y EUR | Se dibujan al hacerse visibles: buena carga, pero las tarjetas se ven vacías hasta entonces |
| Tablas | Hechas a mano, con orden y búsqueda en algunas | Sin visibilidad de columnas, paginación ni exportación de lo filtrado común |
| Tokens | OKLCH, tres fondos (claro, cielo y oscuro), acento por cliente | Base sólida: se conserva |
| Calidad | 0 errores de consola, 0 desbordes horizontales, 0,6–1,6 s por pantalla | — |

**Dependencias.** Next 16, React 19, Tailwind 4, `radix-ui` 1.8 (incluye Dialog, DropdownMenu, Tooltip y Collapsible), ECharts 6 y Lucide. No hay TanStack Query; TanStack Table se añade en la fase 4.

## Fases

| Fase | Contenido | Estado |
| :--- | :--- | :--- |
| 1 | Menú lateral plegable, cabecera, tokens y pantalla piloto (Resumen) | Hecho |
| 2 | Gráficas: leyenda seleccionable, zoom donde aporte, tipo de gráfica según la pregunta, CRM con gráficas | Hecho |
| 3 | Filtros cruzados: etiquetas, quitar todos, volver al nivel anterior y detalle conciliable | Hecho |
| 4 | Tablas con TanStack Table: orden, búsqueda, columnas, paginación y exportación | Hecho |
| 5 | Dashboards personalizables: cada usuario ordena y oculta los bloques de sus pantallas | Hecho |

## Fase 1: menú y pantalla piloto

- **Menú lateral** agrupado por módulo (Finanzas, CRM y ventas, Herramientas), con iconos Lucide y la página actual marcada con una barra de acento.
  - Se pliega a solo iconos, con su nombre al pasar el ratón.
  - El estado plegado se guarda en una cookie de interfaz (`menu`), sin datos personales, para que el servidor lo pinte ya como estaba.
  - Respeta los módulos y el rol de cada usuario. El modelo está en `lib/nav.ts`, con tests.
- **Móvil y tableta:** cajón lateral (Radix Dialog) que se cierra al elegir una página.
- **Cabecera:** ruta de navegación («Finanzas › Resumen») y menú de usuario con nombre, rol, correo, fondo de la aplicación y «Salir».
- **Accesibilidad:** enlace «Saltar al contenido» como primer foco con teclado.
- **Barra de filtros:** periodo y formulario en una fila. Debajo, las fechas en texto, los filtros activos con «Quitar todos» y el PDF a la derecha. En móvil, las fechas y la comparación se pliegan tras un botón. Sigue funcionando sin JavaScript.
- **Tarjetas KPI:** la destacada usa todo su alto, la minigráfica tiene un área suave y el punto final ya no se deforma.
- **CRM:** sus cuatro páginas pasan al menú lateral; desaparecen las pestañas internas.
- **Impresión y PDF:** el menú lateral y la cabecera no se imprimen.

**Sin dependencias nuevas.** Todo sale de `radix-ui` y `lucide-react`, que ya estaban instalados.

**Vuelta atrás:** revertir el PR. No hay cambios en el motor ni en la base de datos.

## Fase 2: gráficas

El componente `EChart` ya cubría lo que piden las instrucciones:
- Se adapta al contenedor (ResizeObserver) y libera la instancia y los listeners al desmontarse.
- Sigue el tema, con tonos validados para claro y oscuro.
- Formatea en es-ES y EUR, con leyenda que oculta series, cursor compartido entre gráficas y selección tipada para el filtro cruzado.
- Carga diferida (solo se dibuja al acercarse a la vista) y zoom temporal en las series largas.

Esta fase añade lo que faltaba:

- **Superficie de carga.** Mientras una gráfica no se ha dibujado se ve una superficie suave, no un hueco en blanco.
- **Gráficas del CRM**, elegidas según la pregunta que responden:

| Pantalla | Pregunta | Gráfica |
| :--- | :--- | :--- |
| Previsión | ¿Llegamos al objetivo en cada ventana? | Barras apiladas: contratado y cartera ponderada. El objetivo es un contorno discontinuo y solo se dibuja si hay uno comparable; sin objetivo no se inventa ninguna meta |
| Actividad | ¿Cuánto ha entrado en cada hito? | Barras horizontales. No es un embudo: cada hito se cuenta por su propia fecha y no son la misma cohorte, así que un embudo sugeriría una conversión que no lo es |
| Contratación | ¿Quién ha contratado más? | Ranking horizontal que separa lo vendido con y sin oportunidad en el CRM |

- **Móvil.** Etiquetas cortas y todas visibles («Mes», «Trimestre», «90 días», «180 días»).

## Fase 3: filtros cruzados y profundización

Ya existía la base: el estado de los filtros vive en la URL (periodo, comparación, empresa, detalle y filtros cruzados). Un clic en una gráfica navega a la vista filtrada, así que un enlace reproduce la vista y «Atrás» funciona. El motor filtra en el servidor: nunca se descargan datos de otras empresas para filtrarlos en el navegador.

Esta fase añade:

- **Subir de nivel.** Tras profundizar, la barra ofrece «Subir a…» el nivel anterior: de un mes a su trimestre (por meses) y de un trimestre a su año (por trimestres). El cálculo está en `lib/filters.ts` (`parentPeriod`), con tests.
- **Restablecer.** Si la vista se aparta de la inicial, un enlace vuelve a «Este año» sin filtros.
- **Quitar todos.** Con más de un filtro cruzado activo, se quitan todos de una vez (añadido en la fase 1).
- **Alternativa con teclado.** En la vista de tabla de las gráficas que profundizan, la primera columna es un enlace a la misma vista que un clic en la gráfica: evolución por periodos, barras, partidas de gasto y la cascada de ingresos a resultado.

**Conciliación comprobada.** La tarjeta de Ingresos del segundo trimestre de 2026 (160.080 €) es la suma de abril, mayo y junio en la tabla de la gráfica (58.117 + 49.904 + 52.059 €). Con el EBITDA pasa lo mismo: 13.449 €.

## Fase 4: tablas

**Dependencia nueva: `@tanstack/react-table` 9.3.1 (MIT)**, fijada sin rango. Pide React 18 o superior y la app usa React 19. Es la v9: no había código en v8, así que no se mezclan las dos API.

**Peso.** La página de Actividad pasa de 432 KB a 450 KB de JavaScript comprimido (+18 KB). Las páginas que no usan la tabla no cambian: el Resumen sigue en 436 KB.

**Qué tabla usa cada pantalla:**

| Tabla | Dónde | Cómo |
| :--- | :--- | :--- |
| `DetailTable` (sin cambios) | Detalle de asientos, facturas, ventas y compras | Con miles de filas, el **motor** ordena, busca y pagina. El total suma todas las filas, no solo las cargadas, y la exportación (CSV y Excel) respeta permisos y filtros |
| `DataTable` (nueva, TanStack Table) | Tablas del CRM: previsión por comercial, conversión por origen, operaciones estancadas y contratación por comercial | Pocos cientos de filas ya calculadas por el motor: orden, búsqueda, columnas a elegir, paginación y exportación de lo filtrado en el navegador |

**Detalles de `DataTable`:**

- **Columnas declarativas.** Tipos: texto, importe, entero, porcentaje, días, fecha y enlace. Son solo datos, así que el servidor se las pasa al cliente sin funciones. El formato es-ES lo pone la tabla.
- **Sin dato.** En cifras, «No evaluable»; en texto y fechas, «—».
- **Totales.** Los calcula el motor y se pasan como pie. Con una búsqueda activa el pie se oculta, para no presentar como total una suma de filas que no se ven.
- **Exportación.** CSV y Excel con las columnas visibles, en el orden y con el filtro actuales. Las cifras van sin formato para que la hoja de cálculo las trate como números.
- **Accesibilidad.** Cabeceras con botón de orden y `aria-sort`, y la primera columna como cabecera de fila.

**Qué no se hace y por qué.** No se usan virtualización, agrupación, filas expandibles ni ajuste de anchura de columnas: con estos volúmenes no aportan. Tampoco hay edición: el módulo es de solo lectura.

## Fase 5: pantallas personalizables

**Decisión de Sentidiño:** cada usuario puede **ordenar y ocultar** los bloques de sus pantallas. No hay arrastre ni cambio de tamaño libre: no se añade React Grid Layout y las pantallas siguen siendo legibles e imprimibles.

- **Dónde se guarda.** En la tabla `report_layouts` (migración 0021): una fila por usuario e informe, con orden, bloques ocultos y versión del esquema. Nada se guarda en el navegador. La tabla lleva `tenant_id`, así que entra en la exportación y el borrado de datos del cliente.
- **Qué cambia.** Solo la presentación: las cifras, los permisos y el ámbito de datos son los mismos. Los bloques ocultos ni se piden al motor.
- **Robustez.** Si el administrador añade un bloque al informe, aparece al final y visible. Los que ya no existen se ignoran, y una versión de esquema desconocida se descarta. El servidor valida que el orden recibido contiene exactamente los bloques reales y que al menos uno queda visible.
- **Rejilla.** Con disposición personal, los bloques se colocan en su orden en filas de 12 columnas. Si una fila no se llena porque se ha ocultado un bloque, sus bloques se ensanchan en proporción y no quedan huecos. En móvil, una columna.
- **Interfaz.** Un botón «Personalizar» en la cabecera de cada informe, con un punto si hay cambios guardados. Abre un panel con subir, bajar y mostrar u ocultar por bloque, «Guardar» y «Restablecer». Se usa igual con teclado, en móvil y con lector de pantalla.

### Mi dashboard (DASH-1)

Una página propia, **Finanzas → Mi dashboard** (`/mi-dashboard`), con los elementos de los informes que el usuario ha fijado. Cada tarjeta, gráfica o tabla de un informe trae un botón **Fijar** sobre su borde superior (**Quitar** si ya está fijada), que no se imprime.

Decisiones (delegadas, 28/11/2026):
- **Página propia, no la disposición del Resumen**: la disposición actual es por usuario e informe y no puede mezclar bloques de informes distintos.
- **Se guarda una referencia, no una copia.** La tabla `dashboard_pins` (migración 0050) guarda informe y elemento. Si el informe cambia, el elemento cambia; si el informe o el elemento desaparece, la página avisa y ofrece quitarlos. Lleva `tenant_id` y entra en el export y el borrado de datos del cliente.
- **Los permisos se comprueban al pintar, no al fijar.** Si el usuario ya no llega al informe (por su rol) o al módulo, el elemento no se enseña ni se lista como inexistente. Los datos de cada elemento pasan por las mismas consultas, con el ámbito del usuario: **fijar no da acceso a nada nuevo**. Al fijar, el servidor comprueba el módulo, el informe, el rol y que el elemento existe y se puede fijar.
- **Orden y ocultar** reutilizan la personalización de arriba (`report_layouts` con el identificador `mi-dashboard` y el mismo panel «Personalizar»). Sin disposición guardada, se muestra en el orden en que se fijó, en flujo. Quitar de verdad es el botón del propio elemento.
- **No se pueden fijar** los bloques de BI+ (dependen del contexto del informe: su corte, su narrativa y sus permisos) ni las pantallas del CRM, que no son informes de configuración.
- **Máximo 24 elementos por usuario**; la inserción es idempotente y el tope se comprueba bajo bloqueo de la fila del usuario para que dos peticiones a la vez no lo superen.
- Los filtros de la página (periodo, empresa, filtro cruzado) se aplican a todos los elementos a la vez, como en cualquier informe.

