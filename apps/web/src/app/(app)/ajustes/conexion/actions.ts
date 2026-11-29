"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import {
  deleteOdooApiKey,
  saveOdooConnection,
  testOdooConnection,
  type OdooError,
  type OdooSummary,
} from "@/lib/odoo";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type ConnectionFormState = {
  status: "idle" | "tested" | "saved" | "error";
  /** Lo escrito se devuelve para no vaciar el formulario. La API key nunca vuelve. */
  values: { url: string; database: string; login: string };
  summary: OdooSummary | null;
  error: OdooError | null;
  /** Se cambió a otro Odoo: la copia del anterior se ha borrado y hay que sincronizar. */
  copyReset?: boolean;
};

function field(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

export async function submitConnection(
  _previous: ConnectionFormState,
  formData: FormData,
): Promise<ConnectionFormState> {
  const user = await requireRole("cliente_admin");
  const values = {
    url: field(formData, "url"),
    database: field(formData, "database"),
    login: field(formData, "login"),
  };
  const input = { ...values, apiKey: field(formData, "apiKey") };
  const save = formData.get("intent") === "save";
  const fail = (error: OdooError): ConnectionFormState => ({
    status: "error",
    values,
    summary: null,
    error,
  });

  if (!values.url) {
    return fail({ code: "url_invalida", message: "Escribe la URL de Odoo.", hint: "" });
  }

  let result;
  try {
    result = save
      ? await saveOdooConnection(user.tenantId, input)
      : await testOdooConnection(user.tenantId, input);
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return fail({
      code: "motor",
      message: error.message,
      hint: "El problema está entre la interfaz y el motor, no en Odoo. Revisa la página Estado.",
    });
  }

  // En auditoría queda quién, cuándo y contra qué servidor; nunca la clave.
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: save ? "odoo.conexion.guardar" : "odoo.conexion.probar",
    entity: "odoo_connection",
    detail: {
      url: values.url,
      database: values.database,
      login: values.login,
      clave_nueva: input.apiKey !== "",
      resultado: result.ok ? "correcto" : (result.error?.code ?? "error"),
      copia_anterior_borrada: result.copia_borrada,
    },
    ip: await clientIp(),
  });

  if (!result.ok || !result.summary) {
    return fail(
      result.error ?? { code: "error", message: "La prueba de conexión ha fallado.", hint: "" },
    );
  }
  if (save) {
    revalidatePath("/ajustes/conexion");
    if (result.copia_borrada) revalidatePath("/", "layout");
  }
  return { status: save ? "saved" : "tested", values, summary: result.summary, error: null, copyReset: result.copia_borrada };
}

export async function removeApiKey(): Promise<void> {
  const user = await requireRole("cliente_admin");
  await deleteOdooApiKey(user.tenantId);
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "odoo.conexion.borrar_clave",
    entity: "odoo_connection",
    ip: await clientIp(),
  });
  revalidatePath("/ajustes/conexion");
}
