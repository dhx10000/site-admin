'use client'

import {useRouter} from 'next/navigation'
import {useCallback, useEffect, useRef, useState} from 'react'

import {type Dict, type Lang, dict} from './i18n'

type Build = {state: 'live' | 'building' | 'ready' | 'failed' | 'unknown'; frameUrl: string | null}
type Status = {
  draftSha: string
  liveSha: string
  unpublished: number
  previewToken: string
  /** Built sites only: Vercel's preview of the draft. */
  build?: Build
}
type NoteKind = 'undo' | 'discard' | 'publish' | 'restore'
type Version = {sha: string; date: string; title: string}

/**
 * 'note' = something the owner did outside the chat (Undo, Discard, Publish, Restore), so Claude knows about it.
 * `content` is written in English for Claude; the owner sees `kind` translated.
 */
type Message = {
  role: 'user' | 'assistant' | 'note'
  content: string
  kind?: NoteKind
  arg?: string
  /** Site paths of images attached to a user message. */
  images?: string[]
  activity?: string[]
  error?: string
}

type Attachment = {name: string; blob: Blob; url: string}

const store = {
  get(key: string) {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      /* storage unavailable: keep it in memory only */
    }
  },
}

const NOTES: Record<NoteKind, (arg?: string) => string> = {
  undo: () => 'The owner pressed Undo: the most recent change was removed from the draft on purpose.',
  discard: () => 'The owner pressed Discard: all unpublished changes were removed on purpose.',
  publish: () => 'The owner published the draft: everything above is now live.',
  restore: (arg) =>
    `The owner restored an earlier published version (${arg}) as a draft change; the files now match that version.`,
}

const MAX_SIDE = 2000
const MAX_BYTES = 4 * 1024 * 1024

/** Shrinks big photos in the browser before uploading (smaller site, and Vercel accepts at most 4.5 MB). */
async function prepareImage(file: File): Promise<{name: string; blob: Blob}> {
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return {name: file.name, blob: file}
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  if (scale === 1 && file.size < 1.5 * 1024 * 1024) return {name: file.name, blob: file}
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  // PNGs may be logos with transparency: WebP keeps it; photos become JPEG.
  const type = file.type === 'image/png' ? 'image/webp' : 'image/jpeg'
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))
  if (!blob) return {name: file.name, blob: file}
  return {name: file.name.replace(/\.[^.]+$/, '') + (type === 'image/webp' ? '.webp' : '.jpg'), blob}
}

function initialLang(): Lang {
  const saved = store.get('lang')
  return saved === 'pl' || saved === 'en' ? saved : navigator.language.startsWith('pl') ? 'pl' : 'en'
}

function savedMessages(key: string): Message[] {
  try {
    const list = JSON.parse(store.get(key) ?? '[]')
    return Array.isArray(list) ? (list as Message[]) : []
  } catch {
    return []
  }
}

