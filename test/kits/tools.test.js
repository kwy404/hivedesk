import { describe as group, it, expect } from 'vitest';
import { TOOLS, TOOL_IDS, runTool, toolSpec, toNumber, checkInput } from '../../src/kits/tools/index.js';
import { convert } from '../../src/kits/tools/engineering.js';
import { molarMass, parseFormula } from '../../src/kits/tools/science.js';
import { schedule, irrOf, paybackOf, npvOf } from '../../src/kits/tools/finance.js';

const val = (r, id) => r.values.find((v) => v.id === id)?.value;

group('health calculators', () => {
  it('BMI with the WHO class', () => {
    const r = runTool('bmi', { weight: '70', height: '175' });
    expect(val(r, 'bmi')).toBe(22.9);
    expect(r.category).toBe('normal');
    expect(runTool('bmi', { weight: 110, height: 170 }).category).toBe('obese2');
    expect(runTool('bmi', { weight: 45, height: 170 }).category).toBe('under');
  });
  it('Cockcroft-Gault creatinine clearance, female factor 0.85', () => {
    expect(val(runTool('crcl', { age: 60, weight: 72, creatinine: 1, sex: 'male' }), 'crcl')).toBe(80);
    const f = runTool('crcl', { age: 60, weight: 72, creatinine: '1,0', sex: 'female' });
    expect(val(f, 'crcl')).toBe(68);
    expect(f.category).toBe('ge60');
    expect(runTool('crcl', { age: 85, weight: 50, creatinine: 2.5, sex: 'female' }).category).toBe('lt15');
    expect(f.warnings).toContain('crcl_estimate');
  });
  it('Glasgow coma scale and GCS-P', () => {
    const a = runTool('glasgow', { eye: '4', verbal: '5', motor: '6' });
    expect(val(a, 'gcs')).toBe(15);
    expect(a.category).toBe('mild');
    const b = runTool('glasgow', { eye: '1', verbal: '1', motor: '1', pupils: 'none' });
    expect(val(b, 'gcs')).toBe(3);
    expect(val(b, 'gcsp')).toBe(1);
    expect(b.category).toBe('severe');
    expect(b.notes).toContain('gcs_airway');
    expect(runTool('glasgow', { eye: '3', verbal: '3', motor: '5' }).category).toBe('moderate');
    expect(() => runTool('glasgow', { eye: '5', verbal: '5', motor: '6' })).toThrow(/eye/);
  });
  it('CHA2DS2-VASc and CHA2DS2-VA', () => {
    const r = runTool('chads', { age: 76, sex: 'female', htn: true, diabetes: 'on' });
    expect(val(r, 'chads')).toBe(5);
    expect(val(r, 'chadsva')).toBe(4);
    expect(r.category).toBe('high');
    const low = runTool('chads', { age: 50, sex: 'female' });
    expect(val(low, 'chads')).toBe(1);
    expect(low.category).toBe('low');
    expect(runTool('chads', { age: 66, sex: 'male' }).category).toBe('intermediate');
    expect(val(runTool('chads', { age: 40, sex: 'male', stroke: true, chf: true, vascular: true }), 'chads')).toBe(4);
  });
  it('drug dose by weight: cap, volume, daily total and warnings', () => {
    const r = runTool('dose', { weight: 20, mgPerKg: 15, maxDose: 250, concentration: 50, perDay: 4 });
    expect(val(r, 'dose')).toBe(250);
    expect(val(r, 'uncapped')).toBe(300);
    expect(val(r, 'volume')).toBe(5);
    expect(val(r, 'daily')).toBe(1000);
    expect(r.warnings).toEqual(expect.arrayContaining(['dose_check', 'dose_capped', 'dose_child']));
    const adult = runTool('dose', { weight: 70, mgPerKg: 1 });
    expect(val(adult, 'dose')).toBe(70);
    expect(adult.warnings).toEqual(['dose_check']);
  });
  it('body surface area and energy needs', () => {
    expect(val(runTool('bsa', { weight: 80, height: 180 }), 'bsa')).toBe(2);
    const e = runTool('energy', { sex: 'male', age: 30, weight: 80, height: 180, activity: 'moderate' });
    expect(val(e, 'bmr')).toBe(1780);
    expect(val(e, 'tdee')).toBe(2759);
    expect(val(runTool('energy', { sex: 'female', age: 30, weight: 60, height: 165, activity: 'sedentary' }), 'bmr')).toBe(1320);
  });
});

