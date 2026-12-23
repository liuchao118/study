import { usePlanPricing } from './usePlanPricing'

export function useFixturePricing(context) {
  return usePlanPricing(context,{
    field:'fixture',label:'工装夹具',scope:row=>Number(row.setups),group:row=>row.type,
    entryFields:(before,after)=>({oldRate:before.fixtureCost.costPerUse,newRate:after.fixtureCost.costPerUse})
  })
}
