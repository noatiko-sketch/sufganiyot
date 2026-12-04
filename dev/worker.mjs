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

const playerSelect = `SELECT id, name, icon, donuts, latkes FROM players WHERE id = coalesce(
  (SELECT id FROM players WHERE token_hash = ?1),
  (SELECT player_id FROM devices WHERE token_hash = ?1 LIMIT 1))`;

// The original browser sees all of its groups; an added browser only the ones it opened by link.
const access = (group) => `(EXISTS (SELECT 1 FROM players WHERE token_hash = ?1)
  OR EXISTS (SELECT 1 FROM devices WHERE token_hash = ?1 AND group_id = ${group}))`;

const stripped = (name) => name.replace(/\s/g, '');

async function nameInGroup(db, group, name, except) {
  return Boolean(await db.prepare(`
    SELECT 1 FROM members AS m JOIN players AS p ON p.id = m.player_id
    WHERE m.group_id = ? AND m.removed = 0 AND p.id IS NOT ? AND coalesce(m.name_key, p.name_key) = ?
  `).bind(group, except, stripped(name)).first());
}

function validIcon(value) {
  if (!Number.isInteger(value) || value < 0 || value > 23) throw new GameError('invalid_icon');
  return value;
}

async function grantDevice(db, hash, group) {
  await db.prepare(`
    INSERT INTO devices (token_hash, group_id, player_id)
    SELECT token_hash, ?, player_id FROM devices WHERE token_hash = ? LIMIT 1
    ON CONFLICT(token_hash, group_id) DO NOTHING
  `).bind(group, hash).run();
}

async function requireAccess(db, player, group) {
  const allowed = await db.prepare(`SELECT ${access('?2')} AS ok`).bind(player.hash, group).first();
  if (!allowed.ok) throw new GameError('group_owner_required', 403);
}

