const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;
const isLocal = connectionString?.includes('localhost');

const pool = new Pool({
  connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
  // Vercel runs many short-lived copies of each function, so each copy keeps a small pool.
  max: process.env.VERCEL ? 3 : 10,
});

module.exports = pool;
