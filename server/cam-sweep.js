'use strict'

const { invalid, round } = require('./fields')

// 以成品两端面为深度零点。每列保留上下两个切入深度，二者之间才是剩余材料。
// 网格只沿 XY 离散，Z 深度直接由刀具扫掠包络给出；不把特征体积当作仿真结果。
const eps = 1e-7
const toleranceMm = 0.001
const maxCells = 1200000
const maxVisits = 120000000
const isPoint = (v,n) => Array.isArray(v) && v.length===n && v.every(x=>Number.isFinite(x) && Math.abs(x)<=1e5)
const cm3 = mm3 => round(mm3/1000,9)

function makeGrid(part) {
  const {length:l,width:w,height:h,allowance:a} = part
  if (![l,w,h].every(v=>Number.isFinite(v) && v>0 && v<=2000) || !Number.isFinite(a) || a<0 || a>50) {
    invalid('去料仿真毛坯尺寸无效')
  }
  const sx = l+2*a, sy = w+2*a
  // 两轴等分完整毛坯，不将边缘不足一个格子的材料计为完整体素。
  let step = Math.max(0.1, Math.ceil(Math.sqrt(sx*sy/maxCells)*100)/100)
  while (Math.ceil(sx/step)*Math.ceil(sy/step)>maxCells) step += 0.01
  const nx = Math.ceil(sx/step), ny = Math.ceil(sy/step)
  const dx = sx/nx, dy = sy/ny
  const x = Float64Array.from({length:nx},(_,i)=>(i+0.5)*dx-a)
  const y = Float64Array.from({length:ny},(_,j)=>(j+0.5)*dy-a)
  const top = new Float64Array(nx*ny).fill(-a)
  const bottom = new Float64Array(nx*ny).fill(-a)
  return {l,w,h,a,nx,ny,dx,dy,x,y,top,bottom,visits:0,stock:sx*sy*(h+2*a)}
}

// 圆弧使用绝对圆心和数学方向。按起止向量的叉积判断投影，越过扇区时使用端点。
// 直接计算点到圆弧的最短距离，可覆盖 1/4 圈、跨零度、大圆弧及整圆。
function arcMetric(move) {
  const {from:[x0,y0],to:[x1,y1],center,mode} = move
  if (!isPoint(center,2)) invalid('去料仿真圆弧缺少有效圆心')
  const [cx,cy] = center
  const ux=x0-cx, uy=y0-cy, vx=x1-cx, vy=y1-cy
  const r = Math.hypot(ux,uy)
  if (r<=eps || Math.abs(Math.hypot(vx,vy)-r)>eps) invalid('去料仿真圆弧起止半径不一致')
  const full = Math.hypot(x0-x1,y0-y1)<eps
  const sign = mode==='ccw' ? 1 : -1
  const major = sign*(ux*vy-uy*vx)<-eps
  function inside(x,y) {
    const after = sign*(ux*y-uy*x)>=-eps
    const before = sign*(x*vy-y*vx)>=-eps
    return full || (major ? after || before : after && before)
  }
  return {
    left:inside(-r,0) ? cx-r : Math.min(x0,x1), right:inside(r,0) ? cx+r : Math.max(x0,x1),
    low:inside(0,-r) ? cy-r : Math.min(y0,y1), high:inside(0,r) ? cy+r : Math.max(y0,y1),
    squared(x,y) {
      const dx = x-cx, dy = y-cy
      if (inside(dx,dy)) return (Math.sqrt(dx*dx+dy*dy)-r)**2
      return Math.min((x-x0)**2+(y-y0)**2,(x-x1)**2+(y-y1)**2)
    }
  }
}

function lineMetric(move) {
  const {from:[x0,y0],to:[x1,y1]} = move
  const ux=x1-x0, uy=y1-y0, d2=ux*ux+uy*uy
  return {
    left:Math.min(x0,x1), right:Math.max(x0,x1), low:Math.min(y0,y1), high:Math.max(y0,y1),
    squared(x,y) {
      const dx = x-x0, dy = y-y0
      const t = d2 ? Math.max(0,Math.min(1,(dx*ux+dy*uy)/d2)) : 0
      return (dx-ux*t)**2+(dy-uy*t)**2
    }
  }
}

