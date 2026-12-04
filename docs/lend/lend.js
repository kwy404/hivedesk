// The lend link page. It reads the six words from the hash and shows them with the --join command.
// "Lend your PC" links carry #w=a-b-c-d-e-f and "Code together" links carry #cw=a-b-c-d-e-f.
// Nothing leaves the page: the part after # is never sent to a server.
const V = window.V;
const m = /(?:^|[#&?])(c?w)=([A-Za-z-]+)/.exec(location.hash);
const key = m ? m[1].toLowerCase() : 'w';
const words = m ? m[2].split('-').filter(Boolean).map((w) => w.toLowerCase()) : [];
const link = `https://kwy404.github.io/hivedesk/lend/#${key}=${words.join('-')}`;

const LEND = V.reactive({
  words: words.length === 6 ? words : [],
  collab: key === 'cw',
  command: `npx hivedesk --join "${link}"`,
  copied: false,
  async copy() {
    try {
      await navigator.clipboard.writeText(LEND.command);
      LEND.copied = true;
      setTimeout(() => { LEND.copied = false; }, 2000);
    } catch {
      LEND.copied = false;
    }
  },
});

Object.assign(V.config.globals, { LEND });
V.start();
