'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { calculateQuote, toolpathSpec } = require('../pricing')
const { calibrateMachine } = require('../machine')
const original = require('../../docs/wear-source.json').runs[0].program.quote
const { toolpath } = original
const part = { ...original.part, machineType:'vmc', wearRules:[] }
const actualCosts = { depreciation:7200, labor:9600, electricity:3600, maintenance:1200 }
const machineBudget = { depreciation:6000, labor:8000, electricity:2400, maintenance:1600, effectiveHours:150 }
const price = patch => calculateQuote({ ...part, ...patch },toolpath)
const measure = patch => calibrateMachine({ part, toolpath, actualHours:180, effectiveHours:160, actualCosts, ...patch })
const bad = { status:400 }

test('旧版报价原价复算，新单按机型与同周期四项预算除以有效小时计算费率',()=>{
  assert.deepEqual(calculateQuote(original.part,toolpath),original)
  const manual = calculateQuote({ ...original.part,ratePerHour:165 },toolpath)
  assert.equal(manual.part.ratePerHour,165)
  assert.equal(manual.cost.machining,633.72)
  const initial = price()
  assert.equal(initial.machineCost.machineType,'vmc')
  assert.equal(initial.machineCost.source,'budget')
  assert.equal(initial.machineCost.budgetRate,120)
  assert.equal(initial.cost.total,996.92)
  const custom = price({ machineBudget:{ ...machineBudget,effectiveHours:100 } })
  assert.equal(custom.machineCost.budgetCost,18000)
  assert.equal(custom.machineCost.budgetRate,180)
  assert.equal(custom.part.ratePerHour,180)
  assert.equal(custom.cost.machining,691.33)
  assert.equal(custom.cost.total,1273.45)
  assert.deepEqual(calculateQuote(custom.part,toolpath),custom)
})

test('样图实测按 160 有效小时分摊 21600 元，13 道刀路和其他费用不变，按订单工时计价',()=>{
  const { beforeQuote,quote,rules,measurement } = measure()
  assert.deepEqual(beforeQuote,price())
  assert.equal(measurement.actualHours,180)
  assert.equal(measurement.effectiveHours,160)
  assert.equal(measurement.actualCost,21600)
  assert.equal(measurement.ratePerHour,135)
  assert.equal(quote.machineCost.source,'actual')
  assert.equal(quote.machineCost.samples,1)
  assert.equal(quote.part.ratePerHour,135)
  assert.equal(quote.toolpath.operations.length,13)
  for (const name of ['time','stock','toolpath','programming','wearCost']) {
    assert.deepEqual(quote[name],beforeQuote[name])
  }
  assert.deepEqual(quote.cost,{ material:220.49,machining:518.50,wear:62.99,finish:86.40,
    subtotal:888.38,markup:177.68,total:1066.06,unit:106.61 })
  assert.deepEqual(price({ machineRules:rules }),quote)
  for (const [quantity,machining,total] of [[2,196.94,376.37],[10,518.50,1066.06],[20,920.45,1992.23]]) {
    const q = calculateQuote({ ...quote.part,quantity },toolpath)
    assert.equal(q.cost.machining,machining)
    assert.equal(q.cost.total,total)
    assert.deepEqual(q.time,price({ quantity }).time)
  }
})

test('分项与总额混合录入按累计有效小时加权，不重复分摊，不影响已保存的历史快照',()=>{
  const first = measure()
  const second = calibrateMachine({ part:first.quote.part,toolpath,rules:first.rules,actualHours:40,actualCost:4400 })
  assert.deepEqual(second.beforeQuote,first.quote)
  assert.equal(second.measurement.effectiveHours,40)
  const detail = second.quote.machineCost
  assert.equal(detail.samples,2)
  assert.equal(detail.actualHours,220)
  assert.equal(detail.effectiveHours,200)
  assert.equal(detail.actualCost,26000)
  assert.deepEqual(detail.actualCosts,{ ...actualCosts,unallocated:4400 })
  assert.equal(detail.ratePerHour,130)
  assert.equal(second.quote.cost.total,1043)
  assert.deepEqual(calculateQuote(first.quote.part,toolpath),first.quote)
  assert.deepEqual(price({ machineRules:first.rules }),first.quote)
  assert.deepEqual(price({ machineRules:second.rules }),second.quote)
})

test('机型分别累计，机时费率可跨材料和订单复用，不将其他机床的记录带入新报价',()=>{
  const first = measure()
  const horizontal = price({ machineType:'hmc',machineRules:first.rules })
  assert.equal(horizontal.machineCost.source,'budget')
  assert.equal(horizontal.machineCost.samples,0)
  const second = calibrateMachine({ part:horizontal.part,toolpath,rules:first.rules,actualHours:100,actualCost:25000 })
  assert.equal(second.rules.length,2)
  assert.equal(second.quote.machineCost.ratePerHour,250)
  assert.equal(second.quote.machineCost.samples,1)
  assert.deepEqual(price({ machineRules:second.rules }),first.quote)
  assert.deepEqual(price({ machineType:'hmc',machineRules:second.rules }),second.quote)
  assert.deepEqual(price({ machineType:'gantry',machineRules:second.rules }),price({ machineType:'gantry' }))
  const other = calculateQuote({ ...part,material:'al7075',length:140,machineRules:second.rules })
  assert.equal(other.machineCost.ratePerHour,135)
  assert.equal(other.machineCost.source,'actual')
})

