"use client";

import { Building2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { ALL_COMPANIES, type Company } from "@/lib/company-choice";
import { cn } from "@/lib/utils";

/**
 * Empresa cuyos datos enseña toda la aplicación. Vive en la cabecera porque vale para todas las
 * pantallas: se elige una vez y se mantiene al navegar. Solo aparece si Odoo tiene varias.
 */
export function CompanySwitcher({ companies, value, choose }: { companies: Company[]; value: string; choose: (value: string) => Promise<void> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (companies.length < 2) return null;
  return (
    <label className={cn("flex min-w-0 items-center gap-1.5 text-sm", pending && "opacity-60")}>
      <Building2 aria-hidden className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
      {/* En móvil la cabecera es estrecha: el nombre se corta, pero la lista del sistema lo enseña entero. */}
      <span className="sr-only">Empresa cuyos datos se muestran</span>
      <select
        value={value}
        disabled={pending}
        aria-busy={pending}
        onChange={(event) => {
          const next = event.target.value;
          start(async () => {
            await choose(next);
            router.refresh();
          });
        }}
        className="h-9 w-[5.5rem] min-w-0 truncate rounded-md border border-input bg-card px-2 text-sm font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-auto sm:max-w-[11rem] lg:max-w-[16rem]"
      >
        {companies.map((company) => (
          <option key={company.id} value={String(company.id)}>
            {company.nombre}
          </option>
        ))}
        <option value={ALL_COMPANIES}>Todas las empresas (suma sin consolidar)</option>
      </select>
    </label>
  );
}
