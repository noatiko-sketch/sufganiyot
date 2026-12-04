import { restorePreviewProfile } from "./profile-transfer.js";
import { createApi } from './api.js?v=8';
import { service } from './config.js';
import { copyInvite, createDialogs, iconOf, inviteField, inviteMessage, paintIcon } from './dialogs.js?v=12';

await restorePreviewProfile();
const api = createApi(service);
const els = Object.fromEntries([
  'settings', 'copy-group-link', 'header-invite-link', 'header-invite-status',
  'group-label', 'notice', 'empty', 'empty-text',
  'empty-action', 'board', 'add-donut', 'add-latke', 'my-donuts', 'my-latkes',
  'my-latke-art', 'add-latke-art'
].map((id) => [id, document.getElementById(id)]));

const headerInvite = inviteField();
els['header-invite-link'].after(headerInvite);

const playerKey = 'hanukkah.player';
const groupKey = 'hanukkah.group';
const idPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
let token = readStoredId(playerKey) ?? crypto.randomUUID();
let activeGroupId = readStoredId(groupKey);
let invite = new URL(location.href).searchParams.get('group')?.toLowerCase() ?? null;
let snapshot = { me: null, groups: [], board: [] };
let lastFullRefresh = 0;
let displayedGroupId = null;
let headerInviteAttempt = 0;
let displayedRows = '';
let queue = Promise.resolve();
let incrementsPending = 0;
const pending = { donuts: 0, latkes: 0 };

function message(error) {
  return ({
    group_not_found: 'הקבוצה לא נמצאה.',
    removed_from_group: 'הוסרת מהקבוצה הזו.',
    group_owner_required: 'רק מנהל הקבוצה יכול לבצע את הפעולה.',
    invalid_group: 'קישור ההזמנה אינו תקין.',
    name_taken: 'השם שלך כבר קיים בקבוצה הזו. אפשר לבחור אותו אם זה אתה, או להכניס שם אחר.'
  })[error.code] || 'לא הצלחנו להתחבר. אפשר לנסות שוב.';
}

function readStoredId(key) {
  const value = localStorage.getItem(key);
  if (value === null) return null;
  if (idPattern.test(value)) return value.toLowerCase();
  localStorage.removeItem(key);
  return null;
}

function isUnavailableInvite(error) {
  return error.code === 'group_not_found' || error.code === 'removed_from_group';
}

function notice(text = '') {
  els.notice.textContent = text;
  els.notice.hidden = !text;
}

function serialized(operation) {
  const next = queue.then(operation);
  queue = next.catch(() => {});
  return next;
}

function rememberGroup(id) {
  activeGroupId = id;
  if (id) localStorage.setItem(groupKey, id);
  else localStorage.removeItem(groupKey);
}

function showLatke(image, count) {
  // The 12 illustrations are arranged in number order in a 4 × 3 grid.
  const index = (Math.max(1, count) - 1) % 12;
  image.style.setProperty('--latke-column', `${(index % 4) * 100 / 3}%`);
  image.style.setProperty('--latke-row', `${Math.floor(index / 4) * 50}%`);
}

const effectTimers = new WeakMap();
let countsLoaded = false;

// Restarts a short CSS effect, also when the previous one is still running.
function flash(node, className, duration) {
  clearTimeout(effectTimers.get(node));
  node.classList.toggle(className, false);
  void node.offsetWidth;
  node.classList.toggle(className, true);
  effectTimers.set(node, setTimeout(() => node.classList.toggle(className, false), duration));
}

function showCount(node, count) {
  const changed = node.textContent !== String(count);
  if (!changed) return;
  node.textContent = count;
  if (countsLoaded) flash(node, 'bump', 500);
}

function tapFeedback(button) {
  flash(button, 'is-tapped', 360);
  const plus = textNode('plus-one', '+1');
  plus.dir = 'ltr';
  plus.setAttribute('aria-hidden', 'true');
  button.append(plus);
  setTimeout(() => plus.remove(), 700);
}

