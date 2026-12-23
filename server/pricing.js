'use strict'

const { invalid, numberField, round, operationText, roundedProduct } = require('./fields')
const { derivePath, validateOutline } = require('./geometry')
const { matchSnapshot } = require('./process')
const { splitSeconds, validateOverhead, overheadKey, baseTimes, adjustedTime } = require('./auxiliary')
const { precisions, checkSnapshot, estimateProgramming, snapshot } = require('./programming')
const { finishInputs, estimateFinish } = require('./finish')
const { materialInputs, estimateMaterial } = require('./material')
const { wearInputs, estimateWear } = require('./wear')
const { machines, rateLimits, machineInputs, estimateMachine } = require('./machine')
const { inspection, inspectionInputs, estimateInspection } = require('./inspection')
const { logistics, logisticsInputs, estimateLogistics } = require('./logistics')
const { defect, defectInputs, estimateDefect } = require('./defect')
const { recovery, recoveryInputs, estimateRecovery } = require('./recovery')
const { fixture, fixtureInputs, estimateFixture } = require('./fixture')

// 以下是演示用的三轴铣削估价参数。价格为人民币，密度为 g/cm³。
// 生产使用前，请用本厂采购价、历史工时、外协价校准。这里的节拍不能用作机床切削参数。
const catalog = {
  machines,
  inspection,
  logistics,
  defect,
  recovery,
  fixture,
  materials: [
    { id: 'al6061', name: '6061 铝合金', pricePerKg: 28, density: 2.70, roughCm3Min: 45, finishCm2Min: 70, holeMin: 0.25 },
    { id: 'al7075', name: '7075 铝合金', pricePerKg: 46, density: 2.81, roughCm3Min: 38, finishCm2Min: 60, holeMin: 0.30 },
    { id: 'steel45', name: '45 钢', pricePerKg: 8, density: 7.85, roughCm3Min: 16, finishCm2Min: 35, holeMin: 0.45 },
    { id: 'ss304', name: '304 不锈钢', pricePerKg: 24, density: 7.93, roughCm3Min: 9, finishCm2Min: 25, holeMin: 0.65 },
    { id: 'brass', name: '黄铜', pricePerKg: 65, density: 8.50, roughCm3Min: 32, finishCm2Min: 55, holeMin: 0.30 },
    { id: 'pom', name: 'POM 赛钢', pricePerKg: 22, density: 1.42, roughCm3Min: 60, finishCm2Min: 80, holeMin: 0.20 }
  ],
  precisions,
  finishes: [
    { id: 'none', name: '无表面处理', pricePerDm2: 0, minimum: 0 },
    { id: 'anodize', name: '阳极氧化', pricePerDm2: 3, minimum: 60, materials: ['al6061', 'al7075'] },
    { id: 'black', name: '发黑', pricePerDm2: 1.5, minimum: 40, materials: ['steel45'] },
    { id: 'polish', name: '抛光', pricePerDm2: 6, minimum: 50 }
  ],
  defaults: { ratePerHour: 120, markupPct: 20, allowance: 2 },
  limits: {
    name: { min: 1, max: 80, integer: false },
    length: { min: 1, max: 2000, integer: false },
    width: { min: 1, max: 2000, integer: false },
    height: { min: 1, max: 2000, integer: false },
    quantity: { min: 1, max: 10000, integer: true },
    removalPct: { min: 0, max: 95, integer: false },
    holes: { min: 0, max: 500, integer: true },
    setups: { min: 1, max: 12, integer: true },
    allowance: { min: 0, max: 50, integer: false },
    pricePerKg: { min: 0, max: 10000, integer: false },
    ratePerHour: { ...rateLimits, integer: false },
    markupPct: { min: 0, max: 300, integer: false }
  }
}

const labels = {
  length: '长度', width: '宽度', height: '高度', quantity: '数量', removalPct: '去除率',
  holes: '孔数', setups: '装夹次数', allowance: '单边余量', pricePerKg: '材料单价',
  ratePerHour: '机时费率', markupPct: '加价率'
}

