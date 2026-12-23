<template>
  <Sheet :key="page" :title="title" :locked="busy" @close="dismiss">
    <view class="machine-sheet" :class="{'machine-pending':busy}">
      <view v-if="page==='history'">
        <view class="caption">本机最近 20 次录入。已保存的报价保留原机时费率。</view>
        <view v-for="(entry,i) in history" :key="entry.id" class="machine-record">
          <view class="strong">{{entry.measurement.machineName}} · {{stamp(entry.id)}}{{entry.undone?' · 已撤销':''}}</view>
          <view class="note">运行 {{digits(entry.measurement.actualHours,4)}} h · 有效 {{digits(entry.measurement.effectiveHours,4)}} h · ¥{{money(entry.measurement.actualCost)}}</view>
          <view class="caption" v-if="entry.measurement.actualCosts">{{expenseSummary(entry.measurement.actualCosts)}}</view>
          <view class="machine-card">
            <view class="caption">{{entry.name}} · {{entry.quantity}} 件</view>
            <view>机时费率　{{digits(entry.oldRate,4)}} → {{digits(entry.newRate,4)}} 元/h</view>
            <view>整批加工费　¥{{money(entry.oldMachining)}} → ¥{{money(entry.newMachining)}}</view>
            <view>未税报价　¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</view>
          </view>
          <button v-if="i===0 && canUndo && !entry.undone" class="link machine-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
        </view>
      </view>

      <view v-else-if="page==='settings'">
        <view class="label">机床类型</view>
        <view class="machine-options machine-types">
          <button v-for="item in machines" :key="item.id" class="machine-type" :class="{'machine-active':selected===item.id}"
            @tap="selectType(item.id)">{{item.name}}</button>
        </view>
        <view class="row between machine-heading">
          <view class="strong">同一周期的预算</view>
          <button class="link machine-reset" @tap="resetBudget">恢复默认预算</button>
        </view>
        <view class="fields two machine-fields">
          <view v-for="field in expenses" :key="field.id" :class="['field','machine-budget-'+field.id]">
            <view class="label">{{field.name}}</view>
            <NumBox v-model="config.budget[field.id]" suffix="元"/>
          </view>
          <view class="field machine-budget-effectiveHours">
            <view class="label">有效加工工时</view>
            <NumBox v-model="config.budget.effectiveHours" suffix="h"/>
          </view>
          <view class="field">
            <view class="label">预算机时费率</view>
            <view class="machine-budget-rate">{{budgetRate===null?'—':digits(budgetRate,4)+' 元/h'}}</view>
          </view>
        </view>
        <view class="caption machine-note">四项合计 {{budgetCost===null?'—':'¥'+money(budgetCost)}}，除以同期有效工时得到预算费率。</view>
        <view class="machine-options">
          <button class="machine-mode-auto" :class="{'machine-active':config.mode==='auto'}" @tap="config.mode='auto'">优先用实测</button>
          <button class="machine-mode-budget" :class="{'machine-active':config.mode==='budget'}" @tap="config.mode='budget'">使用预算</button>
        </view>
        <view class="caption machine-note">
          <view v-if="config.mode==='auto'">{{recordHint}}</view>
          <view v-else>按预算报价，已录入的实测记录保留。</view>
          <view v-if="config.manual">保存后会替换该机型原手填费率。</view>
          <view>仅保存所选机型并设为新单默认，当前三轴工艺不变。</view>
        </view>
      </view>

      <view v-else-if="page==='preview'" class="machine-comparison">
        <view class="strong">{{measurement.machineName}} · {{quote.part.quantity}} 件</view>
        <view class="machine-card">
          <view class="caption">整批未税报价</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="machine-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>加工费 ¥{{money(result.beforeQuote.cost.machining)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="machine-money machine-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>加工费 ¥{{money(result.quote.cost.machining)}}</view>
            </view>
          </view>
          <view class="machine-delta">报价变化 {{delta}} · 加工工时不变</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note machine-warning">{{warning}}</view>
        <view class="strong">本期运行与费用</view>
        <view class="line-item"><text>运行 / 有效工时</text><text>{{digits(measurement.actualHours,4)}} / {{digits(measurement.effectiveHours,4)}} h</text></view>
        <view class="line-item"><text>预估 → 实际</text><text>¥{{money(measurement.estimatedCost)}} → ¥{{money(measurement.actualCost)}}</text></view>
        <view v-if="measurement.actualCosts" class="caption">{{expenseSummary(measurement.actualCosts)}}</view>
        <view class="line-item"><text>本期实际费率</text><text>{{digits(measurement.ratePerHour,4)}} 元/h</text></view>
        <view class="strong gap-top">该机型累计 · {{measurement.samples}} 期</view>
        <view class="line-item"><text>费用 / 有效工时</text><text>¥{{money(adjusted.actualCost)}} / {{digits(adjusted.effectiveHours,4)}} h</text></view>
        <view class="line-item"><text>机时费率</text><text class="machine-blue">{{digits(result.beforeQuote.part.ratePerHour,4)}} → {{digits(adjusted.ratePerHour,4)}} 元/h</text></view>
      </view>

      <view v-else>
        <view class="row between machine-heading">
          <view class="strong">{{current ? current.machineName : '历史手填费率'}}</view>
          <button v-if="history.length" class="link machine-history-entry" @tap="open('history')">
            <UiIcon name="history" color="#2163f4" :size="16"/>校准记录 · {{history.length}}
          </button>
        </view>
        <view class="caption">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
        <view class="machine-card">
          <view class="row between machine-rate">
            <text>{{source}}</text><text class="strong">{{digits(quote.part.ratePerHour,4)}} 元/h</text>
          </view>
          <view class="row between machine-rate">
            <text>加工工时 {{digits(quote.time.totalMin / 60,4)}} h</text><text>加工费 ¥{{money(quote.cost.machining)}}</text>
          </view>
          <button class="row between machine-settings" @tap="openSettings">
            {{current?'切换机床或修改预算':'选择机床并设置预算'}}<UiIcon name="right" color="#2163f4" :size="15"/>
          </button>
        </view>
        <button v-if="canRefresh" class="link machine-refresh" @tap="refreshQuote">按本机最新费率重算<UiIcon name="right" color="#2163f4" :size="14"/></button>
        <view v-if="current">
          <view class="fields two machine-fields">
            <view class="field machine-hours">
              <view class="label">实际运行工时</view>
              <NumBox v-model="draft.hours" suffix="h"/>
            </view>
            <view class="field machine-effective">
              <view class="label">有效工时（选填）</view>
              <NumBox v-model="draft.effective" suffix="h" placeholder="同运行工时"/>
            </view>
          </view>
          <view class="caption machine-note">有效工时扣除空转等无效时间，留空按全部运行工时计算。</view>
          <view class="machine-options">
            <button class="machine-basis-total" :class="{'machine-active':draft.basis==='total'}" @tap="draft.basis='total'">录入总额</button>
            <button class="machine-basis-split" :class="{'machine-active':draft.basis==='split'}" @tap="draft.basis='split'">分项录入</button>
          </view>
          <view v-if="draft.basis==='total'" class="field machine-cost-input">
            <view class="label">同期实际费用合计</view>
            <NumBox v-model="draft.cost" suffix="元" placeholder="折旧、人工、电费、维护费"/>
          </view>
          <view v-else>
            <view class="fields two machine-fields">
              <view v-for="field in expenses" :key="field.id" :class="['field','machine-actual-'+field.id]">
                <view class="label">{{field.name}}</view>
                <NumBox v-model="draft.costs[field.id]" suffix="元" placeholder="无费用填 0"/>
              </view>
            </view>
            <view class="caption machine-subtotal">本期费用合计 {{actualTotal===null?'—':'¥'+money(actualTotal)}}</view>
          </view>
          <view class="note tip">仅填该机型同一周期的工时和未税费用。请排除单独计费的材料、刀具和外协费，每期只录一次。</view>
        </view>
        <view v-else class="note">本单尚未选择机床，请先设置机型再录入实测数据。</view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error machine-error">{{error}}</view>
      <button v-if="page==='history'" class="btn line" :disabled="busy" @tap="back">返回机时费率校准</button>
      <view v-else-if="page==='settings'" class="button-row">
        <button class="btn line" :disabled="busy" @tap="back">取消</button>
        <button class="btn primary machine-save-settings" :disabled="busy" @tap="saveSettings">{{busy?'正在保存…':'保存并重算'}}</button>
      </view>
      <view v-else-if="page==='preview'">
        <view class="caption machine-footer">应用后，该机型按累计费用和有效工时自动计价。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary machine-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="dismiss">关闭</button>
        <button v-if="current" class="btn primary machine-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
      </view>
    </template>
  </Sheet>