function sweepMove(grid,op,move) {
  if (!move || !['line','rapid','cw','ccw'].includes(move.mode) || !isPoint(move.from,3) || !isPoint(move.to,3)) {
    invalid('去料仿真存在无效的运动段')
  }
  const {mode,from,to} = move
  const arc = mode==='cw' || mode==='ccw'
  if (Math.abs(from[2]-to[2])>eps && (arc || from[0]!==to[0] || from[1]!==to[1])) {
    invalid('去料仿真仅支持固定高度走刀和垂直进退刀')
  }
  const metric = arc ? arcMetric(move) : lineMetric(move)
  const depth = -Math.min(from[2],to[2])
  if (depth<=-grid.a) return 0
  const {nx,ny,dx,dy,h,a,top,bottom,x,y} = grid
  const back = op.setup===2
  const active = back ? bottom : top
  const opposite = back ? top : bottom
  const cone = op.toolType==='chamfer'
  const radius = op.diameterMm/2 + eps
  const startX = Math.max(0,Math.ceil((metric.left-radius+a)/dx-0.5))
  const endX = Math.min(nx-1,Math.floor((metric.right+radius+a)/dx-0.5))
  const startY = Math.max(0,Math.ceil((metric.low-radius+a)/dy-0.5))
  const endY = Math.min(ny-1,Math.floor((metric.high+radius+a)/dy-0.5))
  if (startX>endX || startY>endY) return 0
  grid.visits += (endX-startX+1)*(endY-startY+1)
  if (grid.visits>maxVisits) invalid('去料仿真运算量过大，请拆分工序或调整步距')
  let removed = 0
  for (let j=startY;j<=endY;j++) {
    // 背面装夹绕 X 轴翻面，局部 Y 正方向与工件坐标相反。
    let k = (back ? ny-1-j : j)*nx+startX
    for (let i=startX;i<=endX;i++,k++) {
      const before=active[k]
      if (before>=depth) continue
      const d2=metric.squared(x[i],y[j])
      if (d2>radius*radius) continue
      // 九十度尖头倒角刀，仅刀心达到刀尖深度。上下两面相遇后不再重复扣量。
      const after=Math.min(h-opposite[k],cone ? depth-Math.sqrt(d2) : depth)
      if (after<=before+eps) continue
      if (mode==='rapid') return -1  // 快移遇到实体只记碰料，不假设它可以去料。
      active[k]=after
      removed+=after-before
    }
  }
  return removed*dx*dy
}