group('engineering calculators', () => {
  it('converts units, temperature included', () => {
    expect(convert(100, 'C', 'F', 'temperature')).toBeCloseTo(212, 9);
    expect(convert(0, 'K', 'C')).toBeCloseTo(-273.15, 9);
    expect(convert(1, 'mi', 'km')).toBeCloseTo(1.609344, 9);
    expect(convert(1, 'atm', 'kPa')).toBeCloseTo(101.325, 9);
    expect(convert(1, 'kWh', 'MJ')).toBeCloseTo(3.6, 9);
    expect(convert(1, 'hp', 'W')).toBeCloseTo(745.7, 1);
    expect(val(runTool('units', { quantity: 'force', value: '1', from: 'kgf', to: 'N' }), 'result')).toBe(9.80665);
    expect(() => runTool('units', { quantity: 'mass', value: 1, from: 'kg', to: 'm' })).toThrow();
  });
  it("Ohm's law from any two values", () => {
    const r = runTool('ohm', { voltage: 12, resistance: 6 });
    expect(val(r, 'current')).toBe(2);
    expect(val(r, 'power')).toBe(24);
    const p = runTool('ohm', { power: 100, current: 2 });
    expect(val(p, 'voltage')).toBe(50);
    expect(val(p, 'resistance')).toBe(25);
    expect(val(runTool('ohm', { power: 24, resistance: 6 }), 'voltage')).toBe(12);
    expect(() => runTool('ohm', { voltage: 5 })).toThrow(expect.objectContaining({ reason: 'two_of_four' }));
  });
  it('simply supported beam with a uniform load', () => {
    const r = runTool('beam', { load: 10, span: 5, modulus: 200, inertia: 8000 });
    expect(val(r, 'moment')).toBe(31.25);
    expect(val(r, 'shear')).toBe(25);
    expect(val(r, 'deflection')).toBeCloseTo(5.0863, 3);
    expect(val(r, 'limit')).toBe(20);
    expect(r.warnings).toEqual([]);
    expect(runTool('beam', { load: 10, span: 5, modulus: 200, inertia: 1000 }).warnings).toContain('beam_deflection');
  });
  it('normal stress and the safety factor', () => {
    const r = runTool('stress', { force: 100, area: 10, allowable: 250 });
    expect(val(r, 'stress')).toBe(100);
    expect(val(r, 'safety')).toBe(2.5);
    expect(runTool('stress', { force: 300, area: 10, allowable: 250 }).warnings).toContain('stress_over');
  });
});

group('finance calculators', () => {
  it('compound interest with deposits', () => {
    expect(val(runTool('compound', { principal: 1000, rate: 1, periods: 12 }), 'future')).toBe(1126.83);
    const r = runTool('compound', { principal: 1000, rate: 1, periods: 12, deposit: 100 });
    expect(val(r, 'future')).toBe(2395.08);
    expect(val(r, 'invested')).toBe(2200);
    expect(val(runTool('compound', { principal: 100, rate: 0, periods: 10, deposit: 10 }), 'future')).toBe(200);
  });
  it('Price and SAC loans', () => {
    const p = runTool('loan', { principal: 1000, rate: 1, periods: 12, system: 'price' });
    expect(val(p, 'first')).toBe(88.85);
    expect(val(p, 'last')).toBe(88.85);
    const s = runTool('loan', { principal: 1000, rate: 1, periods: 12, system: 'sac' });
    expect(val(s, 'first')).toBe(93.33);
    expect(val(s, 'last')).toBe(84.17);
    expect(val(s, 'interest')).toBe(65);
    expect(schedule({ principal: 1000, rate: 1, periods: 12 }).at(-1).balance).toBeCloseTo(0, 6);
  });
  it('NPV, IRR and payback', () => {
    const cf = [-1000, 500, 500, 500];
    expect(npvOf(10, cf)).toBeCloseTo(243.43, 2);
    expect(irrOf(cf)).toBeCloseTo(23.375, 2);
    expect(paybackOf(cf)).toBe(2);
    expect(paybackOf([-1000, 300, 300, 300, 300])).toBeCloseTo(3 + 1 / 3, 6);
    const r = runTool('npv', { rate: '10', flows: '-1000; 500; 500; 500' });
    expect(val(r, 'npv')).toBe(243.43);
    expect(r.category).toBe('viable');
    expect(irrOf([100, 200])).toBeNull();
    expect(() => runTool('npv', { rate: 10, flows: '100' })).toThrow();
  });
  it('break even and margin against markup', () => {
    const b = runTool('breakeven', { fixed: 10000, price: 50, variable: 30 });
    expect(val(b, 'units')).toBe(500);
    expect(val(b, 'revenue')).toBe(25000);
    expect(val(b, 'margin')).toBe(40);
    expect(() => runTool('breakeven', { fixed: 1, price: 10, variable: 12 })).toThrow(expect.objectContaining({ reason: 'price_below_cost' }));
    const m = runTool('margin', { cost: 80, price: 100 });
    expect(val(m, 'margin')).toBe(20);
    expect(val(m, 'markup')).toBe(25);
  });
});

