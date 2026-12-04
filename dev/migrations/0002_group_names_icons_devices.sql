DROP INDEX players_name_key_unique;
ALTER TABLE players ADD COLUMN icon INTEGER CHECK (icon BETWEEN 0 AND 23);
CREATE TABLE devices (
  token_hash TEXT NOT NULL,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id),
  PRIMARY KEY (token_hash, group_id)
);