// 报价数据的输入范围，不代表机床的安全运行限值。
const toolpathLimits = {
  operations: { min: 1, max: 40 },
  title: { min: 1, max: 80 },
  basis: { min: 1, max: 300 },
  lengthMm: { min: 0.001, max: 10000000 },
  feedMmMin: { min: 1, max: 100000 },
  auxSec: { min: 0, max: 86400 },
  kinds: ['roughing', 'finishing', 'drilling']
}

function option(list, id, label) {
  const item = list.find(entry => entry.id === id)
  if (!item) invalid(`请选择有效的${label}`)
  return item
}

function validatePart(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('请填写零件参数')
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const { min, max } = catalog.limits.name
  if (name.length < min || name.length > 2 * max || [...name].length > max || /[\x00-\x1f\x7f]/.test(name)) {
    invalid(`零件名称应为 ${min} 至 ${max} 个字符，请勿包含换行或控制字符`)
  }
  const material = option(catalog.materials, input.material, '材料')
  const precision = option(catalog.precisions, input.precision, '精度等级')
  const finish = option(catalog.finishes, input.finish, '表面处理')
  if (finish.materials && !finish.materials.includes(material.id)) {
    invalid(`${material.name}不支持${finish.name}，请重新选择表面处理`)
  }

  const part = { name, material: material.id, precision: precision.id, finish: finish.id }
  const defaults = { ...catalog.defaults, pricePerKg: material.pricePerKg }
  for (const key of Object.keys(labels)) {
    part[key] = numberField(labels[key], input[key] === undefined ? defaults[key] : input[key], catalog.limits[key])
  }
  materialInputs(input,part,catalog.materials)
  finishInputs(input,part,catalog)
  wearInputs(input,part)
  machineInputs(input,part)
  inspectionInputs(input,part)
  logisticsInputs(input,part)
  defectInputs(input,part)
  recoveryInputs(input,part)
  fixtureInputs(input,part)
  return part
}

// 单件工艺只绑定加工条件，改件数、费率或零件名称时仍可复用。
function toolpathSpec(input) {
  const { material, length, width, height, removalPct, holes, setups, precision, finish, allowance } = validatePart(input)
  return { material, length, width, height, removalPct, holes, setups, precision, finish, allowance }
}

// 仅提示可能的几何矛盾。工步名和估算说明不能作为改写计时数值的依据。
function reviewToolpath(operations, part, cutMin) {
  const span = round(2 * Math.max(part.length, part.width), 6)
  const short = [], faces = [], holes = []
  operations.forEach(({ title, lengthMm, basis, geometry }, i) => {
    if (geometry) return
    if (/外轮廓|外形|外缘/.test(title) && lengthMm < span) short.push(i + 1)
    if (/铣.*面|面铣/.test(title) && /按成品外形.*估算周长/.test(basis)) faces.push(i + 1)
    // 检查工步名中明确标注的孔深与单段行程。多段或混合铣削不能按孔深推断。
    if (/镗|沉孔|锪孔|盲孔|台阶孔/.test(title)) {
      const depth = title.match(/深(?:度)?\s*(\d+(?:\.\d+)?)/)
      const segment = basis.match(/(?:^|。|原依据为 )(\d+(?:\.\d+)?)×\d+ = [\d.]+ mm。/)
      if (depth && segment && Number(depth[1]) !== Number(segment[1])) holes.push(i + 1)
    }
  })
  const notes = []
  if (short.length) notes.push('第 ' + short.join('、') + ' 步外轮廓短于长边往返长度 ' + span + ' mm。若加工整圈，请核对直边、圆角和走刀次数。')
  if (faces.length) notes.push('第 ' + faces.join('、') + ' 步面铣只计了外圈，请核对覆盖整个平面的走刀长度。')
  if (holes.length) notes.push('第 ' + holes.join('、') + ' 步单段行程与标注孔深不同，请核对加工方式和深度。')
  // 仅标出对总工时影响最大的参数，保持原始切深和金额，供工艺员核实。
  const index = operations.findIndex(row => row.geometry?.mode === 'profile' &&
    row.geometry.passes > 1 && row.cutMin > cutMin / 2)
  if (index >= 0) {
    const row = operations[index], g = row.geometry
    notes.push('第 ' + (index + 1) + ' 步外轮廓' + (row.kind === 'roughing' ? '粗铣' : '精铣') +
      '占单件切削时间约 ' + Math.round(100 * row.cutMin / cutMin) + '%。轴向切深 ' +
      g.stepdownMm + ' mm，共 ' + g.layers + ' 层、' + g.passes + ' 圈，请核对切深和侧向步距。')
  }
  return notes.join(' ')
}

