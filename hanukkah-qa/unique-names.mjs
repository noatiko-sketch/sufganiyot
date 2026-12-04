import assert from 'node:assert/strict';
import { createApi } from '../api.js';
import { createServer } from '../dev/server.mjs';

const server = createServer({ dbPath: ':memory:' });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const api = createApi({ rpcBase: `http://127.0.0.1:${server.address().port}/api` });
const first = crypto.randomUUID();
const second = crypto.randomUUID();
const taken = error => error.code === 'name_taken';
try {
  await api.register(first, 'דנה בדיקה');
  const group = await api.createGroup(first, 'קבוצה', crypto.randomUUID());
  const original = (await api.state(first)).me.id;
  for (const name of ['דנה בדיקה', 'דנהבדיקה', ' דנה   בדיקה ', 'דנה\tבדיקה', 'דנה\u00a0בדיקה', 'דנה\u2003בדיקה']) {
    await assert.rejects(api.enter(second, group, name, 3), taken);
  }
  await api.enter(second, group, 'שם אחר', 15);
  assert.equal((await api.state(second)).me.icon, 15);
  await assert.rejects(api.rename(second, 'דנה  בדיקה'), taken);
  // The same name is allowed outside the group, but cannot then join it.
  const outsider = crypto.randomUUID();
  await api.register(outsider, 'דנה בדיקה');
  await assert.rejects(api.joinGroup(outsider, group), taken);
  assert.deepEqual((await api.inviteInfo(group)).members.map(member => member.name).sort(), ['דנה בדיקה', 'שם אחר'].sort());
  // A browser that forgot its user continues as an existing member, limited to opened groups.
  const hidden = await api.createGroup(first, 'פרטית', crypto.randomUUID());
  const forgotten = crypto.randomUUID();
  await api.claim(forgotten, group, original);
  const view = await api.state(forgotten, hidden);
  assert.equal(view.me.id, original);
  assert.deepEqual(view.groups.map(item => item.id), [group]);
  assert.equal(view.board.length, 0);
  await assert.rejects(api.deleteGroup(forgotten, hidden), error => error.code === 'group_owner_required');
  await assert.rejects(api.claim(crypto.randomUUID(), group, (await api.state(outsider)).me.id), error => error.code === 'member_not_found');
  const attempts = await Promise.allSettled(Array.from({ length: 12 }, (_, i) =>
    api.enter(crypto.randomUUID(), group, 'בדיקת' + ' '.repeat(i) + 'מרוץ', i)));
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1);
  assert.ok(attempts.filter(item => item.status === 'rejected').every(item => taken(item.reason)));
  // A different name in every group; renaming in one leaves the others alone.
  const guest = crypto.randomUUID();
  await api.register(guest, 'יעל');
  const home = await api.createGroup(guest, 'בית', crypto.randomUUID());
  await api.joinAs(guest, group, 'יעלי');
  assert.equal((await api.state(guest, group)).me.name, 'יעלי');
  assert.equal((await api.state(guest, home)).me.name, 'יעל');
  await api.renameInGroup(guest, home, 'אמא');
  assert.equal((await api.state(guest, group)).me.name, 'יעלי');
  assert.ok((await api.inviteInfo(home)).members.some(member => member.name === 'אמא'));
  assert.ok((await api.state(first, group)).board.some(member => member.name === 'יעלי'));
  await assert.rejects(api.renameInGroup(guest, group, 'שם  אחר'), taken);
  await assert.rejects(api.renameInGroup(guest, hidden, 'זר'), error => error.code === 'removed_from_group');
  const competition = await api.groups(guest);
  assert.ok(competition.every(item => !('id' in item)), 'group ids are invitation secrets');
  assert.equal(competition.find(item => item.name === 'בית').mine, true);
  assert.equal(competition.find(item => item.name === 'פרטית').mine, false);
  await api.setCounts(guest, 40, 2);
  assert.deepEqual((await api.groups(first)).slice(0, 2).map(item => item.donuts + item.latkes), [42, 42]);
  await assert.rejects(api.groups(crypto.randomUUID()), error => error.code === 'player_not_found');
  console.log('PASS groups competition');
  console.log('PASS a separate name in every group');
  console.log('PASS names unique inside a group, icons, continuing as an existing member');
} finally {
  await new Promise(resolve => server.close(resolve));
}
