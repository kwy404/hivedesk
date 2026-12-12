// Health calculators of the knowledge kits: body mass index, creatinine clearance (Cockcroft-Gault), Glasgow
// coma scale (with the GCS-P pupil score), CHA2DS2-VASc (and the sex free CHA2DS2-VA of the 2024 ESC
// guideline), drug dose by weight, body surface area (Mosteller) and energy needs (Mifflin-St Jeor).
// For study only: every result carries warnings the window shows, and the dose tool always says to check
// the protocol and the package insert. Isomorphic, no node: imports.
//
// A tool: { id, group, fields: [{ id, type?: 'number'|'select'|'bool'|'text', unit?, min?, max?, options?, optional? }],
//   run(input) => { values: [{ id, value, unit?, digits? }], category?, warnings?: string[], notes?: string[] } }
// Ids of categories, warnings and notes are i18n keys in the window (kits.c.<tool>.<id>, kits.w.<id>, kits.n.<id>).

const r = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

export const bmi = {
  id: 'bmi',
  group: 'health',
  fields: [
    { id: 'weight', unit: 'kg', min: 1, max: 500 },
    { id: 'height', unit: 'cm', min: 30, max: 260 }
  ],
  run({ weight, height }) {
    const m = height / 100;
    const v = weight / (m * m);
    // WHO adult classes.
    const category = v < 18.5 ? 'under' : v < 25 ? 'normal' : v < 30 ? 'over' : v < 35 ? 'obese1' : v < 40 ? 'obese2' : 'obese3';
    return { values: [{ id: 'bmi', value: r(v), unit: 'kg/m²' }], category, notes: ['bmi_adults'] };
  }
};

export const crcl = {
  id: 'crcl',
  group: 'health',
  fields: [
    { id: 'age', unit: 'years', min: 18, max: 120 },
    { id: 'weight', unit: 'kg', min: 20, max: 400 },
    { id: 'creatinine', unit: 'mg/dL', min: 0.1, max: 25 },
    { id: 'sex', type: 'select', options: ['male', 'female'] }
  ],
  run({ age, weight, creatinine, sex }) {
    let v = ((140 - age) * weight) / (72 * creatinine);
    if (sex === 'female') v *= 0.85;
    const category = v >= 60 ? 'ge60' : v >= 30 ? 'r30_59' : v >= 15 ? 'r15_29' : 'lt15';
    const warnings = ['crcl_estimate'];
    if (weight > 120) warnings.push('crcl_weight');
    return { values: [{ id: 'crcl', value: r(v), unit: 'mL/min' }], category, warnings };
  }
};

export const glasgow = {
  id: 'glasgow',
  group: 'health',
  fields: [
    { id: 'eye', type: 'select', options: ['4', '3', '2', '1'] },
    { id: 'verbal', type: 'select', options: ['5', '4', '3', '2', '1'] },
    { id: 'motor', type: 'select', options: ['6', '5', '4', '3', '2', '1'] },
    { id: 'pupils', type: 'select', options: ['both', 'one', 'none'], optional: true }
  ],
  run({ eye, verbal, motor, pupils }) {
    const total = Number(eye) + Number(verbal) + Number(motor);
    const category = total >= 13 ? 'mild' : total >= 9 ? 'moderate' : 'severe';
    const values = [{ id: 'gcs', value: total, digits: 0 }];
    // GCS-P (Brennan 2018): the pupil reactivity score (0 both react, 1 one does not, 2 neither) is subtracted.
    if (pupils) values.push({ id: 'gcsp', value: total - ({ both: 0, one: 1, none: 2 }[pupils] ?? 0), digits: 0 });
    return { values, category, notes: total <= 8 ? ['gcs_airway'] : [] };
  }
};