function toolpathTime(input, part, programmingRules) {
  const spec = toolpathSpec(part)
  if (!input?.spec || Object.keys(spec).some(key => input.spec[key] !== spec[key])) {
    invalid('刀路与当前零件的材料、尺寸或加工条件不匹配，请重新生成工序')
  }
  const limits = toolpathLimits
  const { min, max } = limits.operations
  if (!Array.isArray(input.operations) || input.operations.length < min || input.operations.length > max) {
    invalid(`刀路应包含 ${min} 至 ${max} 道工序`)
  }
  const setups = new Set()
  const groups = new Map()
  const cutting = { roughing: 0, finishing: 0, drilling: 0 }
  let length = 0
  let auxSecTotal = 0
  let toolChangeSecTotal = 0
  let split = false
  const operations = Array.from(input.operations, (row, i) => {
    const label = `第 ${i + 1} 道工序`
    if (!row || typeof row !== 'object' || Array.isArray(row)) invalid(label + '数据不完整')
    const title = operationText(label + '名称', row.title, limits.title)
    const setup = numberField(label + '装夹序号', row.setup, { min: 1, max: part.setups, integer: true })
    const kind = row.kind
    if (!limits.kinds.includes(kind)) invalid(label + '类型应为粗加工、精加工或孔加工')
    const derived = derivePath(row, part, label, groups)
    const match = matchSnapshot(row.match, part, kind, derived.geometry)
    const face = match?.stepdownMm ? '本步去除 ' + match.stockMm + ' mm，每刀切深 ' + match.stepdownMm + ' mm。' : ''
    const basis = operationText(label + '估算依据', face ? face + derived.basis : derived.basis, limits.basis)
    const lengthMm = numberField(label + '刀路长度（mm）', derived.lengthMm, limits.lengthMm)
    const feedMmMin = numberField(label + '进给速度（mm/min）', row.feedMmMin, limits.feedMmMin)
    const auxSec = numberField(label + '辅助时间（秒）', row.auxSec, limits.auxSec)
    const hasSplit = row.toolChangeSec !== undefined || row.rapidSec !== undefined
    const seconds = splitSeconds({toolChangeSec:row.toolChangeSec,rapidSec:row.rapidSec,auxSec},label)
    if (hasSplit) split = true
    toolChangeSecTotal += seconds.toolChangeSec

    // 长度已包含单件此工序的全部层数、走刀次数和重复孔位。辅助时间另计快移、换刀等。
    const cutMin = lengthMm / feedMmMin
    setups.add(setup)
    cutting[kind] += cutMin
    length += lengthMm
    auxSecTotal += auxSec
    return { title, setup, kind, lengthMm, feedMmMin, auxSec, basis,
      ...(hasSplit ? seconds : {}),
      ...(match ? { match } : {}),
      ...(derived.geometry ? { geometry: derived.geometry } : {}),
      cutMin: round(cutMin, 10), totalMin: round(cutMin + auxSec / 60, 10) }
  })
  validateOutline(operations, part)
  if (setups.size !== part.setups) invalid('刀路缺少部分装夹的加工工序，请补全后重新报价')
  if (part.holes && !cutting.drilling) invalid('零件有孔，刀路缺少孔加工工序')
  if (!part.holes && cutting.drilling) invalid('零件孔数为零，请核对孔加工工序')
  if (groups.size) {
    const count = [...groups.values()].reduce((sum, group) => sum + group.count, 0)
    if (count > part.holes || (count < part.holes && !operations.some(o => o.kind === 'drilling' && !o.geometry))) {
      invalid('各孔组共 ' + count + ' 个孔位，与零件的 ' + part.holes + ' 个孔不符。同轴各级应使用相同孔组编号')
    }
  }
  if (part.allowance && !cutting.roughing && !cutting.finishing) invalid('毛坯有外层余量，刀路缺少铣削工序')

  const cutMin = cutting.roughing + cutting.finishing + cutting.drilling
  const auxMin = auxSecTotal / 60
  const toolpath = { spec, operations, lengthMm: round(length, 10), cutMin: round(cutMin, 10), auxMin: round(auxMin, 10) }
  // 旧版已保存的完整报价没有编程版本。保留原公式，原始工序输入和按库重算使用新版。
  const legacy = input.programming === undefined && ['lengthMm','cutMin','auxMin'].every(k => Object.hasOwn(input,k)) &&
    input.operations.every(op => Object.hasOwn(op,'cutMin') && Object.hasOwn(op,'totalMin'))
  if (programmingRules) {
    // 编辑刀路时重新匹配编程规则，保留人工修改的刀路。原编程快照的工序数可能已失效。
    toolpath.programming = snapshot(part,operations,{programming:programmingRules})
  } else if (!legacy) {
    toolpath.programming = input.programming === undefined ? {version:1} : checkSnapshot(input.programming,part,operations)
  }
  if (input.overhead !== undefined) {
    const overhead = validateOverhead(input.overhead, [part.material])
    if (overheadKey(overhead) !== overheadKey(part)) invalid('装卸与调机规则与当前工件不符')
    toolpath.overhead = overhead
  }
  const components = split ? {
    toolChangeMin:round(toolChangeSecTotal / 60,10), rapidMin:round((auxSecTotal - toolChangeSecTotal) / 60,10)
  } : {}
  const review = reviewToolpath(operations, part, cutMin)
  if (review) toolpath.review = review
  return { toolpath, cutting, auxMin, components }
}

