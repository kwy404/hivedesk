// Toolchain detection: which developer tools this computer has (Node.js, Python, Go, Flutter, Java,
// the Android SDK, Docker, Rust, Git), their versions against the minimum a recipe needs, and the
// install guidance per OS: the official download page always, plus a one-click command where a package
// manager installs it for the current user without a password (winget on Windows, Homebrew on macOS).
// On Linux the command is shown to copy (it needs the administrator password), never run by itself.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { compareVersions } from '../research/semver.js';

/**
 * @typedef {{ id: string, label: string, probes: Array<{ cmd: string, args: string[] }>, re: RegExp, min?: string,
 *   env?: string[], url: string, install: { win32?: string, darwin?: string, linux?: string }, why: string }} Toolchain
 */

/** @type {Record<string, Toolchain>} */
export const TOOLCHAINS = {
  node: {
    id: 'node', label: 'Node.js', probes: [{ cmd: 'node', args: ['--version'] }], re: /v?(\d+\.\d+\.\d+)/, min: '20.19.0',
    url: 'https://nodejs.org/en/download', why: 'JavaScript projects (React, Next.js, Vue, Svelte, Astro, Expo, Electron, Node APIs)',
    install: { win32: 'winget install -e --id OpenJS.NodeJS.LTS', darwin: 'brew install node', linux: 'curl -fsSL https://fnm.vercel.app/install | bash && fnm install --lts' }
  },
  python: {
    id: 'python', label: 'Python', probes: [{ cmd: 'python3', args: ['--version'] }, { cmd: 'python', args: ['--version'] }, { cmd: 'py', args: ['--version'] }], re: /Python (\d+\.\d+(?:\.\d+)?)/, min: '3.10.0',
    url: 'https://www.python.org/downloads/', why: 'FastAPI, Django and Python scripts',
    install: { win32: 'winget install -e --id Python.Python.3.13', darwin: 'brew install python', linux: 'sudo apt install python3 python3-venv' }
  },
  go: {
    id: 'go', label: 'Go', probes: [{ cmd: 'go', args: ['version'] }], re: /go(\d+\.\d+(?:\.\d+)?)/, min: '1.22.0',
    url: 'https://go.dev/dl/', why: 'Go services',
    install: { win32: 'winget install -e --id GoLang.Go', darwin: 'brew install go', linux: 'sudo snap install go --classic' }
  },
  flutter: {
    id: 'flutter', label: 'Flutter SDK', probes: [{ cmd: 'flutter', args: ['--version'] }], re: /Flutter (\d+\.\d+\.\d+)/,
    url: 'https://docs.flutter.dev/get-started/install', why: 'Flutter apps',
    install: { win32: 'winget install -e --id Google.Flutter', darwin: 'brew install --cask flutter', linux: 'sudo snap install flutter --classic' }
  },
  java: {
    id: 'java', label: 'Java JDK 17', probes: [{ cmd: 'java', args: ['-version'] }], re: /version "?(\d+(?:\.\d+){0,2})/, min: '17.0.0',
    url: 'https://adoptium.net/temurin/releases/?version=17', why: 'local Android builds with Gradle',
    install: { win32: 'winget install -e --id EclipseAdoptium.Temurin.17.JDK', darwin: 'brew install --cask temurin@17', linux: 'sudo apt install openjdk-17-jdk' }
  },
  android: {
    id: 'android', label: 'Android SDK', probes: [{ cmd: 'adb', args: ['version'] }], re: /version (\d+\.\d+\.\d+)/, env: ['ANDROID_HOME', 'ANDROID_SDK_ROOT'],
    url: 'https://developer.android.com/studio', why: 'local Android APK builds',
    install: { win32: 'winget install -e --id Google.AndroidStudio', darwin: 'brew install --cask android-studio', linux: 'sudo snap install android-studio --classic' }
  },
  docker: {
    id: 'docker', label: 'Docker', probes: [{ cmd: 'docker', args: ['--version'] }], re: /version (\d+\.\d+\.\d+)/,
    url: 'https://docs.docker.com/get-started/get-docker/', why: 'Postgres and other databases in containers',
    install: { win32: 'winget install -e --id Docker.DockerDesktop', darwin: 'brew install --cask docker', linux: 'curl -fsSL https://get.docker.com | sudo sh' }
  },
  rust: {
    id: 'rust', label: 'Rust (rustup)', probes: [{ cmd: 'cargo', args: ['--version'] }], re: /cargo (\d+\.\d+\.\d+)/, min: '1.77.2',
    url: 'https://www.rust-lang.org/tools/install', why: 'Tauri desktop apps',
    install: { win32: 'winget install -e --id Rustlang.Rustup', darwin: 'brew install rustup && rustup-init -y', linux: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y" }
  },
  git: {
    id: 'git', label: 'Git', probes: [{ cmd: 'git', args: ['--version'] }], re: /version (\d+\.\d+\.\d+)/,
    url: 'https://git-scm.com/downloads', why: 'version history of the project',
    install: { win32: 'winget install -e --id Git.Git', darwin: 'brew install git', linux: 'sudo apt install git' }
  }
};

export const TOOLCHAIN_IDS = Object.freeze(Object.keys(TOOLCHAINS));

/** Runs a probe without a shell (Windows needs one for .cmd shims, with fixed arguments only). */
function defaultRunner(cmd, args) {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 8000, windowsHide: true, shell: process.platform === 'win32' });
    if (r.error) return null;
    return { code: r.status, out: `${r.stdout || ''}\n${r.stderr || ''}` };
  } catch {
    return null;
  }
}

