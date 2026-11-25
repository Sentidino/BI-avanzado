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

**Dependencias.** Next 16, React 19, Tailwind 4, `radix-ui` 1.8 (incluye Dialog, DropdownMenu, Tooltip y Collapsible), ECharts 6 y Lucide. No hay TanStack Table ni TanStack Query.

## Fases

| Fase | Contenido | Estado |
| :--- | :--- | :--- |
| 1 | Menú lateral plegable, cabecera, tokens y pantalla piloto (Resumen) | Hecho |
| 2 | Gráficas: leyenda seleccionable, zoom donde aporte, tipo de gráfica según la pregunta, CRM con gráficas | Hecho |
| 3 | Filtros cruzados: etiquetas, quitar todos, volver al nivel anterior y detalle conciliable | Hecho |
| 4 | Tablas con TanStack Table: orden, búsqueda, columnas, paginación y exportación | Pendiente |
| 5 | Dashboards personalizables. Necesita guardar preferencias por usuario en el servidor: se plantea antes de tocar la arquitectura | Pendiente |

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