/** Rendered in the browser only (see EditorLoader), so it can read localStorage while starting. */
export default function Editor({
  siteName,
  liveUrl,
  contact,
}: {
  siteName: string
  liveUrl: string | null
  contact: string | null
}) {
  const router = useRouter()
  const chatKey = `chat:${siteName}`
  const [lang, setLang] = useState<Lang>(initialLang)
  const t = dict[lang]
  const [status, setStatus] = useState<Status | null>(null)
  const [pagePath, setPagePath] = useState('/')
  const [frameSrc, setFrameSrc] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>(() => savedMessages(chatKey))
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  // Kept as a function of the texts, so it follows a language switch.
  const [notice, setNotice] = useState<((d: Dict) => string) | null>(null)
  const say = (fn: ((d: Dict) => string) | null) => setNotice(() => fn)
  const sayError = (code: string) =>
    say((d) => (d.errors[code] ?? d.errors['server-error']).replace('{contact}', contact ?? d.yourDeveloper))
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [versions, setVersions] = useState<Version[] | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const pathRef = useRef('/')

  useEffect(() => {
    if (!busy) store.set(chatKey, JSON.stringify(messages.slice(-60)))
    listRef.current?.scrollTo({top: listRef.current.scrollHeight})
  }, [messages, busy, chatKey])

  const showPreview = useCallback((s: Status, path: string) => {
    if (!s.build) {
      setFrameSrc(`/preview/${s.previewToken}${path}`)
      return
    }
    // Built sites: keep showing the last preview until Vercel has built the new one.
    if (s.build.frameUrl) setFrameSrc(s.build.frameUrl)
  }, [])

  const api = useCallback(
    async <T = Status & {published?: boolean},>(path: string, method: 'GET' | 'POST' = 'POST', body?: BodyInit) => {
      const res = await fetch(path, {
        method,
        body,
        headers: typeof body === 'string' ? {'Content-Type': 'application/json'} : undefined,
      })
      const data = await res.json().catch(() => ({error: 'server-error'}))
      if (res.status === 401) router.push('/login')
      if (!res.ok) throw new Error(data.error ?? 'server-error')
      return data as T
    },
    [router],
  )

  // First load: current draft.
  useEffect(() => {
    api('/api/status', 'GET')
      .then((s) => {
        setStatus(s)
        showPreview(s, '/')
      })
      .catch(() => setNotice(() => (d: Dict) => d.errors['server-error']))
  }, [api, showPreview])

  // Built sites: ask again every few seconds while Vercel builds the preview.
  const buildState = status?.build?.state
  useEffect(() => {
    if (buildState !== 'building' || busy) return
    const timer = setTimeout(() => {
      api('/api/status', 'GET')
        .then((s) => {
          setStatus(s)
          showPreview(s, pathRef.current)
        })
        .catch(() => undefined)
    }, 5000)
    return () => clearTimeout(timer)
  }, [api, showPreview, status, buildState, busy])

  // The preview page tells us where the owner has navigated.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return
      const data = event.data as {type?: string; path?: string}
      if (data?.type === 'site-preview' && typeof data.path === 'string') {
        pathRef.current = data.path
        setPagePath(data.path)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const changeLang = (l: Lang) => {
    setLang(l)
    store.set('lang', l)
  }

  const updateLast = (fn: (m: Message) => Message) =>
    setMessages((list) => [...list.slice(0, -1), fn(list[list.length - 1])])

  async function send(text: string) {
    const message = text.trim()
    if (!message || busy) return
    say(null)
    setInput('')
    const files = attachments
    setAttachments([])
    const history = messages
      .filter((m) => !m.error && m.content.trim())
      .map(({role, content, images}) =>
        role === 'note'
          ? {role: 'user' as const, content: `[Editor note: ${content}]`}
          : {role, content: images?.length ? `${content}\n[Attached images: ${images.join(', ')}]` : content},
      )
    setMessages((list) => [...list, {role: 'user', content: message}, {role: 'assistant', content: '', activity: []}])
    setBusy(true)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      // Images are saved on the draft first, one by one; then Claude gets their paths.
      const images: string[] = []
      for (const file of files) {
        const form = new FormData()
        form.append('file', file.blob, file.name)
        const uploaded = await api<{path: string; status: Status}>('/api/upload', 'POST', form)
        images.push(uploaded.path)
        setStatus(uploaded.status)
        updateLast((m) => ({...m, activity: [...(m.activity ?? []), `${dict[lang].uploaded} ${file.name}`]}))
        URL.revokeObjectURL(file.url)
      }
      if (images.length) {
        setMessages((list) => list.map((m, i) => (i === list.length - 2 ? {...m, images} : m)))
      }
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          message,
          history,
          pagePath: pathRef.current,
          lang,
          images,
        }),
        signal: controller.signal,
      })
      if (res.status === 401) {
        router.push('/login')
        return
      }
      if (!res.body) throw new Error('server-error')
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finished = false
      const handle = (line: string) => {
        let event
        try {
          event = JSON.parse(line)
        } catch {
          return // not one of our events, e.g. a platform error page
        }
        if (event.type === 'text') {
          updateLast((m) => ({...m, content: m.content + event.text}))
        } else if (event.type === 'tool') {
          const label = `${dict[lang].tool[event.action] ?? event.action}${event.path ? ` ${event.path}` : ''}`
          updateLast((m) => ({
            ...m,
            activity: [...(m.activity ?? []), label],
          }))
        } else if (event.type === 'saved') {
          updateLast((m) => ({
            ...m,
            activity: [...(m.activity ?? []), dict[lang].saved(event.files.length)],
          }))
        } else if (event.type === 'done') {
          finished = true
          setStatus(event.status)
          showPreview(event.status, pathRef.current)
        } else if (event.type === 'error') {
          finished = true
          updateLast((m) => ({...m, error: event.error}))
        }
      }
      for (;;) {
        const {done, value} = await reader.read()
        if (done) break
        buffer += decoder.decode(value, {stream: true})
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) if (line.trim()) handle(line)
      }
      if (buffer.trim()) handle(buffer)
      // The connection ended without a result (e.g. the server stopped): say so instead of showing nothing.
      if (!finished) {
        updateLast((m) => ({...m, error: 'interrupted'}))
        api('/api/status', 'GET')
          .then((s) => {
            setStatus(s)
            showPreview(s, pathRef.current)
          })
          .catch(() => {})
      }
    } catch (error) {
      const name = (error as Error).name
      const code = (error as Error).message
      if (name !== 'AbortError') {
        updateLast((m) => ({...m, error: dict[lang].errors[code] ? code : 'server-error'}))
      }
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }

  async function addFiles(list: FileList | null) {
    if (!list) return
    for (const file of Array.from(list).slice(0, 6)) {
      if (!file.type.startsWith('image/')) {
        sayError('bad-image-type')
        continue
      }
      const prepared = await prepareImage(file).catch(() => ({name: file.name, blob: file as Blob}))
      if (prepared.blob.size > MAX_BYTES) {
        sayError('image-too-large')
        continue
      }
      setAttachments((a) => [...a, {...prepared, url: URL.createObjectURL(prepared.blob)}])
    }
    if (fileRef.current) fileRef.current.value = ''
  }

  async function openHistory() {
    setVersions([])
    try {
      setVersions(await api<Version[]>('/api/history', 'GET'))
    } catch {
      setVersions(null)
      sayError('server-error')
    }
  }

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleString(lang === 'pl' ? 'pl-PL' : 'en-GB', {dateStyle: 'medium', timeStyle: 'short'})

  async function restoreVersion(v: Version) {
    if (!window.confirm(t.restoreConfirm(formatDate(v.date)))) return
    setVersions(null)
    setBusy(true)
    try {
      const s = await api('/api/restore', 'POST', JSON.stringify({sha: v.sha}))
      setStatus(s)
      showPreview(s, pathRef.current)
      const arg = `${formatDate(v.date)}`
      setMessages((list) => [
        ...list,
        {role: 'note', kind: 'restore', arg, content: NOTES.restore(`${v.date}: ${v.title}`)},
      ])
    } catch (error) {
      sayError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function action(kind: 'undo' | 'discard' | 'publish') {
    if (kind === 'discard' && !window.confirm(t.discardConfirm)) return
    setBusy(true)
    say(kind === 'publish' ? (d) => d.publishing : null)
    try {
      const s = await api(`/api/${kind}`)
      setStatus(s)
      showPreview(s, pathRef.current)
      say(kind === 'publish' && s.published ? (d) => d.published : null)
      // Tell Claude (and show the owner) what happened outside the chat.
      setMessages((list) => [...list, {role: 'note', kind, content: NOTES[kind]()}])
    } catch (error) {
      sayError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const unpublished = status?.unpublished ?? 0

  return (
    <div className="editor">
      <header className="topbar">
        <div className="site">
          <strong>{siteName}</strong>
          <span className={`pill ${unpublished ? 'pill-draft' : ''}`}>
            {status ? (unpublished ? t.unpublished(unpublished) : t.allPublished) : '…'}
          </span>
        </div>
        <div className="actions">
          <button className="ghost" onClick={() => action('undo')} disabled={busy || !unpublished}>
            {t.undo}
          </button>
          <button className="ghost" onClick={() => action('discard')} disabled={busy || !unpublished}>
            {t.discard}
          </button>
          <button
            className="primary"
            onClick={() => action('publish')}
            disabled={busy || !unpublished || (Boolean(status?.build) && status?.build?.state !== 'ready')}
            title={status?.build && status.build.state !== 'ready' ? t.buildWait : undefined}
          >
            {t.publish}
          </button>
          <button className="ghost" onClick={openHistory} disabled={busy}>
            {t.history}
          </button>
          {liveUrl ? (
            <a className="ghost link" href={liveUrl} target="_blank" rel="noreferrer">
              {t.viewLive}
            </a>
          ) : null}
          <select value={lang} onChange={(e) => changeLang(e.target.value as Lang)} aria-label="Language">
            <option value="en">EN</option>
            <option value="pl">PL</option>
          </select>
          <form method="post" action="/api/logout">
            <button className="ghost" type="submit">
              {t.signOut}
            </button>
          </form>
        </div>
      </header>

      {notice ? <div className="notice">{notice(t)}</div> : null}

      {versions ? (
        <div className="modal-backdrop" onClick={() => setVersions(null)}>
          <div className="modal" role="dialog" aria-label={t.historyTitle} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t.historyTitle}</h2>
              <button className="ghost small" onClick={() => setVersions(null)}>
                {t.close}
              </button>
            </div>
            <p className="modal-lead">{t.historyLead}</p>
            {versions.length === 0 ? <p className="modal-lead">…</p> : null}
            <ul className="versions">
              {versions.map((v, i) => (
                <li key={v.sha}>
                  <div>
                    <strong>{formatDate(v.date)}</strong>
                    <span>{v.title}</span>
                  </div>
                  {i === 0 ? (
                    <em>{t.liveNow}</em>
                  ) : (
                    <button className="ghost small" onClick={() => restoreVersion(v)}>
                      {t.restore}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <div className="workspace">
        <aside className="chat">
          <div className="messages" ref={listRef}>
            <div className="msg assistant">{t.hello}</div>
            {messages.length === 0 ? (
              <div className="examples">
                {t.examples.map((ex) => (
                  <button key={ex} onClick={() => send(ex)} disabled={busy || !status}>
                    {ex}
                  </button>
                ))}
              </div>
            ) : null}
            {messages.map((m, i) =>
              m.role === 'note' ? (
                <div key={i} className="note">
                  {m.kind === 'restore' ? t.notes.restore(m.arg ?? '') : t.notes[m.kind ?? 'undo']}
                </div>
              ) : (
                <div key={i} className={`msg ${m.role}`}>
                  {m.activity?.length ? (
                    <ul className="activity">
                      {m.activity.map((a, j) => (
                        <li key={j}>{a}</li>
                      ))}
                    </ul>
                  ) : null}
                  {m.content ? <div className="text">{m.content}</div> : null}
                  {m.images?.length ? (
                    <div className="msg-images">
                      {m.images.map((p) => (
                        <span key={p}>🖼 {p.split('/').pop()}</span>
                      ))}
                    </div>
                  ) : null}
                  {m.error ? (
                    <div className="error">
                      {(t.errors[m.error] ?? t.errors['server-error']).replace('{contact}', contact ?? t.yourDeveloper)}
                    </div>
                  ) : null}
                  {busy && i === messages.length - 1 && m.role === 'assistant' ? (
                    <div className="working">{t.working}</div>
                  ) : null}
                </div>
              ),
            )}
          </div>
          {messages.length ? (
            <button className="ghost small new-chat" onClick={() => setMessages([])} disabled={busy}>
              {t.newChat}
            </button>
          ) : null}
          {attachments.length ? (
            <div className="attachments">
              {attachments.map((a, i) => (
                <figure key={a.url}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the chosen file */}
                  <img src={a.url} alt={a.name} />
                  <button
                    type="button"
                    aria-label={t.removeImage}
                    onClick={() => {
                      URL.revokeObjectURL(a.url)
                      setAttachments((list) => list.filter((_, j) => j !== i))
                    }}
                  >
                    ×
                  </button>
                </figure>
              ))}
            </div>
          ) : null}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault()
              send(input)
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml"
              multiple
              hidden
              onChange={(e) => addFiles(e.target.files)}
            />
            <button
              type="button"
              className="ghost attach"
              title={t.addImage}
              aria-label={t.addImage}
              onClick={() => fileRef.current?.click()}
              disabled={busy || !status}
            >
              📎
            </button>
            <textarea
              value={input}
              placeholder={t.placeholder}
              rows={3}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send(input)
                }
              }}
              disabled={!status}
            />
            {busy && abortRef.current ? (
              <button type="button" className="ghost" onClick={() => abortRef.current?.abort()}>
                {t.stop}
              </button>
            ) : (
              <button type="submit" className="primary" disabled={!input.trim() || !status}>
                {t.send}
              </button>
            )}
          </form>
        </aside>

        <section className="preview">
          <div className={`pathbar ${status?.build ? `build-${status.build.state}` : ''}`}>
            {status?.build ? (
              <span>{t.build[status.build.state]}</span>
            ) : (
              <span>
                {t.youAreOn} <code>{pagePath}</code>
              </span>
            )}
            <button
              className="ghost small"
              onClick={() => {
                if (!status) return
                if (!status.build) {
                  setFrameSrc(`/preview/${status.previewToken}${pathRef.current}?r=${Date.now()}`)
                } else if (status.build.frameUrl) {
                  const url = new URL(status.build.frameUrl)
                  url.searchParams.set('r', String(Date.now()))
                  setFrameSrc(url.toString())
                }
              }}
            >
              {t.reload}
            </button>
            {status?.build?.frameUrl ? (
              // In its own tab the preview works in every browser (Safari blocks the pass inside a frame).
              <a className="ghost small link" href={status.build.frameUrl} target="_blank" rel="noreferrer">
                {t.openTab}
              </a>
            ) : null}
          </div>
          {frameSrc ? (
            <iframe
              ref={frameRef}
              src={frameSrc}
              title="Preview"
              // A built site's preview comes from Vercel's own address (another site), so it may keep its cookies.
              sandbox={
                status?.build
                  ? 'allow-scripts allow-forms allow-popups allow-same-origin'
                  : 'allow-scripts allow-forms allow-popups'
              }
            />
          ) : (
            <div className="loading">{status?.build ? t.build[status.build.state] : '…'}</div>
          )}
        </section>
      </div>
    </div>
  )
}