function estimateTime(part, material, factor, weightKg, removedCm3, areaCm2, path, programming) {
  const { setups, holes, removalPct, quantity } = part
  // 编程和调机每批计一次，装卸按件计。刀路法下精度、材料已反映在各工序的长度和进给中。
  const programmingMin = programming?.minutes ?? round((10 + 6 * setups + 0.2 * holes + 0.2 * removalPct) * factor, 4)
  const base = baseTimes(part,weightKg,factor)
  const setupMin = adjustedTime(base.setupMin,path?.toolpath.overhead?.setup)
  const handlingMin = adjustedTime(base.handlingMin,path?.toolpath.overhead?.handling)
  if (path) {
    const { roughing, finishing, drilling } = path.cutting
    // 分项只在展示时舍入，避免短刀路和大批量叠加时丢失工时。
    const cycle = roughing + finishing + drilling + path.auxMin + handlingMin
    return {
      programmingMin, setupMin, handlingMin,
      roughingMin: round(roughing, 10), finishingMin: round(finishing, 10), drillingMin: round(drilling, 10),
      ...path.components, auxMin: path.toolpath.auxMin, cycleMin: round(cycle, 10),
      totalMin: round(programmingMin + setupMin + quantity * cycle, 10)
    }
  }
  const roughingMin = round(removedCm3 / material.roughCm3Min, 4)
  // 包络六面面积作估算基数，以去除率近似内腔增加的加工面。
  const finishingMin = round(areaCm2 * (1 + removalPct / 100) * factor / material.finishCm2Min, 4)
  // 去除率已含孔，孔数只增加定位、进退刀等时间，不再扣减体积。
  const drillingMin = round(holes * material.holeMin * factor, 4)
  const cycleMin = round(roughingMin + finishingMin + drillingMin + handlingMin, 4)
  const totalMin = round(programmingMin + setupMin + quantity * cycleMin, 4)
  return { programmingMin, setupMin, roughingMin, finishingMin, drillingMin, handlingMin, cycleMin, totalMin }
}