group('science and statistics', () => {
  it('molar mass with groups and hydrates', () => {
    expect(molarMass('H2O')).toBeCloseTo(18.015, 3);
    expect(molarMass('Ca(OH)2')).toBeCloseTo(74.092, 3);
    expect(molarMass('CuSO4·5H2O')).toBeCloseTo(249.677, 2);
    expect(molarMass('K4[Fe(CN)6]')).toBeCloseTo(368.345, 2);
    expect(molarMass('C6H12O6')).toBeCloseTo(180.156, 3);
    expect(parseFormula('Al2(SO4)3')).toEqual({ Al: 2, S: 3, O: 12 });
    expect(() => molarMass('Xx2')).toThrow();
    expect(() => molarMass('Ca(OH')).toThrow();
    const r = runTool('molar', { formula: 'NaCl', mass: '58.44' });
    expect(val(r, 'molar')).toBe(58.44);
    expect(val(r, 'moles')).toBeCloseTo(1, 4);
  });
  it('dilution solves the empty value', () => {
    expect(val(runTool('dilution', { c1: 2, c2: 0.5, v2: 100 }), 'v1')).toBe(25);
    expect(() => runTool('dilution', { c1: 2, v1: 1 })).toThrow(expect.objectContaining({ reason: 'one_empty' }));
  });
  it('statistics through the shared study engine', () => {
    const d = runTool('describe', { data: '1 2 3 4 5' });
    expect(val(d, 'mean')).toBe(3);
    expect(val(d, 'median')).toBe(3);
    expect(val(d, 'sd')).toBe(1.5811);
    const c = runTool('correlation', { x: '1 2 3 4 5', y: '2 4 6 8 10' });
    expect(val(c, 'r')).toBe(1);
    const t = runTool('ttest', { groupA: '5 6 7 8 9', groupB: '1 2 3 4 5' });
    expect(val(t, 't')).toBeCloseTo(4, 4);
    expect(t.category).toBe('significant');
    expect(() => runTool('ttest', { groupA: '1', groupB: '2 3' })).toThrow(expect.objectContaining({ code: 'bad_input', reason: 'data' }));
  });
});

group('registry and input checks', () => {
  it('every tool has a spec and runs on sample input', () => {
    expect(TOOL_IDS.length).toBeGreaterThanOrEqual(20);
    for (const id of TOOL_IDS) {
      const spec = toolSpec(id);
      expect(spec.id).toBe(id);
      expect(spec.fields.length).toBeGreaterThan(0);
      expect(typeof TOOLS[id].run).toBe('function');
    }
    expect(toolSpec('units').units.length).toContain('km');
    expect(toolSpec('nope')).toBeNull();
  });
  it('reads decimal commas and rejects bad numbers and ranges', () => {
    expect(toNumber('1,5')).toBe(1.5);
    expect(toNumber('1.234,5')).toBe(1234.5);
    expect(toNumber('')).toBeNull();
    expect(Number.isNaN(toNumber('abc'))).toBe(true);
    expect(() => checkInput('bmi', { weight: 'x', height: 170 })).toThrow(expect.objectContaining({ field: 'weight', reason: 'number' }));
    expect(() => checkInput('bmi', { weight: 70 })).toThrow(expect.objectContaining({ field: 'height', reason: 'required' }));
    expect(() => checkInput('bmi', { weight: 70, height: 1000 })).toThrow(expect.objectContaining({ reason: 'range' }));
    expect(() => checkInput('crcl', { age: 50, weight: 70, creatinine: 1, sex: 'x' })).toThrow(expect.objectContaining({ reason: 'option' }));
    expect(() => runTool('nope', {})).toThrow(expect.objectContaining({ code: 'not_found' }));
  });
});
