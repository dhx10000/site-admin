import 'server-only'
import Anthropic from '@anthropic-ai/sdk'

import {type Customer, DRAFT_BRANCH, anthropicKey, model} from './config'
import {commitFiles, getBlob, getFiles, moveBranch} from './github'

export type ChatTurn = {role: 'user' | 'assistant'; content: string}

export type AgentEvent =
  | {type: 'text'; text: string}
  | {
      type: 'tool'
      action: 'list' | 'read' | 'edit' | 'write' | 'delete' | 'replace_everywhere'
      path?: string
    }
  | {type: 'saved'; sha: string; files: string[]}

const IMAGE_MEDIA: Record<string, 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
}

const TEXT_EXT = /\.(html?|css|scss|js|mjs|jsx|ts|tsx|vue|svelte|astro|mdx?|json|txt|svg|xml|csv|webmanifest)$/i
const MAX_READ = 200_000
const MAX_STEPS = 40

/** The draft as Claude sees it: the commit's files plus the edits made in this message. */
class Workspace {
  changes = new Map<string, string | null>()
  private paths: string[] = []
  private shas = new Map<string, string>()

  constructor(
    private repo: string,
    private baseSha: string,
  ) {}

  async load() {
    const files = await getFiles(this.repo, this.baseSha)
    this.paths = files.map((f) => f.path)
    for (const f of files) this.shas.set(f.path, f.sha)
  }

  list(): string[] {
    const all = new Set(this.paths)
    for (const [p, c] of this.changes) {
      if (c === null) all.delete(p)
      else all.add(p)
    }
    return [...all].sort()
  }

  exists(path: string) {
    return this.list().includes(path)
  }

  async read(path: string): Promise<string> {
    if (this.changes.has(path)) {
      const c = this.changes.get(path)
      if (c === null) throw new Error(`${path} was deleted`)
      return c as string
    }
    const sha = this.shas.get(path)
    if (!sha) throw new Error(`${path} does not exist`)
    if (!TEXT_EXT.test(path)) throw new Error(`${path} is not a text file`)
    return (await getBlob(this.repo, sha)).toString('utf8')
  }

  write(path: string, content: string) {
    guardWrite(path)
    this.changes.set(path, content)
  }

  remove(path: string) {
    guardWrite(path)
    this.changes.set(path, null)
  }
}

/**
 * Files the developer looks after: server code (Vercel functions in api/), Vercel and Git settings,
 * and the site's rules for this editor. Claude may read them, never change them.
 */
const DEVELOPER_FILES =
  /^(api\/|scripts\/|vercel\.json$|\.gitignore$|\.vercelignore$|AGENTS\.md$|package(-lock)?\.json$|(pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$|tsconfig[\w.-]*\.json$|(vite|next|astro|svelte|nuxt|tailwind|postcss|eslint)\.config\.[cm]?[jt]s$|\.env)/i

function guardWrite(path: string) {
  if (DEVELOPER_FILES.test(path)) {
    throw new Error(
      `${path} is looked after by the website developer and cannot be changed here. Tell the owner that this part needs the developer.`,
    )
  }
}

const clean = (path: unknown) => {
  const p = String(path ?? '')
    .trim()
    .replace(/^\/+/, '')
  if (!p || p.includes('..') || p.startsWith('.git/') || p.startsWith('.github/')) {
    throw new Error(`Not allowed: ${String(path)}`)
  }
  return p
}

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'list_files',
    description: 'List every file of the website.',
    input_schema: {type: 'object', properties: {}},
  },
  {
    name: 'read_file',
    description: 'Read a text file of the website (HTML, CSS, JS, SVG, JSON, Markdown).',
    input_schema: {
      type: 'object',
      properties: {
        path: {type: 'string', description: 'e.g. contact/index.html'},
      },
      required: ['path'],
    },
  },
  {
    name: 'edit_file',
    description:
      'Replace one exact piece of text in a file. old_text must occur exactly once (include surrounding lines to make it unique).',
    input_schema: {
      type: 'object',
      properties: {
        path: {type: 'string'},
        old_text: {type: 'string'},
        new_text: {type: 'string'},
      },
      required: ['path', 'old_text', 'new_text'],
    },
  },
  {
    name: 'write_file',
    description: 'Create a new text file, or replace a whole file. Prefer edit_file for small changes.',
    input_schema: {
      type: 'object',
      properties: {path: {type: 'string'}, content: {type: 'string'}},
      required: ['path', 'content'],
    },
  },
  {
    name: 'replace_everywhere',
    description:
      'Replace an exact piece of text in every file with the given extension (default .html). Use it for the header, menu and footer, which repeat on every page. Returns how many files changed.',
    input_schema: {
      type: 'object',
      properties: {
        old_text: {type: 'string'},
        new_text: {type: 'string'},
        extension: {type: 'string', description: 'e.g. .html'},
      },
      required: ['old_text', 'new_text'],
    },
  },
  {
    name: 'delete_file',
    description: 'Delete a file. Only when the owner clearly asked to remove a page or file.',
    input_schema: {
      type: 'object',
      properties: {path: {type: 'string'}},
      required: ['path'],
    },
  },
]

