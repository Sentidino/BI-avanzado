# Prueba de volumen

Medida el 24 de noviembre de 2026 con **5.001.425 apuntes** (1.000.000 de asientos de enero de 2019 a noviembre de 2026, dos empresas, 2.000 contactos y 600.000 facturas de venta y de compra). Los apuntes cuadran al céntimo: la suma del debe menos la del haber es 0,00.

**Resultado: todas las pantallas cargan por debajo de un segundo.** La sincronización rehace el modelo analítico en 35 s. Antes de esta fase tardaba 397 s y la primera carga del Resumen llegaba a 1,5 s; las dos cosas se han corregido con índices.

## Dónde se ha medido

Un PostgreSQL 16 local y la app compilada (`next build` + `next start`) en una máquina de 4 núcleos y 15 GB de memoria. Neon y las funciones de Vercel tienen otra CPU y otra latencia de red, así que en producción los tiempos serán distintos. Lo que sí se traslada es la relación entre pantallas y el efecto de los índices. Conviene repetir la medida de pantallas en una vista previa de Vercel con una copia de estos datos antes del primer cliente grande.

## Pantallas

Tiempo desde que se pide la página hasta que termina de pintarse: sin esqueletos de carga y con su contenido final (cifras, gráficas o tablas). «Primera» es la primera visita de la sesión; «después», la mejor de las siguientes.

| Pantalla | Primera | Después |
| :--- | ---: | ---: |
| Resumen | 402 ms | 519 ms |
| Resultados | 709 ms | 453 ms |
| Tesorería | 447 ms | 464 ms |
| Clientes | 703 ms | 452 ms |
| Ventas | 398 ms | 451 ms |
| Compras | 415 ms | 403 ms |
| Resultados, últimos 12 meses | 667 ms | 666 ms |
| Clientes, filtrado por un cliente | 446 ms | 398 ms |
| Flujo de caja libre | 454 ms | 449 ms |
| Facturas pendientes | 354 ms | 396 ms |
| Previsiones | 385 ms | 420 ms |
| Ajustes > Registro de accesos | 88 ms | 380 ms |

Las tablas de detalle se cargan aparte, dentro de la página:

| Petición al motor | Tiempo |
| :--- | ---: |
| Apuntes de ingresos del año (600.000 filas), primera página | 354 ms |
| Los mismos, 1.000 filas para exportar | 272 ms |
| Los mismos, con búsqueda de texto | 655 ms |
| Informe de flujo de caja libre, año completo | 473 ms |

## Sincronización

Cada sincronización, aunque solo traiga unos pocos cambios, vuelve a calcular el modelo analítico vista a vista. Cada vista es un paso independiente de la función, que tiene un máximo de 300 s.

| Vista | Antes | Después |
| :--- | ---: | ---: |
| Clientes (`dim_cliente`) | 180,7 s | 0,01 s |
| Proveedores (`dim_proveedor`) | 184,2 s | 0,01 s |
| Apuntes (`fact_asientos`) | 25,3 s | 28,5 s |
| Facturas (`fact_facturas`) | 3,7 s | 4,2 s |
| Agregado mensual (`agg_asientos_mes`) | 2,5 s | 1,2 s |
| Resto de vistas (11) | 0,5 s | 0,5 s |
| **Total** | **396,9 s** | **34,9 s** |

Antes, la vista de clientes o la de proveedores, en un paso de 180 s, se habría acercado al límite de la función con algo más de volumen o una CPU más lenta. Ahora el paso más largo es el de los apuntes, con 28,5 s.

Otras partes de la sincronización:

| Paso | Tiempo |
| :--- | ---: |
| Guardar 1.000 apuntes modificados en la copia de Odoo | 1,6 s |
| Recalcular las previsiones | 4,2 s |

**Sin medir: lo que tarda Odoo en servir los datos.** El Odoo de la prueba es simulado. Dos estimaciones a partir de la configuración del conector (5 peticiones por segundo como máximo), sin contrastar con un Odoo real:

- La **primera carga** de 5 millones de apuntes, a 2.000 por petición, son unas 2.500 peticiones: entre 10 y 40 minutos según lo que tarde Odoo en cada una. La sincronización va por tramos y continúa en la siguiente ejecución, así que no choca con el límite de la función.
- El **cuadre** compara cada empresa y cada mes con Odoo: con dos empresas y ocho años son unas 190 consultas por sincronización, al menos 40 s. Es la mejora más clara pendiente: cuadrar en cada sincronización solo los meses con cambios y hacer el cuadre completo una vez por semana.

## Qué se ha corregido

| Problema | Causa | Corrección | Efecto |
| :--- | :--- | :--- | :--- |
| Clientes y proveedores tardaban 3 minutos en rehacerse | Para cada contacto se recorrían todos los asientos buscando sus facturas | Índices por contacto en asientos y pedidos (migración `0014`) | De 365 s a 0,02 s |
| Primera carga del Resumen de 1,0 a 1,5 s | La primera y la última fecha con apuntes recorría los 5 millones | Índice por cliente y fecha en `fact_asientos` | De 300 ms a 1 ms |
| Suma de lo pendiente de cobro y de pago lenta | Recorría las 600.000 facturas | Índice de expresión sobre «pendiente distinto de cero» | De 180 ms a 2 ms |

## Cómo repetirla

1. Copia una base con un cliente instalado y genera los datos. Tarda unos dos minutos. Nunca lo hagas sobre una base con datos reales.

   ```bash
   createdb -T sentidino_dev sentidino_vol
   psql sentidino_vol -f apps/engine/scripts/volumen/generar.sql
   ```

2. Mide la sincronización, desde `apps/engine`:

   ```bash
   VOLUME_DATABASE_URL=postgresql+psycopg://postgres@localhost:5433/sentidino_vol uv run python -m scripts.volumen.medir_refresco
   ```

3. Mide las pantallas. Arranca motor e interfaz con `DATABASE_URL` apuntando a `sentidino_vol` y, desde `apps/web`, lanza:

   ```bash
   VOLUME_EMAIL=… VOLUME_PASSWORD=… node e2e/volumen.mjs 3
   ```

Para ver qué consultas pasan de 150 ms, activa el registro de PostgreSQL:

```sql
ALTER DATABASE sentidino_vol SET log_min_duration_statement = 150;
```
