import {redirect} from 'next/navigation'

import {currentCustomer} from '@/lib/auth'
import {dict} from '../i18n'

export default async function LoginPage({searchParams}: {searchParams: Promise<{error?: string; lang?: string}>}) {
  if (await currentCustomer()) redirect('/')
  const {error, lang} = await searchParams
  const t = dict[lang === 'pl' ? 'pl' : 'en']

  return (
    <main className="login">
      <form className="login-card" method="post" action="/api/login">
        <h1>{t.signInTitle}</h1>
        {error ? <p className="login-error">{error === 'locked' ? t.lockedLogin : t.wrongLogin}</p> : null}
        <label htmlFor="email">{t.email}</label>
        <input id="email" name="email" type="email" autoComplete="username" required />
        <label htmlFor="password">{t.password}</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <button type="submit">{t.signIn}</button>
        <p className="login-lang">
          <a href="/login?lang=en">English</a> · <a href="/login?lang=pl">Polski</a>
        </p>
      </form>
    </main>
  )
}
