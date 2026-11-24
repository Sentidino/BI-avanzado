# Manual de usuario

Sentidiño BI enseña las cifras de tu empresa a partir de lo que está en Odoo: resultados, tesorería, clientes, ventas, compras y previsiones. También puedes preguntarlas en lenguaje natural. La app solo lee de Odoo; nada de lo que hagas aquí cambia tu ERP.

## Entrar

Entra con el correo y la contraseña que te ha dado la persona administradora de tu empresa. Después de varios intentos fallidos seguidos, la entrada se bloquea unos minutos.

Si un administrador te cambia la contraseña, el rol o la cartera que ves, se cierran las sesiones que tuvieras abiertas y tienes que volver a entrar.

## Las páginas

| Página | Para qué sirve |
| :--- | :--- |
| Resumen | Las cifras clave del periodo, los avisos activos y las decisiones de caja más urgentes |
| Resultados | Cuenta de resultados con cascada de ingresos a resultado neto; un clic en una partida muestra sus gastos y sus apuntes |
| Tesorería | Caja, cobros y pagos pendientes y su antigüedad |
| Clientes | Facturación, cobro y concentración por cliente |
| Ventas | Pedidos, margen y ventas por comercial, familia y producto |
| Compras | Compras por proveedor y valor del stock |
| Informes | Informes propios de tu empresa, flujo de caja libre y facturas pendientes con enlace a Odoo |
| Previsiones | Previsión de ingresos y gastos a 12 meses y de caja a 13 semanas, con su margen de error |
| Preguntar | El asistente de IA |

Algunas páginas pueden no aparecer: depende de tu rol y de la cartera que tengas asignada.

## Filtros y detalle

- **Periodo:** este mes, trimestre, año, últimos 12 meses o fechas a medida. Las cifras se comparan con el periodo anterior o con el mismo del año anterior.
- **Empresa:** si hay varias en Odoo, puedes ver una o todas.
- **Filtro cruzado:** un clic en una barra (un cliente, un comercial, una partida) filtra el resto de la página. Para quitarlo, pulsa la etiqueta del filtro.
- **Profundizar:** un clic en un mes de la gráfica de evolución baja de año a trimestre y a mes, hasta los apuntes.
- **Tablas de detalle:** se pueden ordenar, buscar y exportar a Excel o CSV. El número de factura abre la factura en Odoo.
- **PDF:** el botón PDF de cada página la prepara para imprimir o guardar.

Al pie de cada página se indica la fecha de los datos y si el último cuadre con Odoo fue correcto. Las cifras son las de la última sincronización, no las de este instante.

## Preguntar a la IA

Escribe la pregunta como se la harías a una persona: «¿Cuánto hemos facturado este trimestre?» o «¿Qué clientes deben más de 90 días?». También puedes pulsar «Preguntar» en cualquier gráfica para preguntar sobre ella.

- **Origen de las cifras:** la IA no calcula; pide las cifras al motor. Cada respuesta incluye «Cómo se ha calculado», con la métrica, el periodo y los filtros usados.
- **Cifras sin respaldo:** si la IA escribe una cifra que no sale de una consulta, la app la rechaza y le pide que corrija.
- **Límite diario:** hay un número máximo de preguntas por persona y día.

## Ajustes, para administradores

| Ajuste | Qué hace |
| :--- | :--- |
| Conexión | Dirección, base de datos, usuario y API key de Odoo. La clave no se vuelve a mostrar; si cambias el servidor, la base o el usuario, hay que escribirla otra vez |
| Datos | Lanzar una sincronización y fijar cada cuánto se hace sola |
| Plan de cuentas | En qué partida de la cuenta de resultados entra cada cuenta contable |
| Usuarios | Altas, roles (lector o administrador), cartera de comercial y contraseñas |
| Informes | Crear informes con el editor o con IA, aplicar plantillas por sector, ver versiones anteriores |
| Avisos | Umbrales que se vigilan, como «tesorería por debajo de 20.000 €»; aparecen en el Resumen |
| Marca | Nombre, logotipo y color |
| Asistente | Uso y coste de la IA, y batería de preguntas de prueba |
| Auditoría | Quién ha entrado, qué ha consultado o exportado y qué ha cambiado |
| Privacidad | Contactos de protección de datos y descarga de todos los datos de la empresa |

## Si algo no cuadra

- **Una cifra no coincide con Odoo:**
  1. Comprueba la fecha de los datos al pie de la página.
  2. Lanza una sincronización en Ajustes > Datos.
  3. Si el pie dice que el cuadre ha fallado, avisa a Sentidiño.
- **Una cuenta aparece en una partida que no toca:** corrígelo en Ajustes > Plan de cuentas.
- **No ves una página o una cifra:** puede ser por tu rol o por la cartera que tienes asignada. Pregunta a la persona administradora.

## Módulos

La app tiene dos módulos: **Finanzas** (resumen, resultados, tesorería, clientes, ventas, compras, informes y previsiones) y **CRM** (oportunidades, cartera y previsión de contratación).

En Ajustes > Usuarios, un administrador decide:

- **Qué ve cada rol por defecto.** Sin tocar nada, lectores y administradores del cliente ven Finanzas.
- **Qué ve una persona concreta.** «Elegir para esta persona» le da otros módulos distintos de los de su rol.

Quien no tiene un módulo no ve su menú ni sus cifras, tampoco a través del asistente: la comprobación se hace al pedir los datos al motor, no solo en el menú. Los administradores de Sentidiño lo ven todo.
