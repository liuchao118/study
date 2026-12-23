'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { sweep } = require('../cam-sweep')

const line=(from,to,mode='line')=>({mode,from,to})
const plunge=(x,y,depth,mode='line')=>line([x,y,4],[x,y,-depth],mode)
const op=(diameterMm,moves,toolType='endMill',setup=1)=>({diameterMm,moves,toolType,setup})
const level=(diameterMm,depthMm)=>({diameterMm,depthMm})
const hole=(x,y,...levels)=>({x,y,levels})
const plate={length:20,width:12,height:5,allowance:0}
const shape={cornerRadiusMm:0,chamferMm:0,holes:[]}
const near=(a,b,tolerance=1e-8)=>assert.ok(Math.abs(a-b)<tolerance,a+' 与 '+b+' 不符')

test('切除量只取决于刀具实际运动，未加工的孔产生残料，重复走刀不重复扣量',()=>{
  const geometry={...shape,holes:[hole(8,6,level(6,5))]}
  const fixed={part:plate,geometry}
  const untouched=sweep({...fixed,paths:[]})
  assert.equal(untouched.removedCm3,0)
  assert.ok(!untouched.passed)
  near(untouched.residualCm3,Math.PI*9*5/1000,0.001)
  const drill=op(6,[plunge(8,6,6),line([8,6,-6],[8,6,4],'rapid')],'drill')
  const done=sweep({...fixed,paths:[drill,drill]})
  assert.ok(done.passed)
  assert.equal(done.rapidCollisions,0)
  assert.deepEqual(done.operationRemovedCm3,[untouched.residualCm3,0])
  const changed=sweep({...fixed,geometry:shape,paths:[drill]})
  assert.ok(!changed.passed)
  assert.equal(changed.gougeCm3,done.removedCm3)
  assert.equal(changed.removedCm3,done.removedCm3)
  assert.deepEqual(changed.previewRows,done.previewRows)
  assert.equal(changed.maxGougeMm,5)
  assert.equal(done.previewRows[30][40],'0')
  assert.equal(done.previewRows[30][0],'9')
})

test('翻面映射 Y，背面局部盲孔与正面盲孔等量但不能互相抵消',()=>{
  const geometry={...shape,holes:[hole(5,4,level(4,2))]}
  const right=sweep({part:plate,geometry,paths:[op(4,[plunge(5,4,2)])]})
  const wrong=sweep({part:plate,geometry,paths:[op(4,[plunge(5,8,2)],'endMill',2)]})
  assert.ok(right.passed)
  assert.ok(!wrong.passed)
  near(wrong.residualCm3,right.removedCm3)
  near(wrong.gougeCm3,right.removedCm3)
  const through=sweep({part:plate,geometry:{...shape,holes:[hole(5,4,level(4,5))]},
    paths:[op(4,[plunge(5,4,3)]),op(4,[plunge(5,8,3)],'drill',2)]})
  assert.ok(through.passed)
  near(through.operationRemovedCm3[1],right.removedCm3)
})

test('快移穿过实体只记碰料，不将快移误计为切削，正常回退和重返已清空区域无碰料',()=>{
  const drill=plunge(8,6,4), retract=line(drill.to,drill.from,'rapid')
  const attack={...drill,mode:'rapid'}
  const geometry={...shape,holes:[hole(8,6,level(4,4))]}
  const result=sweep({part:plate,geometry,paths:[op(4,[attack,drill,retract,attack,line(attack.to,[16,6,-4],'rapid')])]})
  assert.equal(result.rapidCollisions,2)
  assert.equal(result.gougeCm3,0)
  assert.equal(result.residualCm3,0)
  assert.ok(!result.passed)
})

