# Plantillas de informe de BI+ (07b)

Informes de auditoría, cierre, fiscalidad y plan de mejora que se crean con un clic. Siguen la
regla del producto: **un informe es configuración JSON validada**, no código. Una plantilla es un
JSON que cumple el mismo esquema que cualquier informe; añadirla a un cliente es guardar
configuración, sin desplegar.

Dónde: Ajustes → Informes → «Plantillas de BI+». El informe creado aparece en Informes → «Informes
propios» y se edita con el editor de siempre.

## Bloques nuevos

Un solo tipo de elemento, `bi_plus`, con un campo `bloque` de **lista cerrada**. Un identificador que
no esté en la lista se rechaza al validar (y al aplicar una plantilla inexistente).

| `bloque` | Qué muestra | Parámetros |
| :--- | :--- | :--- |
| `contexto` | Corte de datos, periodo, alcance (empresa), marco contable, materialidad, versión de las reglas y del catálogo, cuadre al céntimo | — |
| `cobertura` | Cuántos controles del alcance se han ejecutado, con qué resultado y cuántos no tienen resultado | `familias` |
| `hallazgos` | Tabla de hallazgos, más graves primero. Sin hallazgos dice «Sin diferencias en los controles ejecutados» y la cobertura | `familias`, `solo_abiertos`, `limite` |
| `plan` | Acciones del plan de mejora con estado, responsable, vencimiento y efecto previsto | `limite` |
| `conciliacion_fiscal` | Controles fiscales del ejercicio, hallazgos abiertos y lo que impide concluir | — |
| `limitaciones` | Lo que el informe no puede afirmar: controles sin resultado o no probados, cuadre, avisos fijos | — |

`familias` son las del catálogo de controles (`integridad`, `pyg`, `balance`, `bancos`, `caja`,
`tesoreria`, `clientes`, `proveedores`, `fiscal`); vacío significa todas. Una familia sin controles no
pide «todos los hallazgos» por error: no lista ninguno.

Decisión: **«Sin diferencias» solo se escribe si hubo revisión.** Sin ninguna ejecución el bloque dice
«Todavía no hay revisión», nunca que no hay diferencias: la ausencia de hallazgos no es un resultado
si no se ha probado nada. Un control sin resultado se cuenta aparte en la cobertura.

## Plantillas

Todas abren con `contexto` y cierran con `limitaciones`: ninguna conclusión se lee sin saber con qué
datos y con qué límites se alcanzó.

| Plantilla | Contenido | Periodo |
| :--- | :--- | :--- |
| `auditoria-integral` | Cobertura, hallazgos abiertos, conciliación fiscal y plan | año |
| `cierre-mensual` | Cifras del mes, cobertura y hallazgos de integridad y resultados | mes |
| `auditoria-resultados` | Cobertura y hallazgos de `pyg` | año |
| `bancos-y-caja` | Cobertura y hallazgos de `bancos`, `caja` y `tesoreria` | año |
| `clientes-y-proveedores` | Cobertura y hallazgos de `clientes` y `proveedores` | año |
| `fiscal-preventivo` | Cobertura fiscal, conciliación con lo declarado y hallazgos fiscales | año |
| `diagnostico-de-direccion` | Cobertura, diez hallazgos más graves y diez acciones del plan | año |
| `plan-a-90-dias` | Acciones del plan (hasta 50) y los hallazgos que las motivan | trimestre |
| `seguimiento-correctivo` | Hallazgos también ya tratados y acciones, para verificar lo corregido | año |

Las plantillas de escenarios esperan a la exportación de escenarios (06f).

## Permisos (comprobados en servidor)

- **Crear un informe desde plantilla**: administrador del cliente (`cliente_admin` o superior) **y**
  cliente con el módulo BI+. Lo comprueba la acción de servidor, no la interfaz. Queda en el registro
  de auditoría (`plantilla.bi_plus.aplicada`).
- **Ver un informe**: el mismo control de acceso de cualquier informe (`acceso`), y además cada bloque
  llama a las funciones de BI+ que exigen el módulo. Un usuario sin BI+ no ve el bloque (se oculta) y el
  resto del informe sigue.
- Un fallo del motor en un bloque se muestra dentro de ese bloque; no tumba el informe.

## Registro de ejecuciones (`report_runs`, migración 0048)

Cada vez que se abre un informe con bloques de BI+ se anota **qué plantilla, qué alcance (periodo,
empresa, bloques y familias), qué corte de datos, qué versión de reglas y de catálogo, y la huella
SHA-256 de la salida**. La huella se calcula sobre los datos que llegan del motor con las claves
ordenadas: el mismo contenido da siempre la misma huella.

- Solo crece: un disparador de PostgreSQL impide modificar una fila.
- La misma salida con el mismo alcance no repite fila (restricción única), así que abrir el informe
  veinte veces sin que cambie nada deja una fila.
- Se escribe después de responder y un fallo al anotarlo no rompe el informe.
- No se anota un informe con algún bloque en error: no es una salida que merezca registro.

## PDF y Excel

- **Excel**: cada bloque con tabla tiene su botón; la primera fila es el encabezado (queda fija y se ve
  siempre). Al final del libro se añaden el **corte**, la **cobertura** y las **notas** del bloque.
- **PDF**: se imprime desde el navegador. Las tablas largas pueden partirse entre páginas y repiten su
  encabezado en cada una (`thead` como grupo de encabezado al imprimir).

## Qué no hace

- No redacta narrativa: eso es 07c (narrativa verificada).
- No calcula cifras: todo sale del motor por las mismas funciones que las pantallas de BI+.
- No prueba nada con un Odoo real; los controles sin resultado se dicen como tales.
