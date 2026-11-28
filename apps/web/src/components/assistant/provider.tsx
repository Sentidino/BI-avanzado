"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

type Ask = {
  elemento?: string;
  pregunta?: string;
  /** Simulador: las palancas que el usuario tiene movidas en el laboratorio al preguntar. */
  palancas?: Record<string, unknown>;
};

type AssistantState = {
  open: boolean;
  /** Petición pendiente: el panel la recoge al abrirse. */
  pending: (Ask & { id: number }) | null;
  ask: (ask?: Ask) => void;
  close: () => void;
  consume: () => void;
};

const AssistantContext = createContext<AssistantState | null>(null);

/** Estado del panel del asistente, compartido por toda la app. */
export function AssistantProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<AssistantState["pending"]>(null);
  const ask = useCallback((request?: Ask) => {
    if (request) setPending({ ...request, id: Date.now() });
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const consume = useCallback(() => setPending(null), []);
  const value = useMemo(() => ({ open, pending, ask, close, consume }), [open, pending, ask, close, consume]);
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

/** Null fuera de la app (p. ej. en pruebas de un componente suelto). */
export function useAssistant(): AssistantState | null {
  return useContext(AssistantContext);
}
