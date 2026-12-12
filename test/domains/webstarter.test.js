import { describe, it, expect } from 'vitest';
import { siteName, siteParts, webStarter, starterFilesFor } from '../../src/crew/domains/webstarter.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkWorkspace } from '../../src/tools/check.js';
import { Workspace } from '../../src/tools/index.js';

const CANVAS = 'Crie um site de uma página só para a padaria Crumb: index.html com título, uma lista de três pães e o horário de funcionamento, e style.css com as cores da página.';

describe('the starter page of a web task the model could not finish', () => {
  it('reads the name and the parts the person asked for', () => {
    expect(siteName(CANVAS)).toBe('Crumb');
    expect(siteName('a one page site for a bakery called Bella, with the menu and the address')).toBe('Bella');
    expect(siteName('cria um site de pizzaria')).toBe(null);
    expect(siteParts(CANVAS)).toEqual(['título', 'lista de três pães', 'horário de funcionamento']);
    expect(siteParts('a one page site for a bakery called Bella, with the menu and the address')).toEqual(['menu', 'address']);
  });

  it('writes three files that fit together, pass the static checks and speak the person\'s language', () => {
    const files = webStarter({ request: CANVAS, lang: 'pt-BR' });
    expect(files['index.html']).toContain('<html lang="pt-BR">');
    expect(files['index.html']).toContain('<h1>Crumb</h1>');
    expect(files['index.html']).toContain('<h3>Lista de três pães</h3>');
    expect(files['index.html']).toContain('Contato');
    expect(files['index.html']).not.toMatch(/lorem/i);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-starter-'));
    try {
      for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
      expect(checkWorkspace(new Workspace(dir)).issues).toEqual([]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    expect(webStarter({ request: 'cria um site', lang: 'pt-BR' })['index.html']).toContain('<h1>Meu site</h1>');
  });

  it('picks the files a task names; the page brings its stylesheet and script', () => {
    expect(starterFilesFor({ title: 'Criar style.css' })).toEqual(['style.css']);
    expect(starterFilesFor({ title: 'Criar index.html' })).toEqual(['index.html', 'style.css', 'script.js']);
    expect(starterFilesFor({ title: 'Build the site' })).toEqual(['index.html', 'style.css', 'script.js']);
  });
});
