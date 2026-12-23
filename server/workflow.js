'use strict'

const sample = {
  name: '法兰安装板', length: 120, width: 80, height: 24, material: 'al6061',
  quantity: 10, removalPct: 24, holes: 5, setups: 2, precision: 'standard', finish: 'anodize'
}

// 没有密钥时单独提供工序模板，不伪造识图结果、刀位或模型响应。
function localProgram({ part: p, stock: s }, catalog) {
  const operations = [
    { title: '备料与找正', detail: catalog.materials.find(m => m.id === p.material).name +
      '，备料 ' + [s.length, s.width, s.height].join(' × ') + ' mm。核对每面 ' + p.allowance + ' mm 余量，规划 ' + p.setups + ' 次装夹的基准与夹持位置。' },
    { title: '建立基准与粗铣', detail: '检查夹持与干涉，按图确认基准面，分层去除余量。单件预计去除 ' + s.removedCm3.toFixed(2) + ' cm³，精加工留量待定。' },
    { title: '精铣轮廓', detail: '按图复核轮廓和转角，控制成品外形 ' + [p.length, p.width, p.height].join(' × ') + ' mm。尺寸公差与表面粗糙度需单独确认。' }
  ]
  const code = [
    '工艺模板 · 禁止直接上机',
    'N10  SETUP <夹具>  WCS <工件基准>',
    'N20  FACE <基准面>  TOOL <面铣刀>',
    'N30  ROUGH <轮廓和层深>  LEAVE <精铣余量>',
    'N40  FINISH <补偿后轮廓>  CHECK <关键尺寸>'
  ]
  if (p.holes > 0) {
    operations.push({ title: '孔系加工', detail: '核对 ' + p.holes + ' 个孔的孔表。按孔径、深度和配合要求划分钻、扩、镗等工步，确认背面避空。' })
    code.push('N50  FOR EACH <孔表记录>  HOLE <孔型与工步>  RETRACT <安全面>')
  }
  operations.push({ title: '去毛刺与终检', detail: '复核首件外形、关键尺寸及毛刺。' +
    (p.finish === 'none' ? '清洁后按批次入库。' : '按图确认表面处理前预留量，' + catalog.finishes.find(f => f.id === p.finish).name + '后复检。') })
  code.push('N60  RETRACT <安全面>  END <工序>')
  return {
    operations, code: code.map(line => '(' + line + ')').join('\n'),
    warnings: ['仅供工艺评审，禁止直接上机。请由编程员核对原图、机床、装夹与刀具，完成仿真及试切。', '当前为本地规则模板，未读取图纸或生成实际刀路。']
  }
}

module.exports = { sample, localProgram }
