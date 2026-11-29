-- Prepara una base migrada y vacía para la prueba de volumen de BI+: un cliente, dos empresas, las cuentas que
-- usa `generar.sql` (sus ids de Odoo son el código de cuenta), su asignación a líneas de informe y una
-- sincronización completada. Después se ejecuta `generar.sql` y se refrescan las vistas del modelo analítico.
--   createdb -T sentidino_e2e sentidino_vol && psql sentidino_vol -f preparar_bi_plus.sql
-- Nunca sobre una base con datos reales.
SET client_min_messages = warning;
INSERT INTO tenants (slug, name) VALUES ('volumen', 'Volumen');
INSERT INTO raw.res_company (tenant_id, odoo_id, name, currency_id, currency_id_name, fiscalyear_last_day, fiscalyear_last_month)
SELECT t.id, c.id, c.name, 125, 'EUR', 31, '12' FROM tenants t, (VALUES (1, 'Empresa Demo'), (2, 'Filial Lisboa')) AS c(id, name);
INSERT INTO raw.account_account (tenant_id, odoo_id, code, name, account_type, reconcile, active, deprecated)
SELECT t.id, a.id, a.id::text, a.name, a.tipo, a.id IN (430000, 400000), true, false
FROM tenants t, (VALUES
  (430000, 'Clientes', 'asset_receivable'), (400000, 'Proveedores', 'liability_payable'),
  (600000, 'Compras', 'expense_direct_cost'), (621000, 'Servicios', 'expense'), (640000, 'Sueldos', 'expense'),
  (700000, 'Ventas', 'income'), (705000, 'Prestaciones de servicios', 'income'),
  (472000, 'IVA soportado', 'asset_current'), (477000, 'IVA repercutido', 'liability_current'),
  (572000, 'Bancos', 'asset_cash')) AS a(id, name, tipo);
INSERT INTO account_lines (tenant_id, cuenta_id, linea, origen)
SELECT t.id, a.id, a.linea, 'defecto'
FROM tenants t, (VALUES
  (430000, 'clientes'), (400000, 'proveedores'), (600000, 'coste_ventas'), (621000, 'otros_gastos_explotacion'),
  (640000, 'personal'), (700000, 'ingresos'), (705000, 'ingresos'), (472000, 'otros_activo_corriente'),
  (477000, 'pasivo_corriente'), (572000, 'tesoreria')) AS a(id, linea);
INSERT INTO sync_runs (tenant_id, trigger, status, stage, finished_at)
SELECT id, 'manual', 'correcta', 'fin', now() FROM tenants;
