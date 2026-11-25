/** Mensaje para quien no es de la administración. */
export function Restricted() {
  return (
    <p className="max-w-[72ch] rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
      Los informes de dirección comercial comparan a las personas del equipo y son para la administración. Cada comercial ve su previsión y sus avisos en Previsión y en Acción de hoy.
    </p>
  );
}
