-- Scan counts. No photos, no names, no real internet addresses.
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,               -- random ID the app makes for each phone
  used INTEGER NOT NULL DEFAULT 0,   -- scans done so far
  credits INTEGER NOT NULL DEFAULT 0,-- paid scans left (for the sale pass, later)
  created TEXT
);
CREATE TABLE IF NOT EXISTS ip_days (
  ip TEXT NOT NULL,                  -- scrambled (hashed) internet address
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip, day)
);
CREATE TABLE IF NOT EXISTS days (
  day TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0   -- scans by everyone that day
);
CREATE TABLE IF NOT EXISTS purchases (
  token TEXT PRIMARY KEY,            -- Google Play purchase token (each purchase counts once)
  device TEXT NOT NULL,              -- the phone that got the scans
  product TEXT NOT NULL,
  scans INTEGER NOT NULL,
  order_id TEXT,
  test INTEGER NOT NULL DEFAULT 0,   -- 1 = a Google test purchase (no real money)
  created TEXT
);