function foodTag(food, count) {
  const donut = food === 'donuts';
  const tag = document.createElement('span');
  const image = document.createElement(donut ? 'img' : 'i');
  if (donut) {
    image.src = './assets/sufganiyah.webp?v=2';
    image.alt = 'סופגניות:';
  } else {
    image.className = 'latke-mark latke-art';
    image.setAttribute('role', 'img');
    image.setAttribute('aria-label', 'לביבות:');
    showLatke(image, count);
  }
  tag.append(image, document.createTextNode(String(count)));
  return tag;
}

function textNode(className, text, tag = 'span') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function participantAvatar(member, context = '') {
  const avatar = document.createElement('span');
  avatar.className = context ? `rank-avatar icon-art ${context}` : 'rank-avatar icon-art';
  avatar.setAttribute('aria-hidden', 'true');
  paintIcon(avatar, iconOf(member));
  return avatar;
}

function render() {
  const { me, groups, board } = snapshot;
  const group = groups.find((item) => item.id === activeGroupId);
  const groupId = group?.id ?? null;
  const inviteControl = els['copy-group-link'];
  if (displayedGroupId !== groupId || !group?.owner) {
    headerInviteAttempt++;
    headerInvite.hidden = true;
    els['header-invite-status'].textContent = '';
  }
  displayedGroupId = groupId;
  inviteControl.hidden = !group?.owner;
  const rows = board.map((item) => {
    const own = item.id === me?.id;
    const donuts = item.donuts + (own ? pending.donuts : 0);
    const latkes = item.latkes + (own ? pending.latkes : 0);
    return { ...item, donuts, latkes, total: donuts + latkes };
  });
  rows.sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
  els['group-label'].replaceChildren();
  if (group?.image) {
    const image = document.createElement('img');
    image.src = group.image;
    image.alt = '';
    els['group-label'].append(image);
  }
  if (group) els['group-label'].append(textNode('', group.name));
  els['group-label'].hidden = !group;
  showCount(els['my-donuts'], (me?.donuts ?? 0) + pending.donuts);
  const myLatkes = (me?.latkes ?? 0) + pending.latkes;
  showCount(els['my-latkes'], myLatkes);
  countsLoaded ||= Boolean(me);
  showLatke(els['my-latke-art'], myLatkes);
  showLatke(els['add-latke-art'], myLatkes % 12 + 1);
  els['add-donut'].disabled = !me;
  els['add-latke'].disabled = !me;
  els.empty.hidden = Boolean(group) || !me;
  els['empty-text'].textContent = 'עדיין אין לך קבוצה.';
  els['empty-action'].hidden = !me;
  els['empty-action'].textContent = 'יצירת קבוצה חדשה';
  const rowState = JSON.stringify([groupId, me?.id, rows]);
  if (rowState === displayedRows) return;
  displayedRows = rowState;
  const existingEditButton = els.board.querySelector('button.rank-name');
  const editingNameFocused = existingEditButton && document.activeElement === existingEditButton;
  els.board.replaceChildren(...rows.map((item, index) => {
    const row = textNode('rank-row', '', 'li');
    const own = item.id === me.id;
    row.classList.toggle('leader', index === 0);
    row.classList.toggle('mine', own);
    const name = (own && existingEditButton) || textNode('rank-name', item.name, own ? 'button' : 'bdi');
    name.textContent = item.name;
    name.title = item.name;
    if (own) {
      name.type = 'button';
      name.setAttribute('aria-label', `עריכת הספירה של ${item.name}`);
      if (!existingEditButton) {
        name.addEventListener('click', () => dialogs.editCounts({
          ...snapshot.me,
          donuts: snapshot.me.donuts + pending.donuts,
          latkes: snapshot.me.latkes + pending.latkes
        }));
      }
    }
    const foods = textNode('rank-foods', '');
    foods.append(foodTag('donuts', item.donuts), foodTag('latkes', item.latkes));
    const total = textNode('rank-total', String(item.total), 'strong');
    total.setAttribute('aria-label', `סך הכול ${item.total}`);
    const person = document.createElement('div');
    person.className = 'rank-person';
    person.append(participantAvatar(item), name);
    row.append(textNode('rank-number', String(index + 1)), person, foods, total);
    return row;
  }));
  if (editingNameFocused && existingEditButton.isConnected) existingEditButton.focus();
}

