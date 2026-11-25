# Guía de operación

Lo que hay que hacer para mantener un despliegue de cliente en marcha. Cada cliente tiene su propio proyecto de Vercel y su propia base de datos de Neon.

## Vigilancia diaria

Ajustes > Panel de Sentidiño (solo administradores de Sentidiño) reúne lo importante de cada despliegue:

| Indicador | Qué hacer si no está bien |
| :--- | :--- |
| Sincronizaciones correctas en 30 días | Abre la última con error; el mensaje dice si es Odoo, la clave o un dato inesperado |
| Meses que no cuadran con Odoo | Sigue «Si el cuadre falla», más abajo |
| Errores del servidor en 7 días | Busca la ruta en los registros de Vercel; el identificador `digest` enlaza con el error completo |
| Base de datos y servidor fuera de la UE | Revisa la región del proyecto de Neon y el `vercel.json` |
| Coste de IA del mes | Compáralo con lo incluido en la cuota del cliente |

La tarea programada de cada noche sincroniza, borra los contadores de peticiones caducados y borra lo que ha superado su plazo de conservación: 24 meses para la auditoría y las preguntas al asistente, y 3 meses para los errores.

## Copias de seguridad

- **Neon:** guarda el historial de la base de datos y permite restaurarla a un momento anterior, dentro de una ventana que depende del plan. Comprueba en el panel de Neon la ventana del plan contratado: el plan gratuito es muy corto para un cliente de pago.
- **Restaurar:** crea en Neon una rama desde el momento anterior al problema, comprueba los datos y apunta `DATABASE_URL` a esa rama o restaura la principal.
- **Copia de Odoo:** se puede reconstruir siempre desde Odoo con una sincronización completa.
- **Datos propios de la app** (usuarios, informes, métricas, avisos, plan de cuentas): no se pueden reconstruir desde Odoo. Antes de un cambio arriesgado, descárgalos en Ajustes > Privacidad > Descargar los datos.

## Rotación de claves

Ninguna clave va en el repositorio ni en un chat. Genera cada valor nuevo así:

```bash
openssl rand -base64 32
```

Cámbialo en Vercel y vuelve a desplegar.

| Variable | Efecto de cambiarla | Pasos |
| :--- | :--- | :--- |
| `AUTH_SECRET` | Cierra todas las sesiones | Cambiar y desplegar la interfaz |
| `ENGINE_SHARED_SECRET` | Interfaz y motor dejan de hablarse hasta que los dos tienen el nuevo valor | Cambiar en los dos proyectos y desplegar ambos seguidos |
| `CRON_SECRET` | Ninguno visible | Cambiar y desplegar la interfaz |
| `CREDENTIALS_ENCRYPTION_KEY` | La API key de Odoo guardada deja de poder leerse | Cambiar y desplegar el motor; el cliente vuelve a escribir la API key en Ajustes > Conexión |
| `ANTHROPIC_API_KEY` | Ninguno visible si la nueva es válida | Crear la nueva en Anthropic, cambiarla, desplegar y revocar la anterior |
| `DATABASE_URL` | Ninguno si apunta a la misma base | Rotar la contraseña en Neon y actualizar en los dos proyectos |

**API key de Odoo:** la rota el cliente. Crea una nueva en Odoo, la escribe en Ajustes > Conexión y revoca la anterior en Odoo.

Si una clave se ha filtrado, rótala de inmediato y revisa en Ajustes > Registro de accesos los accesos y cambios desde la fecha de la filtración.

## Si el cuadre falla

El cuadre compara, por empresa y mes, el debe y el haber de cada cuenta en Odoo con la copia de la app. Si un mes no cuadra:

1. **No cambies datos ni fórmulas** hasta encontrar la causa.
2. **Repite la sincronización.** Si alguien estaba contabilizando en Odoo durante la sincronización, la diferencia desaparece sola.
3. **Localiza la diferencia bajando de nivel:** diario, cuenta, mes y asiento, comparando con Odoo en cada paso.
4. **Clasifica la causa:**
   - registros no sincronizados;
   - borrados no detectados;
   - asientos que han cambiado de estado;
   - tipo de cambio;
   - un error del modelo analítico.
5. **Corrige** con un test que reproduzca el caso y repite el cuadre completo.

El prompt «Diagnóstico de un descuadre» del documento de prompts sigue estos mismos pasos.

## Baja de un cliente

1. **Exportación:** si el cliente quiere sus datos, descárgalos en Ajustes > Privacidad y entrégaselos por un canal seguro.
2. **Borrado en la app:** en Ajustes > Privacidad, un administrador de Sentidiño borra todos los datos escribiendo el nombre exacto del cliente. Se borra la copia de Odoo, los usuarios, los informes, la auditoría y el propio cliente.
3. **Base de datos:** borra el proyecto de Neon. Así desaparece también su historial de copias.
4. **Aplicación:** borra los dos proyectos de Vercel.
5. **Clave de IA:** si el cliente tenía clave propia de Anthropic, que la revoque.
6. **Constancia:** anota la fecha de la baja en el expediente del cliente. El registro de auditoría se ha borrado con el resto.

## Actualizar la app

Cada fusión en `main` despliega los dos proyectos de todos los clientes conectados a este repositorio. Las migraciones de base de datos se aplican solas al construir el motor.

Si una migración cambia tablas que la interfaz lee, el motor tiene que desplegar antes que la interfaz o a la vez. Las descripciones de los pull requests lo indican cuando ocurre.