const gameMethods = {
  async game_invite_info(db, params) {
    const id = identifier(params.p_group, 'group_not_found');
    const group = await db.prepare('SELECT id, name FROM groups WHERE id = ?').bind(id).first();
    if (!group) throw new GameError('group_not_found', 404);
    const members = await db.prepare(`
      SELECT p.id, coalesce(m.name, p.name) AS name, p.icon
      FROM members AS m JOIN players AS p ON p.id = m.player_id
      WHERE m.group_id = ? AND m.removed = 0 ORDER BY 2, p.id
    `).bind(id).all();
    return { ...group, members: members.results };
  },

  async game_register(db, hash, params) {
    await db.prepare(`
      INSERT INTO players (id, token_hash, name, name_key) VALUES (?, ?, ?, ?)
      ON CONFLICT(token_hash) DO NOTHING
    `).bind(crypto.randomUUID(), hash, cleanName(params.p_name), cleanName(params.p_name).replace(/\s/g, '')).run();
    return null;
  },

  async game_enter(db, hash, params) {
    const group = identifier(params.p_group, 'group_not_found');
    const name = cleanName(params.p_name);
    const icon = validIcon(params.p_icon);
    if (!await db.prepare('SELECT 1 FROM groups WHERE id = ?').bind(group).first()) {
      throw new GameError('group_not_found', 404);
    }
    const player = await db.prepare(playerSelect).bind(hash).first();
    if (await nameInGroup(db, group, name, player?.id ?? null)) throw new GameError('name_taken', 409);
    await gameMethods.game_register(db, hash, params);
    const created = await db.prepare(playerSelect).bind(hash).first();
    await gameMethods.game_set_icon(db, created, { p_icon: icon });
    return gameMethods.game_join_as(db, { ...created, hash }, params);
  },

  async game_claim(db, hash, params) {
    const group = identifier(params.p_group, 'group_not_found');
    const member = identifier(params.p_member);
    if (await db.prepare('SELECT 1 FROM players WHERE token_hash = ?').bind(hash).first()
      || await db.prepare('SELECT 1 FROM devices WHERE token_hash = ? AND player_id <> ?').bind(hash, member).first()) {
      throw new GameError('invalid_claim');
    }
    if (!await db.prepare('SELECT 1 FROM members WHERE group_id = ? AND player_id = ? AND removed = 0')
      .bind(group, member).first()) throw new GameError('member_not_found', 404);
    await db.prepare(`INSERT INTO devices (token_hash, group_id, player_id) VALUES (?, ?, ?)
      ON CONFLICT(token_hash, group_id) DO NOTHING`).bind(hash, group, member).run();
    return null;
  },

  async game_groups(db, player) {
    const { results } = await db.prepare(`
      SELECT g.id, g.name, g.image, sum(p.donuts) AS donuts, sum(p.latkes) AS latkes,
        max(p.id = ?2) AND ${access('g.id')} AS mine
      FROM groups AS g
      JOIN members AS m ON m.group_id = g.id AND m.removed = 0
      JOIN players AS p ON p.id = m.player_id
      GROUP BY g.id
      ORDER BY sum(p.donuts) + sum(p.latkes) DESC, g.name, g.id
    `).bind(player.hash, player.id).all();
    return results.map(({ id, ...group }) => ({
      ...group,
      icon: [...id].reduce((total, char) => (total * 31 + char.charCodeAt(0)) % 24, 0),
      mine: Boolean(group.mine)
    }));
  },

  async game_set_icon(db, player, params) {
    await db.prepare('UPDATE players SET icon = ? WHERE id = ?').bind(validIcon(params.p_icon), player.id).run();
    return null;
  },

  async game_state(db, hash, params, includeImages = true) {
    const groupId = params.p_group == null ? null : identifier(params.p_group, 'group_not_found');
    const imageField = includeImages ? 'g.image, ' : '';
    const [profile, teams, ranking] = await db.batch([
      db.prepare(playerSelect).bind(hash),
      db.prepare(`
        SELECT g.id, g.name, ${imageField}g.owner_id = p.id AS owner
        FROM (${playerSelect}) AS p
        JOIN members AS m ON m.player_id = p.id AND m.removed = 0
        JOIN groups AS g ON g.id = m.group_id
        WHERE ${access('g.id')}
        ORDER BY g.name, g.id
      `).bind(hash),
      db.prepare(`
        SELECT p.id, coalesce(m.name, p.name) AS name, p.icon, p.donuts, p.latkes
        FROM members AS m JOIN players AS p ON p.id = m.player_id
        WHERE m.group_id = ?2 AND m.removed = 0 AND ${access('?2')} AND EXISTS (
          SELECT 1 FROM members AS joined
          JOIN (${playerSelect}) AS caller ON caller.id = joined.player_id
          WHERE joined.group_id = m.group_id AND joined.removed = 0
        )
        ORDER BY (p.donuts + p.latkes) DESC, 2, p.id
      `).bind(hash, groupId),
    ]);
    const me = profile.results[0];
    if (!me) throw new GameError('player_not_found', 401);
    me.name = ranking.results.find(row => row.id === me.id)?.name ?? me.name;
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
    const name = cleanName(params.p_name);
    if (stripped(name) !== stripped(player.name)) {
      const teams = await db.prepare('SELECT group_id FROM members WHERE player_id = ? AND removed = 0').bind(player.id).all();
      for (const { group_id: group } of teams.results) {
        if (await nameInGroup(db, group, name, player.id)) throw new GameError('name_taken', 409);
      }
    }
    await db.batch([
      db.prepare('UPDATE players SET name = ?, name_key = ? WHERE id = ?').bind(name, stripped(name), player.id),
      db.prepare('UPDATE members SET name = ?, name_key = ? WHERE player_id = ?').bind(name, stripped(name), player.id),
    ]);
    return null;
  },

  async game_rename_in_group(db, player, params) {
    const group = identifier(params.p_group, 'group_not_found');
    const name = cleanName(params.p_name);
    const current = await db.prepare(`
      SELECT coalesce(m.name_key, p.name_key) AS key FROM members AS m JOIN players AS p ON p.id = m.player_id
      WHERE m.group_id = ?2 AND m.player_id = ?3 AND m.removed = 0 AND ${access('?2')}
    `).bind(player.hash, group, player.id).first();
    if (!current) throw new GameError('removed_from_group', 403);
    if (current.key !== stripped(name) && await nameInGroup(db, group, name, player.id)) {
      throw new GameError('name_taken', 409);
    }
    await db.batch([
      db.prepare('UPDATE members SET name = ?, name_key = ? WHERE group_id = ? AND player_id = ?')
        .bind(name, stripped(name), group, player.id),
      db.prepare('UPDATE players SET name = ?, name_key = ? WHERE id = ?').bind(name, stripped(name), player.id),
    ]);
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
        INSERT INTO members (group_id, player_id, name, name_key)
        SELECT g.id, p.id, p.name, p.name_key FROM groups AS g JOIN players AS p ON p.id = g.owner_id
        WHERE g.id = ? AND g.owner_id = ?
        ON CONFLICT(group_id, player_id) DO NOTHING
      `).bind(id, player.id),
      db.prepare('SELECT id FROM groups WHERE id = ? AND owner_id = ?').bind(id, player.id),
    ]);
    if (!owned.results[0]) throw new GameError('group_id_conflict', 409);
    await grantDevice(db, player.hash, id);
    return id;
  },

  async game_join_group(db, player, params) {
    return gameMethods.game_join_as(db, player, { ...params, p_name: null });
  },

  async game_join_as(db, player, params) {
    const groupId = identifier(params.p_group, 'group_not_found');
    const existing = await db.prepare('SELECT 1 FROM members WHERE group_id = ? AND player_id = ?')
      .bind(groupId, player.id).first();
    const current = await db.prepare('SELECT name FROM players WHERE id = ?').bind(player.id).first();
    const name = params.p_name == null ? current.name : cleanName(params.p_name);
    if (!existing && await nameInGroup(db, groupId, name, player.id)) throw new GameError('name_taken', 409);
    const [, membership] = await db.batch([
      db.prepare(`
        INSERT INTO members (group_id, player_id, name, name_key)
        SELECT id, ?, ?, ? FROM groups WHERE id = ?
        ON CONFLICT(group_id, player_id) DO NOTHING
      `).bind(player.id, name, stripped(name), groupId),
      db.prepare('SELECT removed FROM members WHERE group_id = ? AND player_id = ?')
        .bind(groupId, player.id),
    ]);
    const member = membership.results[0];
    if (!member) throw new GameError('group_not_found', 404);
    if (member.removed) throw new GameError('removed_from_group', 403);
    if (!existing) {
      await db.prepare('UPDATE players SET name = ?, name_key = ? WHERE id = ?').bind(name, stripped(name), player.id).run();
    }
    await grantDevice(db, player.hash, groupId);
    return null;
  },

  async game_update_group(db, player, params) {
    const groupId = identifier(params.p_group, 'group_not_found');
    const image = params.p_image === '' || params.p_image == null ? null : params.p_image;
    if (image !== null && (typeof image !== 'string' || image.length > 270000 || !safePhoto.test(image))) {
      throw new GameError('invalid_image');
    }
    await requireAccess(db, player, groupId);
    const updated = await db.prepare('UPDATE groups SET name = ?, image = ? WHERE id = ? AND owner_id = ? RETURNING id')
      .bind(cleanName(params.p_name), image, groupId, player.id).first();
    if (!updated) throw new GameError('group_owner_required', 403);
    return null;
  },

  async game_delete_group(db, player, params) {
    const id = identifier(params.p_group, 'group_not_found');
    if (await db.prepare('SELECT 1 FROM groups WHERE id = ?').bind(id).first()) await requireAccess(db, player, id);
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
    await requireAccess(db, player, groupId);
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
  // Usage events are stored only in Supabase; the local server accepts and drops them.
  if (method === 'game_track') return reply(null);
  if (!Object.hasOwn(gameMethods, method)) return reply({ message: 'method_not_found' }, 404);
  if (request.method !== 'POST') return reply({ message: 'method_not_allowed' }, 405);
  try {
    const params = await readParameters(request);
    const { DB: db } = env;
    if (method === 'game_invite_info') return reply(await gameMethods[method](db, params));
    const hash = await tokenHash(params.p_token);
    if (['game_register', 'game_enter', 'game_claim', 'game_state', 'game_poll'].includes(method)) {
      return reply(await gameMethods[method](db, hash, params));
    }
    const player = await db.prepare(playerSelect).bind(hash).first();
    if (!player) throw new GameError('player_not_found', 401);
    return reply(await gameMethods[method](db, { ...player, hash }, params));
  } catch (error) {
    if (String(error.message).includes('UNIQUE constraint failed: players.name_key')) {
      return reply({ message: 'name_taken' }, 409);
    }
    if (error instanceof GameError) return reply({ message: error.message }, error.status);
    console.error('Game database operation failed', method);
    return reply({ message: 'internal_error' }, 500);
  }
}
