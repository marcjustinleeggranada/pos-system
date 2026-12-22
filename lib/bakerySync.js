// Copies the Love, Nam bakery's sales into this app's database, as its own store.
//
// The bakery keeps its shop data in a separate database, as one JSON document. That
// database exposes a read-only view, validation_sales, with only these fields:
// products (id, name, basePrice, available) and orders (status, createdAt,
// paymentMethod, total, items with productId, name, qty, price). Customer details are
// not in the view, so they never reach this app.
//
// BAKERY_DATABASE_URL points at a login with SELECT rights on that view only, and the
// connection is opened read-only, so nothing here can change the bakery's shop.
//
// Each sync:
//   - adds or updates one product row per bakery product (matched on external_ref)
//   - replaces every copied sale for the store (transactions with external_ref set)
//   - leaves sales rung up in this app for the store (external_ref null) untouched

const { Pool } = require('pg');
const pool = require('./db');

const BAKERY_STORE_ID = Number(process.env.BAKERY_STORE_ID || 3);
// Statuses that count as sales, matching the bakery seller page's Sales tab.
const SALE_STATUSES = ['approved', 'preparing', 'ready', 'delivering', 'completed'];
// A sync this soon after the last one is skipped, unless forced.
const MIN_SYNC_GAP_MS = 30 * 1000;

let bakeryPool = null;
let bakeryConnectionString = null;
let lastSyncAt = 0;
let runningSync = null;

function isBakeryStore(storeId) {
  return Number(storeId) === BAKERY_STORE_ID;
}

function makeBakeryPool(connectionString) {
  return new Pool({
    connectionString,
    ssl: connectionString.includes('localhost') ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
    max: 1,
    options: '-c default_transaction_read_only=on',
  });
}

function getBakeryPool() {
  if (bakeryPool) return bakeryPool;
  // Drop spaces and a stray full stop left at the end when the address is pasted.
  const connectionString = (process.env.BAKERY_DATABASE_URL || '').trim().replace(/[.\s]+$/, '');
  if (!connectionString) {
    throw new Error(
      "BAKERY_DATABASE_URL is not set, so Love, Nam's sales can't be copied in."
    );
  }
  bakeryConnectionString = connectionString;
  bakeryPool = makeBakeryPool(connectionString);
  return bakeryPool;
}

// Supabase runs its connection poolers on two host families, aws-0-<region> and
// aws-1-<region>, and a project is served by only one of them. The wrong one answers
// "tenant/user ... not found". This returns the address with the other family, or null.
function otherPoolerAddress(connectionString) {
  const match = connectionString.match(/@aws-([01])-([a-z0-9-]+)\.pooler\.supabase\.com/);
  if (!match) return null;
  const other = match[1] === '0' ? '1' : '0';
  return connectionString.replace(
    `@aws-${match[1]}-${match[2]}.pooler.supabase.com`,
    `@aws-${other}-${match[2]}.pooler.supabase.com`
  );
}

