/** Protección de datos: dónde están los datos y quién atiende las solicitudes. Sin acceso a datos. */

export type Region = { code: string; label: string; eu: boolean | null };

const EU_AWS = /^eu-(central|west|north|south)-\d$/;
const NEON_HOST = /\.(?:c-\d+\.)?([a-z]{2}-[a-z]+-\d)\.aws\.neon\.tech$/;
const NEON_AZURE = /\.([a-z0-9]+)\.azure\.neon\.tech$/;
const AZURE_EU = new Set(["germanywestcentral", "westeurope", "northeurope", "francecentral", "swedencentral"]);

const AWS_LABELS: Record<string, string> = {
  "eu-central-1": "Fráncfort (UE)",
  "eu-west-1": "Irlanda (UE)",
  "eu-west-2": "Londres (Reino Unido)",
  "eu-west-3": "París (UE)",
  "eu-north-1": "Estocolmo (UE)",
  "eu-south-1": "Milán (UE)",
  "us-east-1": "Virginia (EE. UU.)",
  "us-east-2": "Ohio (EE. UU.)",
  "us-west-2": "Oregón (EE. UU.)",
};

/**
 * Región de la base de datos a partir de su URL de conexión. Solo se mira el nombre del
 * servidor: ni usuario ni contraseña salen de aquí.
 */
export function databaseRegion(url: string | undefined): Region {
  let host = "";
  try {
    host = new URL(url ?? "").hostname;
  } catch {
    return { code: "desconocida", label: "No se puede leer la conexión", eu: null };
  }
  if (host === "localhost" || host === "127.0.0.1") return { code: "local", label: "Esta máquina (desarrollo)", eu: null };
  const aws = host.match(NEON_HOST)?.[1];
  // eu-west-2 es Londres: fuera de la UE, aunque con decisión de adecuación.
  if (aws) return { code: aws, label: AWS_LABELS[aws] ?? aws, eu: EU_AWS.test(aws) && aws !== "eu-west-2" };
  const azure = host.match(NEON_AZURE)?.[1];
  if (azure) return { code: azure, label: azure, eu: AZURE_EU.has(azure) };
  return { code: "desconocida", label: "Proveedor no reconocido", eu: null };
}

const VERCEL_REGIONS: Record<string, { label: string; eu: boolean }> = {
  fra1: { label: "Fráncfort (UE)", eu: true },
  cdg1: { label: "París (UE)", eu: true },
  dub1: { label: "Dublín (UE)", eu: true },
  arn1: { label: "Estocolmo (UE)", eu: true },
  lhr1: { label: "Londres (Reino Unido)", eu: false },
  iad1: { label: "Washington (EE. UU.)", eu: false },
  sfo1: { label: "San Francisco (EE. UU.)", eu: false },
};

/** Región en la que se ejecutan las funciones (Vercel la expone en VERCEL_REGION). */
export function functionRegion(code: string | undefined): Region {
  if (!code) return { code: "local", label: "Esta máquina (desarrollo)", eu: null };
  const known = VERCEL_REGIONS[code];
  return known ? { code, ...known } : { code, label: code, eu: null };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validEmail(value: string): boolean {
  return value.length <= 320 && EMAIL.test(value);
}
