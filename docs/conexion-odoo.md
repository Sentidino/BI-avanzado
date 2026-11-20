# Conexión a Odoo

Cómo se conecta la app al Odoo de un cliente, qué necesita el cliente y qué significa cada error.

Contrastado el 20 de noviembre de 2026 con la documentación de la API externa de Odoo 19 y con el código fuente de Odoo 17, 19 y la rama de desarrollo.

## Qué necesita el cliente

| Dato | Dónde lo encuentra |
| :--- | :--- |
| URL | La dirección con la que entra a Odoo, con https |
| Base de datos | En Odoo Online suele ser el nombre de la dirección (`miempresa` en `miempresa.odoo.com`) |
| Usuario | El email del usuario de Odoo |
| API key | En Odoo: Preferencias > Seguridad de la cuenta > Nueva clave API |

Recomendación de Odoo, que hacemos nuestra: crear un **usuario dedicado** a la integración, con permisos solo de lectura, en lugar de usar la cuenta de una persona.

## Limitaciones de Odoo que hay que explicar al cliente

- **Plan de Odoo Online.** La API externa solo está en el plan *Custom*. En *One App Free* y *Standard* no existe, y la app no puede conectarse.
- **Caducidad de la clave.** Desde Odoo 19, una API key dura como máximo **tres meses**. El cliente tendrá que generar otra y sustituirla en **Conexión** antes de que caduque; si no, la sincronización se detiene con el error «credenciales».
- **API clásica.** Odoo ha anunciado la retirada de XML-RPC y JSON-RPC en Odoo 22 (otoño de 2028) y en Odoo Online 21.1 (invierno de 2027). No afecta a la app: en Odoo 19 y posteriores ya usa la API nueva.

## Cómo elige la app la API

Al conectar, la app pregunta la versión del servidor y elige el adaptador:

| Versión de Odoo | API | Autenticación |
| :--- | :--- | :--- |
| 19 y posteriores | JSON-2 (`/json/2/<modelo>/<método>`) | Cabecera `Authorization: bearer <clave>` |
| 18 y anteriores | JSON-RPC clásica (`/jsonrpc`, `execute_kw`) | La clave ocupa el lugar de la contraseña |

Los dos adaptadores ofrecen las mismas cinco operaciones (`authenticate`, `search_read`, `search_count`, `fields_get`, `read_group`) y el resto del motor no sabe cuál está usando.

## Garantías

- **Solo lectura.** El conector rechaza, antes de enviar nada, cualquier método que no esté en su lista de lectura. No hay forma de escribir en el ERP desde la app.
- **La clave se guarda cifrada** con AES-256-GCM. Solo el motor la descifra. La interfaz recibe únicamente sus cuatro últimos caracteres.
- **La clave no sale en ningún sitio**: ni en las respuestas al navegador, ni en los registros, ni en la auditoría, ni en la base de datos sin cifrar. Lo comprueban los tests.
- **Anti-SSRF.** Solo se aceptan URLs https hacia direcciones públicas. La IP se valida una vez y se fija para toda la conexión, y no se siguen redirecciones.
- **Exactitud.** Los importes que devuelve Odoo se leen como decimales, nunca como coma flotante.
- **Robustez.** Tiempo de espera, reintentos con espera exponencial ante fallos temporales, paginación por cursor y límite de peticiones por segundo.

## Qué comprueba «Probar conexión»

Versión de Odoo, usuario al que pertenece la clave, empresas accesibles y su moneda, módulos instalados (Contabilidad, Ventas, Compras, Inventario, CRM y Contabilidad analítica) y permisos de lectura que faltan sobre los modelos que la app necesita.

No hace falta que el usuario sea administrador: los módulos se detectan probando a leer sus modelos, no consultando la lista de módulos instalados.

## Errores

| Código | Qué significa | Qué hacer |
| :--- | :--- | :--- |
| `url_invalida` | La URL no tiene el formato esperado | Escribir la dirección completa con https |
| `url_no_permitida` | Apunta a una red interna | Usar la dirección pública del servidor |
| `no_responde` | No se pudo contactar | Revisar la URL y que el servidor sea accesible desde internet |
| `tiempo_agotado` | Odoo tarda demasiado | Reintentar más tarde |
| `no_es_odoo` | No responde un Odoo con API | Revisar la URL |
| `base_de_datos` | La base de datos no existe | Corregir el nombre |
| `falta_base_de_datos` | El servidor tiene varias y no se indicó cuál | Escribir el nombre |
| `credenciales` | Clave mal copiada, revocada o caducada | Generar una clave nueva |
| `usuario_no_coincide` | La clave es de otro usuario | Usar el usuario dueño de la clave |
| `api_no_disponible` | El plan de Odoo no incluye la API | Pasar al plan Custom |
| `permisos` | Falta permiso de lectura | Dar acceso de lectura al usuario en Odoo |
| `limite_peticiones` | Odoo limita las peticiones | Esperar unos minutos |

## Pendiente de verificar con un Odoo real

Los tests usan respuestas simuladas, construidas a partir de la documentación y del código de Odoo. Dos comportamientos no están documentados y se han deducido:

- La respuesta exacta de Odoo Online cuando el plan no incluye la API. La app trata como tal un 403 sin excepción de permisos.
- La respuesta cuando el nombre de la base de datos es incorrecto en JSON-2. La app trata como tal un 404 en HTML.

Si al conectar una instancia real el mensaje no encaja con el problema, hay que ajustar estas dos reglas en `apps/engine/engine/odoo/client.py`.
