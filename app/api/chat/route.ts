import {type AgentEvent, type ChatTurn, runAgent} from '@/lib/agent'
import {currentCustomer} from '@/lib/auth'
import {draftStatus} from '@/lib/draft'

// A chat message can take a while when Claude changes many pages.
export const maxDuration = 300

/**
 * Streams the reply as newline-delimited JSON:
 *   {"type":"text","text":"…"} · {"type":"tool",…} · {"type":"saved",…} · {"type":"done","status":{…}} · {"type":"error",…}
 */
export async function POST(request: Request) {
  const customer = await currentCustomer()
  if (!customer) return Response.json({error: 'not-logged-in'}, {status: 401})

  const body = (await request.json()) as {
    message?: string
    history?: ChatTurn[]
    pagePath?: string
    lang?: string
    images?: string[]
  }
  const message = String(body.message ?? '')
    .trim()
    .slice(0, 8000)
  if (!message) return Response.json({error: 'empty-message'}, {status: 400})
  const history = (Array.isArray(body.history) ? body.history : [])
    .filter((t) => (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string' && t.content.trim())
    .map((t) => ({role: t.role, content: t.content.slice(0, 8000)}))
  const pagePath = typeof body.pagePath === 'string' && body.pagePath.startsWith('/') ? body.pagePath : '/'
  const uiLang = body.lang === 'pl' ? 'pl' : 'en'
  const images = (Array.isArray(body.images) ? body.images : []).filter(
    (p): p is string => typeof p === 'string' && /^\/((images|assets)\/)?uploads\/[\w.-]+$/.test(p),
  )

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: AgentEvent | {type: 'done'; status: unknown} | {type: 'error'; error: string}) =>
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
      try {
        const status = await draftStatus(customer)
        await runAgent({
          customer,
          draftSha: status.draftSha,
          history,
          message,
          pagePath,
          uiLang,
          images,
          emit: send,
          signal: request.signal,
        })
        send({type: 'done', status: await draftStatus(customer)})
      } catch (error) {
        const reason = aiErrorReason(error)
        console.error(reason === 'server-error' ? error : `AI service refused (${reason}): ${(error as Error).message}`)
        send({type: 'error', error: reason})
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

/**
 * What the owner is told when the AI service refuses (see https://platform.claude.com/docs/en/api/errors):
 * - 'ai-allowance': a spend limit was reached (400 for limits set on the workspace or organization,
 *   429 with enforced_spend_limit_reached for the account's monthly cap) or billing needs attention (402);
 * - 'ai-key': the key is wrong, revoked or not allowed (401, 403).
 */
function aiErrorReason(error: unknown): string {
  const e = error as {status?: number; message?: string; error?: {error?: {details?: {error_code?: string}}}}
  const message = e?.message ?? ''
  if (e?.status === 402) return 'ai-allowance'
  if (e?.status === 400 && /usage limit/i.test(message)) return 'ai-allowance'
  if (e?.status === 429 && e.error?.error?.details?.error_code === 'enforced_spend_limit_reached') return 'ai-allowance'
  if (e?.status === 401 || e?.status === 403) return 'ai-key'
  if (/api[_ ]key|authentication/i.test(message)) return 'ai-key'
  return 'server-error'
}
