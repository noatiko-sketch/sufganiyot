import { restorePreviewProfile } from "./profile-transfer.js";
import { createApi } from './api.js?v=7';
import { service } from './config.js';
import { copyInvite, createDialogs } from './dialogs.js?v=10';

await restorePreviewProfile();
const api = createApi(service);
const els = Object.fromEntries([
  'settings', 'copy-group-link', 'header-invite-link', 'header-invite-status',
  'group-label', 'participant-count', 'notice', 'empty', 'empty-text',
  'empty-action', 'board', 'add-donut', 'add-latke', 'my-donuts', 'my-latkes',
  'my-latke-art', 'add-latke-art'
].map((id) => [id, document.getElementById(id)]));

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
    invalid_group: 'קישור ההזמנה אינו תקין.'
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

// Each frame is a 340 × 340 crop of the original 1600 × 1300 artwork.
const avatarColumns = [4.761905, 34.920635, 65.079365, 95.238095];
const avatarRows = [5.520833, 47.916667, 89.583333];

function participantAvatar(id, context = '') {
  // Registration assigns a random, permanent UUID. Its mix selects the same
  // illustration in every group and browser without another stored value.
  const variantCount = avatarColumns.length * avatarRows.length;
  const index = [...id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % variantCount, 0);
  const avatar = document.createElement('span');
  avatar.className = context ? `rank-avatar ${context}` : 'rank-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.setAttribute('style',
    `--avatar-column: ${avatarColumns[index % avatarColumns.length]}%; --avatar-row: ${avatarRows[Math.floor(index / avatarColumns.length)]}%`
  );
  return avatar;
}

function render() {
  const { me, groups, board } = snapshot;
  const group = groups.find((item) => item.id === activeGroupId);
  const groupId = group?.id ?? null;
  const inviteControl = els['copy-group-link'];
  if (displayedGroupId !== groupId || !group?.owner) {
    headerInviteAttempt++;
    els['header-invite-link'].hidden = true;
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
  els['participant-count'].hidden = !group;
  els['participant-count'].textContent = rows.length === 1 ? 'משתתף אחד' : `${rows.length} משתתפים`;
  els['my-donuts'].textContent = (me?.donuts ?? 0) + pending.donuts;
  const myLatkes = (me?.latkes ?? 0) + pending.latkes;
  els['my-latkes'].textContent = myLatkes;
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
    person.append(participantAvatar(item.id), name);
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

async function openOnboarding() {
  if (invite === null) {
    dialogs.onboarding();
    return;
  }
  try {
    dialogs.onboarding({ group: await api.inviteInfo(invite) });
  } catch (error) {
    if (error.code === 'group_not_found') {
      clearInvite();
      dialogs.onboarding({ warning: message(error) });
    } else {
      dialogs.onboarding({ group: { id: invite }, warning: message(error) });
    }
  }
}

async function joinGroup(id) {
  await api.joinGroup(token, id);
  await refresh(id);
  clearInvite();
  notice();
}

async function groupDetails(id) {
  const data = await api.state(token, id);
  const group = data.groups.find((item) => item.id === id);
  if (!group) throw Object.assign(new Error('group_not_found'), { code: 'group_not_found' });
  return { group, members: data.board };
}

const dialogs = createDialogs({
  participantAvatar,
  getState: () => ({ ...snapshot, activeGroupId }),
  inviteUrl,
  async createProfile(name, invitedGroupId) {
    await serialized(async () => {
      await api.register(token, name);
      localStorage.setItem(playerKey, token);
      if (!invitedGroupId) {
        await refresh();
        notice();
        return;
      }
      try {
        await joinGroup(invitedGroupId);
      } catch (error) {
        if (!isUnavailableInvite(error)) throw error;
        clearInvite();
        await refresh();
        notice(message(error));
      }
    });
  },
  renameProfile: (name) => serialized(async () => {
    await api.rename(token, name);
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
  getGroup: (id) => serialized(() => groupDetails(id)),
  createGroup: (name, groupId) => serialized(async () => {
    const id = await api.createGroup(token, name, groupId);
    await refresh(id);
    notice();
  }),
  updateGroup: (id, { name, image }) => serialized(async () => {
    await api.updateGroup(token, id, name, image);
    await refresh();
  }),
  deleteGroup: (id) => serialized(async () => {
    await api.deleteGroup(token, id);
    await refresh();
  }),
  removeMember: (id, member) => serialized(async () => {
    await api.removeMember(token, id, member);
    await refresh();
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
  const input = els['header-invite-link'];
  const status = els['header-invite-status'];
  input.value = inviteUrl(group.id);
  status.textContent = '';
  await copyInvite(input, status, () => attempt === headerInviteAttempt);
});
els['empty-action'].addEventListener('click', () => dialogs.createGroup());
els['add-donut'].addEventListener('click', () => increment('donuts'));
els['add-latke'].addEventListener('click', () => increment('latkes'));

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