</template>

<script setup>
import { computed, inject, ref, shallowRef } from 'vue'
import { api } from '../api'
import { digits, money, stamp } from '../format'
import Sheet from './Sheet.vue'
import NumBox from './NumBox.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({quote:Object})
const emit = defineEmits(['close','applied'])
const {machines,profile,configure,rules,history,canUndo,canRefresh,apply,undo,refresh} = inject('machinePricing')
const expenses = [
  {id:'depreciation',name:'设备折旧'}, {id:'labor',name:'人工成本'},
  {id:'electricity',name:'电费'}, {id:'maintenance',name:'维护费用'}
]
const page = ref('input')
const titles = {input:'机时费率校准',settings:'机床与费率预算',preview:'机时费率校准预览',history:'机时费率校准记录'}
const title = computed(()=>titles[page.value])
const busy = ref(false)
const error = ref('')
const current = computed(()=>props.quote.machineCost)
const source = computed(()=>{
  const item = current.value
  if (!item || item.source==='manual') return '手填费率'
  if (item.source==='actual') return '实测费率 · '+item.samples+' 期'
  return '预算费率'
})

// 切换机床时分别保留本次打开期间的草稿，避免把另一机型的数据作为实测上传。
const drafts = ref({})
const draft = computed(()=>drafts.value[current.value?.machineType])
const settings = ref({})
const selected = ref('')
const config = computed(()=>settings.value[selected.value])
for (const machine of machines.value) {
  drafts.value[machine.id] = {hours:'',effective:'',basis:'total',cost:'',costs:{}}
}
const recordHint = computed(()=>{
  const rule = rules.value.find(r=>r.machineType===selected.value)
  if (!rule) return '该机型尚无实测记录，先按预算费率报价。'
  return '该机型累计 '+rule.samples+' 期实测，按 '+digits(rule.actualCost/rule.effectiveHours,4)+' 元/h 报价。'
})
const result = shallowRef(null)
const measurement = computed(()=>result.value?.measurement)
const adjusted = computed(()=>result.value?.quote.machineCost)
const delta = computed(()=>{
  const change = result.value.quote.cost.total-result.value.beforeQuote.cost.total
  return (change>0?'+':change<0?'−':'') + '¥' + money(Math.abs(change))
})
function expenseSummary(values) {
  return expenses.map(f=>f.name+' ¥'+money(values[f.id])).join(' · ')
}
function numeric(raw,label,places,zero=false) {
  const text = String(raw ?? '').trim()
  const n = Number(text)
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || (!zero && n===0) || (text.split('.')[1] || '').length>places) {
    throw new Error(label+(zero ? '应大于或等于 0' : '应大于 0')+'，最多保留 '+places+' 位小数')
  }
  if (places===4 && n>1e6) throw new Error(label+'不能超过 1,000,000 小时')
  if (places===2 && n>1e9) throw new Error(label+'不能超过 10 亿元')
  return n
}
function amounts(values) {
  const costs = {}
  let cents = 0
  for (const f of expenses) {
    const amount = numeric(values[f.id],f.name,2,true)
    costs[f.id] = amount
    cents += Math.round(amount*100)
  }
  if (cents<=0 || cents>1e11) throw new Error('费用合计应大于 0 且不超过 10 亿元')
  return {costs,total:cents/100}
}
function sum(values) {
  try { return amounts(values).total } catch { return null }
}
const actualTotal = computed(()=>sum(draft.value?.costs))
const budgetCost = computed(()=>sum(config.value?.budget))
const budgetRate = computed(()=>{
  if (budgetCost.value===null) return null
  const hours = Number(config.value.budget.effectiveHours)
  return hours>0 ? budgetCost.value/hours : null
})

