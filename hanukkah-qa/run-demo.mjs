import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createContext, SourceTextModule } from 'node:vm';

const root = process.cwd();
const app = pathToFileURL(root + '/');
const { createApi } = await import(new URL('api.js', app));
const { createServer } = await import(new URL('dev/server.mjs', app));

class Node {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = document;
    this.attributes = new Map();
    this.dataset = {};
    this.style = { setProperty: (name, value) => this.attributes.set(name, value) };
    this.handlers = new Map();
    this.children = [];
    this.parentElement = null;
    this.value = '';
    this.className = '';
    this.open = false;
    this.files = [];
    this.classList = {
      toggle: (name, on) => {
        const values = new Set(this.className.split(/\s+/).filter(Boolean));
        if (on ?? !values.has(name)) values.add(name); else values.delete(name);
        this.className = [...values].join(' ');
      }
    };
  }
  get textContent() { return (this.text ?? '') + this.children.map(node => node.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.text = String(value); }
  get isConnected() { return this === this.ownerDocument.body || !!this.parentElement?.isConnected; }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(name, callback) { this.handlers.set(name, callback); }
  dispatchEvent(event) { this.handlers.get(event.type)?.(event); }
  click() { this.focus(); this.dispatchEvent({ type: 'click', target: this, preventDefault() {} }); }
  escape() {
    let cancelled = false;
    this.dispatchEvent({ type: 'cancel', target: this, preventDefault() { cancelled = true; } });
    if (!cancelled) this.close();
  }
  submit() { this.handlers.get('submit')?.({ preventDefault() {} }); }
  showModal() { this.open = true; }
  close() { this.open = false; this.handlers.get('close')?.({}); }
  focus() { this.ownerDocument.activeElement = this; }
  select() { this.selected = true; }
  setSelectionRange() { this.selected = true; }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter(item => item !== this);
    this.parentElement = null;
  }
  append(...nodes) {
    for (const item of nodes) {
      const child = item instanceof Node ? item : this.ownerDocument.createTextNode(item);
      child.remove();
      child.parentElement = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.text = '';
    this.append(...nodes);
  }
  after(...nodes) { this.parentElement.append(...nodes); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll(selector) {
    return walk(this).filter(node => selector.includes('.') && !selector.startsWith('.')
      ? node.tagName === selector.split('.')[0].toUpperCase() && node.className.split(/\s+/).includes(selector.split('.')[1])
      : selector.startsWith('.')
      ? node.className.split(/\s+/).includes(selector.slice(1))
      : selector.startsWith('#')
        ? node.id === selector.slice(1)
        : node.tagName === selector.toUpperCase());
  }
}

function walk(node) { return node.children.flatMap(child => [child, ...walk(child)]); }
function el(node, tag, text) { return walk(node).find(item => item.tagName === tag && item.textContent === text); }
function ready(get, message) {
  return new Promise((resolve, reject) => {
    const end = Date.now() + 3000;
    async function check() {
      try {
        const result = await get();
        if (result) resolve(result);
        else if (Date.now() > end) reject(new Error(message));
        else setTimeout(check, 15);
      } catch (error) { reject(error); }
    }
    check();
  });
}

const artifacts = join(root, 'hanukkah-qa', 'runs');
await mkdir(artifacts, {recursive:true});
const run = process.env.QA_RUN || 'demo-' + Date.now();
const dbPath = join(artifacts, run + '.sqlite');
const manifestPath = join(artifacts, run + '.json');
const demo = {run, groups: [], users: [], verified: []};
const named = {
  owner: 'דמו QA מנהלת',
  renamedOwner: 'דמו QA מנהלת מעודכנת',
  joiner: 'דמו QA מצטרף',
  multi: 'דמו QA חברה בכמה קבוצות',
  first: 'דמו QA קבוצה ראשונה',
  renamedFirst: 'דמו QA קבוצה ראשונה מעודכנת',
  second: 'דמו QA קבוצה שנייה',
  mixed: 'דמו QA קבוצה של חברה בכמה קבוצות'
};
let server = createServer({ dbPath });
const listen = async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + server.address().port;
};
const origin = await listen();
const api = createApi({ rpcBase: origin + '/api' });
const html = await (await fetch(origin)).text();
const controlIds = [...html.matchAll(/<([a-z]+)[^>]*?\bid="([^"]+)"[^>]*>/g)].map(([, tag, id]) => ({ tag, id }));
const assetPath = new URL('main.js', app).href;
const imageUrl = 'data:image/webp;base64,' +
  (await readFile(new URL('assets/sufganiyah.webp', app))).toString('base64');
