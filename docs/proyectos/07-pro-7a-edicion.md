# PRO-7a: edición de umbrales y presupuesto por la gerencia (web)

Primera pieza de PRO-7. Decisión del usuario: **solo la gerencia** (rol administrador del cliente, `cliente_admin`; Sentidiño también por jerarquía) cambia los umbrales y el presupuesto. Los responsables de proyecto y los lectores ven los resultados, no los editan.

| Pantalla | Qué permite |
| :--- | :--- |
| `/ajustes/proyectos` | Margen mínimo (%), retraso tolerado (días) y sobrecoste tolerado (%). Valen para todos los proyectos |
| `/proyectos/{id}/presupuesto` | Ver el presupuesto vigente y el derivado de Odoo, guardar un presupuesto propio como **versión nueva** y consultar el historial. En la ficha, el enlace «Editar el presupuesto» solo lo ve la gerencia |

## Reglas

- **El rol se exige en cada acción de servidor** (`requireRole("cliente_admin")`) y en las páginas; esconder el enlace no es la protección.
- **Importes como texto decimal exacto**: admiten coma o punto, hasta dos decimales, sin separador de miles ni negativos (`lib/project-forms.ts`, con pruebas). Un campo vacío del presupuesto vale 0. El motor vuelve a validar.
- **Nunca se pisa una versión**: cada guardado crea la siguiente, con fecha y motivo opcional.
- **Auditoría**: `proyectos.umbrales` y `proyectos.presupuesto` quedan en el registro con lo guardado y la IP.
- Solo lectura sobre Odoo: el presupuesto propio vive en nuestra base, no en el ERP.

## Verificado

Vitest (4 pruebas nuevas de validación), tsc, eslint y el recorrido e2e: error de validación, guardado, alertas con el umbral nuevo, versión nueva en el historial y auditoría axe en claro y oscuro.

## Límites

- Que un lector no pueda abrir estas pantallas lo garantiza `requireRole`, como en el resto de Ajustes; el e2e no abre una segunda sesión para probarlo (el limitador de intentos de entrada lo impediría).
- Los umbrales son únicos por cliente, no por proyecto.

## Siguiente (PRO-7b y PRO-7c)

Herramienta del asistente para preguntar por proyectos con cifras del motor, y exportación de la ficha a Excel y PDF.
