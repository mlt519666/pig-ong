ALTER TABLE accounts ADD COLUMN tutorial_seen INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE accounts ADD COLUMN gifts_received INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE daily_feed_gifts (
  sender TEXT NOT NULL REFERENCES accounts(id),
  recipient TEXT NOT NULL REFERENCES accounts(id),
  china_day INTEGER NOT NULL,
  PRIMARY KEY (sender, china_day),
  CHECK (sender <> recipient)
);
--> statement-breakpoint
CREATE TRIGGER apply_feed_gift AFTER INSERT ON daily_feed_gifts
BEGIN
  UPDATE accounts SET feed = feed + 1, gifts_received = gifts_received + 1 WHERE id = NEW.recipient;
END;
--> statement-breakpoint
CREATE INDEX rooms_leaderboard ON rooms(mode, status, id);
