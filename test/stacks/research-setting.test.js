// The "research offline" setting (settings.research === false, read by src/stacks/index.js) can be set through
// settings.set: before this fix Hive.setSettings dropped the key, so the crew could never be kept offline and the
// smoke stage "research" could not check the offline path.
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { Hive } from '../../src/crew/engine.js';
import { ToolBox, Workspace } from '../../src/tools/index.js';
import { Approvals } from '../../src/tools/approvals.js';
import { PlaybookStore } from '../../src/playbooks/index.js';
import stacksPlugin from '../../src/stacks/index.js';
import { tmpDir } from '../helpers.js';

function hive() {
  const dir = tmpDir();
  const bus = new EventBus();
  const approvals = new Approvals(bus);
  const ws = new Workspace(path.join(dir, 'ws'));
  const h = new Hive({ bus, scheduler: new Scheduler(bus), toolbox: new ToolBox({ workspace: ws, bus, approvals }), approvals, playbooks: new PlaybookStore(null) });
  h.init();
  return { bus, hive: h };
}

describe('settings.research', () => {
  it('is kept by setSettings and ignored when not a boolean', () => {
    const { bus, hive: h } = hive();
    expect(h.setSettings({ research: false }).research).toBe(false);
    expect(bus.state.settings.research).toBe(false);
    h.setSettings({ research: 'no' });
    expect(bus.state.settings.research).toBe(false);
    h.setSettings({ research: true });
    expect(bus.state.settings.research).toBe(true);
  });

  it('keeps research.lookup off the network once turned off', async () => {
    const { bus, hive: h } = hive();
    const cmds = new Map();
    let fetched = 0;
    stacksPlugin({ bus, hive: h, server: { command: (n, f) => cmds.set(n, f) }, config: { demo: true }, fetch: async () => { fetched++; throw new Error('no network in tests'); } });
    h.setSettings({ research: false });
    const r = await cmds.get('research.lookup')({ packages: [{ ecosystem: 'npm', name: 'react' }] });
    expect(fetched).toBe(0);
    expect(r.online).toBe(false);
    expect(r.found[0]).toMatchObject({ ecosystem: 'npm', name: 'react', from: 'snapshot' });
    expect(r.found[0].version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