/**
 * Detects one toolchain.
 * @param {string} id
 * @param {{ runner?: (cmd: string, args: string[]) => ({ code: number | null, out: string } | null), env?: Record<string, string | undefined>, exists?: (p: string) => boolean }} [o]
 * @returns {{ id: string, label: string, found: boolean, version: string | null, command: string | null, ok: boolean, min: string | null, why: string }}
 */
export function detectToolchain(id, o = {}) {
  const t = TOOLCHAINS[id];
  if (!t) throw Object.assign(new Error(`unknown toolchain: ${id}`), { code: 'bad_request' });
  const run = o.runner || defaultRunner;
  const env = o.env || process.env;
  const exists = o.exists || ((p) => { try { return fs.existsSync(p); } catch { return false; } });
  for (const p of t.probes) {
    const r = run(p.cmd, p.args);
    if (!r || (r.code !== 0 && r.code !== null)) continue;
    const m = t.re.exec(r.out || '');
    if (!m) continue;
    const version = m[1].split('.').length < 3 ? `${m[1]}${'.0'.repeat(3 - m[1].split('.').length)}` : m[1];
    const ok = !t.min || compareVersions(version, t.min) >= 0;
    return { id, label: t.label, found: true, version, command: p.cmd, ok, min: t.min || null, why: t.why };
  }
  // The Android SDK counts when its folder is set and exists, even without adb on the PATH.
  for (const k of t.env || []) {
    if (env[k] && exists(env[k])) return { id, label: t.label, found: true, version: null, command: null, ok: true, min: null, why: t.why };
  }
  return { id, label: t.label, found: false, version: null, command: null, ok: false, min: t.min || null, why: t.why };
}

/** Several toolchains at once. */
export function detectToolchains(ids = TOOLCHAIN_IDS, o = {}) {
  return ids.filter((id) => TOOLCHAINS[id]).map((id) => detectToolchain(id, o));
}

/**
 * How to install a toolchain here.
 * @param {string} id
 * @param {string} [platform]
 * @returns {{ id: string, label: string, url: string, command: string | null, oneClick: boolean, manager: string | null, note: string }}
 */
export function installGuide(id, platform = process.platform) {
  const t = TOOLCHAINS[id];
  if (!t) throw Object.assign(new Error(`unknown toolchain: ${id}`), { code: 'bad_request' });
  const command = t.install[platform] || null;
  const manager = platform === 'win32' ? 'winget' : platform === 'darwin' ? 'brew' : null;
  // One click only where the command is a single package manager call for this user (no pipes, no sudo).
  const oneClick = !!command && !!manager && command.startsWith(`${manager} `) && !/[|&;]|\bsudo\b/.test(command.replace(/ && rustup-init -y$/, ''));
  const note = oneClick
    ? `One click installs ${t.label} with ${manager}; afterwards restart HiveDesk so it finds the new program.`
    : platform === 'linux'
      ? `Copy the command into a terminal (it asks for your password), or download ${t.label} from the official page.`
      : `Download ${t.label} from the official page.`;
  return { id, label: t.label, url: t.url, command, oneClick, manager: oneClick ? manager : null, note };
}

/**
 * What a recipe needs that this computer lacks (missing or too old), each with its install guide.
 * @param {{ toolchains: string[] }} recipe
 * @param {ReturnType<typeof detectToolchain>[]} detected
 * @param {string} [platform]
 */
export function missingFor(recipe, detected, platform = process.platform) {
  const byId = new Map(detected.map((d) => [d.id, d]));
  return (recipe?.toolchains || []).map((id) => byId.get(id) || { id, found: false, ok: false }).filter((d) => !d.ok)
    .map((d) => ({ ...d, guide: installGuide(d.id, platform) }));
}

/**
 * Runs the one-click install command (winget or brew) with its output streamed. Refuses anything that is
 * not a one-click command for this platform.
 * @param {string} id
 * @param {{ platform?: string, onOutput?: (text: string) => void, signal?: AbortSignal, spawnFn?: typeof spawn }} [o]
 * @returns {Promise<{ exitCode: number | null, command: string }>}
 */
export function runInstall(id, o = {}) {
  const g = installGuide(id, o.platform || process.platform);
  if (!g.oneClick) return Promise.reject(Object.assign(new Error(`${g.label} cannot be installed with one click here: ${g.note}`), { code: 'unsupported' }));
  const steps = g.command.split(' && ').map((s) => s.trim().split(/\s+/));
  const sp = o.spawnFn || spawn;
  return (async () => {
    let exitCode = 0;
    for (const [cmd, ...args] of steps) {
      exitCode = await new Promise((resolve) => {
        const child = sp(cmd, args, { windowsHide: true, shell: false });
        const out = (d) => o.onOutput?.(String(d));
        child.stdout?.on('data', out);
        child.stderr?.on('data', out);
        o.signal?.addEventListener('abort', () => { try { child.kill(); } catch { /* gone */ } }, { once: true });
        child.on('error', (err) => { o.onOutput?.(`${err.message}\n`); resolve(null); });
        child.on('close', (code) => resolve(code));
      });
      if (exitCode !== 0) break;
    }
    return { exitCode, command: g.command };
  })();
}
