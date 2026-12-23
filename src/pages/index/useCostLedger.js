import { computed, shallowRef } from 'vue'
import { api } from '../../api'

const same = (a,b) => JSON.stringify(a) === JSON.stringify(b)

// 各成本项分别保存。预览不写本机数据，应用和撤销前核对当前报价与记录。
export function useCostHistory({quote,ready},storage,label) {
  const ledger = shallowRef(uni.getStorageSync(storage) || null)
  const rules = computed(() => ledger.value?.rules || [])
  const history = computed(() => ledger.value?.history || [])
  const canUndo = computed(() => !!ledger.value?.undo)
  function persist(data) {
    if (!same(ledger.value,uni.getStorageSync(storage) || null)) throw new Error('本机'+label+'记录已变更，请刷新后重试')
    try { uni.setStorageSync(storage,JSON.parse(JSON.stringify(data))) }
    catch { throw new Error('无法保存'+label+'记录，请检查设备存储空间。原报价已保留') }
    ledger.value = data
  }
  function check(before) {
    if (!ready.value || !same(quote.value.part,before.part) || !same(quote.value.toolpath,before.toolpath) ||
        !same(quote.value.cost,before.cost)) throw new Error('当前报价已变更，请重新核对'+label+'数据')
  }
  return {ledger,rules,history,canUndo,persist,check}
}

export function useCostLedger({quote,ready,saved}, {
  storage,label,field,key,scope,entryFields,overrideKeys=[],rateKeys=[]
}) {
  const {ledger,rules,history,canUndo,persist,check} = useCostHistory({quote,ready},storage,label)
  const currentRule = q => rules.value.find(row=>key(row)===key(q.part,q.stock))
  const canRefresh = computed(() => {
    const q = quote.value
    return !!q && (!same(currentRule(q),q.part[field]) || rateKeys.some(k=>q.part[k]!==undefined))
  })
  function overrides(p) {
    const values = {}
    for (const k of overrideKeys) if (p[k]!==undefined) values[k]=p[k]
    return values
  }
  let pinned = null
  function pin(part) {
    pinned = part ? {scope:scope(part),rule:part[field],values:overrides(part)} : null
  }
  function attach(payload, auto=true) {
    if (pinned && pinned.scope!==scope(payload)) pinned = null
    if (pinned) {
      Object.assign(payload,pinned.values)
      if (pinned.rule) payload[field] = pinned.rule
    } else if (auto && rules.value.length) payload[field+'s'] = rules.value
  }
  function replace(next) {
    pin(next.part)
    quote.value = next
    saved.value = false
  }
  function apply(result) {
    const {beforeQuote:before,quote:after,measurement} = result
    check(before)
    const active = after.part[field]
    const prior = currentRule(before)
    const entry = {id:Date.now(),name:before.part.name,measurement,quantity:before.part.quantity,
      oldTotal:before.cost.total,newTotal:after.cost.total,...entryFields(before,after)}
    persist({rules:result.rules,history:[entry,...history.value].slice(0,20),
      undo:{active,prior:prior || null,previousQuoteRule:before.part[field] || null,
        scope:scope(before.part),previous:overrides(before.part),applied:overrides(after.part)}})
    replace(after)
  }
  async function reprice(before,selected,values) {
    const part = {...before.part}
    delete part[field]
    for (const k of overrideKeys) delete part[k]
    if (selected) part[field] = selected
    const next = await api('quote',{...part,...values,toolpath:before.toolpath})
    check(before)
    return next
  }
  async function undo() {
    const state = ledger.value?.undo
    if (!state) throw new Error('没有可撤销的'+label+'校准')
    const {active,prior,previousQuoteRule} = state
    const remaining = rules.value.filter(r=>key(r)!==key(active))
    if (prior) remaining.push(prior)
    const [latest,...older] = history.value
    const before = quote.value
    let next
    if (same(before.part[field],active)) {
      const original = (!state.scope || state.scope===scope(before.part)) && same(state.applied || {},overrides(before.part))
      next = await reprice(before,original ? previousQuoteRule : prior,original ? state.previous : overrides(before.part))
    }
    persist({rules:remaining,history:[{...latest,undone:true},...older]})
    if (next) replace(next)
  }
  async function refresh() {
    const before = quote.value
    const values = overrides(before.part)
    for (const k of rateKeys) delete values[k]
    replace(await reprice(before,currentRule(before),values))
  }
  async function adjust(values) {
    const before = quote.value
    replace(await reprice(before,before.part[field],values))
  }
  return { rules, history, canUndo, canRefresh, apply, undo, refresh, pin, attach, adjust }
}
