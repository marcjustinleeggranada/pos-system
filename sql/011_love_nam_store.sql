-- Migration 011: Love, Nam as store 3, with its products and sales copied in from its own shop.
--
-- external_ref holds the bakery's own id for a copied row (product id, or the order's
-- createdAt time). Rows made in this app keep external_ref NULL, so a sync never touches them.

ALTER TABLE products ADD COLUMN IF NOT EXISTS external_ref VARCHAR(64);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS external_ref VARCHAR(64);

ALTER TABLE products
  ADD CONSTRAINT products_store_external_ref_key UNIQUE (store_id, external_ref);

CREATE INDEX IF NOT EXISTS transactions_store_external_ref_idx
  ON transactions (store_id, external_ref)
  WHERE external_ref IS NOT NULL;

INSERT INTO stores (id, name) VALUES (3, 'Love, Nam')
ON CONFLICT (id) DO NOTHING;

-- Owner login. The password is set by the owner afterwards; until then this hash is of a
-- random value nobody knows, so the login can't be used.
INSERT INTO users (store_id, email, password_hash, role)
VALUES (
  3,
  'owner@lovenam.com',
  extensions.crypt(encode(extensions.gen_random_bytes(32), 'hex'), extensions.gen_salt('bf', 12)),
  'owner'
)
ON CONFLICT (email) DO NOTHING;
