import {readLink} from '@/lib/admin'
import {customerById} from '@/lib/config'
import PasswordFields from '../../admin/PasswordFields'
import {texts} from '../../admin/texts'

/** Opened from the link the agency sends: the person chooses their password. */
export default async function WelcomePage({
  params,
  searchParams,
}: {
  params: Promise<{token: string}>
  searchParams: Promise<{error?: string}>
}) {
  const {token} = await params
  const {error} = await searchParams
  const invite = /^[\w-]{20,100}$/.test(token) ? await readLink(token).catch(() => null) : null
  const customer = invite?.kind === 'customer' ? await customerById(invite.id) : undefined
  const t = texts[customer?.lang === 'pl' ? 'pl' : 'en']

  return (
    <main className="login">
      <form className="login-card" method="post" action="/api/welcome">
        <h1>{t.welcomeTitle}</h1>
        {invite ? (
          <>
            <p className="field-help">
              {customer ? `${customer.name} · ${customer.email}` : invite.id}
              <br />
              {t.welcomeLead}
            </p>
            {error ? <p className="login-error">{t.pageErrors[error] ?? t.pageErrors.expired}</p> : null}
            <input type="hidden" name="token" value={token} />
            {/* Lets password managers save the password under the right email. */}
            <input
              type="email"
              name="username"
              autoComplete="username"
              value={customer?.email ?? invite.id}
              readOnly
              hidden
            />
            <PasswordFields t={t} />
            <button type="submit">{t.savePassword}</button>
          </>
        ) : (
          <p className="login-error">{t.pageErrors.expired}</p>
        )}
      </form>
    </main>
  )
}
