import { track } from './analytics.js?v=2';

export const iconCount = 24;
// Both sheets are 4 × 3 grids: icons 0–11 are donuts, 12–23 are latkes.
export function paintIcon(node, index) {
  const cell = index % 12;
  node.classList.toggle('latke-icon', index >= 12);
  node.style.setProperty('--icon-column', `${(cell % 4) * 100 / 3}%`);
  node.style.setProperty('--icon-row', `${Math.floor(cell / 4) * 50}%`);
}

export function defaultIcon(id) {
  const hash = [...id].reduce((total, char) => (total * 31 + char.charCodeAt(0)) % 12, 0);
  // Keeps the donut that each existing participant already had.
  return Math.floor(hash / 4) * 4 + 3 - (hash % 4);
}

export const iconOf = (member) => Number.isInteger(member.icon) ? member.icon : defaultIcon(member.id);

const nameKey = (name) => name.replace(/\s/g, '');

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, action, variant = '') {
  const node = element('button', `dialog-button ${variant}`.trim(), text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

// Privacy notice shown at the bottom of the screen where a visitor joins a group.
function privacyNotice() {
  const node = element('details', 'privacy-note');
  node.append(element('summary', '', 'פרטיות'));
  const contact = element('p', '', 'לפניות: הודעה באינסטגרם ');
  const link = element('a', '', '@kama.sufganiyot');
  link.href = 'https://www.instagram.com/kama.sufganiyot';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.dir = 'ltr';
  contact.append(link);
  node.append(contact);
  for (const text of [
    'הכינוי, האייקון, שם הקבוצה והספירה נשמרים כדי להפעיל את המשחק. נאספים גם נתוני שימוש (מזהה בדפדפן, סוג מכשיר, מקור ההגעה ופעולות באתר) כדי למדוד ולשפר אותו.',
    'אין חובה חוקית למסור פרטים, אבל בלי כינוי אי אפשר להשתתף.',
    'חברי הקבוצה ומי שמחזיק בקישור ההזמנה יכולים לראות פרטים. לצורך הפעלת האתר מעבדים מידע גם ספקים טכניים: \u2066Supabase, GitHub, Cloudflare, Google\u2069',
    'אפשר לבקש לעיין במידע עליך ולתקן אותו.'
  ]) node.append(element('p', '', text));
  return node;
}

function field(label, input) {
  const wrapper = element('label', 'dialog-field');
  wrapper.append(element('span', '', label), input);
  return wrapper;
}

function nameField(value = '') {
  const input = element('input');
  input.name = 'name';
  input.value = value;
  input.maxLength = 64;
  input.required = true;
  input.autocomplete = 'off';
  return input;
}

function statusLine() {
  const line = element('p', 'dialog-status');
  line.setAttribute('role', 'status');
  return line;
}

const errorMessages = new Map([
  ['group_not_found', 'הקבוצה לא נמצאה.'],
  ['removed_from_group', 'מנהל הקבוצה הסיר אותך מהקבוצה.'],
  ['invalid_name', 'יש להזין כינוי באורך של עד 64 תווים.'],
  ['name_taken', 'הכינוי הזה תפוס, בחר כינוי אחר'],
  ['NETWORK', 'לא הצלחנו להתחבר. אפשר לנסות שוב.']
]);

async function runAction(control, status, action) {
  if (control.disabled) return;
  control.disabled = true;
  status.textContent = '';
  delete status.dataset.tone;
  try {
    await action();
  } catch (error) {
    track('action_fail', { action: 'form', code: error?.code || (error?.publicMessage ? 'empty_name' : 'unknown') });
    status.dataset.tone = 'error';
    status.textContent = error?.publicMessage || errorMessages.get(error?.code) || 'הפעולה לא הושלמה. אפשר לנסות שוב.';
  } finally {
    control.disabled = false;
  }
}

function formAction(form, label, status, action, back) {
  const submit = element('button', 'dialog-button primary', label);
  submit.type = 'submit';
  const actions = element('div', 'dialog-actions');
  actions.append(submit);
  form.append(actions, status);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void runAction(submit, status, async () => {
      if (back) back.disabled = true;
      try {
        await action();
      } finally {
        if (back) back.disabled = false;
      }
    });
  });
}

