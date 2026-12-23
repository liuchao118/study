import { useCostLedger } from './useCostLedger'

export function useMaterialPricing(context) {
  return useCostLedger(context,{
    storage:'xisuan.materials.v1',label:'采购',field:'materialRule',
    key:(row,stock=row)=>[row.material,stock.length,stock.width,stock.height].join('/'),
    scope:p=>[p.material,...[p.length,p.width,p.height,p.allowance].map(Number)].join('/'),
    entryFields:(before,after)=>({materialName:context.material.value.name,stock:before.stock,
      oldMaterial:before.recoveryCost?.grossMaterial ?? before.cost.material,
      newMaterial:after.recoveryCost?.grossMaterial ?? after.cost.material})
  })
}
