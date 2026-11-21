"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { logoDataUrl, saveBrand } from "@/lib/brand";
import { isHexColor } from "@/lib/brand-color";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type BrandState = { ok: boolean; message: string | null };

export async function updateBrand(_previous: BrandState, form: FormData): Promise<BrandState> {
  const user = await requireRole("cliente_admin");
  const name = String(form.get("nombre") ?? "").trim();
  const color = String(form.get("color") ?? "").trim().toLowerCase();
  const useColor = form.get("usar_color") === "on";
  const removeLogo = form.get("quitar_logo") === "on";
  const file = form.get("logo");

  if (name.length > 60) return { ok: false, message: "El nombre no puede pasar de 60 caracteres." };
  if (useColor && !isHexColor(color)) return { ok: false, message: "El color no es válido." };

  let logo: string | null | undefined;
  if (removeLogo) logo = null;
  else if (file instanceof File && file.size > 0) {
    const parsed = logoDataUrl(new Uint8Array(await file.arrayBuffer()));
    if (!parsed.ok) return { ok: false, message: parsed.error };
    logo = parsed.url;
  }

  await saveBrand(user.tenantId, { name: name || null, color: useColor ? color : null, logo });
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "marca.actualizada",
    entity: "tenant",
    entityId: user.tenantId,
    detail: { nombre: name || null, color: useColor ? color : null, logo: logo === undefined ? "sin cambios" : logo ? "nuevo" : "quitado" },
    ip: await clientIp(),
  });
  revalidatePath("/", "layout");
  return { ok: true, message: "Marca guardada." };
}
