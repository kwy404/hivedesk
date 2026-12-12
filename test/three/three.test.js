// The 3D maker: every known object builds a valid mesh, words in several languages find the object and its color,
// a picture becomes a rounded colored solid (or a plate), and the GLB, OBJ and STL files are valid.
import { describe, it, expect } from 'vitest';
import { shapeFromText, findObject, colorOf, OBJECTS } from '../../src/three/shapes.js';
import { reliefFromPixels, foreground } from '../../src/three/relief.js';
import { toGlb, readGlb, meshFromGlb, toObj, parseObj, toStl, bounds } from '../../src/three/mesh.js';

function checkMesh(m) {
  expect(m.vertices).toBeGreaterThan(3);
  expect(m.positions.length).toBe(m.vertices * 3);
  expect(m.normals.length).toBe(m.vertices * 3);
  expect(m.colors.length).toBe(m.vertices * 3);
  expect(m.indices.length).toBe(m.triangles * 3);
  for (const i of m.indices) expect(i).toBeLessThan(m.vertices);
  for (const v of m.positions) expect(Number.isFinite(v)).toBe(true);
}

/** A picture: a colored disc on a white background (or noise everywhere when plate is true). */
function picture(w = 80, h = 80, plate = false) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inside = Math.hypot(x - w / 2, y - h / 2) < w * 0.3;
    const c = plate ? [(x * 7) % 256, (y * 5) % 256, 120] : inside ? [200, 40, 40] : [250, 250, 250];
    data.set([...c, 255], i);
  }
  return { width: w, height: h, data };
}

describe('words to a model', () => {
  it('finds objects and colors in several languages', () => {
    expect(findObject('crie um modelo 3D de uma cadeira').id).toBe('chair');
    expect(findObject('a red sports car').id).toBe('car');
    expect(findObject('une maison').id).toBe('house');
    expect(findObject('ein Baum').id).toBe('tree');
    expect(findObject('木のテーブル').id).toBe('table');
    expect(findObject('의자').id).toBe('chair');
    expect(findObject('стул').id).toBe('chair');
    expect(findObject('a dragon')).toBeNull();
    expect(colorOf('uma xicara azul')).toBe('blue');
    expect(colorOf('빨간 자동차')).toBe('red');
    expect(colorOf('mesa de madeira')).toBe('wood');
    expect(colorOf('nothing')).toBeNull();
  });
  it('every object builds a valid mesh standing on the floor', () => {
    for (const o of OBJECTS) {
      const r = shapeFromText(o.words[0], { seed: 1 });
      expect(r.object).toBe(o.id);
      checkMesh(r.mesh);
      const b = bounds(r.mesh.positions);
      expect(Math.abs(b.min[1])).toBeLessThan(1e-5);
      expect(b.max[1]).toBeGreaterThan(0.01);
    }
  });
  it('an unknown object is a sculpture that says it did not match', () => {
    const r = shapeFromText('a dragon');
    expect(r).toMatchObject({ object: 'sculpture', matched: false });
    checkMesh(r.mesh);
  });
  it('the same words give the same model, a red chair is red', () => {
    expect(shapeFromText('cadeira').mesh.positions).toEqual(shapeFromText('cadeira').mesh.positions);
    const red = shapeFromText('cadeira vermelha').mesh.colors;
    expect(red[0]).toBeGreaterThan(0.7);
    expect(red[1]).toBeLessThan(0.3);
  });
});

describe('a picture to a model', () => {
  it('cuts the object from a plain background and puffs it up on both sides', () => {
    const fg = foreground(picture());
    expect(fg.share).toBeGreaterThan(0.2);
    expect(fg.share).toBeLessThan(0.4);
    const m = reliefFromPixels(picture(), { height: 1 });
    checkMesh(m);
    expect(m.kind).toBe('inflated');
    const b = bounds(m.positions);
    expect(b.max[1]).toBeCloseTo(1, 3);
    expect(b.max[2] - b.min[2]).toBeGreaterThan(0.2); // real depth, not a flat card
    // the color comes from the picture
    let red = 0;
    for (let i = 0; i < m.colors.length; i += 3) if (m.colors[i] > 0.6 && m.colors[i + 1] < 0.3) red++;
    expect(red / m.vertices).toBeGreaterThan(0.8);
  });
  it('a picture without a clear background is a relief plate', () => {
    const m = reliefFromPixels(picture(60, 40, true));
    expect(m.kind).toBe('plate');
    checkMesh(m);
  });
});

describe('files', () => {
  const mesh = shapeFromText('table', { seed: 2 }).mesh;
  it('GLB: header, JSON, counts and a round trip', () => {
    const glb = toGlb(mesh, { name: 'mesa' });
    expect(new TextDecoder().decode(glb.subarray(0, 4))).toBe('glTF');
    const g = readGlb(glb);
    expect(g).toMatchObject({ version: 2, length: glb.length });
    expect(glb.length % 4).toBe(0);
    expect(g.json.accessors[0]).toMatchObject({ count: mesh.vertices, type: 'VEC3', componentType: 5126 });
    expect(g.json.accessors[3].count).toBe(mesh.triangles * 3);
    expect(g.json.meshes[0].primitives[0].attributes).toEqual({ POSITION: 0, NORMAL: 1, COLOR_0: 2 });
    const back = meshFromGlb(glb);
    expect(back.vertices).toBe(mesh.vertices);
    expect(Array.from(back.indices)).toEqual(Array.from(mesh.indices));
    expect(readGlb(new Uint8Array(30))).toBeNull();
  });
  it('OBJ parses back to the same counts, STL has 50 bytes per triangle', () => {
    const o = parseObj(toObj(mesh));
    expect(o).toMatchObject({ vertices: mesh.vertices, triangles: mesh.triangles });
    expect(() => parseObj('v 1 2\nf 1 2 3')).toThrow();
    const stl = toStl(mesh);
    expect(stl.length).toBe(84 + 50 * mesh.triangles);
    expect(new DataView(stl.buffer).getUint32(80, true)).toBe(mesh.triangles);
  });
});
