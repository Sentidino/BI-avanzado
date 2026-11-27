# Protección de datos

Cómo trata la app los datos de cada cliente. La página `/privacidad` lo explica a los usuarios y Ajustes > Privacidad lo gestiona.

## Papeles

- **Cliente:** responsable del tratamiento. Decide qué Odoo se conecta y quién ve qué.
- **Sentidiño Soluciones:** encargado del tratamiento. Presta el servicio y no usa los datos para nada más.

Las solicitudes de los usuarios (acceso, rectificación, borrado, portabilidad) van al correo de privacidad del cliente, con copia al de Sentidiño. Los dos se configuran en Ajustes > Privacidad: el del cliente lo pone el administrador del cliente y el de Sentidiño, solo un administrador de Sentidiño.

## Qué datos se guardan

| Datos | Origen | Datos personales | Cuánto se guardan |
| :--- | :--- | :--- | :--- |
| Copia de Odoo (esquemas `raw` y `mart`) | Odoo, solo lectura | Nombre, NIF, dirección y comercial de clientes y proveedores; nombres de comerciales y equipos; empresa, persona de contacto, correo y teléfono de las oportunidades; resumen de sus actividades; de sus mensajes, solo fecha, tipo y autor (nunca asunto ni cuerpo); usuarios internos de Odoo (nombre y si son internos) | Mientras dure el servicio |
| Usuarios de la app | Alta en Ajustes > Usuarios | Nombre, correo, rol, último acceso; contraseña cifrada con bcrypt | Mientras dure el servicio |
| Registro de auditoría | La propia app | Usuario, IP, qué consultó o cambió | 24 meses |
| Preguntas al asistente | La propia app | Usuario y texto de la pregunta | 24 meses |
| Ejecuciones de informes de BI+ | La propia app | Usuario, plantilla, alcance, corte y huella de la salida; ninguna cifra | 24 meses |
| Narrativas de informes de BI+ | La propia app | Texto verificado redactado por Claude (puede citar el nombre de un responsable) y usuario que lo pidió | 24 meses |
| Errores del servidor | La propia app | Ninguno: tipo de error y ruta, sin mensaje | 3 meses |
| Conexión con Odoo | Ajustes > Conexión | Usuario de Odoo; API key cifrada con AES-256-GCM | Mientras dure el servicio |

La lista exacta de modelos y campos de Odoo que se copian se ve en `/privacidad`. Sale de la misma especificación que usa la sincronización (`apps/engine/engine/sync/spec.py`), así que no puede quedarse desactualizada.

El registro de auditoría y el de preguntas se borran solos a los 24 meses. Es una decisión de Sentidiño del 24 de noviembre de 2026.

## Dónde están

- **Base de datos:** el proyecto de Neon de cada cliente se crea en una región de la UE. La región real se lee de la conexión y se muestra en Ajustes > Privacidad y en el Panel de Sentidiño. Si no está en la UE, aparece en rojo.
- **Aplicación:** las funciones de Vercel se ejecutan en Fráncfort (`fra1`), fijado en el `vercel.json` de cada proyecto.

## Quién más interviene (subencargados)

| Proveedor | Para qué | Qué recibe |
| :--- | :--- | :--- |
| Vercel | Alojar la aplicación | Todo lo que pasa por la aplicación |
| Neon | Alojar la base de datos | Todos los datos guardados |
| Anthropic | Asistente de IA y creación de informes | La pregunta, el historial de la conversación y las cifras que el motor calcula para responder. No recibe la copia de Odoo. Para la narrativa de un informe de BI+ recibe los resultados de ese informe que el usuario puede ver: controles, hallazgos con su título y el nombre de su responsable, y acciones del plan |

Antes del primer cliente de pago hay que revisar las condiciones de tratamiento de datos de los tres proveedores e incluirlos en el contrato de encargado.

## Derechos

| Derecho | Cómo se ejerce |
| :--- | :--- |
| Acceso y portabilidad de la empresa | Ajustes > Privacidad > Descargar los datos. Un JSON con todo lo propio de la app, sin contraseñas ni la clave de Odoo. La contabilidad ya está en su Odoo |
| Rectificación | Los datos de Odoo se corrigen en Odoo y la siguiente sincronización los actualiza. Los de usuarios, en Ajustes > Usuarios |
| Borrado de un usuario | Desactivarlo en Ajustes > Usuarios corta su acceso al instante. Su rastro en la auditoría se conserva hasta los 24 meses, como registro de seguridad |
| Borrado de la empresa | Ajustes > Privacidad > Borrar todos los datos, solo un administrador de Sentidiño, escribiendo el nombre exacto. Después, los pasos de «Baja de un cliente» en `docs/operacion.md` |

La exportación y el borrado tienen tests: la exportación no incluye secretos ni datos de otro cliente, y el borrado no deja ninguna fila del cliente en ninguna tabla ni vista, sin tocar las de otro.