// 单独从图纸构造目标截面。只有此处读取角半径、倒角和孔特征，绝不修补仿真毛坯。
function compare(grid,geometry) {
  const {cornerRadiusMm:r,chamferMm:c,holes}=geometry
  const {x,y,nx,ny,l,w,h,top,bottom,dx,dy}=grid
  if (!Number.isFinite(r) || r<0 || 2*r>Math.min(l,w) || !Number.isFinite(c) || c<0 ||
      c*2>Math.min(l,w,h) || !Array.isArray(holes) || holes.length>500) invalid('目标轮廓或孔信息无效')
  const holeDepth=new Float64Array(nx*ny)
  for (const hole of holes) {
    if (!hole || !Number.isFinite(hole.x) || !Number.isFinite(hole.y) ||
        !Array.isArray(hole.levels) || !hole.levels.length || hole.levels.length>40) invalid('目标孔坐标或分级数据无效')
    for (const {diameterMm,depthMm} of hole.levels) {
      if (!Number.isFinite(diameterMm) || diameterMm<=0 || !Number.isFinite(depthMm) || depthMm<=0 || depthMm>h) {
        invalid('目标孔的直径或深度无效')
      }
      const radius=diameterMm/2+eps
      const x0=Math.max(0,Math.ceil((hole.x-radius+grid.a)/dx-0.5))
      const x1=Math.min(nx-1,Math.floor((hole.x+radius+grid.a)/dx-0.5))
      const y0=Math.max(0,Math.ceil((hole.y-radius+grid.a)/dy-0.5))
      const y1=Math.min(ny-1,Math.floor((hole.y+radius+grid.a)/dy-0.5))
      if (x0>x1 || y0>y1) invalid('孔位超出仿真网格或孔径过小')
      grid.visits+=(x1-x0+1)*(y1-y0+1)
      if (grid.visits>maxVisits) invalid('目标孔的网格运算量过大')
      let hit=false
      for(let j=y0;j<=y1;j++) {
        const ry=(y[j]-hole.y)**2
        for(let i=x0;i<=x1;i++) {
          if ((x[i]-hole.x)**2+ry>radius*radius) continue
          const k=j*nx+i
          holeDepth[k]=Math.max(holeDepth[k],depthMm)
          hit=true
        }
      }
      if (!hit) invalid('目标孔径小于当前仿真网格可分辨范围')
    }
  }

  let residual=0,gouge=0,remaining=0,target=0,maxResidual=0,maxGouge=0
  for (let j=0;j<ny;j++) {
    const qy=Math.abs(y[j]-w/2)-(w/2-r)
    for (let i=0;i<nx;i++) {
      const k=j*nx+i
      const qx=Math.abs(x[i]-l/2)-(l/2-r)
      // 圆角矩形的有符号距离；负值表示在工件内。
      const d=Math.sqrt(Math.max(0,qx)**2+Math.max(0,qy)**2)+Math.min(0,Math.max(qx,qy))-r
      const bevel=Math.max(0,c+d)
      const desiredTop=d>=-eps ? h : Math.max(bevel,holeDepth[k])
      const desiredEnd=h-bevel
      const actualEnd=h-bottom[k]
      const actual=Math.max(0,actualEnd-top[k])
      const wanted=Math.max(0,desiredEnd-desiredTop)
      // 比较区间交集，不允许正面过切被反面等量残料抵消。
      const overlap=Math.max(0,Math.min(actualEnd,desiredEnd)-Math.max(top[k],desiredTop))
      const extra=Math.max(0,actual-overlap), missing=Math.max(0,wanted-overlap)
      remaining+=actual
      target+=wanted
      residual+=extra
      gouge+=missing
      maxResidual=Math.max(maxResidual,extra)
      maxGouge=Math.max(maxGouge,missing)
    }
  }
  return {
    removedCm3:cm3(grid.stock-remaining*dx*dy), remainingCm3:cm3(remaining*dx*dy),
    targetCm3:cm3(target*dx*dy), residualCm3:cm3(residual*dx*dy), gougeCm3:cm3(gouge*dx*dy),
    maxResidualMm:round(maxResidual,8), maxGougeMm:round(maxGouge,8)
  }
}

function preview({nx,ny,h,top,bottom}) {
  const stride=Math.max(1,Math.ceil(nx/100),Math.ceil(ny/70))
  const rows=[]
  for (let row=0;row<ny;row+=stride) {
    let line=''
    for (let col=0;col<nx;col+=stride) {
      let sum=0
      const hi=Math.min(ny,row+stride), right=Math.min(nx,col+stride)
      for (let j=row;j<hi;j++) for (let i=col;i<right;i++) {
        const k=(ny-1-j)*nx+i
        sum+=Math.max(0,h-top[k]-bottom[k])
      }
      const thickness=sum/((hi-row)*(right-col))
      line+=thickness<=eps ? '0' : Math.max(1,Math.min(9,Math.round(9*thickness/h)))
    }
    rows.push(line)
  }
  return rows
}

function sweep({part,geometry,paths}) {
  if (!part || !geometry || !Array.isArray(paths) || paths.length>120) invalid('缺少仿真工件或工序过多')
  const grid=makeGrid(part)
  let rapidCollisions=0,segments=0
  const operationRemovedCm3=[]
  for (const op of paths) {
    if (!op || ![1,2].includes(op.setup) || !Number.isFinite(op.diameterMm) || op.diameterMm<=0 ||
        !['faceMill','endMill','chamfer','drill','counterbore','bore'].includes(op.toolType) || !Array.isArray(op.moves)) {
      invalid('去料仿真工序、装夹或刀具无效')
    }
    segments+=op.moves.length
    if (segments>25000) invalid('去料仿真运动段超过限制')
    let removed=0
    for (const move of op.moves) {
      const volume=sweepMove(grid,op,move)
      if (volume<0) rapidCollisions++
      else removed+=volume
    }
    operationRemovedCm3.push(cm3(removed))
  }
  const checked=compare(grid,geometry)
  return {
    ...checked, gridMm:round(Math.max(grid.dx,grid.dy),8), toleranceMm,
    gridSize:[grid.nx,grid.ny], rapidCollisions, operationRemovedCm3, previewRows:preview(grid),
    passed:segments>0 && checked.targetCm3>0 && checked.maxResidualMm<=toleranceMm &&
      checked.maxGougeMm<=toleranceMm && rapidCollisions===0
  }
}

module.exports = {sweep}
