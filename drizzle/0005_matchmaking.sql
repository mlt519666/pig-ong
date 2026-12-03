CREATE TABLE matchmaking (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  mode TEXT NOT NULL,
  kind TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  room_id TEXT REFERENCES rooms(id)
);
--> statement-breakpoint
CREATE INDEX matchmaking_pool ON matchmaking(mode, kind, room_id, joined_at);
--> statement-breakpoint
CREATE INDEX payouts_account ON payouts(account_id);
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN kind TEXT NOT NULL DEFAULT 'friends';
