import { NavLink } from "@/components/nav-link";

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
        <NavLink href="/ajustes/marca">Marca</NavLink>
        <NavLink href="/ajustes/asistente">Asistente</NavLink>
        <NavLink href="/estado">Estado del servicio</NavLink>
      </nav>
      {children}
    </div>
  );
}
