import * as duckdb from '@duckdb/duckdb-wasm';
import wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import { sales } from './sql-window';

// Single-threaded, same-origin assets work on static hosts without COOP/COEP headers.
let connection: Promise<duckdb.AsyncDuckDBConnection> | undefined;
export function getConnection() {
  if (!connection) connection = initialize().catch(error => { connection = undefined; throw error; });
  return connection;
}

async function initialize() {
  const worker = new Worker(workerUrl);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  let conn: duckdb.AsyncDuckDBConnection | undefined;
  try {
    await db.instantiate(wasm);
    conn = await db.connect();
    await conn.query('CREATE TABLE sales (id INTEGER, customer VARCHAR, order_n INTEGER, amount INTEGER)');
    const insert = await conn.prepare('INSERT INTO sales VALUES (?, ?, ?, ?)');
    try {
      for (const row of sales) await insert.query(row.id, row.customer, row.order, row.amount);
    } finally { await insert.close(); }
    return conn;
  } catch (error) {
    await conn?.close().catch(() => {});
    await db.terminate().catch(() => {});
    worker.terminate();
    throw error;
  }
}

export async function executeWindow(sql: string): Promise<Map<number, number>> {
  const conn = await getConnection();
  const table = await conn.query(sql);
  return new Map(table.toArray().map(row => [Number(row.id), Number(row.window_sum)]));
}