test('预算和手填模式保留实测库，重新校准后自动启用实测费率，快速估价适用',()=>{
  const first = measure()
  const params = { ...part,machineRules:first.rules,machineBudget }
  const budget = calculateQuote({ ...params,machineMode:'budget' })
  assert.equal(budget.machineCost.source,'budget')
  assert.equal(budget.part.ratePerHour,120)
  const manual = calculateQuote({ ...params,machineMode:'manual',ratePerHour:155 })
  assert.equal(manual.machineCost.source,'manual')
  assert.equal(manual.machineCost.ratePerHour,155)
  assert.equal(manual.part.ratePerHour,155)
  assert.equal(calculateQuote(params).part.ratePerHour,135)
  const next = calibrateMachine({ part:manual.part,rules:first.rules,actualHours:40,actualCost:4400 })
  assert.deepEqual(next.beforeQuote,manual)
  assert.equal(next.quote.machineCost.source,'actual')
  assert.equal(next.quote.part.ratePerHour,130)
  assert.equal(next.quote.toolpath,undefined)
  assert.deepEqual(next.quote.time,manual.time)
  assert.deepEqual(next.quote.wearCost,manual.wearCost)
})

test('预算和实测的循环小数费率不预先舍入，整批加工费半分进位',()=>{
  const p = { ...part,quantity:1,setups:1,holes:0,machineBudget:{
    depreciation:301.03,labor:0,electricity:0,maintenance:0,effectiveHours:3
  } }
  const path = { spec:toolpathSpec(p),operations:[{
    title:'铣削',setup:1,kind:'roughing',lengthMm:5996.85,feedMmMin:100,auxSec:0,basis:'测试刀路'
  }] }
  // 整批 1.5 小时 × 301.03 元 / 3 小时 = 150.515 元，直接套用展示费率会少一分。
  const { beforeQuote,quote } = calibrateMachine({ part:p,toolpath:path,actualHours:3,actualCost:301.03 })
  for (const q of [beforeQuote,quote]) {
    assert.equal(q.time.totalMin,90)
    assert.equal(q.cost.machining,150.52)
    assert.deepEqual(calculateQuote(q.part,path),q)
  }
})

test('拒绝零工时、超出运行小时的有效工时、费用重复或缺项、非法精度和异常费率',()=>{
  for (const n of [null,false,'',0,-1,1.00001,Infinity]) {
    assert.throws(()=>measure({ actualHours:n,effectiveHours:undefined }),bad)
    assert.throws(()=>measure({ effectiveHours:n }),bad)
    assert.throws(()=>price({ machineBudget:{ ...machineBudget,effectiveHours:n } }),bad)
  }
  for (const patch of [
    { actualHours:undefined },{ effectiveHours:181 },{ actualCost:21600 },{ actualCosts:undefined },
    { actualCosts:null },{ actualCosts:{ labor:1000 } },{ actualCosts:{ ...actualCosts,electricity:-1 } },
    { actualCosts:{ ...actualCosts,depreciation:7.001 } },{ actualCosts:{ ...actualCosts,toolWear:120 } },
    { actualCosts:{ depreciation:0,labor:0,electricity:0,maintenance:0 } }
  ]) assert.throws(()=>measure(patch),bad)
  for (const actualCost of [0,159.99,-1,1600000.01,1000.001,null,false,'',Infinity]) {
    assert.throws(()=>measure({ actualCosts:undefined,actualCost }),bad)
  }
})

test('拒绝未知机型、无效预算和重复、错配、互斥的机时记录',()=>{
  const {rules,quote} = measure()
  for (const patch of [
    { machineType:'unknown' },{ machineMode:'custom' },{ machineBudget:null },
    { machineBudget:{ ...machineBudget,depreciation:-1 } },{ machineBudget:{ ...machineBudget,labor:12.001 } },
    { machineBudget:{ ...machineBudget,maintenance:undefined } },{ machineBudget:{ ...machineBudget,other:10 } },
    { machineType:'hmc',machineRule:quote.part.machineRule },{ machineRules:rules,machineRule:quote.part.machineRule }
  ]) assert.throws(()=>price(patch),bad)
  for (const rows of [null,{},[...rules,...rules],[{ ...rules[0],machineType:'unknown' }]]) {
    assert.throws(()=>price({ machineRules:rows }),bad)
    assert.throws(()=>measure({ rules:rows }),bad)
  }
})
