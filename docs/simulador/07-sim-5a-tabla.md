# SIM-5a: tabla mes a mes, importar desde Excel y reparto exacto (motor)

Primera mitad de SIM-5 (entrada por tablas). La fase se parte en dos: **5a (esta, motor)** trae el
cálculo y la validación, **5b (siguiente, web)** la rejilla, el pegado, la plantilla y la subida. Lo que
el diseño llama «guardar y comparar escenarios» no tiene nada que ver con las tablas y necesita su
propia migración: pasa a una tarea aparte (**SIM-6b**).

- Código: `apps/engine/engine/simulador/tabla.py`.
- Rutas (todas puras: no guardan nada ni piden identificador de plan):
  `POST /simulador/tabla/vista`, `POST /simulador/tabla/importar` y `POST /simulador/tabla/repartir`.
- Pruebas: `tests/test_simulador_tabla.py` (20) y una de `test_simulador_contenido.py`.

## Qué recoge la tabla

Solo lo que tiene un importe para cada mes: las **líneas de venta** y los **gastos fijos**. Lo demás
(puestos, costes en %, inversiones, cobros) no es mes a mes y sigue en el asistente.

- Las ventas se enseñan **tal como se simulan**: una línea de importe o de unidades por precio muestra
  su venta de cada mes (con su crecimiento), y una «como el año pasado» muestra su serie.
- Los gastos enseñan su serie, o su importe desde el mes en que empiezan (antes, 0). La subida anual
  se aplica después, como siempre, y no se toca.

## Importar (la regla de oro: una celda mala, un mensaje)

La web lee el archivo (o el texto pegado) en el navegador y manda **solo el texto de las celdas**; todo
el análisis de importes es de aquí, con `Decimal` y en formato español (`1.234,56`). Formato de la
tabla: una fila de títulos (`Tipo`, `Concepto` y un mes por columna) y una fila por línea o gasto con
`Ventas` o `Gasto fijo`.

| Qué se comprueba | Mensaje (ejemplo) |
| :--- | :--- |
| Importe mal escrito | «Fila 2, enero de 2027: «1.2.3» no es un importe válido. Escribe, por ejemplo, 1.234,56.» |
| Celda vacía | «Fila 5, febrero de 2027: está vacía. Escribe 0 si no hay importe.» |
| Importe desmesurado | «Fila 9, marzo de 2027: «99999999999999» es demasiado grande.» |
| Tipo desconocido | «Fila 3: el tipo «Ingresos» no existe. Usa «Ventas» o «Gasto fijo».» |
| Sin nombre | «Fila 4: falta el concepto (el nombre de la línea o del gasto).» |
| Repetido | «Fila 6: «seguros» aparece dos veces (ya estaba en la fila 5).» |
| Demasiados importes | «Fila 7: tiene más importes que los 3 meses del plan.» |
| Títulos | «La fila 1 tiene que ser la de los títulos: «Tipo», «Concepto» y un mes por columna.» |
| Meses | «La tabla tiene 2 meses y el plan dura 3.» · «La columna C es «febrero de 2027» y tendría que ser «enero de 2027».» |

- Cada error lleva su **fila, su columna y su celda de Excel** (`D5`); las filas se cuentan **como en
  Excel**, también si hay filas vacías antes.
- Los títulos de los meses valen como `2027-03`, `marzo de 2027`, `mar 2027` o `marzo-2027`.
- El nombre se reconoce sin mayúsculas ni tildes ni espacios de más.
- **Mientras haya un error no se devuelve ningún plan**: nada se aplica a medias.
- Una fila que **no cambia** se deja como está: subir la plantilla sin tocar nada no convierte nada
  (`sin_cambios`). Una fila que se edita se marca `actualiza`; una con un nombre nuevo, `crea`.
- Una línea o un gasto que se edita **pasa a «mes a mes»** y la vista previa lo dice con su nota:
  la línea pierde sus unidades y su crecimiento; si tenía coste por unidad, **se convierte en un % del
  precio** (60 € de coste sobre 120 € de precio: 50 %); el gasto de importe fijo deja de aplicarse.
- El plan que sale se valida con el modelo del simulador; si no cabe (por ejemplo, más de 30 líneas de
  venta) se dice sin aplicar nada. **La web lo guarda como cualquier otro cambio** (misma validación y
  misma revisión): lo importado queda guardado exactamente igual que lo tecleado (una prueba lo
  comprueba).

## Repartir un total

`repartir(total, meses, pesos?)` reparte un total anual en céntimos exactos: **la suma es exactamente
el total**. Sin pesos, a partes iguales; con pesos (las ventas reales de cada mes del año pasado), con
su estacionalidad. Los céntimos que sobran van a los meses con más resto (12.000,01 entre 12 meses:
1.000,01 el primero y 1.000,00 los demás). Rechaza más de dos decimales, pesos negativos o que no
sumen nada, y un número de pesos distinto del de meses.

## Límites y seguridad

- Como máximo 100 filas, 40 columnas y 40 caracteres por celda. Una celda es **texto**: un número
  decimal suelto en el JSON se rechaza (422).
- **El motor nunca recibe un archivo**: lo lee el navegador. No hay nada que descomprimir ni analizar
  en el servidor.
- Las rutas cuelgan del secreto compartido y del cliente de la sesión (las pruebas de autorización de
  08a las recorren). No leen ni guardan datos del cliente.

## Decisiones tomadas (por delegación)

1. **El análisis de importes vive en el motor**, no en el navegador (regla 3): la web solo manda texto.
2. **Una celda vacía es un error**, no un 0: es más seguro pedir «escribe 0» que adivinar.
3. **Editar una línea a mano la pasa a «mes a mes»**, con aviso, en lugar de rechazar la edición.
4. **Los números de Excel llegan como texto** con coma decimal; si una celda con fórmula trae decimales
   de más, se rechaza con el mensaje de importe y se pide redondear.

## Fuera de esta fase

La rejilla, el pegado, la plantilla y la subida en la web (SIM-5b) y guardar y comparar escenarios
(SIM-6b).