class BrowserImage {
  naturalWidth = 100;
  naturalHeight = 100;
  set src(_) { queueMicrotask(() => this.onload()); }
}

function browser(url, store = new Map(), clipboardFailure = false, transformResponse = async (_, response) => response) {
  const controls = new Map();
  const document = {
    createElement: (name) => {
      const node = new Node(name, document);
      if (name === 'canvas') {
        node.getContext = () => ({ fillRect() {}, drawImage() {} });
        node.toDataURL = () => imageUrl;
      }
      return node;
    },
    createTextNode: (text) => { const node = new Node('#text', document); node.text = String(text); return node; },
    getElementById: (id) => controls.get(id) ?? null,
    addEventListener() {},
    hidden: false
  };
  document.body = document.createElement('body');
  document.documentElement = document.createElement('html');
  document.activeElement = document.body;
  document.querySelector = selector => document.body.querySelector(selector);
  const shell = document.createElement('div');
  shell.className = 'shell';
  document.body.append(shell);
  const topbar = document.createElement('header');
  topbar.className = 'topbar';
  shell.append(topbar);
  for (const { tag, id } of controlIds) {
    const node = document.createElement(tag);
    node.id = id;
    const opening = html.match(new RegExp('<' + tag + '[^>]* id="' + id + '"[^>]*>'))?.[0] ?? '';
    node.hidden = /\bhidden\b/.test(opening);
    node.disabled = /\bdisabled\b/.test(opening);
    const closing = html.match(new RegExp('<' + tag + '[^>]* id="' + id + '"[^>]*>([^<]*)</' + tag + '>'));
    if (closing) node.textContent = closing[1].trim();
    controls.set(id, node);
    if (html.indexOf('id="' + id + '"') > html.indexOf('<header') &&
        html.indexOf('id="' + id + '"') < html.indexOf('</header>')) topbar.append(node);
    else if (id === 'flow-screen') document.body.append(node);
    else shell.append(node);
  }
  const location = { href: url };
  Object.defineProperties(location, {
    hash: { get: () => new URL(location.href).hash },
    search: { get: () => new URL(location.href).search },
    pathname: { get: () => new URL(location.href).pathname }
  });
  const session = { document, controls, topbar, store, location, clipboard: null, requests: [] };
  const globals = createContext({
    URL, URLSearchParams, AbortSignal, Image: BrowserImage, crypto: globalThis.crypto, console, document, location,
    history: { replaceState: (_, __, url) => { location.href = new URL(url, location.href).href; } },
    localStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: key => store.delete(key)
    },
    fetch: async (url, options) => {
      const target = new URL(url, location.href);
      session.requests.push(target.pathname);
      return transformResponse(target, await fetch(target, options));
    },
    setInterval: callback => { session.poll = callback; return 1; },
    clearInterval() {},
    navigator: { clipboard: { writeText: async (content) => {
      if (typeof clipboardFailure === 'function') await clipboardFailure(content);
      else if (clipboardFailure) throw new Error('Clipboard permission unavailable');
      session.clipboard = content;
    } } }
  });
  globals.window = globals;
  let modules = new Map();
  async function module(url) {
    if (modules.has(url.href)) return modules.get(url.href);
    const code = url.pathname.endsWith('/config.js')
      ? await (await fetch(new URL('config.js', origin))).text()
      : await readFile(url, 'utf8');
    const result = new SourceTextModule(code, {
      context: globals,
      identifier: url.href,
      initializeImportMeta(meta) { meta.url = new URL(url.pathname.split('/').at(-1), origin + '/').href; }
    });
    modules.set(url.href, result);
    return result;
  }
  session.load = async () => {
    const main = await module(new URL(assetPath));
    await main.link((part, ref) => module(new URL(part, ref.identifier)));
    await main.evaluate();
  };
  session.dialog = () => document.querySelector('dialog');
  session.flow = () => controls.get('flow-screen');
  session.group = () => controls.get('group-label').textContent.trim();
  session.token = () => store.get('hanukkah.player');
  session.button = (text) => el(document.body, 'BUTTON', text);
  session.visibleCopy = () => walk(topbar).find(node =>
    ['A','BUTTON'].includes(node.tagName) &&
    !node.hidden && !node.disabled && /העתקת קישור/.test(node.textContent || node.getAttribute('aria-label') || ''));
  return session;
}