function iconPicker(selected) {
  const picker = element('fieldset', 'icon-picker');
  picker.append(element('legend', '', 'האייקון שלי'));
  let value = selected;
  const options = Array.from({ length: iconCount }, (_, index) => {
    const option = element('button', 'icon-option');
    option.type = 'button';
    option.setAttribute('aria-label', index < 12 ? `סופגנייה ${index + 1}` : `לביבה ${index - 11}`);
    const art = element('span', 'icon-art');
    art.setAttribute('aria-hidden', 'true');
    paintIcon(art, index);
    option.append(art);
    option.addEventListener('click', () => set(index));
    picker.append(option);
    return option;
  });
  function set(next) {
    value = next;
    options.forEach((option, index) => option.setAttribute('aria-pressed', String(index === value)));
  }
  set(value);
  return { node: picker, set, get value() { return value; } };
}

function nameValue(input, missing = 'יש להזין כינוי.') {
  const value = input.value.trim();
  if (!value) throw { publicMessage: missing };
  return value;
}

export const instagramUrl =
  'https://www.instagram.com/kama.sufganiyot?avpt=MTBlaTNrcDg2bmQ0MQ%3D%3D&utm_source=qr';

export const inviteMessage = (name, url) =>
  `תיכנסו לתחרות סופגניות של ה״${name}״. *יש מנצחים אבל משני הצדדים*\n${url}`;

// Holds the full invitation for manual copying when the clipboard is unavailable.
export function inviteField() {
  const field = element('textarea', 'dialog-link dialog-message');
  field.dir = 'rtl';
  field.rows = 5;
  field.readOnly = true;
  field.hidden = true;
  field.setAttribute('aria-label', 'הזמנה לקבוצה');
  return field;
}

let toast;
let toastTimer;

function toastNode() {
  if (!toast) {
    toast = element('div', 'toast');
    toast.setAttribute('role', 'status');
    // A popover joins the top layer, so the toast also covers an open dialog.
    toast.setAttribute('popover', 'manual');
    document.body.append(toast);
  }
  return toast;
}

// Older browsers have no Popover API; there the toast is a plain fixed element.
function togglePopover(node, open) {
  try {
    if (node.matches(':popover-open') === open) return;
    if (open) node.showPopover();
    else node.hidePopover();
  } catch {}
}

// The toast sits just above the bottom counter bar, whatever its height is.
function placeAboveCounter(node) {
  const bar = document.querySelector('.counterbar')?.getBoundingClientRect();
  if (bar?.height) node.style.setProperty('--toast-bottom', `${Math.max(0, globalThis.innerHeight - bar.top) + 10}px`);
}

function showToast(text, duration = 1000) {
  const node = toastNode();
  clearTimeout(toastTimer);
  togglePopover(node, false);
  node.textContent = text;
  placeAboveCounter(node);
  togglePopover(node, true);
  toastTimer = setTimeout(() => {
    togglePopover(node, false);
    node.textContent = '';
  }, duration);
}

// Marks how an invitation left this device (share sheet or copy), so analytics can tell how its link was passed on.
function markChannel(message, via) {
  try {
    return message.replace(/https?:\/\/\S+$/, (link) => {
      const url = new URL(link);
      url.searchParams.set('via', via);
      return url.toString();
    });
  } catch {
    return message;
  }
}

async function copyInvite(rawMessage, field, status, isCurrent, report) {
  const message = markChannel(rawMessage, 'copy');
  const copied = () => {
    report('copied');
    showToast('הקישור הועתק.');
  };
  delete status.dataset.tone;
  status.textContent = '';
  try {
    await navigator.clipboard.writeText(message);
    if (!isCurrent()) return;
    field.hidden = true;
    copied();
  } catch {
    if (!isCurrent()) return;
    field.value = message;
    field.hidden = false;
    try {
      field.focus();
      field.select();
      field.setSelectionRange(0, field.value.length);
      if (document.execCommand?.('copy')) {
        copied();
        return;
      }
    } catch {
      // Clipboard access varies with browser permissions and preview contexts.
    }
    report('manual');
    status.dataset.tone = 'info';
    status.textContent = 'אפשר להעתיק את הקישור מהשדה.';
  }
}

// Opens the native share sheet, and copies the invitation where that is not possible.
export async function shareInvite(message, field, status, isCurrent, report = () => {}) {
  if (navigator.share) {
    try {
      await navigator.share({ text: markChannel(message, 'share') });
      report('native');
      return;
    } catch (error) {
      if (error?.name === 'AbortError') return report('cancelled');
    }
  }
  if (isCurrent()) await copyInvite(message, field, status, isCurrent, report);
}