test('整圆、四分之一圆、跨零度大弧分别扫掠，顺逆向对应，中心岛保留',()=>{
  const pt=[[14,6,-2],[10,10,-2],[6,6,-2],[10,2,-2]]
  const arc=(i,j,mode='ccw')=>({mode,from:pt[i],to:pt[j],center:[10,6]})
  const run=moves=>sweep({part:plate,geometry:shape,paths:[op(2,moves)]})
  const whole=run([arc(0,0)])
  near(whole.removedCm3,Math.PI*(25-9)*2/1000,0.001)
  assert.equal(whole.previewRows[30][50],'9')
  assert.equal(run([arc(3,0),arc(0,3)]).removedCm3,whole.removedCm3)
  assert.equal(run([arc(0,1,'cw')]).removedCm3,run([arc(1,0)]).removedCm3)
  assert.equal(run([arc(3,0)]).removedCm3,run([arc(0,3,'cw')]).removedCm3)
  assert.ok(run([arc(0,1)]).removedCm3<whole.removedCm3*0.35)
})

function contour(offset,z) {
  const moves=[]
  let from=[12,-offset,z]
  function go(x,y,center) {
    const to=[x,y,z]
    moves.push(center ? {mode:'ccw',from,to,center} : line(from,to))
    from=to
  }
  go(108,-offset)
  go(120+offset,12,[108,12])
  go(120+offset,68)
  go(108,80+offset,[108,68])
  go(12,80+offset)
  go(-offset,68,[12,68])
  go(-offset,12)
  go(12,-offset,[12,12])
  return moves
}

test('法兰安装板依次扫两面、R12 外形、五组台阶孔和双边 C1，复核解析体积并能定位漏加工',()=>{
  const part={length:120,width:80,height:24,allowance:2}
  const holes=[[13,13],[13,67],[107,13],[107,67]].map(([x,y])=>hole(x,y,level(9,24),level(16,9)))
  holes.push(hole(60,40,level(42,24),level(54,6),level(64,2)))
  const geometry={cornerRadiusMm:12,chamferMm:1,holes}
  const face=setup=>op(40,[10,40,70].map(y=>line([-22,y,0],[142,y,0])),'faceMill',setup)
  const chamfer=setup=>op(10,contour(2.5,-3.5),'chamfer',setup)
  const paths=[face(1),op(12,contour(6,-24)),chamfer(1)]
  for (const {x,y,levels} of holes) {
    for (const {diameterMm,depthMm} of levels) paths.push(op(diameterMm,[plunge(x,y,depthMm)],'counterbore'))
  }
  paths.push(face(2),chamfer(2))
  const actual=sweep({part,geometry,paths})
  assert.equal(actual.gridMm,0.1)
  assert.equal(actual.maxResidualMm,0)
  assert.equal(actual.maxGougeMm,0)
  assert.ok(actual.passed)
  assert.ok(actual.previewRows.length<=70 && actual.previewRows[0].length<=100)
  const area=120*80-(4-Math.PI)*12**2
  const perimeter=2*(120+80-4*12)+2*Math.PI*12
  const through=4*Math.PI*(4.5**2*15+8**2*9)+Math.PI*(21**2*18+27**2*4+32**2*2)
  const theoretical=(area*24-through-perimeter+2*Math.PI/3)/1000
  near(actual.remainingCm3,theoretical,0.05)
  near(actual.remainingCm3+actual.removedCm3,124*84*28/1000)
  near(actual.operationRemovedCm3.reduce((n,v)=>n+v,0),actual.removedCm3)
  const skipped=sweep({part,geometry,paths:paths.slice(0,-1)})
  assert.ok(!skipped.passed)
  near(skipped.residualCm3,actual.operationRemovedCm3.at(-1))
  assert.ok(skipped.maxResidualMm>0.9)
})

test('拒绝未知刀型、无效坐标、圆弧与超量刀路，不接受倾斜走刀',()=>{
  const run=paths=>sweep({part:plate,geometry:shape,paths})
  for (const invalid of [
    op(4,[],'ball'),op(4,[plunge(NaN,2,3)]),op(4,[line([0,0,0],[1,2,-3])]),
    op(4,[{...line([0,0,0],[2,5,0],'cw'),center:[0,2]}]),
    op(4,new Array(25001).fill(plunge(1,2,3)))
  ]) assert.throws(()=>run([invalid]),{status:400})
})
