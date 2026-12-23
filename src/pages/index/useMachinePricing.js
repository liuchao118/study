import { computed } from 'vue'
import { api } from '../../api'

const same = (a,b) => JSON.stringify(a) === JSON.stringify(b)
const fields = ['machineType','machineBudget','machineMode','machineRule','ratePerHour']
const snapshot = part => Object.fromEntries(fields.filter(k=>part[k]!==undefined).map(k=>[k,part[k]]))

// 与费率设置共用一次本地写入，避免手填费率和自动校准分开保存后相互覆盖。
export function useMachinePricing({catalog,rates,writeRates,quote,ready,saved}) {
  const machines = computed(()=>catalog.value?.machines || [])
  const data = computed(()=>rates.value.machine || {})
  const rules = computed(()=>data.value.rules || [])
  const history = computed(()=>data.value.history || [])
  const canUndo = computed(()=>!!data.value.undo)
  const selected = () => data.value.selected || machines.value[0].id
  const ruleFor = id => rules.value.find(r=>r.machineType===id)
  function profile(id) {
    const machine = machines.value.find(m=>m.id===id)
    const local = data.value.profiles?.[id]
    // 升级时保留旧版费率设置中的固定报价。
    const manual = local?.manual ?? (id===machines.value[0].id ? rates.value.ratePerHour : undefined)
    const mode = local?.mode || (manual!=null ? 'manual' : 'auto')
    const budget = local?.budget || machine.budget
    const rule = ruleFor(id)
    const cost = budget.depreciation+budget.labor+budget.electricity+budget.maintenance
    const ratePerHour = mode==='manual' ? Number(manual) : mode==='auto' && rule
      ? rule.actualCost/rule.effectiveHours : cost/budget.effectiveHours
    return {budget,mode,ratePerHour,samples:rule?.samples || 0}
  }
  function settings(id=selected()) {
    const {budget,mode,ratePerHour} = profile(id)
    return {machineType:id,machineBudget:budget,machineMode:mode,
      ...(mode==='manual' ? {ratePerHour} : {}),machineRules:rules.value}
  }
  let pinned, appliedHere
  function pin(part) {
    pinned = part ? snapshot(part) : null
    appliedHere = null
  }
  function attach(payload) {
    delete payload.ratePerHour
    Object.assign(payload,pinned || settings())
  }
  function currentRate() {
    return quote.value?.part.ratePerHour ?? pinned?.ratePerHour ?? Number(profile(selected()).ratePerHour.toFixed(6))
  }
  const canRefresh = computed(()=>{
    const part = quote.value?.part
    if (!part?.machineType) return false
    const {mode,budget,ratePerHour} = profile(part.machineType)
    return !same(part.machineRule,ruleFor(part.machineType)) || part.machineMode!==mode ||
      !same(part.machineBudget,budget) || (mode==='manual' && part.ratePerHour!==ratePerHour)
  })
  function withProfile(id,fields) {
    return {...data.value,selected:id,profiles:{...data.value.profiles,[id]:fields}}
  }
  function manualConfig(value,reset) {
    const id = reset ? machines.value[0].id : quote.value?.part.machineType || selected()
    return withProfile(id,reset ? {mode:'budget',budget:machines.value[0].budget} :
      {mode:'manual',manual:value,budget:profile(id).budget})
  }
  function persist(next) {
    writeRates({...rates.value,machine:next})
  }
  function check(before) {
    if (!ready.value || !same(quote.value.part,before.part) || !same(quote.value.toolpath,before.toolpath) ||
        !same(quote.value.cost,before.cost)) throw new Error('当前报价已变更，请重新核对机时费率')
  }
  function replace(next) {
    pin(next.part)
    quote.value = next
    saved.value = false
  }
  async function reprice(config) {
    const before = quote.value
    const part = {...before.part}
    for (const k of fields) delete part[k]
    const next = await api('quote',{...part,...config,toolpath:before.toolpath})
    check(before)
    return next
  }
  async function configure(machineType,budget,mode) {
    const next = await reprice({machineType,machineBudget:budget,machineMode:mode,machineRules:rules.value})
    persist(withProfile(machineType,{budget:next.part.machineBudget,mode}))
    replace(next)
  }
  async function refresh() {
    const id = quote.value.part.machineType
    replace(await reprice(settings(id)))
  }
  function apply(result) {
    const {beforeQuote:before,quote:after,measurement} = result
    check(before)
    const id = measurement.machineType
    const entry = {id:Date.now(),name:before.part.name,quantity:before.part.quantity,measurement,
      oldRate:before.part.ratePerHour,newRate:after.part.ratePerHour,
      oldMachining:before.cost.machining,newMachining:after.cost.machining,
      oldTotal:before.cost.total,newTotal:after.cost.total}
    const next = withProfile(id,{mode:'auto',budget:profile(id).budget})
    // 保存本期涉及的机型和费率快照，撤销时保留之后的材料、刀具与外协调整。
    persist({...next,rules:result.rules,history:[entry,...history.value].slice(0,20),
      undo:{id,prior:ruleFor(id) || null,active:after.part.machineRule,before:snapshot(before.part),defaults:snapshot(settings(id)),
        previous:data.value.profiles?.[id] || null,profile:next.profiles[id],selected:selected()}})
    replace(after)
    appliedHere = entry.id
  }
  async function undo() {
    const state = data.value.undo
    if (!state) throw new Error('没有可撤销的机时费率校准')
    const {id,prior,active} = state
    const remaining = rules.value.filter(r=>r.machineType!==id)
    if (prior) remaining.push(prior)
    const profiles = {...data.value.profiles}
    const unchanged = same(profiles[id],state.profile)
    if (unchanged) {
      if (state.previous) profiles[id]=state.previous
      else delete profiles[id]
    }
    const p = quote.value.part
    const [last,...older] = history.value
    let next
    if (same(p.machineRule,active)) {
      // 历史单的手填价只恢复到原单。重新打开的新单应恢复该机型上一次的本机设置。
      const restore = unchanged && p.machineMode==='auto'
      const config = restore && appliedHere===last.id ? state.before :
        {...(restore ? state.defaults : snapshot(p)),machineRule:prior || undefined}
      next = await reprice(config)
    }
    persist({selected:unchanged && selected()===id ? state.selected : selected(),profiles,rules:remaining,
      history:[{...last,undone:true},...older]})
    if (next) replace(next)
  }
  return {machines,profile,rules,history,canUndo,canRefresh,pin,attach,configure,currentRate,manualConfig,
    apply,undo,refresh}
}
