import { computed } from 'vue'
import { api } from '../../api'
import { useCostHistory } from './useCostLedger'

const same = (a,b) => JSON.stringify(a)===JSON.stringify(b)
const key = row => [row.method,row.kind,row.band || ''].join('/')
const find = (rows,id) => rows?.find(row=>key(row)===id)

export function useLogisticsPricing({catalog,quote,ready,saved}) {
  const {ledger,rules,history,canUndo,persist,check} = useCostHistory({quote,ready},'xisuan.logistics.v1','包装运输')
  const settings = computed(()=>ledger.value?.settings || catalog.value.logistics.defaults)
  const enabled = () => ledger.value?.enabled!==false
  const band = km => km>0 ? catalog.value.logistics.bands.find(b=>km<=b.maxKm)?.id : undefined
  function relevant(plan) {
    const rows = rules.value.filter(r=>r.method===plan.method)
    return [rows.find(r=>r.kind==='packaging'),rows.find(r=>r.kind==='freight' && r.band===band(plan.distanceKm))].filter(Boolean)
  }
  const canRefresh = computed(()=>{
    const p = quote.value?.part
    return !!p?.logistics && !same(p.logisticsRules || [],relevant(p.logistics))
  })
  let pinned, lastApplied
  function pin(part) {
    lastApplied = null
    pinned = part ? {plan:part.logistics,rules:part.logisticsRules || []} : null
  }
  function attach(payload) {
    const plan = pinned ? pinned.plan : enabled() && settings.value
    if (!plan) return
    payload.logistics = plan
    payload.logisticsRules = pinned ? pinned.rules : relevant(plan)
  }
  function replace(next) {
    pin(next.part)
    quote.value = next
    saved.value = false
  }
  async function reprice(plan,rows=rules.value) {
    const before = quote.value
    const {logistics,logisticsRules,...base} = before.part
    const selection = plan ? {logistics:plan,logisticsRules:rows} : {}
    const next = await api('quote',{...base,...selection,toolpath:before.toolpath})
    check(before)
    return next
  }
  async function configure(plan) {
    const next = await reprice(plan)
    persist({...ledger.value,enabled:!!plan,settings:next.part.logistics || settings.value})
    replace(next)
  }
  async function refresh() {
    replace(await reprice(quote.value.part.logistics))
  }
  function apply({beforeQuote:before,quote:after,measurement,rules:updated}) {
    check(before)
    const entry = {id:Date.now(),name:before.part.name,quantity:before.part.quantity,measurement,
      oldPackaging:before.cost.packaging,newPackaging:after.cost.packaging,
      oldFreight:before.cost.freight,newFreight:after.cost.freight,
      oldTotal:before.cost.total,newTotal:after.cost.total}
    const previous = settings.value
    const original = before.part.logistics
    const selected = measurement.actualFreight!==undefined && same(original,previous) ? after.part.logistics : previous
    // 只记录有账单的项目，避免撤销时覆盖另一张账单或新订单上的设置。
    const changes = updated.filter(row=>!same(row,find(rules.value,key(row)))).map(row=>({
      active:row,prior:find(rules.value,key(row)) || null,original:find(before.part.logisticsRules,key(row)) || null
    }))
    persist({enabled:enabled(),settings:selected,rules:updated,history:[entry,...history.value].slice(0,20),
      undo:{changes,previous,selected,original,applied:after.part.logistics}})
    replace(after)
    lastApplied = entry.id
  }
  async function undo() {
    const state = ledger.value?.undo
    if (!state) throw new Error('没有可撤销的包装运输校准')
    const {changes,previous,selected,original,applied} = state
    const [last,...older] = history.value
    const p = quote.value.part
    const unchanged = same(settings.value,selected)
    const originalOrder = lastApplied===last.id && same(p.logistics,applied)
    const restore = (rows,field) => rows.flatMap(row=>{
      const change = changes.find(c=>same(c.active,row))
      return change ? (change[field] ? [change[field]] : []) : [row]
    })
    let next
    const current = p.logisticsRules || []
    if (changes.some(c=>same(find(current,key(c.active)),c.active))) {
      const plan = originalOrder ? original : unchanged && same(p.logistics,selected) ? previous : p.logistics
      next = await reprice(plan,restore(current,originalOrder ? 'original' : 'prior'))
    }
    persist({enabled:enabled(),settings:unchanged ? previous : settings.value,rules:restore(rules.value,'prior'),
      history:[{...last,undone:true},...older]})
    lastApplied=null
    if (next) replace(next)
  }
  return {catalog,settings,rules,history,canUndo,canRefresh,pin,attach,configure,apply,undo,refresh}
}
