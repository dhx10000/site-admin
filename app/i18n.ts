export type Lang = 'en' | 'pl'

const en = {
  signIn: 'Sign in',
  signInTitle: 'Edit your website',
  email: 'Email',
  password: 'Password',
  wrongLogin: 'Email or password is not correct.',
  lockedLogin: 'Too many wrong passwords. Please wait 15 minutes and try again.',
  signOut: 'Sign out',
  viewLive: 'View live site',
  publish: 'Publish',
  publishing: 'Publishing…',
  undo: 'Undo',
  discard: 'Discard changes',
  discardConfirm: 'Throw away all unpublished changes?',
  allPublished: 'Everything is published',
  unpublished: (n: number) => (n === 1 ? '1 unpublished change' : `${n} unpublished changes`),
  published: 'Published. The live site updates in about a minute.',
  placeholder: 'Describe a change, e.g. "Add our opening hours to the contact page"',
  send: 'Send',
  stop: 'Stop',
  working: 'Working on it…',
  youAreOn: 'You are on',
  reload: 'Reload preview',
  newChat: 'Start a new conversation',
  yourDeveloper: 'your website developer',
  buildWait: 'Publishing is possible once the preview is ready.',
  openTab: 'Open in new tab',
  build: {
    live: 'Showing your live website.',
    building: 'Building the preview of your changes… usually about a minute.',
    ready: 'Showing your unpublished changes.',
    failed: 'The preview could not be built, so this change can’t be published. Press Undo to remove it.',
    unknown: 'The preview of this change hasn’t appeared. Please contact your website developer.',
  },
  addImage: 'Add an image',
  removeImage: 'Remove image',
  uploaded: 'Uploaded',
  history: 'History',
  historyTitle: 'Published versions',
  historyLead:
    'Every time you publish, the version is kept here. Restoring shows that version in the preview as a new change; nothing goes live until you publish it.',
  liveNow: 'Live now',
  restore: 'Restore',
  restoreConfirm: (date: string) => `Show the version from ${date} in the preview? You can then publish it or undo it.`,
  close: 'Close',
  notes: {
    undo: 'You pressed Undo: the last change was removed.',
    discard: 'You discarded all unpublished changes.',
    publish: 'Published: these changes are now live.',
    restore: (date: string) => `Restored the version from ${date}. Publish it to make it live.`,
  },
  hello:
    'Hi! Tell me what you would like to change on your website. I will show you the result on the right, and nothing goes live until you press Publish.',
  examples: [
    'Change the phone number on every page to +00 987 654 321',
    'Add a short FAQ section to this page with three questions',
    'Make the main button on this page green',
  ],
  tool: {
    list: 'Looking through the site',
    read: 'Reading',
    edit: 'Editing',
    write: 'Writing',
    delete: 'Removing',
    replace_everywhere: 'Updating every page',
  } as Record<string, string>,
  saved: (n: number) => (n === 1 ? 'Saved 1 file' : `Saved ${n} files`),
  errors: {
    'server-error': 'Something went wrong. Please try again in a moment.',
    'ai-key': 'The AI service is not set up for this site yet. Please contact {contact}.',
    'ai-allowance':
      'This month’s AI allowance for your website is used up, so I can’t make changes right now. Your published site is not affected. Please contact {contact}.',
    'merge-conflict': 'The site was changed by your developer at the same time. Please contact them to publish.',
    'not-logged-in': 'Your session ended. Please sign in again.',
    'bad-image-type': 'Only images can be added (JPG, PNG, WebP, GIF or SVG).',
    'image-too-large': 'This image is too large (maximum 4 MB after shrinking).',
    'bad-version': 'That version could not be found.',
    'build-not-ready': 'The preview is still being built. Publishing is possible once it is ready.',
    'build-failed': 'This change could not be built, so it can’t be published. Press Undo to remove it.',
    'github-statuses': 'The editor can’t see the preview builds yet. Please contact {contact}.',
    interrupted:
      'The connection was interrupted before I finished. Please try again; anything already saved is in the preview.',
  } as Record<string, string>,
}

type Dict = typeof en

