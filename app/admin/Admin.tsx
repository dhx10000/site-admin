'use client'

import {useCallback, useEffect, useState} from 'react'

import type {Lang} from '../i18n'
import {texts} from './texts'

type CustomerView = {
  id: string
  name: string
  email: string
  repo: string
  branch: string
  liveUrl: string
  lang: Lang
  source: 'settings' | 'admin'
  hasPassword: boolean
  githubToken: string | null
  anthropicKey: string | null
  siteKind: 'static' | 'built'
  previewUrl: string
  vercelBypass: string | null
}
type Staff = {email: string; hasPassword: boolean}
type Form = {
  name: string
  email: string
  repo: string
  branch: string
  liveUrl: string
  lang: Lang
  githubToken: string
  anthropicKey: string
  clearGithubToken: boolean
  clearAnthropicKey: boolean
  siteKind: 'static' | 'built'
  previewUrl: string
  vercelBypass: string
  clearVercelBypass: boolean
}
/** A link to hand over: either a customer's (with a ready message) or a colleague's. */
type Handover = {title: string; message: string}

const EMPTY: Form = {
  name: '',
  email: '',
  repo: '',
  branch: 'main',
  liveUrl: 'https://',
  lang: 'en',
  githubToken: '',
  anthropicKey: '',
  clearGithubToken: false,
  clearAnthropicKey: false,
  siteKind: 'static',
  previewUrl: '',
  vercelBypass: '',
  clearVercelBypass: false,
}

function initialLang(): Lang {
  try {
    const saved = window.localStorage.getItem('lang')
    if (saved === 'pl' || saved === 'en') return saved
  } catch {
    /* storage unavailable */
  }
  return navigator.language.startsWith('pl') ? 'pl' : 'en'
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body ? {'Content-Type': 'application/json'} : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({error: 'server-error'}))
  if (res.status === 401) window.location.href = '/admin/login'
  if (!res.ok) throw new Error(data.error ?? 'server-error')
  return data as T
}

