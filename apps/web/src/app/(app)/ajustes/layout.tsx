import { Suspense } from "react";

import { NavLink } from "@/components/nav-link";
import { can } from "@/lib/capabilities";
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

/** Enlaces según quién mira: la administración ve todo; la asesoría, solo lo fiscal. */
async function Links() {
  const user = await getCurrentUser();
  if (!hasRole(user.role, "cliente_admin")) return can(user.role, "fiscal.configurar") ? <NavLink href="/ajustes/fiscalidad">Fiscalidad</NavLink> : null;
  return (
    <>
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
      <NavLink href="/ajustes/simulador">Simulador</NavLink>
      <NavLink href="/ajustes/proyectos">Proyectos</NavLink>
      <NavLink href="/ajustes/liquidez">Liquidez</NavLink>
      <SentidinoLinks />
      <NavLink href="/ajustes/marca">Marca</NavLink>
      <NavLink href="/ajustes/asistente">Asistente</NavLink>
      <NavLink href="/ajustes/auditoria">Registro de accesos</NavLink>
      <NavLink href="/ajustes/privacidad">Privacidad</NavLink>
      <NavLink href="/estado">Estado del servicio</NavLink>
    </>
  );
}

/** Submenú de ajustes. Cada página comprueba por su cuenta que el usuario es administrador. */
export default function SettingsLayout({ children }: LayoutProps<"/ajustes">) {
  return (
    <div className="grid gap-6">
      <nav aria-label="Ajustes" className="-mx-1 flex gap-1 overflow-x-auto border-b px-1 pb-3">
        <Suspense fallback={null}>
          <Links />
        </Suspense>
      </nav>
      {children}
    </div>
  );
}
