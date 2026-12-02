CREATE TABLE account_recovery (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  question TEXT NOT NULL,
  salt TEXT NOT NULL,
  answer_hash TEXT NOT NULL,
  iterations INTEGER NOT NULL
);
