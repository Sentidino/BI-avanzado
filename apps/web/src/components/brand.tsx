import { cn } from "@/lib/utils";

/** Logotipo y nombre. Sin marca propia del cliente, la de Sentidiño. */
export function Brand({
  className,
  name = "Sentidiño BI+",
  logo = null,
  compact = false,
}: {
  className?: string;
  name?: string;
  logo?: string | null;
  /** Solo el logotipo, con el nombre para lectores de pantalla (menú plegado). */
  compact?: boolean;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight whitespace-nowrap", className)}>
      {logo ? (
        // Data URL validada en el servidor: no hay nada que optimizar con next/image.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="h-7 w-auto max-w-28 shrink-0 rounded-sm object-contain" />
      ) : (
        <span
          aria-hidden
          className="grid size-7 shrink-0 place-items-center rounded-md bg-primary text-sm text-primary-foreground"
        >
          {name.trim().charAt(0).toUpperCase() || "S"}
        </span>
      )}
      <span className={compact ? "sr-only" : "max-w-44 truncate"}>{name}</span>
    </span>
  );
}
