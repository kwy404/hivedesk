// The assistant glow: a calm multicolor edge around the window (desktop) or the phone screen (Android) while the
// assistant listens, thinks or speaks, and a ribbon orb for voice mode and the empty chat. Same art as the site.
// Cheap by design: the edge exists only while a state is on, it animates transform only, everything pauses when
// the page is hidden, and weak hardware (reduced motion, little memory, few cores, html[data-motion] light or
// minimal) gets the light version: no blur, no spin, a still ring.
// Usage: assist('chat', 'thinking') ... assist('chat', null); ribbonOrb({ size: 120 }) returns an element.

const STATES = ['listening', 'thinking', 'speaking'];
const RANK = { thinking: 1, listening: 2, speaking: 3 };
const on = new Map();
let edge = null;
let styled = false;

const CSS = `
.hd-edge{position:fixed;inset:0;z-index:2147483000;pointer-events:none;border-radius:var(--hd-er,14px);overflow:hidden;contain:strict;opacity:0;transition:opacity .4s cubic-bezier(.22,1,.36,1)}
html[data-assist] .hd-edge{opacity:var(--hd-glow,.8)}
html[data-assist="thinking"] .hd-edge{--hd-glow:.5}
.hd-edge-core,.hd-edge-bloom{position:absolute;inset:0;border-radius:inherit;overflow:hidden}
.hd-edge-core{padding:2px;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
.hd-edge-bloom{filter:blur(16px);opacity:.5;-webkit-mask:linear-gradient(90deg,#000,transparent 48px,transparent calc(100% - 48px),#000),linear-gradient(180deg,#000,transparent 48px,transparent calc(100% - 48px),#000);mask:linear-gradient(90deg,#000,transparent 48px,transparent calc(100% - 48px),#000),linear-gradient(180deg,#000,transparent 48px,transparent calc(100% - 48px),#000)}
.hd-edge i{position:absolute;left:50%;top:50%;width:160vmax;height:160vmax;margin:-80vmax 0 0 -80vmax;will-change:transform;background:conic-gradient(from 0deg,#5ac8ff,#8a6bff 18%,transparent 28%,#ff5fa8 40%,#ffa45c 52%,transparent 62%,#45e0c0 74%,#5ac8ff 86%,transparent 94%,#5ac8ff);animation:hd-sspin 9s linear infinite;animation-play-state:paused}
html[data-assist] .hd-edge i{animation-play-state:running}
html[data-assist="speaking"] .hd-edge i{animation-duration:5s}
.hd-edge-bloom i{animation-duration:13s;animation-direction:reverse}
@keyframes hd-sspin{to{transform:rotate(360deg)}}
.hd-orb{position:relative;display:inline-block;width:var(--os,120px);height:var(--os,120px);border-radius:50%;contain:layout paint;flex:none}
.hd-orb-halo{position:absolute;inset:-26%;border-radius:50%;background:radial-gradient(closest-side,rgb(138 107 255/.3),rgb(90 200 255/.12) 55%,transparent);animation:hd-shalo 8s ease-in-out infinite}
.hd-orb-in{position:absolute;inset:0;border-radius:50%;overflow:hidden;background:radial-gradient(circle at 50% 55%,#0d0e14,#000 70%);transform:translateZ(0)}
.hd-orb-in i{position:absolute;inset:6%;border-radius:50%;border:solid transparent;mix-blend-mode:screen;will-change:transform}
.hd-orb-in .r1{border-width:7px 0 2px;border-top-color:#5ac8ff;border-bottom-color:#fff;filter:blur(3px);animation:hd-sr1 8s linear infinite}
.hd-orb-in .r2{inset:10%;border-width:2px 8px 0 0;border-right-color:#8a6bff;border-top-color:#ff5fa8;filter:blur(4px);animation:hd-sr2 10s linear infinite}
.hd-orb-in .r3{inset:14%;border-width:0 0 9px 3px;border-bottom-color:#ffa45c;border-left-color:#ff5fa8;filter:blur(4px);animation:hd-sr3 12s linear infinite}
.hd-orb-in .r4{inset:20%;border-width:6px 0 0 6px;border-top-color:#45e0c0;border-left-color:#5ac8ff;filter:blur(5px);animation:hd-sr4 14s linear infinite}
.hd-orb-glass{position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle at 34% 26%,rgb(255 255 255/.5),rgb(255 255 255/.06) 22%,transparent 42%),radial-gradient(circle,transparent 58%,rgb(255 255 255/.12) 72%,rgb(255 255 255/.35) 100%);box-shadow:inset 0 0 0 1px rgb(255 255 255/.12)}
.hd-orb[data-state="listening"] .hd-orb-in i,.hd-orb[data-state="speaking"] .hd-orb-in i{animation-duration:3.2s}
.hd-orb[data-state="thinking"] .hd-orb-in i{animation-duration:5s}
.hd-orb[data-state="speaking"] .hd-orb-halo{animation-duration:1.6s}
.hd-orb[data-state="idle"] *{animation-play-state:paused}
@keyframes hd-sr1{0%{transform:rotate(0) scaleY(.42)}50%{transform:rotate(180deg) scaleY(.9)}100%{transform:rotate(360deg) scaleY(.42)}}
@keyframes hd-sr2{0%{transform:rotate(60deg) scaleX(.5)}50%{transform:rotate(-120deg) scaleX(.95)}100%{transform:rotate(-300deg) scaleX(.5)}}
@keyframes hd-sr3{0%{transform:rotate(120deg) scaleY(.7)}50%{transform:rotate(300deg) scaleY(.35)}100%{transform:rotate(480deg) scaleY(.7)}}
@keyframes hd-sr4{0%{transform:rotate(0) scale(.8,.45)}50%{transform:rotate(-180deg) scale(.6,.9)}100%{transform:rotate(-360deg) scale(.8,.45)}}
@keyframes hd-shalo{50%{transform:scale(1.08);opacity:.75}}
html.hd-lite .hd-edge-bloom{filter:none;opacity:.25}
html.hd-lite .hd-edge i,html.hd-lite .hd-orb *,html.hd-hidden .hd-edge i,html.hd-hidden .hd-orb *{animation-play-state:paused!important}
html.hd-lite .hd-orb-in i{filter:none}
@media (prefers-reduced-motion:reduce){.hd-edge i,.hd-orb *{animation:none!important}}
@media (forced-colors:active){.hd-edge{display:none}}
@media print{.hd-edge{display:none}}
`;