export const chads = {
  id: 'chads',
  group: 'health',
  fields: [
    { id: 'age', unit: 'years', min: 18, max: 120 },
    { id: 'sex', type: 'select', options: ['male', 'female'] },
    { id: 'chf', type: 'bool' },
    { id: 'htn', type: 'bool' },
    { id: 'diabetes', type: 'bool' },
    { id: 'stroke', type: 'bool' },
    { id: 'vascular', type: 'bool' }
  ],
  run(i) {
    const agePts = i.age >= 75 ? 2 : i.age >= 65 ? 1 : 0;
    const va = agePts + (i.chf ? 1 : 0) + (i.htn ? 1 : 0) + (i.diabetes ? 1 : 0) + (i.stroke ? 2 : 0) + (i.vascular ? 1 : 0);
    const vasc = va + (i.sex === 'female' ? 1 : 0);
    // The risk class follows the sex free score (female sex alone is a risk modifier, not a factor).
    const category = va === 0 ? 'low' : va === 1 ? 'intermediate' : 'high';
    return { values: [{ id: 'chads', value: vasc, digits: 0 }, { id: 'chadsva', value: va, digits: 0 }], category, notes: ['chads_guideline'] };
  }
};

export const dose = {
  id: 'dose',
  group: 'health',
  fields: [
    { id: 'weight', unit: 'kg', min: 0.1, max: 400 },
    { id: 'mgPerKg', unit: 'mg/kg', min: 0.0001, max: 1000 },
    { id: 'maxDose', unit: 'mg', min: 0.0001, max: 100000, optional: true },
    { id: 'concentration', unit: 'mg/mL', min: 0.0001, max: 10000, optional: true },
    { id: 'perDay', unit: 'x/day', min: 1, max: 24, optional: true }
  ],
  run({ weight, mgPerKg, maxDose, concentration, perDay }) {
    const raw = weight * mgPerKg;
    const capped = maxDose != null && raw > maxDose;
    const mg = capped ? maxDose : raw;
    const values = [{ id: 'dose', value: r(mg, 2), unit: 'mg' }];
    if (capped) values.push({ id: 'uncapped', value: r(raw, 2), unit: 'mg' });
    if (concentration) values.push({ id: 'volume', value: r(mg / concentration, 2), unit: 'mL' });
    if (perDay) values.push({ id: 'daily', value: r(mg * perDay, 2), unit: 'mg/day' });
    const warnings = ['dose_check'];
    if (capped) warnings.push('dose_capped');
    if (weight < 40) warnings.push('dose_child');
    if (mgPerKg > 100) warnings.push('dose_unusual');
    return { values, warnings };
  }
};

export const bsa = {
  id: 'bsa',
  group: 'health',
  fields: [
    { id: 'weight', unit: 'kg', min: 0.5, max: 500 },
    { id: 'height', unit: 'cm', min: 20, max: 260 }
  ],
  run({ weight, height }) {
    return { values: [{ id: 'bsa', value: r(Math.sqrt((height * weight) / 3600), 2), unit: 'm²' }] };
  }
};

/** Activity factors of the energy estimate. */
export const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very: 1.9 };

export const energy = {
  id: 'energy',
  group: 'health',
  fields: [
    { id: 'sex', type: 'select', options: ['male', 'female'] },
    { id: 'age', unit: 'years', min: 10, max: 120 },
    { id: 'weight', unit: 'kg', min: 20, max: 400 },
    { id: 'height', unit: 'cm', min: 100, max: 260 },
    { id: 'activity', type: 'select', options: Object.keys(ACTIVITY) }
  ],
  run({ sex, age, weight, height, activity }) {
    const bmr = 10 * weight + 6.25 * height - 5 * age + (sex === 'female' ? -161 : 5);
    const f = ACTIVITY[activity] || ACTIVITY.sedentary;
    return { values: [{ id: 'bmr', value: Math.round(bmr), unit: 'kcal/day', digits: 0 }, { id: 'tdee', value: Math.round(bmr * f), unit: 'kcal/day', digits: 0 }], notes: ['energy_estimate'] };
  }
};

export const MEDICAL = [bmi, crcl, glasgow, chads, dose, bsa, energy];
