# Aplicabilidad territorial y de régimen (05c)

Contrasta el **territorio fiscal que indicó el cliente** con lo que **muestran los datos de Odoo**:
los impuestos aplicados en los apuntes publicados de la empresa en los últimos dos años.
Endpoint: `GET /bi-plus/fiscal/aplicabilidad?empresa=`. Pantalla: sección «¿Encaja el perfil con tus
datos?» de Fiscalidad. Asistente: herramienta `auditoria`, tipo `aplicabilidad`.

## Qué detecta

| Señal | Cuándo |
| :--- | :--- |
| `territorio_incoherente` | IGIC o IPSI en una empresa peninsular o foral; IVA sin IGIC en Canarias; IVA sin IPSI en Ceuta o Melilla |
| `territorio_sin_indicar` | Hay impuestos en los datos y el perfil no tiene territorio |
| `obligacion_*` | Operaciones intracomunitarias (modelo 349), retenciones de IRPF (111) y alquileres con retención (115): revisar si hay que presentar |
| `sin_tratamiento_*` | Recargo de equivalencia, inversión del sujeto pasivo, IGIC o IPSI fuera de su territorio: los controles actuales no lo concilian, y sus resultados no cubren esa parte |
| `sin_evidencia` | No hay apuntes con impuestos en la ventana |

## Límites declarados

- **Son pistas, no conclusiones.** Se clasifica por palabras del nombre, la etiqueta y el grupo del
  impuesto de Odoo (`aplicabilidad.KINDS`). La señal enseña el impuesto concreto y sus líneas y
  fechas; decide una persona. Nada cambia el perfil ni activa reglas.
- **El sector no se evalúa.** Odoo no trae la actividad (CNAE) y no se deduce de las cuentas. Para
  evaluarlo haría falta que el cliente la indique en el perfil (decisión de negocio pendiente).
- Sin importes: solo número de líneas, documentos y fechas.
- Solo lectura sobre Odoo y sobre el perfil fiscal.
