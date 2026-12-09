'use client'

import {useRouter} from 'next/navigation'
import {useCallback, useEffect, useRef, useState} from 'react'

import {type Lang, dict} from './i18n'

type Status = {
  draftSha: string
  liveSha: string
  unpublished: number
  previewToken: string
}
/** 'note' = something the owner did outside the chat (Undo, Discard, Publish), so Claude knows about it. */
type Message = {
  role: 'user' | 'assistant' | 'note'
  content: string
  activity?: string[]
  error?: string
}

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

/** Written in English for Claude; shown translated to the owner. */
const NOTES = {
  undo: 'The owner pressed Undo: the most recent change was removed from the draft on purpose.',
  discard: 'The owner pressed Discard: all unpublished changes were removed on purpose.',
  publish: 'The owner published the draft: everything above is now live.',
} as const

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
export default function Editor({siteName, liveUrl}: {siteName: string; liveUrl: string | null}) {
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
  const [notice, setNotice] = useState<string | null>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const pathRef = useRef('/')

  useEffect(() => {
    if (!busy) store.set(chatKey, JSON.stringify(messages.slice(-60)))
    listRef.current?.scrollTo({top: listRef.current.scrollHeight})
  }, [messages, busy, chatKey])

  const showPreview = useCallback((s: Status, path: string) => {
    setFrameSrc(`/preview/${s.previewToken}${path}`)
  }, [])

  const api = useCallback(
    async (path: string, method: 'GET' | 'POST' = 'POST') => {
      const res = await fetch(path, {method})
      const data = await res.json()
      if (res.status === 401) router.push('/login')
      if (!res.ok) throw new Error(data.error ?? 'server-error')
      return data as Status & {published?: boolean}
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
      .catch(() => setNotice(dict.en.errors['server-error']))
  }, [api, showPreview])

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
    setNotice(null)
    setInput('')
    const history = messages
      .filter((m) => !m.error && m.content.trim())
      .map(({role, content}) =>
        role === 'note' ? {role: 'user' as const, content: `[Editor note: ${content}]`} : {role, content},
      )
    setMessages((list) => [...list, {role: 'user', content: message}, {role: 'assistant', content: '', activity: []}])
    setBusy(true)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          message,
          history,
          pagePath: pathRef.current,
          lang,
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
      if ((error as Error).name !== 'AbortError') updateLast((m) => ({...m, error: 'server-error'}))
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }

  async function action(kind: 'undo' | 'discard' | 'publish') {
    if (kind === 'discard' && !window.confirm(t.discardConfirm)) return
    setBusy(true)
    setNotice(kind === 'publish' ? t.publishing : null)
    try {
      const s = await api(`/api/${kind}`)
      setStatus(s)
      showPreview(s, pathRef.current)
      setNotice(kind === 'publish' && s.published ? t.published : null)
      // Tell Claude (and show the owner) what happened outside the chat.
      setMessages((list) => [...list, {role: 'note', content: NOTES[kind]}])
    } catch (error) {
      setNotice(t.errors[(error as Error).message] ?? t.errors['server-error'])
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
          <button className="primary" onClick={() => action('publish')} disabled={busy || !unpublished}>
            {t.publish}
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

      {notice ? <div className="notice">{notice}</div> : null}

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
                  {
                    t.notes[
                      (Object.keys(NOTES) as (keyof typeof NOTES)[]).find((k) => NOTES[k] === m.content) ?? 'undo'
                    ]
                  }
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
                  {m.error ? <div className="error">{t.errors[m.error] ?? t.errors['server-error']}</div> : null}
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
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault()
              send(input)
            }}
          >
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
          <div className="pathbar">
            <span>
              {t.youAreOn} <code>{pagePath}</code>
            </span>
            <button
              className="ghost small"
              onClick={() => status && setFrameSrc(`/preview/${status.previewToken}${pathRef.current}?r=${Date.now()}`)}
            >
              {t.reload}
            </button>
          </div>
          {frameSrc ? (
            <iframe ref={frameRef} src={frameSrc} title="Preview" sandbox="allow-scripts allow-forms allow-popups" />
          ) : (
            <div className="loading">…</div>
          )}
        </section>
      </div>
    </div>
  )
}
