CREATE TABLE room_rematches (
  previous_id TEXT PRIMARY KEY REFERENCES rooms(id),
  next_id TEXT NOT NULL UNIQUE REFERENCES rooms(id)
);
