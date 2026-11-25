# Informe de seguridad

Revisión de la fase 9, hecha el 24 de noviembre de 2026 sobre el commit que cierra la fase 8. Cubre la interfaz (`apps/web`) y el motor (`apps/engine`). El motor lo revisó además un segundo revisor sin acceso a las conclusiones del primero.

**Resultado: ningún hallazgo crítico. Un hallazgo alto y dos medios, los tres corregidos y con test de regresión. Quedan cinco riesgos bajos aceptados, descritos al final.**

## Qué se ha revisado y cómo

| Punto | Cómo se ha comprobado | Resultado |
| :--- | :--- | :--- |
| Autenticación en cada ruta | Inventario de las 30 acciones de servidor, 5 rutas de API y todas las páginas; prueba en navegador sin sesión | Todas exigen sesión salvo `/login`, `/setup` (código de instalación) y `/api/cron` (`CRON_SECRET`) |
| Rol en cada ruta | Lectura de cada acción y prueba con un usuario lector | Los ajustes exigen administrador; un lector recibe «sin permiso» o 403 |
| `tenant_id` en cada consulta | Lectura de todas las sentencias SQL de la interfaz y del motor, con sus uniones y subconsultas | Ninguna sin filtro de cliente. El tenant sale siempre de la sesión, nunca de la petición |
| Inyección en filtros | Rastreo de cada valor desde la petición hasta el SQL | Los valores viajan siempre como parámetros; los nombres de métrica, dimensión, orden y tabla salen de listas fijas |
| Inyección en el asistente | Lectura de herramientas e instrucciones | Claude solo puede pedir métricas del catálogo; el motor valida lo que pide igual que a un usuario. Los textos de Odoo se tratan como datos |
| Fórmulas de métricas a medida | Lectura del analizador | Sin `eval`: árbol sintáctico con lista cerrada de operaciones |
| Solo lectura sobre Odoo | Lectura del conector | Lista cerrada de métodos de lectura; ningún nombre de método llega desde una petición |
| Credenciales de Odoo | Lectura del cifrado y de las respuestas | AES-256-GCM ligado al cliente; la clave no se devuelve, no se registra y no sale en los errores |
| Peticiones a direcciones internas | Lectura y pruebas del validador de URL | Solo `https`, IP pública comprobada tras resolver, sin redirecciones |
| Claves en el navegador | Búsqueda de nombres y valores en el paquete compilado | Ningún valor. No hay variables `NEXT_PUBLIC_` |
| Claves en los registros | Lectura de cada escritura de registro | Solo tipos y códigos de error, nunca valores |
| Claves en el historial de git | Búsqueda de archivos y patrones en los 54 commits de todas las ramas | Solo los `.env.example`, sin valores |
| Dependencias | `pnpm audit --prod` y `pip-audit` | Motor: ninguna vulnerabilidad conocida. Interfaz: una moderada, aceptada (ver abajo) |

## Hallazgos corregidos

| Gravedad | Hallazgo | Corrección |
| :--- | :--- | :--- |
| Alta | Al probar o guardar la conexión con la API key en blanco se reutilizaba la clave guardada aunque se hubiera cambiado la URL. Un administrador del cliente podía hacer que la clave se enviara a un servidor suyo y leerla. | La clave guardada solo se usa si servidor, base de datos y usuario coinciden con los guardados. Si cambia alguno, hay que volver a escribirla |
| Media | Métricas a medida encadenadas hacían que validar el catálogo creciera de forma exponencial, hasta dejar sin servicio todas las consultas del cliente. | Validación en tiempo lineal, máximo de 8 niveles de dependencia y fórmulas analizadas una sola vez |
| Media | Un periodo de miles de años generaba cientos de miles de tramos y agotaba la función. No había tope de tiempo por consulta. | Fechas entre 1990 y diez años vista, máximo de 240 tramos por serie y corte a los 30 segundos en el servidor de base de datos |
| Baja | La sesión seguía valiendo 12 horas tras cambiar la contraseña, el rol o el ámbito de datos. | Esos cambios cierran al instante las sesiones abiertas de esa persona |
| Baja | Sin sesión válida, el ámbito de datos caía en «lo ve todo». Ninguna pantalla llegaba ahí, pero era un valor por defecto abierto. | Sin usuario válido no se devuelven datos |
| Baja | Solo había bloqueo por cuenta existente. No había límite por IP ni para correos inexistentes. | Límite por IP y por correo en la entrada, por IP en la instalación y por usuario en las tablas de detalle |
| Baja | No había cabeceras de seguridad. | Política de contenido, HSTS, `nosniff`, marco restringido al propio origen, política de referencia y de permisos |
| Baja | Fechas extremas, constantes desmesuradas en fórmulas o un filtro de tipo incorrecto daban un error 500. | Se rechazan con un mensaje claro (422) |
| Baja | Los comodines `%` y `_` de la búsqueda seguían activos. | Se buscan como texto |
| Baja | Un dato inesperado de Odoo dejaba la sincronización «en curso» para siempre; un año mal tecleado generaba miles de meses que cuadrar. | La ejecución se cierra con error y el cuadre se limita a un rango razonable |
| Baja | El filtro de direcciones internas no cubría tres rangos IPv6 que envuelven direcciones IPv4. | Rangos añadidos |

