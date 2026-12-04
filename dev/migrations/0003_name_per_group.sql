ALTER TABLE members ADD COLUMN name TEXT;
ALTER TABLE members ADD COLUMN name_key TEXT;
UPDATE members SET
  name = (SELECT name FROM players WHERE players.id = members.player_id),
  name_key = (SELECT name_key FROM players WHERE players.id = members.player_id);
