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

function donutLandingHeight(x, size, pile) {
  let center = size / 2 - 5;
  for (const settled of pile) {
    const distance = Math.abs(x - settled.x);
    const contact = (size + settled.size) * .34;
    if (distance < contact) {
      center = Math.max(center, settled.center + Math.sqrt(contact ** 2 - distance ** 2) * .8);
    }
  }
  return center;
}

function fillDonutRain(rain) {
  const width = rain.clientWidth || 390;
  const count = Math.min(38, Math.max(23, Math.round(width / 17)));
  const pile = [];

  for (let index = 0; index < count; index++) {
    const size = Math.min(66, Math.max(46, width * .135)) * (.83 + Math.random() * .45);
    let x = width * (.03 + Math.random() * .94);
    let center = donutLandingHeight(x, size, pile);

    // Keep the pile below the form by looking for a lower landing spot when it gets tall.
    for (let attempt = 0; attempt < 12 && center + size / 2 > 168; attempt++) {
      const nextX = width * (.03 + Math.random() * .94);
      const nextCenter = donutLandingHeight(nextX, size, pile);
      if (nextCenter < center) {
        x = nextX;
        center = nextCenter;
      }
    }
    pile.push({ x, center, size });

    const donut = element('img', 'falling-donut');
    donut.src = './assets/sufganiyah.webp?v=2';
    donut.alt = '';
    donut.width = 320;
    donut.height = 320;
    const landing = 850 + index * 66 + Math.random() * 56;
    const duration = 570 + Math.random() * 400;
    donut.style.setProperty('--fall-size', `${size}px`);
    donut.style.setProperty('--fall-x', `${x / width * 100}%`);
    donut.style.setProperty('--pile-y', `${center - size / 2}px`);
    donut.style.setProperty('--fall-delay', `${landing - duration * .84}ms`);
    donut.style.setProperty('--fall-duration', `${duration}ms`);
    donut.style.setProperty('--fall-drift', `${(Math.random() - .5) * size * 1.7}px`);
    donut.style.setProperty('--fall-start', `${(Math.random() - .5) * 420}deg`);
    donut.style.setProperty('--fall-turn', `${(Math.random() - .5) * 130}deg`);
    donut.style.setProperty('--fall-bounce', `${-3 - Math.random() * 10}px`);
    rain.append(donut);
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
    const rain = view === 'onboarding' ? element('div', 'donut-rain') : null;
    if (rain) {
      rain.setAttribute('aria-hidden', 'true');
      screen.replaceChildren(rain, content);
    } else {
      screen.replaceChildren(content);
    }
    screen.dataset.view = view;
    screen.hidden = false;
    game.hidden = true;
    if (rain) fillDonutRain(rain);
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

  function onboarding({ group, warning } = {}) {
    const title = group ? (group.name ? `הצטרפות לקבוצה ${group.name}` : 'הצטרפות לקבוצה') : 'איך קוראים לך?';
    const body = showScreen('onboarding', title);
    const form = element('form');
    const input = nameField();
    input.autocomplete = 'nickname';
    const status = statusLine();
    form.append(field('השם שלך', input));
    formAction(form, group ? 'הצטרפות לקבוצה' : 'כניסה', status, async () => {
      await handlers.createProfile(nameValue(input), group?.id);
      if (body.isConnected) close();
    });
    if (warning) {
      status.dataset.tone = 'error';
      status.textContent = warning;
    }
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
    const profile = element('div', 'dialog-profile');
    profile.append(handlers.participantAvatar(me.id, 'dialog-avatar'), field('השם שלי', input));
    nameForm.append(profile);
    const nameStatus = statusLine();
    formAction(nameForm, 'שמירת שם', nameStatus, async () => {
      await handlers.renameProfile(nameValue(input));
      nameStatus.textContent = 'השם נשמר.';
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
      person.append(handlers.participantAvatar(member.id, 'dialog-avatar'), element('bdi', '', member.name));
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
