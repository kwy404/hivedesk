// From a catalog entry to a server the MCP client can start: the ways to run it (npx, uvx, docker, or a remote
// HTTP address, as the registry entry says), the values the person must fill in (keys, tokens, folders), and
// the final client config. Secret values (environment variables and headers) are returned apart from the config
// so the caller stores them outside the plain settings file.

const fail = (code, message, extra) => Object.assign(new Error(message), { code, ...extra });

const KIND_BY_REGISTRY = { npm: 'npx', pypi: 'uvx', oci: 'docker' };

/** Words from a value hint or a variable name, for a label: "allowed_directory" -> "allowed directory". */
const humanize = (s) => String(s || '').replace(/^--?/, '').replace(/[_-]+/g, ' ').trim();

const placeholders = (s) => [...String(s || '').matchAll(/\{([A-Za-z0-9_.-]+)\}/g)].map((m) => m[1]);

/** The inputs of a list of arguments: fixed values need nothing, the others become fields. */
function argInputs(list, prefix) {
  const out = [];
  list.forEach((a, i) => {
    if (a.value != null && !placeholders(a.value).length) return;
    if (a.value != null) {
      for (const v of placeholders(a.value)) {
        const spec = a.variables?.[v] || {};
        out.push({ key: `var:${v}`, label: humanize(v), description: spec.description || a.description || '', required: spec.isRequired !== false, secret: !!spec.isSecret, placeholder: spec.placeholder || '', default: spec.default ?? '', target: 'config' });
      }
      return;
    }
    if (!a.isRequired && a.default == null) return; // optional and without a value: leave it out
    out.push({
      key: `${prefix}:${i}`, label: humanize(a.valueHint || a.name || 'value'), description: a.description || '',
      required: !!a.isRequired, secret: !!a.isSecret, placeholder: a.placeholder || '', default: a.default ?? '',
      choices: a.choices, folder: /dir|folder|path|repository/i.test(`${a.valueHint || ''} ${a.name || ''}`), target: a.isSecret ? 'secret' : 'config'
    });
  });
  return out;
}

function envInputs(list) {
  return list.map((e) => ({
    key: `env:${e.name}`, label: e.name, description: e.description || '', required: !!e.isRequired, secret: !!e.isSecret || /key|token|secret|password|auth/i.test(e.name),
    placeholder: e.placeholder || '', default: e.default ?? '', choices: e.choices, target: 'secret'
  }));
}

function headerInputs(list) {
  const out = [];
  for (const hd of list) {
    if (hd.value != null) {
      for (const v of placeholders(hd.value)) {
        const spec = hd.variables?.[v] || {};
        out.push({ key: `var:${v}`, label: humanize(v), description: spec.description || hd.description || '', required: spec.isRequired ?? !!hd.isRequired, secret: spec.isSecret ?? !!hd.isSecret, placeholder: spec.placeholder || '', default: spec.default ?? '', target: 'secret' });
      }
      continue;
    }
    out.push({ key: `header:${hd.name}`, label: hd.name, description: hd.description || '', required: !!hd.isRequired, secret: hd.isSecret !== false, placeholder: hd.placeholder || '', default: hd.default ?? '', target: 'secret' });
  }
  return out;
}

const uniq = (inputs) => {
  const seen = new Set();
  return inputs.filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true)));
};

/**
 * The ways to run a catalog entry, best first (a package that runs on this computer, then a remote address).
 * @param {object} entry a catalog entry (src/mcp/store.js normalizeServer)
 * @returns {Array<{ key: string, kind: 'npx'|'uvx'|'docker'|'remote', available: boolean, why?: string, label: string, inputs: object[] }>}
 */
export function installOptions(entry) {
  const out = [];
  (entry?.packages || []).forEach((p, i) => {
    const kind = KIND_BY_REGISTRY[p.registryType] || null;
    const local = (p.transport?.type || 'stdio') === 'stdio';
    const available = !!kind && local;
    out.push({
      key: `pkg:${i}`, kind: kind || 'other', available,
      ...(available ? {} : { why: !kind ? `packages of type ${p.registryType || 'unknown'} are not supported yet` : 'this package runs its own web server, which is not supported yet' }),
      label: `${kind || p.registryType} ${p.identifier}`,
      inputs: uniq([...envInputs(p.environmentVariables || []), ...argInputs(p.runtimeArguments || [], 'rarg'), ...argInputs(p.packageArguments || [], 'arg')])
    });
  });
  (entry?.remotes || []).forEach((r, i) => {
    const ok = r.type === 'streamable-http' || r.type === 'sse';
    const urlVars = placeholders(r.url).map((v) => {
      const spec = r.variables?.[v] || {};
      return { key: `var:${v}`, label: humanize(v), description: spec.description || '', required: spec.isRequired !== false, secret: !!spec.isSecret, placeholder: spec.placeholder || '', default: spec.default ?? '', choices: spec.choices, target: 'config' };
    });
    out.push({
      key: `remote:${i}`, kind: 'remote', available: ok, ...(ok ? {} : { why: `remote type ${r.type} is not supported` }),
      label: r.url, inputs: uniq([...urlVars, ...headerInputs(r.headers || [])])
    });
  });
  const rank = { npx: 0, uvx: 1, docker: 2, remote: 3, other: 9 };
  return out.sort((a, b) => Number(b.available) - Number(a.available) || rank[a.kind] - rank[b.kind]);
}