function doc() { return globalThis.document || null; }

/** True on weak hardware or when the user asked for less motion: the light version. */
export function liteGlow(env = globalThis) {
  const nav = env.navigator || {};
  const d = env.document?.documentElement;
  const motion = d?.dataset?.motion;
  if (motion === 'minimal' || motion === 'light') return true;
  try { if (env.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true; } catch { /* old engines */ }
  return (nav.deviceMemory && nav.deviceMemory <= 3) || (nav.hardwareConcurrency && nav.hardwareConcurrency <= 4) || false;
}

function ensure() {
  const d = doc();
  if (!d || !d.body) return null;
  if (!styled) {
    styled = true;
    const s = d.createElement('style');
    s.dataset.siri = '';
    s.textContent = CSS;
    d.head.append(s);
    d.documentElement.classList.toggle('hd-lite', !!liteGlow());
    d.addEventListener('visibilitychange', () => d.documentElement.classList.toggle('hd-hidden', d.hidden));
  }
  if (!edge || !edge.isConnected) {
    edge = d.createElement('div');
    edge.className = 'hd-edge';
    edge.setAttribute('aria-hidden', 'true');
    edge.innerHTML = '<span class="hd-edge-bloom"><i></i></span><span class="hd-edge-core"><i></i></span>';
    d.body.append(edge);
  }
  return edge;
}

/** The strongest state among all sources (speaking over listening over thinking), or '' when none. */
export function topState(map = on) {
  let best = '';
  for (const s of map.values()) if ((RANK[s] || 0) > (RANK[best] || 0)) best = s;
  return best;
}

/**
 * Sets what one source (chat, voice, live...) is doing. A falsy or unknown state clears that source.
 * The edge shows while any source is on and goes away (paused, no animation cost) when none is.
 */
export function assist(source, state) {
  const key = String(source || 'app');
  if (STATES.includes(state)) on.set(key, state); else on.delete(key);
  const d = doc();
  if (!d) return topState();
  const top = topState();
  if (top) { ensure(); d.documentElement.dataset.assist = top; } else delete d.documentElement.dataset.assist;
  return top;
}

/** Maps the voice states of the app (hearing, talking, idle...) to the three glow states. */
export function glowOf(state) {
  const s = String(state || '');
  if (['listening', 'hearing', 'dormant'].includes(s)) return s === 'dormant' ? '' : 'listening';
  if (['thinking', 'working'].includes(s)) return 'thinking';
  if (['speaking', 'talking'].includes(s)) return 'speaking';
  return '';
}

/** The ribbon orb element; call el.setState('idle' | 'listening' | 'thinking' | 'speaking'). */
export function ribbonOrb({ size = 120, state = 'idle' } = {}) {
  const d = doc();
  ensure();
  const el = d.createElement('span');
  el.className = 'hd-orb';
  el.setAttribute('aria-hidden', 'true');
  el.style.setProperty('--os', `${Math.max(16, Math.round(Number(size) || 120))}px`);
  el.innerHTML = '<span class="hd-orb-halo"></span><span class="hd-orb-in"><i class="r1"></i><i class="r2"></i><i class="r3"></i><i class="r4"></i></span><span class="hd-orb-glass"></span>';
  el.setState = (s) => { el.dataset.state = glowOf(s) || (s === 'idle' ? 'idle' : 'calm'); };
  el.setState(state);
  return el;
}
