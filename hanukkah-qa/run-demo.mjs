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
  showModal() { this.open = true; this.opener = this.ownerDocument.activeElement; }
  // Like a real modal dialog, closing returns focus to what had it before opening.
  close() { this.open = false; this.opener?.focus(); this.handlers.get('close')?.({}); }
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
function browser(url, store = new Map(), clipboardFailure = false, transformResponse = async (_, response) => response, share = null) {
  const controls = new Map();
  const document = {
    createElement: (name) => new Node(name, document),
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
  const session = { document, controls, topbar, store, location, clipboard: null, shared: [], requests: [] };
  const globals = createContext({
    URL, URLSearchParams, AbortSignal, crypto: globalThis.crypto, console, document, location,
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
    setTimeout, clearTimeout,
    navigator: { clipboard: { writeText: async (content) => {
      if (typeof clipboardFailure === 'function') await clipboardFailure(content);
      else if (clipboardFailure) throw new Error('Clipboard permission unavailable');
      session.clipboard = content;
    } }, ...(share && { share: async (data) => {
      session.shared.push(JSON.stringify(data));
      await share();
    } }) }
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
  session.shareButton = () => {
    const node = controls.get('share-group');
    return node.hidden || node.disabled ? undefined : node;
  };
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

const sideMenu = (session) => session.document.body.querySelector('.side-menu');

// The header profile button opens the side menu; its first entry opens the profile.
function openProfile(session) {
  session.controls.get('profile').click();
  assert.equal(sideMenu(session).open, true);
  el(sideMenu(session), 'BUTTON', 'הפרופיל שלי').click();
  assert.equal(sideMenu(session).open, false);
  const dialog = session.dialog();
  assert.equal(dialog.open, true);
  assert.equal(dialog.querySelector('h2').textContent, 'הפרופיל שלי');
  assert.equal(el(dialog, 'BUTTON', 'חזרה'), undefined);
  return dialog;
}

async function createGroup(session, name) {
  session.controls.get('new-group').click();
  const dialog = session.flow();
  assert.equal(dialog.hidden, false, 'new group button did not open the creation screen');
  const form = dialog.querySelector('form');
  form.querySelector('input').value = name;
  form.submit();
  await ready(() => session.group() === name && dialog.hidden, 'new group did not land on live ranking');
  assert.ok(session.shareButton(), 'share not visible on new group ranking');
  assert.equal(session.document.activeElement, session.shareButton());
  const group = (await api.state(session.token())).groups.find(item => item.name === name);
  assert.equal(group.owner, true);
  return group.id;
}

const inviteText = (name, url) =>
  `תיכנסו לתחרות סופגניות של ה״${name}״. *יש מנצחים אבל משני הצדדים*\n${url}`;
const copiedLink = (text) => text.split('\n').at(-1);
// A shared invitation says how it left the device: the share sheet or a copy.
const viaLink = (link, via) => {
  const url = new URL(link);
  url.searchParams.set('via', via);
  return url.toString();
};

function joinPath(session, groupId, name) {
  const link = copiedLink(session.clipboard);
  assert.match(link, /^http:\/\/127\.0\.0\.1:\d+\/\?group=/);
  assert.equal(new URL(link).searchParams.get('group'), groupId);
  assert.equal(new URL(link).searchParams.get('via'), 'copy');
  assert.equal(session.clipboard, inviteText(name, link));
  return link;
}

function ownRow(session, name) {
  return session.controls.get('board').querySelectorAll('li.rank-row')
    .find(row => row.querySelector('.rank-name').textContent === name);
}

const foodButtons = (session, name) => ownRow(session, name)?.querySelectorAll('button.food-chip') ?? [];

// Opens the plus/minus controls of one food from my row.
function openStepper(session, name, food) {
  foodButtons(session, name).find(node => node.dataset.food === food).click();
  const dialog = session.dialog();
  assert.equal(dialog.open, true);
  assert.equal(dialog.querySelector('h2').textContent, food === 'donuts' ? 'סופגניות' : 'לביבות');
  assert.equal(dialog.querySelector('input'), null, 'count editing must not use typing');
  const [minus, plus] = dialog.querySelectorAll('button.stepper-button');
  const value = dialog.querySelector('.stepper-value');
  const close = () => { el(dialog, 'BUTTON', '×').click(); assert.equal(dialog.open, false); };
  return { dialog, minus, plus, value: () => Number(value.textContent), close };
}

// The fake DOM does not block clicks on disabled buttons, so honour it here.
const tap = (control, times = 1) => { for (let i = 0; i < times; i++) if (!control.disabled) control.click(); };

const stored = async (session) => {
  const { me } = await createApi({ rpcBase: new URL('/api', session.location.href).href }).state(session.token());
  return [me.donuts, me.latkes];
};

try {
  let rejectDelayedClipboard;
  const delayedClipboard = new Promise((_,reject) => { rejectDelayedClipboard = reject; });
  let delayedStarted = false;
  let owner = browser(origin);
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
  assert.equal(owner.shareButton(), undefined, 'share shown without a group');
  const walkthrough = openProfile(owner);
  walkthrough.escape();
  assert.equal(walkthrough.open, false);
  assert.equal(owner.document.activeElement, owner.controls.get('profile'));
  openProfile(owner);
  el(walkthrough, 'BUTTON', '×').click();
  assert.equal(walkthrough.open, false);
  assert.equal(owner.controls.get('new-group').textContent, 'קבוצה חדשה');
  owner.controls.get('new-group').click();
  assert.equal(owner.flow().hidden, false);
  assert.equal(owner.flow().querySelector('h1').textContent, 'יצירת קבוצה חדשה');
  el(owner.flow(), 'BUTTON', 'חזרה').click();
  assert.equal(owner.flow().hidden, true);
  assert.equal(walkthrough.open, false, 'leaving group creation must return straight to the main screen');
  assert.equal(owner.document.activeElement, owner.controls.get('new-group'));
  const first = await createGroup(owner, named.first);
  demo.groups.push({name:named.first, id:first});
  owner.shareButton().click();
  await ready(() => owner.clipboard, 'copy did not write the URL');
  const firstLink = joinPath(owner, first, named.first);
  const toast = owner.document.querySelector('.toast');
  assert.equal(toast.getAttribute('role'), 'status');
  await ready(() => toast.textContent === 'הקישור הועתק.', 'copy toast did not appear');
  assert.equal(owner.controls.get('header-invite-status').textContent, '');
  await ready(() => toast.textContent === '', 'copy toast did not disappear');
  // The bottom buttons open the same plus and minus popup as my row.
  for (const [id, title] of [['add-donut', 'סופגניות'], ['add-latke', 'לביבות']]) {
    owner.controls.get(id).click();
    assert.equal(owner.dialog().querySelector('h2').textContent, title);
    assert.equal(owner.dialog().querySelector('.stepper-value').textContent.trim(), '0', 'opening must not add');
    owner.dialog().querySelectorAll('button.stepper-button')[1].click();
    el(owner.dialog(), 'BUTTON', '×').click();
  }
  await ready(async () => {
    const score = (await api.state(owner.token(), first)).me;
    return score.donuts === 1 && score.latkes === 1;
  }, 'bottom count controls did not persist both food types');
  assert.equal(Number(owner.controls.get('my-donuts').textContent), 1);
  assert.equal(Number(owner.controls.get('my-latkes').textContent), 1);

  const partial = openStepper(owner, named.owner, 'donuts');
  assert.equal(partial.value(), 1);
  await api.increment(owner.token(), 'latkes');
  tap(partial.plus, 2);
  assert.equal(partial.value(), 3, 'plus did not show immediately');
  await ready(async () => (await stored(owner))[0] === 3, 'plus was not saved');
  await ready(() => String(owner.controls.get('my-latkes').textContent) === '2', 'concurrent latke increment not shown');
  assert.deepEqual(await stored(owner), [3, 2], 'editing one count overwrote a concurrent increment to the other');
  // A minus must start from the stored count, including changes made elsewhere.
  await api.increment(owner.token(), 'donuts');
  tap(partial.minus);
  await ready(() => partial.value() === 3 && String(owner.controls.get('my-donuts').textContent) === '3', 'minus was not applied');
  await ready(async () => (await stored(owner))[0] === 3, 'minus was not saved');
  // Rapid taps in both directions.
  tap(partial.plus, 5);
  tap(partial.minus, 20);
  assert.equal(partial.value(), 0, 'minus went below zero');
  assert.equal(partial.minus.disabled, true);
  tap(partial.plus, 4);
  tap(partial.minus);
  assert.equal(partial.value(), 3);
  await ready(async () => (await stored(owner))[0] === 3, 'rapid taps were not saved correctly');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.deepEqual(await stored(owner), [3, 2]);
  assert.equal(partial.value(), 3);
  partial.close();

  const existing = browser(origin);
  await onboarding(existing, named.joiner);
  demo.users.push({role:'מצטרף מזוהה', name:named.joiner, id:(await api.state(existing.token())).me.id});
  assert.deepEqual((await api.state(existing.token(), first)).board, []);
  await assert.rejects(api.updateGroup(existing.token(), first, 'שם שגוי', null), {code:'group_owner_required'});
  const fromExisting = browser(firstLink, existing.store);
  await fromExisting.load();
  await ready(() => fromExisting.group() === named.first, 'existing player did not auto-join');
  assert.equal(fromExisting.dialog().open, false);
  assert.ok(fromExisting.shareButton(), 'a member who is not the creator cannot share');
  assert.ok(fromExisting.controls.get('board').textContent.includes(named.joiner));
  assert.equal((await api.state(existing.token(), first)).groups.find(group => group.id === first).owner, false);
  // Without a native share sheet the invitation goes to the clipboard.
  fromExisting.shareButton().click();
  await ready(() => fromExisting.clipboard, 'member copy did not write the invitation');
  assert.equal(fromExisting.clipboard, inviteText(named.first, firstLink));

  // Native share sheet: one text value, cancel is silent, other failures copy.
  let shareFailure = null;
  const sheet = browser(firstLink, existing.store, false, undefined, async () => { if (shareFailure) throw shareFailure; });
  await sheet.load();
  await ready(() => sheet.group() === named.first, 'share setup did not load');
  const sheetToast = sheet.document.querySelector('.toast');
  const sheetField = sheet.document.querySelector('.dialog-message');
  for (const failure of [null, Object.assign(new Error('cancelled'), { name: 'AbortError' })]) {
    shareFailure = failure;
    sheet.shareButton().click();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(sheet.shared.at(-1), JSON.stringify({ text: inviteText(named.first, viaLink(firstLink, 'share')) }));
    assert.deepEqual([sheet.clipboard, sheetToast.textContent, sheetField.hidden], [null, '', true]);
  }
  shareFailure = Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
  sheet.shareButton().click();
  await ready(() => sheetToast.textContent === 'הקישור הועתק.', 'failed share did not fall back to copy');
  assert.equal(sheet.shared.length, 3);
  assert.equal(sheet.clipboard, inviteText(named.first, firstLink));
  const manual = browser(firstLink, existing.store, true, undefined, async () => { throw new Error('share failed'); });
  await manual.load();
  await ready(() => manual.group() === named.first, 'manual fallback setup did not load');
  manual.shareButton().click();
  await ready(() => manual.document.querySelector('.dialog-message').value === inviteText(named.first, firstLink) &&
    !manual.document.querySelector('.dialog-message').hidden, 'failed share and copy did not show the manual message');

  const newPlayer = browser(firstLink);
  await onboarding(newPlayer, named.multi, named.first);
  demo.users.push({role:'הצטרפות בשם ואז חברות בכמה קבוצות', name:named.multi, id:(await api.state(newPlayer.token())).me.id});
  assert.equal(newPlayer.group(), named.first);
  assert.ok(newPlayer.shareButton());
  assert.equal(new URL(newPlayer.location.href).searchParams.has('group'), false);

  // Invitations sent before the channel mark existed, and links with an unexpected mark, join exactly the same way.
  for (const [label, via] of [['old link without a mark', null], ['unexpected mark', '<b>x</b>']]) {
    const link = new URL(firstLink);
    if (via === null) link.searchParams.delete('via');
    else link.searchParams.set('via', via);
    const guest = browser(link.toString());
    await onboarding(guest, `${named.multi} ${label === 'unexpected mark' ? 'ב' : 'א'}`, named.first);
    assert.equal(guest.group(), named.first, `${label} did not join the group`);
    assert.equal(new URL(guest.location.href).searchParams.has('group'), false);
  }

  const second = await createGroup(owner, named.second);
  demo.groups.push({name:named.second, id:second});
  owner.shareButton().click();
  await ready(() => new URL(copiedLink(owner.clipboard)).searchParams.get('group') === second, 'copy retained the old group');
  const secondLink = joinPath(owner, second, named.second);
  const fromNewSecond = browser(secondLink, newPlayer.store);
  await fromNewSecond.load();
  await ready(() => fromNewSecond.group() === named.second, 'existing member did not auto-join second group');
  assert.equal(fromNewSecond.dialog().open, false);
  assert.ok(fromNewSecond.shareButton());

  await ready(() => foodButtons(fromNewSecond, named.multi).length === 2, 'own counts are not buttons');
  assert.equal(foodButtons(fromNewSecond, named.owner).length, 0, 'someone else’s counts were made editable');
  assert.equal(fromNewSecond.controls.get('board').querySelector('button.rank-name'), null, 'own name is still a button');
  for (const [food, times] of [['donuts', 7], ['latkes', 3]]) {
    const stepper = openStepper(fromNewSecond, named.multi, food);
    assert.equal(stepper.value(), 0);
    assert.equal(stepper.minus.disabled, true);
    tap(stepper.plus, times);
    assert.equal(stepper.value(), times);
    stepper.close();
  }
  await ready(async () => String(await stored(fromNewSecond)) === '7,3', 'stepper counts were not saved');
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
  assert.ok(repeat.shareButton(), 'share missing in a joined group after switching');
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
  ownerRefresh.shareButton().click();
  await ready(() => walk(ownerRefresh.document.body).some(node => node.value === inviteText(named.first, firstLink) && !node.hidden),
    'clipboard rejection did not provide the manual message');

  // Opening a group's link is how an existing member switches to it.
  const reopen = async (url) => {
    const session = browser(url, owner.store);
    await session.load();
    await ready(() => session.group(), 'reopened page did not show a group');
    return session;
  };
  assert.equal(owner.group(), named.second);
  owner = await reopen(firstLink);
  await ready(() => owner.group() === named.first, 'group link did not switch group');

  const profileDialog = openProfile(owner);
  const profileForm = profileDialog.querySelector('form');
  profileForm.querySelector('input').value = named.renamedOwner;
  profileForm.submit();
  await ready(() => ownRow(owner, named.renamedOwner), 'own name did not change from the profile');
  await ready(() => owner.document.querySelector('.toast')?.textContent === 'נשמר.', 'save toast did not appear');

  await api.updateGroup(owner.token(), first, named.renamedFirst, imageUrl);
  owner = await reopen(origin);
  await ready(() => owner.group() === named.renamedFirst, 'group title did not update');
  const ownerState = await api.state(owner.token(), first);
  assert.equal(ownerState.groups.find(group => group.id === first).image, imageUrl);
  assert.equal(ownerState.me.name, named.renamedOwner);
  const lightweight = await api.poll(owner.token(), first);
  assert.equal(Object.hasOwn(lightweight.groups.find(group => group.id === first), 'image'), false);
  await owner.poll();
  assert.equal(owner.controls.get('group-label').querySelector('img').src, imageUrl,
    'lightweight poll lost the cached group image');
  owner.clipboard = null;
  owner.shareButton().click();
  await ready(() => owner.clipboard, 'copy after rename did not write the invitation');
  assert.equal(owner.clipboard, inviteText(named.renamedFirst, firstLink), 'group rename changed the invitation');

  await api.updateGroup(owner.token(), first, named.renamedFirst, null);
  owner = await reopen(origin);
  await ready(() => !owner.controls.get('group-label').querySelector('img'), 'photo removal did not update the group heading');
  assert.equal((await api.state(owner.token(), first)).groups.find(group => group.id === first).image, null);

  await api.removeMember(owner.token(), first, demo.users[2].id);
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
  assert.equal(noGroups.shareButton(), undefined);
  await assert.rejects(api.removeMember(existing.token(), first, demo.users[0].id), {code:'group_owner_required'});
  const delayedOwner = browser(firstLink, owner.store, async () => { delayedStarted = true; await delayedClipboard; });
  await delayedOwner.load();
  await ready(() => delayedOwner.group() === named.renamedFirst, 'delay setup did not select first group');
  delayedOwner.shareButton().click();
  await ready(() => delayedStarted, 'clipboard copy did not start');
  const switchedName = 'דמו QA קבוצה בזמן העתקה';
  demo.groups.push({name:switchedName, id:await createGroup(delayedOwner, switchedName)});
  rejectDelayedClipboard(new Error('Clipboard permission unavailable'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(delayedOwner.document.querySelector('.dialog-message').hidden, true,
    'delayed clipboard rejection displayed previous group link after switch');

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
  retryOwner.controls.get('new-group').click();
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
  await api.deleteGroup(retryOwner.token(), deletedGroup);
  await retryOwner.poll();
  await ready(() => retryOwner.group() !== retryName, 'deleted active group did not close');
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
  demo.verified.push('יצירה, הרשאות ניהול ושיתוף קישור','הצטרפות חדשה ואוטומטית ופתיחה חוזרת','גישה, הסרה וקישור לא תקין','מעבר בקבוצות, תצוגת שם ותמונה מעודכנים, עדכון ספירה אישית בפלוס ומינוס ודירוג','העתקה בזמן מעבר בין קבוצות','ניסיון חוזר לאחר אובדן תגובת יצירה','שמירה לאחר הפעלה מחדש');
  console.log('PASS browser-flow simulation on actual local HTTP/SQLite: group creation → ranking, group sharing by any member (native sheet, cancel, copy and manual fallbacks), automatic returning-user join, first-time name entry, repeat/invalid/removed invites, own counts plus/minus in both groups, rapid taps and zero floor, idempotent increment, one-food edit preserves concurrent increments, lightweight polling, direct profile open/close and rename, switching by group link, group creation from the header, API group name/photo/member removal reflected in the UI, owner-only group deletion, restart persistence.');
} finally {
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await writeFile(manifestPath, JSON.stringify(demo,null,2) + '\n');
}
