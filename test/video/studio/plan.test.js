// Editing by prompt (src/video/studio/plan.js): words in ten languages to a plan, the chat model fallback, and
// the plan applied to a project (timing ops as one cut, looks as clip color and fx, the rest left pending).
// Also the clip effects in the model and the render (stabilize, sharpen, upscale, color key, looks).
import { describe, it, expect } from 'vitest';
import { planByRules, planEdit, cleanOps, applyPlan, secondsIn } from '../../../src/video/studio/plan.js';
import { createProject, addClip, projectDuration, normalizeProject } from '../../../src/video/studio/model.js';
import { buildRenderArgs, fxFilters } from '../../../src/video/studio/render.js';

const ops = (t, o) => planByRules(t, o).ops;
const names = (t, o) => ops(t, o).map((x) => x.op);

describe('words to a plan', () => {
  it('understands "cut the silences and keep the best N seconds" in the ten languages', () => {
    for (const t of [
      'cut the silences and keep the best 30 seconds', 'corta os silencios e deixa so os melhores 30 segundos', 'quita los silencios y deja los mejores momentos de 30 segundos',
      'supprime les silences et garde les meilleurs moments, 30 secondes', 'entferne die Stille und behalte die besten Momente, 30 Sekunden', 'togli i silenzi e tieni i momenti migliori di 30 secondi',
      '無音をカットしてハイライト30秒にして', '침묵을 제거하고 하이라이트 30초만 남겨', '去掉静音，保留30秒精彩部分', 'убери паузы и оставь лучшие моменты на 30 секунд'
    ]) expect(ops(t), t).toEqual([{ op: 'removeSilences' }, { op: 'keepBest', seconds: 30 }]);
  });
  it('understands captions, music, looks, background, stabilize, upscale, vertical, b-roll and style', () => {
    expect(ops('legendas animadas estilo tiktok')).toEqual([{ op: 'captions', style: 'pop' }]);
    for (const t of ['add captions', 'subtítulos', 'sous-titres', 'Untertitel', 'sottotitoli', '字幕を付けて', '자막 넣어줘', '加字幕', 'добавь субтитры']) expect(names(t), t).toEqual(['captions']);
    for (const t of ['black and white', 'blanco y negro', 'noir et blanc', 'schwarz weiss', 'bianco e nero', '白黒にして', '흑백으로', '黑白', 'сделай чёрно-белым']) expect(ops(t), t).toEqual([{ op: 'grade', look: 'bw' }]);
    for (const [t, mood] of [['troca a música por uma mais calma', 'calm'], ['добавь спокойную музыку', 'calm'], ['aggiungi musica epica', 'epic'], ['agrega música alegre', 'happy'], ['加上欢快的音乐', 'happy']]) expect(ops(t), t).toEqual([{ op: 'music', mood }]);
    expect(ops('look de cinema')).toEqual([{ op: 'grade', look: 'cinema' }]);
    expect(names('remove o fundo, estabiliza e melhora a qualidade')).toEqual(['removeBackground', 'stabilize', 'upscale']);
    expect(ops('versão vertical acompanhando o rosto')).toEqual([{ op: 'reframe', preset: 'instagram_reels', follow: 'face' }]);
    expect(ops('make a youtube shorts version')).toEqual([{ op: 'reframe', preset: 'youtube_shorts', follow: 'center' }]);
    expect(ops('add b-roll of a city at night')).toEqual([{ op: 'broll', prompt: 'a city at night' }]);
    expect(ops('sincroniza os cortes com a batida')).toEqual([{ op: 'beatSync' }]);
    expect(ops('remove the ums')).toEqual([{ op: 'removeFillers' }]);
    expect(names('add tiktok captions')).toEqual(['captions']);
  });
  it('finds the reference of "in the style of" among the bin names (never guessing from short names)', () => {
    const refs = [{ id: 'med_aaaaaa01', name: 'ab' }, { id: 'med_trailer01', name: 'trailer' }];
    expect(ops('no estilo do trailer', { refs })).toEqual([{ op: 'styleOf', mediaId: 'med_trailer01' }]);
    expect(ops('edit in the style of my favorite', { refs })).toEqual([{ op: 'styleOf', mediaId: null }]);
    expect(ops('edit in the style of my favorite', { refs: [...refs, { id: 'med_marked001', name: 'x', reference: true }] })).toEqual([{ op: 'styleOf', mediaId: 'med_marked001' }]);
  });
  it('reads seconds and minutes', () => {
    expect(secondsIn('deixa 45s')).toBe(45);
    expect(secondsIn('um corte de 1 minuto')).toBe(60);
    expect(secondsIn('nothing')).toBe(null);
  });
  it('asks the chat model only when the rules find nothing, and keeps its answer to known ops', async () => {
    let asked = 0;
    const turn = async () => { asked++; return { text: 'sure: {"ops":[{"op":"grade","look":"teal"},{"op":"keepBest","seconds":"12"},{"op":"delete everything"},{"op":"captions","style":"huge"}]}' }; };
    const r = await planEdit('make it punchy and short', { turn });
    expect(r).toEqual({ ops: [{ op: 'keepBest', seconds: 12 }, { op: 'captions', style: 'words' }], source: 'model' });
    const rules = await planEdit('remove silences', { turn });
    expect(rules.source).toBe('rules');
    expect(asked).toBe(1);
    expect(await planEdit('make it punchy', { turn: async () => { throw new Error('offline'); } })).toEqual({ ops: [], source: 'rules' });
    expect(await planEdit('make it punchy')).toEqual({ ops: [], source: 'rules' });
    expect(cleanOps([{ op: 'styleOf', mediaId: '../x' }])).toEqual([{ op: 'styleOf', mediaId: null }]);
  });
});

