import "server-only";

import { Pool, type QueryResultRow } from "pg";

let pool: Pool | undefined;

function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("Falta la variable de entorno DATABASE_URL.");
    }
    pool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return pool;
}

/** Consulta parametrizada. Nunca se concatenan valores en el SQL. */
export async function query<Row extends QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
): Promise<Row[]> {
  const result = await getPool().query<Row>(text, [...params]);
  return result.rows;
}

export async function transaction<T>(
  work: (run: typeof query) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  const run = (async (text: string, params: readonly unknown[] = []) =>
    (await client.query(text, [...params])).rows) as typeof query;
  try {
    await client.query("BEGIN");
    const result = await work(run);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
