-- Prueba de volumen: 1.000.000 de asientos y 5.000.000 de apuntes cuadrados al céntimo, de 2019 a 2026.
-- Se ejecuta sobre una copia de una base con un cliente ya instalado (cuentas, diario y empresas):
--   createdb -T sentidino_dev sentidino_vol && psql sentidino_vol -f generar.sql
-- Nunca sobre una base con datos reales.
\timing on
SET client_min_messages = warning;
SET maintenance_work_mem = '1GB';
SET work_mem = '256MB';
-- 2.000 clientes y proveedores más.
INSERT INTO raw.res_partner (tenant_id, odoo_id, name)
SELECT t.id, 1000 + g, 'Contacto ' || g FROM tenants t, generate_series(0, 1999) g;

-- 1.000.000 asientos: 40 % facturas de venta, 20 % de compra, 40 % otros. Del 1-1-2019 al 20-11-2026.
CREATE TEMP TABLE m AS
SELECT g,
       10000000 + g AS id,
       DATE '2019-01-01' + (g % 2881) AS fecha,
       CASE WHEN g % 10 < 4 THEN 'out_invoice' WHEN g % 10 < 6 THEN 'in_invoice' ELSE 'entry' END AS tipo,
       10000 + (g::bigint * 7919 % 500000) AS base_c,
       1000 + g % 2000 AS contacto,
       CASE WHEN g % 5 = 0 THEN 2 ELSE 1 END AS empresa
FROM generate_series(0, 999999) g;
ALTER TABLE m ADD COLUMN iva_c bigint; UPDATE m SET iva_c = base_c * 21 / 100;
ALTER TABLE m ADD COLUMN pendiente boolean; UPDATE m SET pendiente = fecha > DATE '2026-09-15';

INSERT INTO raw.account_move (tenant_id, odoo_id, company_id, name, move_type, state, date, invoice_date, invoice_date_due,
  partner_id, commercial_partner_id, journal_id, currency_id, amount_untaxed, amount_tax, amount_total, amount_residual,
  amount_untaxed_signed, amount_total_signed, amount_residual_signed, payment_state, write_date)
SELECT t.id, m.id, m.empresa, 'V/' || m.g, m.tipo, 'posted', m.fecha,
       CASE WHEN m.tipo <> 'entry' THEN m.fecha END, CASE WHEN m.tipo <> 'entry' THEN m.fecha + 30 END,
       m.contacto, m.contacto, 1, 125,
       m.base_c / 100.0, m.iva_c / 100.0, (m.base_c + m.iva_c) / 100.0,
       CASE WHEN m.pendiente THEN (m.base_c + m.iva_c) / 100.0 ELSE 0 END,
       CASE WHEN m.tipo = 'in_invoice' THEN -1 ELSE 1 END * m.base_c / 100.0,
       CASE WHEN m.tipo = 'in_invoice' THEN -1 ELSE 1 END * (m.base_c + m.iva_c) / 100.0,
       CASE WHEN m.tipo = 'in_invoice' THEN -1 ELSE 1 END * CASE WHEN m.pendiente THEN (m.base_c + m.iva_c) / 100.0 ELSE 0 END,
       CASE WHEN m.pendiente THEN 'not_paid' ELSE 'paid' END, m.fecha::timestamptz
FROM m, tenants t;

-- Cinco apuntes por asiento, cuadrados al céntimo: 5.000.000 de apuntes.
INSERT INTO raw.account_move_line (tenant_id, odoo_id, company_id, move_id, move_name, date, parent_state, account_id, partner_id,
  journal_id, company_currency_id, debit, credit, balance, amount_residual, name, date_maturity, write_date)
SELECT t.id, m.id * 10 + l.n, m.empresa, m.id, 'V/' || m.g, m.fecha, 'posted', l.cuenta, m.contacto, 1, 125,
       l.debe / 100.0, l.haber / 100.0, (l.debe - l.haber) / 100.0,
       CASE WHEN m.pendiente AND l.cuenta IN (430000, 400000) THEN (l.debe - l.haber) / 100.0 ELSE 0 END,
       'Línea ' || l.n, m.fecha + 30, m.fecha::timestamptz
FROM m CROSS JOIN tenants t
CROSS JOIN LATERAL (VALUES
  (1, CASE m.tipo WHEN 'out_invoice' THEN 430000 WHEN 'in_invoice' THEN 600000 ELSE 640000 END,
      CASE m.tipo WHEN 'out_invoice' THEN m.base_c WHEN 'in_invoice' THEN m.base_c * 7 / 10 ELSE m.base_c / 2 END, 0::bigint),
  (2, CASE m.tipo WHEN 'out_invoice' THEN 430000 WHEN 'in_invoice' THEN 621000 ELSE 621000 END,
      CASE m.tipo WHEN 'out_invoice' THEN m.iva_c WHEN 'in_invoice' THEN m.base_c - m.base_c * 7 / 10 ELSE m.base_c - m.base_c / 2 END, 0),
  (3, CASE m.tipo WHEN 'out_invoice' THEN 700000 WHEN 'in_invoice' THEN 472000 ELSE 572000 END,
      CASE m.tipo WHEN 'in_invoice' THEN m.iva_c ELSE 0 END,
      CASE m.tipo WHEN 'out_invoice' THEN m.base_c * 6 / 10 WHEN 'in_invoice' THEN 0 ELSE m.base_c * 4 / 10 END),
  (4, CASE m.tipo WHEN 'out_invoice' THEN 705000 WHEN 'in_invoice' THEN 400000 ELSE 572000 END,
      0, CASE m.tipo WHEN 'out_invoice' THEN m.base_c - m.base_c * 6 / 10 WHEN 'in_invoice' THEN m.base_c ELSE m.base_c * 3 / 10 END),
  (5, CASE m.tipo WHEN 'out_invoice' THEN 477000 WHEN 'in_invoice' THEN 400000 ELSE 572000 END,
      0, CASE m.tipo WHEN 'out_invoice' THEN m.iva_c WHEN 'in_invoice' THEN m.iva_c ELSE m.base_c - m.base_c * 4 / 10 - m.base_c * 3 / 10 END)
) AS l(n, cuenta, debe, haber);

ANALYZE raw.account_move; ANALYZE raw.account_move_line; ANALYZE raw.res_partner;
SELECT count(*) AS apuntes, sum(debit) - sum(credit) AS descuadre FROM raw.account_move_line WHERE parent_state = 'posted';
