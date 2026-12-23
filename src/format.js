export function money(n) {
  return n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
export function digits(n, places = 2) {
  if (n > 0 && n < 10 ** -places) return '<' + 10 ** -places
  return String(Number(n.toFixed(places)))
}
// 原始工序名有时带着模型初始尺寸。校准后只展示当前几何参数，原文在草稿中保留。
export function stepTitle(row) {
  const g = row.geometry
  if (g?.mode === 'profile') return row.kind === 'roughing' ? '粗铣外轮廓' : row.kind === 'finishing' ? '精铣外轮廓' : '外轮廓铣削'
  if (g?.mode === 'chamfer') return g.edge === 'top' ? '上边倒角' : g.edge === 'bottom' ? '下边倒角' : '外缘倒角'
  if (!g || !/[0-9０-９ØøΦφ⌀]/.test(row.title.replace(/（第 \d+ 级）$/, ''))) return row.title
  if (g.mode === 'face') {
    const face = row.title.match(/顶面|上面|底面|下面|正面|反面|背面|基准面/)?.[0] || '平面'
    return (row.kind === 'finishing' ? '精铣' : '粗铣') + face
  }
  if (g.mode === 'hole') {
    if (g.through) return g.method === 'boring' ? '镗通孔' : '钻通孔'
    if (g.method === 'boring') return '镗孔'
    return /沉孔|台阶|锪/.test(row.title) ? '沉孔加工' : '钻盲孔'
  }
  return row.title
}
export function stamp(id) {
  const dt = new Date(id)
  return [dt.getFullYear(), dt.getMonth() + 1, dt.getDate()].map(n => String(n).padStart(2, '0')).join('-') +
    ' ' + [dt.getHours(), dt.getMinutes()].map(n => String(n).padStart(2, '0')).join(':')
}

export function customerText(q, catalog) {
  const p = q.part
  const option = (group, id) => catalog[group].find(x => x.id === id)?.name || ''
  const inspection = q.inspectionCost
  const scope = inspection && (inspection.samplePct===100 ? '全检' : '抽检 ' + digits(inspection.samplePct) + '%')
  const logistics = q.logisticsCost
  const pickup = logistics?.source==='pickup'
  const delivery = !logistics ? '不含运费' : pickup ? '含包装' : '含运费'
  return [
    'CNC 加工报价单 · ' + p.name,
    option('materials', p.material) + '   ' + [p.length, p.width, p.height].join(' × ') + ' mm',
    '加工等级 ' + option('precisions', p.precision) + '   ' + option('finishes', p.finish),
    ...(inspection ? ['质检 ' + inspection.items.map(item => item.name).join('、') + ' · ' + scope + '（' + inspection.sampleCount + ' 件）'] : []),
    ...(logistics ? ['包装 ' + logistics.methodName + ' · ' + (pickup ? '客户自提' : '配送 ' + digits(logistics.distanceKm) + ' km')] : []),
    p.quantity + ' 件   参考单价 ¥' + money(q.cost.unit) + ' / 件',
    '整批报价 ¥' + money(q.cost.total) + '（未税，' + delivery + '）',
    '以上为预估价，最终以图纸及工艺确认结果为准。'
  ].join('\n')
}
export const labels = {
  name: '零件名称', material: '材料', length: '长度 (mm)', width: '宽度 (mm)', height: '高度 (mm)',
  quantity: '数量', removalPct: '去除率 (%)', holes: '每件孔数', setups: '装夹次数', precision: '加工精度', finish: '表面处理',
  allowance: '单边余量', ratePerHour: '机时费率', markupPct: '加价率', pricePerKg: '材料单价', lossPct:'采购损耗率'
}
