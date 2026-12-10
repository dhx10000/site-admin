import type {Texts} from './texts'

/** New password + repeat, for the setup and welcome pages. */
export default function PasswordFields({t}: {t: Texts}) {
  return (
    <>
      <label htmlFor="password">{t.newPassword}</label>
      <input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
      <p className="field-help">{t.passwordHelp}</p>
      <label htmlFor="password2">{t.repeatPassword}</label>
      <input id="password2" name="password2" type="password" autoComplete="new-password" minLength={10} required />
    </>
  )
}