function fillDonutRain(screen, rain) {
  const width = rain.clientWidth || 390;
  const viewport = globalThis.innerHeight || 800;
  const size = Math.min(74, Math.max(56, width * .16));
  const pileHeight = Math.round(Math.min(230, Math.max(150, viewport * .24)));
  screen.style.setProperty('--pile-height', `${pileHeight}px`);
  // Overlapping, staggered rows leave no gaps once everything has landed.
  const stepX = size * .52;
  const stepY = size * .42;
  const rows = Math.ceil((pileHeight - size * .6) / stepY) + 1;
  const columns = Math.ceil(width / stepX) + 1;
  let previous = -1;

  for (let row = 0; row < rows; row++) {
    const top = row === rows - 1;
    for (let column = 0; column < columns; column++) {
      const x = column * stepX + (row % 2 ? stepX / 2 : 0) + (Math.random() - .5) * size * .16;
      const y = row * stepY - size * .24 + (Math.random() - .5) * size * (top ? .34 : .14);
      let design = Math.floor(Math.random() * 12);
      if (design === previous) design = (design + 5) % 12;
      previous = design;

      const donut = element('span', 'falling-donut icon-art');
      paintIcon(donut, design);
      const own = size * (.94 + Math.random() * .22);
      // Mostly random timing, with a slight bias so lower layers tend to land first.
      const delay = 150 + Math.random() * 3200 + row * 260;
      donut.style.setProperty('--fall-size', `${own}px`);
      donut.style.setProperty('--fall-x', `${x / width * 100}%`);
      donut.style.setProperty('--pile-y', `${y}px`);
      donut.style.setProperty('--fall-delay', `${delay}ms`);
      donut.style.setProperty('--fall-duration', `${700 + Math.random() * 650}ms`);
      donut.style.setProperty('--fall-drift', `${(Math.random() - .5) * size * 1.4}px`);
      donut.style.setProperty('--fall-start', `${(Math.random() - .5) * 360}deg`);
      donut.style.setProperty('--fall-turn', `${(Math.random() - .5) * 90}deg`);
      donut.style.setProperty('--fall-bounce', `${-3 - Math.random() * 9}px`);
      donut.style.setProperty('--fall-layer', String(Math.floor(Math.random() * 20) + (rows - row) * 4));
      rain.append(donut);
    }
  }
}

// The all-groups overview screen is hidden from users for now. Set to true to bring back its menu entry.
const showGroupsOverview = false;

