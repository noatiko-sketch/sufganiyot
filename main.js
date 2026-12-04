import { restorePreviewProfile } from "./profile-transfer.js";
import { createApi } from './api.js?v=19';
import { track } from './analytics.js?v=1';
import { service } from './config.js';
import { createDialogs, iconOf, inviteField, inviteMessage, paintIcon, shareInvite } from './dialogs.js?v=21';

await restorePreviewProfile();
const api = createApi(service);
const els = Object.fromEntries([
  'profile', 'new-group', 'share-group', 'header-invite-link', 'header-invite-status',
  'group-label', 'notice', 'empty', 'empty-text',
  'empty-action', 'board', 'add-donut', 'add-latke', 'my-donuts', 'my-latkes',
  'my-latke-art', 'add-latke-art', 'add-donut-art'
].map((id) => [id, document.getElementById(id)]));

const headerInvite = inviteField();
els['header-invite-link'].after(headerInvite);

const playerKey = 'hanukkah.player';
const groupKey = 'hanukkah.group';
const idPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const claimsKey = 'hanukkah.claims';
// This browser's own user, plus a separate key for each group where it continued as an existing name.
let ownToken = readStoredId(playerKey) ?? crypto.randomUUID();
const claims = readClaims();
let token = ownToken;
let activeGroupId = readStoredId(groupKey);
let invite = new URL(location.href).searchParams.get('group')?.toLowerCase() ?? null;
let snapshot = { me: null, groups: [], board: [] };
let lastFullRefresh = 0;
let displayedGroupId = null;
let headerInviteAttempt = 0;
let displayedRows = '';
let queue = Promise.resolve();
track('page_view', {
  group: idPattern.test(invite ?? '') ? invite : null,
  invited: invite !== null,
  returning: localStorage.getItem(playerKey) !== null
});
let changesPending = 0;
const pending = { donuts: 0, latkes: 0 };

function message(error) {
  return ({
    group_not_found: 'הקבוצה לא נמצאה.',
    removed_from_group: 'הוסרת מהקבוצה הזו.',
    group_owner_required: 'רק מנהל הקבוצה יכול לבצע את הפעולה.',
    invalid_group: 'קישור ההזמנה אינו תקין.',
    name_taken: 'הכינוי שלך כבר קיים בקבוצה הזו. אפשר לבחור אותו אם זה אתה, או להכניס כינוי אחר.'
  })[error.code] || 'לא הצלחנו להתחבר. אפשר לנסות שוב.';
}

function readStoredId(key) {
  const value = localStorage.getItem(key);
  if (value === null) return null;
  if (idPattern.test(value)) return value.toLowerCase();
  localStorage.removeItem(key);
  return null;
}

function readClaims() {
  try {
    const stored = Object.entries(JSON.parse(localStorage.getItem(claimsKey)) ?? {});
    return new Map(stored.filter(([group, key]) => idPattern.test(group) && idPattern.test(key)));
  } catch {
    return new Map();
  }
}

function saveClaim(group, key) {
  if (key) claims.set(group, key);
  else claims.delete(group);
  localStorage.setItem(claimsKey, JSON.stringify(Object.fromEntries(claims)));
}