function estimateCost(part, items) {
  // 分项在整批层面四舍五入到分，再相加。均价仅用于展示。
  const subtotal = Object.values(items).reduce((sum,cents)=>sum+cents,0)
  if (!Number.isSafeInteger(subtotal)) invalid('报价金额过大，请拆分为较小批次')
  const markup = roundedProduct([subtotal, part.markupPct], 100)
  const total = subtotal + markup
  if (!Number.isSafeInteger(total)) invalid('报价金额过大，请拆分为较小批次')
  return {
    ...Object.fromEntries(Object.entries(items).map(([name,cents])=>[name,cents/100])),
    markup: markup / 100, subtotal: subtotal / 100, total: total / 100,
    unit: Math.round(total / part.quantity) / 100
  }
}

// 编程前仅准备工件和毛坯，不能据此返回加工时间或费用。
function stockGeometry(part) {
  const material = catalog.materials.find(item => item.id === part.material)
  const { length: l, width: w, height: h, allowance: a, removalPct } = part
  const length = l + 2 * a
  const width = w + 2 * a
  const height = h + 2 * a
  // 尺寸 mm，体积 cm³，质量 kg。外层余量和包络内部去除体积只计一次。
  const grossCm3 = length * width * height / 1000
  const netCm3 = l * w * h / 1000 * (1 - removalPct / 100)
  const areaCm2 = 2 * (l * w + w * h + l * h) / 100
  const weightKg = grossCm3 * material.density / 1000
  const removedCm3 = grossCm3 - netCm3
  const stock = {
    length: round(length, 6), width: round(width, 6), height: round(height, 6),
    weightKg: round(weightKg, 8), netWeightKg: round(netCm3 * material.density / 1000, 8),
    removedCm3: round(removedCm3, 6)
  }
  return {material,stock,weightKg,removedCm3,areaCm2}
}

function preparePart(input) {
  const part = validatePart(input)
  return {part,stock:stockGeometry(part).stock}
}

// 校准装卸和调机只读取未修正的基准值，无需再做整批估价。
function baselineOverheads(part) {
  const precision = catalog.precisions.find(item => item.id === part.precision)
  return baseTimes(part,stockGeometry(part).weightKg,precision.factor)
}

function planQuote(input, toolpath, programmingRules) {
  const part = validatePart(input)
  const path = toolpath === undefined ? null : toolpathTime(toolpath, part, programmingRules)
  const precision = catalog.precisions.find(item => item.id === part.precision)
  const {material,stock,weightKg,removedCm3,areaCm2} = stockGeometry(part)
  const programming = !path || path.toolpath.programming ? estimateProgramming(part,path?.toolpath) : undefined
  const time = estimateTime(part, material, precision.factor, weightKg, removedCm3, areaCm2, path, programming)
  return {part,material,path,stock,programming,time}
}

function calculateQuote(input, toolpath, programmingRules) {
  const plan = planQuote(input,toolpath,programmingRules)
  return pricePlan(plan,estimateMaterial(plan.part,plan.stock,plan.material.density))
}

