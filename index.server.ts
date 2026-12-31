import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { windowFromUsedPct } from '@getpaseo/plugin/server/usage'

const run = promisify(execFile)
async function readUsage() {
  const dir = await mkdtemp(join(tmpdir(), 'paseo-kiro-'))
  const tmux = (...args: string[]) => run('/usr/bin/tmux', ['-f','/dev/null','-S',join(dir,'sock'), ...args], {cwd:dir, timeout:2000})
  try {
    await tmux('new-session','-d','-x','140','-y','50','/usr/bin/timeout','22',join(homedir(),'.local/bin/kiro-cli'),'chat','--v3','--trust-workspace')
    let sent = false
    for (let i=0; i<70; i++) {
      await delay(250)
      const {stdout} = await tmux('capture-pane','-p')
      if (!sent && stdout.includes('ask a question or describe a task')) {
        await tmux('send-keys','/usage','Enter')
        sent = true
      }
      const plan = stdout.match(/resets on (\d{4}-\d\d-\d\d)\s*\|\s*([^\n]+)/i)
      const credits = stdout.match(/Credits\s*\(([\d,.]+) of ([\d,.]+) covered in plan\)/i)
      if (!sent || !plan || !credits) continue
      const [used,limit] = credits.slice(1).map(v=>Number(v.replaceAll(',','')))
      if (!(limit>0 && Number.isFinite(used))) break
      const remaining = Math.max(0,Number((limit-used).toFixed(2)))
      const overage = stdout.match(/Overages\s*\n\s*([^\n]+)/i)
      return {
        status:'available', planLabel:plan[2].trim(),
        windows:[windowFromUsedPct({id:'monthly',label:'Monthly',shortLabel:'mo',summary:true, utilizationPct:Math.min(100,Math.round(1000*used/limit)/10),resetsAt:plan[1]+'T00:00:00Z'})],
        balances:[{id:'credits',label:'Credits',used,limit,remaining,unit:'credits'}],
        details:[{id:'reset',label:'Reset date',value:plan[1]},...(overage?[{id:'overages',label:'Overages',value:overage[1].trim()}]:[])]
      }
    }
    throw new Error('Kiro CLI /usage did not return plan credits. Check sign-in and CLI output.')
  } finally {
    await tmux('kill-server').catch(()=>{})
    await rm(dir,{recursive:true,force:true})
  }
}
let inflight: ReturnType<typeof readUsage> | undefined
export default function contribute(server) {
  server.registerUsageSource({id:'kiro',label:'Kiro CLI',icon:'icon.svg',providers:['kiro'],input:z.object({}),
    discover:async()=>[{key:'default',input:{}}],
    fetch:()=>inflight ??= readUsage().finally(()=>{inflight=undefined})
  })
  return ()=>{}
}