async function onboarding(session, name, group) {
  if (!group) {
    // Without an invitation the first screen only starts a group; seed the profile directly.
    const token = crypto.randomUUID();
    await createApi({ rpcBase: new URL('api', session.location.href).pathname === '/api' ? new URL('/api', session.location.href).href : '' }).register(token, name);
    session.store.set('hanukkah.player', token);
    await session.load();
    await ready(() => !session.controls.get('add-donut').disabled, 'remembered profile did not load');
    return;
  }
  await session.load();
  const dialog = await ready(() => !session.flow().hidden && session.flow().querySelector('form') && session.flow(), 'name screen did not open');
  assert.match(dialog.textContent, new RegExp(group));
  const form = dialog.querySelector('form');
  form.querySelector('input').value = name;
  form.submit();
  await ready(() => dialog.hidden && session.token(), 'registration or welcome did not complete');
}

function openSettings(session, next) {
  session.controls.get('settings').click();
  const dialog = session.dialog();
  assert.equal(dialog.querySelector('h2').textContent, 'הגדרות');
  assert.match(dialog.className, /settings-drawer/);
  assert.equal(dialog.querySelector('nav').getAttribute('aria-label'), 'הגדרות');
  if (next) {
    el(dialog, 'BUTTON', next).click();
    assert.equal(dialog.querySelector('h2').textContent, next);
    assert.doesNotMatch(dialog.className, /settings-drawer/);
  }
  return dialog;
}

async function createGroup(session, name) {
  openSettings(session, 'ניהול קבוצות');
  const button = await ready(() => session.button('יצירת קבוצה חדשה'), 'create group action missing');
  button.click();
  const dialog = session.flow();
  const form = dialog.querySelector('form');
  form.querySelector('input').value = name;
  form.submit();
  await ready(() => session.group() === name && dialog.hidden, 'new group did not land on live ranking');
  assert.ok(session.visibleCopy(), 'owner copy not visible on new group ranking');
  const group = (await api.state(session.token())).groups.find(item => item.name === name);
  assert.equal(group.owner, true);
  return group.id;
}

function joinPath(session, groupId) {
  assert.match(session.clipboard, /^http:\/\/127\.0\.0\.1:\d+\/\?group=/);
  assert.equal(new URL(session.clipboard).searchParams.get('group'), groupId);
  return session.clipboard;
}

function nameControl(session, name) {
  return el(session.controls.get('board'), 'BUTTON', name);
}

