// Finishes the native project that `npx cap add android` makes in android/native (capacitor.config.json
// android.path): copies android/overlay over it (the app id, version, signing, permissions, theme, icon,
// the HiveNative plugin and the llama.cpp bridge), removes the template's sample code and Capacitor
// artwork, and renders the legacy launcher PNGs (Android 7.x) from desktop/icons/icon-512.png with
// ImageMagick. Run from android/: node scripts/prepare-native.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ANDROID = path.resolve(HERE, '..');
const ROOT = path.resolve(ANDROID, '..');
const NATIVE = path.join(ANDROID, 'native');
const OVERLAY = path.join(ANDROID, 'overlay');
const RES = path.join(NATIVE, 'app', 'src', 'main', 'res');

const die = (msg) => { console.error(`prepare-native: ${msg}`); process.exit(1); };
if (!fs.existsSync(path.join(NATIVE, 'app', 'build.gradle'))) die('android/native is missing: run npx cap add android first');

function copyTree(from, to) {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) {
      fs.mkdirSync(b, { recursive: true });
      copyTree(a, b);
    } else fs.copyFileSync(a, b);
  }
}

// 1. The template's sample package and tests.
for (const d of ['main', 'test', 'androidTest']) fs.rmSync(path.join(NATIVE, 'app', 'src', d, 'java', 'com', 'getcapacitor'), { recursive: true, force: true });

// 2. Capacitor artwork: launcher PNGs and splash PNGs.
for (const dir of fs.readdirSync(RES)) {
  const full = path.join(RES, dir);
  if (/^mipmap-[a-z]+dpi$/.test(dir) || /^drawable(-land|-port)?(-[a-z]+dpi)?$/.test(dir)) {
    for (const f of fs.readdirSync(full)) if (/^(ic_launcher.*|splash)\.png$/.test(f)) fs.rmSync(path.join(full, f));
  }
  if (dir === 'drawable-v24') fs.rmSync(path.join(full, 'ic_launcher_foreground.xml'), { force: true });
  if (dir === 'drawable') fs.rmSync(path.join(full, 'ic_launcher_background.xml'), { force: true });
}

// 3. Our files.
copyTree(OVERLAY, NATIVE);

// 4. Legacy launcher icons from the desktop icon.
const icon = path.join(ROOT, 'desktop', 'icons', 'icon-512.png');
const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const magick = ['magick', 'convert'].find((c) => spawnSync(c, ['-version'], { stdio: 'ignore' }).status === 0);
if (!magick) die('ImageMagick (magick or convert) is needed to render the launcher icons');
for (const [d, px] of Object.entries(sizes)) {
  const dir = path.join(RES, `mipmap-${d}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ['ic_launcher.png', 'ic_launcher_round.png']) {
    const r = spawnSync(magick, [icon, '-resize', `${px}x${px}`, path.join(dir, name)], { stdio: 'inherit' });
    if (r.status !== 0) die(`could not render ${d}/${name}`);
  }
}

// 5. More memory for the Gradle daemon (the native build is large).
const props = path.join(NATIVE, 'gradle.properties');
const text = fs.readFileSync(props, 'utf8').replace(/^org\.gradle\.jvmargs=.*$/m, 'org.gradle.jvmargs=-Xmx4g -Dfile.encoding=UTF-8');
fs.writeFileSync(props, text);
console.log('prepare-native: android/native is ready');