async function refresh(preferred = activeGroupId, lightweight = false) {
  const cachedGroups = new Map(snapshot.groups.map(group => [group.id, group]));
  const usePoll = lightweight && Date.now() - lastFullRefresh < 120000;
  let next = await (usePoll ? api.poll(token, preferred) : api.state(token, preferred));
  if (usePoll && next.groups.some(group => !cachedGroups.has(group.id))) {
    next = await api.state(token, preferred);
    lastFullRefresh = Date.now();
  } else if (usePoll) {
    next.groups = next.groups.map(group => ({ ...cachedGroups.get(group.id), ...group }));
  } else {
    lastFullRefresh = Date.now();
  }
  const selected = next.groups.find((group) => group.id === preferred) || next.groups[0];
  if (selected && selected.id !== preferred) next = await api.state(token, selected.id);
  snapshot = next;
  rememberGroup(selected?.id ?? null);
  render();
}

function inviteUrl(group) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('group', group);
  return url.toString();
}

function clearInvite() {
  if (invite === null) return;
  invite = null;
  const url = new URL(location.href);
  url.searchParams.delete('group');
  history.replaceState(null, '', url);
}

async function openOnboarding({ warning, current } = {}) {
  if (invite === null) {
    dialogs.onboarding({ warning });
    return;
  }
  try {
    dialogs.onboarding({ group: await api.inviteInfo(invite), warning, current });
  } catch (error) {
    if (error.code === 'group_not_found') {
      clearInvite();
      dialogs.onboarding({ warning: message(error) });
    } else {
      dialogs.onboarding({ group: { id: invite }, warning: message(error), current });
    }
  }
}

async function joinGroup(id) {
  await api.joinGroup(token, id);
  await refresh(id);
  clearInvite();
  notice();
}

const dialogs = createDialogs({
  participantAvatar,
  getState: () => ({ ...snapshot, activeGroupId }),
  createProfileAndGroup: (name, icon, group) => serialized(async () => {
    await api.register(token, name);
    localStorage.setItem(playerKey, token);
    // Also applies a corrected name when an earlier attempt stopped halfway.
    await api.rename(token, name);
    await api.setIcon(token, icon);
    await api.createGroup(token, group.name, group.id);
    clearInvite();
    await refresh(group.id);
    notice();
  }),
  enterGroup: ({ group, name, icon, member }) => serialized(async () => {
    const known = Boolean(snapshot.me);
    try {
      if (member) {
        // Continuing as someone already in the group: this browser gets its own key.
        const next = crypto.randomUUID();
        await api.claim(next, group, member.id);
        token = next;
        localStorage.setItem(playerKey, token);
        if (icon !== iconOf(member)) await api.setIcon(token, icon);
        await refresh(group);
        clearInvite();
      } else if (known) {
        await api.rename(token, name);
        await api.setIcon(token, icon);
        await joinGroup(group);
      } else {
        await api.enter(token, group, name, icon);
        localStorage.setItem(playerKey, token);
        await refresh(group);
        clearInvite();
      }
      notice();
    } catch (error) {
      if (!isUnavailableInvite(error)) throw error;
      clearInvite();
      if (!snapshot.me) {
        dialogs.onboarding({ warning: message(error) });
        throw error;
      }
      await refresh();
      notice(message(error));
    }
  }),
  saveProfile: (name, icon) => serialized(async () => {
    await api.rename(token, name);
    await api.setIcon(token, icon);
    await refresh();
  }),
  editCounts: ({ donuts, latkes }) => serialized(async () => {
    const totals = await api.setCounts(token, donuts, latkes);
    setPersonalTotals(totals);
    render();
  }),
  selectGroup: (id) => serialized(async () => {
    await refresh(id);
    if (activeGroupId !== id) {
      throw Object.assign(new Error('removed_from_group'), { code: 'removed_from_group' });
    }
    notice();
  }),
  createGroup: (name, groupId) => serialized(async () => {
    const id = await api.createGroup(token, name, groupId);
    await refresh(id);
    notice();
  })
});