function open(next) {
  error.value = ''
  page.value = next
}
function back() {
  open('input')
  result.value = null
}
function dismiss() {
  if (page.value==='input') emit('close')
  else back()
}
function selectType(id) {
  selected.value = id
  error.value = ''
}
function openSettings() {
  const items = {}
  for (const machine of machines.value) {
    const item = profile(machine.id)
    items[machine.id] = {budget:{...item.budget},mode:item.mode==='budget'?'budget':'auto',manual:item.mode==='manual'}
  }
  settings.value = items
  selectType(current.value?.machineType || machines.value[0].id)
  open('settings')
}
function resetBudget() {
  config.value.budget = {...machines.value.find(item=>item.id===selected.value).budget}
  error.value = ''
}
async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = e.message } finally { busy.value = false }
}
function saveSettings() {
  return run(async()=>{
    const {budget,mode} = config.value
    const {costs,total} = amounts(budget)
    const effectiveHours = numeric(budget.effectiveHours,'有效加工工时',4)
    if (total/effectiveHours<1 || total/effectiveHours>10000) throw new Error('预算机时费率应在 1 至 10,000 元/h 之间')
    await configure(selected.value,{...costs,effectiveHours},mode)
    back()
  })
}
function preview() {
  return run(async()=>{
    const {part,toolpath} = props.quote
    const {hours,effective,basis,cost,costs} = draft.value
    const actualHours = numeric(hours,'实际运行工时',4)
    const data = {part,toolpath,rules:rules.value,actualHours}
    if (String(effective).trim()) {
      data.effectiveHours = numeric(effective,'有效工时',4)
      if (data.effectiveHours>actualHours) throw new Error('有效工时不能超过实际运行工时')
    }
    if (basis==='split') data.actualCosts = amounts(costs).costs
    else data.actualCost = numeric(cost,'实际费用合计',2)
    result.value = await api('calibrate-machine',data)
    open('preview')
  })
}
function applyPreview() {
  return run(()=>{
    apply(result.value)
    emit('applied')
  })
}
function refreshQuote() {
  return run(async()=>{
    await refresh()
    emit('applied')
  })
}
function confirmUndo() {
  uni.showModal({
    title:'撤销最近一次机时费率校准？',
    content:'恢复校准前的机时费率记录，已保存的历史报价保持原值。',
    confirmText:'撤销',
    success:answer=>{
      if (answer.confirm) run(async()=>{
        await undo()
        emit('applied')
      })
    }
  })
}
</script>

