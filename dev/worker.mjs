const uuidPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const safePhoto = /^data:image\/(jpeg|png|webp);base64,[a-z\d+/]+={0,2}$/i;
const maxCount = Number.MAX_SAFE_INTEGER;

class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function identifier(value, invalid = 'invalid_request') {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new GameError(invalid);
  return value.toLowerCase();
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || [...name].length > 64) throw new GameError('invalid_name');
  return name;
}

function validCountEdit(value) {
  return value === null || (Number.isSafeInteger(value) && value >= 0);
}

async function tokenHash(token) {
  const id = identifier(token, 'missing_token');
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function readParameters(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new GameError('invalid_request', 415);
  }
  if (!request.body) throw new GameError('invalid_request');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 300000) {
        await reader.cancel();
        throw new GameError('request_too_large', 413);
      }
      body += decoder.decode(value, { stream: true });
    }
    const params = JSON.parse(body + decoder.decode());
    if (!params || Array.isArray(params) || typeof params !== 'object') throw new GameError('invalid_request');
    return params;
  } catch (error) {
    if (error instanceof GameError) throw error;
    throw new GameError('invalid_request');
  } finally {
    reader.releaseLock();
  }
}

const playerSelect = 'SELECT id, name, donuts, latkes FROM players WHERE token_hash = ?';

