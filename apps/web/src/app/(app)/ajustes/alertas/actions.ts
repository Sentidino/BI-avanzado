"use server";

import { revalidatePath } from "next/cache";

import { createAlert, deleteAlert, FORECAST_SOURCES, listAlerts, MAX_ALERTS, setAlertActive } from "@/lib/alerts";
import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { PRESETS } from "@/lib/periods";
import { getCatalog } from "@/lib/reports/catalog";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type AlertActionState = { ok: boolean; message: string } | null;

const refresh = () => {
  revalidatePath("/ajustes/alertas");
  revalidatePath("/resumen");
};

export async function addAlert(_previous: AlertActionState, form: FormData): Promise<AlertActionState> {
  const user = await requireRole("cliente_admin");
  const nombre = String(form.get("nombre") ?? "").trim();
  const metrica = String(form.get("metrica") ?? "");
  const condicion = form.get("condicion") === "mayor" ? "mayor" : "menor";
  // El umbral se guarda como texto decimal exacto: admite coma o punto, sin separador de miles.
  const umbral = String(form.get("umbral") ?? "").trim().replace(",", ".");
  const periodo = PRESETS.find((preset) => preset.id === form.get("periodo"))?.id ?? "mes";
  if (nombre.length < 2 || nombre.length > 120) return { ok: false, message: "Ponle un nombre al aviso." };
  if (!/^-?\d{1,15}(\.\d{1,2})?$/.test(umbral)) return { ok: false, message: "El umbral tiene que ser un número, con dos decimales como mucho." };
  try {
    if (!(metrica in FORECAST_SOURCES)) {
      const catalog = await getCatalog(user.tenantId);
      if (!catalog.metricas.some((metric) => metric.id === metrica)) return { ok: false, message: "Esa métrica no existe en el catálogo." };
    }
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  if ((await listAlerts(user.tenantId)).length >= MAX_ALERTS) return { ok: false, message: `No se admiten más de ${MAX_ALERTS} avisos.` };
  await createAlert(user.tenantId, user.id, { nombre, metrica, condicion, umbral, periodo });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "aviso.creado", entity: "alert", detail: { nombre, metrica, condicion, umbral, periodo }, ip: await clientIp() });
  refresh();
  return { ok: true, message: "Aviso creado. Lo verás en el Resumen cuando se cumpla." };
}

export async function toggleAlert(form: FormData): Promise<void> {
  const user = await requireRole("cliente_admin");
  const id = String(form.get("id") ?? "");
  const active = form.get("activa") === "si";
  await setAlertActive(user.tenantId, id, active);
  await audit({ tenantId: user.tenantId, userId: user.id, action: "aviso.cambiado", entity: "alert", entityId: id, detail: { activo: active } });
  refresh();
}

export async function removeAlert(form: FormData): Promise<void> {
  const user = await requireRole("cliente_admin");
  const id = String(form.get("id") ?? "");
  await deleteAlert(user.tenantId, id);
  await audit({ tenantId: user.tenantId, userId: user.id, action: "aviso.borrado", entity: "alert", entityId: id, ip: await clientIp() });
  refresh();
}
