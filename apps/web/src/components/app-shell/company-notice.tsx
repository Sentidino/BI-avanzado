import { Building2 } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { companyChoice } from "@/lib/company";
import { getCurrentUser } from "@/lib/session";

/**
 * Aviso para las pantallas que todavía no se pueden limitar a una empresa. Con una empresa
 * seleccionada, enseñar cifras de todas sin decirlo sería justo la mezcla que se quiere evitar.
 * Sin varias empresas, o con «todas» elegida, no hay nada que avisar.
 */
export async function AllCompaniesNotice({ what, detail }: { what: string; detail?: string }) {
  const user = await getCurrentUser();
  const choice = await companyChoice(user.tenantId).catch(() => null);
  if (!choice || choice.selected === null) return null;
  const name = choice.companies.find((company) => company.id === choice.selected)?.nombre ?? "la empresa seleccionada";
  return (
    <Alert>
      <Building2 aria-hidden />
      <AlertTitle>Aquí se suman todas las empresas</AlertTitle>
      <AlertDescription>
        {what} todavía no se puede limitar a «{name}»: estas cifras son de todas las empresas de Odoo juntas.{detail ? ` ${detail}` : ""}
      </AlertDescription>
    </Alert>
  );
}
