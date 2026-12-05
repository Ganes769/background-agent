import 'dotenv/config'
import postgres from 'postgres'

const problems = []
const major = Number(process.versions.node.split('.')[0])
if (major < 22) problems.push('Use Node.js 22 or newer (an LTS release is recommended).')

const llmBase = process.env.LLM_BASE_URL || 'http://127.0.0.1:11434/v1'
const llmModel = process.env.LLM_MODEL || 'qwen2.5:7b'
try {
  const headers = process.env.LLM_API_KEY ? { Authorization: `Bearer ${process.env.LLM_API_KEY}` } : {}
  const models = await fetch(`${llmBase}/models`, { headers })
  if (!models.ok) problems.push(`Model server at ${llmBase} answered ${models.status}.`)
  else {
    const ids = ((await models.json()).data ?? []).map((model) => model.id)
    if (ids.length && !ids.includes(llmModel)) problems.push(`Model ${llmModel} is not available at ${llmBase} (try \`ollama pull ${llmModel}\`).`)
  }
} catch {
  problems.push(`Cannot reach a model server at ${llmBase}. Start Ollama, or set LLM_BASE_URL.`)
}

const url = process.env.DATABASE_URL?.trim()
if (!url) {
  problems.push(
    'Set DATABASE_URL in .env to the PostgreSQL connection string from https://neon.new/.',
  )
} else {
  let sql
  try {
    const parsed = new URL(url)
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname) {
      throw new Error('Invalid PostgreSQL URL')
    }
    sql = postgres(url, { max: 1, connect_timeout: 10 })
    const [row] = await sql`select to_regclass('public.labs') as labs`
    if (!row.labs)
      problems.push('Database is reachable, but the schema is missing. Run npm run db:push.')
  } catch {
    problems.push(
      'Cannot connect with DATABASE_URL. Check the full Neon connection string in .env; if the temporary database expired, create a new one at https://neon.new/.',
    )
  } finally {
    if (sql) await sql.end({ timeout: 1 })
  }
}

if (problems.length) {
  for (const problem of problems) console.error(`✗ ${problem}`)
  process.exitCode = 1
} else {
  console.log('✓ Node, database schema, and model configuration are ready for real-model runs.')
}
