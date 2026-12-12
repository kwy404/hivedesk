// @vitest-environment happy-dom
// Every popover, menu and tooltip of the desktop goes through the shared placement of ui/js/position.js, so it
// flips above or below its button, slides back inside the screen and scrolls inside when it is taller than the
// room left. Here: the modules that open one import it (none places a box by hand any more), and the real
// workbench context menu, opened at the bottom right corner of a 1280x720 screen at 150 % (853x480 CSS px)
// with a list taller than the screen, ends inside the screen with a capped height that scrolls.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { UI, copyUi } from './desk-harness.js';

const OPENERS = [
  'js/menu.js', // context menus and submenus
  'js/tooltip.js', // tooltips
  'js/topbar.js', // the model and notification popovers of the top bar
  'chat/app.js', // the chat's menus (tools, export, conversation actions)
  'imagine/chat.js', // the picture shape menu
  'remote/host.js', // the remote screen chat and transfers popover
  'workbench/dialogs.js', // the code workbench context menu
];

let www = '';
afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

describe('popovers use the shared placement', () => {
  for (const rel of OPENERS) {
    it(`${rel} imports place() from position.js and sets no top or left by hand`, () => {
      const src = fs.readFileSync(path.join(UI, rel), 'utf8');
      expect(src).toMatch(/import\s*\{[^}]*\bplace\b[^}]*\}\s*from\s*['"][./]*(?:js\/)?position\.js['"]/);
      // A popover placed by hand reads the anchor rect and writes style.left/top from it.
      expect(src).not.toMatch(/\.style\.(?:left|top)\s*=\s*`\$\{(?:Math\.(?:max|min)\(\s*\d+,\s*Math\.min\(|r\.bottom)/);
    });
  }
});

describe('a context menu at the corner of a small screen', () => {
  it('flips above the pointer, stays inside 853x480 and scrolls inside', async () => {
    www = copyUi();
    window.happyDOM.setViewport({ width: 853, height: 480 });
    new Function(fs.readFileSync(path.join(UI, 'vendor', 'voodoo-1.0.0.full.min.js'), 'utf8')).call(window);
    const { contextMenu } = await import(pathToFileURL(path.join(www, 'workbench', 'dialogs.js')).href);
    // happy-dom lays nothing out: the menu measures 220 x 900 px (30 entries), taller than the screen.
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function rect() {
      if (this.classList?.contains('wb-menu')) return { x: 0, y: 0, left: 0, top: 0, width: 220, height: 900, right: 220, bottom: 900 };
      return real.call(this);
    };
    try {
      contextMenu(840, 470, Array.from({ length: 30 }, (_, i) => ({ label: `Entry ${i}`, run: () => {} })));
      const m = document.querySelector('.wb-menu');
      expect(m).toBeTruthy();
      const left = parseFloat(m.style.left);
      const top = parseFloat(m.style.top);
      const maxH = parseFloat(m.style.maxHeight);
      expect(m.style.position).toBe('fixed');
      expect(left).toBeGreaterThanOrEqual(4);
      expect(left + 220).toBeLessThanOrEqual(853 - 4);
      expect(top).toBeGreaterThanOrEqual(4);
      expect(maxH).toBeLessThanOrEqual(480 - 8);
      expect(top + maxH).toBeLessThanOrEqual(480 - 4);
      expect(m.style.overflowY).toBe('auto');
      expect(m.dataset.side).toBe('top');
    } finally {
      Element.prototype.getBoundingClientRect = real;
    }
  });
});

