import { describe, it, expect } from 'vitest';
import { installOptions, missingInputs, buildConfig } from '../../src/mcp/install.js';
import { normalizeServer, loadRecommended } from '../../src/mcp/store.js';
import { regItem } from './fakes.js';

const entry = (extra) => normalizeServer(regItem('io.github.acme/tool', extra));

describe('installOptions', () => {
  it('lists npx, uvx, docker and remote ways, the runnable ones first', () => {
    const e = entry({
      packages: [
        { registryType: 'nuget', identifier: 'Acme.Tool', version: '1.0.0', transport: { type: 'stdio' } },
        { registryType: 'oci', identifier: 'docker.io/acme/tool', version: '1.0.0', transport: { type: 'stdio' } },
        { registryType: 'npm', identifier: '@acme/tool', version: '1.0.0', transport: { type: 'stdio' } },
        { registryType: 'pypi', identifier: 'acme-tool', version: '1.0.0', transport: { type: 'stdio' } }
      ],
      remotes: [{ type: 'streamable-http', url: 'https://acme.dev/mcp' }]
    });
    const opts = installOptions(e);
    expect(opts.map((o) => o.kind)).toEqual(['npx', 'uvx', 'docker', 'remote', 'other']);
    expect(opts[4].available).toBe(false);
    expect(opts[4].why).toMatch(/nuget/);
  });
  it('turns env vars, required arguments and header placeholders into fields', () => {
    const e = entry({
      packages: [{
        registryType: 'npm', identifier: '@acme/tool', version: '2.0.0', transport: { type: 'stdio' },
        environmentVariables: [{ name: 'ACME_API_KEY', isRequired: true, description: 'Your key' }, { name: 'ACME_REGION', default: 'eu' }],
        packageArguments: [{ type: 'positional', isRequired: true, valueHint: 'allowed_directory' }, { type: 'named', name: '--verbose' }]
      }],
      remotes: [{ type: 'streamable-http', url: 'https://{tenant}.acme.dev/mcp', headers: [{ name: 'Authorization', value: 'Bearer {token}', variables: { token: { isRequired: true, isSecret: true } } }] }]
    });
    const [npx, remote] = installOptions(e);
    const keys = npx.inputs.map((i) => i.key);
    expect(keys).toEqual(['env:ACME_API_KEY', 'env:ACME_REGION', 'arg:0']);
    expect(npx.inputs[0]).toMatchObject({ secret: true, required: true });
    expect(npx.inputs[2]).toMatchObject({ folder: true, label: 'allowed directory' });
    expect(remote.inputs.map((i) => i.key)).toEqual(['var:tenant', 'var:token']);
    expect(missingInputs(npx, {})).toEqual(['env:ACME_API_KEY', 'arg:0']);
    expect(missingInputs(npx, { 'env:ACME_API_KEY': 'k', 'arg:0': '/tmp' })).toEqual([]);
  });
});

describe('buildConfig', () => {
  const e = entry({
    packages: [
      { registryType: 'npm', identifier: '@acme/tool', version: '2.0.0', transport: { type: 'stdio' }, environmentVariables: [{ name: 'ACME_API_KEY', isRequired: true }], packageArguments: [{ type: 'positional', isRequired: true, valueHint: 'dir' }] },
      { registryType: 'pypi', identifier: 'acme-tool', version: '2.0.0', transport: { type: 'stdio' } },
      { registryType: 'oci', identifier: 'acme/tool', version: '2.0.0', transport: { type: 'stdio' }, environmentVariables: [{ name: 'ACME_API_KEY', isRequired: true }] }
    ],
    remotes: [{ type: 'sse', url: 'https://{tenant}.acme.dev/sse', headers: [{ name: 'Authorization', value: 'Bearer {token}' }] }]
  });
  it('builds an npx command with the version pinned and the key in env only', () => {
    const r = buildConfig(e, 'pkg:0', { 'env:ACME_API_KEY': 'secret-1', 'arg:0': '/home/me/notes' });
    expect(r.config).toEqual({ transport: 'stdio', command: 'npx', args: ['-y', '@acme/tool@2.0.0', '/home/me/notes'] });
    expect(r.env).toEqual({ ACME_API_KEY: 'secret-1' });
    expect(JSON.stringify(r.config)).not.toContain('secret-1');
  });
  it('builds uvx and docker commands (docker passes env by name)', () => {
    expect(buildConfig(e, 'pkg:1', {}).config).toEqual({ transport: 'stdio', command: 'uvx', args: ['acme-tool==2.0.0'] });
    const d = buildConfig(e, 'pkg:2', { 'env:ACME_API_KEY': 'k2' });
    expect(d.config.args).toEqual(['run', '-i', '--rm', '-e', 'ACME_API_KEY', 'acme/tool:2.0.0']);
    expect(d.env.ACME_API_KEY).toBe('k2');
  });
  it('builds a remote with the address and header filled in', () => {
    const r = buildConfig(e, 'remote:0', { 'var:tenant': 'me', 'var:token': 'tk' });
    expect(r.config).toEqual({ transport: 'sse', url: 'https://me.acme.dev/sse' });
    expect(r.headers).toEqual({ Authorization: 'Bearer tk' });
  });
  it('refuses when a required field is empty', () => {
    expect(() => buildConfig(e, 'pkg:0', {})).toThrow(expect.objectContaining({ code: 'missing_inputs', missing: ['env:ACME_API_KEY', 'arg:0'] }));
  });
  it('every curated server has a way to run', () => {
    for (const r of loadRecommended()) expect(installOptions(r).some((o) => o.available), r.id).toBe(true);
  });
});