async function readBakeryDocument() {
  try {
    const result = await getBakeryPool().query('SELECT doc FROM validation_sales');
    return result.rows[0]?.doc || null;
  } catch (err) {
    const alternative = /tenant\/user .* not found/i.test(err.message || '')
      ? otherPoolerAddress(bakeryConnectionString || '')
      : null;
    if (!alternative) throw err;

    console.warn('Love, Nam: pooler host did not know the project, trying the other host family.');
    const oldPool = bakeryPool;
    bakeryPool = makeBakeryPool(alternative);
    bakeryConnectionString = alternative;
    oldPool?.end().catch(() => {});
    const result = await bakeryPool.query('SELECT doc FROM validation_sales');
    return result.rows[0]?.doc || null;
  }
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

// The bakery's product ids are short text keys such as "brownies"; older data may use numbers.
function toRef(value) {
  if (value === null || value === undefined) return null;
  const ref = String(value).trim();
  return ref && ref.length <= 64 ? ref : null;
}

function toPositiveInt(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function upsertProduct(client, storeId, { ref, name, price, active }) {
  const result = await client.query(
    `INSERT INTO products (store_id, name, category, subcategory, price, cost, stock_quantity, is_active, external_ref)
     VALUES ($1, $2, 'individual', 'bakery', $3, NULL, 0, $4, $5)
     ON CONFLICT (store_id, external_ref)
     DO UPDATE SET name = EXCLUDED.name, price = EXCLUDED.price,
                   is_active = EXCLUDED.is_active, updated_at = NOW()
     RETURNING id`,
    [storeId, name, price, active, ref]
  );
  return result.rows[0].id;
}

async function copyDocument(storeId, doc) {
  const products = Array.isArray(doc?.products) ? doc.products : [];
  const orders = (Array.isArray(doc?.orders) ? doc.orders : []).filter(
    (o) => SALE_STATUSES.includes(o.status) && o.createdAt
  );

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userResult = await client.query(
      `SELECT id FROM users WHERE store_id = $1
       ORDER BY (role = 'owner') DESC, id ASC LIMIT 1`,
      [storeId]
    );
    const userId = userResult.rows[0]?.id;
    if (!userId) {
      throw new Error("Love, Nam has no login in the POS web app yet, so its sales can't be copied in.");
    }

    const productIdByRef = new Map();
    for (const p of products) {
      const ref = toRef(p.id);
      if (!ref || !p.name) continue;
      const id = await upsertProduct(client, storeId, {
        ref,
        name: String(p.name),
        price: round2(p.basePrice || 0),
        active: p.available !== false,
      });
      productIdByRef.set(ref, id);
    }

    await client.query(
      `DELETE FROM transaction_items
       WHERE transaction_id IN (
         SELECT id FROM transactions WHERE store_id = $1 AND external_ref IS NOT NULL
       )`,
      [storeId]
    );
    await client.query(
      'DELETE FROM transactions WHERE store_id = $1 AND external_ref IS NOT NULL',
      [storeId]
    );

    let copiedSales = 0;
    let skippedItems = 0;
    for (const order of orders) {
      const createdAt = new Date(order.createdAt);
      if (Number.isNaN(createdAt.getTime())) continue;

      const items = [];
      for (const item of Array.isArray(order.items) ? order.items : []) {
        const ref = toRef(item.productId);
        const qty = toPositiveInt(item.qty);
        if (!ref || !qty) {
          skippedItems += 1;
          continue;
        }
        let productId = productIdByRef.get(ref);
        if (!productId) {
          // Sold before but no longer on the bakery's product list.
          productId = await upsertProduct(client, storeId, {
            ref,
            name: String(item.name || `Product ${ref}`),
            price: 0,
            active: false,
          });
          productIdByRef.set(ref, productId);
        }
        // The bakery stores each line's price as the line total.
        const subtotal = round2(item.price || 0);
        items.push({ productId, qty, subtotal, unitPrice: round2(subtotal / qty) });
      }

      const total = round2(
        order.total != null ? order.total : items.reduce((s, i) => s + i.subtotal, 0)
      );
      const tx = await client.query(
        `INSERT INTO transactions (store_id, user_id, total_amount, payment_method, status, created_at, external_ref)
         VALUES ($1, $2, $3, $4, 'completed', $5, $6)
         RETURNING id`,
        [
          storeId,
          userId,
          total,
          String(order.paymentMethod || 'unknown').toLowerCase().slice(0, 50),
          createdAt.toISOString(),
          String(order.createdAt).slice(0, 64),
        ]
      );
      const transactionId = tx.rows[0].id;
      for (const i of items) {
        await client.query(
          `INSERT INTO transaction_items (store_id, transaction_id, product_id, quantity, unit_price, subtotal)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [storeId, transactionId, i.productId, i.qty, i.unitPrice, i.subtotal]
        );
      }
      copiedSales += 1;
    }

    await client.query('COMMIT');
    return { copiedProducts: productIdByRef.size, copiedSales, skippedItems };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Copies Love, Nam's latest sales in when storeId is the bakery store.
 * Does nothing for other stores. Throws if the copy fails.
 */
async function syncBakeryStore(storeId, { force = false } = {}) {
  if (!isBakeryStore(storeId)) return null;
  if (!force && Date.now() - lastSyncAt < MIN_SYNC_GAP_MS) return null;
  if (runningSync) return runningSync;

  runningSync = (async () => {
    const doc = await readBakeryDocument();
    const summary = await copyDocument(BAKERY_STORE_ID, doc);
    lastSyncAt = Date.now();
    return summary;
  })();

  try {
    return await runningSync;
  } finally {
    runningSync = null;
  }
}

/** Same as syncBakeryStore, but logs a failure and carries on with the last copy. */
async function syncBakeryStoreQuietly(storeId) {
  try {
    return await syncBakeryStore(storeId);
  } catch (err) {
    console.error('Love, Nam sales copy failed:', err.message);
    return null;
  }
}

module.exports = {
  BAKERY_STORE_ID,
  isBakeryStore,
  syncBakeryStore,
  syncBakeryStoreQuietly,
};
