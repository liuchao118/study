'use strict'

const { invalid, numberField, round, operationText } = require('./fields')

// 尺寸统一到百万分之一毫米。用整数差和整数步距向上取整，避免临界值多算一刀。
const units = mm => Math.round(mm * 1e6)
const millimeters = value => value / 1e6
function dimension(label, value, max) {
  return millimeters(units(numberField(label, value, { min: 0.001, max })))
}

function facePath(g, part, label) {
  const toolDiameterMm = dimension(label + '面铣刀直径（mm）', g.toolDiameterMm, 2000)
  const stepoverMm = dimension(label + '横向步距（mm）', g.stepoverMm, toolDiameterMm)
  const layers = numberField(label + '面铣层数', g.layers, { min: 1, max: 10000, integer: true })
  const direction = g.direction
  if (!['length','width'].includes(direction)) invalid(label + '面铣方向应为沿长或沿宽')
  const along = direction === 'length'
  const run = units((along ? part.length : part.width) + 2 * part.allowance)
  const cross = units((along ? part.width : part.length) + 2 * part.allowance)
  const diameter = units(toolDiameterMm)
  const passesPerLayer = 1 + Math.ceil(Math.max(0, cross - diameter) / units(stepoverMm))
  const passes = layers * passesPerLayer
  // 每道沿毛坯走完整行程，首尾各加半个刀径。横向换行、快移和换刀只计入辅助时间。
  const passLengthMm = millimeters(run + diameter)
  const lengthMm = millimeters((run + diameter) * passes)
  const geometry = { mode:'face', toolDiameterMm, stepoverMm, direction, layers, passesPerLayer, passes, passLengthMm }
  const basis = '沿毛坯' + (along ? '长' : '宽') + '边面铣，横向覆盖 ' + millimeters(cross) +
    ' mm。首道覆盖刀径 ' + toolDiameterMm + ' mm，余宽按步距 ' + stepoverMm + ' mm 向上取整。每层 ' +
    passesPerLayer + ' 道 × ' + layers + ' 层。每道含两端各半刀径，(' + millimeters(run) + ' + ' +
    toolDiameterMm + ') × ' + passes + ' = ' + lengthMm + ' mm。'
  return { geometry, lengthMm, basis }
}

function holePath(g, part, label, groups) {
  const group = operationText(label + '孔组编号', g.group, { min: 1, max: 24 })
  const previous = groups.get(group)
  const count = numberField(label + '同组孔数', g.count, { min: 1, max: part.holes, integer: true })
  const diameterMm = dimension(label + '孔径（mm）', g.diameterMm, Math.min(part.length, part.width))
  const { through, method } = g
  if (typeof through !== 'boolean') invalid(label + '请标明是否为通孔')
  const depthMm = through ? part.height : dimension(label + '自入口面量取的孔深（mm）', g.depthMm, part.height)
  const fromDiameterMm = previous?.diameterMm ?? 0
  if (previous && count !== previous.count) invalid(label + '同一孔组各级孔数必须一致')
  if (diameterMm <= fromDiameterMm) invalid(label + '同一孔组须从小径到大径逐级加工，不能重复孔径')
  if (previous && (depthMm > previous.depthMm || (through && !previous.through))) {
    invalid(label + '同一孔组的外级深度不能超过内级深度，请核对入口面基准')
  }
  if (!['axial','boring'].includes(method)) invalid(label + '孔加工方式应为轴向钻锪或分刀镗削')
  const geometry = { mode:'hole', group, diameterMm, depthMm, through, count, method, fromDiameterMm, passes: 1 }
  let approach = '轴向钻锪，每孔 1 次。'
  if (method === 'boring') {
    if (!previous) invalid(label + '镗削前需有同组底孔，请核对前一级孔径')
    const radialStepMm = dimension(label + '镗削径向步距（mm）', g.radialStepMm, diameterMm / 2)
    // 半径差只决定分刀次数，每次的轴向行程取该级从入口面量取的绝对深度。
    geometry.radialStepMm = radialStepMm
    geometry.passes = Math.ceil((units(diameterMm) - units(fromDiameterMm)) / (2 * units(radialStepMm)))
    approach = '由 Ø' + fromDiameterMm + ' 扩至 Ø' + diameterMm + '，单边余量 ' +
      millimeters(units(diameterMm) - units(fromDiameterMm)) / 2 + ' mm ÷ 径向步距 ' +
      radialStepMm + ' mm，向上取整为每孔 ' + geometry.passes + ' 次。'
  }
  const lengthMm = round(depthMm * count * geometry.passes, 6)
  const basis = '孔组 ' + group + '，Ø' + diameterMm + (through ? ' 通孔，深度按成品厚度。' : '，深度从同一入口面量取。') +
    approach + depthMm + ' mm × ' + count + ' 孔 × ' + geometry.passes + ' 次 = ' + lengthMm + ' mm。'
  groups.set(group, geometry)
  return { geometry, lengthMm, basis }
}

