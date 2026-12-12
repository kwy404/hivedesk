// Git for the coding agent, on top of src/github/git.js: status, branch, commit with a generated
// message, commit automatico after each finished and passing step, push automatico with the
// person's own git credentials (never forced, never to the default or a protected branch unless
// allowed for this project), pull requests through the gh CLI or the GitHub or GitLab API with the
// login the person already has, watching CI on the pull request, and its review comments.
import { spawn } from 'node:child_process';
import os from 'node:os';
import { createGit, validBranch, GitError } from '../github/git.js';
import { createApi } from '../github/api.js';
import { runProgram } from './repo.js';

/** Parses a remote URL into { host, owner, repo, kind }. */
export function parseRemote(url) {
  const s = String(url || '').trim();
  let m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)[:/](.+?)(?:\.git)?\/?$/i.exec(s);
  if (!m) return null;
  const host = m[1].toLowerCase();
  const parts = m[2].replace(/^\/+/, '').split('/');
  if (parts.length < 2) return null;
  const repo = parts.pop();
  const owner = parts.join('/');
  const kind = host === 'github.com' || host.startsWith('github.') ? 'github' : host.includes('gitlab') ? 'gitlab' : 'other';
  return { host, owner, repo, kind };
}

/**
 * A commit message from the changed files when no model is asked: one clear sentence.
 * @param {Array<{ path: string, status: string }>} files
 * @param {string} [task] what the step was about
 */
export function fallbackMessage(files, task) {
  const t = String(task || '').trim().replace(/\s+/g, ' ');
  if (t) {
    const s = t.charAt(0).toUpperCase() + t.slice(1);
    return s.length > 72 ? `${s.slice(0, 69).replace(/\s+\S*$/, '')}...` : s.replace(/[.!]+$/, '');
  }
  const by = { new: [], modified: [], deleted: [], renamed: [] };
  for (const f of files) (by[f.status] || by.modified).push(f.path.split('/').pop());
  const parts = [];
  if (by.new.length) parts.push(`Add ${list(by.new)}`);
  if (by.modified.length) parts.push(`${parts.length ? 'update' : 'Update'} ${list(by.modified)}`);
  if (by.deleted.length) parts.push(`${parts.length ? 'remove' : 'Remove'} ${list(by.deleted)}`);
  if (by.renamed.length) parts.push(`${parts.length ? 'rename' : 'Rename'} ${list(by.renamed)}`);
  return parts.join(', ') || 'Update files';
}
const list = (a) => (a.length <= 2 ? a.join(' and ') : `${a.slice(0, 2).join(', ')} and ${a.length - 2} more`);