<style>
.machine-sheet { overflow-wrap: anywhere; }
.machine-sheet .note { font-size: 13px; }
.machine-pending { pointer-events: none; }
.machine-heading,.machine-rate { flex-wrap: wrap; gap: 2px 8px; }
.machine-heading { margin-bottom: 5px; }
.machine-card { background: #f0f5ff; border-radius: 10px; padding: 11px 13px; margin: 10px 0 14px; color: #405375; font-size: 13px; }
.machine-rate { line-height: 1.85; }
.machine-rate .strong { color: #1b2f52; }
.machine-settings,.machine-delta { border-top: 1px solid #dbe6fc; padding-top: 8px; margin-top: 8px; }
.machine-settings { width: 100%; font-size: 13px; color: #2163f4; }
.machine-refresh { margin: -5px 0 12px; }
.machine-fields { row-gap: 11px; }
.machine-note { margin: 8px 0 13px; line-height: 1.6; }
.machine-options { display: flex; background: #f1f4f9; padding: 3px; gap: 3px; border-radius: 9px; margin-bottom: 12px; }
.machine-options button { flex: 1; min-height: 34px; justify-content: center; font-size: 13px; border-radius: 7px; color: #63718b; text-align: center; }
.machine-options .machine-active { color: #1d5ef0; background: #fff; box-shadow: 0 1px 4px rgba(25,47,93,.11); }
.machine-budget-rate { min-height: 41px; display: flex; align-items: center; color: #185aee; font-weight: 600; font-size: 15px; }
.machine-subtotal { margin-top: 8px; text-align: right; }
.machine-blue,.machine-delta { color: #185aee; }
.machine-comparison .fields { margin-top: 7px; }
.machine-comparison .line-item { padding: 7px 0; }
.machine-comparison .gap-top { margin-top: 14px; }
.machine-money { font-size: 19px; font-weight: 650; margin: 1px 0; }
.machine-warning { color: #92540a; background: #fff7e7; border-radius: 8px; padding: 10px; margin-bottom: 12px; }
.machine-error.error,.machine-footer { margin: 0 0 10px; }
.machine-record { padding-top: 12px; margin-top: 12px; border-top: 1px solid #e7eef7; }
.machine-record .note { margin: 4px 0; }
.machine-record .machine-card { margin-bottom: 5px; line-height: 1.7; }
@media(max-width:540px) {
  .machine-types button { font-size: 12px; }
  .machine-apply.btn { padding: 0 6px; font-size: 14px; }
  .machine-comparison .fields { font-size: 12px; }
}
</style>
