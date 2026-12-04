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

function countField(name, value) {
  const input = element('input');
  input.type = 'number';
  input.name = name;
  input.value = String(value);
  input.min = '0';
  input.max = String(Number.MAX_SAFE_INTEGER);
  input.step = '1';
  input.inputMode = 'numeric';
  input.required = true;
  return input;
}

function section(title) {
  const node = element('section', 'dialog-section');
  node.append(element('h3', '', title));
  return node;
}

function statusLine() {
  const line = element('p', 'dialog-status');
  line.setAttribute('role', 'status');
  return line;
}

const errorMessages = new Map([
  ['group_not_found', 'הקבוצה לא נמצאה.'],
  ['group_owner_required', 'רק מנהל הקבוצה יכול לבצע את הפעולה.'],
  ['removed_from_group', 'מנהל הקבוצה הסיר אותך מהקבוצה.'],
  ['invalid_image', 'לא הצלחנו לשמור את התמונה שבחרת.'],
  ['invalid_name', 'יש להזין שם באורך של עד 64 תווים.'],
  ['name_taken', 'השם הזה תפוס, בחר שם אחר'],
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

function imageData(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject({ publicMessage: 'לא הצלחנו לפתוח את התמונה שבחרת.' });
    };
    image.onload = () => {
      URL.revokeObjectURL(url);
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!width || !height) {
        reject({ publicMessage: 'לא הצלחנו לפתוח את התמונה שבחרת.' });
        return;
      }
      try {
        const output = document.createElement('canvas');
        const scale = Math.min(1, 320 / Math.max(width, height));
        output.width = Math.max(1, Math.round(width * scale));
        output.height = Math.max(1, Math.round(height * scale));
        const drawing = output.getContext('2d');
        drawing.fillStyle = '#fff';
        drawing.fillRect(0, 0, output.width, output.height);
        drawing.drawImage(image, 0, 0, output.width, output.height);
        const webp = output.toDataURL('image/webp', 0.8);
        resolve(webp.startsWith('data:image/webp') ? webp : output.toDataURL('image/jpeg', 0.8));
      } catch {
        reject({ publicMessage: 'לא הצלחנו לעבד את התמונה שבחרת.' });
      }
    };
    image.src = url;
  });
}

function groupButton(group, action) {
  const control = button('', action, 'dialog-group');
  if (group.image) {
    const thumbnail = element('img', 'dialog-group-image');
    thumbnail.src = group.image;
    thumbnail.alt = '';
    control.append(thumbnail);
  }
  control.append(element('span', '', group.name));
  return control;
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

function nameValue(input) {
  const value = input.value.trim();
  if (!value) throw { publicMessage: 'יש להזין שם.' };
  return value;
}

function countValue(input) {
  const value = input.valueAsNumber;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw { publicMessage: 'יש להזין כמות שלמה מ־0 ומעלה.' };
  }
  return value;
}

