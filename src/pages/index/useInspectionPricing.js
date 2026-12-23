import { usePlanPricing } from './usePlanPricing'

export function useInspectionPricing(context) {
  return usePlanPricing(context,{
    field:'inspection',label:'质检',scope:row=>row.precision,group:row=>row.items.join('/'),
    entryFields:(before,after)=>({oldMin:before.time.inspectionMin,newMin:after.time.inspectionMin,
      oldRate:before.inspectionCost.ratePerHour,newRate:after.inspectionCost.ratePerHour})
  })
}
