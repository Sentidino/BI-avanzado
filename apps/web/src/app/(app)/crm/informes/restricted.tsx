/** Mensaje para quien no puede ver un informe. */
export function Restricted({ message }: { message?: string }) {
  return (
    <p className="max-w-[72ch] rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
      {message ?? "Los informes de dirección comercial comparan a las personas del equipo y son para la administración. Cada comercial ve su previsión y sus avisos en Previsión y en Acción de hoy."}
    </p>
  );
}
