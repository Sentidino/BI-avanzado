import { NextResponse } from "next/server";

import { auditView } from "@/lib/audit";
import { clientIp } from "@/lib/request";
import { hasRole } from "@/lib/roles";
import { REPORT_SCHEMA_VERSION } from "@/lib/reports/schema";
import { getReport } from "@/lib/reports/store";
import { getApiUser } from "@/lib/session";

/** Descarga la configuración de un informe en JSON, para llevarlo a otro cliente. */
export async function GET(_request: Request, { params }: RouteContext<"/api/informes/[slug]">) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!hasRole(user.role, "cliente_admin")) return NextResponse.json({ error: "Sin permiso." }, { status: 403 });
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return NextResponse.json({ error: "Informe no válido." }, { status: 400 });
  const report = await getReport(user.tenantId, slug);
  if (!report) return NextResponse.json({ error: "Ese informe no existe." }, { status: 404 });
  await auditView({ tenantId: user.tenantId, userId: user.id, action: "informe.exportado", entity: "report", entityId: slug, ip: await clientIp() });
  // Solo la configuración: ni datos del cliente ni identificadores internos.
  const body = JSON.stringify({ formato: "sentidino-bi/informe", esquema: REPORT_SCHEMA_VERSION, informe: report }, null, 2);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="informe-${slug}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
