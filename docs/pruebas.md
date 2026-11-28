# Pruebas de extremo a extremo

Recorren la app como lo haría un cliente nuevo, en un navegador de verdad (Chromium con Playwright), contra la interfaz compilada y el motor real con su base de datos. Solo se sustituyen dos cosas:

- **Odoo**, por el mismo servidor simulado que usan los tests del motor (`apps/engine/tests/support/fake_odoo.py`).
- **Claude**, por un servidor local que habla el mismo protocolo (`apps/web/e2e/fake-anthropic.mjs`).

Así nada sale a Internet ni cuesta dinero, y el resultado no depende de servicios externos.

## Qué recorren

| Paso | Qué comprueba |
| :--- | :--- |
| Instalación | Crea el cliente y su primer administrador. Después, `/setup` ya no se puede usar |
| Entrada | Rechaza una contraseña mala y entra con la buena |
| Conexión | Prueba y guarda la conexión con Odoo. La API key no vuelve al navegador: solo sus cuatro últimos caracteres |
| Sincronización | Copia Odoo, rehace el modelo y cuadra al céntimo |
| Dashboard | Las seis páginas cargan con cifras, sin errores en pantalla ni en la consola. Compras, sin datos en el Odoo simulado, muestra su estado vacío |
| Asistente | Responde a partir de una consulta al motor. Una cifra inventada se rechaza y no llega al usuario |
| Informe nuevo | La IA propone un informe con una métrica inexistente, se corrige sola, se guarda y se abre con datos |
| Auditoría | Todo lo anterior queda registrado en Ajustes > Registro de accesos |
| Operación y privacidad | El panel de Sentidiño muestra la sincronización. Los contactos de privacidad se guardan y la página `/privacidad` se lee sin entrar, con la lista de datos de Odoo |
| Datos del cliente | La exportación no lleva contraseñas ni la clave de Odoo. El borrado exige el nombre exacto y, después, nadie puede entrar |

## Cómo se ejecutan

En la CI se ejecutan en cada pull request que toque código (job «Extremo a extremo»); los cambios que solo tocan documentación no la lanzan, y se puede lanzar a mano desde Actions. Si fallan, el informe y las capturas quedan como artefacto del job durante siete días.

En local, con PostgreSQL en marcha:

```bash
pnpm --filter web build
```

```bash
pnpm --filter web e2e
```

La base de datos se toma de `E2E_DATABASE_URL`; si no está definida, se usa `postgresql://postgres@localhost:5433/sentidino_e2e`. Su nombre debe terminar en `_e2e`, porque se vacía al empezar cada ejecución.
