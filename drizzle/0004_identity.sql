ALTER TABLE accounts ADD COLUMN phone TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX accounts_verified_phone ON accounts(phone) WHERE phone IS NOT NULL;
--> statement-breakpoint
CREATE TABLE wechat_identities (
  app_id TEXT NOT NULL,
  open_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  PRIMARY KEY (app_id, open_id),
  UNIQUE (app_id, account_id)
);
--> statement-breakpoint
CREATE TABLE sms_challenges (
  phone TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (phone, purpose)
);
