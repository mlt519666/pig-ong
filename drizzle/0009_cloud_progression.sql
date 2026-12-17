ALTER TABLE accounts ADD COLUMN stamina_level INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE accounts ADD COLUMN mass_level INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE accounts ADD COLUMN balance INTEGER NOT NULL DEFAULT 100;
--> statement-breakpoint
ALTER TABLE accounts ADD COLUMN wear_cents INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE accounts ADD COLUMN daily_claim_day INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE accounts SET stamina_level = min(8, max(1, pig_level)), mass_level = min(8, max(1, pig_level)) WHERE pig_level > 1 AND stamina_level = 1 AND mass_level = 1;
--> statement-breakpoint
CREATE TABLE feed_ledger (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX feed_ledger_account ON feed_ledger(account_id, created_at);
