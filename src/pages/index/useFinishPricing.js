import { useCostLedger } from './useCostLedger'

export function useFinishPricing(context) {
  const key = r => r.material + '/' + r.finish
  const ledger = useCostLedger(context,{
    storage:'xisuan.finish.v1',label:'外协',field:'finishRule',key,
    scope:p=>[key(p),...[p.length,p.width,p.height].map(Number)].join('/'),
    overrideKeys:['finishAreaDm2','finishPricePerDm2','finishMinimum'],
    rateKeys:['finishPricePerDm2','finishMinimum'],
    entryFields:(before,after)=>({materialName:context.material.value.name,finishName:context.finish.value.name,
      oldFinish:before.cost.finish,newFinish:after.cost.finish})
  })
  function effective(item,rule) {
    return {pricePerDm2:rule?.area ? rule.area.actualCost/rule.area.totalAreaDm2 : item.pricePerDm2,
      minimum:rule?.minimum ? Math.round(Math.round(rule.minimum.actualCost*100)/rule.minimum.samples)/100 : item.minimum,
      learned:!!rule}
  }
  function rates(item,material) {
    return effective(item,ledger.rules.value.find(r=>r.material===material && r.finish===item.id))
  }
  function defaults(part) {
    return effective(context.catalog.value.finishes.find(f=>f.id===part.finish),part.finishRule)
  }
  function envelopeArea({length:l,width:w,height:h}) {
    return Number((2*(l*w+l*h+w*h)/10000).toFixed(10))
  }
  function describe(q) {
    if (!q || q.part.finish==='none') return null
    if (q.finishCost) return q.finishCost
    // 默认和旧单只有目录费率。此处仅补展示依据，收费始终读取后端的 cost.finish。
    const {pricePerDm2,minimum} = defaults(q.part)
    const areaDm2 = envelopeArea(q.part)
    const totalAreaDm2 = Number((areaDm2*q.part.quantity).toFixed(10))
    const billedBy = q.cost.finish===minimum ? 'minimum' : 'area'
    const areaFee = billedBy==='area' ? q.cost.finish : Math.round(totalAreaDm2*pricePerDm2*100)/100
    return {areaDm2,totalAreaDm2,customArea:false,pricePerDm2,minimum,areaFee,billedBy,areaSamples:0,minimumSamples:0}
  }
  return {...ledger,describe,rates,defaults,envelopeArea}
}
