'use strict'

// 刀位坐标以各装夹成品面的左下角为原点。第二次装夹绕 X 轴翻面。
// 运动是刀具中心轨迹，圆心为绝对坐标。此处只生成中性刀位，不生成控制器指令。
const { invalid, round } = require('./fields')
const { matchRule } = require('./library')
const { splitSeconds } = require('./auxiliary')
const { toolTypesByOperation } = require('./wear')

const maxSegments = 6000
function divisions(span,step) {
  const count = Math.max(1,Math.ceil(span/step-1e-10))
  if (count>maxSegments) invalid('加工层数或走刀次数过多，请核对步距和切深')
  return count
}
function distance({mode,from,to,center}) {
  const [x,y,z]=from
  if (mode!=='cw' && mode!=='ccw') return Math.hypot(to[0]-x,to[1]-y,to[2]-z)
  const start = Math.atan2(y-center[1],x-center[0])
  const end = Math.atan2(to[1]-center[1],to[0]-center[0])
  const angle = (mode==='ccw' ? end-start : start-end)
  return (angle>0 ? angle : angle+2*Math.PI)*Math.hypot(x-center[0],y-center[1])
}

function programPaths(part,geometry,library,rapidMmMin) {
  const {length:L,width:W,height:H,allowance:A}=part
  const {cornerRadiusMm:R,chamferMm:C,holes}=geometry
  if (part.setups!==2) invalid('双面板件 CAM 需正、反两次装夹')
  if (A<0.01) invalid('双面加工需要至少 0.01 mm 单边毛坯余量')
  const safe=A+5, breakthrough=Math.min(A/2,0.3)
  const select=(operation,target)=>matchRule(library,part.material,operation,target).rule
  const paths=[], tools=new Map()
  let point, current, count=0
  function move(mode,to,center) {
    if (!center && point.every((v,i)=>Math.abs(v-to[i])<1e-10)) return
    if (++count>maxSegments) invalid('刀位超过单次仿真上限，请检查孔数、步距和切深')
    current.moves.push({mode,from:point,to,...(center ? {center} : {})})
    point=to
  }
  const up=()=>move('rapid',[point[0],point[1],safe])
  const xy=(x,y)=>move('line',[x,y,point[2]])
  const arc=(x,y,cx,cy)=>move('ccw',[x,y,point[2]],[cx,cy])
  function enter(x,y,z,approach=A+1) {
    up()
    move('rapid',[x,y,safe])
    move('rapid',[x,y,approach])
    move('line',[x,y,z])
  }
  function step(setup,title,kind,rule,generate,diameter=rule.diameterMm,op=rule.operation) {
    if (paths.length>=40) invalid('CAM 工序超过 40 道，请拆分加工任务')
    const toolType=toolTypesByOperation[op]
    const key=toolType+'/'+diameter
    if (!tools.has(key)) tools.set(key,'T'+String(tools.size+1).padStart(2,'0'))
    const toolNumber=tools.get(key)
    const prev=paths.at(-1)
    if (!prev || prev.setup!==setup) point=[0,0,safe]
    const change=prev?.toolNumber!==toolNumber
    const feedMmMin=rule.feedMmMin
    current={title,setup,kind,camOperation:op,toolType,toolNumber,diameterMm:diameter,feedMmMin,
      rule:{operation:rule.operation,diameterMm:rule.diameterMm,stepdownMm:rule.stepdownMm,
        stepoverMm:rule.stepoverMm,finishAllowanceMm:rule.finishAllowanceMm},moves:[]}
    generate(diameter)
    up()
    let feed=0,rapid=0
    for (const m of current.moves) {
      if (m.mode==='rapid') rapid+=distance(m)
      else feed+=distance(m)
    }
    if (!(feed>0 && feed<=1e7 && rapid/rapidMmMin<1440)) invalid('刀位行程超出仿真范围')
    Object.assign(current,{lengthMm:round(feed,9),rapidMm:round(rapid,9),
      toolChangeSec:change ? splitSeconds(rule).toolChangeSec : 0,rapidSec:round(60*rapid/rapidMmMin,8)})
    paths.push(current)
  }

  // 平面分层蛇形走刀。两端让出整把刀具半径，在毛坯外进刀、换行。
  function face(setup) {
    const label=setup===1?'正面':'反面'
    const finish=select('faceFinish',Math.min(L,W)/2)
    const rough=select('faceRough',Math.min(L,W)/2)
    const left=Math.min(A/2,finish.finishAllowanceMm)
    function raster(rule,from,to) {
      const alongX=L>=W
      const [l,w]=alongX ? [L,W]:[W,L]
      const radius=rule.diameterMm/2
      const layers=divisions(from-to,rule.stepdownMm)
      const span=Math.max(0,w+2*A-2*radius)
      const rows=span>0 ? divisions(span,rule.stepoverMm) : 0
      const pos=(a,b)=>alongX?[a,b]:[b,a]
      const start=-A-radius-1,end=l+A+radius+1
      for(let k=1;k<=layers;k++) {
        const z=from-(from-to)*k/layers
        const low=w/2-span/2
        enter(...pos(start,low),z)
        for(let i=0;i<=rows;i++) {
          const y=low+(rows?span*i/rows:0)
          if (i>0) xy(...pos(i%2?end:start,y))
          xy(...pos(i%2?start:end,y))
        }
      }
    }
    step(setup,label+'粗铣平面','roughing',rough,()=>raster(rough,A,left))
    step(setup,label+'精铣平面','finishing',finish,()=>raster(finish,left,0))
  }

  // 以成品圆角矩形作等距偏移。四条直线和四段真圆弧构成闭合环。
  function contour(offset,z) {
    const start=L/2
    enter(start,-offset,z)
    xy(L-R,-offset)
    arc(L+offset,R,L-R,R)
    xy(L+offset,W-R)
    arc(L-R,W+offset,L-R,W-R)
    xy(R,W+offset)
    arc(-offset,W-R,R,W-R)
    xy(-offset,R)
    arc(R,-offset,R,R)
    xy(start,-offset)
  }
  // 当偏移超过直边毛坯余量时，仅四个角有料。每段从料外切入，不沿四条直边空走。
  function corners(offset,z) {
    for (const [x,y,cx,cy,u,v] of [
      [L-R,-offset,L-R,R,L+offset,R],
      [L+offset,W-R,L-R,W-R,L-R,W+offset],
      [R,W+offset,R,W-R,-offset,W-R],
      [-offset,R,R,R,R,-offset]
    ]) {
      enter(x,y,z)
      arc(u,v,cx,cy)
    }
  }
  function profile() {
    const rough=select('profileRough',H/2),finish=select('profileFinish',H/2)
    const leave=Math.min(A/2,finish.finishAllowanceMm)
    // 方毛坯的四个角比直边有更多余量。以最远毛坯角到圆角的距离确定最外圈。
    const extent=Math.SQRT2*(R+A)-R
    const depth=H+breakthrough
    function rings(rule,outer,inner) {
      const layers=divisions(depth,rule.stepdownMm)
      const passes=divisions(outer-inner,rule.stepoverMm)
      for(let k=1;k<=layers;k++) {
        for(let i=1;i<=passes;i++) {
          const allowance=outer-(outer-inner)*i/passes
          const cut=allowance>A ? corners : contour
          cut(rule.diameterMm/2+allowance,-depth*k/layers)
        }
      }
    }
    step(1,'粗铣外轮廓','roughing',rough,()=>rings(rough,extent,leave))
    step(1,'精铣外轮廓','finishing',finish,()=>rings(finish,leave,0))
  }
  function chamfer(setup) {
    if (!C) return
    const rule=select('chamfer',10)
    if (C>=rule.diameterMm/2) invalid('倒角刀有效半径不足，请选择更大刀径')
    // 90° 倒角刀的理论尖点在成品轮廓外，顶面交线向内偏移 C。
    const offset=(rule.diameterMm/2-C)/2
    step(setup,(setup===1?'上':'下')+'边 C'+C+' 倒角','finishing',rule,()=>contour(offset,-offset-C))
  }

  // 按相同孔型合并孔位。小孔用匹配直径的平底刀轴向切入；大孔先导孔，
  // 再用立铣刀由内向外分层圆插补，每级台阶按同一顶面深度定位。
  function drillGroups() {
    const groups=new Map()
    for(const hole of holes) {
      const id=JSON.stringify(hole.levels)
      if (!groups.has(id)) groups.set(id,[])
      groups.get(id).push(hole)
    }
    const available=library.rules.filter(r=>r.material===part.material)
    for(const group of groups.values()) {
      const prefix=group.length+' × '
      const levels=group[0].levels
      let previous=0
      function drill(rule,depth,label) {
        step(1,prefix+label+' Ø'+rule.diameterMm,'drilling',rule,()=>{
          for(const {x,y} of group) enter(x,y,-depth,1)
        })
      }
      for (const [i,level] of levels.entries()) {
        const d=level.diameterMm, depth=level.depthMm+(i===0 ? breakthrough:0)
        const exact=available.find(r=>r.operation===(i?'counterbore':'drill') && r.diameterMm===d && d<=25)
        if (exact) drill(exact,depth,i?'锪沉孔':'钻通孔')
        else {
          if (!previous) {
            const pilot=available.filter(r=>r.operation==='drill' && r.diameterMm<d && r.diameterMm<=16).at(-1)
            if (!pilot) invalid('工艺库缺少 Ø'+d+' 孔所需的钻头或导孔刀')
            drill(pilot,depth,'钻导孔')
            previous=pilot.diameterMm
          }
          const maxD=Math.min(previous,d-0.001)
          const cutter=select('profileRough',Math.min(12,maxD))
          if (cutter.diameterMm>maxD) invalid('工艺库没有可进入 Ø'+previous+' 孔的立铣刀，请核对粗铣刀径')
          const start=(previous-cutter.diameterMm)/2
          const end=(d-cutter.diameterMm)/2
          const passes=divisions(end-start,cutter.stepoverMm)
          const layers=divisions(depth,cutter.stepdownMm)
          step(1,prefix+(i?'圆铣台阶':'圆铣通孔')+' Ø'+d,'roughing',cutter,()=>{
            for(const {x,y} of group) {
              for(let k=1;k<=layers;k++) {
                enter(x+start,y,-depth*k/layers,1)
                for(let j=1;j<=passes;j++) {
                  const r=start+(end-start)*j/passes
                  xy(x+r,y)
                  arc(x+r,y,x,y)
                }
              }
            }
          },cutter.diameterMm,'mill')
        }
        previous=d
      }
    }
  }

  face(1)
  profile()
  drillGroups()
  chamfer(1)
  face(2)
  chamfer(2)
  return paths
}

module.exports={programPaths,distance}
