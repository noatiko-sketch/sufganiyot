const previewOrigin = "https://animated-guacamole-w99gwjwj96vc5j4r-3000.app.github.dev";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function restorePreviewProfile() {
  if (location.hash !== '#move-profile') return;
  const previous = window.opener;
  history.replaceState(null, '', location.pathname + location.search);
  if (!previous || localStorage.getItem('hanukkah.player')) return;

  await new Promise(resolve => {
    const timer = setTimeout(finish, 3500);
    function finish() {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      resolve();
    }
    function receive(event) {
      const profile = event.data;
      if (event.origin !== previewOrigin || event.source !== previous
        || profile?.type !== 'sufganiyot-profile' || typeof profile.player !== 'string'
        || !uuid.test(profile.player)) return;
      localStorage.setItem('hanukkah.player', profile.player);
      if (typeof profile.group === 'string' && uuid.test(profile.group)) {
        localStorage.setItem('hanukkah.group', profile.group);
      }
      finish();
    }
    window.addEventListener('message', receive);
    previous.postMessage('sufganiyot-profile-ready', previewOrigin);
  });
}
