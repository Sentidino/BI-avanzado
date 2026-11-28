# SIM-2: motor de simulación

Segunda fase del Simulador de gestión (diseño en `00-diseno.md`, sección 5). Es el **cálculo**: una
función pura con `Decimal` que, dado un plan y unas palancas, devuelve el resultado mes a mes. Todavía
no hay pantallas que lo usen (SIM-4 a SIM-6) ni datos de Odoo que lo alimenten (SIM-3).

- Código: `apps/engine/engine/simulador/modelo.py`.
- Ruta: `POST /simulador/simular`. Sin estado: recibe un plan y unas palancas, calcula y devuelve; no
  lee ni guarda nada. Con `descomponer: true` añade lo que aporta cada palanca.
- Pruebas: `tests/test_simulador_modelo.py` (40, con cifras hechas a mano) y tres de la ruta en
  `tests/test_simulador_planes.py`.

## Qué calcula

Para cada mes del horizonte (de 1 a 36):

| Concepto | Cómo sale |
| :--- | :--- |
| Ventas | Suma de las líneas de venta: importe al mes, unidades por precio, o un importe para cada mes |
| Coste de ventas | Por línea: porcentaje de sus ventas del plan, o coste por unidad por unidades |
| Personal | Por puesto: personas × sueldo anual × pagas del mes ÷ pagas × (1 + coste de empresa) |
| Gastos fijos | Por concepto, con su subida anual desde el mes 13 |
| Gastos puntuales | Importes de un solo mes que añade el usuario |
| EBITDA | Ventas − coste de ventas − personal − gastos fijos − gastos puntuales |
| EBIT | EBITDA − amortización (solo la de los CAPEX) |
| BAI | EBIT − intereses y comisiones de los préstamos |
| Resultado | BAI − impuesto |

La **caja** sale de los saldos de clientes (ventas del mes × días de cobro ÷ 30) y de proveedores (coste
de ventas del mes × días de pago ÷ 30). Cobros y pagos son la variación de esos saldos frente al mes
anterior, y el de apertura en el primer mes. El resto (personal, gastos, impuesto, inversión y
financiación) se paga en su mes. **La caja negativa se enseña como déficit** (con el mes en que empieza)
y no se cubre con deuda ficticia.

Además devuelve: totales de cada fila, caja mínima y su mes, meses en déficit y el **punto de equilibrio**
(ventas mensuales que cubren la estructura con el margen del plan, el margen de seguridad y el margen
bruto). Si no hay ventas o el margen no es positivo, dice que no es evaluable y por qué.

## Palancas y sucesos

Volumen y precio de ventas, subida de proveedores (general o de uno, desde un mes), coste de personal,
gastos fijos, días de cobro y de pago, y sucesos: perder ventas (de una línea o de todas, desde un mes),
contratar un puesto, dar de baja un puesto, un gasto puntual, una inversión (CAPEX) y un préstamo. CAPEX
y préstamos reutilizan tal cual los calendarios de los escenarios de BI+ (`escenarios_financiacion`).

**Volumen y precio se aplican por separado** para poder explicar cada efecto: el volumen arrastra el
coste de ventas y el precio no lo cambia. Subir el precio un 10 % da exactamente 12.000 de más sobre
120.000 de ventas.

## Descomposición (la cascada del laboratorio)

`descomponer` aplica las palancas **una a una en un orden fijo** (volumen, precio, proveedores,
personal, gastos fijos, sucesos en su orden, cobro y pago) y cada efecto es el cambio que produce sobre
lo acumulado hasta entonces. Por eso incluye su interacción con las palancas anteriores, y **la suma de
los efectos es exactamente el cambio total**, tanto del resultado como de la caja final. Si no sumara,
es un defecto (`ModelError`) y nunca se enseña. Una palanca sin tocar no aparece.

## Garantías

- **Exactitud.** Todo es `Decimal`. Los importes y porcentajes llegan como texto: un número decimal
  (`float`) en el JSON se rechaza con un mensaje claro. Los importes se redondean a céntimos al calcularse
  y lo demás son sumas y restas.
- **Cuadre de caja.** Cada mes la caja directa (cobros menos pagos) y la indirecta (resultado más
  amortización, menos la variación de clientes, más la de proveedores, menos la inversión, más la
  financiación) tienen que dar exactamente lo mismo. Si no, `ModelError`.
- **Determinismo.** Mismas entradas, mismo resultado y misma huella SHA-256 (que incluye la versión del
  modelo, `2026-11-28.1`).
- **Personal sin pérdida de céntimos.** Se reparte con redondeo acumulado: con 14 pagas, 24.000 × 1,30 dan
  exactamente 31.200,00 en el año.
- **Límites de tamaño** (30 líneas de venta, 40 puestos, 60 gastos, 20 sucesos, 36 meses): el cálculo no
  puede usarse para saturar el motor.
- **Mensajes en lenguaje llano** que nombran el elemento: «La línea «Servicios» tiene 6 importes y el
  plan dura 12 meses», «El CAPEX «Nave» se paga en el mes 20, fuera de los 12 meses del plan».

## Decisiones de modelado (por delegación de Sentidiño)

1. **El mes 1 es el valor que el usuario indica.** El crecimiento mensual se aplica desde el mes 2 (en
   los escenarios de BI+ se aplica desde el primero porque parten de meses anteriores).
2. **Paga extra en el mes en que se paga.** Con 14 pagas, en junio y diciembre; con 15, en marzo, junio y
   diciembre. Es una convención del modelo, no un convenio colectivo: el resultado de esos meses sale más
   cargado a propósito, y el total del año es exacto. Si un cliente tiene otras fechas, se podrá ajustar
   cuando se pida.
3. **Impuesto mensual** sobre el BAI positivo de cada mes, al tipo que escribe el usuario, y pagado en el
   mismo mes. Es un supuesto del usuario, no un cálculo fiscal.
4. **Proveedores sobre el coste de ventas.** Los días de pago se aplican a las compras (coste de ventas),
   no a los gastos fijos ni al personal, que se pagan en su mes.
5. **Ventas sin IVA.** El saldo de clientes se calcula sobre ventas sin IVA.
6. **Días de cobro y de pago por defecto, 0** (al contado). SIM-3 los rellenará con los reales de Odoo y
   dará saldos de apertura coherentes con ellos para no inventar un salto de caja en el primer mes.
7. **Una subida a un proveedor que no existe** no cambia nada y se avisa («no afecta a ninguna línea»).

## Fuera de este modelo (se dirá en pantalla)

IVA, impuesto sobre sociedades por tramos y pagos fraccionados, retenciones, existencias y estacionalidad
automática (llega con la previsión sugerida de SIM-3).

## Verificado

Ver la lista de la descripción del pull request. Las cifras de las pruebas están hechas a mano
(por ejemplo: perder el 50 % de las ventas desde el mes 4 deja el resultado en −13.200,00 y la caja
final en −8.200,00, con el déficit empezando en julio), y se comprobó que las pruebas fallan si se
introduce un error a propósito (que el precio encarezca el coste).

## Siguiente

SIM-3: el punto de partida con los datos reales de Odoo (ventas por familia, proveedores principales,
personal, gastos fijos, días de cobro y de pago y caja inicial), que rellena un plan y lo deja listo para
simular.
