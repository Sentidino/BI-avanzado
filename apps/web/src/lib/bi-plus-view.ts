import type { Finding } from "@/components/bi-plus/finding-detail";
import { FINDING_STATUS_LABELS } from "@/lib/bi-plus-labels";
import type { FindingDetailData } from "@/lib/bi-plus-schema";

/** Frase de cada evento de la cronología de un hallazgo. */
function eventText(event: FindingDetailData["cronologia"][number]): string {
  const label = (state: string | null) => (state && state in FINDING_STATUS_LABELS ? FINDING_STATUS_LABELS[state as keyof typeof FINDING_STATUS_LABELS] : (state ?? ""));
  const reason = event.motivo ? `: ${event.motivo}` : "";
  if (event.tipo === "detectado") return "Detectado por los controles.";
  if (event.tipo === "reaparece") return `Reabierto${reason}`;
  return `Pasa de «${label(event.estado_anterior)}» a «${label(event.estado_nuevo)}»${reason}`;
}

/** Del formato del motor al de la ficha. */
export function toFinding(data: FindingDetailData): Finding {
  return {
    id: String(data.id),
    regla: data.regla,
    reglaNombre: data.regla_nombre,
    titulo: data.titulo,
    empresa: data.empresa ?? "Sin empresa",
    naturaleza: data.naturaleza,
    severidad: data.severidad,
    confianza: data.confianza,
    estado: data.estado,
    importeObservado: data.importe_observado,
    impactoConfirmado: data.impacto_confirmado,
    responsable: data.responsable,
    vence: data.vence,
    hechos: data.hechos,
    hipotesis: data.hipotesis,
    faltaEvidencia: data.falta_evidencia,
    evidencia: data.evidencia.map(({ modelo, referencia, fecha, importe }) => ({
      modelo,
      referencia,
      fecha,
      importe,
    })),
    impacto: data.impacto.map(({ dimension, importe, nota }) => ({
      dimension,
      importe,
      nota,
    })),
    propuesta: data.propuesta,
    pruebaCierre: data.prueba_cierre,
    cronologia: data.cronologia.map((event) => ({
      fecha: event.fecha,
      quien: event.quien,
      que: eventText(event),
    })),
  };
}
