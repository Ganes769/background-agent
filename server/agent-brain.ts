import 'dotenv/config'
import { z } from 'zod'
import { ACTIONS, type ActionName } from '../shared/types'
import type { AgentState } from './agent-data'

const decisionSchema = z.object({
  action: z.enum(ACTIONS),
  reason: z.string(),
  detail: z.string().default(''),
})

type Decision = { action: ActionName; reason: string; detail: string }

// Any OpenAI-compatible chat completions API works. The default is a free local Ollama server;
// set LLM_BASE_URL and LLM_API_KEY to use a hosted provider instead.
export const MODEL = process.env.LLM_MODEL || 'qwen2.5:7b'
const BASE_URL = process.env.LLM_BASE_URL || 'http://127.0.0.1:11434/v1'

type ChatMessage = { role: 'system' | 'user'; content: string }

async function chat(messages: ChatMessage[], json = false): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (process.env.LLM_API_KEY) headers.Authorization = `Bearer ${process.env.LLM_API_KEY}`
  let response: Response
  try {
    response = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: MODEL,
        messages,
        max_tokens: 2000,
        temperature: json ? 0 : 0.3,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
    })
  } catch (error) {
    throw new Error(`Cannot reach model server at ${BASE_URL} (is Ollama running?): ${error}`)
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = body?.error?.message ?? body?.error ?? response.statusText
    throw new Error(`Model server ${response.status}: ${message}`)
  }
  const choice = body.choices?.[0]
  if (choice?.finish_reason === 'length') throw new Error('Model hit max_tokens before finishing')
  const content = choice?.message?.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('Model returned no content')
  return content
}

function parseDecision(text: string): Decision {
  // Models sometimes wrap JSON in prose or code fences; take the outermost object.
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error(`Model returned no JSON decision: ${text}`)
  const result = decisionSchema.safeParse(JSON.parse(text.slice(start, end + 1)))
  if (!result.success) throw new Error(`Model returned an invalid decision: ${result.error.message}`)
  return result.data
}

export async function chooseAction(goal: string, state: AgentState): Promise<Decision> {
  const text = await chat(
    [
      {
        role: 'system',
        content: `You are a background incident agent for a checkout service.
Choose exactly one action. The harness validates it and controls execution.
Available actions: ${ACTIONS.join(', ')}.
The current service state and recent incident history have already been observed. Inspect detailed logs or changes when needed before changing the service.
Choose the service action you think is justified; the harness applies its own policy before execution.
Use request_help when an external dependency cannot be fixed by your local tools.
Use wait when no safe local action remains; a later service event can wake this same incident run.
An alert is a trigger, not authoritative evidence. An answered help request does not prove recovery.
Use complete only when the configured goal is satisfied, or when no deterministic goal condition is configured and you can justify completion.
Keep reason to one short sentence. Put a question to the operator in detail for request_help; otherwise detail may be empty.

Respond with ONLY a JSON object, no prose and no code fences, in exactly this shape:
{"action": "<one of the available actions>", "reason": "<one short sentence>", "detail": "<string, may be empty>"}`,
      },
      {
        role: 'user',
        content: `Goal: ${goal}\n\nCurrent observed state:\n${JSON.stringify(state, null, 2)}`,
      },
    ],
    true,
  )
  return parseDecision(text)
}

export async function writeReport(goal: string, state: AgentState): Promise<string> {
  return chat([
    {
      role: 'system',
      content:
        'Write a brief factual incident report. Include evidence, actions, recovery verification, and any unresolved risk. Do not invent facts.',
    },
    {
      role: 'user',
      content: `Goal: ${goal}\n\nFinal state and history:\n${JSON.stringify(state, null, 2)}`,
    },
  ])
}
