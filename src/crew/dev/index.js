// Developer mode plug-in: the permission default (Full autonomy) and the commands of the developer
// terminal (the running commands, stop one). The terminal itself is in src/tools/run.js and
// src/tools/index.js, the preview server in src/tools/preview.js.
//
// Commands:
//   dev.processes {}                      -> { processes: [{ id, callId, command, background, url, startedAt, pid }] }
//   dev.stop { id }                       -> { stopped: true }   (id: the process id, p1, or the callId of the run)
//   dev.permissions {}                    -> { mode, modes }     (mode: auto | commands | all)
// Live frames: dev.processes { processes } whenever one starts, goes to the background or ends.
import { permissionMode, PERMISSION_MODES, DEFAULT_PERMISSIONS } from '../../tools/approvals.js';

/**
 * Sets the default permission mode once (a project that never chose one gets Full autonomy) and
 * registers the commands.
 * @param {{ bus: any, hive: any, toolbox: any, server: { command: Function } }} ctx
 */
export default function devPlugin({ bus, hive, toolbox, server }) {
  if (permissionMode(bus.state.settings) === 'legacy') {
    if (hive?.setSettings) hive.setSettings({ permissions: DEFAULT_PERMISSIONS });
    else bus.emit('settings.changed', { permissions: DEFAULT_PERMISSIONS, approvalMode: false });
  }
  const bad = (message) => Object.assign(new Error(message), { code: 'bad_request' });
  server.command('dev.processes', () => ({ processes: toolbox.processes.list() }));
  server.command('dev.stop', (d = {}) => {
    const id = String(d.id || d.callId || '');
    if (!id) throw bad('id is required');
    if (!toolbox.processes.stop(id)) throw Object.assign(new Error('that command is not running'), { code: 'not_found' });
    return { stopped: true };
  });
  server.command('dev.permissions', () => ({ mode: permissionMode(bus.state.settings), modes: [...PERMISSION_MODES] }));
  // Background servers end with the engine.
  const stopAll = () => { try { toolbox.processes.stopAll(); } catch { /* already gone */ } };
  process.once('exit', stopAll);
  return {
    close() {
      process.off('exit', stopAll);
      stopAll();
    }
  };
}
