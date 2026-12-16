// The small models the phone can run itself (GGUF, Q4_K_M, through llama.cpp), and which one fits.
// Sizes and SHA-256 come from the Hugging Face API at the pinned revision; the download is checked
// against both before the model is used (HiveNative.download). Licenses: Qwen2.5 Apache 2.0,
// Llama 3.2 the Llama 3.2 Community License.

import PHONE from './phone-models.js';

const HF = 'https://huggingface.co';

export const MODELS = Object.freeze([
  {
    id: 'qwen2.5-0.5b', quant: 'Q4_K_M', quality: 22, name: 'Qwen2.5 0.5B Instruct', params: '0.5B', minRamGB: 0, defaultRamGB: 0, nCtx: 4096,
    repo: 'Qwen/Qwen2.5-0.5B-Instruct-GGUF', rev: '9217f5db79a29953eb74d5343926648285ec7e67',
    file: 'qwen2.5-0.5b-instruct-q4_k_m.gguf', size: 491400032,
    sha256: '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db', license: 'Apache-2.0'
  },
  {
    id: 'llama3.2-1b', quant: 'Q4_K_M', quality: 32, name: 'Llama 3.2 1B Instruct', params: '1B', minRamGB: 3, defaultRamGB: 4, nCtx: 4096,
    repo: 'bartowski/Llama-3.2-1B-Instruct-GGUF', rev: '067b946cf014b7c697f3654f621d577a3e3afd1c',
    file: 'Llama-3.2-1B-Instruct-Q4_K_M.gguf', size: 807694464,
    sha256: '6f85a640a97cf2bf5b8e764087b1e83da0fdb51d7c9fab7d0fece9385611df83', license: 'Llama-3.2'
  },
  {
    id: 'qwen2.5-1.5b', quant: 'Q4_K_M', quality: 36, name: 'Qwen2.5 1.5B Instruct', params: '1.5B', minRamGB: 4, defaultRamGB: 6, nCtx: 4096,
    repo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF', rev: '91cad51170dc346986eccefdc2dd33a9da36ead9',
    file: 'qwen2.5-1.5b-instruct-q4_k_m.gguf', size: 1117320736,
    sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e', license: 'Apache-2.0'
  },
  {
    id: 'llama3.2-3b', quant: 'Q4_K_M', quality: 44, name: 'Llama 3.2 3B Instruct', params: '3B', minRamGB: 7, defaultRamGB: 11, nCtx: 4096,
    repo: 'bartowski/Llama-3.2-3B-Instruct-GGUF', rev: '5ab33fa94d1d04e903623ae72c95d1696f09f9e8',
    file: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf', size: 2019377696,
    sha256: '6c1a2b41161032677be168d354123594c0e6e67d2b9227c84f296ad037c728ff', license: 'Llama-3.2'
  }
]);

/** The download link of a model, pinned to its revision. */
export const modelUrl = (m) => `${HF}/${m.repo}/resolve/${m.rev}/${m.file}`;

/**
 * Every model the auto-tuner may recommend (android/web/tuner.js): the four above plus the chat models and
 * quantizations of the phone catalog (phone-models.js, generated from the desktop catalog, each file pinned
 * to a revision with its size and SHA-256). quality: the catalog's chat score (approximate for the four above). A file in both lists is listed once.
 */
export const CATALOG = Object.freeze([
  ...MODELS,
  ...PHONE.filter((e) => !MODELS.some((m) => m.file === e.file)).map((e) => Object.freeze({
    id: e.id, name: `${e.name} ${e.quant}`, params: `${e.params}B`, activeParams: `${e.activeParams}B`, quant: e.quant,
    quality: e.quality?.chat || 0, minRamGB: 0, nCtx: 4096, kvBytesPerToken: e.kvBytesPerToken,
    repo: e.repo, rev: e.rev, file: e.file, size: e.size, sha256: e.sha256, license: e.license
  }))
]);

export const byId = (id) => CATALOG.find((m) => m.id === id) || null;

/**
 * The model to suggest for a phone: the largest one whose default RAM floor fits and whose file leaves room
 * on the disk. Phones report a little less than the RAM on the box (a "4 GB" phone says about 3.6),
 * so the floors are compared with a 0.5 GB margin. The default is kept small so the first answer comes
 * fast and the phone stays responsive: 0.5B up to 3 GB, 1B on 4 GB, 1.5B from 6 GB, 3B only from 12 GB.
 * minRamGB is the floor a model can run at at all (Settings still offers the bigger ones).
 * @param {{ totalRam: number, freeDisk?: number }} info bytes
 */
export function pickModel(info) {
  const ramGB = (Number(info?.totalRam) || 0) / 2 ** 30 + 0.5;
  const disk = Number(info?.freeDisk);
  const fits = MODELS.filter((m) => (m.defaultRamGB ?? m.minRamGB) <= ramGB && (!Number.isFinite(disk) || disk <= 0 || disk > m.size + 256 * 2 ** 20));
  const order = ['llama3.2-3b', 'qwen2.5-1.5b', 'llama3.2-1b', 'qwen2.5-0.5b'];
  for (const id of order) if (fits.some((m) => m.id === id)) return byId(id);
  return MODELS[0];
}

/**
 * Keeps a conversation inside the model's context: the system message, then as many of the latest
 * messages as fit in about `budget` tokens (4 characters per token is a safe guess for these models).
 * The newest message is always kept, cut from the front when it alone is too long.
 * @param {Array<{ role: string, content: string }>} messages
 */
export function fitMessages(messages, budget = 3000) {
  const cost = (m) => Math.ceil(String(m.content || '').length / 3.5) + 8;
  const system = messages.filter((m) => m.role === 'system').slice(0, 1);
  const rest = messages.filter((m) => m.role !== 'system');
  let left = budget - system.reduce((n, m) => n + cost(m), 0);
  const out = [];
  for (let i = rest.length - 1; i >= 0; i--) {
    const c = cost(rest[i]);
    if (c > left) {
      if (!out.length) out.unshift({ ...rest[i], content: String(rest[i].content).slice(-Math.max(200, left * 3)) });
      break;
    }
    out.unshift(rest[i]);
    left -= c;
  }
  // A chat template expects the first non system turn to be the user's.
  while (out.length > 1 && out[0].role !== 'user') out.shift();
  return [...system, ...out];
}