## Límite de peticiones

Los contadores se guardan en PostgreSQL (tabla `rate_limits`), porque las funciones de Vercel no comparten memoria. La clave se guarda en hash: la tabla no contiene direcciones IP ni correos.

| Qué | Límite |
| :--- | :--- |
| Intentos de entrada desde una IP | 30 cada 10 minutos |
| Intentos de entrada sobre un correo, exista o no | 15 cada 15 minutos |
| Fallos sobre una cuenta existente | 10 cada 15 minutos (ya existía) |
| Instalación inicial desde una IP | 5 cada hora |
| Tablas de detalle y exportaciones, por usuario | 120 por minuto |
| Preguntas al asistente y propuestas de informe, por usuario | 50 al día (ya existía) |

Las ventanas son fijas: en el cambio de ventana pueden pasar, como mucho, el doble de peticiones.

## Registro de auditoría

Se consulta en **Ajustes > Registro de accesos** (solo administradores) con filtros por tipo, usuario y fechas. Las líneas no se editan ni se borran desde la app.

| Grupo | Qué recoge |
| :--- | :--- |
| Accesos | Entradas correctas y fallidas, con IP |
| Consultas | Informe abierto y con qué filtros, tabla de detalle abierta, exportación a Excel o CSV, descarga de la configuración de un informe y pregunta al asistente |
| Cambios | Conexión con Odoo, plan de cuentas, informes, plantillas, métricas, avisos, usuarios, marca, sincronización y previsiones |

La misma consulta repetida por la misma persona en diez minutos deja una sola línea. La pregunta completa al asistente está en `assistant_log`; en la auditoría va un extracto de 200 caracteres.

## Riesgos aceptados

| Riesgo | Por qué se acepta |
| :--- | :--- |
| La política de contenido permite scripts en línea | Next los usa para arrancar la página y las páginas tienen una parte estática que no admite un identificador por petición. Lo que escribe un usuario pasa siempre por el escapado de React y no se carga nada de terceros |
| Un lector puede pedir el detalle de apuntes aunque todos los informes que lo muestran estén restringidos a administradores | El permiso por rol limita informes; lo que limita datos es el ámbito por comercial, que sí se aplica al detalle. Si un cliente necesita ocultar la contabilidad a un lector, se le asigna un comercial |
| «Cómo se ha calculado» enseña el SQL generado | Es intencionado. Lleva nombres de tablas y columnas, nunca valores |
| La respuesta de Odoo se descarga entera antes de comprobar su tamaño | El servidor lo elige el administrador del propio cliente, en un despliegue que es solo suyo |
| `uuid` anterior a 11.1.1, dependencia de `exceljs` (gravedad moderada) | El fallo afecta a funciones que la exportación a Excel no usa. Se actualizará cuando `exceljs` publique versión |

## Qué se cerró después

- **Fase 9b:** pruebas de extremo a extremo en la CI (`docs/pruebas.md`).
- **Fase 9c:**
  - borrado automático del registro de auditoría a los 24 meses;
  - copias de seguridad, rotación de claves y baja de un cliente, en `docs/operacion.md`;
  - exportación y borrado completo de los datos de un cliente, en `docs/privacidad.md`.
- **Sigue pendiente:** refrescar las vistas de datos por cliente, por si algún día varios clientes comparten base de datos. Hoy cada cliente tiene la suya.