const pl: Dict = {
  signIn: 'Zaloguj się',
  signInTitle: 'Edytuj swoją stronę',
  email: 'E-mail',
  password: 'Hasło',
  wrongLogin: 'Nieprawidłowy e-mail lub hasło.',
  lockedLogin: 'Zbyt wiele błędnych haseł. Odczekaj 15 minut i spróbuj ponownie.',
  signOut: 'Wyloguj',
  viewLive: 'Zobacz stronę',
  publish: 'Opublikuj',
  publishing: 'Publikowanie…',
  undo: 'Cofnij',
  discard: 'Odrzuć zmiany',
  discardConfirm: 'Odrzucić wszystkie nieopublikowane zmiany?',
  allPublished: 'Wszystko opublikowane',
  unpublished: (n: number) =>
    n === 1
      ? '1 nieopublikowana zmiana'
      : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)
        ? `${n} nieopublikowane zmiany`
        : `${n} nieopublikowanych zmian`,
  published: 'Opublikowano. Strona zaktualizuje się w ciągu około minuty.',
  placeholder: 'Opisz zmianę, np. „Dodaj godziny otwarcia na stronie kontaktowej”',
  send: 'Wyślij',
  stop: 'Zatrzymaj',
  working: 'Pracuję nad tym…',
  youAreOn: 'Jesteś na',
  reload: 'Odśwież podgląd',
  newChat: 'Zacznij nową rozmowę',
  yourDeveloper: 'osoba, która prowadzi Twoją stronę',
  buildWait: 'Publikacja będzie możliwa, gdy podgląd będzie gotowy.',
  openTab: 'Otwórz w nowej karcie',
  build: {
    live: 'Widzisz swoją opublikowaną stronę.',
    building: 'Buduję podgląd Twoich zmian… zwykle około minuty.',
    ready: 'Widzisz swoje nieopublikowane zmiany.',
    failed: 'Nie udało się zbudować podglądu, więc tej zmiany nie można opublikować. Kliknij „Cofnij”, aby ją usunąć.',
    unknown: 'Podgląd tej zmiany się nie pojawił. Skontaktuj się z osobą, która prowadzi Twoją stronę.',
  },
  addImage: 'Dodaj zdjęcie',
  removeImage: 'Usuń zdjęcie',
  uploaded: 'Przesłano',
  history: 'Historia',
  historyTitle: 'Opublikowane wersje',
  historyLead:
    'Każda opublikowana wersja jest tu zapisana. Przywrócenie pokazuje ją w podglądzie jako nową zmianę; nic nie trafi na stronę, dopóki jej nie opublikujesz.',
  liveNow: 'Aktualnie na stronie',
  restore: 'Przywróć',
  restoreConfirm: (date: string) => `Pokazać w podglądzie wersję z ${date}? Potem możesz ją opublikować albo cofnąć.`,
  close: 'Zamknij',
  notes: {
    undo: 'Kliknięto „Cofnij”: ostatnia zmiana została usunięta.',
    discard: 'Odrzucono wszystkie nieopublikowane zmiany.',
    publish: 'Opublikowano: te zmiany są już na stronie.',
    restore: (date: string) => `Przywrócono wersję z ${date}. Opublikuj ją, aby trafiła na stronę.`,
  },
  hello:
    'Cześć! Napisz, co chcesz zmienić na swojej stronie. Wynik pokażę po prawej, a nic nie trafi na stronę, dopóki nie klikniesz „Opublikuj”.',
  examples: [
    'Zmień numer telefonu na każdej stronie na +00 987 654 321',
    'Dodaj na tej stronie krótką sekcję FAQ z trzema pytaniami',
    'Zmień kolor głównego przycisku na tej stronie na zielony',
  ],
  tool: {
    list: 'Przeglądam stronę',
    read: 'Czytam',
    edit: 'Edytuję',
    write: 'Zapisuję',
    delete: 'Usuwam',
    replace_everywhere: 'Aktualizuję wszystkie podstrony',
  },
  saved: (n: number) => (n === 1 ? 'Zapisano 1 plik' : `Zapisano plików: ${n}`),
  errors: {
    'server-error': 'Coś poszło nie tak. Spróbuj ponownie za chwilę.',
    'ai-key': 'Usługa AI nie jest jeszcze skonfigurowana dla tej strony. Kontakt: {contact}.',
    'ai-allowance':
      'Limit AI dla Twojej strony na ten miesiąc został wykorzystany, więc nie mogę teraz wprowadzać zmian. Opublikowana strona działa normalnie. Kontakt: {contact}.',
    'merge-conflict': 'Twój deweloper zmienił stronę w tym samym czasie. Skontaktuj się z nim, aby opublikować.',
    'not-logged-in': 'Sesja wygasła. Zaloguj się ponownie.',
    'bad-image-type': 'Można dodawać tylko zdjęcia (JPG, PNG, WebP, GIF lub SVG).',
    'image-too-large': 'To zdjęcie jest za duże (maksymalnie 4 MB po zmniejszeniu).',
    'bad-version': 'Nie znaleziono tej wersji.',
    'build-not-ready': 'Podgląd jest jeszcze budowany. Publikacja będzie możliwa, gdy będzie gotowy.',
    'build-failed':
      'Tej zmiany nie udało się zbudować, więc nie można jej opublikować. Kliknij „Cofnij”, aby ją usunąć.',
    'github-statuses': 'Edytor nie widzi jeszcze budowania podglądów. Kontakt: {contact}.',
    interrupted:
      'Połączenie zostało przerwane, zanim skończyłem. Spróbuj ponownie; to, co już zapisałem, widać w podglądzie.',
  },
}

export const dict: Record<Lang, Dict> = {en, pl}
export type {Dict}
