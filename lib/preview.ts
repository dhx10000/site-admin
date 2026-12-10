import {createHmac, timingSafeEqual} from 'node:crypto'

/**
 * Preview URLs: /preview/<customerId>.<commitSha>.<signature>/<page path>
 * The signature makes them unguessable, so the sandboxed preview frame needs no login cookie,
 * and because a commit never changes, every response can be cached forever.
 */

function secret() {
  const value = process.env.SESSION_SECRET
  if (!value) throw new Error('Missing environment variable SESSION_SECRET')
  return value
}

const sign = (customerId: string, sha: string) =>
  createHmac('sha256', secret()).update(`preview:${customerId}:${sha}`).digest('base64url').slice(0, 32)

export function previewToken(customerId: string, sha: string) {
  return `${customerId}.${sha}.${sign(customerId, sha)}`
}

export function readPreviewToken(token: string): {customerId: string; sha: string} | null {
  const [customerId, sha, signature] = token.split('.')
  if (!customerId || !/^[0-9a-f]{40}$/.test(sha ?? '') || !signature) return null
  const expected = Buffer.from(sign(customerId, sha))
  const actual = Buffer.from(signature)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
  return {customerId, sha}
}

/** Turns site-absolute URLs ("/contact/", url(/images/a.png)) into preview URLs. */
export function rewriteRootUrls(text: string, prefix: string, isHtml: boolean): string {
  let out = text.replace(/url\(\s*(["']?)\/(?!\/)/g, `url($1${prefix}/`)
  if (isHtml) {
    out = out.replace(
      /(\s(?:href|src|action|poster|data-src|content)\s*=\s*)(["'])\/(?!\/)/gi,
      (_m, attr: string, quote: string) => `${attr}${quote}${prefix}/`,
    )
    out = out.replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (_m, attr: string, quote: string, value: string) => {
      const fixed = value.replace(/(^|,\s*)\/(?!\/)/g, `$1${prefix}/`)
      return `${attr}${quote}${fixed}${quote}`
    })
  }
  return out
}

/** Script added to every previewed page: tells the editor which page is showing. */
/**
 * Tells the editor which page is shown, and points the site's own fetch('/…') calls (e.g. a list of
 * articles loaded from /baza-wiedzy/articles.json) at the draft. Sending forms does not work in the
 * preview (the preview only serves files), so a preview never sends real e-mails.
 */
export function previewReporterScript(prefix: string) {
  return `<script>(function(){var p=${JSON.stringify(prefix)};var f=window.fetch;if(f){window.fetch=function(u,o){if(typeof u==='string'&&u.charAt(0)==='/'&&u.charAt(1)!=='/'&&u.indexOf(p+'/')!==0){u=p+u}return f.call(window,u,o)}}function send(){var path=location.pathname.indexOf(p)===0?location.pathname.slice(p.length)||'/':location.pathname;parent.postMessage({type:'site-preview',path:path,title:document.title},'*')}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',send)}else{send()}})();</script>`
}

export function injectIntoHead(html: string, snippet: string): string {
  const match = /<head[^>]*>/i.exec(html)
  if (!match) return snippet + html
  const at = match.index + match[0].length
  return html.slice(0, at) + snippet + html.slice(at)
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  mp4: 'video/mp4',
  webm: 'video/webm',
}

export function contentType(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return TYPES[ext] ?? 'application/octet-stream'
}
