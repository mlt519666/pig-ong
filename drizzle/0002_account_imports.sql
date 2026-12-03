ALTER TABLE accounts ADD COLUMN password_origin TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE account_recovery ADD COLUMN answer_origin TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE account_imports (
  origin TEXT NOT NULL,
  legacy_handle TEXT NOT NULL,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  PRIMARY KEY (origin, legacy_handle)
);
