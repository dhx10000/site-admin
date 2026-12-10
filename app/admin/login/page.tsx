import {redirect} from 'next/navigation'

import {currentStaff} from '@/lib/auth'
import {texts} from '../texts'

export default async function StaffLoginPage({searchParams}: {searchParams: Promise<{error?: string; lang?: string}>}) {
  if (await currentStaff()) redirect('/admin')
  const {error, lang} = await searchParams
  const l = lang === 'pl' ? 'pl' : 'en'
  const t = texts[l]

  return (
    <main className="login">
      <form className="login-card" method="post" action="/api/admin/login">
        <h1>{t.staffSignIn}</h1>
        {error ? <p className="login-error">{t.pageErrors[error] ?? t.pageErrors['1']}</p> : null}
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="username" required />
        <label htmlFor="password">{l === 'pl' ? 'Hasło' : 'Password'}</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <button type="submit">{l === 'pl' ? 'Zaloguj' : 'Sign in'}</button>
        <p className="login-lang">
          <a href={`/admin/setup?lang=${l}`}>{t.firstTime}</a>
        </p>
        <p className="login-lang">
          <a href="/admin/login?lang=en">English</a> · <a href="/admin/login?lang=pl">Polski</a>
        </p>
      </form>
    </main>
  )
}
