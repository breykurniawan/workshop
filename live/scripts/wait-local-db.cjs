const { Client } = require('pg');
const { parse } = require('dotenv');
const { readFileSync } = require('node:fs');
const evolution = parse(readFileSync('../../evolution-api/.env'));

async function ready(connectionString, sql) {
  if (!connectionString) throw Error('Konfigurasi database kosong');
  const client = new Client({connectionString, connectionTimeoutMillis: 2000});
  try {
    await client.connect();
    await client.query(sql);
  } finally {
    await client.end();
  }
}

async function wait() {
  for (let attempt = 1; ; attempt++) {
    try {
      await ready(process.env.DATABASE_URL, 'SELECT 1 FROM wa_messages LIMIT 1');
      await ready(evolution.DATABASE_CONNECTION_URI, 'SELECT 1 FROM evolution_api."Message" LIMIT 1');
      return;
    } catch (err) {
      if (attempt >= 30 || !['ECONNREFUSED','57P03','ETIMEDOUT'].includes(err.code)) throw err;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}
wait().catch(err => {
  console.error('Database ERP atau Evolution belum siap:', err.code || 'periksa .env');
  process.exitCode = 1;
});
