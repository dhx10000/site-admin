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
    (p): p is string => typeof p === 'string' && p.startsWith('/images/uploads/'),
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
        console.error(error)
        const text = (error as Error).message ?? ''
        send({
          type: 'error',
          error: /api[_ ]key|authentication|401/i.test(text) ? 'ai-key' : 'server-error',
        })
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
