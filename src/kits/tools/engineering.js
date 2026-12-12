// Engineering and physics calculators of the knowledge kits: unit conversion, Ohm's law and electric power,
// a simply supported beam under a uniform load, and normal stress with a safety factor. Textbook formulas
// for study; norms (ABNT NBR and others) are named in the packs, never reproduced. Isomorphic.

const r = (v, d = 4) => (Number.isFinite(v) ? Number(v.toPrecision(Math.max(1, d + 2))) : v);

/** Units per quantity as the factor to the SI unit of that quantity (temperature is handled apart). */
export const UNITS = {
  length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, um: 1e-6, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344, nmi: 1852 },
  mass: { kg: 1, g: 0.001, mg: 1e-6, t: 1000, lb: 0.45359237, oz: 0.028349523125 },
  area: { 'm2': 1, 'cm2': 1e-4, 'mm2': 1e-6, 'km2': 1e6, ha: 1e4, 'ft2': 0.09290304, 'in2': 0.00064516, acre: 4046.8564224 },
  volume: { 'm3': 1, L: 0.001, mL: 1e-6, 'cm3': 1e-6, 'ft3': 0.028316846592, gal: 0.003785411784, 'in3': 1.6387064e-5 },
  temperature: { C: 1, F: 1, K: 1 },
  pressure: { Pa: 1, kPa: 1e3, MPa: 1e6, GPa: 1e9, bar: 1e5, atm: 101325, psi: 6894.757293168, mmHg: 133.322387415, 'kgf/cm2': 98066.5 },
  force: { N: 1, kN: 1e3, MN: 1e6, kgf: 9.80665, tf: 9806.65, lbf: 4.4482216152605 },
  energy: { J: 1, kJ: 1e3, MJ: 1e6, cal: 4.184, kcal: 4184, Wh: 3600, kWh: 3.6e6, BTU: 1055.05585262, eV: 1.602176634e-19 },
  power: { W: 1, kW: 1e3, MW: 1e6, hp: 745.69987158227, cv: 735.49875, 'BTU/h': 0.29307107017 },
  speed: { 'm/s': 1, 'km/h': 1 / 3.6, mph: 0.44704, kn: 1852 / 3600, 'ft/s': 0.3048 },
  moment: { 'N.m': 1, 'kN.m': 1e3, 'kgf.m': 9.80665, 'tf.m': 9806.65, 'lbf.ft': 1.3558179483314 }
};

function toKelvin(v, u) {
  if (u === 'K') return v;
  if (u === 'C') return v + 273.15;
  return (v - 32) * 5 / 9 + 273.15;
}
function fromKelvin(k, u) {
  if (u === 'K') return k;
  if (u === 'C') return k - 273.15;
  return (k - 273.15) * 9 / 5 + 32;
}

/**
 * Converts a value between two units of one quantity.
 * @throws err.code 'bad_input' for an unknown quantity or unit
 */
export function convert(value, from, to, quantity) {
  const q = quantity || Object.keys(UNITS).find((k) => from in UNITS[k] && to in UNITS[k]);
  const table = UNITS[q];
  if (!table || !(from in table) || !(to in table)) throw Object.assign(new Error(`cannot convert ${from} to ${to}`), { code: 'bad_input', field: 'to' });
  if (q === 'temperature') return fromKelvin(toKelvin(value, from), to);
  return (value * table[from]) / table[to];
}

export const units = {
  id: 'units',
  group: 'engineering',
  fields: [
    { id: 'quantity', type: 'select', options: Object.keys(UNITS) },
    { id: 'value', min: -1e300, max: 1e300 },
    { id: 'from', type: 'unit', of: 'quantity' },
    { id: 'to', type: 'unit', of: 'quantity' }
  ],
  run({ quantity, value, from, to }) {
    const v = convert(value, from, to, quantity);
    return { values: [{ id: 'result', value: r(v, 6), unit: to }] };
  }
};

export const ohm = {
  id: 'ohm',
  group: 'engineering',
  fields: [
    { id: 'voltage', unit: 'V', optional: true, min: -1e9, max: 1e9 },
    { id: 'current', unit: 'A', optional: true, min: -1e9, max: 1e9 },
    { id: 'resistance', unit: 'Ω', optional: true, min: 0, max: 1e15 },
    { id: 'power', unit: 'W', optional: true, min: -1e12, max: 1e12 }
  ],
  run(i) {
    let { voltage: V, current: I, resistance: R, power: P } = i;
    const known = [V, I, R, P].filter((x) => x != null).length;
    if (known < 2) throw Object.assign(new Error('give two of the four values'), { code: 'bad_input', field: 'voltage', reason: 'two_of_four' });
    if (V != null && I != null) { R = I ? V / I : Infinity; P = V * I; }
    else if (V != null && R != null) { I = V / R; P = (V * V) / R; }
    else if (V != null && P != null) { I = P / V; R = (V * V) / P; }
    else if (I != null && R != null) { V = I * R; P = I * I * R; }
    else if (I != null && P != null) { V = P / I; R = P / (I * I); }
    else { V = Math.sqrt(P * R); I = Math.sqrt(P / R); }
    return { values: [{ id: 'voltage', value: r(V), unit: 'V' }, { id: 'current', value: r(I), unit: 'A' }, { id: 'resistance', value: r(R), unit: 'Ω' }, { id: 'power', value: r(P), unit: 'W' }] };
  }
};

export const beam = {
  id: 'beam',
  group: 'engineering',
  fields: [
    { id: 'load', unit: 'kN/m', min: 0, max: 1e6 },
    { id: 'span', unit: 'm', min: 0.01, max: 1000 },
    { id: 'modulus', unit: 'GPa', min: 0.001, max: 1000 },
    { id: 'inertia', unit: 'cm⁴', min: 0.0001, max: 1e12 }
  ],
  run({ load, span, modulus, inertia }) {
    const w = load * 1e3; // N/m
    const E = modulus * 1e9; // Pa
    const I = inertia * 1e-8; // m4
    const M = (w * span * span) / 8 / 1e3; // kN.m
    const V = (w * span) / 2 / 1e3; // kN
    const d = ((5 * w * span ** 4) / (384 * E * I)) * 1e3; // mm
    const limit = (span * 1e3) / 250;
    return {
      values: [{ id: 'moment', value: r(M), unit: 'kN·m' }, { id: 'shear', value: r(V), unit: 'kN' }, { id: 'deflection', value: r(d), unit: 'mm' }, { id: 'limit', value: r(limit), unit: 'mm' }],
      warnings: d > limit ? ['beam_deflection'] : [],
      notes: ['beam_model']
    };
  }
};

export const stress = {
  id: 'stress',
  group: 'engineering',
  fields: [
    { id: 'force', unit: 'kN', min: -1e9, max: 1e9 },
    { id: 'area', unit: 'cm²', min: 1e-6, max: 1e9 },
    { id: 'allowable', unit: 'MPa', min: 1e-6, max: 1e6, optional: true }
  ],
  run({ force, area, allowable }) {
    const s = (force * 1e3) / (area * 1e-4) / 1e6; // MPa
    const values = [{ id: 'stress', value: r(s), unit: 'MPa' }];
    const warnings = [];
    if (allowable != null) {
      const fs = Math.abs(s) > 0 ? allowable / Math.abs(s) : Infinity;
      values.push({ id: 'safety', value: r(fs, 3) });
      if (fs < 1) warnings.push('stress_over');
    }
    return { values, warnings };
  }
};

export const ENGINEERING = [units, ohm, beam, stress];
