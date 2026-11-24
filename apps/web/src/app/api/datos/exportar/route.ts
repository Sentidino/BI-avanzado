import { NextResponse } from "next/server";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { consume, LIMITS, TOO_MANY } from "@/lib/rate-limit";
import { clientIp } from "@/lib/request";
import { hasRole } from "@/lib/roles";
import { getApiUser } from "@/lib/session";
import { exportTenantData } from "@/lib/tenant-data";

export const maxDuration = 90;

/** Descarga de todo lo que la app guarda del cliente (derecho de acceso y portabilidad). */
export async function GET() {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!hasRole(user.role, "cliente_admin")) return NextResponse.json({ error: "Sin permiso." }, { status: 403 });
  if (!(await consume(LIMITS.admin, user.id)).ok) return NextResponse.json({ error: TOO_MANY }, { status: 429 });
  let data: unknown;
  try {
    data = await exportTenantData(user.tenantId);
  } catch (error) {
    if (error instanceof EngineError) return NextResponse.json({ error: error.message }, { status: 502 });
    throw error;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "datos.exportados", entity: "tenant", entityId: user.tenantId, ip: await clientIp() });
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="datos-sentidino-bi-${day}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