export async function copyInvite(input, status, isCurrent) {
  delete status.dataset.tone;
  try {
    await navigator.clipboard.writeText(input.value);
    if (isCurrent()) status.textContent = 'הקישור הועתק.';
  } catch {
    if (!isCurrent()) return;
    input.hidden = false;
    try {
      input.focus();
      input.select();
      input.setSelectionRange(0, input.value.length);
      if (document.execCommand?.('copy')) {
        status.textContent = 'הקישור הועתק.';
        return;
      }
    } catch {
      // Clipboard access varies with browser permissions and preview contexts.
    }
    status.dataset.tone = 'info';
    status.textContent = 'אפשר להעתיק את הקישור מהשדה.';
  }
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

export function createDialogs(handlers) {
  const screen = document.getElementById('flow-screen');
  const game = document.querySelector('.shell');
  const dialog = element('dialog', 'app-dialog');
  dialog.dir = 'rtl';
  dialog.setAttribute('aria-labelledby', 'app-dialog-title');
  document.body.append(dialog);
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
    const rain = view === 'manage' ? null : element('div', 'donut-rain');
    if (rain) {
      rain.setAttribute('aria-hidden', 'true');
      screen.replaceChildren(rain, content);
    } else {
      screen.replaceChildren(content);
    }
    screen.dataset.view = view;
    screen.hidden = false;
    game.hidden = true;
    if (rain) fillDonutRain(screen, rain);
    heading.focus();
    return body;
  }

  function show(title, { back, drawer = false } = {}) {
    if (!screen.hidden) close();
    if (!dialog.open) initialFocus = document.activeElement;
    dialog.classList.toggle('settings-drawer', drawer);
    const header = element('header', 'dialog-header');
    const heading = element('h2', '', title);
    heading.id = 'app-dialog-title';
    heading.tabIndex = -1;
    if (back) header.append(button('חזרה', back, 'dialog-back'));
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
    const body = showScreen('onboarding', 'sufganyot');
    const status = statusLine();
    warn(status, warning);
    const actions = element('div', 'dialog-actions');
    actions.append(button('יצירת קבוצה', () => newGroup(), 'primary'));
    body.append(actions, status);
  }

  function newGroup(name = '') {
    const body = showScreen('create', 'יצירת קבוצה חדשה', { back: () => onboarding() });
    const form = element('form');
    const input = nameField(name);
    const groupId = crypto.randomUUID();
    form.append(field('שם הקבוצה', input));
    formAction(form, 'המשך', statusLine(), async () => {
      const groupName = nameValue(input);
      pickName({ newGroup: { id: groupId, name: groupName } });
    });
    body.append(form);
  }

  // Joining through a link, or naming yourself in a group you are creating.
  function pickName({ group, newGroup: created, warning, current }) {
    const members = group?.members ?? [];
    const body = showScreen(group ? 'onboarding' : 'create', 'בחר שם', {
      back: created ? () => newGroup(created.name) : undefined
    });
    const groupName = group?.name ?? created?.name;
    if (groupName) body.append(element('p', 'flow-group', `קבוצת ${groupName}`));
    const form = element('form');
    const input = nameField();
    input.setAttribute('aria-label', 'בחר שם');
    input.placeholder = members.length ? 'שם קיים או שם חדש' : 'השם שלי';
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
      hint.textContent = match ? `השם כבר בקבוצה. הכניסה תהיה בתור ${match.name}.` : '';
      const submit = form.querySelector('.dialog-button.primary');
      if (submit) submit.textContent = created ? 'יצירת קבוצה' : match ? `כניסה בתור ${match.name}` : 'הצטרפות לקבוצה';
    }

    input.addEventListener('input', update);
    input.addEventListener('focus', update);
    form.append(input, list, hint, picker.node);
    formAction(form, created ? 'יצירת קבוצה' : 'הצטרפות לקבוצה', status, async () => {
      const name = nameValue(input);
      if (created) {
        await handlers.createProfileAndGroup(name, picker.value, created);
      } else {
        await handlers.enterGroup({ group: group.id, name, icon: picker.value, member: match });
      }
      if (body.isConnected) {
        close();
        if (created) document.getElementById('copy-group-link').focus();
      }
    });
    warn(status, warning);
    body.append(form);
  }

  function settings() {
    const body = show('הגדרות', { drawer: true });
    const navigation = element('nav', 'settings-navigation');
    navigation.setAttribute('aria-label', 'הגדרות');
    navigation.append(
      button('הפרופיל שלי', profileSettings, 'dialog-group'),
      button('הקבוצות שלי', groupSettings, 'dialog-group'),
      button('ניהול קבוצות', managedSettings, 'dialog-group')
    );
    body.append(navigation);
  }

  function profileSettings() {
    const { me } = handlers.getState();
    const body = show('הפרופיל שלי', { back: settings });
    const nameForm = element('form');
    const input = nameField(me.name);
    input.autocomplete = 'nickname';
    const avatar = handlers.participantAvatar(me, 'dialog-avatar');
    const picker = iconPicker(iconOf(me));
    picker.node.addEventListener('click', () => paintIcon(avatar, picker.value));
    const profile = element('div', 'dialog-profile');
    profile.append(avatar, field('השם שלי', input));
    nameForm.append(profile, picker.node);
    const nameStatus = statusLine();
    formAction(nameForm, 'שמירה', nameStatus, async () => {
      await handlers.saveProfile(nameValue(input), picker.value);
      nameStatus.textContent = 'נשמר.';
    });
    body.append(nameForm);
  }

  function groupSettings() {
    const state = handlers.getState();
    const body = show('הקבוצות שלי', { back: settings });
    const groupStatus = statusLine();
    let choosing = false;
    for (const group of state.groups) {
      const control = groupButton(group, () => {
        if (choosing) return;
        void runAction(control, groupStatus, async () => {
          choosing = true;
          try {
            await handlers.selectGroup(group.id);
            if (body.isConnected && dialog.open) close();
          } finally {
            choosing = false;
          }
        });
      });
      if (group.id === state.activeGroupId) control.setAttribute('aria-current', 'true');
      body.append(control);
    }
    if (!state.groups.length) body.append(element('p', '', 'עדיין לא הצטרפת לקבוצה.'));
    body.append(groupStatus);
  }

  function managedSettings() {
    const { groups } = handlers.getState();
    const body = show('ניהול קבוצות', { back: settings });
    const managedStatus = statusLine();
    for (const group of groups.filter((item) => item.owner)) {
      const control = groupButton(group, () => {
        void runAction(control, managedStatus, async () => {
          const data = await handlers.getGroup(group.id);
          if (body.isConnected && dialog.open) manageGroup(data);
        });
      });
      body.append(control);
    }
    body.append(button('יצירת קבוצה חדשה', () => createGroup(managedSettings), 'primary'), managedStatus);
  }

  function editCounts(me) {
    const body = show('עריכת הספירה שלי');
    const form = element('form');
    const donuts = countField('donuts', me.donuts);
    const latkes = countField('latkes', me.latkes);
    const status = statusLine();
    form.append(field('סופגניות', donuts), field('לביבות', latkes));
    formAction(form, 'שמירה', status, async () => {
      const nextDonuts = countValue(donuts);
      const nextLatkes = countValue(latkes);
      if (nextDonuts !== me.donuts || nextLatkes !== me.latkes) {
        await handlers.editCounts({
          donuts: nextDonuts === me.donuts ? null : nextDonuts,
          latkes: nextLatkes === me.latkes ? null : nextLatkes
        });
      }
      if (body.isConnected && dialog.open) close();
    });
    body.append(form);
    donuts.focus();
  }

  function createGroup(returnTo) {
    const body = showScreen('create', 'יצירת קבוצה חדשה', {
      back: () => {
        close();
        if (returnTo) returnTo();
      }
    });
    const form = element('form');
    const input = nameField();
    const status = statusLine();
    const groupId = crypto.randomUUID();
    form.append(field('שם הקבוצה', input));
    formAction(form, 'יצירת קבוצה', status, async () => {
      await handlers.createGroup(nameValue(input), groupId);
      if (body.isConnected) {
        close();
        document.getElementById('copy-group-link').focus();
      }
    }, screen.querySelector('.flow-back'));
    body.append(form);
  }

  function manageGroup({ group, members }) {
    const body = showScreen('manage', 'ניהול הקבוצה', { back: managedSettings });
    const form = element('form');
    const input = nameField(group.name);
    const imageInput = element('input');
    imageInput.type = 'file';
    imageInput.accept = 'image/*';
    const imageField = field('תמונת הקבוצה', imageInput);
    const preview = element('img', 'dialog-group-image');
    preview.alt = 'תמונת הקבוצה';
    const imagePreview = element('div', 'group-image-preview');
    const status = statusLine();
    let image = group.image;
    let selection;

    function showImage(source) {
      imagePreview.hidden = !source;
      if (source) preview.src = source;
      else preview.removeAttribute('src');
    }

    const clearImage = button('×', () => {
      selection = undefined;
      image = null;
      imageInput.value = '';
      showImage(null);
      status.textContent = '';
      imageInput.focus();
    }, 'group-image-clear');
    clearImage.setAttribute('aria-label', 'הסרת תמונת הקבוצה');
    imagePreview.append(preview, clearImage);
    showImage(image);

    imageInput.addEventListener('change', () => {
      const file = imageInput.files[0];
      if (!file) return;
      status.textContent = '';
      const next = { file, data: imageData(file) };
      selection = next;
      void next.data.then((source) => {
        if (selection === next) showImage(source);
      }, (error) => {
        if (selection !== next) return;
        selection = undefined;
        imageInput.value = '';
        showImage(image);
        status.dataset.tone = 'error';
        status.textContent = error.publicMessage;
      });
    });

    form.append(field('שם הקבוצה', input), imageField, imagePreview);
    formAction(form, 'שמירת פרטי הקבוצה', status, async () => {
      imageInput.disabled = true;
      clearImage.disabled = true;
      try {
        const file = imageInput.files[0];
        const updatedImage = file
          ? await (selection?.file === file ? selection.data : imageData(file))
          : image;
        await handlers.updateGroup(group.id, { name: nameValue(input), image: updatedImage });
        selection = undefined;
        image = updatedImage;
        showImage(image);
        imageInput.value = '';
        status.textContent = 'פרטי הקבוצה נשמרו.';
      } finally {
        imageInput.disabled = false;
        clearImage.disabled = false;
      }
    }, screen.querySelector('.flow-back'));
    body.append(form);

    const invite = section('קישור הזמנה');
    const inviteStatus = statusLine();
    const inviteInput = element('input', 'dialog-link');
    inviteInput.dir = 'ltr';
    inviteInput.readOnly = true;
    inviteInput.value = handlers.inviteUrl(group.id);
    inviteInput.setAttribute('aria-label', 'קישור להזמנה');
    const copy = button('העתקת קישור', () => {
      void runAction(copy, inviteStatus, () =>
        copyInvite(inviteInput, inviteStatus, () => body.isConnected)
      );
    });
    invite.append(inviteInput, copy, inviteStatus);
    body.append(invite);

    const roster = section('משתתפים');
    const rosterTitle = roster.querySelector('h3');
    rosterTitle.tabIndex = -1;
    const memberStatus = statusLine();
    const meId = handlers.getState().me.id;
    for (const member of members) {
      const row = element('div', 'dialog-row');
      const person = element('div', 'rank-person');
      person.append(handlers.participantAvatar(member, 'dialog-avatar'), element('bdi', '', member.name));
      row.append(person);
      if (member.id !== meId) {
        const remove = button('הוצאה מהקבוצה', () => {
          void runAction(remove, memberStatus, async () => {
            await handlers.removeMember(group.id, member.id);
            row.remove();
            if (body.isConnected) rosterTitle.focus();
            memberStatus.textContent = 'המשתתף הוסר מהקבוצה.';
          });
        }, 'danger');
        remove.setAttribute('aria-label', `הוצאה מהקבוצה: ${member.name}`);
        row.append(remove);
      }
      roster.append(row);
    }
    roster.append(memberStatus);
    body.append(roster);

    const deletion = element('section', 'dialog-section group-deletion');
    const confirmation = element('div', 'group-delete-confirmation');
    confirmation.hidden = true;
    const deleteStatus = statusLine();
    const back = screen.querySelector('.flow-back');
    const removeGroup = button('מחיקת קבוצה', () => {
      removeGroup.hidden = true;
      confirmation.hidden = false;
      cancel.focus();
    }, 'danger');
    const cancel = button('ביטול', () => {
      confirmation.hidden = true;
      removeGroup.hidden = false;
      deleteStatus.textContent = '';
      removeGroup.focus();
    });
    const confirm = button('כן, למחוק את הקבוצה', () => {
      void runAction(confirm, deleteStatus, async () => {
        cancel.disabled = true;
        back.disabled = true;
        try {
          await handlers.deleteGroup(group.id);
          if (body.isConnected) close();
        } finally {
          cancel.disabled = false;
          back.disabled = false;
        }
      });
    }, 'danger');
    const deleteActions = element('div', 'dialog-actions');
    deleteActions.append(cancel, confirm);
    confirmation.append(
      element('p', '', 'הקבוצה וקישור ההזמנה שלה יימחקו. הספירה האישית של המשתתפים תישמר.'),
      deleteActions,
      deleteStatus
    );
    deletion.append(removeGroup, confirmation);
    body.append(deletion);
  }

  return { close, createGroup, editCounts, onboarding, settings };
}
