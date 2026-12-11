// Shared JSDoc types of the chat (no code).

/**
 * @typedef {Object} Backend
 * @property {'engine'|'android-local'} kind
 * @property {() => Promise<{ ready: boolean, model?: string, ctx?: number, error?: string }>} status
 * @property {(o: { messages: Array<{role:string, content:string}>, task?: string, lang?: string, profile?: string, signal?: AbortSignal, onToken?: (t: string) => void }) => Promise<{ text: string, blocked?: boolean, rule?: string, stopped?: boolean, truncated?: boolean, cut?: boolean }>} chat
 * @property {(text: string, lang: string) => Promise<string>} [title]
 * @property {(o: { format: string, name: string, content: any }) => Promise<{ id?: string, name: string, mime: string, bytes: number, url?: string, blob?: Blob }>} [makeFile]
 * @property {(file: File) => Promise<{ text: string, kind?: string, pages?: number, truncated?: boolean }>} [extract]
 * @property {(type: string, data?: object, opts?: object) => Promise<any>} [command]
 * @property {(kind: string, fn: Function) => () => void} [on]
 */

export {};
