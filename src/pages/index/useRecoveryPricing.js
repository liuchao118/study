import { computed } from 'vue'
import { api } from '../../api'
import { useCostHistory } from './useCostLedger'

const same = (a,b) => JSON.stringify(a)===JSON.stringify(b)

export function useRecoveryPricing({catalog,quote,ready,saved}) {
  const {ledger,rules,history,canUndo,persist,check} = useCostHistory({quote,ready},'xisuan.recovery.v1','废料回收')
  const planFor = id => ledger.value?.plans?.[id] ||
    {...catalog.value.recovery.defaults,...catalog.value.recovery.byMaterial[id]}
  const settings = computed(()=>planFor(quote.value?.part.material))
  const find = id => rules.value.find(r=>r.material===id)
  const canRefresh = computed(()=>{
    const p = quote.value?.part
    return !!p?.recovery && !same(find(p.material),p.recoveryRule)
  })
  let pinned, lastApplied
  function pin(part) {
    pinned = part && {material:part.material,plan:part.recovery,rule:part.recoveryRule}
    lastApplied = null
  }
  function attach(payload) {
    const id = payload.material
    if (!id) return
    if (pinned && pinned.material!==id) pin(null)
    const plan = pinned ? pinned.plan : ledger.value?.enabled!==false && planFor(id)
    if (!plan) return
    payload.recovery = plan
    const rule = pinned ? pinned.rule : find(id)
    if (rule) payload.recoveryRule = rule
  }
  function replace(next) {
    pin(next.part)
    quote.value = next
    saved.value = false
  }
  async function reprice(plan,rule) {
    const before = quote.value
    const {recovery,recoveryRule,...base} = before.part
    const selection = plan ? {recovery:plan} : {}
    if (plan && rule) selection.recoveryRule = rule
    const next = await api('quote',{...base,...selection,toolpath:before.toolpath})
    check(before)
    return next
  }
  const plansWith = (id,plan)=>({...ledger.value?.plans,[id]:plan})
  async function configure(plan) {
    const id = quote.value.part.material
    const next = await reprice(plan,find(id))
    const plans = plan ? plansWith(id,next.part.recovery) : ledger.value?.plans
    persist({...ledger.value,enabled:!!plan,plans})
    replace(next)
  }
  async function refresh() {
    const p = quote.value.part
    replace(await reprice(p.recovery,find(p.material)))
  }
  function apply({beforeQuote:before,quote:after,measurement,rules:updated}) {
    check(before)
    const entry = {id:Date.now(),name:before.part.name,quantity:before.part.quantity,measurement,
      oldCredit:before.cost.recovery,newCredit:after.cost.recovery,
      oldMaterial:before.cost.material,newMaterial:after.cost.material,
      oldTotal:before.cost.total,newTotal:after.cost.total}
    const {material,recoveryRule:active,recovery:selected} = after.part
    const previous = settings.value
    // 从历史报价录入实绩时，不用旧单的预算覆盖当前材料的预算。
    const automatic = {...previous,mode:'auto'}
    persist({...ledger.value,plans:plansWith(material,automatic),rules:updated,
      history:[entry,...history.value].slice(0,20),undo:{active,prior:find(material) || null,previous,automatic,
        selected,original:before.part.recovery,snapshot:before.part.recoveryRule || null}})
    replace(after)
    lastApplied = entry.id
  }
  async function undo() {
    const state = ledger.value?.undo
    if (!state) throw new Error('没有可撤销的回收记录')
    const {active,prior,previous,automatic,selected,original,snapshot} = state
    const id = active.material
    const [last,...older] = history.value
    const remaining = rules.value.filter(row=>row.material!==id)
    if (prior) remaining.push(prior)
    const p = quote.value.part
    const restorePlan = same(planFor(id),automatic)
    let next
    if (same(p.recoveryRule,active)) {
      const originalOrder = lastApplied===last.id && same(p.recovery,selected)
      const plan = originalOrder ? original : restorePlan && same(p.recovery,automatic) ? previous : p.recovery
      next = await reprice(plan,originalOrder ? snapshot : prior)
    }
    persist({enabled:ledger.value.enabled!==false,plans:restorePlan ? plansWith(id,previous) : ledger.value.plans,
      rules:remaining,history:[{...last,undone:true},...older]})
    lastApplied = null
    if (next) replace(next)
  }
  return {settings,rules,history,canUndo,canRefresh,pin,attach,configure,apply,undo,refresh}
}
