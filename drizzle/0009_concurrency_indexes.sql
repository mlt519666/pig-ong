CREATE INDEX IF NOT EXISTS friendships_recipient ON friendships(recipient, accepted);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rooms_cup_leaderboard ON rooms(kind, status, mode, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS matchmaking_pool_live ON matchmaking(mode, kind, room_id, last_seen, joined_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