async function runTool(ws: Workspace, name: string, input: Record<string, unknown>, emit: (e: AgentEvent) => void) {
  switch (name) {
    case 'list_files':
      emit({type: 'tool', action: 'list'})
      return ws.list().join('\n')
    case 'read_file': {
      const path = clean(input.path)
      emit({type: 'tool', action: 'read', path})
      const text = await ws.read(path)
      return text.length > MAX_READ ? `${text.slice(0, MAX_READ)}\n[... truncated]` : text
    }
    case 'edit_file': {
      const path = clean(input.path)
      guardWrite(path)
      const oldText = String(input.old_text ?? '')
      const text = await ws.read(path)
      const count = oldText ? text.split(oldText).length - 1 : 0
      if (count !== 1)
        return `Error: old_text found ${count} times in ${path}; it must occur exactly once. Read the file and quote it exactly.`
      emit({type: 'tool', action: 'edit', path})
      ws.write(
        path,
        text.replace(oldText, () => String(input.new_text ?? '')),
      )
      return `Edited ${path}.`
    }
    case 'write_file': {
      const path = clean(input.path)
      guardWrite(path)
      if (!TEXT_EXT.test(path)) return 'Error: only text files (html, css, js, svg, json, md, txt, xml) can be written.'
      emit({type: 'tool', action: 'write', path})
      ws.write(path, String(input.content ?? ''))
      return `Wrote ${path}.`
    }
    case 'replace_everywhere': {
      const oldText = String(input.old_text ?? '')
      if (!oldText) return 'Error: old_text is empty.'
      const ext = String(input.extension || '.html')
      emit({type: 'tool', action: 'replace_everywhere'})
      const changed: string[] = []
      for (const path of ws.list().filter((p) => p.endsWith(ext) && !DEVELOPER_FILES.test(p))) {
        const text = await ws.read(path)
        if (text.includes(oldText)) {
          ws.write(path, text.split(oldText).join(String(input.new_text ?? '')))
          changed.push(path)
        }
      }
      return changed.length ? `Changed ${changed.length} files: ${changed.join(', ')}` : 'No file contains that text.'
    }
    case 'delete_file': {
      const path = clean(input.path)
      guardWrite(path)
      if (!ws.exists(path)) return `Error: ${path} does not exist.`
      emit({type: 'tool', action: 'delete', path})
      ws.remove(path)
      return `Deleted ${path}.`
    }
    default:
      return `Error: unknown tool ${name}`
  }
}

const LANGUAGE_NAMES: Record<string, string> = {en: 'English', pl: 'Polish'}

function systemPrompt(customer: Customer, files: string[], rules: string | null, pagePath: string, uiLang: string) {
  const pageFile = pagePath === '/' ? 'index.html' : `${pagePath.replace(/^\/|\/$/g, '')}/index.html`
  return [
    `You edit the website of "${customer.name}" for its owner, who is not a developer. They see the site next to this chat and publish your changes themselves with a Publish button.`,
    '',
    'How to work:',
    '- Make the change the owner asks for, directly in the files, using the tools. Read a file before editing it.',
    "- Keep the existing design: reuse the site's CSS classes and colours. The result must look finished and professional.",
    '- Change only what was asked. If the request is unclear or could break the site, ask one short question instead.',
    '- If something cannot be done on a static website (sending emails from a form, payments, logins, databases), say so plainly and suggest what the developer can do.',
    `- Reply in the language of the owner's LATEST message, whatever language earlier messages used. If that is unclear, reply in ${LANGUAGE_NAMES[uiLang] ?? 'English'}. Use plain words, no code, no file names unless they help. One to three short sentences: what you changed and where to look.`,
    "- Act only on the owner's latest message. Earlier messages are context: they were already done, or the owner removed them on purpose (with Undo or Discard, shown as editor notes). Never redo an earlier request unless the latest message asks for it. The files as they are now are the truth.",
    '- If the request looks like it contains a typo that would break something (an email address, a phone number, a link), ask before changing it.',
    '- Never add trackers, analytics, cookies, or scripts, fonts or embeds from other websites: the site is in the EU.',
    '- Files in api/ (server code, e.g. sending the contact form), vercel.json, .gitignore, package.json and AGENTS.md belong to the website developer: you may read them, but not change them. If a request needs them (for example a different address for form e-mails), say kindly that the developer will do it, and do the rest.',
    '',
    ...(customer.siteKind === 'built'
      ? [
          'This site is built by Vercel from source code (for example React with Vite). Texts usually live in content files (such as src/content.ts) or in the components under src/; images are served from public/.',
          '- Change texts and simple styles in the existing source files. Keep the code valid: matching quotes, brackets and commas, the same types and the same structure. Never add packages or imports from packages that are not already used.',
          '- Never change build settings or scripts (package.json, lock files, tsconfig, vite or other config files, scripts/).',
          '- After your change, Vercel builds a new preview; this takes about a minute. If the build fails, the owner cannot publish until it is undone or fixed.',
          '- You cannot see which page the owner is looking at. If "this page" is unclear, ask which page they mean.',
        ]
      : [`The owner is looking at the page ${pagePath} (file ${pageFile}). "This page" means that page.`]),
    '',
    rules ? `Site rules from the developer:\n${rules}\n` : '',
    `Files of the site:\n${files.slice(0, 400).join('\n')}${files.length > 400 ? `\n… and ${files.length - 400} more` : ''}`,
  ].join('\n')
}

