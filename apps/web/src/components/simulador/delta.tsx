import { ArrowDown, ArrowUp, Minus } from "lucide-react";

import { directionOf, type Direction } from "@/lib/simulador-lab";
import { cn } from "@/lib/utils";

/**
 * Diferencia con signo, color e icono: el color nunca es lo único que la distingue. `against` es
 * la referencia que lee un lector de pantalla («el plan», «la primera columna»).
 */
export function Delta({ value, text, goodWhen = "up", against = "el plan" }: { value: string; text: string; goodWhen?: "up" | "down"; against?: string }) {
  const direction: Direction = directionOf(value);
  const Icon = direction === "up" ? ArrowUp : direction === "down" ? ArrowDown : Minus;
  const good = direction === "same" ? null : (direction === "up") === (goodWhen === "up");
  return (
    <span className={cn("inline-flex items-center gap-1 text-[13px] font-medium tabular", good === null && "text-muted-foreground", good === true && "text-status-good", good === false && "text-status-critical")}>
      <Icon aria-hidden className="size-3.5" />
      {text}
      <span className="sr-only">{direction === "up" ? ` más que ${against}` : direction === "down" ? ` menos que ${against}` : ` igual que ${against}`}</span>
    </span>
  );
}
