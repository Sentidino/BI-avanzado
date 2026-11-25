import { Suspense } from "react";

import { NavLink } from "@/components/nav-link";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

/** Lo que solo gestiona Sentidiño. La página vuelve a comprobar el rol. */
async function SentidinoLinks() {
  const user = await getCurrentUser();
  if (!hasRole(user.role, "sentidino_admin")) return null;
  return (
    <>
      <NavLink href="/ajustes/metricas">Métricas</NavLink>
      <NavLink href="/ajustes/sentidino">Panel de Sentidiño</NavLink>
    </>
  );
}

/** Submenú de ajustes. Cada página comprueba por su cuenta que el usuario es administrador. */
export default function SettingsLayout({ children }: LayoutProps<"/ajustes">) {
  return (
    <div className="grid gap-6">
      <nav aria-label="Ajustes" className="-mx-1 flex gap-1 overflow-x-auto border-b px-1 pb-3">
        <NavLink href="/ajustes/conexion">Conexión</NavLink>
        <NavLink href="/ajustes/datos">Datos</NavLink>
        <NavLink href="/ajustes/plan-de-cuentas">Plan de cuentas</NavLink>
        <NavLink href="/ajustes/usuarios">Usuarios</NavLink>
        <NavLink href="/ajustes/informes">Informes</NavLink>
        <NavLink href="/ajustes/alertas">Avisos</NavLink>
        <NavLink href="/ajustes/objetivos">Objetivos</NavLink>
        <NavLink href="/ajustes/encaje">Encaje</NavLink>
        <NavLink href="/ajustes/atencion">Atención</NavLink>
        <NavLink href="/ajustes/auditoria-contable">Auditoría contable</NavLink>
        <NavLink href="/ajustes/fiscalidad">Fiscalidad</NavLink>
        <Suspense fallback={null}>
          <SentidinoLinks />
        </Suspense>
        <NavLink href="/ajustes/marca">Marca</NavLink>
        <NavLink href="/ajustes/asistente">Asistente</NavLink>
        <NavLink href="/ajustes/auditoria">Registro de accesos</NavLink>
        <NavLink href="/ajustes/privacidad">Privacidad</NavLink>
        <NavLink href="/estado">Estado del servicio</NavLink>
      </nav>
      {children}
    </div>
  );
}