const gameMethods = {
  async game_invite_info(db, params) {
    const id = identifier(params.p_group, 'group_not_found');
    const group = await db.prepare('SELECT id, name FROM groups WHERE id = ?').bind(id).first();
    if (!group) throw new GameError('group_not_found', 404);
    return group;
  },

  async game_register(db, hash, params) {
    await db.prepare(`
      INSERT INTO players (id, token_hash, name, name_key) VALUES (?, ?, ?, ?)
      ON CONFLICT(token_hash) DO NOTHING
    `).bind(crypto.randomUUID(), hash, cleanName(params.p_name), cleanName(params.p_name).replace(/\s/g, '')).run();
    return null;
  },

  async game_state(db, hash, params, includeImages = true) {
    const groupId = params.p_group == null ? null : identifier(params.p_group, 'group_not_found');
    const imageField = includeImages ? 'g.image, ' : '';
    const [profile, teams, ranking] = await db.batch([
      db.prepare(playerSelect).bind(hash),
      db.prepare(`
        SELECT g.id, g.name, ${imageField}g.owner_id = p.id AS owner
        FROM players AS p
        JOIN members AS m ON m.player_id = p.id AND m.removed = 0
        JOIN groups AS g ON g.id = m.group_id
        WHERE p.token_hash = ?
        ORDER BY g.name, g.id
      `).bind(hash),
      db.prepare(`
        SELECT p.id, p.name, p.donuts, p.latkes
        FROM members AS m JOIN players AS p ON p.id = m.player_id
        WHERE m.group_id = ? AND m.removed = 0 AND EXISTS (
          SELECT 1 FROM members AS access
          JOIN players AS caller ON caller.id = access.player_id
          WHERE caller.token_hash = ? AND access.group_id = m.group_id AND access.removed = 0
        )
        ORDER BY (p.donuts + p.latkes) DESC, p.name, p.id
      `).bind(groupId, hash),
    ]);
    const me = profile.results[0];
    if (!me) throw new GameError('player_not_found', 401);
    return {
      me,
      groups: teams.results.map(team => ({ ...team, owner: Boolean(team.owner) })),
      board: ranking.results,
    };
  },

  async game_poll(db, hash, params) {
    return gameMethods.game_state(db, hash, params, false);
  },

  async game_rename(db, player, params) {
    await db.prepare('UPDATE players SET name = ?, name_key = ? WHERE id = ?')
      .bind(cleanName(params.p_name), cleanName(params.p_name).replace(/\s/g, ''), player.id).run();
    return null;
  },

  async game_set_counts(db, player, params) {
    const { p_donuts: donuts, p_latkes: latkes } = params;
    if ((donuts === null && latkes === null) || !validCountEdit(donuts) || !validCountEdit(latkes)) {
      throw new GameError('invalid_count');
    }
    const totals = await db.prepare(`
      UPDATE players
      SET donuts = coalesce(?, donuts), latkes = coalesce(?, latkes)
      WHERE id = ? AND coalesce(?, donuts) <= ? - coalesce(?, latkes)
      RETURNING donuts, latkes
    `).bind(donuts, latkes, player.id, donuts, maxCount, latkes).first();
    if (!totals) throw new GameError('invalid_count');
    return totals;
  },

  async game_increment(db, player, params) {
    const food = params.p_food;
    const action = identifier(params.p_action, 'invalid_increment');
    if (food !== 'donuts' && food !== 'latkes') throw new GameError('invalid_increment');
    const [, totals] = await db.batch([
      db.prepare(`
        INSERT INTO actions (player_id, id, food)
        SELECT id, ?, ? FROM players WHERE id = ? AND donuts + latkes < ?
        ON CONFLICT(player_id, id) DO NOTHING
      `).bind(action, food, player.id, maxCount),
      db.prepare(`
        SELECT donuts, latkes,
          EXISTS (SELECT 1 FROM actions WHERE player_id = players.id AND actions.id = ?) AS accepted
        FROM players WHERE id = ?
      `).bind(action, player.id),
    ]);
    const { donuts, latkes, accepted } = totals.results[0];
    if (!accepted) throw new GameError('invalid_count');
    return { donuts, latkes };
  },

  async game_create_group(db, player, params) {
    const id = params.p_group === undefined ? crypto.randomUUID() : identifier(params.p_group);
    const [, , owned] = await db.batch([
      db.prepare(`
        INSERT INTO groups (id, owner_id, name) VALUES (?, ?, ?)
        ON CONFLICT(id) DO NOTHING
      `).bind(id, player.id, cleanName(params.p_name)),
      db.prepare(`
        INSERT INTO members (group_id, player_id)
        SELECT id, owner_id FROM groups WHERE id = ? AND owner_id = ?
        ON CONFLICT(group_id, player_id) DO NOTHING
      `).bind(id, player.id),
      db.prepare('SELECT id FROM groups WHERE id = ? AND owner_id = ?').bind(id, player.id),
    ]);
    if (!owned.results[0]) throw new GameError('group_id_conflict', 409);
    return id;
  },

  async game_join_group(db, player, params) {
    const groupId = identifier(params.p_group, 'group_not_found');
    const [, membership] = await db.batch([
      db.prepare(`
        INSERT INTO members (group_id, player_id)
        SELECT id, ? FROM groups WHERE id = ?
        ON CONFLICT(group_id, player_id) DO NOTHING
      `).bind(player.id, groupId),
      db.prepare('SELECT removed FROM members WHERE group_id = ? AND player_id = ?')
        .bind(groupId, player.id),
    ]);
    const member = membership.results[0];
    if (!member) throw new GameError('group_not_found', 404);
    if (member.removed) throw new GameError('removed_from_group', 403);
    return null;
  },

  async game_update_group(db, player, params) {
    const groupId = identifier(params.p_group, 'group_not_found');
    const image = params.p_image === '' || params.p_image == null ? null : params.p_image;
    if (image !== null && (typeof image !== 'string' || image.length > 270000 || !safePhoto.test(image))) {
      throw new GameError('invalid_image');
    }
    const updated = await db.prepare('UPDATE groups SET name = ?, image = ? WHERE id = ? AND owner_id = ? RETURNING id')
      .bind(cleanName(params.p_name), image, groupId, player.id).first();
    if (!updated) throw new GameError('group_owner_required', 403);
    return null;
  },

  async game_delete_group(db, player, params) {
    const id = identifier(params.p_group, 'group_not_found');
    const [, deleted, remaining] = await db.batch([
      db.prepare('DELETE FROM members WHERE group_id IN (SELECT id FROM groups WHERE id = ? AND owner_id = ?)')
        .bind(id, player.id),
      db.prepare('DELETE FROM groups WHERE id = ? AND owner_id = ? RETURNING id').bind(id, player.id),
      db.prepare('SELECT id FROM groups WHERE id = ?').bind(id),
    ]);
    if (!deleted.results[0] && remaining.results[0]) throw new GameError('group_owner_required', 403);
    return null;
  },

  async game_remove_member(db, player, params) {
    const groupId = identifier(params.p_group, 'group_not_found');
    const memberId = identifier(params.p_member);
    const owner = await db.prepare('SELECT owner_id FROM groups WHERE id = ?').bind(groupId).first();
    if (owner?.owner_id !== player.id) throw new GameError('group_owner_required', 403);
    if (player.id === memberId) throw new GameError('cannot_remove_owner');
    await db.prepare('UPDATE members SET removed = 1 WHERE group_id = ? AND player_id = ?')
      .bind(groupId, memberId).run();
    return null;
  },
};

export async function handleApi(request, env) {
  const method = new URL(request.url).pathname.split('/').pop();
  const reply = (data, status = 200) => Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
  if (!Object.hasOwn(gameMethods, method)) return reply({ message: 'method_not_found' }, 404);
  if (request.method !== 'POST') return reply({ message: 'method_not_allowed' }, 405);
  try {
    const params = await readParameters(request);
    const { DB: db } = env;
    if (method === 'game_invite_info') return reply(await gameMethods[method](db, params));
    const hash = await tokenHash(params.p_token);
    if (method === 'game_register' || method === 'game_state' || method === 'game_poll') {
      return reply(await gameMethods[method](db, hash, params));
    }
    const player = await db.prepare(playerSelect).bind(hash).first();
    if (!player) throw new GameError('player_not_found', 401);
    return reply(await gameMethods[method](db, player, params));
  } catch (error) {
    if (String(error.message).includes('UNIQUE constraint failed: players.name_key')) {
      return reply({ message: 'name_taken' }, 409);
    }
    if (error instanceof GameError) return reply({ message: error.message }, error.status);
    console.error('Game database operation failed', method);
    return reply({ message: 'internal_error' }, 500);
  }
}