try {
  let rejectDelayedClipboard;
  const delayedClipboard = new Promise((_,reject) => { rejectDelayedClipboard = reject; });
  let delayedStarted = false;
  const owner = browser(origin);
  await onboarding(owner, named.owner);
  const visitor = browser(origin);
  await visitor.load();
  await ready(() => !visitor.flow().hidden, 'first screen missing');
  assert.equal(visitor.flow().querySelector('input'), null);
  assert.ok(el(visitor.flow(), 'BUTTON', 'יצירת קבוצה'));
  const donuts = visitor.flow().querySelectorAll('.falling-donut');
  assert.ok(donuts.length >= 60);
  assert.ok(new Set(donuts.map(donut => donut.getAttribute('--icon-column') + donut.getAttribute('--icon-row'))).size >= 8);
  demo.users.push({role:'מנהלת', name:named.owner, id:(await api.state(owner.token())).me.id});
  let walkthrough = openSettings(owner, 'הפרופיל שלי');
  el(walkthrough, 'BUTTON', 'חזרה').click();
  assert.match(walkthrough.className, /settings-drawer/);
  walkthrough.escape();
  assert.equal(walkthrough.open, false);
  assert.equal(owner.document.activeElement, owner.controls.get('settings'));
  walkthrough = openSettings(owner, 'ניהול קבוצות');
  el(walkthrough, 'BUTTON', 'יצירת קבוצה חדשה').click();
  assert.equal(owner.flow().hidden, false);
  el(owner.flow(), 'BUTTON', 'חזרה').click();
  assert.equal(owner.flow().hidden, true);
  assert.equal(walkthrough.querySelector('h2').textContent, 'ניהול קבוצות');
  el(walkthrough, 'BUTTON', '×').click();
  assert.equal(walkthrough.open, false);
  const first = await createGroup(owner, named.first);
  demo.groups.push({name:named.first, id:first});
  owner.visibleCopy().click();
  await ready(() => owner.clipboard, 'copy did not write the URL');
  const firstLink = joinPath(owner, first);
  owner.controls.get('add-donut').click();
  owner.controls.get('add-latke').click();
  await ready(async () => {
    const score = (await api.state(owner.token(), first)).me;
    return score.donuts === 1 && score.latkes === 1;
  }, 'bottom count controls did not persist both food types');
  assert.equal(Number(owner.controls.get('my-donuts').textContent), 1);
  assert.equal(Number(owner.controls.get('my-latkes').textContent), 1);

  nameControl(owner, named.owner).click();
  const partialEdit = owner.dialog().querySelector('form');
  const partialInputs = partialEdit.querySelectorAll('input');
  assert.equal(partialInputs[1].value, '1');
  await api.increment(owner.token(), 'latkes');
  partialInputs[0].value = '3';
  partialEdit.submit();
  await ready(() => !owner.dialog().open, 'partial count edit did not close');
  assert.equal(String(owner.controls.get('my-donuts').textContent), '3');
  assert.equal(String(owner.controls.get('my-latkes').textContent), '2',
    'editing one count overwrote a concurrent increment to the other');

  const existing = browser(origin);
  await onboarding(existing, named.joiner);
  demo.users.push({role:'מצטרף מזוהה', name:named.joiner, id:(await api.state(existing.token())).me.id});
  assert.deepEqual((await api.state(existing.token(), first)).board, []);
  await assert.rejects(api.updateGroup(existing.token(), first, 'שם שגוי', null), {code:'group_owner_required'});
  const fromExisting = browser(firstLink, existing.store);
  await fromExisting.load();
  await ready(() => fromExisting.group() === named.first, 'existing player did not auto-join');
  assert.equal(fromExisting.dialog().open, false);
  assert.equal(fromExisting.visibleCopy(), undefined, 'non-owner saw top copy action');
  assert.ok(fromExisting.controls.get('board').textContent.includes(named.joiner));
  assert.equal((await api.state(existing.token(), first)).groups.find(group => group.id === first).owner, false);

  const newPlayer = browser(firstLink);
  await onboarding(newPlayer, named.multi, named.first);
  demo.users.push({role:'הצטרפות בשם ואז חברות בכמה קבוצות', name:named.multi, id:(await api.state(newPlayer.token())).me.id});
  assert.equal(newPlayer.group(), named.first);
  assert.equal(newPlayer.visibleCopy(), undefined);
  assert.equal(new URL(newPlayer.location.href).searchParams.has('group'), false);

  const second = await createGroup(owner, named.second);
  demo.groups.push({name:named.second, id:second});
  owner.visibleCopy().click();
  await ready(() => new URL(owner.clipboard).searchParams.get('group') === second, 'copy retained the old group');
  const secondLink = joinPath(owner, second);
  const fromNewSecond = browser(secondLink, newPlayer.store);
  await fromNewSecond.load();
  await ready(() => fromNewSecond.group() === named.second, 'existing member did not auto-join second group');
  assert.equal(fromNewSecond.dialog().open, false);
  assert.equal(fromNewSecond.visibleCopy(), undefined);

  const row = await ready(() => nameControl(fromNewSecond, named.multi), 'own name not a button');
  assert.equal(nameControl(fromNewSecond, named.owner), undefined, 'someone else’s name was made editable');
  row.click();
  const edit = await ready(() => fromNewSecond.dialog().open && fromNewSecond.dialog().querySelector('form'), 'edit did not open');
  const counts = edit.querySelectorAll('input').filter(item => item.type === 'number');
  assert.equal(counts.length, 2);
  counts[0].value = '7';
  counts[1].value = '3';
  edit.submit();
  await ready(() => !fromNewSecond.dialog().open, 'edit dialog did not close');
  assert.equal(String(fromNewSecond.controls.get('my-donuts').textContent), '7');
  assert.equal(String(fromNewSecond.controls.get('my-latkes').textContent), '3');
  assert.ok(fromNewSecond.controls.get('board').textContent.includes(named.multi));
  assert.ok(fromNewSecond.controls.get('board').textContent.includes('10'));
  await fromExisting.poll();
  assert.ok(fromExisting.requests.at(-1).endsWith('/game_poll'), 'ranking refresh skipped the lightweight RPC');
  assert.ok(fromExisting.controls.get('board').children[0].textContent.includes(named.multi), 'ranking did not refresh in another session');
  const third = await createGroup(fromNewSecond, named.mixed);
  demo.groups.push({name:named.mixed, id:third});
  const multiGroups = (await api.state(newPlayer.token(),third)).groups;
  assert.deepEqual(multiGroups.map(group => group.owner).sort(), [false,false,true], 'multi-group role was not scoped to the current group');
  for (const group of [first, second, third]) {
    const score = (await api.state(group === third ? newPlayer.token() : owner.token(), group)).board.find(item => item.name === named.multi);
    assert.deepEqual([score.donuts, score.latkes], [7, 3]);
  }

  const repeat = browser(firstLink.replace(first, first.toUpperCase()), fromNewSecond.store);
  await repeat.load();
  await ready(() => repeat.group() === named.first, 'repeat invite did not select original group');
  assert.equal(repeat.dialog().open, false);
  assert.equal(repeat.visibleCopy(), undefined, 'manager control leaked into nonmanaged group after switching');
  assert.equal((await api.state(newPlayer.token(), first)).board.filter(item => item.name === named.multi).length, 1);

  const actionId = randomUUID();
  await api.increment(newPlayer.token(), 'latkes', actionId);
  await api.increment(newPlayer.token(), 'latkes', actionId);
  assert.deepEqual(
    (({ donuts, latkes }) => ({ donuts, latkes }))((await api.state(newPlayer.token())).me),
    { donuts: 7, latkes: 4 }
  );
  await assert.rejects(() => api.setCounts(newPlayer.token(), null, null), { code: 'invalid_count' });
  for (const value of [-1, 1.5, '4']) {
    await assert.rejects(() => api.setCounts(newPlayer.token(), value, 3), { code: 'invalid_count' });
  }

  const ownerRefresh = browser(firstLink, owner.store, true);
  await ownerRefresh.load();
  await ready(() => ownerRefresh.group() === named.first, 'owner repeat invite did not select original group');
  ownerRefresh.visibleCopy().click();
  await ready(() => walk(ownerRefresh.document.body).some(node => node.value === firstLink && !node.hidden),
    'clipboard rejection did not provide manual link');

  const settingsDialog = openSettings(owner, 'הקבוצות שלי');
  assert.equal(el(settingsDialog, 'BUTTON', named.second).getAttribute('aria-current'), 'true');
  el(settingsDialog, 'BUTTON', named.first).click();
  await ready(() => owner.group() === named.first && !settingsDialog.open, 'settings group switch failed');

  openSettings(owner, 'הפרופיל שלי');
  const settingsForm = settingsDialog.querySelector('form');
  settingsForm.querySelector('input').value = named.renamedOwner;
  settingsForm.submit();
  await ready(() => nameControl(owner, named.renamedOwner), 'own name did not change from settings');

  el(settingsDialog, 'BUTTON', 'חזרה').click();
  el(settingsDialog, 'BUTTON', 'ניהול קבוצות').click();
  el(settingsDialog, 'BUTTON', named.first).click();
  await ready(() => owner.flow().querySelector('h1')?.textContent === 'ניהול הקבוצה', 'group management did not open');
  assert.equal(settingsDialog.open, false);
  el(owner.flow(), 'BUTTON', 'חזרה').click();
  assert.equal(settingsDialog.querySelector('h2').textContent, 'ניהול קבוצות');
  el(settingsDialog, 'BUTTON', named.first).click();
  await ready(() => !owner.flow().hidden && owner.flow().querySelector('h1')?.textContent === 'ניהול הקבוצה', 'group management did not reopen from list');
  const managementScreen = owner.flow();
  const managerForm = managementScreen.querySelector('form');
  const managerInputs = managerForm.querySelectorAll('input');
  managerInputs[0].value = named.renamedFirst;
  managerInputs[1].files = [new Blob(['test image'], { type: 'image/webp' })];
  managerForm.submit();
  await ready(() => owner.group() === named.renamedFirst, 'group title did not update from management');
  const ownerState = await api.state(owner.token(), first);
  assert.equal(ownerState.groups.find(group => group.id === first).image, imageUrl);
  assert.equal(ownerState.me.name, named.renamedOwner);
  const lightweight = await api.poll(owner.token(), first);
  assert.equal(Object.hasOwn(lightweight.groups.find(group => group.id === first), 'image'), false);
  await owner.poll();
  assert.equal(owner.controls.get('group-label').querySelector('img').src, imageUrl,
    'lightweight poll lost the cached group image');
  assert.ok(walk(managementScreen).some(node => node.value === firstLink), 'group rename changed invitation URL');

  const photo = managementScreen.querySelector('.group-image-preview');
  assert.equal(photo.hidden, false);
  photo.querySelector('button').click();
  assert.equal(photo.hidden, true);
  managerInputs[1].files = [];
  managerForm.submit();
  await ready(() => !owner.controls.get('group-label').querySelector('img'), 'photo removal did not update the group heading');
  assert.equal((await api.state(owner.token(), first)).groups.find(group => group.id === first).image, null);

  const removal = walk(managementScreen).find(item => item.tagName === 'BUTTON' &&
    item.getAttribute('aria-label') === 'הוצאה מהקבוצה: ' + named.multi);
  assert.ok(removal, 'remove member action missing');
  removal.click();
  await ready(() => !removal.isConnected, 'member was not removed through management');
  demo.users[0].previousName = named.owner;
  demo.users[0].name = named.renamedOwner;
  demo.groups[0].previousName = named.first;
  demo.groups[0].name = named.renamedFirst;
  const removed = browser(firstLink, newPlayer.store);
  await removed.load();
  await ready(() => /הוסרת/.test(removed.controls.get('notice').textContent), 'removed player did not see explanation');
  assert.notEqual(removed.group(), named.first);
  assert.equal((await api.state(newPlayer.token(), first)).board.length, 0);

  const invalid = browser(origin + '/?group=incorrect', existing.store);
  await invalid.load();
  await ready(() => /לא נמצאה|אינו תקין/.test(invalid.controls.get('notice').textContent), 'invalid link had no explanation');

  const guestInvalid = browser(origin + '/?group=' + randomUUID());
  await guestInvalid.load();
  await ready(() => !guestInvalid.flow().hidden && /לא נמצאה/.test(guestInvalid.flow().textContent), 'unknown invite did not warn first-time visitor');
  assert.equal(guestInvalid.token(), undefined);
  assert.equal((await api.state(existing.token(), second)).board.length, 0);
  await api.removeMember(owner.token(), first, demo.users[1].id);
  const noGroups = browser(origin, existing.store);
  await noGroups.load();
  await ready(() => !noGroups.controls.get('empty').hidden && noGroups.group() === '', 'one-group participant was not returned to the empty state');
  assert.equal(noGroups.visibleCopy(), undefined);
  await assert.rejects(api.removeMember(existing.token(), first, demo.users[0].id), {code:'group_owner_required'});
  const delayedOwner = browser(firstLink, owner.store, async () => { delayedStarted = true; await delayedClipboard; });
  await delayedOwner.load();
  await ready(() => delayedOwner.group() === named.renamedFirst, 'delay setup did not select first group');
  delayedOwner.visibleCopy().click();
  await ready(() => delayedStarted, 'clipboard copy did not start');
  const delayedSettings = openSettings(delayedOwner, 'הקבוצות שלי');
  el(delayedSettings, 'BUTTON', named.second).click();
  await ready(() => delayedOwner.group() === named.second, 'delay setup did not switch group');
  rejectDelayedClipboard(new Error('Clipboard permission unavailable'));
  await new Promise(resolve => setImmediate(resolve));
  const fallback = delayedOwner.controls.get('header-invite-link');
  assert.ok(fallback.hidden || new URL(fallback.value).searchParams.get('group') === second, 'delayed clipboard rejection displayed previous group link after switch');

  const retryOwner = browser(secondLink, owner.store, false, (() => {
    let interrupted = false;
    return async (url, response) => {
      if (url.pathname.endsWith('/game_create_group') && !interrupted) {
        interrupted = true;
        await response.text();
        throw new Error('Lost successful create response');
      }
      return response;
    };
  })());
  await retryOwner.load();
  await ready(() => retryOwner.group() === named.second, 'retry setup did not load');
  openSettings(retryOwner, 'ניהול קבוצות');
  retryOwner.button('יצירת קבוצה חדשה').click();
  const retryForm = retryOwner.flow().querySelector('form');
  const retryName = 'דמו QA ניסיון יצירה חוזר';
  retryForm.querySelector('input').value = retryName;
  retryForm.submit();
  await ready(() => retryOwner.group() === retryName || /לא הצלחנו|לא הושלמה/.test(retryForm.textContent), 'interrupted create did not complete or report an error');
  if (!retryOwner.flow().hidden) retryForm.submit();
  await ready(() => retryOwner.group() === retryName && retryOwner.flow().hidden, 'retry did not complete');
  const retryGroups = (await api.state(owner.token())).groups.filter(group => group.name === retryName);
  for (const group of retryGroups) demo.groups.push({name:group.name,id:group.id});
  assert.equal(retryGroups.length,1,'retry created duplicate groups');

  const deletedGroup = retryGroups[0].id;
  const ownerBefore = (await api.state(owner.token())).me;
  const memberBefore = (await api.state(newPlayer.token())).me;
  await api.joinGroup(newPlayer.token(), deletedGroup);
  await assert.rejects(api.deleteGroup(newPlayer.token(), deletedGroup), { code: 'group_owner_required' });
  const deletionPicker = openSettings(retryOwner, 'ניהול קבוצות');
  el(deletionPicker, 'BUTTON', retryName).click();
  await ready(() => !retryOwner.flow().hidden && retryOwner.flow().dataset.view === 'manage', 'delete screen did not open');
  const deletion = retryOwner.flow().querySelector('.group-deletion');
  assert.equal(deletion.parentElement.children.at(-1), deletion, 'delete section must be at the bottom');
  const startDelete = el(deletion, 'BUTTON', 'מחיקת קבוצה');
  const confirmation = deletion.querySelector('.group-delete-confirmation');
  assert.equal(confirmation.hidden, true);
  startDelete.click();
  assert.equal(confirmation.hidden, false);
  el(confirmation, 'BUTTON', 'ביטול').click();
  assert.equal(confirmation.hidden, true);
  assert.equal((await api.inviteInfo(deletedGroup)).name, retryName);
  startDelete.click();
  el(confirmation, 'BUTTON', 'כן, למחוק את הקבוצה').click();
  await ready(() => retryOwner.flow().hidden && retryOwner.group() !== retryName, 'deleted active group did not close');
  await assert.rejects(api.inviteInfo(deletedGroup), { code: 'group_not_found' });
  await assert.rejects(api.joinGroup(newPlayer.token(), deletedGroup), { code: 'group_not_found' });
  await api.deleteGroup(owner.token(), deletedGroup);
  assert.deepEqual((await api.state(owner.token())).me, ownerBefore);
  assert.deepEqual((await api.state(newPlayer.token())).me, memberBefore);

  await new Promise(resolve => server.close(resolve));
  server = createServer({ dbPath });
  const nextOrigin = await listen();
  const restartedApi = createApi({ rpcBase: nextOrigin + '/api' });
  const persisted = await restartedApi.state(newPlayer.token(), second);
  assert.deepEqual([persisted.me.donuts, persisted.me.latkes], [7, 4]);
  assert.equal(persisted.groups.some(group => group.id === first), false);
  assert.ok(persisted.groups.some(group => group.id === second));

  for (const user of demo.users) {
    const store = { [named.renamedOwner]: owner, [named.joiner]: existing, [named.multi]: newPlayer }[user.name];
    const state = await restartedApi.state(store.token());
    user.activeGroups = state.groups.map(group => ({id:group.id,name:group.name,owner:group.owner}));
    user.counts = {donuts:state.me.donuts,latkes:state.me.latkes};
  }
  demo.verified.push('יצירה, הרשאות ניהול והעתקת קישור','הצטרפות חדשה ואוטומטית ופתיחה חוזרת','גישה, הסרה וקישור לא תקין','מעבר בקבוצות, שינוי שם ותמונה, עריכת ספירה אישית ודירוג','העתקה בזמן מעבר בין קבוצות','ניסיון חוזר לאחר אובדן תגובת יצירה','שמירה לאחר הפעלה מחדש');
  console.log('PASS browser-flow simulation on actual local HTTP/SQLite: group creation → ranking, owner copy and fallback, automatic returning-user join, first-time name entry, repeat/invalid/removed invites, editing own counts in both groups, idempotent increment, partial count edit preserves concurrent increments, lightweight polling, drawer navigation/close, settings name/switch, manage group name/photo/remove, photo clearing, owner-only group deletion and cancellation, restart persistence.');
} finally {
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await writeFile(manifestPath, JSON.stringify(demo,null,2) + '\n');
}
