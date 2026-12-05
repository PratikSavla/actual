BEGIN TRANSACTION;

ALTER TABLE accounts ADD COLUMN account_kind TEXT DEFAULT NULL;

CREATE TABLE IF NOT EXISTS securities (
  id TEXT PRIMARY KEY,
  symbol TEXT,
  name TEXT,
  exchange TEXT,
  quote_type TEXT,
  currency TEXT,
  provider TEXT,
  provider_symbol TEXT,
  tombstone INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS security_prices (
  id TEXT PRIMARY KEY,
  security_id TEXT,
  date INTEGER,
  close REAL,
  source TEXT,
  tombstone INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_security_prices_security_date
  ON security_prices (security_id, date);

ALTER TABLE transactions ADD COLUMN security_id TEXT DEFAULT NULL;
ALTER TABLE transactions ADD COLUMN investment_action TEXT DEFAULT NULL;
ALTER TABLE transactions ADD COLUMN units REAL DEFAULT NULL;
ALTER TABLE transactions ADD COLUMN unit_price REAL DEFAULT NULL;
ALTER TABLE transactions ADD COLUMN fee INTEGER DEFAULT NULL;

COMMIT;