export function createDialogs(handlers) {
  const screen = document.getElementById('flow-screen');
  const game = document.querySelector('.shell');
  const dialog = element('dialog', 'app-dialog');
  dialog.dir = 'rtl';
  dialog.setAttribute('aria-labelledby', 'app-dialog-title');
  document.body.append(dialog);
  toastNode();
  let initialFocus;
  let screenFocus;

  function close() {
    if (!screen.hidden) {
      screen.hidden = true;
      screen.replaceChildren();
      game.hidden = false;
      if (screenFocus?.isConnected) screenFocus.focus();
    }
    if (dialog.open) dialog.close();
  }

  function showScreen(view, title, { back } = {}) {
    screenFocus = dialog.open ? initialFocus : document.activeElement;
    if (dialog.open) dialog.close();
    const content = element('div', 'flow-content');
    if (back) content.append(button('חזרה', back, 'flow-back'));
    const art = element('img', 'flow-art');
    art.src = './assets/sufganiyah.webp?v=2';
    art.alt = '';
    art.width = 320;
    art.height = 320;
    const heading = element('h1', '', title);
    heading.id = 'flow-title';
    heading.tabIndex = -1;
    const body = element('div', 'flow-body');
    content.append(art, heading, body);
    const rain = element('div', 'donut-rain');
    rain.setAttribute('aria-hidden', 'true');
    screen.replaceChildren(rain, content);
    screen.dataset.view = view;
    screen.hidden = false;
    game.hidden = true;
    fillDonutRain(screen, rain);
    heading.focus();
    return body;
  }

  function show(title) {
    if (!screen.hidden) close();
    if (!dialog.open) initialFocus = document.activeElement;
    dialog.classList.toggle('is-share-prompt', false);
    const header = element('header', 'dialog-header');
    const heading = element('h2', '', title);
    heading.id = 'app-dialog-title';
    heading.tabIndex = -1;
    header.append(heading);
    const exit = button('×', close, 'dialog-close');
    exit.setAttribute('aria-label', 'סגירה');
    header.append(exit);
    const body = element('div', 'dialog-body');
    dialog.replaceChildren(header, body);
    if (!dialog.open) dialog.showModal();
    heading.focus();
    return body;
  }

  dialog.addEventListener('close', () => {
    if (screen.hidden && !dialog.open && initialFocus?.isConnected) initialFocus.focus();
  });

  function warn(status, warning) {
    if (!warning) return;
    status.dataset.tone = 'error';
    status.textContent = warning;
  }

  // First visit without an invitation: the only way forward is a new group.
  function onboarding({ group, warning, current } = {}) {
    if (group) return pickName({ group, warning, current });
    track('onboarding_view');
    const body = showScreen('onboarding', 'sufganyot');
    const status = statusLine();
    warn(status, warning);
    const actions = element('div', 'dialog-actions');
    actions.append(button('יצירת קבוצה', () => newGroup(), 'primary'));
    body.append(actions, status);
  }

  function newGroup(name = '') {
    track('group_form_view', { first: true });
    const body = showScreen('create', 'יצירת קבוצה חדשה', { back: () => onboarding() });
    const form = element('form');
    const input = nameField(name);
    const groupId = crypto.randomUUID();
    input.addEventListener('input', () => track('group_name_typing', { group: groupId, first: true }), { once: true });
    form.append(field('שם הקבוצה', input));
    formAction(form, 'המשך', statusLine(), async () => {
      const groupName = nameValue(input, 'יש להזין שם.');
      track('group_name_submit', { group: groupId });
      pickName({ newGroup: { id: groupId, name: groupName } });
    });
    body.append(form);
  }

  // Shown once, right after a new player has named themselves in their first group.
  function sharePrompt(created) {
    const body = show('שלח קישור להצטרפות');
    dialog.classList.toggle('is-share-prompt', true);
    initialFocus = document.getElementById('share-group');
    track('share_prompt_view', { group: created.id });
    const field = inviteField();
    const status = statusLine();
    let attempt = 0;
    let closeTimer;
    const send = button('שליחה', async () => {
      const current = ++attempt;
      // The share sheet opens over this popup, which closes itself three seconds later.
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        // A copy that needs manual selection keeps the popup, so the link stays reachable.
        if (current === attempt && body.isConnected && field.hidden) close();
      }, 3000);
      track('share_click', { group: created.id, source: 'first_group' });
      await shareInvite(handlers.inviteText(created), field, status, () => current === attempt && body.isConnected,
        (method) => track('share_result', { group: created.id, method, source: 'first_group' }));
    }, 'primary share-prompt-button');
    body.append(
      element('p', 'share-prompt-text', 'שלח קישור להצטרפות'),
      send, field, status
    );
    send.focus();
  }

  // Joining through a link, or naming yourself in a group you are creating.
  function pickName({ group, newGroup: created, warning, current }) {
    const members = group?.members ?? [];
    const body = showScreen(group ? 'onboarding' : 'create', 'בחר כינוי', {
      back: created ? () => newGroup(created.name) : undefined
    });
    const target = group?.id ?? created?.id;
    const flow = created ? 'create' : 'invite';
    track('name_view', { group: target, flow });
    const groupName = group?.name ?? created?.name;
    if (groupName) body.append(element('p', 'flow-group', `קבוצת ${groupName}`));
    const form = element('form');
    const input = nameField();
    input.setAttribute('aria-label', 'בחר כינוי');
    input.placeholder = members.length ? 'כינוי קיים או כינוי חדש' : 'הכינוי שלי';
    const list = element('div', 'name-options');
    list.hidden = true;
    const hint = element('p', 'name-hint');
    hint.setAttribute('role', 'status');
    const picker = iconPicker(current ? iconOf(current) : Math.floor(Math.random() * iconCount));
    const status = statusLine();
    let match = null;
    let matched = false;
    const ownIcon = { value: picker.value };

    const options = members.map((member) => {
      const option = element('button', 'name-option');
      option.type = 'button';
      option.append(handlers.participantAvatar(member, 'dialog-avatar'), element('bdi', '', member.name));
      option.addEventListener('click', () => {
        input.value = member.name;
        update();
        list.hidden = true;
      });
      list.append(option);
      return { member, option };
    });

    function update() {
      const typed = nameKey(input.value);
      match = members.find((member) => nameKey(member.name) === typed) ?? null;
      let visible = 0;
      for (const { member, option } of options) {
        option.hidden = !nameKey(member.name).includes(typed);
        if (!option.hidden) visible++;
      }
      list.hidden = visible === 0;
      if (match && !matched) {
        ownIcon.value = picker.value;
        picker.set(iconOf(match));
        matched = true;
      } else if (match) {
        picker.set(iconOf(match));
      } else if (matched) {
        picker.set(ownIcon.value);
        matched = false;
      }
      hint.textContent = match ? `הכינוי כבר בקבוצה. הכניסה תהיה בתור ${match.name}.` : '';
      const submit = form.querySelector('.dialog-button.primary');
      if (submit) submit.textContent = created ? 'יצירת קבוצה' : match ? `כניסה בתור ${match.name}` : 'הצטרפות לקבוצה';
    }

    input.addEventListener('input', update);
    input.addEventListener('input', () => track('name_typing', { group: target, flow }), { once: true });
    picker.node.addEventListener('click', () => track('icon_pick', { group: target, flow }), { once: true });
    input.addEventListener('focus', update);
    form.append(input, list, hint);
    form.append(picker.node);
    formAction(form, created ? 'יצירת קבוצה' : 'הצטרפות לקבוצה', status, async () => {
      const name = nameValue(input);
      track('name_submit', { group: target, flow });
      if (created) {
        await handlers.createProfileAndGroup(name, picker.value, created);
      } else {
        await handlers.enterGroup({ group: group.id, name, icon: picker.value, member: match });
      }
      if (body.isConnected) {
        // Only the first group of a new player ends here; later groups use createGroup.
        if (created) sharePrompt(created);
        else close();
      }
    });
    if (group) form.append(privacyNotice());
    warn(status, warning);
    body.append(form);
  }

  function profile() {
    const { me, board } = handlers.getState();
    track('profile_open');
    const others = board.filter((member) => member.id !== me.id);
    const body = show('הפרופיל שלי');
    const nameForm = element('form');
    const input = nameField(me.name);
    const avatar = handlers.participantAvatar(me, 'dialog-avatar');
    const picker = iconPicker(iconOf(me));
    const box = element('span', 'name-box');
    box.append(avatar, input);
    const identity = field('הכינוי שלי', box);
    const list = element('div', 'name-options');
    list.hidden = true;
    const hint = element('p', 'name-hint');
    hint.setAttribute('role', 'status');
    let match = null;
    // My own picture choice, kept while another participant's picture is on show.
    let ownIcon = picker.value;

    const options = others.map((member) => {
      const option = element('button', 'name-option');
      option.type = 'button';
      option.append(handlers.participantAvatar(member, 'dialog-avatar'), element('bdi', '', member.name));
      option.addEventListener('click', () => {
        input.value = member.name;
        update();
        list.hidden = true;
      });
      list.append(option);
      return { member, option };
    });

    function update() {
      const typed = nameKey(input.value);
      const found = others.find((member) => nameKey(member.name) === typed) ?? null;
      if (found !== match) {
        if (!match) ownIcon = picker.value;
        picker.set(found ? iconOf(found) : ownIcon);
        paintIcon(avatar, picker.value);
        match = found;
      }
      // The untouched own name offers everyone in the group.
      const all = typed === nameKey(me.name);
      let visible = 0;
      for (const { member, option } of options) {
        option.hidden = !all && !nameKey(member.name).includes(typed);
        if (!option.hidden) visible++;
      }
      list.hidden = visible === 0;
      hint.textContent = match ? `השמירה תעביר אותך לפרופיל של ${match.name}.` : '';
      const submit = nameForm.querySelector('.dialog-button.primary');
      if (submit) submit.textContent = match ? `מעבר לפרופיל של ${match.name}` : 'שמירה';
    }

    input.addEventListener('focus', () => {
      input.select();
      update();
    });
    input.addEventListener('input', update);
    picker.node.addEventListener('click', () => paintIcon(avatar, picker.value));
    nameForm.append(identity, list, hint, picker.node);
    const nameStatus = statusLine();
    formAction(nameForm, 'שמירה', nameStatus, async () => {
      const name = nameValue(input);
      if (match) {
        const target = match;
        await handlers.switchProfile(target, picker.value);
        if (body.isConnected) close();
        showToast(`עברת לפרופיל של ${target.name}.`, 2000);
      } else {
        await handlers.saveProfile(name, picker.value);
        showToast('נשמר.', 2000);
      }
    });
    body.append(nameForm);
  }

  const side = element('dialog', 'side-menu');
  side.dir = 'rtl';
  side.setAttribute('aria-label', 'תפריט');
  document.body.append(side);
  // A tap on the dimmed page, outside the panel, closes the menu.
  side.addEventListener('click', (event) => {
    if (event.target === side) side.close();
  });

  // The menu behind the header profile button.
  function menu() {
    const exit = button('×', () => side.close(), 'dialog-close');
    exit.setAttribute('aria-label', 'סגירה');
    const choose = (text, open) => button(text, () => {
      side.close();
      open();
    }, 'menu-item');
    const contact = element('a', 'dialog-button menu-item', 'צור קשר');
    contact.href = instagramUrl;
    contact.target = '_blank';
    contact.rel = 'noopener noreferrer';
    contact.addEventListener('click', () => side.close());
    const panel = element('nav', 'side-panel');
    panel.append(exit, choose('הפרופיל שלי', profile), contact);
    if (showGroupsOverview) panel.append(choose('תמונת מצב - כל הקבוצות', competition));
    side.replaceChildren(panel);
    side.showModal();
  }

  // A screen of its own, laid out like the ranking of a group.
  function competition() {
    screenFocus = document.activeElement;
    const heading = element('h1', '', 'תמונת מצב - כל הקבוצות');
    heading.id = 'flow-title';
    heading.tabIndex = -1;
    const header = element('header', 'competition-header');
    header.append(button('חזרה', close, 'flow-back'), heading);
    const body = element('div', 'competition-body');
    const status = statusLine();
    const list = element('ol', 'group-board');
    list.setAttribute('aria-label', 'דירוג קבוצות');
    const retry = button('ניסיון נוסף', () => void load());
    retry.hidden = true;
    body.append(status, retry, list);
    screen.replaceChildren(header, body);
    screen.dataset.view = 'competition';
    screen.hidden = false;
    game.hidden = true;
    heading.focus();
    async function load() {
      retry.hidden = true;
      delete status.dataset.tone;
      status.textContent = 'טוען...';
      try {
        const groups = await handlers.loadGroups();
        list.replaceChildren(...groups.map(handlers.groupRow));
        status.textContent = groups.length ? '' : 'עדיין אין קבוצות.';
      } catch {
        status.dataset.tone = 'error';
        status.textContent = 'לא הצלחנו לטעון את הקבוצות.';
        retry.hidden = false;
      }
    }
    void load();
  }

  let syncCounts = () => {};

  // Plus and minus for one food of my own count. Every tap is saved right away.
  function countStepper(food) {
    track('stepper_open', { food });
    const donut = food === 'donuts';
    const body = show(donut ? 'סופגניות' : 'לביבות');
    const one = donut ? 'סופגנייה' : 'לביבה';
    const value = element('strong', 'stepper-value');
    value.setAttribute('role', 'status');
    value.setAttribute('aria-atomic', 'true');
    const status = statusLine();
    const control = (sign, delta, label) => {
      const node = button(sign, async () => {
        status.textContent = '';
        delete status.dataset.tone;
        if (await handlers.changeCount(food, delta)) return;
        status.dataset.tone = 'error';
        status.textContent = 'החיבור נקטע לפני שקיבלנו אישור שהלחיצה נשמרה.';
      }, delta > 0 ? 'stepper-button primary' : 'stepper-button');
      node.setAttribute('aria-label', label);
      return node;
    };
    const minus = control('−', -1, `הורדת ${one}`);
    const plus = control('+', 1, `הוספת ${one}`);
    const stepper = element('div', 'count-stepper');
    stepper.dir = 'ltr';
    stepper.append(minus, value, plus);
    body.append(stepper, status);
    syncCounts = () => {
      if (!body.isConnected) return;
      const count = handlers.countOf(food);
      handlers.foodTag(food, count, value);
      minus.disabled = count <= 0;
    };
    syncCounts();
  }

  function createGroup() {
    track('group_form_view', { first: false });
    const body = showScreen('create', 'יצירת קבוצה חדשה', { back: close });
    const form = element('form');
    const input = nameField();
    const status = statusLine();
    const groupId = crypto.randomUUID();
    input.addEventListener('input', () => track('group_name_typing', { group: groupId, first: false }), { once: true });
    form.append(field('שם הקבוצה', input));
    formAction(form, 'יצירת קבוצה', status, async () => {
      await handlers.createGroup(nameValue(input, 'יש להזין שם.'), groupId);
      if (body.isConnected) {
        close();
        document.getElementById('share-group').focus();
      }
    }, screen.querySelector('.flow-back'));
    body.append(form);
  }

  return { close, countStepper, createGroup, menu, onboarding, profile, syncCounts: () => syncCounts() };
}
