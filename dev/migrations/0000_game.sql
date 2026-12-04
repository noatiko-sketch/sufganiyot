CREATE TABLE players (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 64),
  donuts INTEGER NOT NULL DEFAULT 0 CHECK (donuts >= 0),
  latkes INTEGER NOT NULL DEFAULT 0 CHECK (latkes >= 0)
);

CREATE TABLE groups (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES players(id),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 64),
  image TEXT CHECK (length(image) <= 270000)
);

CREATE TABLE members (
  group_id TEXT NOT NULL REFERENCES groups(id),
  player_id TEXT NOT NULL REFERENCES players(id),
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
  PRIMARY KEY (group_id, player_id)
);

CREATE INDEX members_by_player ON members (player_id, removed);

CREATE TABLE actions (
  player_id TEXT NOT NULL REFERENCES players(id),
  id TEXT NOT NULL,
  food TEXT NOT NULL CHECK (food IN ('donuts', 'latkes')),
  PRIMARY KEY (player_id, id)
);

CREATE TRIGGER tally_food_after_action
AFTER INSERT ON actions
FOR EACH ROW
BEGIN
  UPDATE players
  SET donuts = donuts + (NEW.food = 'donuts'),
      latkes = latkes + (NEW.food = 'latkes')
  WHERE id = NEW.player_id;
END;
