# Puente de margen por coste unitario y árbol de causas (04d)

Explica la variación del margen bruto (ventas menos coste de ventas) de los últimos 12 meses frente
a los 12 anteriores, por empresa. Endpoint: `GET /bi-plus/diagnostico/margen?empresa=`. Pantalla:
sección «Puente de margen y causas» de Diagnóstico de negocio. Asistente: `auditoria`, tipo `margen`.

## Método

Para los productos comparables (cantidad positiva y coste de ventas vinculado en los dos periodos),
con precio `p = ventas/unidades`, coste unitario `c = coste/unidades` y margen unitario base
`m0 = p0 - c0`:

| Efecto | Fórmula |
| :--- | :--- |
| Volumen | (Q1 - Q0) · cuota0 · m0 |
| Mezcla | (q1 - Q1 · cuota0) · m0 |
| Precio | q1 · (p1 - p0) |
| Coste unitario | -q1 · (c1 - c0) |

Los cuatro suman exactamente la variación de margen de cada producto. El puente cierra con la
diferencia de margen de la empresa; el redondeo queda en un «Residuo» visible.

## Qué no se reparte

Va en bloques propios, sin inventar efectos: productos nuevos, retirados, **sin coste vinculado en
algún periodo** (su margen sería ficticio), no comparables y apuntes sin producto. La cobertura
dice qué parte de las ventas actuales tiene coste vinculado.

## Árbol de causas

Variación → efectos → los tres productos que más pesan en cada uno. Las explicaciones posibles
(cambio de tarifa, de precio de compra, de método de valoración, desfase de contabilización…) son
**hipótesis** con la evidencia que falta para confirmarlas. La aplicación no afirma causas.

## Límites

- El coste unitario es el coste de ventas contabilizado entre las unidades vendidas; si Odoo no
  contabiliza el coste con el producto, el producto cae en «sin coste vinculado».
- Si el coste vinculado es solo parte del real, el margen sale sobrestimado: se muestra tal cual.
- Nada se suma entre empresas. Solo lectura sobre Odoo.
