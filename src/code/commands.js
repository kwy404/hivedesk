// What a typed line does in a coding session, for the terminal (`hivedesk code`) and the window
// alike: slash commands, the project's own commands, and plain requests (plan mode shows a plan
// and waits; act mode changes the code right away).
import { BUILTIN_COMMANDS, customCommands, parseSlash, activeHooks } from './project.js';
import { branchName } from './gitflow.js';

/**
 * @param {{ session: Awaited<ReturnType<typeof import('./agent.js').createSession>>, tasks?: ReturnType<typeof import('./tasks.js').createTaskManager> }} o
 */
export function createController(o) {
  const s = o.session;
  const mode = () => s.settings.get().mode;
  // Whether the last act wrote as it went (a reject then puts the hunk back on disk) or kept changes for review.
  let lastLive = true;

  /** Runs a long piece of work as a background task when a task manager is there. */
  async function work(kind, title, fn, { background = false } = {}) {
    if (background && o.tasks) {
      const id = o.tasks.start(kind, title, ({ signal, progress }) => fn({ signal, progress }), { root: s.root });
      return { kind: 'task', text: `Started in the background (task ${id}). /tasks shows its progress.`, data: { taskId: id } };
    }
    return fn({ signal: undefined, progress: () => {} });
  }

  const reviewText = (review) => {
    if (!review?.files?.length) return 'No changes.';
    return review.files.map((f) => `${f.kind} ${f.path} (+${f.added} -${f.removed}, ${f.hunks.length} part${f.hunks.length === 1 ? '' : 's'})`).join('\n');
  };

  const actResult = (r) => ({
    kind: 'act',
    text: [r.summary, r.changed.length ? `Changed: ${r.changed.join(', ')}` : '', r.checks?.ran ? `Checks: ${r.checks.ok ? 'passing' : 'failing'}` : '', r.git?.committed ? `Committed ${String(r.git.committed.sha).slice(0, 8)}: ${r.git.committed.message}` : '', r.git?.pushed ? (r.git.pushed.pushed ? `Pushed to ${r.git.pushed.remote}/${r.git.pushed.branch}` : `Not pushed: ${r.git.pushed.reason}`) : ''].filter(Boolean).join('\n'),
    data: r
  });

  /**
   * Watches a CI-like command (npm run ci, a test script, a build): runs it, and while it fails hands the output to
   * the agent to fix the code, then runs it again, up to the fix rounds of the project. The fixes are committed
   * once the command passes, when commit automatico is on (never while it still fails).
   */
  function watch(command, opts = {}) {
    return work('watch', `watch ${command}`, async ({ signal, progress }) => {
      const max = s.settings.get().maxFixRounds ?? 3;
      const rounds = [];
      const changed = new Set();
      for (let round = 0; ; round++) {
        progress(`run ${round + 1}: ${command}`);
        const r = await s.exec(command, { signal });
        const out = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
        const row = { round, exitCode: r.exitCode, ok: r.exitCode === 0, ms: r.ms ?? null };
        rounds.push(row);
        if (r.refused) return { kind: 'watch', text: `Not run: ${r.stderr}`, data: { command, ok: false, rounds, refused: true } };
        if (r.exitCode === 0) {
          let git = null;
          if (changed.size && s.settings.get().autoCommit) {
            try { git = await s.gitflow.afterStep({ task: `Make ${command} pass`, passing: true }); } catch (err) { git = { error: String(err.message || err) }; }
          }
          const fixed = [...changed];
          return { kind: 'watch', text: [round ? `${command} passes after ${round} fix round${round === 1 ? '' : 's'}.` : `${command} passes.`, fixed.length ? `Changed: ${fixed.join(', ')}` : '', git?.committed ? `Committed ${String(git.committed.sha).slice(0, 8)}: ${git.committed.message}` : ''].filter(Boolean).join('\n'), data: { command, ok: true, rounds, changed: fixed, git } };
        }
        if (round >= max || signal?.aborted) break;
        progress(`${command} failed (exit ${r.exitCode}); fixing, round ${round + 1}`);
        const fix = await s.act(`The command \`${command}\` fails (exit ${r.exitCode}). Read its output, fix the cause in the code (do not change the command or weaken the checks), then finish; it runs again after you.\nOutput:\n${out.slice(-6000)}`, { signal, commit: false });
        row.fix = { changed: fix.changed, summary: fix.summary };
        for (const f of fix.changed) changed.add(f);
        if (!fix.changed.length) return { kind: 'watch', text: `${command} fails and I could not find a fix: ${fix.summary}`, data: { command, ok: false, rounds } };
      }
      return { kind: 'watch', text: `${command} still fails after ${max} fix rounds.`, data: { command, ok: false, rounds, changed: [...changed] } };
    }, opts);
  }

  async function act(task, opts = {}) {
    lastLive = opts.live !== false;
    return work('act', task, async ({ signal }) => actResult(await s.act(task, { signal, ...opts })), opts);
  }

  /**
   * @param {string} line what the person typed
   * @param {{ background?: boolean, approve?: boolean }} [opts]
   * @returns {Promise<{ kind: string, text: string, data?: any }>}
   */
  async function run(line, opts = {}) {
    const custom = customCommands(s.root);
    const p = parseSlash(line, custom);
    if (p.kind === 'unknown') return { kind: 'error', text: `There is no /${p.name} command. /help lists them.` };
    if (p.kind === 'text') {
      if (!p.text) return { kind: 'noop', text: '' };
      if (mode() === 'plan' && !opts.approve) {
        const plan = await s.makePlan(p.text);
        return { kind: 'plan', text: `${plan.summary}\n${plan.steps.map((x, i) => `${i + 1}. ${x.title}${x.files.length ? ` [${x.files.join(', ')}]` : ''}`).join('\n')}\n\nType /act to approve and start, or describe what to change in the plan.`, data: plan };
      }
      return act(p.text, opts);
    }
    if (p.custom) return act(p.custom.prompt, opts);
    const a = p.args;
    switch (p.name) {
      case 'help': {
        const all = { ...BUILTIN_COMMANDS, ...Object.fromEntries(Object.entries(custom).map(([k, v]) => [k, `${v.summary} (project command)`])) };
        return { kind: 'help', text: Object.entries(all).map(([k, v]) => `/${k.padEnd(12)} ${v}`).join('\n'), data: all };
      }
      case 'plan': {
        s.settings.patch({ mode: 'plan' });
        if (a) return run(a, opts);
        return { kind: 'mode', text: 'Plan mode: I show a plan first and wait for your approval.', data: { mode: 'plan' } };
      }
      case 'act': {
        if (s.plan && ['proposed', 'edited'].includes(s.plan.state) && !a) {
          lastLive = opts.live !== false;
          return work('act', s.plan.task, async ({ signal }) => actResult(await s.act(s.plan.task, { signal, approvedPlan: s.plan, live: lastLive })), opts);
        }
        s.settings.patch({ mode: 'act' });
        if (a) return act(a, opts);
        return { kind: 'mode', text: 'Act mode: I change the code right away, with a checkpoint for every change.', data: { mode: 'act' } };
      }
      case 'ask': {
        if (!a) return { kind: 'error', text: 'Ask a question after /ask.' };
        const r = await s.ask(a);
        return { kind: 'answer', text: `${r.answer}\n\nSources: ${r.sources.map((x) => `${x.path}:${x.line}`).join(', ')}`, data: r };
      }
      case 'explore': {
        const [rep] = await s.runSubagents([{ role: 'explore', task: a || 'Map this project: what it does, its structure, entry points, how to run it and how to test it. Cite files.' }]);
        return { kind: 'answer', text: rep.summary, data: rep };
      }
      case 'review': {
        const rep = await s.review();
        return { kind: 'answer', text: rep.summary, data: rep };
      }
      case 'test': {
        const c = await s.check();
        if (!c.ran) return { kind: 'checks', text: 'This project has no tests, linter or type check that I could find. Set them with /settings checks.test=<command>.', data: c };
        if (c.ok) return { kind: 'checks', text: `All passing: ${c.results.map((x) => x.kind).join(', ')}.`, data: c };
        return act(`The project checks fail. Fix the causes (not the tests, unless a test is wrong), then run the checks again.\n${c.results.filter((x) => !x.ok).map((x) => `${x.kind} (${x.command}):\n${x.output}`).join('\n\n')}`, opts);
      }
      case 'diff': {
        const v = s.changes.view();
        return { kind: 'diff', text: v.files.length ? v.files.map((f) => f.patch).join('\n') : 'No pending changes.', data: v };
      }
      case 'accept':
      case 'reject': {
        const v = s.changes.view();
        if (!v.files.length) return { kind: 'diff', text: 'No pending changes.' };
        const live = lastLive || !!v.applied;
        for (const f of v.files) await s.decide(f.path, null, p.name, { live });
        if (p.name === 'accept' && !live) await s.applyReviewed();
        return { kind: 'diff', text: `${p.name === 'accept' ? 'Accepted' : 'Rejected'}: ${v.files.map((f) => f.path).join(', ')}`, data: s.changes.view() };
      }
      case 'undo': {
        const r = await s.undo(a || undefined);
        return { kind: 'undo', text: `Undone${r.checkpoint ? ` "${r.checkpoint.label}"` : ''}. Restored: ${r.restored.join(', ') || 'none'}${r.removed.length ? `. Removed: ${r.removed.join(', ')}` : ''}. /undo ${r.redo} brings it back.`, data: r };
      }
      case 'checkpoints': {
        const list = s.checkpoints.list().slice(0, 20);
        return { kind: 'checkpoints', text: list.length ? list.map((c) => `${c.id}  ${c.at.slice(11, 19)}  ${c.label}`).join('\n') : 'No checkpoints yet.', data: list };
      }
      case 'status': {
        const st = await s.gitflow.status();
        if (!st.isRepo) return { kind: 'git', text: 'This folder is not a git repository.', data: st };
        return { kind: 'git', text: `On ${st.branch || '(detached)'}${st.remote ? ` (${st.remote.url})` : ''}${st.ahead ? `, ${st.ahead} commit(s) not pushed` : ''}\n${st.files.map((f) => `${f.status.padEnd(9)} ${f.path}`).join('\n') || 'No changes.'}`, data: st };
      }
      case 'branch': {
        const r = await s.gitflow.branch(a || branchName(s.plan?.task || 'work'));
        return { kind: 'git', text: `Now on ${r.branch}.`, data: r };
      }
      case 'commit': {
        const r = await s.gitflow.commit({ message: a || undefined });
        const set = s.settings.get();
        const pushed = set.autoPush ? await s.gitflow.push() : null;
        return { kind: 'git', text: `Committed ${String(r.sha).slice(0, 8)}: ${r.message}${pushed ? `\n${pushed.pushed ? `Pushed to ${pushed.remote}/${pushed.branch}` : `Not pushed: ${pushed.reason}`}` : ''}`, data: { ...r, pushed } };
      }
      case 'push': {
        const r = await s.gitflow.push();
        return { kind: 'git', text: r.pushed ? `Pushed ${r.branch} to ${r.remote}.` : `Not pushed: ${r.reason}`, data: r };
      }
      case 'pr': {
        const r = await s.gitflow.openPr({ task: a || s.plan?.task });
        return { kind: 'git', text: r.opened ? `Pull request opened: ${r.url}\n${r.title}` : `No pull request: ${r.reason}`, data: r };
      }
      case 'ci': {
        return work('ci', 'watch CI', async ({ signal, progress }) => {
          for (let round = 1; round <= 3; round++) {
            const ci = await s.gitflow.watchCi({ signal, onProgress: (c) => progress(`CI ${c.state}: ${c.checks.map((x) => `${x.name} ${x.conclusion || x.status}`).join(', ')}`) });
            // No pull request to watch: the project's local CI command (checks.ci) stands in for it.
            const local = s.settings.get().checks?.ci;
            if (ci.reason && round === 1 && local) return watch(local, {});
            if (ci.state !== 'failure') return { kind: 'ci', text: ci.reason ? `Cannot watch CI: ${ci.reason}` : `CI: ${ci.state}.`, data: ci };
            progress(`CI failed (${ci.failed.map((x) => x.name).join(', ')}); fixing, round ${round}`);
            const r = await s.act(`CI failed on the pull request. Failed checks: ${ci.failed.map((x) => x.name).join(', ')}.\n${ci.logs ? `Logs:\n${ci.logs}` : 'Reproduce the failure with the local checks.'}\nFix the cause.`, { signal });
            if (!r.changed.length) return { kind: 'ci', text: `CI fails and I could not find a fix: ${r.summary}`, data: ci };
            if (!s.settings.get().autoCommit) await s.gitflow.commit({ task: `Fix CI: ${ci.failed.map((x) => x.name).join(', ')}` });
            if (!s.settings.get().autoPush || !s.settings.get().autoCommit) await s.gitflow.push();
          }
          return { kind: 'ci', text: 'CI still fails after three fix rounds.' };
        }, { background: opts.background });
      }
      case 'watch': {
        const command = a || s.settings.get().checks?.ci;
        if (!command) return { kind: 'error', text: 'Say which command to watch, for example /watch npm run ci, or set it with /settings checks.ci=<command>.' };
        return watch(command, { background: opts.background });
      }
      case 'comments': {
        const c = await s.gitflow.reviewComments();
        const open = c.comments.filter((x) => !x.replyTo);
        if (!open.length) return { kind: 'git', text: c.reason ? `No comments: ${c.reason}` : 'There are no review comments to answer.', data: c };
        const r = await s.act(`Address these review comments on the pull request. Change the code where the reviewer is right; where not, do nothing.\n${open.map((x) => `- [${x.id}] ${x.author}${x.path ? ` on ${x.path}:${x.line}` : ''}: ${x.body}`).join('\n')}`);
        if (r.changed.length) {
          if (!s.settings.get().autoCommit) await s.gitflow.commit({ task: 'Address review comments' });
          await s.gitflow.push();
        }
        for (const x of open) await s.gitflow.replyComment(x, r.changed.length ? `Addressed in the latest push: ${r.summary}` : `Looked at this: ${r.summary}`);
        return { kind: 'git', text: `Answered ${open.length} comment(s). ${r.summary}`, data: { comments: open, result: r } };
      }
      case 'tasks': {
        const list = o.tasks ? o.tasks.list() : [];
        return { kind: 'tasks', text: list.length ? list.map((t) => `${t.id}  ${t.state.padEnd(11)} ${String(t.progress).padStart(3)}%  ${t.title}`).join('\n') : 'No background tasks.', data: list };
      }
      case 'init': {
        const r = await s.init();
        return { kind: 'init', text: r.created ? 'Wrote HIVEDESK.md: edit it to tell me how this project works.' : `Not written: ${r.reason}.`, data: r };
      }
      case 'settings': {
        if (a) {
          const patch = {};
          for (const pair of a.split(/\s+/)) {
            const [k, v] = pair.split('=');
            if (k === 'commit') patch.autoCommit = v === 'on';
            else if (k === 'push') patch.autoPush = v === 'on';
            else if (k === 'allow-push') patch.allowPushTo = v ? v.split(',') : [];
            else if (k === 'trust-hooks') patch.trustedHooksHash = v === 'on' ? activeHooks(s.root, s.settings.get()).hash : null;
            else if (k.startsWith('checks.')) patch.checks = { ...(s.settings.get().checks || {}), [k.slice(7)]: v };
          }
          s.settings.patch(patch);
        }
        const set = s.settings.get();
        const hooks = activeHooks(s.root, set);
        return { kind: 'settings', text: [`commit automatico: ${set.autoCommit ? 'on' : 'off'} (/settings commit=on)`, `push automatico: ${set.autoPush ? 'on' : 'off'} (/settings push=on)`, `push allowed to protected branches: ${set.allowPushTo.join(', ') || 'none'} (/settings allow-push=main)`, `mode: ${set.mode}`, `hooks: ${hooks.hooks.length} active${hooks.untrusted.length ? `, ${hooks.untrusted.length} from the project waiting for trust (/settings trust-hooks=on)` : ''}`].join('\n'), data: set };
      }
      default: return { kind: 'error', text: `/${p.name} is not available here.` };
    }
  }

  return { run, mode, reviewText, get live() { return lastLive; } };
}