// 四角同半径的矩形，四段圆弧恰为一个整圆。直角矩形取 R0。
function outside(g, part, label) {
  const radiusMm = millimeters(units(numberField(label + '外形圆角半径（mm）', g.radiusMm,
    { min: 0, max: Math.min(part.length, part.width) / 2 })))
  const straight = 2 * (part.length + part.width - 4 * radiusMm)
  const arc = 2 * Math.PI * radiusMm
  return { radiusMm, straight, arc, perimeter: straight + arc }
}

function profilePath(g, part, label, kind) {
  const { radiusMm, perimeter } = outside(g, part, label)
  const toolDiameterMm = dimension(label + '外铣刀直径（mm）', g.toolDiameterMm, 2000)
  const stepdownMm = dimension(label + '每刀切深（mm）', g.stepdownMm, 2000)
  const stepoverMm = dimension(label + '侧向步距（mm）', g.stepoverMm, toolDiameterMm)
  const allowance = units(part.allowance)
  const finish = units(numberField(label + '单边精加工留量（mm）', g.finishAllowanceMm,
    { min: 0, max: part.allowance }))
  const rough = kind === 'roughing'
  const start = rough ? allowance : finish
  const end = rough ? finish : 0
  const stock = start - end
  if (!stock && (rough || allowance)) invalid(label + '没有可切除的侧向余量，请核对单边精加工留量')

  // 端面余量在面铣中计算，侧壁按成品高度分层。最后不满一步的余量只去除一次。
  const layers = Math.ceil(units(part.height) / units(stepdownMm))
  const step = units(stepoverMm)
  const passesPerLayer = Math.max(1, Math.ceil(stock / step))
  const passes = layers * passesPerLayer
  const radialStockMm = millimeters(stock)
  // 第 j 圈走完后余量为 max(end, start-j*step)。前 n-1 圈是等差数列，
  // 末圈恰好到留量线。外侧刀心曲线比成品轮廓多 2π × (刀具半径 + 剩余余量)。
  const n = passesPerLayer
  const remainingSum = millimeters((n - 1) * start - step * n * (n - 1) / 2 + end)
  const base = perimeter + Math.PI * toolDiameterMm
  const layerLength = n * base + 2 * Math.PI * remainingSum
  const lengthMm = round(layers * layerLength, 6)
  const geometry = { mode:'profile', radiusMm, finishAllowanceMm:millimeters(finish),
    toolDiameterMm, stepdownMm, stepoverMm, radialStockMm, layers, passesPerLayer, passes,
    perimeterMm:round(perimeter,6), layerLengthMm:round(layerLength,6) }
  const radial = stock ? '单边去除 ' + radialStockMm + ' mm，步距 ' + stepoverMm + ' mm' : '无侧向余量，每层按一圈修边估算'
  const basis = '成品 R' + radiusMm + ' 外周 ' + geometry.perimeterMm + ' mm。侧壁高 ' + part.height +
    ' mm，每刀切深 ' + stepdownMm + ' mm，共 ' + layers + ' 层。' + radial + '，每层 ' + n +
    ' 圈。刀心按外周加 2π ×（刀具半径 ' + toolDiameterMm / 2 + ' mm + 各圈剩余单边余量）计算。' +
    '每层约 ' + geometry.layerLengthMm + ' mm，累计 ' + lengthMm + ' mm。'
  return { geometry, lengthMm, basis }
}