function project() {
  let p = createProject({ width: 1920, height: 1080 });
  const T = Object.fromEntries(p.tracks.map((t) => [t.kind, t.id]));
  p = addClip(p, { id: 'clp_main0001', kind: 'video', track: T.video, media: 'med_vid001', start: 0, in: 0, out: 9 });
  p = addClip(p, { id: 'clp_titl0001', kind: 'text', track: T.text, start: 9, out: 1, text: { value: 'end' } });
  return p;
}
const ANALYSIS = {
  shots: [{ n: 1, s: 0, e: 3 }, { n: 2, s: 3, e: 6 }, { n: 3, s: 6, e: 9 }],
  silences: [{ s: 1.2, e: 2.4 }, { s: 6.6, e: 7.8 }],
  highlights: [{ s: 3, e: 6, score: 0.5 }, { s: 0, e: 1, score: 0.4 }],
  beats: [], keyColor: null
};

describe('a plan applied to a project', () => {
  it('removes the silences and keeps the best 6 seconds in one cut, rippled on every track', () => {
    const r = applyPlan(project(), 'clp_main0001', [{ op: 'removeSilences' }, { op: 'keepBest', seconds: 6 }], ANALYSIS);
    expect(r.applied.map((x) => x.op)).toEqual(['removeSilences', 'keepBest']);
    expect(r.skipped).toEqual([]);
    const parts = r.project.clips.filter((c) => c.media === 'med_vid001');
    expect(parts.reduce((n, c) => n + c.out - c.in, 0)).toBeCloseTo(6, 2);
    // the end title after the video moved left with the cut (ripple on every track)
    expect(r.project.clips.find((c) => c.id === 'clp_titl0001').start).toBeCloseTo(6, 2);
    // nothing kept from inside a silence
    for (const k of r.keep) for (const s of ANALYSIS.silences) expect(k.e <= s.s + 0.11 || k.s >= s.e - 0.11).toBe(true);
    expect(r.keep.some((k) => k.s <= 3 && k.e >= 6)).toBe(true);
  });
  it('skips with a reason what the analysis cannot support', () => {
    const r = applyPlan(project(), 'clp_main0001', [{ op: 'removeFillers' }, { op: 'beatSync' }, { op: 'removeBackground' }, { op: 'removeSilences' }], { shots: [] });
    expect(r.skipped).toEqual([{ op: 'removeFillers', reason: 'no_transcript' }, { op: 'beatSync', reason: 'no_beat' }, { op: 'removeBackground', reason: 'no_plain_background' }, { op: 'removeSilences', reason: 'no_sound' }]);
    expect(projectDuration(r.project)).toBe(10);
  });
  it('cuts fillers out and snaps cut ends to beats', () => {
    const r = applyPlan(project(), 'clp_main0001', [{ op: 'removeFillers' }, { op: 'beatSync' }], { fillers: [{ w: 'um', s: 4, e: 4.4 }], beats: [3.9, 8] });
    expect(r.applied[0]).toEqual({ op: 'removeFillers', count: 1 });
    expect(r.keep[0].e).toBe(3.9);
    expect(projectDuration(r.project)).toBeLessThan(10);
  });
  it('sets looks and effects as clip color and fx, and leaves engine ops pending', () => {
    const r = applyPlan(project(), 'clp_main0001', [{ op: 'grade', look: 'cinema' }, { op: 'stabilize' }, { op: 'upscale' }, { op: 'removeBackground' }, { op: 'captions', style: 'pop' }, { op: 'music', mood: 'calm' }], { ...ANALYSIS, keyColor: '#14c828' });
    const c = r.project.clips.find((x) => x.id === 'clp_main0001');
    expect(c.fx).toEqual({ stabilize: true, sharpen: 0.4, upscale: true, key: { color: '#14c828', similarity: 0.22, blend: 0.08 }, grade: 'cinema' });
    expect(c.color.contrast).toBeCloseTo(1.12);
    expect(r.pending.map((x) => x.op)).toEqual(['captions', 'music']);
    expect(r.keep).toBe(null);
  });
  it('drops fx that are all default and keeps the old clip shape', () => {
    const p = normalizeProject(project());
    expect(p.clips[0].fx).toBeUndefined();
    const q = normalizeProject({ ...p, clips: p.clips.map((c) => ({ ...c, fx: { grade: 'teal', sharpen: 7 } })) });
    expect(q.clips.find((c) => c.kind === 'video').fx).toEqual({ stabilize: false, sharpen: 1, upscale: false, key: null, grade: 'none' });
  });
});

