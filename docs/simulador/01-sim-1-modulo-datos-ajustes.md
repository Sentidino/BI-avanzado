# SIM-1: módulo, datos y ajustes

Primera fase del Simulador de gestión (diseño en `00-diseno.md`). Deja el módulo montado y seguro: quién
lo ve, dónde se guardan los planes y cómo se configura. **Todavía no hay asistente ni simulación**: eso
llega en SIM-2 a SIM-6. Cada plan que se crea hoy es una cabecera (nombre, periodo, empresa y quién lo
ve) con su historial.

## Qué hay

| Pieza | Qué es |
| :--- | :--- |
| Módulo `simulador` | Cuarto módulo de la app. **Solo se activa persona a persona** (decisión S8): nunca por rol ni por la lista de módulos propios de una persona. |
| Capacidad `simulador.editar` | Crear, editar y borrar planes propios: administrador del cliente, asesoría y Sentidiño. Un lector con el módulo activado solo ve lo que le compartan. |
| Menú «Simulador de gestión → Mis planes» | Solo para quien lo tiene activado. |
| Página `/simulador` | Planes propios y compartidos, y formulario de plan nuevo (a partir de Odoo o desde cero). |
| Página `/simulador/[id]` | Cabecera del plan, datos editables, historial y borrado. |
| Ajustes → Simulador | Quién lo usa y valores por defecto: duración, mes de inicio, sector, compartir por defecto, ayuda con Claude y máximo de escenarios. |
| Motor `/simulador/*` | Ajustes y planes, tras el secreto compartido y el cliente de la sesión. |

## Quién lo ve (S8)

- El administrador lo activa en **Ajustes → Usuarios** con la casilla «Simulador de gestión», aparte de
  los módulos del rol. Se guarda en `users.addon_modules`, así que activarlo **no rompe la herencia del
  rol**: la persona sigue viendo lo de su rol más el simulador.
- **Quien solo ve la cartera de un comercial no lo tiene, aunque se le active**: el simulador trabaja con
  los datos de toda la empresa, como BI+. Se resuelve en un solo sitio (`effectiveModules`), así que menú,
  páginas y acciones de servidor lo respetan a la vez. El formulario de usuarios lo avisa y el servidor
  ignora la casilla en ese caso.
- El personal de Sentidiño lo ve siempre, para dar soporte, y no cuenta como «activado» en la lista de
  Ajustes → Simulador.
- Los módulos por rol (tabla «Qué ve cada rol») **no ofrecen** el simulador, y aunque llegara guardado a
  la base de datos se descarta al leerlo.

## Planes: visibilidad y cambios

- Un plan es **privado de quien lo crea**. Se puede compartir; entonces el resto de usuarios del
  simulador del mismo cliente lo ven **solo para leerlo**.
- Para un usuario que no lo ve, o desde otro cliente, **el plan no existe (404)**: no se confirma que
  exista.
- Editar exige la **revisión** que se vio: si alguien lo cambió entretanto, 409 con «Vuelve a abrirlo».
  Un plan aprobado como presupuesto (SIM-8) no se puede cambiar.
- Cada cambio queda en el historial del plan (quién y cuándo). Al borrar un plan se borra su historial.
- Un plan «a partir de Odoo» exige una empresa que exista en los datos sincronizados; «desde cero» no.
- Máximo de 500 planes por cliente.

## Datos (migración 0051, todo con `tenant_id`)

`users.addon_modules` (JSONB), `sim_settings`, `sim_plans` y `sim_plan_events`, con restricciones en la
base de datos (rangos de horizonte, mes y año; origen y estado cerrados; sector entre los cuatro de las
plantillas). Entran solas en la exportación y el borrado de datos del cliente porque se descubren por la
columna `tenant_id`. Todo se borra en cascada al borrar el cliente o el plan. Ningún importe de dinero
se guarda todavía (llegan con los conceptos del plan, en `NUMERIC`).

## Seguridad

- Las rutas del motor cuelgan del secreto compartido y piden `X-Tenant-Id`: las recorren las pruebas de
  autorización de 08a sin tocar nada.
- Las tres rutas con identificador (`GET`, `PUT` y borrar un plan) están en el registro de aislamiento: un
  segundo cliente real las ataca con el identificador del primero y recibe 404 sin cambiar nada.
- El escáner de SQL recorre el código nuevo: toda sentencia sobre una tabla con `tenant_id` lo menciona.
- Las acciones de servidor comprueban capacidad en su cuerpo (la guarda estática de 08a las vigila) y
  dejan registro de auditoría (`simulador.plan.creado`, `.editado`, `.borrado` y `simulador.ajustes`).
- El motor acepta un usuario de la sesión que manda la interfaz; si es de otro cliente o no existe, no hay
  planes ni se crean (404). Nunca se guarda como autor.

## Decisiones tomadas en esta fase

- Los módulos que se activan por persona se guardan **aparte** (`addon_modules`) en vez de mezclarlos con
  la lista propia: mezclarlos habría roto el «Los de su rol» de quien solo quiere el simulador.
- El sector del cliente no existía en ningún sitio: se guarda en los ajustes del simulador, con los cuatro
  sectores de las plantillas (comercio, distribución, fabricación y servicios).
- La web traslada ahora también los mensajes de los 400 y 403 del motor, escritos ya para el usuario.

## Verificado

Ver la lista de la descripción del pull request.

## Fuera de esta fase

El asistente paso a paso, el punto de partida con los datos de Odoo, el motor de simulación, el
laboratorio, la ayuda con Claude, la exportación y el paso a presupuesto (SIM-2 a SIM-8).