function chamferPath(g, part, label) {
  const { edge } = g
  if (!['top','bottom'].includes(edge)) invalid(label + '请选择上边或下边')
  const { radiusMm, straight, arc, perimeter } = outside(g, part, label)
  const chamferMm = dimension(label + '倒角宽度（mm）', g.chamferMm, Math.min(part.height, part.length / 2, part.width / 2))
  const geometry = { mode:'chamfer', edge, radiusMm, chamferMm, perimeterMm:round(perimeter,6), passes:1 }
  const side = edge === 'top' ? '上边' : '下边'
  const manual = g.edgeLengthMm !== undefined && g.edgeLengthMm !== ''
  if (manual) geometry.edgeLengthMm = dimension(label + '实测边长（mm）', g.edgeLengthMm, 10000000)
  const lengthMm = manual ? geometry.edgeLengthMm : geometry.perimeterMm
  const basis = side + ' C' + chamferMm + '，' + (manual
    ? '按该边实测累计长度 ' + lengthMm + ' mm 计。'
    : '按倒角前的外缘走一圈。直边 ' + round(straight,6) + ' mm + 四角 R' + radiusMm +
      ' 圆弧 ' + round(arc,6) + ' mm = ' + lengthMm + ' mm。') + '上下边分别计时。'
  return { geometry, lengthMm, basis }
}

// 每个结构化工步对应整个侧壁的一个加工阶段，或一条外缘。防止重复计价。
function validateOutline(operations, part) {
  const stages = new Set(), edges = new Set()
  let radius, finish, totalChamfer = 0
  for (const { geometry:g, kind } of operations) {
    if (g?.mode !== 'profile' && g?.mode !== 'chamfer') continue
    if (radius !== undefined && radius !== g.radiusMm) invalid('外轮廓与上下边倒角的圆角半径须一致')
    radius = g.radiusMm
    if (g.mode === 'chamfer') {
      if (edges.has(g.edge)) invalid('同一条外缘倒角不能重复计时')
      edges.add(g.edge)
      totalChamfer += units(g.chamferMm)
      if (totalChamfer > units(part.height)) invalid('上下边倒角宽度合计超过成品厚度')
    } else {
      if (stages.has(kind)) invalid('同一外轮廓加工阶段不能重复计时')
      if (finish !== undefined && finish !== g.finishAllowanceMm) invalid('外轮廓粗精加工的单边精加工留量须一致')
      if (kind === 'roughing' && stages.has('finishing')) invalid('外轮廓粗铣应在精铣之前')
      stages.add(kind)
      finish = g.finishAllowanceMm
    }
  }
  if (stages.size && ((units(part.allowance) > units(finish) && !stages.has('roughing')) ||
      (finish > 0 && !stages.has('finishing')))) invalid('外轮廓余量未完整分配，请补全粗铣或精铣工步')
}

function derivePath(row, part, label, groups) {
  if (row.geometry === undefined) return { lengthMm: row.lengthMm, basis: row.basis }
  const g = row.geometry
  if (g?.mode === 'face' && row.kind !== 'drilling') return facePath(g, part, label)
  if (g?.mode === 'hole' && row.kind === 'drilling') return holePath(g, part, label, groups)
  if (g?.mode === 'profile' && row.kind !== 'drilling') return profilePath(g, part, label, row.kind)
  if (g?.mode === 'chamfer' && row.kind === 'finishing') return chamferPath(g, part, label)
  invalid(label + '几何参数与工步类型不匹配')
}

module.exports = { derivePath, validateOutline }
