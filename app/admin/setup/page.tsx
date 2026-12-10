import PasswordFields from '../PasswordFields'
import {texts} from '../texts'

export default async function StaffSetupPage({searchParams}: {searchParams: Promise<{error?: string; lang?: string}>}) {
  const {error, lang} = await searchParams
  const l = lang === 'pl' ? 'pl' : 'en'
  const t = texts[l]

  return (
    <main className="login">
      <form className="login-card" method="post" action="/api/admin/setup">
        <h1>{t.setupTitle}</h1>
        <p className="field-help">{t.setupLead}</p>
        {error ? <p className="login-error">{t.pageErrors[error] ?? t.pageErrors['wrong-code']}</p> : null}
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="username" required />
        <label htmlFor="code">{t.setupCode}</label>
        <input id="code" name="code" type="password" autoComplete="off" required />
        <PasswordFields t={t} />
        <button type="submit">{t.savePassword}</button>
        <p className="login-lang">
          <a href={`/admin/login?lang=${l}`}>{t.staffSignIn}</a>
        </p>
      </form>
    </main>
  )
}