/**
 * Runs one chat message: Claude edits the draft, and all edits are saved as one commit on the draft branch.
 * Returns the new draft sha (or the old one when nothing changed).
 */
export async function runAgent(opts: {
  customer: Customer
  draftSha: string
  history: ChatTurn[]
  message: string
  pagePath: string
  uiLang: string
  /** Site paths of images the owner attached to this message (already saved on the draft). */
  images?: string[]
  emit: (e: AgentEvent) => void
  signal?: AbortSignal
}): Promise<string> {
  const {customer, draftSha, history, message, pagePath, uiLang, images = [], emit, signal} = opts
  const ws = new Workspace(customer.repo, draftSha)
  await ws.load()
  const files = ws.list()
  const rules = files.includes('AGENTS.md') ? await ws.read('AGENTS.md').catch(() => null) : null

  const client = new Anthropic({apiKey: anthropicKey(customer)})
  // Consecutive turns of the same role (e.g. an editor note after the owner's message) are merged,
  // and the conversation must start with the owner.
  const messages: Anthropic.MessageParam[] = []
  for (const turn of [...history.slice(-20), {role: 'user' as const, content: message}]) {
    const last = messages.at(-1)
    if (last && last.role === turn.role && typeof last.content === 'string') last.content += `\n\n${turn.content}`
    else messages.push({role: turn.role, content: turn.content})
  }
  while (messages.length && messages[0].role !== 'user') messages.shift()

  // Attached images: Claude sees them and knows where they are saved.
  if (images.length) {
    const blocks: Anthropic.ContentBlockParam[] = []
    for (const sitePath of images.slice(0, 6)) {
      // On a built site, /uploads/… is the file public/uploads/….
      const entry = (await getFiles(customer.repo, draftSha)).find(
        (f) => `/${f.path}` === sitePath || f.path === `public${sitePath}`,
      )
      const type = IMAGE_MEDIA[sitePath.split('.').pop()?.toLowerCase() ?? '']
      if (!entry || !type) continue
      const data = (await getBlob(customer.repo, entry.sha)).toString('base64')
      blocks.push({type: 'image', source: {type: 'base64', media_type: type, data}})
    }
    const last = messages.at(-1)!
    const where = customer.siteKind === 'built' ? ' (served from the public/ folder)' : ''
    const note = `[The owner attached ${images.length === 1 ? 'an image' : 'images'}, already saved in the site at: ${images.join(', ')}${where}. Use these paths in the page.]`
    last.content = [
      ...blocks,
      {type: 'text', text: `${typeof last.content === 'string' ? last.content : ''}\n\n${note}`},
    ]
  }

  let wroteText = false
  for (let step = 0; step < MAX_STEPS; step++) {
    let stepStarted = false
    const stream = client.messages.stream(
      {
        model: model(),
        max_tokens: 16000,
        system: systemPrompt(customer, files, rules, pagePath, uiLang),
        tools: TOOLS,
        messages,
      },
      {signal},
    )
    stream.on('text', (text) => {
      // Separate what Claude says before and after using its tools.
      if (!stepStarted && wroteText) emit({type: 'text', text: '\n\n'})
      stepStarted = true
      wroteText = true
      emit({type: 'text', text})
    })
    const reply = await stream.finalMessage()
    messages.push({role: 'assistant', content: reply.content})
    if (reply.stop_reason !== 'tool_use') break

    const results: Anthropic.ToolResultBlockParam[] = []
    for (const block of reply.content) {
      if (block.type !== 'tool_use') continue
      let content: string
      let isError = false
      try {
        content = await runTool(ws, block.name, (block.input ?? {}) as Record<string, unknown>, emit)
        isError = content.startsWith('Error:')
      } catch (error) {
        content = `Error: ${(error as Error).message}`
        isError = true
      }
      results.push({
        type: 'tool_result',
        tool_use_id: block.id,
        content,
        is_error: isError,
      })
    }
    messages.push({role: 'user', content: results})
  }

  if (ws.changes.size === 0) return draftSha
  const summary = message.split('\n')[0].slice(0, 72)
  const sha = await commitFiles(
    customer.repo,
    draftSha,
    ws.changes,
    `${summary}\n\nRequested by ${customer.name} in the site editor.`,
  )
  // Not forced: if the draft moved meanwhile (another tab), this fails instead of losing work.
  await moveBranch(customer.repo, DRAFT_BRANCH, sha)
  emit({type: 'saved', sha, files: [...ws.changes.keys()]})
  return sha
}
