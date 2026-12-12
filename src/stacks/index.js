// Stacks plug-in: the stack step of developer jobs (hive.stackStep, called by the domain step), the
// project research cache, toolchain detection with install guidance, and the commands for the window.
//
// Commands:
//   stacks.recipes    {}                          -> { recipes: [{ id, label, category, toolchains, cli, docs, addon }] }
//   stacks.detect     { text }                    -> { recipe, addons, source, words, files }
//   stacks.toolchains { ids?: string[], fresh? }  -> { toolchains: [{ id, label, found, version, ok, min, why, guide }] }
//   stacks.install    { id }                      -> { exitCode, command }   one click install (winget or brew only)
//   research.lookup   { packages: [{ ecosystem, name }], docs?: string[] } -> the research result (versions, sources, dates)
//   research.cache    {}                          -> { packages, docs, history }  what this project's cache holds
//   research.clear    {}                          -> { cleared: true }
//   stacks.starters   {}                          -> { starters: [{ id, label, libs, versions }] }  the owner's libraries in use
//   stacks.starter    { id, root, title? }        -> { id, libs, versions, written, kept, run }  writes a starter project
// Live frames: stacks.toolchains, stacks.research { phase }, stacks.install.output { id, text }.
// Settings: settings.research === false keeps the crew offline (cache and bundled list only).
import path from 'node:path';
import { RECIPES } from './recipes.js';
import { detectStack } from './detect.js';
import { detectToolchains, installGuide, runInstall, TOOLCHAIN_IDS } from './toolchains.js';
import { stackStep } from './step.js';
import { starterList, scaffoldStarter } from './starters.js';
import { research, ResearchCache } from '../research/index.js';
import { ECOSYSTEMS } from '../research/registries.js';

const TOOLCHAIN_TTL_MS = 5 * 60 * 1000;

/**
 * @param {{ bus: any, hive: any, toolbox?: any, server?: { command: Function }, config?: { dir?: string, workspace?: string, demo?: boolean },
 *   fetch?: Function, read?: Function, toolRunner?: Function, platform?: string }} o
 */
export default function stacksPlugin(o) {
  const { bus, hive, server } = o;
  const config = o.config || {};
  // Per project: the cache lives in the workspace (the project folder), next to the files it describes.
  const projectDir = config.workspace || hive?.toolbox?.ws?.root || null;
  const cache = new ResearchCache({ file: projectDir && !config.demo ? path.join(projectDir, '.hivedesk', 'research.json') : null });
  const online = () => bus?.state?.settings?.research !== false;
  let tools = null;
  const toolchains = (ids, fresh = false) => {
    if (fresh || !tools || Date.now() - tools.at > TOOLCHAIN_TTL_MS) tools = { at: Date.now(), list: detectToolchains(TOOLCHAIN_IDS, { runner: o.toolRunner }) };
    return tools.list.filter((t) => !ids || ids.includes(t.id));
  };
  const live = (type, data) => { try { bus.live(type, data); } catch { /* no listeners */ } };
  const ctx = { hive, cache, fetch: o.fetch, read: o.read, platform: o.platform, toolchains, online, toolRunner: o.toolRunner };
  if (hive) hive.stackStep = (args) => stackStep(ctx, args);

  if (server?.command) {
    const bad = (m) => Object.assign(new Error(m), { code: 'bad_request' });
    server.command('stacks.recipes', () => ({
      recipes: RECIPES.map((r) => ({ id: r.id, label: r.label, category: r.category, toolchains: r.toolchains, cli: r.cli || null, docs: r.docs, addon: !!r.addon }))
    }));
    server.command('stacks.detect', (d = {}) => {
      const files = hive?.toolbox?.ws ? hive.toolbox.ws.list().map((f) => f.path) : [];
      const r = detectStack({ text: String(d.text || '').slice(0, 4000), files, read: (p) => hive.toolbox.ws.read(p) });
      return { recipe: r.recipe?.id || null, addons: r.addons.map((a) => a.id), source: r.source, words: r.words, files: r.files };
    });
    server.command('stacks.toolchains', (d = {}) => {
      const ids = Array.isArray(d.ids) ? d.ids.filter((x) => TOOLCHAIN_IDS.includes(x)) : undefined;
      return { toolchains: toolchains(ids, d.fresh === true).map((t) => ({ ...t, guide: installGuide(t.id, o.platform) })) };
    });
    server.command('stacks.install', async (d = {}) => {
      if (!TOOLCHAIN_IDS.includes(d.id)) throw bad('unknown toolchain');
      const r = await runInstall(d.id, { platform: o.platform, onOutput: (text) => live('stacks.install.output', { id: d.id, text }) });
      tools = null;
      return r;
    });
    server.command('research.lookup', async (d = {}) => {
      const packages = (Array.isArray(d.packages) ? d.packages : []).slice(0, 40)
        .filter((p) => p && ECOSYSTEMS.includes(p.ecosystem) && typeof p.name === 'string' && p.name.length < 200);
      const docs = (Array.isArray(d.docs) ? d.docs : []).filter((x) => typeof x === 'string').slice(0, 10);
      if (!packages.length && !docs.length) throw bad('packages or docs are required');
      return research({ packages, docs, cache, fetch: o.fetch, read: o.read, online: online() });
    });
    server.command('research.cache', () => cache.view());
    server.command('research.clear', () => { cache.clear(); return { cleared: true }; });
    server.command('stacks.starters', () => ({ starters: starterList() }));
    // Writes files in a folder the person picked: for the person at this computer only.
    server.command('stacks.starter', (d = {}, client, c) => {
      if ((c?.origin?.kind || 'user') !== 'user') throw Object.assign(new Error('stacks.starter is for the person at this computer'), { code: 'forbidden' });
      if (!d.root) throw bad('root is required');
      return scaffoldStarter({ id: String(d.id || ''), dir: String(d.root), title: typeof d.title === 'string' ? d.title : '' });
    }, { local: true });
  }
  return {
    cache,
    toolchains,
    close() { if (hive && hive.stackStep) hive.stackStep = null; }
  };
}
