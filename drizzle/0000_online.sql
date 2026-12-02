CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  shape TEXT NOT NULL,
  feed INTEGER NOT NULL DEFAULT 2,
  rings INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE auth_limits (
  bucket TEXT PRIMARY KEY,
  slot INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE friendships (
  requester TEXT NOT NULL REFERENCES accounts(id),
  recipient TEXT NOT NULL REFERENCES accounts(id),
  accepted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (requester, recipient),
  CHECK (requester <> recipient)
);
--> statement-breakpoint
CREATE UNIQUE INDEX friendships_pair ON friendships(min(requester, recipient), max(requester, recipient));
--> statement-breakpoint
CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  host TEXT NOT NULL REFERENCES accounts(id),
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  created_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  state TEXT
);
--> statement-breakpoint
CREATE TABLE room_members (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  joined_at INTEGER NOT NULL,
  team INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, account_id)
);
--> statement-breakpoint
CREATE INDEX room_members_account ON room_members(account_id, joined_at);
--> statement-breakpoint
CREATE TABLE room_invites (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  team INTEGER NOT NULL,
  PRIMARY KEY (room_id, account_id)
);
--> statement-breakpoint
CREATE INDEX room_invites_account ON room_invites(account_id);
--> statement-breakpoint
CREATE TABLE payouts (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  feed INTEGER NOT NULL,
  rings INTEGER NOT NULL,
  PRIMARY KEY (room_id, account_id)
);
--> statement-breakpoint
CREATE TRIGGER apply_payout AFTER INSERT ON payouts
BEGIN
  UPDATE accounts SET feed = feed + NEW.feed, rings = rings + NEW.rings WHERE id = NEW.account_id;
END;
