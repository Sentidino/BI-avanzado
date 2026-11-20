import { Badge } from "@/components/ui/badge";
import type { OdooSummary } from "@/lib/odoo";

const MODULE_LABELS: Record<string, string> = {
  account: "Contabilidad",
  sale: "Ventas",
  purchase: "Compras",
  stock: "Inventario",
  crm: "CRM",
  analytic: "Contabilidad analítica",
};

const API_LABELS: Record<OdooSummary["api"], string> = {
  json2: "JSON-2 (Odoo 19 o posterior)",
  jsonrpc: "JSON-RPC clásica",
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

/** Lo que la app ha encontrado en el Odoo del cliente. */
export function ConnectionSummary({ summary }: { summary: OdooSummary }) {
  // Siempre en el mismo orden, con los que no se conocen al final.
  const order = Object.keys(MODULE_LABELS);
  const rank = (module: string) => (order.includes(module) ? order.indexOf(module) : order.length);
  const modules = Object.entries(summary.modules).sort(([a], [b]) => rank(a) - rank(b));
  return (
    <div className="grid gap-4">
      <dl className="divide-y">
        <Row label="Versión de Odoo">{summary.version}</Row>
        <Row label="API">{API_LABELS[summary.api]}</Row>
        <Row label="Usuario">
          {summary.user_name} <span className="text-muted-foreground">({summary.user_login})</span>
        </Row>
        <Row label="Moneda">{summary.currency ?? "—"}</Row>
        <Row label={summary.companies.length === 1 ? "Empresa" : "Empresas accesibles"}>
          {summary.companies.length === 0
            ? "Ninguna"
            : summary.companies.map((company) => company.name).join(", ")}
        </Row>
      </dl>

      <div className="grid gap-2">
        <h3 className="text-sm font-medium">Módulos</h3>
        <ul className="flex flex-wrap gap-2">
          {modules.map(([module, installed]) => (
            <li key={module}>
              <Badge variant={installed ? "secondary" : "outline"}>
                <span
                  aria-hidden
                  className={`size-2 rounded-full ${installed ? "bg-success" : "bg-muted-foreground/40"}`}
                />
                {MODULE_LABELS[module] ?? module}
                <span className="sr-only">{installed ? ": instalado" : ": no instalado"}</span>
              </Badge>
            </li>
          ))}
        </ul>
      </div>

      {summary.missing_permissions.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium text-destructive">
            Faltan permisos de lectura en Odoo
          </h3>
          <p className="text-sm text-muted-foreground">
            Pide al administrador de Odoo acceso de lectura a estos modelos para el usuario de la
            conexión. Sin ellos, parte de los informes saldrá vacía.
          </p>
          <ul className="flex flex-wrap gap-2">
            {summary.missing_permissions.map((model) => (
              <li key={model}>
                <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{model}</code>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          El usuario tiene permiso de lectura sobre todos los modelos que la app necesita.
        </p>
      )}

      {summary.warnings.length > 0 ? (
        <ul className="grid gap-1 text-sm text-muted-foreground">
          {summary.warnings.map((warning) => (
            <li key={warning}>· {warning}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
