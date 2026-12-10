# AF2-02 · Datos de liquidez que Odoo no tiene

Para saber si llega el dinero no basta el saldo del banco. Hacen falta tres datos que no están en Odoo y que introduce la empresa:

| Dato | Qué es | Cómo cuenta |
| :--- | :--- | :--- |
| **Reserva operativa** | La caja mínima que la empresa quiere conservar siempre | El colchón (D08) es lo que queda por encima de ella. Vale la de fecha más reciente: una reserva nueva sustituye a la anterior desde su fecha |
| **Línea de crédito** | Límite, dispuesto y vencimiento de una póliza | Disponible = límite − dispuesto. Solo cuenta si está comprometida (elegible) y vigente |
| **Caja restringida** | Saldo de bancos que no se puede usar: pignorado, en garantía | Se resta del saldo para obtener la caja utilizable |

## Quién y dónde

- **Ajustes → Liquidez** (`/ajustes/liquidez`), solo para el **administrador del cliente** (decisión 1 del inventario). Cada alta y cada retirada quedan en el registro de accesos (`liquidez.alta`, `liquidez.retirada`).
- **Siempre de una empresa** (decisión 9). Con una sola empresa en Odoo, esa. Con varias, la seleccionada en la cabecera; con «Todas las empresas» la pantalla pide elegir una, porque una póliza no es de «todas». Si se cambia de empresa en la cabecera entre abrir el formulario y guardarlo, no se guarda y se avisa.
- La asesoría y los lectores no entran en la pantalla: verán estos datos a través de los informes.

## Reglas

- **Con vigencia.** Cada dato vale desde una fecha y, si se indica, hasta otra. Un análisis usa lo vigente en cada fecha: una póliza que vence en marzo cuenta hasta el día de su vencimiento y deja de contar al siguiente.
- **Nada se borra: se retira.** Un dato retirado deja de contar y queda en el historial, para poder explicar lo que se calculó antes. Para cambiar un importe se registra el nuevo con su fecha y se retira el anterior.
- **Sin dato no hay cero.** Sin reserva registrada, la reserva es «Sin registrar» (`null`); sin ninguna línea vigente, el disponible también. La caja restringida sí vale cero si no hay ninguna, que es lo habitual. Las plantillas de tesorería darán entonces la caja prevista y dejarán pendiente lo que dependa del dato que falta (`sin_reserva_operativa`, `sin_lineas_de_credito`).
- **Importes exactos.** Se escriben a la española («150.000,50»), se leen como texto decimal sin pasar por coma flotante, viajan como cadenas y se guardan en `NUMERIC(24, 2)`.
- Una línea no comprometida se ve en la lista, rotulada, pero no suma al disponible.

## Motor

| Ruta | Qué hace |
| :--- | :--- |
| `GET /af2/liquidez?empresa=` | Lo vigente hoy (resumen) y todos los datos de la empresa, con su estado: vigente, futuro, vencido, sustituido o retirado |
| `POST /af2/liquidez` | Registra un dato |
| `POST /af2/liquidez/{id}/retirar` | Lo retira. 404 si no es de este cliente; 409 si ya estaba retirado |

`engine/af2/liquidez.py` expone además `at(db, tenant, empresa, fecha)`, que devuelve la reserva, el disponible de las líneas y la caja restringida vigentes en una fecha. Es lo que usará la plantilla `weekly_liquidity` (AF2-03) semana a semana.

Tabla `af2_liquidity_items` (migración `0061`), con `tenant_id`, `empresa_id` y comprobaciones en la base de datos: tipo conocido, importe no negativo, dispuesto solo en líneas y entre cero y el límite, y fin de vigencia no anterior al inicio. No es un dato derivado de Odoo: se conserva al cambiar de Odoo o al empezar de cero, y se exporta y se borra con el resto de datos del cliente.

## Qué no hace

- No calcula todavía la tesorería: eso es AF2-03.
- No registra préstamos con su calendario de vencimientos (AF2-12).
- No hay carga de contratos ni extractos: el dato es el que declara la administración.
- No se puede editar un dato: se retira y se registra otro, para conservar el historial.

## Verificado

- Motor, `tests/test_af2_liquidez.py` (18): sin datos no hay ceros inventados; reserva, líneas (elegible, no elegible, vencida y futura) y caja restringida vigentes hoy, con 100.000 − 25.000,50 = 74.999,50 € disponibles; una reserva nueva sustituye a la anterior desde su fecha; lo vigente según la fecha, incluido el último día de una línea; retirar no borra; cada empresa y cada cliente tienen lo suyo, y otro cliente no ve ni retira un dato aunque conozca su identificador; doce altas que se rechazan sin dejar fila (dispuesto mayor que el límite, dispuesto en una reserva, fechas al revés, empresa inexistente, importe negativo, con tres decimales, como número, en notación científica, tipo desconocido, nombre vacío, «todas» y campos de más).
- Interfaz, `src/lib/liquidity-forms.test.ts` (6): lectura de importes a la española sin coma flotante, también con 15 dígitos y céntimos; rechazo de lo que no es un importe; formulario de reserva y de línea; mensajes de error.
- e2e (recorrido del dashboard): con «todas» hay que elegir empresa; sin datos sale «Sin registrar»; un importe mal escrito se rechaza; se registra una reserva de 150.000 € y una póliza con 74.999,50 € disponibles; la otra empresa no hereda nada; retirar la póliza la deja en el historial como retirada. Auditoría de accesibilidad en claro, oscuro y 390 px.
- La guarda estática de acciones de servidor, las pruebas de migraciones, de autorización de rutas y de aislamiento del SQL cubren lo nuevo.

No probado con un Odoo real.
