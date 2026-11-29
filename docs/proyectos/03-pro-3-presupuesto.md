# PRO-3: presupuesto teórico de cada proyecto (motor)

Tercera fase del tablero de proyectos. Calcula lo que cada proyecto **debería** ingresar y costar, para compararlo después con lo real (PRO-5). Sin pantalla todavía.

- Código: `apps/engine/engine/proyectos/presupuesto.py` y las rutas de `engine/routers/proyectos.py`.
- Migración 0057: tabla `project_budgets`.
- Pruebas: `tests/test_proyectos_presupuesto.py` (4), con los importes calculados a mano.

## Las dos fuentes

Odoo Community no tiene presupuesto de proyecto, y vosotros presupuestáis con pedidos y facturas de Odoo. Por eso hay dos fuentes, y **cada cifra dice cuál se ha usado**:

| Fuente | Cómo se obtiene | Cuándo manda |
| :--- | :--- | :--- |
| **Propio** (la app) | Ingresos y costes por tipo tecleados (personal, compras, otros) y las horas, con motivo | Si existe, es el vigente |
| **Derivado de Odoo** | Ver abajo | Si no hay propio y se puede derivar algo |
| **Ninguno** | No hay con qué calcular | «No evaluable»: no se inventa un cero |

### Qué se deriva de Odoo

| Partida | Cálculo |
| :--- | :--- |
| Ingresos | Pedidos de venta **confirmados** del proyecto, sin impuestos (puede haber varios); un borrador no cuenta |
| Personal | Horas asignadas en las tareas activas (si no hay tareas, las del proyecto) **por** el coste hora medio de los partes de horas del propio proyecto (coste valorado entre horas) |
| Compras | Pedidos de compra confirmados repartidos a la cuenta analítica del proyecto, por su reparto: el total del pedido, no solo lo pendiente |
| Otros gastos | No se puede derivar: solo salen de un presupuesto propio |

Si falta una partida, el margen teórico sale **parcial** (sobrestimado) y se marca `completo: false` con la lista de lo que falta. Si hay horas asignadas pero ningún parte del que sacar el coste hora, el personal queda sin derivar y se explica.

## Versiones del presupuesto propio

Cada cambio guarda una **versión nueva** y nunca pisa la anterior; vale la última y las demás quedan para ver cómo ha cambiado el presupuesto. Los importes son `NUMERIC` y viajan como texto. Nada se escribe en Odoo.

## Endpoints

| Ruta | Hace |
| :--- | :--- |
| `GET /proyectos/{id}/presupuesto` | El presupuesto vigente, el derivado de Odoo (para comparar) y todas las versiones propias |
| `PUT /proyectos/{id}/presupuesto` | Guarda una versión nueva (ingresos, personal, compras, otros, horas y motivo); sin negativos ni formatos raros |

Con `responsable`, un responsable de proyecto solo ve y cambia el de sus proyectos; un proyecto de otro cliente o ajeno da 404. Quién puede *teclear* un presupuesto lo decide la interfaz (propuesta: solo la gerencia).

## Límites

- El coste hora es el **medio observado en el proyecto**: sin partes de horas no hay coste hora, y un proyecto nuevo no tiene presupuesto de personal derivado hasta que alguien imputa horas. Con un presupuesto propio no hace falta.
- Los pedidos se suman sin convertir de moneda.
- Los costes teóricos por mes (para la curva de gasto frente a presupuesto) llegan con la ficha (PRO-5 y PRO-6).