// 普通刀路报价沿用合并计费。版本报价单独计编程费，只对机床占用时间收取机时费。
function pricePlan({part,material,path,stock,programming,time}, {costCents,detail}, programmingCents) {
  const finish = catalog.finishes.find(item => item.id === part.finish)
  const {removalPct} = part
  const surface = estimateFinish(part,finish)
  const wear = estimateWear(part,path?.toolpath,time)
  const machine = estimateMachine(part,time.machineMin ?? time.totalMin)
  const quality = estimateInspection(part,path?.toolpath,programming)
  // 质检单独计价，不能增加机床计费分钟或刀具净切削时间。
  if (quality) {
    time.inspectionMin = quality.detail.minutes
    time.combinedMin = round(time.totalMin + time.inspectionMin,10)
  }
  const shipping = estimateLogistics(part,stock)
  const losses = estimateDefect(part,material,path?.toolpath,programming,time,costCents,wear?.costCents)
  // 补做费按未抵扣的毛坯计算，全部废料收益只从材料费中扣一次，再计算加价。
  const recovered = estimateRecovery(part,material,stock,losses,costCents)
  const netCents = costCents - (recovered?.creditCents ?? 0)
  // 夹具按每次装夹摊销，调机工时仍只计入加工费。
  const fixtures = estimateFixture(part,path?.toolpath,programming)
  const cost = estimateCost(part,{
    material:netCents,machining:machine.costCents,finish:surface.costCents,
    ...(programmingCents === undefined ? {} : {programming:programmingCents}),
    ...(wear ? {wear:wear.costCents} : {}),
    ...(quality ? {inspection:quality.costCents} : {}),
    ...(shipping ? {packaging:shipping.packagingCents,freight:shipping.freightCents} : {}),
    ...(losses ? {scrap:losses.scrapCents,rework:losses.reworkCents} : {}),
    ...(fixtures ? {fixture:fixtures.costCents} : {})
  })
  const warnings = losses?.warnings || []
  if (recovered) {
    cost.recovery = recovered.detail.credit
    if (recovered.detail.capped) warnings.push('废料收益超过材料费，已按整批材料费封顶，超出部分不抵扣其他费用。')
  }
  if (shipping?.detail.oversized) warnings.push('成品尺寸或重量超过所选箱规，暂按单件定制箱估算，请核对箱规、承重和实际运费。')
  if (path?.toolpath.review) warnings.push(path.toolpath.review)
  if (path && programmingCents === undefined) warnings.push('刀路长度、进给与辅助时间仅用于估价，请按实际 CAM 数据和机床节拍校准。')
  if (part.holes && !removalPct) warnings.push('已填写孔数，去除率为零。请将孔体积计入去除率，复核净重和工时。')
  if (part.precision === 'high') warnings.push('高精密件需复核关键公差、检测方式及额外检测费用。')
  if (surface.detail.customArea) warnings.push('表面处理采用本单指定的单件计费面积，最低收费按整批比较。')
  else if (part.finish !== 'none') warnings.push('表面处理按外形六面面积估算，并计入每批最低收费，请核对外协价格。')
  if (detail.pricePerKg === 0) warnings.push('材料单价为零，本次报价未计材料费。')
  const result = { part, stock, time, cost, warnings }
  if (fixtures) result.fixtureCost = fixtures.detail
  if (recovered) result.recoveryCost = recovered.detail
  if (losses) result.defectCost = losses.detail
  if (shipping) result.logisticsCost = shipping.detail
  if (quality) result.inspectionCost = quality.detail
  if (machine.detail) result.machineCost = machine.detail
  if (wear) result.wearCost = wear.detail
  if (part.materialRule || part.lossPct) result.materialCost = detail
  if (part.finishRule || surface.detail.customArea || part.finishPricePerDm2 !== undefined || part.finishMinimum !== undefined) {
    result.finishCost = surface.detail
  }
  if (programming) result.programming = programming
  if (path) result.toolpath = path.toolpath
  return result
}

module.exports = { catalog, preparePart, baselineOverheads, calculateQuote, planQuote, pricePlan, validatePart, toolpathLimits, toolpathSpec }
