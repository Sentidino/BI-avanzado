# Apertura temporal del repositorio y ahorro de minutos de CI

## Por qué

La CI de GitHub Actions se detuvo sin ejecutar pasos: en una cuenta gratuita, los repositorios
**privados** tienen un cupo mensual de minutos (hipótesis: 2.000; confirmar en Billing → Usage). Los
repositorios **públicos** no gastan cupo. Abrir el repositorio unos días desbloquea la CI; después se
vuelve a privado.

## Antes de abrirlo

- [x] Autores de commits: solo direcciones `noreply`.
- [x] Sin identificadores de Vercel en ficheros.
- [x] Revisión por patrones de todo lo añadido en el historial (claves, tokens, contraseñas): solo
      falsos positivos (código que lee variables de entorno, valores de prueba).
- [ ] Un detector de secretos dedicado (gitleaks o similar) **no se ha podido ejecutar** en este
      entorno. La revisión por patrones no prueba que no haya nada. Recomendado: ejecutar gitleaks en
      un equipo propio, o activar *Secret scanning* de GitHub al abrir.
- [ ] Revisar y firmar el texto de `LICENSE` (borrador de «todos los derechos reservados»).
- [ ] Los valores reales (Vercel, Odoo, Anthropic) no están en el repositorio; las claves de CI son de
      una base de datos efímera.

Quien abra el repositorio debe saber que **el código, el historial y los PR serán visibles** para
cualquiera mientras esté abierto, y que copias o cachés de terceros pueden conservarse después.

## Pasos en GitHub (los hace una persona con permisos)

1. Settings → General → Danger Zone → *Change visibility* → Public.
2. Settings → Actions → General → *Fork pull request workflows*: exigir aprobación para
   colaboradores externos.
3. Avisar para relanzar la CI de los PR pendientes y fusionarlos.
4. Al terminar: Settings → General → *Change visibility* → Private.

## Ahorro de minutos cuando vuelva a ser privado

- La CI **no se ejecuta** si el cambio solo toca `docs/**`, ficheros `.md` o `LICENSE`.
- `concurrency` cancela ejecuciones antiguas del mismo PR (ya estaba).
- `workflow_dispatch` permite relanzar a mano.
- Posibles mejoras futuras, no aplicadas: agrupar PR de fases pequeñas, ejecutar el e2e solo cuando
  cambian `apps/web` o `apps/engine`, y revisar el uso en Billing cada mes.
