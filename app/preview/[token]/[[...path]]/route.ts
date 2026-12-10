import {customerById} from '@/lib/config'
import {getBlob, getFiles} from '@/lib/github'
import {contentType, injectIntoHead, previewReporterScript, readPreviewToken, rewriteRootUrls} from '@/lib/preview'

/**
 * Serves the customer's site exactly as it is in one commit of the draft branch.
 * The URL contains the commit, so a response never changes and can be cached forever.
 */
export async function GET(request: Request, {params}: {params: Promise<{token: string; path?: string[]}>}) {
  const {token, path = []} = await params
  const parsed = readPreviewToken(token)
  const customer = parsed ? await customerById(parsed.customerId) : undefined
  if (!parsed || !customer) return new Response('Not found', {status: 404})

  const prefix = `/preview/${token}`
  const url = new URL(request.url)
  const wanted = path.map((p) => decodeURIComponent(p)).join('/')
  const files = await getFiles(customer.repo, parsed.sha)
  const find = (p: string) => files.find((f) => f.path === p)

  let entry = wanted === '' ? find('index.html') : find(wanted)
  if (!entry && wanted !== '') {
    const index = find(`${wanted.replace(/\/$/, '')}/index.html`)
    if (index && !url.pathname.endsWith('/')) {
      // Keep relative links working: /about -> /about/
      return Response.redirect(new URL(`${url.pathname}/${url.search}`, url), 308)
    }
    entry = index ?? find(`${wanted}.html`)
  }

  const headers: Record<string, string> = {
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Robots-Tag': 'noindex, nofollow',
    // `sandbox` keeps site files away from the editor's login even when a preview URL is opened in its own tab.
    'Content-Security-Policy': "frame-ancestors 'self'; sandbox allow-scripts allow-forms allow-popups",
    'Access-Control-Allow-Origin': '*',
  }

  if (!entry) {
    const notFound = find('404.html')
    const body = notFound
      ? rewriteRootUrls((await getBlob(customer.repo, notFound.sha)).toString('utf8'), prefix, true)
      : '<!doctype html><title>Page not found</title><p style="font-family:system-ui;padding:2rem">This page does not exist yet.</p>'
    return new Response(injectIntoHead(body, previewReporterScript(prefix)), {
      status: 404,
      headers: {...headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'},
    })
  }

  const type = contentType(entry.path)
  const data = await getBlob(customer.repo, entry.sha)
  if (type.startsWith('text/html')) {
    const html = injectIntoHead(rewriteRootUrls(data.toString('utf8'), prefix, true), previewReporterScript(prefix))
    return new Response(html, {headers: {...headers, 'Content-Type': type}})
  }
  if (type.startsWith('application/json')) {
    // Site data such as an article list holds site paths ("/assets/…", "/blog/…"): point them at the draft.
    const json = data.toString('utf8').replace(/"\/(?!\/)/g, `"${prefix}/`)
    return new Response(json, {headers: {...headers, 'Content-Type': type}})
  }
  if (type.startsWith('text/css')) {
    return new Response(rewriteRootUrls(data.toString('utf8'), prefix, false), {
      headers: {...headers, 'Content-Type': type},
    })
  }
  return new Response(new Uint8Array(data), {headers: {...headers, 'Content-Type': type}})
}