describe('clip effects in the render', () => {
  it('builds the filters of each effect', () => {
    expect(fxFilters(null)).toEqual([]);
    expect(fxFilters({ grade: 'bw' })).toEqual(['hue=s=0']);
    expect(fxFilters({ grade: 'vintage' }).join(',')).toContain('curves=preset=vintage');
    expect(fxFilters({ grade: 'cinema' }).join(',')).toContain('colorbalance=');
    expect(fxFilters({ sharpen: 1 })[0]).toMatch(/^unsharp=5:5:1\.5/);
    expect(fxFilters({ key: { color: '#14c828', similarity: 0.2, blend: 0.1 } })).toEqual(['colorkey=0x14c828:0.2:0.1', 'format=yuva420p']);
  });
  it('puts deshake, lanczos scaling and the key in the video chain', () => {
    let p = project();
    p = { ...p, clips: p.clips.map((c) => (c.kind === 'video' ? { ...c, fx: { stabilize: true, upscale: true, sharpen: 0.5, key: { color: '#00ff00' }, grade: 'warm' } } : c)) };
    const MEDIA = { med_vid001: { file: '/m/v.mp4', kind: 'video', duration: 10, width: 640, height: 360, hasAudio: true } };
    const r = buildRenderArgs(normalizeProject(p), { media: MEDIA, output: '/o.mp4', fontFile: null, textDir: '/tmp/j', encoders: { h264: 'libx264' } });
    const g = r.args[r.args.indexOf('-filter_complex') + 1];
    expect(g).toContain('deshake=rx=32:ry=32');
    expect(g).toContain('flags=lanczos');
    expect(g).toContain('unsharp=5:5:0.9');
    expect(g).toContain('colorkey=0x00ff00:0.2:0.08');
    expect(g.indexOf('deshake')).toBeLessThan(g.indexOf('colorkey'));
    const plain = buildRenderArgs(normalizeProject(project()), { media: MEDIA, output: '/o.mp4', fontFile: null, textDir: '/tmp/j', encoders: { h264: 'libx264' } });
    const g2 = plain.args[plain.args.indexOf('-filter_complex') + 1];
    expect(g2).not.toContain('deshake');
    expect(g2).not.toContain('lanczos');
  });
});
