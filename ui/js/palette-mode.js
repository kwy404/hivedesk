// Which Ctrl K entries belong to which mode. Chat mode (the everyday assistant) hides the desk, so entries
// that open desk windows, talk to the crew or approve crew actions would act on something the person
// cannot see. In Chat mode only entries marked `chat: true` stay (language, sound, appearance, help, the
// mode switch); Dev mode keeps everything. Pure, so it is tested without a DOM.

/**
 * @template {{ chat?: boolean, devOnly?: boolean }} T
 * @param {T[]} list palette entries
 * @param {string} mode 'chat' | 'dev'
 * @returns {T[]}
 */
export function forMode(list, mode) {
  if (mode === 'chat') return list.filter((c) => c && c.chat === true);
  return list.filter((c) => c && c.chatOnly !== true);
}

/**
 * The entry that moves to the other mode.
 * @param {string} mode the current mode
 * @param {(key: string) => string} t
 * @param {(m: string) => void} setMode
 */
export function switchEntry(mode, t, setMode) {
  const to = mode === 'chat' ? 'dev' : 'chat';
  return { group: t('pal.group.mode'), label: t(to === 'dev' ? 'pal.toDev' : 'pal.toChat'), run: () => setMode(to), icon: to === 'dev' ? 'code' : 'chat', kb: ['Ctrl', 'Shift', 'M'], chat: true };
}
