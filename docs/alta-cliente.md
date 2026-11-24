# Alta de un cliente nuevo

Cada cliente tiene su propio despliegue: dos proyectos de Vercel (interfaz y motor) y una base de datos de Neon. Esta guía es la lista que hay que seguir. El detalle técnico de cada paso está en `docs/despliegue.md`.

## Antes de empezar

- [ ] Contrato firmado, incluido el contrato de encargado del tratamiento: el cliente es responsable de sus datos y Sentidiño los trata por encargo suyo.
- [ ] El Odoo del cliente admite acceso por API. En Odoo Online hace falta el plan que la incluye (ver `docs/conexion-odoo.md`).
- [ ] El cliente ha creado en Odoo un usuario de solo lectura para la app y su API key. La clave la escribe el cliente en la pantalla de conexión; nunca viaja por correo ni por chat.
- [ ] Plantilla de partida: distribución, servicios profesionales, fabricación o comercio minorista.
- [ ] Marca: nombre, color y logotipo (PNG, JPG, WebP o SVG de hasta 100 KB).

## 1. Infraestructura

1. **Base de datos:** crea un proyecto de Neon en una región de la UE, por ejemplo `eu-central-1` (Fráncfort). La región no se puede cambiar después.
2. **Proyectos de Vercel:** crea los dos sobre este repositorio, con directorio raíz `apps/web` y `apps/engine`. El `vercel.json` de cada uno ya fija las funciones en Fráncfort (`fra1`).
3. **Variables de entorno:** créalas en Vercel según `docs/despliegue.md`. Para cada secreto, genera un valor nuevo, distinto del de otros clientes:

   ```bash
   openssl rand -base64 32
   ```

4. **Código de instalación:** añade `SETUP_TOKEN` solo para el alta.
5. **Despliegue:** despliega los dos proyectos y comprueba que Ajustes > Estado del servicio está en verde.

## 2. Primer acceso

1. **Instalación:** abre `/setup`, escribe el código de instalación y crea el cliente con el primer administrador, que será de Sentidiño.
2. **Código de instalación:** borra `SETUP_TOKEN` de Vercel. Desde ese momento `/setup` ya no hace nada.
3. **Privacidad:** en Ajustes > Privacidad pon el correo de privacidad de Sentidiño. El del cliente lo pone el propio cliente.
4. **Marca:** configúrala en Ajustes > Marca.
5. **Plantilla:** aplica la del sector en Ajustes > Informes.

## 3. Conexión y primera sincronización

1. **Conexión:** el administrador del cliente escribe en Ajustes > Conexión la URL, la base de datos, el usuario y la API key, pulsa «Probar conexión» y luego «Guardar».
2. **Sincronización:** lánzala en Ajustes > Datos. Con mucha contabilidad la primera carga puede tardar más de una hora: continúa sola en las siguientes ejecuciones.
3. **Cuadre:** revísalo. Si falla, sigue «Si el cuadre falla» en `docs/operacion.md` antes de seguir.
4. **Plan de cuentas:** revisa en Ajustes > Plan de cuentas las cuentas sin asignar.

## 4. Usuarios y entrega

1. **Usuarios:** créalos con su rol. Un comercial con cartera asignada solo ve lo suyo.
2. **Asistente:** ejecuta la batería de preguntas en Ajustes > Asistente y diez preguntas propias del sector.
3. **Panel:** revisa Ajustes > Panel de Sentidiño. Base de datos y servidor deben salir «dentro de la UE», sin errores ni meses descuadrados.

## Lista de entrega firmada

| Comprobación | Resultado | Quién y cuándo |
| :--- | :--- | :--- |
| El cuadre con Odoo es correcto en todos los meses | | |
| Las seis páginas principales muestran cifras | | |
| Las cifras de un mes cerrado coinciden con Odoo (cuenta de resultados) | | |
| El asistente responde bien a diez preguntas del sector | | |
| Base de datos y servidor en la UE (Panel de Sentidiño) | | |
| `SETUP_TOKEN` borrado | | |
| Contactos de privacidad del cliente y de Sentidiño configurados | | |
| Usuarios creados con su rol y cartera | | |