export default function Admin({noDatabase, staffEmail}: {noDatabase: boolean; staffEmail: string}) {
  const [lang, setLang] = useState<Lang>(initialLang)
  const t = texts[lang]
  const [list, setList] = useState<CustomerView[] | null>(null)
  const [staff, setStaff] = useState<Staff[]>([])
  const [editing, setEditing] = useState<CustomerView | 'new' | null>(null)
  const [form, setForm] = useState<Form>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [handover, setHandover] = useState<Handover | null>(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(
    () =>
      call<{customers: CustomerView[]; staff: Staff[]}>('/api/admin/customers').then(
        (data) => {
          setList(data.customers)
          setStaff(data.staff)
        },
        (e: Error) => setError(e.message),
      ),
    [],
  )

  useEffect(() => {
    if (noDatabase) return
    call<{customers: CustomerView[]; staff: Staff[]}>('/api/admin/customers').then(
      (data) => {
        setList(data.customers)
        setStaff(data.staff)
      },
      (e: Error) => setError(e.message),
    )
  }, [noDatabase])

  const changeLang = (l: Lang) => {
    setLang(l)
    try {
      window.localStorage.setItem('lang', l)
    } catch {
      /* storage unavailable */
    }
  }

  const loginUrl = `${window.location.origin}/login`
  const customerHandover = (c: CustomerView, link: string): Handover => ({
    title: t.linkTitle(c.name),
    message: t.message[c.lang](c.name, link, loginUrl, c.email),
  })

  function open(target: CustomerView | 'new') {
    setError(null)
    setEditing(target)
    setForm(
      target === 'new'
        ? {...EMPTY, lang}
        : {
            ...EMPTY,
            ...target,
            liveUrl: target.liveUrl || 'https://',
            githubToken: '',
            anthropicKey: '',
            vercelBypass: '',
          },
    )
  }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    const body = {...form, liveUrl: form.liveUrl === 'https://' ? '' : form.liveUrl}
    try {
      if (editing === 'new') {
        const res = await call<{customer: CustomerView; link: string}>('/api/admin/customers', 'POST', body)
        setHandover(customerHandover(res.customer, res.link))
      } else if (editing) {
        await call(`/api/admin/customers/${editing.id}`, 'PATCH', body)
      }
      setEditing(null)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function newLink(c: CustomerView) {
    setError(null)
    try {
      const {link} = await call<{link: string}>(`/api/admin/customers/${c.id}/link`, 'POST')
      setHandover(customerHandover(c, link))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function staffLink(email: string) {
    setError(null)
    try {
      const {link} = await call<{link: string}>('/api/admin/staff', 'POST', {email})
      setHandover({title: t.staffLinkTitle(email), message: link})
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function remove(c: CustomerView) {
    if (!window.confirm(t.removeConfirm(c.name))) return
    setError(null)
    try {
      await call(`/api/admin/customers/${c.id}`, 'DELETE')
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function copy() {
    if (!handover) return
    try {
      await navigator.clipboard.writeText(handover.message)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* the text stays selectable */
    }
  }

  const field = (name: keyof Form, label: string, help?: string, type = 'text') => (
    <div className="field">
      <label htmlFor={`f-${name}`}>{label}</label>
      <input
        id={`f-${name}`}
        type={type}
        value={String(form[name])}
        autoComplete={type === 'password' ? 'off' : undefined}
        onChange={(e) => setForm({...form, [name]: e.target.value})}
      />
      {help ? <p className="field-help">{help}</p> : null}
    </div>
  )

  const secret = (name: 'githubToken' | 'anthropicKey' | 'vercelBypass', label: string, help: string) => {
    const clear = (
      {githubToken: 'clearGithubToken', anthropicKey: 'clearAnthropicKey', vercelBypass: 'clearVercelBypass'} as const
    )[name]
    const saved = editing && editing !== 'new' ? editing[name] : null
    return (
      <div className="field">
        {field(name, label, saved ? `${t.form.savedSecret(saved)} ${help}` : help, 'password')}
        {saved ? (
          <label className="check">
            <input
              type="checkbox"
              checked={form[clear]}
              onChange={(e) => setForm({...form, [clear]: e.target.checked})}
            />
            {t.form.useDefault}
          </label>
        ) : null}
      </div>
    )
  }

  return (
    <div className="admin">
      <header className="topbar">
        <div className="site">
          <strong>{t.title}</strong>
          <span className="muted">{t.subtitle}</span>
        </div>
        <div className="actions">
          <select value={lang} onChange={(e) => changeLang(e.target.value as Lang)} aria-label="Language">
            <option value="en">EN</option>
            <option value="pl">PL</option>
          </select>
          {staffEmail ? (
            <form method="post" action="/api/admin/logout">
              <span className="muted small-text">{staffEmail}</span>{' '}
              <button className="ghost" type="submit">
                {t.signOut}
              </button>
            </form>
          ) : null}
        </div>
      </header>

      <main className="admin-body">
        {noDatabase ? <div className="notice">{t.noDatabase}</div> : null}
        {error && !editing ? (
          <div className="notice error-notice">{t.errors[error] ?? t.errors['server-error']}</div>
        ) : null}

        {!noDatabase ? (
          <>
            <div className="admin-head">
              <h1>{t.title}</h1>
              <button className="primary" onClick={() => open('new')}>
                {t.add}
              </button>
            </div>

            {list && list.length === 0 ? <p className="muted">{t.noCustomers}</p> : null}
            <ul className="customer-list">
              {list?.map((c) => (
                <li key={c.id}>
                  <div className="customer-main">
                    <strong>{c.name}</strong>
                    <span>{c.email}</span>
                    <span className="muted">
                      {c.repo} · {c.branch}
                      {c.liveUrl ? (
                        <>
                          {' · '}
                          <a href={c.liveUrl} target="_blank" rel="noreferrer">
                            {c.liveUrl.replace(/^https:\/\//, '')}
                          </a>
                        </>
                      ) : null}
                    </span>
                    <span className="muted small-text">
                      {c.source === 'settings'
                        ? t.fromSettings
                        : `${c.siteKind === 'built' ? `${t.builtSite} · ` : ''}${
                            c.githubToken ? t.ownToken(c.githubToken) : t.defaultToken
                          } · ${c.anthropicKey ? t.ownKey(c.anthropicKey) : t.defaultKey}`}
                    </span>
                  </div>
                  <span className={`pill ${c.hasPassword ? '' : 'pill-draft'}`}>
                    {c.hasPassword ? t.passwordSet : t.waiting}
                  </span>
                  {c.source === 'admin' ? (
                    <div className="row-actions">
                      <button className="ghost small" onClick={() => newLink(c)}>
                        {t.link}
                      </button>
                      <button className="ghost small" onClick={() => open(c)}>
                        {t.edit}
                      </button>
                      <button className="ghost small danger" onClick={() => remove(c)}>
                        {t.remove}
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>

            <h2>{t.staffTitle}</h2>
            <p className="muted">{t.staffLead}</p>
            <ul className="customer-list">
              {staff.map((s) => (
                <li key={s.email}>
                  <div className="customer-main">
                    <strong>{s.email}</strong>
                  </div>
                  <span className={`pill ${s.hasPassword ? '' : 'pill-draft'}`}>
                    {s.hasPassword ? t.passwordSet : t.waiting}
                  </span>
                  <div className="row-actions">
                    <button className="ghost small" onClick={() => staffLink(s.email)}>
                      {t.link}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </main>

      {editing ? (
        <div className="modal-backdrop">
          <form className="modal admin-form" onSubmit={save}>
            <div className="modal-head">
              <h2>{editing === 'new' ? t.form.addTitle : t.form.editTitle(editing.name)}</h2>
            </div>
            {field('name', t.form.name)}
            {field('email', t.form.email, t.form.emailHelp, 'email')}
            {field('repo', t.form.repo, t.form.repoHelp)}
            {field('branch', t.form.branch, t.form.branchHelp)}
            {field('liveUrl', t.form.liveUrl, undefined, 'url')}
            <div className="field">
              <label htmlFor="f-lang">{t.form.lang}</label>
              <select id="f-lang" value={form.lang} onChange={(e) => setForm({...form, lang: e.target.value as Lang})}>
                <option value="en">English</option>
                <option value="pl">Polski</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-kind">{t.form.siteKind}</label>
              <select
                id="f-kind"
                value={form.siteKind}
                onChange={(e) => setForm({...form, siteKind: e.target.value as Form['siteKind']})}
              >
                <option value="static">{t.form.kindStatic}</option>
                <option value="built">{t.form.kindBuilt}</option>
              </select>
              {form.siteKind === 'built' ? <p className="field-help">{t.form.kindHelp}</p> : null}
            </div>
            {secret('githubToken', t.form.githubToken, t.form.githubHelp)}
            {form.siteKind === 'built' ? (
              <>
                {secret('vercelBypass', t.form.vercelBypass, t.form.vercelBypassHelp)}
                {field('previewUrl', t.form.previewUrl, t.form.previewUrlHelp, 'url')}
              </>
            ) : null}
            {secret('anthropicKey', t.form.anthropicKey, t.form.anthropicHelp)}
            {error ? <p className="login-error">{t.errors[error] ?? t.errors['server-error']}</p> : null}
            <div className="form-actions">
              <button type="button" className="ghost" onClick={() => setEditing(null)} disabled={busy}>
                {t.form.cancel}
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? t.form.saving : t.form.save}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {handover ? (
        <div className="modal-backdrop" onClick={() => setHandover(null)}>
          <div className="modal" role="dialog" aria-label={handover.title} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{handover.title}</h2>
              <button className="ghost small" onClick={() => setHandover(null)}>
                {t.close}
              </button>
            </div>
            <p className="modal-lead">{t.linkLead}</p>
            <textarea
              className="handover"
              readOnly
              value={handover.message}
              rows={9}
              onFocus={(e) => e.target.select()}
            />
            <div className="form-actions">
              <button className="primary" onClick={copy}>
                {copied ? t.copied : t.copy}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
