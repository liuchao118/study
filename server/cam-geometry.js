'use strict'

const { checkKeys } = require('./auxiliary')
const { invalid, numberField, round } = require('./fields')

function mm(label, value, max, min = 0) {
  const n = numberField(label + '（mm）', value, { min, max })
  if (round(n, 6) !== n) invalid(label + '最多保留六位小数')
  return n
}

// 圆角矩形边界的有符号距离，内部为正。顶面孔口须避开整圈倒角。
function clearance(x, y, length, width, r) {
  const dx = r - Math.min(x, length - x)
  const dy = r - Math.min(y, width - y)
  return r - Math.hypot(Math.max(0, dx), Math.max(0, dy)) - Math.min(0, Math.max(dx, dy))
}

// 千问提取和人工核对后的数据都要校验。零件原点为成品俯视包络左下角，深度自顶面量取。
function normalizeGeometry(part, raw) {
  const { length, width, height, holes: count, setups } = part
  if (setups !== 2) invalid('双面板件 CAM 需要正面、翻面共 2 次装夹，请核对零件参数')
  if (![length, width, height].every(n => Number.isFinite(n) && n > 0)) invalid('请核对成品长、宽、厚度')
  checkKeys(raw, ['cornerRadiusMm', 'chamferMm', 'holes'], '板件几何')
  const short = Math.min(length, width)
  const cornerRadiusMm = mm('四角半径 R', raw.cornerRadiusMm, short / 2)
  const chamferMm = mm('上下外缘倒角 C', raw.chamferMm, short / 2)
  if (chamferMm * 2 >= Math.min(short, height)) invalid('上下倒角相交或超出板件尺寸')
  if (!Array.isArray(raw.holes) || raw.holes.length !== count || count > 500) {
    invalid('孔位数量与零件孔数不符，请按实际孔位逐个填写，同心台阶只算一个孔位')
  }

  const holes = []
  for (const [i, hole] of raw.holes.entries()) {
    const label = '第 ' + (i + 1) + ' 孔'
    checkKeys(hole, ['x', 'y', 'levels'], label)
    const x = mm(label + ' X 坐标', hole.x, length)
    const y = mm(label + ' Y 坐标', hole.y, width)
    if (!Array.isArray(hole.levels) || !hole.levels.length || hole.levels.length > 40) {
      invalid(label + '需提供 1 至 40 级孔径和深度')
    }
    const levels = []
    for (const [index, level] of hole.levels.entries()) {
      const title = label + '第 ' + (index + 1) + ' 级'
      checkKeys(level, ['diameterMm', 'depthMm'], title)
      const diameterMm = mm(title + '直径', level.diameterMm, short, 0.001)
      const depthMm = mm(title + '深度', level.depthMm, height, 0.001)
      if (!index && depthMm !== height) invalid(label + '首级必须为通孔，深度应等于板厚')
      if (index && (levels[index - 1].diameterMm >= diameterMm || levels[index - 1].depthMm <= depthMm)) {
        invalid(title + '孔径须增大，孔深须减小。各级深度从同一顶面量取')
      }
      levels.push({ diameterMm, depthMm })
    }

    // 所有台阶均从顶面进入，最大直径决定相邻孔和外轮廓的最小间距。
    const radius = levels.at(-1).diameterMm / 2
    if (clearance(x, y, length, width, cornerRadiusMm) <= radius + chamferMm + 1e-9) {
      invalid(label + '孔口触及或超出外轮廓、圆角或倒角，请核对坐标和直径')
    }
    for (const [j, other] of holes.entries()) {
      if (Math.hypot(x - other.x, y - other.y) <= radius + other.levels.at(-1).diameterMm / 2 + 1e-9) {
        invalid(label + '与第 ' + (j + 1) + ' 孔相交或相切，请核对孔距和最大直径')
      }
    }
    holes.push({ x, y, levels })
  }
  return { cornerRadiusMm, chamferMm, holes }
}

module.exports = { normalizeGeometry }
