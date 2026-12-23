import { computed } from 'vue'
import { api } from '../../api'
import { useCostHistory } from './useCostLedger'

const same = (a,b)=>JSON.stringify(a)===JSON.stringify(b)

// 质检、夹具按复杂度分组。报价时保留同一方案的各复杂度记录，生成刀路后再选用。
export function usePlanPricing({catalog,quote,ready,saved},{field,label,scope,group,entryFields}) {
  const rulesField = field+'Rules'
  const {ledger,rules,history,canUndo,persist,check} = useCostHistory({quote,ready},'xisuan.'+field+'.v1',label)
  const settings = computed(()=>ledger.value?.settings || catalog.value[field].defaults)
  const enabled = () => ledger.value?.enabled!==false
  const key = row=>[row.complexity,scope(row),group(row)].join('/')
  const find = (rows,id)=>rows?.find(row=>key(row)===id)
  function relevant(part,plan) {
    return rules.value.filter(row=>group(row)===group(plan) && scope(row)===scope(part))
      .sort((a,b)=>a.complexity.localeCompare(b.complexity))
  }
  function restore(rows,id,previous) {
    const other = rows.filter(row=>key(row)!==id)
    return previous ? [...other,previous] : other
  }
  const canRefresh = computed(()=>{
    const p = quote.value?.part
    return !!p?.[field] && !same(p[rulesField] || [],relevant(p,p[field]))
  })
  let pinned, lastApplied
  function pin(part) {
    lastApplied = null
    pinned = part ? {plan:part[field],scope:scope(part),rules:part[rulesField] || []} : null
  }
  function attach(payload) {
    const plan = pinned ? pinned.plan : enabled() && settings.value
    if (!plan) return
    payload[field] = plan
    payload[rulesField] = pinned && pinned.scope===scope(payload) ? pinned.rules : relevant(payload,plan)
  }
  function replace(next) {
    pin(next.part)
    quote.value = next
    saved.value = false
  }
  async function reprice(plan,rows) {
    const before = quote.value
    const base = {...before.part}
    delete base[field]
    delete base[rulesField]
    if (plan) {
      base[field] = plan
      base[rulesField] = rows || relevant(base,plan)
    }
    const next = await api('quote',{...base,toolpath:before.toolpath})
    check(before)
    return next
  }
  async function configure(plan) {
    const next = await reprice(plan)
    persist({...ledger.value,enabled:!!plan,settings:next.part[field] || settings.value})
    replace(next)
  }
  async function refresh() {
    replace(await reprice(quote.value.part[field]))
  }
  function apply({beforeQuote:before,quote:after,measurement,rules:updated}) {
    check(before)
    const id = key(measurement)
    const entry = {id:Date.now(),name:before.part.name,quantity:before.part.quantity,measurement,
      ...entryFields(before,after),oldCost:before.cost[field],newCost:after.cost[field],
      oldTotal:before.cost.total,newTotal:after.cost.total}
    const previous = settings.value
    // 从旧单补录时保留新单的预算参数，仅相同方案切回自动费率。
    const selected = group(previous)===group(before.part[field]) ? {...previous,mode:'auto'} : previous
    persist({enabled:enabled(),settings:selected,rules:updated,history:[entry,...history.value].slice(0,20),
      undo:{id,active:find(updated,id),prior:find(rules.value,id) || null,previous,selected,
        original:before.part[field],applied:after.part[field],originalRules:before.part[rulesField] || []}})
    replace(after)
    lastApplied = entry.id
  }
  async function undo() {
    const state = ledger.value?.undo
    if (!state) throw new Error('没有可撤销的'+label+'校准')
    const {id,active,prior,original,applied,originalRules,previous,selected} = state
    const [last,...older] = history.value
    const p = quote.value.part
    const unchanged = same(settings.value,selected)
    let next
    if (same(find(p[rulesField],id),active)) {
      if (lastApplied===last.id && same(p[field],applied)) next = await reprice(original,originalRules)
      else next = await reprice(unchanged && same(p[field],selected) ? previous : p[field],
        restore(p[rulesField],id,prior))
    }
    persist({enabled:enabled(),settings:unchanged ? previous : settings.value,
      rules:restore(rules.value,id,prior),history:[{...last,undone:true},...older]})
    lastApplied = null
    if (next) replace(next)
  }
  return {catalog,settings,rules,history,canUndo,canRefresh,pin,attach,configure,apply,undo,refresh}
}
