import { NextResponse } from "next/server";

import { EngineError, getEngineStatus } from "@/lib/engine";
import { getApiUser } from "@/lib/session";

/** Estado del motor para usuarios con sesión. El navegador nunca habla con el motor. */
export async function GET() {
  if (!(await getApiUser())) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }
  try {
    return NextResponse.json(await getEngineStatus());
  } catch (error) {
    if (error instanceof EngineError) {
      return NextResponse.json({ error: error.message, kind: error.kind }, { status: 502 });
    }
    throw error;
  }
}
