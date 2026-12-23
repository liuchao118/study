import { computed } from 'vue'
import { api } from '../../api'
import { useCostHistory } from './useCostLedger'

const same = (a,b) => JSON.stringify(a) === JSON.stringify(b)
const key = r => [r.material,r.toolType,r.diameterMm].join('/')
const scope = p => [p.material,...[p.length,p.width,p.height].map(Number)].join('/')
const find = (rows,id) => rows?.find(r=>key(r)===id)
function replaceRow(rows,id,item) {
  const next = (rows || []).filter(r=>key(r)!==id)
  if (item) next.push(item)
  return next
}

export function useWearPricing({quote,ready,saved,material}) {
  const {ledger,rules,history,canUndo,persist,check} = useCostHistory({quote,ready},'xisuan.wear.v1','刀具')
  const latest = p => rules.value.filter(r=>r.material===p.material)
  const canRefresh = computed(()=>{
    const p = quote.value?.part
    return !!p && (!!p.wearOverrides?.length || !same(p.wearRules,latest(p)))
  })
  let pinned
  let lastApplied
  function pin(part,reset=true) {
    if (reset) lastApplied = null
    pinned = part ? {scope:scope(part),rules:part.wearRules,overrides:part.wearOverrides} : null
  }
  function attach(payload,enabled) {
    if (pinned && pinned.scope!==scope(payload)) pin(null)
    if (pinned) {
      if (pinned.rules) payload.wearRules = pinned.rules
      if (pinned.overrides) payload.wearOverrides = pinned.overrides
    } else if (enabled) payload.wearRules = latest(payload)
  }
  function replace(next) {
    pin(next.part,false)
    quote.value = next
    saved.value = false
  }
  async function reprice(before,wearRules,overrides) {
    const payload = {...before.part,wearRules,toolpath:before.toolpath}
    if (overrides?.length) payload.wearOverrides = overrides
    else delete payload.wearOverrides
    const next = await api('quote',payload)
    check(before)
    return next
  }
  async function refresh() {
    const q = quote.value
    replace(await reprice(q,latest(q.part)))
    lastApplied = null
  }
  async function adjust(group,{lifeMin,unitPrice}) {
    const before = quote.value
    const {material,toolType,diameterMm} = group
    const overrides = replaceRow(before.part.wearOverrides,key(group),{material,toolType,diameterMm,lifeMin,unitPrice})
    replace(await reprice(before,before.part.wearRules,overrides))
  }
  function apply(result) {
    const {beforeQuote:before,quote:after,measurement} = result
    check(before)
    const id = key(measurement)
    const entry = {id:Date.now(),materialName:material.value.name,name:before.part.name,quantity:before.part.quantity,
      measurement,oldWear:before.cost.wear,newWear:after.cost.wear,oldTotal:before.cost.total,newTotal:after.cost.total}
    persist({rules:result.rules,history:[entry,...history.value].slice(0,20),
      undo:{id,scope:scope(before.part),active:find(after.part.wearRules,id),prior:find(rules.value,id) || null,
        snapshot:find(before.part.wearRules,id) || null,manual:find(before.part.wearOverrides,id) || null}})
    lastApplied = entry.id
    replace(after)
  }
  async function undo() {
    const state = ledger.value?.undo
    if (!state) throw new Error('没有可撤销的刀具校准')
    const {id,active,prior,snapshot,manual} = state
    const [last,...older] = history.value
    const q = quote.value
    const p = q.part
    let next
    if (same(find(p.wearRules,id),active)) {
      // 同尺寸的新单也能使用累计记录，但撤销时不能把上一单的手填价带进来。
      const original = lastApplied===last.id && state.scope===scope(p)
      const overrides = original && manual && !find(p.wearOverrides,id)
        ? replaceRow(p.wearOverrides,id,manual) : p.wearOverrides
      next = await reprice(q,replaceRow(p.wearRules,id,original ? snapshot : prior),overrides)
    }
    persist({rules:replaceRow(rules.value,id,prior),history:[{...last,undone:true},...older]})
    lastApplied = null
    if (next) replace(next)
  }
  return {rules,history,canUndo,canRefresh,apply,undo,refresh,adjust,pin,attach}
}
