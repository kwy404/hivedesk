// The one version of hivedesk: the "version" of the repository package.json. Everything that shows or
// sends a version (the engine hello frame, the CLI --version, the desktop shell and its updater, the
// runtime download links, the Android build through android/scripts/assemble.mjs and the gradle file)
// reads it from there; test/version.test.js fails when a place shows another one.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PACKAGE_JSON = fileURLToPath(new URL('../package.json', import.meta.url));
export const VERSION = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8')).version;
