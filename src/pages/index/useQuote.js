import { computed, ref, shallowRef, watch, onUnmounted } from 'vue'
import { api } from '../../api'
import { customerText, labels } from '../../format'
import { useMaterialPricing } from './useMaterialPricing'
import { useFinishPricing } from './useFinishPricing'
import { useWearPricing } from './useWearPricing'
import { useFixturePricing } from './useFixturePricing'
import { useRecoveryPricing } from './useRecoveryPricing'
import { useDefectPricing } from './useDefectPricing'
import { useLogisticsPricing } from './useLogisticsPricing'
import { useInspectionPricing } from './useInspectionPricing'
import { useMachinePricing } from './useMachinePricing'

const RATES = 'xisuan.rates.v1'
const HISTORY = 'xisuan.history.v1'
const LIBRARY = 'xisuan.process-library.v1'

export function toast(title) {
  uni.showToast({ title, icon: 'none', duration: 1800 })
}

function store(key, value) {
  try {
    uni.setStorageSync(key, JSON.parse(JSON.stringify(value)))
    return true
  } catch {
    toast('写入失败，请检查设备存储空间')
    return false
  }
}

export function useQuote() {
  const catalog = ref(null)
  const aiEnabled = ref(false)
  const form = ref({})
  const sample = ref({})
  const rates = ref(uni.getStorageSync(RATES) || { prices: {} })
  // 规则、实测记录和一次撤销快照同时落盘。旧版仅含 rules 的本机配置仍然有效。
  const processData = shallowRef(uni.getStorageSync(LIBRARY) || null)
  const library = computed(() => {
    const data = processData.value
    if (!data?.rules) return null
    return { rules:data.rules, ...(data.overheads?.length ? { overheads:data.overheads } : {}),
      ...(data.programming?.length ? { programming:data.programming } : {}) }
  })
  const calibrations = computed(() => processData.value?.history || [])
  const canUndo = computed(() => !!processData.value?.undo)
  const edit = ref({})
  const rateError = ref('')
  // 待编程数据只含零件和毛坯。成本校准、保存和复制只读取已按刀路核算的报价。
  const prepared = ref(null)
  const quote = ref(null)
  const job = computed(() => quote.value || prepared.value)
  const program = ref(null)
  const error = ref('')
  const pending = ref(false)
  const records = ref(uni.getStorageSync(HISTORY) || [])
  const saved = ref(false)
  const material = computed(() => catalog.value?.materials.find(m => m.id === form.value.material))
  const finishes = computed(() => (catalog.value?.finishes || []).filter(f => !f.materials || f.materials.includes(form.value.material)))
  const finish = computed(() => finishes.value.find(f => f.id === form.value.finish))
  const isSample = computed(() => Object.keys(sample.value).every(k => String(form.value[k]) === String(sample.value[k])))
  const canProgram = computed(() => !!job.value && !pending.value && !error.value)
  const ready = computed(() => canProgram.value && !!quote.value?.toolpath?.operations?.length)
  const materialPricing = useMaterialPricing({quote,ready,saved,material})
  const finishPricing = useFinishPricing({quote,ready,saved,material,finish,catalog})
  const wearPricing = useWearPricing({quote,ready,saved,material})
  const fixturePricing = useFixturePricing({catalog,quote,ready,saved})
  const recoveryPricing = useRecoveryPricing({catalog,quote,ready,saved})
  const defectPricing = useDefectPricing({catalog,quote,ready,saved})
  const logisticsPricing = useLogisticsPricing({catalog,quote,ready,saved})
  const inspectionPricing = useInspectionPricing({catalog,quote,ready,saved})
  const machinePricing = useMachinePricing({catalog,rates,writeRates,quote,ready,saved})
  const separateWear = () => rates.value.separateWear!==false
  const automatic = id => rates.value.manual?.[id] !== true

  let revision = 0
  let timer
  function compatible(spec) {
    return spec && Object.entries(spec).every(([key, value]) => {
      const actual = form.value[key]
      return typeof value === 'number'
        ? actual !== '' && Number(actual) === value
        : actual === value
    })
  }

  // 一次编程请求已包含后端算好的报价。费用或数量变化时只复用单件刀路。
  function applyProgram(draft, priced) {
    const spec = priced?.toolpath?.spec || draft.toolpath?.spec || draft.spec
    if (pending.value || (spec && !compatible(spec))) throw new Error('参数已变更，请重新生成工序')
    if (priced && !priced.toolpath?.operations?.length) throw new Error('请补齐刀路后重新核算')
    if (priced) {
      revision++
      clearTimeout(timer)
      prepared.value = null
      quote.value = priced
      saved.value = false
      error.value = ''
    }
    program.value = { ...draft, toolpath: priced?.toolpath }
  }
  function clearProgram() {
    const refresh = !!program.value?.toolpath
    program.value = null
    if (refresh) recalculate()
  }
  function persistProcess(next) {
    if (JSON.stringify(uni.getStorageSync(LIBRARY) || null) !== JSON.stringify(processData.value)) {
      throw new Error('本机参数库已在其他窗口变更，请刷新后重试')
    }
    try {
      if (next) uni.setStorageSync(LIBRARY, JSON.parse(JSON.stringify(next)))
      else uni.removeStorageSync(LIBRARY)
    } catch { throw new Error('写入失败，请检查设备存储空间。原参数库和报价已保留') }
    processData.value = next
  }
  function saveLibrary(next) {
    const history = calibrations.value
    persistProcess(history.length ? { ...next, history } : next)
    return true
  }
  function applyCalibration(result, input) {
    const { beforeQuote, quote:after, library:updated, groups, beforeRevision, revision } = result
    const current = quote.value
    if (!ready.value || !current.toolpath || !compatible(after.toolpath.spec) ||
        JSON.stringify(current.part) !== JSON.stringify(beforeQuote.part) ||
        JSON.stringify(current.toolpath) !== JSON.stringify(beforeQuote.toolpath)) {
      throw new Error('当前报价已变更，请重新预览校准')
    }
    const { name, material, quantity } = current.part
    const entry = {
      id:Date.now(), name, material, quantity, beforeRevision, revision, groups,
      split:true, auxiliary:result.auxiliary,
      ...(result.programming ? {programming:result.programming} : {}),
      oldTotal:current.cost.total, newTotal:after.cost.total,
      oldMin:current.time.totalMin, newMin:after.time.totalMin,
      pieces:input.pieces, basis:input.basis,
      measurements:input.measurements.map(m => {
        const row = current.toolpath.operations[m.index]
        return { ...m, estimatedMin:row.cutMin * input.pieces, title:row.title }
      })
    }
    const undo = { ...library.value, beforeQuote, afterPath:after.toolpath }
    persistProcess({ ...updated, history:[entry,...calibrations.value].slice(0,20), undo })
    applyProgram({ ...program.value, calibrated:true }, after)
  }
  function undoCalibration() {
    const undo = processData.value?.undo
    if (!undo) throw new Error('当前参数库已更改，无法撤销')
    const [recent,...older] = calibrations.value
    const restoreQuote = ready.value && compatible(undo.beforeQuote.toolpath.spec) &&
      JSON.stringify(quote.value.part) === JSON.stringify(undo.beforeQuote.part) &&
      JSON.stringify(quote.value.toolpath) === JSON.stringify(undo.afterPath)
    const { beforeQuote, afterPath, ...prior } = undo
    persistProcess({ ...prior, history:[{...recent,undone:true},...older] })
    if (restoreQuote) applyProgram({ ...program.value, calibrated:true }, undo.beforeQuote)
    return restoreQuote
  }
  // 已有刀路随报价保存，只有明确要求重新匹配时才切换参数库。
  async function rematchLibrary() {
    if (!ready.value || !quote.value.toolpath) throw new Error('请先启用刀路报价')
    const { part, toolpath } = quote.value
    const payload = { part, toolpath }
    if (library.value) payload.library = library.value
    const updated = await api('rematch', payload)
    applyProgram({ ...program.value, calibrated:true }, updated)
  }
  function recalculate() {
    const current = ++revision
    clearTimeout(timer)
    error.value = ''
    saved.value = false
    pending.value = true
    prepared.value = null
    const toolpath = program.value?.toolpath
    if (!toolpath) quote.value = null
    timer = setTimeout(async () => {
      try {
        const payload = { ...form.value }
        materialPricing.attach(payload,automatic(payload.material))
        finishPricing.attach(payload)
        wearPricing.attach(payload,separateWear())
        machinePricing.attach(payload)
        inspectionPricing.attach(payload)
        logisticsPricing.attach(payload)
        defectPricing.attach(payload)
        recoveryPricing.attach(payload)
        fixturePricing.attach(payload)
        if (toolpath) payload.toolpath = toolpath
        const data = await api(toolpath ? 'quote' : 'part', payload)
        if (revision !== current) return
        if (toolpath) quote.value = data
        else prepared.value = data
      } catch (err) {
        if (revision === current) {
          quote.value = null
          error.value = err.message
        }
      } finally {
        if (revision === current) pending.value = false
      }
    }, 230)
  }
  watch(form, () => {
    const draft = program.value
    if (draft && !compatible(draft.toolpath?.spec || draft.spec)) {
      if (draft.toolpath) toast('加工参数已变，请重新编程或导入 CAM')
      program.value = null
    }
    recalculate()
  }, { deep: true })
  onUnmounted(() => { clearTimeout(timer); revision++ })

  function priceFor(id) {
    return rates.value.prices[id] ?? catalog.value.materials.find(m => m.id === id)?.pricePerKg
  }
  function load(fields, toolpath, historical = false) {
    program.value = toolpath ? { source: 'saved', toolpath } : null
    const { ratePerHour, markupPct, allowance } = { ...catalog.value.defaults, ...rates.value }
    const {materialRule,finishRule,finishAreaDm2,finishPricePerDm2,finishMinimum,wearRules,wearOverrides,
      machineType,machineBudget,machineMode,machineRule,inspection,inspectionRules,logistics,logisticsRules,defect,defectRules,recovery,recoveryRule,fixture,fixtureRules,...base} = fields
    materialPricing.pin(historical ? fields : null)
    finishPricing.pin(historical ? fields : null)
    wearPricing.pin(historical ? fields : null)
    machinePricing.pin(historical ? fields : null)
    inspectionPricing.pin(historical ? fields : null)
    logisticsPricing.pin(historical ? fields : null)
    defectPricing.pin(historical ? fields : null)
    recoveryPricing.pin(historical ? fields : null)
    fixturePricing.pin(historical ? fields : null)
    const lossPct = historical ? 0 : rates.value.losses?.[fields.material] ?? 0
    form.value = { ratePerHour, markupPct, allowance, pricePerKg: priceFor(fields.material),lossPct,...base }
  }
  function newPart(fields = {}) {
    load({
      name: '', length: '', width: '', height: '', quantity: 1,
      holes: 0, setups: 2, removalPct: '', material: '', precision: 'standard', finish: 'none', ...fields
    })
  }
  async function connect() {
    error.value = ''
    try {
      const config = await api('config')
      catalog.value = config.catalog
      aiEnabled.value = config.aiEnabled
      sample.value = config.sample
      load(config.sample)
    } catch (err) { error.value = err.message }
  }
  function selectMaterial(item) {
    const p = form.value
    if (p.material === item.id) return
    p.material = item.id
    p.pricePerKg = priceFor(item.id)
    p.lossPct = rates.value.losses?.[item.id] ?? 0
    if (!finish.value) p.finish = 'none'
  }
  function beginRates(defaults = false) {
    const { markupPct, allowance } = defaults ? catalog.value.defaults : form.value
    const ratePerHour = defaults ? catalog.value.defaults.ratePerHour : machinePricing.currentRate()
    edit.value = { ratePerHour, markupPct, allowance, resetMachine:defaults,
      wear:defaults || (quote.value ? !!quote.value.wearCost : separateWear()) }
    if (material.value) {
      edit.value.pricePerKg = defaults ? material.value.pricePerKg : form.value.pricePerKg
      edit.value.lossPct = defaults ? 0 : form.value.lossPct
      edit.value.auto = defaults || automatic(form.value.material)
    }
    rateError.value = ''
  }
  function writeRates(config) {
    if (JSON.stringify(uni.getStorageSync(RATES) || {prices:{}})!==JSON.stringify(rates.value)) {
      throw new Error('本机费率已变更，请刷新后重试')
    }
    if (!store(RATES,config)) throw new Error('无法保存费率，请检查本机存储空间')
    rates.value = config
  }
  function saveRates() {
    const {auto,wear,resetMachine,...next} = edit.value
    for (const [key, val] of Object.entries(next)) {
      const { min, max } = key === 'lossPct' ? {min:0,max:100} : catalog.value.limits[key]
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(String(val)) || Number(val) < min || Number(val) > max) {
        rateError.value = labels[key] + '应在 ' + min + ' 到 ' + max + ' 之间'
        return false
      }
      if (key === 'lossPct' && Number(Number(val).toFixed(4)) !== Number(val)) {
        rateError.value = '采购损耗率最多保留四位小数'
        return false
      }
      next[key] = Number(val)
    }
    const { pricePerKg, lossPct, ratePerHour, ...shared } = next
    const prices = { ...rates.value.prices }
    const losses = {...rates.value.losses}
    const manual = {...rates.value.manual}
    const id = form.value.material
    const changeMaterial = pricePerKg !== form.value.pricePerKg || lossPct !== form.value.lossPct || auto !== automatic(id)
    if (pricePerKg != null) {
      prices[id] = pricePerKg
      losses[id] = lossPct
      manual[id] = !auto
    }
    const changeWear = wear !== (quote.value ? !!quote.value.wearCost : separateWear())
    const config = { ...rates.value, ...shared, prices, losses, manual, separateWear:changeWear ? wear : separateWear() }
    const changeMachine = resetMachine || ratePerHour!==machinePricing.currentRate()
    if (changeMachine) config.machine = machinePricing.manualConfig(ratePerHour,resetMachine && ratePerHour===catalog.value.defaults.ratePerHour)
    try { writeRates(config) } catch (e) { rateError.value=e.message; return false }
    if (changeMachine) machinePricing.pin(null)
    if (changeMaterial) materialPricing.pin(null)
    if (changeWear) wearPricing.pin(null)
    Object.assign(form.value, next)
    if (changeMaterial || changeWear || changeMachine) recalculate()
    return true
  }

  function saveQuote() {
    if (!ready.value || saved.value) return
    const next = [{ id: Date.now(), quote: quote.value }, ...records.value].slice(0, 30)
    if (store(HISTORY, next)) {
      records.value = next
      saved.value = true
      toast('已存入报价记录')
    }
  }
  function removeRecord(id) {
    uni.showModal({
      title: '删除这份报价？', content: '报价记录只保存在本机，删除后无法恢复。',
      confirmText: '删除', confirmColor: '#d33e4e',
      success: result => {
        if (!result.confirm) return
        const next = records.value.filter(r => r.id !== id)
        if (store(HISTORY, next)) {
          records.value = next
          saved.value = false
        }
      }
    })
  }
  function copyQuote(q = quote.value) {
    if (!q?.toolpath?.operations?.length || (q === quote.value && !ready.value)) return
    uni.setClipboardData({ data: customerText(q, catalog.value), fail: () => toast('复制失败，请检查剪贴板权限') })
  }
  return {
    catalog, aiEnabled, form, sample, isSample, material, finishes, finish, job, canProgram, quote, ready,
    program, applyProgram, clearProgram, library, saveLibrary, rematchLibrary, materialPricing, finishPricing, wearPricing, machinePricing, inspectionPricing, logisticsPricing, defectPricing, recoveryPricing, fixturePricing,
    calibrations, applyCalibration, canUndo, undoCalibration,
    pending, error, records, saved, edit, rateError, beginRates, saveRates, newPart,
    connect, recalculate, load, selectMaterial, saveQuote, removeRecord, copyQuote
  }
}