/** Issue numbers mentioned in a text ("#12", "issue 12", "fixes #3"). */
export function relatedIssues(...texts) {
  const out = new Set();
  for (const t of texts) for (const m of String(t || '').matchAll(/(?:^|[\s(])#(\d{1,7})\b|\bissue[- ]?(\d{1,7})\b/gi)) out.add(Number(m[1] || m[2]));
  return [...out];
}

/** A safe feature branch name from a task. */
export function branchName(task, prefix = 'hivedesk') {
  const slug = String(task || 'change').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'change';
  const name = `${prefix}/${slug}`;
  return validBranch(name) ? name : `${prefix}/change`;
}

/**
 * Decides whether push automatico may push this branch.
 * @returns {{ ok: boolean, reason?: string }}
 */
export function pushAllowed({ branch, defaultBranch, settings, force }) {
  if (force) return { ok: false, reason: 'force push is never done' };
  if (!branch) return { ok: false, reason: 'not on a branch (detached HEAD)' };
  const allowed = (settings.allowPushTo || []).includes(branch);
  if (branch === defaultBranch && !allowed) return { ok: false, reason: `${branch} is the default branch; allow it for this project to push there` };
  if ((settings.protectedBranches || []).includes(branch) && !allowed) return { ok: false, reason: `${branch} is a protected branch; allow it for this project to push there` };
  return { ok: true };
}

/**
 * @param {{ root: string, settings: () => any, chat?: (messages: any[], options?: any) => Promise<{ text: string }>,
 *   run?: typeof runProgram, fetch?: typeof fetch, env?: Record<string, string | undefined>, gitBin?: string, exec?: any }} o
 */
export function createGitFlow(o) {
  const git = createGit({ cwd: o.root, bin: o.gitBin, exec: o.exec, timeoutMs: 120_000 });
  const run = o.run || runProgram;
  const env = o.env || process.env;

  /** The person's own credential helpers, so push and credential fill use their existing login. */
  async function userHelpers() {
    // createGit empties credential.helper for its own runs; read the person's config without that override.
    const r = await run(o.gitBin || 'git', ['config', '--get-all', 'credential.helper'], { cwd: o.root, timeoutMs: 10_000 });
    return r.code === 0 ? r.stdout.split('\n').map((s) => s.trim()).filter(Boolean) : [];
  }
  const helperArgs = (helpers) => helpers.flatMap((h) => ['-c', `credential.helper=${h}`]);

  async function defaultBranch() {
    const r = await git.run(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { allowFail: true });
    if (!r.code && r.stdout.trim()) return r.stdout.trim().replace(/^origin\//, '');
    const branches = (await git.branches()).map((b) => b.name);
    return branches.includes('main') ? 'main' : branches.includes('master') ? 'master' : 'main';
  }

  async function status() {
    if (!(await git.isRepo())) return { isRepo: false };
    const [files, branch, remotes, def] = await Promise.all([git.status(), git.branch(), git.remotes(), defaultBranch()]);
    const origin = remotes.find((r) => r.name === 'origin') || remotes[0] || null;
    const ahead = branch && origin ? await git.ahead(origin.name, branch) : null;
    return { isRepo: true, branch, defaultBranch: def, files, remote: origin ? { ...origin, ...parseRemote(origin.url) } : null, ahead };
  }

  /** A commit message from the diff, by the model when there is one. */
  async function message({ task } = {}) {
    const files = await git.status();
    if (!o.chat) return fallbackMessage(files, task);
    await git.run(['add', '-A']);
    const d = await git.run(['diff', '--cached', '--no-color', '--stat', '--patch', '--no-ext-diff'], { allowFail: true });
    const diff = d.stdout.slice(0, 12_000);
    try {
      const r = await o.chat([
        { role: 'system', content: 'Write one git commit message for this change: a single clear sentence in the imperative, at most 72 characters, describing what changes for the user of the code. No quotes, no prefix, no emoji, no dashes as punctuation.' },
        { role: 'user', content: `${task ? `Task: ${task}\n\n` : ''}${diff}` }
      ], { maxTokens: 60, temperature: 0.2 });
      const line = String(r.text || '').split('\n').map((s) => s.trim().replace(/^["'`]+|["'`]+$/g, '')).find(Boolean);
      return line && !/^[{[]/.test(line) ? line.slice(0, 100) : fallbackMessage(files, task);
    } catch { return fallbackMessage(files, task); }
  }

  /**
   * When git has no user.name or user.email (a computer where git was never set up), commit automatico would
   * fail on every step. Then the commit is signed as the computer's user, the way git itself does when it can
   * guess, and only for that commit (the person's git config is not changed).
   */
  async function fallbackIdentity() {
    const id = await git.identity().catch(() => ({ name: '', email: '' }));
    if (id.name && id.email) return null;
    let user = '';
    try { user = os.userInfo().username; } catch { /* no user record */ }
    user = String(user || env.USER || env.USERNAME || 'hivedesk').replace(/[^\w.-]/g, '') || 'hivedesk';
    return { name: id.name || user, email: id.email || `${user.toLowerCase()}@localhost` };
  }

  async function commit({ message: msg, task } = {}) {
    const text = msg || await message({ task });
    const r = await git.commitAll(text, await fallbackIdentity());
    return { sha: r.sha, files: r.files, message: text, branch: await git.branch() };
  }

  async function branch(name, { create = true } = {}) {
    if (!validBranch(name)) throw new GitError('bad_branch', `"${name}" is not a valid branch name.`);
    if (create) await git.createBranch(name); else await git.checkout(name);
    return { branch: await git.branch() };
  }

  /** Pushes the current branch to its remote with the person's credentials. Never forced. */
  async function push({ remote = 'origin', allowDefault = false } = {}) {
    const st = await status();
    const settings = o.settings();
    const check = pushAllowed({ branch: st.branch, defaultBranch: st.defaultBranch, settings: allowDefault ? { ...settings, allowPushTo: [...(settings.allowPushTo || []), st.branch] } : settings });
    if (!check.ok) return { pushed: false, reason: check.reason };
    const helpers = await userHelpers();
    const r = await git.run([...helperArgs(helpers), 'push', '--porcelain', '-u', remote, `HEAD:refs/heads/${st.branch}`], { timeoutMs: 180_000, allowFail: true });
    if (r.code) return { pushed: false, reason: (r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ') || 'git push failed' };
    return { pushed: true, branch: st.branch, remote };
  }

  /**
   * After a finished and passing step: commit automatico, then push automatico, as the settings say.
   * @returns {Promise<{ committed?: any, pushed?: any, skipped?: string }>}
   */
  async function afterStep({ task, passing = true } = {}) {
    const s = o.settings();
    if (!s.autoCommit) return { skipped: 'commit automatico is off' };
    if (!passing) return { skipped: 'the checks did not pass, so nothing was committed' };
    if (!(await git.isRepo())) return { skipped: 'not a git repository' };
    const files = await git.status();
    if (!files.length) return { skipped: 'nothing changed' };
    const committed = await commit({ task });
    if (!s.autoPush) return { committed };
    return { committed, pushed: await push() };
  }

  /* ------------------------------------------------------------ hosting: GitHub and GitLab */

  async function hasCli(name) {
    const r = await run(name, ['--version'], { cwd: o.root, timeoutMs: 10_000 });
    return r.code === 0;
  }

  /** The person's existing login for a host: environment token, the gh CLI, or git's credential store. */
  async function token(host, kind) {
    if (kind === 'github') {
      if (env.GH_TOKEN || env.GITHUB_TOKEN) return env.GH_TOKEN || env.GITHUB_TOKEN;
      const gh = await run('gh', ['auth', 'token', '--hostname', host], { cwd: o.root, timeoutMs: 10_000 });
      if (gh.code === 0 && gh.stdout.trim()) return gh.stdout.trim();
    }
    if (kind === 'gitlab' && (env.GITLAB_TOKEN || env.GL_TOKEN)) return env.GITLAB_TOKEN || env.GL_TOKEN;
    const r = await (o.credentialFill || credentialFill)(o.gitBin || 'git', o.root, host);
    return r;
  }

  function apiFor(remote, tok) {
    if (remote.kind === 'github') {
      const apiBase = remote.host === 'github.com' ? 'https://api.github.com' : `https://${remote.host}/api/v3`;
      return createApi({ token: tok, apiBase, webBase: `https://${remote.host}`, fetch: o.fetch });
    }
    return null;
  }

  async function gitlab(method, p, body, tok, host) {
    const f = o.fetch || globalThis.fetch;
    const res = await f(`https://${host}/api/v4${p}`, { method, headers: { 'private-token': tok, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(`GitLab answered ${res.status}: ${json?.message ? JSON.stringify(json.message) : res.statusText}`), { code: 'gitlab_error' });
    return json;
  }

  /** A pull request title and description from the commits of the branch. */
  async function describePr({ task, base } = {}) {
    const st = await status();
    const b = base || st.defaultBranch;
    const lg = await git.run(['log', '--format=%s', `origin/${b}..HEAD`], { allowFail: true });
    const subjects = (lg.code ? (await git.log(10)).map((c) => c.subject) : lg.stdout.split('\n')).filter(Boolean).slice(0, 30);
    const issues = relatedIssues(task, st.branch, ...subjects);
    let title = task ? fallbackMessage([], task) : subjects[subjects.length - 1] || `Changes from ${st.branch}`;
    let body = `## Summary\n\n${subjects.map((s) => `- ${s}`).join('\n') || '- See the commits.'}\n`;
    if (o.chat && subjects.length) {
      try {
        const r = await o.chat([
          { role: 'system', content: 'Write a pull request. Answer as JSON {"title": string, "body": string}. Title: one sentence, at most 70 characters. Body: a Summary section and a Testing section in Markdown, plain words, no emoji, no dashes as punctuation.' },
          { role: 'user', content: `${task ? `Task: ${task}\n` : ''}Commits:\n${subjects.join('\n')}` }
        ], { maxTokens: 500, temperature: 0.2, schema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } }, required: ['title', 'body'] } });
        const j = r.json || JSON.parse(r.text);
        if (j?.title) title = String(j.title).slice(0, 120);
        if (j?.body) body = String(j.body).slice(0, 20_000);
      } catch { /* keep the plain one */ }
    }
    if (issues.length) body += `\n${issues.map((n) => `Closes #${n}`).join('\n')}\n`;
    return { title, body, base: b, head: st.branch, issues };
  }

  /**
   * Opens a pull request for the current branch: moves work off the default branch to a feature
   * branch first, pushes it, then opens the PR with gh, glab or the API.
   */
  async function openPr({ task, base, draft = false } = {}) {
    let st = await status();
    if (!st.remote) return { opened: false, reason: 'this repository has no remote to open a pull request on' };
    if (!st.branch || st.branch === st.defaultBranch || (o.settings().protectedBranches || []).includes(st.branch)) {
      await branch(branchName(task));
      st = await status();
    }
    if ((await git.status()).length) await commit({ task });
    const pushed = await push();
    if (!pushed.pushed) return { opened: false, reason: pushed.reason };
    const d = await describePr({ task, base });
    const remote = st.remote;
    if (remote.kind === 'github' && await hasCli('gh')) {
      const r = await run('gh', ['pr', 'create', '--title', d.title, '--body', d.body, '--base', d.base, '--head', d.head, ...(draft ? ['--draft'] : [])], { cwd: o.root, timeoutMs: 60_000 });
      if (r.code === 0) return { opened: true, via: 'gh', url: r.stdout.trim().split('\n').pop(), ...d };
    }
    if (remote.kind === 'gitlab' && await hasCli('glab')) {
      const r = await run('glab', ['mr', 'create', '--title', d.title, '--description', d.body, '--target-branch', d.base, '--source-branch', d.head, '--yes'], { cwd: o.root, timeoutMs: 60_000 });
      if (r.code === 0) return { opened: true, via: 'glab', url: (r.stdout.match(/https?:\/\/\S+/) || [''])[0], ...d };
    }
    const tok = await token(remote.host, remote.kind);
    if (!tok) return { opened: false, reason: `no login for ${remote.host} was found: sign in with the ${remote.kind === 'gitlab' ? 'glab' : 'gh'} CLI or save your git credentials, then try again`, ...d };
    if (remote.kind === 'github') {
      const pr = await apiFor(remote, tok).createPull(remote.owner, remote.repo, { title: d.title, head: d.head, base: d.base, body: d.body, draft });
      return { opened: true, via: 'api', url: pr.url, number: pr.number, ...d };
    }
    if (remote.kind === 'gitlab') {
      const mr = await gitlab('POST', `/projects/${encodeURIComponent(`${remote.owner}/${remote.repo}`)}/merge_requests`, { title: d.title, description: d.body, source_branch: d.head, target_branch: d.base }, tok, remote.host);
      return { opened: true, via: 'api', url: mr.web_url, number: mr.iid, ...d };
    }
    return { opened: false, reason: `${remote.host} is not GitHub or GitLab`, ...d };
  }

  /** The open pull request of the current branch on GitHub. */
  async function currentPr() {
    const st = await status();
    if (st.remote?.kind !== 'github') return null;
    const tok = await token(st.remote.host, 'github');
    if (!tok) return null;
    const api = apiFor(st.remote, tok);
    const { json } = await api.call('GET', `/repos/${st.remote.owner}/${st.remote.repo}/pulls?head=${encodeURIComponent(`${st.remote.owner}:${st.branch}`)}&state=open`);
    const p = Array.isArray(json) ? json[0] : null;
    return p ? { api, remote: st.remote, number: p.number, headSha: p.head?.sha, url: p.html_url } : null;
  }

  /**
   * Watches CI on the pull request until it ends (or the time runs out).
   * @returns {Promise<{ state: string, checks: any[], failed: any[], logs?: string }>}
   */
  async function watchCi({ intervalMs = 20_000, timeoutMs = 30 * 60_000, onProgress, signal, sleep = defaultSleep } = {}) {
    const pr = await currentPr();
    if (!pr) return { state: 'unknown', checks: [], failed: [], reason: 'no open pull request on GitHub for this branch' };
    const end = Date.now() + timeoutMs;
    for (;;) {
      const ci = await pr.api.ci(pr.remote.owner, pr.remote.repo, pr.headSha);
      onProgress?.(ci);
      if (ci.state !== 'pending' || Date.now() > end || signal?.aborted) {
        const failed = ci.checks.filter((c) => ['failure', 'error', 'timed_out'].includes(c.conclusion));
        let logs = '';
        if (failed.length && await hasCli('gh')) {
          const r = await run('gh', ['run', 'view', '--log-failed'], { cwd: o.root, timeoutMs: 60_000 });
          if (r.code === 0) logs = r.stdout.slice(-12_000);
        }
        return { state: ci.state, checks: ci.checks, failed, logs, pr: pr.number };
      }
      await sleep(intervalMs, signal);
    }
  }

  /** Review comments on the pull request (inline and general). */
  async function reviewComments() {
    const pr = await currentPr();
    if (!pr) return { comments: [], reason: 'no open pull request on GitHub for this branch' };
    const base = `/repos/${pr.remote.owner}/${pr.remote.repo}`;
    const [inline, general] = await Promise.all([pr.api.call('GET', `${base}/pulls/${pr.number}/comments?per_page=100`), pr.api.call('GET', `${base}/issues/${pr.number}/comments?per_page=100`)]);
    const comments = [
      ...(inline.json || []).map((c) => ({ id: c.id, kind: 'inline', author: c.user?.login, body: c.body, path: c.path, line: c.line ?? c.original_line, replyTo: c.in_reply_to_id || null })),
      ...(general.json || []).map((c) => ({ id: c.id, kind: 'general', author: c.user?.login, body: c.body }))
    ];
    return { pr: pr.number, comments };
  }

  async function replyComment(comment, body) {
    const pr = await currentPr();
    if (!pr) throw Object.assign(new Error('no open pull request on GitHub for this branch'), { code: 'not_found' });
    const base = `/repos/${pr.remote.owner}/${pr.remote.repo}`;
    if (comment.kind === 'inline') return (await pr.api.call('POST', `${base}/pulls/${pr.number}/comments/${comment.id}/replies`, { body })).json;
    return (await pr.api.call('POST', `${base}/issues/${pr.number}/comments`, { body })).json;
  }

  return { git, status, message, commit, branch, push, afterStep, defaultBranch, describePr, openPr, watchCi, reviewComments, replyComment, token };
}

function defaultSleep(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

/** Asks git's credential store (the person's own helpers) for the password or token of a host. Never prompts. */
export function credentialFill(bin, cwd, host) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(bin, ['credential', 'fill'], { cwd, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never' }, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch { resolve(null); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 15_000);
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.stdout.on('data', (c) => { out += c; });
    child.on('close', (code) => {
      clearTimeout(timer);
      const m = /^password=(.+)$/m.exec(out);
      resolve(code === 0 && m ? m[1].trim() : null);
    });
    child.stdin.end(`protocol=https\nhost=${host}\n\n`);
  });
}
