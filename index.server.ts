import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { z } from 'zod'
import { windowFromUsedPct } from '@getpaseo/plugin/server/usage'

const run = promisify(execFile)
const kiroCli = join(homedir(), '.local/bin/kiro-cli')
const database = join(homedir(), '.local/share/kiro-cli/data.sqlite3')
const refreshMarginMs = 60_000

const tokenSchema = z.object({ access_token: z.string().min(1), expires_at: z.string() })
const profileSchema = z.object({ arn: z.string().regex(/^arn:aws[\w-]*:codewhisperer:[\w-]+:\d+:profile\/\w+$/) })
const usageSchema = z.object({
  nextDateReset: z.number().optional(),
  overageConfiguration: z.object({ overageStatus: z.string().optional() }).optional(),
  subscriptionInfo: z.object({ subscriptionTitle: z.string().optional() }).optional(),
  usageBreakdownList: z.array(z.object({
    resourceType: z.string(),
    currency: z.string().optional(),
    currentUsageWithPrecision: z.number(),
    usageLimitWithPrecision: z.number(),
    currentOveragesWithPrecision: z.number().optional(),
    overageCharges: z.number().optional(),
    nextDateReset: z.number().optional(),
  })).default([]),
})

type Login = { token: z.infer<typeof tokenSchema>; profile: z.infer<typeof profileSchema> }

function readLogin(): Login | undefined {
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    const value = (sql: string, key: string) =>
      (db.prepare(sql).get(key) as { value?: string } | undefined)?.value
    const token = value('select value from auth_kv where key = ?', 'kirocli:odic:token')
    const profile = value('select value from state where key = ?', 'api.codewhisperer.profile')
    if (!token || !profile) return undefined
    return { token: tokenSchema.parse(JSON.parse(token)), profile: profileSchema.parse(JSON.parse(profile)) }
  } finally {
    db.close()
  }
}

const isFresh = (login: Login) => Date.parse(login.token.expires_at) - Date.now() > refreshMarginMs

async function freshLogin(force = false) {
  const current = readLogin()
  if (current && !force && isFresh(current)) return current
  await run(kiroCli, ['whoami'], { timeout: 30_000 }).catch(() => undefined)
  const refreshed = readLogin()
  return refreshed && isFresh(refreshed) ? refreshed : undefined
}

function getUsageLimits(login: Login) {
  const region = login.profile.arn.split(':')[3]
  return fetch(`https://q.${region}.amazonaws.com/`, {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: `Bearer ${login.token.access_token}`,
      'content-type': 'application/x-amz-json-1.0',
      'x-amz-target': 'AmazonCodeWhispererService.GetUsageLimits',
    },
    body: JSON.stringify({ profileArn: login.profile.arn, origin: 'KIRO_CLI', resourceType: 'AGENTIC_REQUEST' }),
  })
}

async function fetchUsage() {
  let login = await freshLogin()
  if (!login) return { status: 'error', error: 'Kiro CLI is not signed in or its token could not be refreshed. Run kiro-cli login.' }
  let res = await getUsageLimits(login)
  if (res.status === 401 || res.status === 403) {
    login = await freshLogin(true)
    if (login) res = await getUsageLimits(login)
  }
  if (res.status === 401 || res.status === 403) return { status: 'unavailable', problem: { kind: 'rejected', status: res.status, refreshedBy: 'kiro' } }
  if (!res.ok) throw new Error(`Kiro usage API returned ${res.status}`)

  const usage = usageSchema.parse(await res.json())
  const credits = usage.usageBreakdownList.find((item) => item.resourceType === 'CREDIT')
  if (!credits || credits.usageLimitWithPrecision <= 0) throw new Error('Kiro usage API returned no credit limit')

  const used = credits.currentUsageWithPrecision
  const limit = credits.usageLimitWithPrecision
  const resetSeconds = credits.nextDateReset ?? usage.nextDateReset
  const resetsAt = resetSeconds ? new Date(resetSeconds * 1000).toISOString() : undefined
  const overageStatus = usage.overageConfiguration?.overageStatus
  const overageCredits = credits.currentOveragesWithPrecision ?? 0
  const overageCharges = credits.overageCharges ?? 0
  const usedTenths = Math.min(1000, Math.round((1000 * used) / limit))
  return {
    status: 'available',
    planLabel: usage.subscriptionInfo?.subscriptionTitle,
    windows: [{
      ...windowFromUsedPct({ id: 'monthly', label: 'Monthly', shortLabel: 'mo', summary: true, utilizationPct: usedTenths / 10, resetsAt }),
      remainingPct: (1000 - usedTenths) / 10,
    }],
    balances: [{
      id: 'credits', label: 'Credits', unit: 'credits',
      used, limit, remaining: Math.max(0, Math.round((limit - used) * 100) / 100), resetsAt,
    }],
    details: overageStatus
      ? [{ id: 'overages', label: 'Overages', value: `${overageStatus}: ${overageCredits} credits, ${overageCharges.toFixed(2)} ${credits.currency ?? 'USD'}` }]
      : [],
  }
}

export default function contribute(server) {
  server.registerUsageSource({
    id: 'kiro', label: 'Kiro CLI', icon: 'icon.svg', providers: ['kiro'], input: z.object({}),
    discover: async () => [{ key: 'default', input: {} }],
    fetch: fetchUsage,
  })
  return () => {}
}
