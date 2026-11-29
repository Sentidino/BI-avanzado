# Cambiar de Odoo y empezar de cero

## El problema (corregido)

La app guarda una copia de Odoo y la actualiza de forma incremental. Si se cambiaba la conexión a **otro Odoo**, la copia del anterior se quedaba y la nueva se escribía encima. Los identificadores internos de dos Odoo coinciden por casualidad (la cuenta 524 de uno no es la 524 del otro), así que las cifras salían mezcladas y sin sentido: por ejemplo, ingresos a 0 y un EBITDA muy alto.

Se comprobó con el Odoo real del cliente afectado: sincronizado desde cero en una base local, el motor dio, partida a partida, las mismas cifras que el propio Odoo.

## Qué hace la app ahora

- **Al guardar una conexión a otro Odoo** (otro servidor u otra base de datos) se borra la copia del anterior antes de guardar. Escribir la misma dirección de otra forma (con «/web», sin «https://», en mayúsculas) no cuenta como cambio. La pantalla de Conexión avisa y pide sincronizar.
- **Ajustes → Datos → Empezar de cero**: solo la administración, escribiendo BORRAR. Borra la copia de Odoo para volver a copiarla entera con «Sincronizar ahora».

En los dos casos se borra la copia de Odoo (esquema `raw` y el modelo analítico) y lo calculado con ella: estado e historial de sincronizaciones, cuadres, asignaciones del plan de cuentas (también las hechas a mano, porque apuntan a cuentas del Odoo anterior), previsiones y fotos de la cartera. **Se conservan** usuarios, informes, ajustes y el resto del trabajo propio. Queda registrado en la auditoría.

## Verificado

- Motor: pruebas de la ruta de conexión (mismo Odoo escrito de otra forma conserva la copia; otro servidor la borra) y del borrado manual (exige BORRAR, deja a cero la copia y el modelo analítico, conserva usuarios, conexión y auditoría, no toca a otro cliente).
- e2e: borrar la copia, comprobar que no quedan cifras, sincronizar de cero y recuperar exactamente las mismas cifras.

## Límites

- Lo propio que apunte a registros del Odoo anterior (hallazgos de BI+, presupuestos de proyecto, planes del simulador) no se borra; tras un cambio de Odoo conviene revisarlo.
- Solo se copia lo que puede ver el usuario de Odoo de la conexión: si solo tiene acceso a una empresa, solo esa empresa llega a la app.
