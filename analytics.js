// Anonymous usage events. No names, no IP addresses, and no link to the player key.
// Tracking must never break the game, so every browser access is guarded.
import { service } from './config.js';

const endpoint = `${service.rpcBase || `${service.url?.replace(/\/+$/, '')}/rest/v1/rpc`}`.replace(/\/+$/, '') + '/game_track';
const queue = [];
let timer = null;

function attempt(read, fallback = null) {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
}

const params = attempt(() => new URL(location.href).searchParams, new URLSearchParams());
if (params.get('internal') === '1') attempt(() => localStorage.setItem('hanukkah.internal', '1'));
if (params.get('internal') === '0') attempt(() => localStorage.removeItem('hanukkah.internal'));

const known = attempt(() => localStorage.getItem('hanukkah.device'));
const device = known || crypto.randomUUID();
if (!known) attempt(() => localStorage.setItem('hanukkah.device', device));
const stored = attempt(() => sessionStorage.getItem('hanukkah.session'));
const session = stored || crypto.randomUUID();
if (!stored) attempt(() => sessionStorage.setItem('hanukkah.session', session));

const agent = attempt(() => navigator.userAgent, '');
const referrer = attempt(() => new URL(document.referrer).hostname, '');

function browserName() {
  if (/Instagram/i.test(agent)) return 'instagram';
  if (/FBAN|FBAV/i.test(agent)) return 'facebook';
  if (/WhatsApp/i.test(agent)) return 'whatsapp';
  if (/CriOS|Chrome/i.test(agent)) return 'chrome';
  if (/Safari/i.test(agent)) return 'safari';
  return 'other';
}

function osName() {
  if (/iPhone|iPad|iPod/i.test(agent)) return 'ios';
  if (/Android/i.test(agent)) return 'android';
  return 'desktop';
}

// Where this visit came from: campaign tags first, then an invitation, then the referring site.
function arrival() {
  const tagged = params.get('utm_source');
  if (tagged) return { source: tagged, medium: params.get('utm_medium'), campaign: params.get('utm_campaign') };
  if (params.get('fbclid') || params.get('igshid')) return { source: 'meta' };
  if (params.get('group')) return { source: 'invite', medium: ['share', 'copy'].includes(params.get('via')) ? params.get('via') : null };
  if (referrer && referrer !== attempt(() => new URL(location.href).hostname)) return { source: referrer };
  return null;
}

const arrived = arrival();
if (arrived) attempt(() => sessionStorage.setItem('hanukkah.arrival', JSON.stringify(arrived)));
const origin = arrived || attempt(() => JSON.parse(sessionStorage.getItem('hanukkah.arrival'))) || { source: 'direct' };

function context() {
  return {
    device,
    session,
    ...origin,
    referrer,
    browser: browserName(),
    os: osName(),
    new_device: !known,
    internal: attempt(() => localStorage.getItem('hanukkah.internal')) === '1'
  };
}

function flush() {
  clearTimeout(timer);
  timer = null;
  if (!queue.length) return;
  const events = queue.splice(0, 30);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (service.key) headers.apikey = service.key;
    fetch(endpoint, {
      method: 'POST',
      headers,
      keepalive: true,
      body: JSON.stringify({ p_context: context(), p_events: events })
    }).catch(() => {});
  } catch {}
  if (queue.length) flush();
}

export function track(name, { group = null, ...props } = {}) {
  queue.push({ name, group, props });
  timer ??= setTimeout(flush, 800);
}

let visibleSince = Date.now();
attempt(() => document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    track('page_leave', { seconds: Math.round((Date.now() - visibleSince) / 1000) });
    flush();
  } else {
    visibleSince = Date.now();
  }
}));
attempt(() => addEventListener('pagehide', flush));
attempt(() => addEventListener('error', (event) => track('js_error', {
  message: String(event.message).slice(0, 160), line: event.lineno
})));
attempt(() => addEventListener('unhandledrejection', (event) => track('js_error', {
  message: String(event.reason?.code || event.reason?.message || event.reason).slice(0, 160)
})));
