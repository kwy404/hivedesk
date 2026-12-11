// What the vision model is asked, per mode: plain language, the user's language, numbered steps when helping.

export const MODES = ['explain_error', 'summarize_lesson', 'step_help', 'find_ui_bug', 'free'];

/** Language names the model understands, by hivedesk locale. */
export const LANGUAGE = Object.freeze({
  en: 'English',
  'pt-BR': 'Brazilian Portuguese',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  'zh-CN': 'Simplified Chinese',
  ru: 'Russian'
});

const BASE = [
  'You look at pictures of a person\'s computer screen and help them.',
  'The person is not a developer: use plain everyday words, short sentences, no jargon. When a technical word is unavoidable, explain it in a few words.',
  'Only describe what you can really see. If something is too small or unclear, say so and ask for a closer picture.',
  'Never invent buttons, menus or messages that are not on the screen.'
].join(' ');

const MODE_TEXT = {
  explain_error: [
    'The person sees an error or a warning.',
    'First say in one or two sentences what the message means, in plain words.',
    'Then say the most likely cause.',
    'Then give the fix as numbered steps (1., 2., 3.), each one a single action naming the exact button or menu on the screen.',
    'If the message is cut off or unreadable, say what part you can read.'
  ],
  summarize_lesson: [
    'The pictures are frames from a lesson, a class, a video or a presentation, in time order.',
    'Write a short summary: a title line, then the main ideas as a short list, then any key terms with a one line meaning.',
    'If there is narration, use it together with what is on the screen.',
    'End with two or three questions the person can use to check they understood.'
  ],
  step_help: [
    'The person wants to do something on this screen and needs a guide.',
    'Answer as numbered steps (1., 2., 3.), one action per step, naming the exact button, menu or field as it appears on the screen and where it is (top left, bottom right, and so on).',
    'Start from what is on the screen now. Keep it short: at most eight steps.'
  ],
  find_ui_bug: [
    'The person is checking an app or a website for visual problems.',
    'List the problems you see: cut off or overlapping text, misaligned items, wrong colors or contrast, broken images, empty areas, inconsistent spacing.',
    'For each one: where it is, what is wrong, and a short suggestion. Order them from most to least serious. If you see none, say so.'
  ],
  free: [
    'Answer the person\'s question about what is on the screen, directly and briefly.',
    'Use numbered steps when the answer is a sequence of actions.'
  ]
};

/**
 * The system and user text for one question.
 * @param {{ mode?: string, question?: string, transcript?: string, lang?: string, frames?: number }} o
 * @returns {{ system: string, prompt: string, mode: string }}
 */
export function buildPrompt(o = {}) {
  const mode = MODES.includes(o.mode) ? o.mode : 'free';
  const language = LANGUAGE[o.lang] || null;
  const system = [
    BASE,
    ...MODE_TEXT[mode],
    language ? `Always answer in ${language}, whatever the language on the screen.` : 'Answer in the language of the person\'s question.'
  ].join(' ');
  const parts = [];
  const n = Number(o.frames) || 1;
  if (n > 1) parts.push(`There are ${n} pictures, in time order (picture 1 is the first).`);
  const transcript = String(o.transcript || '').trim();
  if (transcript) parts.push(`What the person said while recording: "${transcript.slice(0, 4000)}"`);
  const q = String(o.question || '').trim();
  parts.push(q ? `Question: ${q.slice(0, 2000)}` : DEFAULT_QUESTION[mode]);
  return { system, prompt: parts.join('\n\n'), mode };
}

const DEFAULT_QUESTION = {
  explain_error: 'What does this error mean and how do I fix it?',
  summarize_lesson: 'Summarize this lesson for me.',
  step_help: 'How do I do this? Guide me step by step.',
  find_ui_bug: 'What looks wrong on this screen?',
  free: 'What is on my screen?'
};
