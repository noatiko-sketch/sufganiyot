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
  const original = (await api.state(first)).me.id;
  for (const name of ['דנה בדיקה', 'דנהבדיקה', ' דנה   בדיקה ', 'דנה\tבדיקה', 'דנה\u00a0בדיקה', 'דנה\u2003בדיקה']) {
    await assert.rejects(api.register(second, name), taken);
  }
  await api.register(second, 'שם אחר');
  await assert.rejects(api.rename(second, 'דנה  בדיקה'), taken);
  assert.equal((await api.state(second)).me.name, 'שם אחר');
  await api.rename(first, 'דנה   בדיקה');
  await api.register(first, 'דנה   בדיקה');
  assert.equal((await api.state(first)).me.id, original);
  await api.rename(first, 'דנה חדשה');
  const third = crypto.randomUUID();
  await api.register(third, 'דנהבדיקה');
  const attempts = await Promise.allSettled(Array.from({ length: 12 }, (_, i) =>
    api.register(crypto.randomUUID(), 'בדיקת' + ' '.repeat(i) + 'מרוץ')));
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1);
  assert.ok(attempts.filter(item => item.status === 'rejected').every(item => taken(item.reason)));
  console.log('PASS unique names, Unicode whitespace, rename, idempotent registration and 12 simultaneous registrations');
} finally {
  await new Promise(resolve => server.close(resolve));
}
