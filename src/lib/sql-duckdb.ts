import * as duckdb from '@duckdb/duckdb-wasm';
import wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import { sales } from './sql-window';
import { decimalText } from './sql-decimal';

// Single-threaded, same-origin assets work on static hosts without COOP/COEP headers.
let connection: Promise<duckdb.AsyncDuckDBConnection> | undefined;
let database: duckdb.AsyncDuckDB;
let fever: Promise<void> | undefined;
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
    database = db;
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

export async function loadFever() {
  if (!fever) fever = (async () => {
    const conn = await getConnection();
    const response = await fetch('/sql-lab/fever_practice.duckdb');
    if (!response.ok) throw new Error(`Dataset download failed (${response.status})`);
    await database.registerFileBuffer('fever_practice.duckdb', new Uint8Array(await response.arrayBuffer()));
    await conn.query("ATTACH 'fever_practice.duckdb' AS fever (READ_ONLY)");
    const tables = await conn.query("SELECT table_name FROM information_schema.tables WHERE table_catalog = 'fever' AND table_schema = 'main'");
    for (const row of tables.toArray()) {
      const name = String(row.table_name).replaceAll('"', '""');
      await conn.query(`CREATE OR REPLACE VIEW "${name}" AS SELECT * FROM fever.main."${name}"`);
      await conn.query(`CREATE OR REPLACE VIEW "lab_sample_${name}" AS SELECT * FROM fever.main."${name}" ORDER BY ALL LIMIT 40`);
    }
  })().catch(error => { fever = undefined; throw error; });
  return fever;
}

export async function editorQuery(sql: string, limit: number | null = 201) {
  await loadFever();
  const conn = await getConnection();
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error('Invalid output limit');
  const table = await conn.query(`SELECT * FROM (${sql.trim().replace(/;+\s*$/, '')}) AS editor_result${limit === null ? '' : ` LIMIT ${limit}`}`);
  const fields = table.schema.fields;
  return { columns: fields.map(field => field.name), rows: table.toArray().map(row => {
    const record = row.toJSON();
    for (const field of fields) {
      const value = record[field.name];
      if (value != null && /^Decimal/.test(field.type.toString())) {
        record[field.name] = decimalText(String(value), (field.type as unknown as {scale: number}).scale);
      }
      if (value !== null && /^(Timestamp|Date)/.test(field.type.toString())) {
        const date = new Date(Number(value));
        if (!Number.isNaN(date.valueOf())) record[field.name] = date.toISOString();
      }
    }
    return record;
  }) };
}

export async function feverSchema() {
  await loadFever();
  return editorQuery("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_catalog = 'fever' ORDER BY table_name, ordinal_position");
}

export async function executeWindow(sql: string): Promise<Map<number, number>> {
  const conn = await getConnection();
  const table = await conn.query(sql);
  return new Map(table.toArray().map(row => [Number(row.id), Number(row.window_sum)]));
}