function setPersonalTotals(totals) {
  Object.assign(snapshot.me, totals);
  const row = snapshot.board.find((member) => member.id === snapshot.me.id);
  if (row) Object.assign(row, totals);
}

function increment(food) {
  if (!snapshot.me) return;
  const action = crypto.randomUUID();
  pending[food]++;
  incrementsPending++;
  notice();
  render();
  void serialized(async () => {
    try {
      const totals = await api.increment(token, food, action);
      setPersonalTotals(totals);
    } catch {
      notice('החיבור נקטע לפני שקיבלנו אישור שהלחיצה נשמרה.');
    } finally {
      pending[food]--;
      incrementsPending--;
      render();
    }
  });
}

els.settings.addEventListener('click', () => {
  if (snapshot.me) dialogs.settings();
  else void start();
});
els['copy-group-link'].addEventListener('click', async () => {
  const group = snapshot.groups.find((item) => item.id === activeGroupId);
  if (!group?.owner) return;
  const attempt = ++headerInviteAttempt;
  const message = inviteMessage(group.name, inviteUrl(group.id));
  await copyInvite(message, headerInvite, els['header-invite-status'], () => attempt === headerInviteAttempt);
});
els['empty-action'].addEventListener('click', () => dialogs.createGroup());
for (const [id, food] of [['add-donut', 'donuts'], ['add-latke', 'latkes']]) {
  const button = els[id];
  // A class instead of :active, which iOS Safari does not reliably show on touch.
  button.addEventListener('pointerdown', () => button.classList.toggle('is-pressed', true));
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    button.addEventListener(type, () => button.classList.toggle('is-pressed', false));
  }
  button.addEventListener('click', () => {
    if (!snapshot.me) return;
    tapFeedback(button);
    increment(food);
  });
}

async function start() {
  if (!readStoredId(playerKey)) {
    await openOnboarding();
    return;
  }
  try {
    await serialized(async () => {
      if (invite === null) {
        await refresh();
        notice();
        return;
      }
      try {
        await joinGroup(invite);
      } catch (error) {
        if (error.code === 'player_not_found') throw error;
        if (error.code === 'name_taken') {
          // The remembered name already belongs to someone in this group.
          await refresh();
          await openOnboarding({ warning: message(error), current: snapshot.me });
          return;
        }
        const unavailable = isUnavailableInvite(error);
        if (unavailable) clearInvite();
        await refresh();
        notice(unavailable ? message(error) : 'לא הצלחנו לפתוח את ההזמנה. אפשר לפתוח שוב את הקישור.');
      }
    });
  } catch (error) {
    if (error.code === 'player_not_found') {
      localStorage.removeItem(playerKey);
      token = crypto.randomUUID();
      await openOnboarding();
    } else {
      notice('לא הצלחנו לטעון את הספירה. אפשר לנסות שוב דרך כפתור ההגדרות.');
    }
  }
}

let polling = false;
async function poll({ refreshWithoutGroup = false } = {}) {
  if (polling || !snapshot.me || document.hidden || incrementsPending ||
      (!activeGroupId && !refreshWithoutGroup)) return;
  polling = true;
  try {
    await serialized(() => refresh(activeGroupId, !refreshWithoutGroup));
  } catch {
    // Keep the last synchronized standings visible while reconnecting.
  } finally {
    polling = false;
  }
}
document.addEventListener('visibilitychange', () => void poll({ refreshWithoutGroup: true }));
setInterval(poll, 10000 + Math.floor(Math.random() * 4001));
void start();
