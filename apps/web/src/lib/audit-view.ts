import "server-only";

import { after } from "next/server";

import { auditView } from "@/lib/audit";
import { viewFilters } from "@/lib/audit-labels";
import { companyCookie } from "@/lib/company";
import { clientIp } from "@/lib/request";
import { currentScope } from "@/lib/scope";

/**
 * Anota que un usuario ha abierto un informe, después de responder para no retrasar la página.
 *
 * Todo lo que sale de la petición se lee antes de registrar el `after()`. Si el navegador corta la
 * conexión mientras la página se pinta, Next da la petición por terminada en cuanto hay un `after()`
 * pendiente, y desde ahí `cookies()` y `headers()` fallan. La página lee dos cosas más tarde, al
 * pedir cifras al motor: la cookie de empresa y la sesión de la que salen el ámbito y los módulos
 * del usuario. Se dejan leídas aquí, junto a la IP; el resto de la petición reutiliza esa lectura.
 *
 * Vive aparte de `audit.ts` porque el ámbito depende de los usuarios, y estos ya escriben en el registro.
 */
export async function noteReportView(
  user: { id: string; tenantId: string },
  slug: string,
  params: Record<string, string | string[] | undefined>,
): Promise<void> {
  // Sin sesión válida el ámbito falla, y fallará igual donde haga falta: aquí solo se adelanta la lectura.
  const [ip] = await Promise.all([clientIp(), companyCookie(), currentScope().catch(() => null)]);
  after(() =>
    auditView({ tenantId: user.tenantId, userId: user.id, action: "informe.consultado", entity: "report", entityId: slug, detail: viewFilters(params), ip }),
  );
}
