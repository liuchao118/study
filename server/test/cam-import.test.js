'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { normalizeCam } = require('../cam-import')
const legacy = require('../../文档/法兰安装板-结构化编程结果示例.json')
const part = require('../../docs/fixture-source.json').runs[0].program.quote.part

// 一道定进给刀路和一道变进给工序。后者直接使用仿真导出的净分钟。
const report = {
  schemaVersion:1,source:'cam',
  identity:{programId:'FL-120',programVersion:'R1.2',machineId:'VMC-01',simulationId:'SIM-123'},
  job:{name:'法兰安装板',material:'al6061',finishedSizeMm:[120,80,24],setupsPerPiece:2,
    holes:5,machineType:'vmc',fixtureType:'vise'},
  stock:{shape:'rectangular',sizeMm:[125,85,28],removedCm3PerPiece:120.2},
  timing:{perPieceMin:{handling:1,clamping:0.5,flip:0.25},batchMin:{initialSetup:10,firstArticleDebug:0,programming:20}},
  toolGroups:[{groupId:1,type:'faceMill',diameterMm:32,toolNumber:'T01'},
    {groupId:3,type:'drill',diameterMm:9,toolNumber:'T03'}],
  operations:[
    {sequence:1,setup:1,kind:'roughing',operation:'faceRough',toolGroupId:1,lengthMm:600,feedMmMin:400,toolChangeSec:6,rapidSec:3},
    {sequence:2,setup:2,kind:'drilling',operation:'drill',toolGroupId:3,cutMin:0.73,toolChangeSec:0,rapidSec:1.8}
  ]
}

function rejects(edit,cam=report,order=part) {
  const copy = structuredClone(cam)
  edit(copy)
  assert.throws(()=>normalizeCam(copy,order),{status:400},String(edit))
}

test('CAM 导入逐步核算单件时间，保留版本、刀具、单件装卸与整批准备，允许调整报价数量',()=>{
  const before = structuredClone(report)
  const result = normalizeCam(report,part)
  assert.deepEqual(report,before)
  assert.deepEqual(result,normalizeCam(report,{...part,quantity:100}))
  assert.deepEqual(result,{
    source:'cam',...report.identity,stock:{length:125,width:85,height:28,removedCm3:120.2},
    perPiece:{handlingMin:1,clampingMin:0.5,flipMin:0.25},
    batch:{setupMin:10,firstArticleMin:0,programmingMin:20},
    operations:[
      {title:'粗铣平面',kind:'roughing',setup:1,camOperation:'faceRough',toolType:'faceMill',diameterMm:32,toolNumber:'T01',
        lengthMm:600,feedMmMin:400,cutMin:1.5,toolChangeSec:6,rapidSec:3,auxSec:9,totalMin:1.65},
      {title:'钻孔',kind:'drilling',setup:2,camOperation:'drill',toolType:'drill',diameterMm:9,toolNumber:'T03',
        cutMin:0.73,toolChangeSec:0,rapidSec:1.8,auxSec:1.8,totalMin:0.76}
    ]
  })
  assert.equal(normalizeCam({...report,source:'sample'},part).source,'sample')
})

test('只接受可追溯的结构化结果，拒绝缺项、NC 内容、合计和相互矛盾的时间来源',()=>{
  for (const edit of [
    r=>delete r.schemaVersion, r=>r.source='estimate', r=>r.identity.programVersion=' ',
    r=>r.identity.machineId=null, r=>delete r.identity.simulationId, r=>r.identity.programId='A\nB',
    r=>r.nc='G0 X0', r=>r.operations[0].gcode='G1', r=>r.timing.perPieceMin.cycle=5,
    r=>r.timing.batchMin.firstArticleDebug=null, r=>delete r.timing.perPieceMin.flip,
    r=>r.timing.batchMin.programming=-1, r=>r.operations[0].cutMin=1.5, r=>delete r.operations[0].lengthMm,
    r=>r.operations[0].feedMmMin=0, r=>r.operations[1].cutMin=Infinity, r=>r.operations[1].cutMin=0,
    r=>r.operations[1].toolChangeSec=-1, r=>delete r.operations[0].rapidSec,
    r=>r.operations[1].auxSec=12
  ]) rejects(edit)
})

test('核对订单、成品包络和毛坯，去除量不能小于外层余量或耗尽毛坯',()=>{
  const stock = {...report.stock,removedCm3PerPiece:67.1}
  assert.equal(normalizeCam({...report,stock},part).stock.removedCm3,67.1)
  for (const edit of [
    r=>r.job.name='另一块板', r=>r.job.material='steel45', r=>r.job.holes=4,
    r=>r.job.setupsPerPiece=1, r=>r.job.machineType='gantry', r=>r.job.finishedSizeMm.reverse(),
    r=>r.stock.shape='round', r=>r.stock.sizeMm=[119,90,35], r=>r.stock.sizeMm.pop(),
    r=>r.stock.removedCm3PerPiece=67.09, r=>r.stock.removedCm3PerPiece=297.5
  ]) rejects(edit)
  rejects(r=>r.job.fixtureType='softJaw',report,{...part,fixture:{type:'vise'}})
})

test('检查工序、装夹覆盖及刀具关联，孔工序与订单必须一致',()=>{
  for (const edit of [
    r=>r.operations=[], r=>r.operations[0].sequence=2, r=>r.operations[1].setup=1,
    r=>r.operations[0].operation='constructor', r=>r.operations[1].kind='finishing',
    r=>r.operations[0].toolGroupId=3, r=>r.operations[1].toolGroupId=2, r=>r.toolGroups[1].groupId=1,
    r=>r.toolGroups[1].toolNumber='T01', r=>r.toolGroups[1].diameterMm=0,
    r=>r.toolGroups.push({...r.toolGroups[0],groupId:5,toolNumber:'T05'})
  ]) rejects(edit)
  rejects(r=>r.job.holes=0,report,{...part,holes:0})
  rejects(r=>{
    r.toolGroups.pop()
    r.operations[1]={...r.operations[0],sequence:2,setup:2}
  })
})

test('旧版样图只作估算，保留未知分项，历史汇总、重量和费用均不作为计价输入',()=>{
  const result = normalizeCam(legacy,part)
  assert.equal(result.source,'estimate')
  assert.equal(result.programVersion,null)
  assert.equal(result.simulationId,null)
  assert.equal(result.operations.length,13)
  assert.deepEqual(result.perPiece,{handlingMin:2.3315,clampingMin:null,flipMin:null})
  assert.deepEqual(result.batch,{setupMin:24,firstArticleMin:null,programmingMin:27.8})
  const copy = structuredClone(legacy)
  copy.timing.perPieceMin.cycle=1
  copy.timing.batchMin.estimatedMachine=0
  copy.stock.weightKgPerPiece=999
  copy.costCheckCny.machineBatch=1
  assert.deepEqual(normalizeCam(copy,part),result)
  rejects(r=>r.timing.batchMin.firstArticleDebug=1,legacy)
  rejects(r=>r.identity.programVersion='R3',legacy)
  rejects(r=>r.timing.source='cam',legacy)
  rejects(r=>r.toolGroups[0].operationNumbers.pop(),legacy)
})
