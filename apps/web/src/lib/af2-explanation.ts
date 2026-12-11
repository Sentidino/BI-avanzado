/**
 * Forma de una explicación de «Análisis financiero II» y lo que se enseña de ella. Sin acceso a
 * datos ni al servidor: lo usan la pantalla (cliente) y el servidor que la redacta y la verifica.
 */
import type { Af2Package } from "@/lib/af2-package";

export type Seccion = "answer" | "fact" | "hypothesis" | "action" | "limit" | "chart" | "follow_up";
export type Tipo = "observado" | "declarado" | "estimado" | "hipotesis";
export type Veredicto = "pass" | "revise" | "insufficient";

/** Una frase material de la explicación, con sus referencias y su veredicto. */
export type Afirmacion = {
  seccion: Seccion;
  tipo: Tipo;
  texto: string;
  fact_ids: string[];
  evidence_ids: string[];
  veredicto: Veredicto;
  motivo: string | null;
};

export type Explanation = {
  fuente: "ia" | "plantilla";
  aviso: string | null;
  estado: Af2Package["estado"];
  grafica: string | null;
  afirmaciones: Afirmacion[];
};

/** Lo que se enseña: solo lo que ha pasado la revisión. */
export function shown(explanation: Explanation, seccion: Seccion): Afirmacion[] {
  return explanation.afirmaciones.filter((item) => item.seccion === seccion && item.veredicto === "pass");
}