function useIdentity(group) {
  const next = claims.get(group) ?? ownToken;
  if (next !== token) lastFullRefresh = 0;
  token = next;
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

function foodTag(food, count, tag = document.createElement('span')) {
  const donut = food === 'donuts';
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
  tag.replaceChildren(image, document.createTextNode(String(count)));
  return tag;
}

function foodBox(food, count) {
  return foodTag(food, count, textNode('food-chip', ''));
}

const myFoodButtons = new Map();

// Kept across renders, so focus can return to the button after the ranking is rebuilt.
function myFoodButton(food, count) {
  let button = myFoodButtons.get(food);
  if (!button) {
    button = textNode('food-chip', '', 'button');
    button.type = 'button';
    button.dataset.food = food;
    button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('click', () => dialogs.countStepper(food));
    myFoodButtons.set(food, button);
  }
  button.setAttribute('aria-label', `עדכון ${food === 'donuts' ? 'סופגניות' : 'לביבות'}: ${count}`);
  return foodTag(food, count, button);
}

function countOf(food) {
  return Math.max(0, (snapshot.me?.[food] ?? 0) + pending[food]);
}

function textNode(className, text, tag = 'span') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

// One ranking row, shared by the participants of a group and by the groups competition.
function rankRow(index, mine, picture, label, foods, count) {
  const row = textNode('rank-row', '', 'li');
  row.classList.toggle('leader', index === 0);
  row.classList.toggle('mine', mine);
  const name = textNode('rank-name', label, 'bdi');
  name.title = label;
  const total = textNode('rank-total', String(count), 'strong');
  total.setAttribute('aria-label', `סך הכול ${count}`);
  const person = document.createElement('div');
  person.className = 'rank-person';
  person.append(picture, name);
  row.append(textNode('rank-number', String(index + 1)), person, foods, total);
  return row;
}

function groupRow(group, index) {
  let picture;
  if (group.image) {
    picture = document.createElement('img');
    picture.className = 'rank-avatar group-picture';
    picture.src = group.image;
    picture.alt = '';
  } else {
    // A group without a picture of its own gets one of the food drawings.
    picture = textNode('rank-avatar icon-art', '');
    picture.setAttribute('aria-hidden', 'true');
    paintIcon(picture, group.icon);
  }
  const foods = textNode('rank-foods', '');
  foods.append(foodBox('donuts', group.donuts), foodBox('latkes', group.latkes));
  return rankRow(index, group.mine, picture, group.name, foods, group.donuts + group.latkes);
}

function participantAvatar(member, context = '') {
  const avatar = document.createElement('span');
  avatar.className = context ? `rank-avatar icon-art ${context}` : 'rank-avatar icon-art';
  avatar.setAttribute('aria-hidden', 'true');
  paintIcon(avatar, iconOf(member));
  return avatar;
}

const profileArt = document.createElement('span');
profileArt.className = 'profile-art icon-art';
profileArt.setAttribute('aria-hidden', 'true');
profileArt.hidden = true;
els.profile.append(profileArt);

function render() {
  const { me, groups, board } = snapshot;
  // The header button shows the picture I chose; the drawing stays until a profile loads.
  if (me) paintIcon(profileArt, iconOf(me));
  profileArt.hidden = !me;
  els.profile.classList.toggle('has-picture', Boolean(me));
  const group = groups.find((item) => item.id === activeGroupId);
  const groupId = group?.id ?? null;
  if (displayedGroupId !== groupId || !group) {
    headerInviteAttempt++;
    headerInvite.hidden = true;
    els['header-invite-status'].textContent = '';
  }
  displayedGroupId = groupId;
  els['share-group'].hidden = !group;
  const rows = board.map((item) => {
    const own = item.id === me?.id;
    const donuts = own ? countOf('donuts') : item.donuts;
    const latkes = own ? countOf('latkes') : item.latkes;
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
  if (group) els['group-label'].append(textNode(group.name.length > 24 ? 'group-name is-long' : 'group-name', group.name));
  els['group-label'].hidden = !group;
  dialogs.syncCounts();
  showCount(els['my-donuts'], countOf('donuts'));
  const myLatkes = countOf('latkes');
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
  const focusedFood = [...myFoodButtons.values()].find((button) => document.activeElement === button);
  els.board.replaceChildren(...rows.map((item, index) => {
    const own = item.id === me.id;
    const foods = textNode('rank-foods', '');
    const food = own ? myFoodButton : foodBox;
    foods.append(food('donuts', item.donuts), food('latkes', item.latkes));
    return rankRow(index, own, participantAvatar(item), item.name, foods, item.total);
  }));
  if (focusedFood?.isConnected) focusedFood.focus();
}

async function refresh(preferred = activeGroupId, lightweight = false) {
  useIdentity(preferred);
  if (claims.has(preferred)) {
    // A claimed name can disappear, for example when that participant was removed.
    let valid = false;
    try {
      valid = (await api.poll(token, preferred)).groups.some(group => group.id === preferred);
    } catch (error) {
      if (error.code !== 'player_not_found') throw error;
    }
    if (!valid) {
      saveClaim(preferred, null);
      useIdentity(preferred);
    }
  }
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
    const info = await api.inviteInfo(invite);
    track('invite_view', { group: info.id, members: info.members?.length ?? 0 });
    dialogs.onboarding({ group: info, warning, current });
  } catch (error) {
    track('action_fail', { action: 'invite', code: error.code });
    if (error.code === 'group_not_found') {
      clearInvite();
      dialogs.onboarding({ warning: message(error) });
    } else {
      dialogs.onboarding({ group: { id: invite }, warning: message(error), current });
    }
  }
}

async function joinGroup(id, name) {
  if (claims.has(id)) {
    await refresh(id);
    if (claims.has(id)) {
      clearInvite();
      notice();
      return;
    }
  }
  if (name === undefined) await api.joinGroup(ownToken, id);
  else await api.joinAs(ownToken, id, name);
  track('group_joined', { group: id, mode: name === undefined ? 'auto' : 'new_name' });
  await refresh(id);
  clearInvite();
  notice();
}

const dialogs = createDialogs({
  participantAvatar,
  groupRow,
  // Runs in the queue, so counts tapped just before opening are already saved.
  loadGroups: () => serialized(() => api.groups(token)),
  getState: () => snapshot,
  createProfileAndGroup: (name, icon, group) => serialized(async () => {
    token = ownToken;
    await api.register(token, name);
    localStorage.setItem(playerKey, token);
    // Also applies a corrected name when an earlier attempt stopped halfway.
    await api.rename(token, name);
    await api.setIcon(token, icon);
    await api.createGroup(token, group.name, group.id);
    track('group_created', { group: group.id, first: true });
    clearInvite();
    await refresh(group.id);
    notice();
  }),
  enterGroup: ({ group, name, icon, member }) => serialized(async () => {
    const known = Boolean(readStoredId(playerKey));
    try {
      if (member) {
        // Continuing as someone already in the group: this group gets its own key,
        // so the other groups of this browser stay as they are.
        const next = crypto.randomUUID();
        await api.claim(next, group, member.id);
        track('group_joined', { group, mode: 'existing_name' });
        if (known) {
          saveClaim(group, next);
        } else {
          ownToken = next;
          localStorage.setItem(playerKey, next);
        }
        if (icon !== iconOf(member)) await api.setIcon(next, icon);
        await refresh(group);
        clearInvite();
      } else if (known) {
        await joinGroup(group, name);
        await api.setIcon(token, icon);
        await refresh(group);
      } else {
        await api.enter(ownToken, group, name, icon);
        track('group_joined', { group, mode: 'new_name' });
        localStorage.setItem(playerKey, ownToken);
        await refresh(group);
        clearInvite();
      }
      notice();
    } catch (error) {
      if (!isUnavailableInvite(error)) throw error;
      track('action_fail', { action: 'join', code: error.code });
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
    if (activeGroupId) await api.renameInGroup(token, activeGroupId, name);
    else await api.rename(token, name);
    await api.setIcon(token, icon);
    track('profile_save', { group: activeGroupId });
    await refresh();
  }),
  switchProfile: (member, icon) => serialized(async () => {
    // The same mechanism as entering a group as an existing name: this group gets its own key.
    const group = activeGroupId;
    const next = crypto.randomUUID();
    await api.claim(next, group, member.id);
    saveClaim(group, next);
    track('profile_switch', { group });
    if (icon !== iconOf(member)) await api.setIcon(next, icon);
    await refresh(group);
    notice();
  }),
  countOf,
  foodTag,
  changeCount,
  createGroup: (name, groupId) => serialized(async () => {
    const id = await api.createGroup(ownToken, name, groupId);
    track('group_created', { group: id, first: false });
    await refresh(id);
    notice();
  })
});

function setPersonalTotals(totals) {
  Object.assign(snapshot.me, totals);
  const row = snapshot.board.find((member) => member.id === snapshot.me.id);
  if (row) Object.assign(row, totals);
}

// There is no atomic decrement, so read the stored count right before writing it.
// Runs inside the queue, after every earlier change of this browser was saved.
async function takeOne(food) {
  const { me } = await api.poll(token, null);
  const next = Math.max(0, me[food] - 1);
  return api.setCounts(token, food === 'donuts' ? next : null, food === 'latkes' ? next : null);
}

// Shows the change immediately and resolves to false when it was not confirmed as saved.
function changeCount(food, delta) {
  if (!snapshot.me || countOf(food) + delta < 0) return Promise.resolve(true);
  const action = crypto.randomUUID();
  pending[food] += delta;
  changesPending++;
  notice();
  render();
  return serialized(async () => {
    try {
      setPersonalTotals(delta > 0 ? await api.increment(token, food, action) : await takeOne(food));
      track(delta > 0 ? 'count_add' : 'count_remove', { group: activeGroupId, food });
      return true;
    } catch (error) {
      track('action_fail', { action: 'count', code: error.code });
      notice('החיבור נקטע לפני שקיבלנו אישור שהלחיצה נשמרה.');
      return false;
    } finally {
      pending[food] -= delta;
      changesPending--;
      render();
    }
  });
}

// Without a loaded profile both header buttons retry loading.
for (const [id, open] of [['profile', 'menu'], ['new-group', 'createGroup']]) {
  els[id].addEventListener('click', () => {
    if (id === 'new-group') track('new_group_click');
    if (snapshot.me) dialogs[open]();
    else void start();
  });
}
els['share-group'].addEventListener('click', async () => {
  const group = snapshot.groups.find((item) => item.id === activeGroupId);
  if (!group) return;
  const attempt = ++headerInviteAttempt;
  const message = inviteMessage(group.name, inviteUrl(group.id));
  track('share_click', { group: group.id });
  await shareInvite(message, headerInvite, els['header-invite-status'], () => attempt === headerInviteAttempt,
    (method) => track('share_result', { group: group.id, method }));
});
els['empty-action'].addEventListener('click', () => dialogs.createGroup());
paintIcon(els['add-donut-art'], 0);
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
    void changeCount(food, 1);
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
        track('action_fail', { action: 'auto_join', code: error.code });
        if (error.code === 'name_taken') {
          // The remembered name already belongs to someone in this group.
          await refresh();
          const { me } = await api.poll(ownToken, null);
          await openOnboarding({ warning: message(error), current: me });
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
      ownToken = crypto.randomUUID();
      token = ownToken;
      await openOnboarding();
    } else {
      track('action_fail', { action: 'load', code: error.code });
      notice('לא הצלחנו לטעון את הספירה. אפשר לנסות שוב דרך כפתור הפרופיל.');
    }
  }
}

let polling = false;
async function poll({ refreshWithoutGroup = false } = {}) {
  if (polling || !snapshot.me || document.hidden || changesPending ||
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
document.querySelector('.wordmark a')?.addEventListener('click', () => track('instagram_click'));
setInterval(poll, 10000 + Math.floor(Math.random() * 4001));
void start();