/** Missing required values, as input keys. */
export function missingInputs(option, values = {}) {
  return option.inputs.filter((x) => x.required && !String(values[x.key] ?? x.default ?? '').trim()).map((x) => x.key);
}

const fill = (s, values) => String(s).replace(/\{([A-Za-z0-9_.-]+)\}/g, (_, v) => String(values[`var:${v}`] ?? ''));

function argList(list, prefix, values) {
  const out = [];
  list.forEach((a, i) => {
    let v;
    if (a.value != null) v = fill(a.value, values);
    else v = String(values[`${prefix}:${i}`] ?? a.default ?? '').trim();
    if (a.value == null && !v) return;
    if (a.type === 'named' && a.name) {
      if (v === '' && a.value == null) return;
      out.push(a.name);
      if (v !== '') out.push(v);
    } else out.push(v);
  });
  return out;
}

/**
 * Builds the client config of one way to run an entry.
 * @param {object} entry
 * @param {string} optionKey from installOptions
 * @param {Record<string, string>} values input key -> value
 * @returns {{ config: { transport: 'stdio'|'http'|'sse', command?: string, args?: string[], url?: string },
 *             env: Record<string,string>, headers: Record<string,string>, kind: string, version: string }}
 */
export function buildConfig(entry, optionKey, values = {}) {
  const opts = installOptions(entry);
  const option = opts.find((o) => o.key === optionKey) || opts.find((o) => o.available);
  if (!option) throw fail('no_option', 'This server has no way to run that hivedesk supports.');
  if (!option.available) throw fail('unsupported', option.why || 'This way to run the server is not supported.');
  const missing = missingInputs(option, values);
  if (missing.length) throw fail('missing_inputs', 'Some required fields are empty.', { missing });
  const [type, idx] = option.key.split(':');
  const env = {};
  const headers = {};
  if (type === 'pkg') {
    const p = entry.packages[Number(idx)];
    for (const e of p.environmentVariables || []) {
      const v = String(values[`env:${e.name}`] ?? e.default ?? '').trim();
      if (v) env[e.name] = v;
    }
    const rargs = argList(p.runtimeArguments || [], 'rarg', values);
    const pargs = argList(p.packageArguments || [], 'arg', values);
    let command;
    let args;
    if (option.kind === 'npx') {
      command = 'npx';
      args = ['-y', ...rargs, p.version ? `${p.identifier}@${p.version}` : p.identifier, ...pargs];
    } else if (option.kind === 'uvx') {
      command = 'uvx';
      args = [...rargs, p.version ? `${p.identifier}==${p.version}` : p.identifier, ...pargs];
    } else {
      // Docker: the values reach the container by name (-e NAME), so they never appear on the command line.
      command = 'docker';
      const image = p.version && !/[:@]/.test(p.identifier.split('/').pop()) ? `${p.identifier}:${p.version}` : p.identifier;
      args = ['run', '-i', '--rm', ...Object.keys(env).flatMap((k) => ['-e', k]), ...rargs, image, ...pargs];
    }
    return { config: { transport: 'stdio', command, args }, env, headers, kind: option.kind, version: p.version || entry.version || '' };
  }
  const r = entry.remotes[Number(idx)];
  for (const hd of r.headers || []) {
    const v = hd.value != null ? fill(hd.value, values).trim() : String(values[`header:${hd.name}`] ?? hd.default ?? '').trim();
    if (v && !/^bearer\s*$/i.test(v)) headers[hd.name] = v;
  }
  const url = fill(r.url, values);
  if (!/^https?:\/\//i.test(url)) throw fail('bad_url', 'The server address is not a web address.');
  return { config: { transport: r.type === 'sse' ? 'sse' : 'http', url }, env, headers, kind: 'remote', version: entry.version || '' };
}
