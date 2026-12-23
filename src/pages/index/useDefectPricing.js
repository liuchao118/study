import { computed } from 'vue'
import { api } from '../../api'
import { useCostHistory } from './useCostLedger'

const same = (a,b) => JSON.stringify(a)===JSON.stringify(b)
const family = row => [row.material,row.precision,row.setups].join('/')
const matches = (a,b) => family(a)===family(b) && a.complexity===b.complexity && same(a.operations,b.operations)
const find = (rows,scope) => rows?.find(row=>matches(row,scope))

export function useDefectPricing({catalog,quote,ready,saved}) {
  const {ledger,rules,history,canUndo,persist,check} = useCostHistory({quote,ready},'xisuan.defect.v1','报废返工')
  const settings = computed(()=>ledger.value?.settings || catalog.value.defect.defaults)
  const enabled = () => ledger.value?.enabled!==false
  const relevant = part => rules.value.filter(r=>family(r)===family(part))
  const canRefresh = computed(()=>{
    const d = quote.value?.defectCost
    return !!d && !same(find(rules.value,d),find(quote.value.part.defectRules,d))
  })
  let pinned, lastApplied
  function pin(part) {
    lastApplied = null
    pinned = part ? {plan:part.defect,family:family(part),rules:part.defectRules || []} : null
  }
  function attach(payload) {
    const plan = pinned ? pinned.plan : enabled() && settings.value
    if (!plan) return
    payload.defect = plan
    // 配置相同的零件可能有不同的加工路线，在后端根据最终工序匹配。
    payload.defectRules = pinned?.family===family(payload) ? pinned.rules : relevant(payload)
  }
  function replace(next) {
    pin(next.part)
    quote.value = next
    saved.value = false
  }
  async function reprice(plan,rows) {
    const before = quote.value
    const {defect,defectRules,...base} = before.part
    const selection = plan ? {defect:plan,defectRules:rows || relevant(base)} : {}
    const next = await api('quote',{...base,...selection,toolpath:before.toolpath})
    check(before)
    return next
  }
  async function configure(plan) {
    const next = await reprice(plan)
    persist({...ledger.value,enabled:!!plan,settings:next.part.defect || settings.value})
    replace(next)
  }
  async function refresh() {
    replace(await reprice(quote.value.part.defect))
  }
  function apply({beforeQuote:before,quote:after,measurement,rules:updated}) {
    check(before)
    const entry = {id:Date.now(),name:before.part.name,quantity:before.part.quantity,measurement,
      oldScrap:before.cost.scrap,newScrap:after.cost.scrap,oldRework:before.cost.rework,newRework:after.cost.rework,
      oldTotal:before.cost.total,newTotal:after.cost.total}
    const active = find(updated,measurement)
    const previous = settings.value
    const selected = after.part.defect
    persist({enabled:enabled(),settings:selected,rules:updated,history:[entry,...history.value].slice(0,20),
      undo:{active,prior:find(rules.value,active) || null,previous,selected,
        original:before.part.defect,snapshot:find(before.part.defectRules,active) || null}})
    replace(after)
    lastApplied = entry.id
  }
  async function undo() {
    const state = ledger.value?.undo
    if (!state) throw new Error('没有可撤销的报废返工记录')
    const {active,prior,previous,selected,original,snapshot} = state
    const [last,...older] = history.value
    const p = quote.value.part
    const unchanged = same(settings.value,selected)
    const restore = (rows,old) => {
      const remaining = rows.filter(r=>!matches(r,active))
      return old ? [...remaining,old] : remaining
    }
    let next
    // 撤销只替换上次录入的工序组合，保留其后更改的机时费率、物流费用和其他工序记录。
    if (same(find(p.defectRules,active),active)) {
      const originalOrder = lastApplied===last.id && same(p.defect,selected)
      const plan = originalOrder ? original : unchanged && same(p.defect,selected) ? previous : p.defect
      next = await reprice(plan,restore(p.defectRules,originalOrder ? snapshot : prior))
    }
    persist({enabled:enabled(),settings:unchanged ? previous : settings.value,rules:restore(rules.value,prior),
      history:[{...last,undone:true},...older]})
    lastApplied=null
    if (next) replace(next)
  }
  return {settings,rules,history,canUndo,canRefresh,pin,attach,configure,apply,undo,refresh}
}
