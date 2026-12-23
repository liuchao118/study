<template>
  <Sheet :key="page" :title="titles[page]" :locked="busy" @close="dismiss">
    <view class="fixture-sheet" :class="{'fixture-pending':busy}">
      <view v-if="page==='settings'">
        <view class="row between fixture-heading">
          <view class="strong">夹具类型</view>
          <text class="caption">{{complexityName ? complexityName+'复杂度 · ' : ''}}每件装夹 {{quote.part.setups}} 次</text>
        </view>
        <view class="fixture-types">
          <button v-for="item in types" :key="item.id" :class="['fixture-type-'+item.id,{'fixture-selected':plan.type===item.id}]"
            @tap="choose(item.id)">{{item.name}}</button>
        </view>
        <view class="fixture-choices">
          <button class="fixture-mode-auto" :class="{'fixture-selected':plan.mode==='auto'}" @tap="plan.mode='auto'">优先用实测</button>
          <button class="fixture-mode-budget" :class="{'fixture-selected':plan.mode==='budget'}" @tap="plan.mode='budget'">只用预算</button>
        </view>
        <view class="note">{{plan.mode==='auto'?'按同类夹具、相同零件复杂度和装夹次数匹配记录，无记录时用预算。':'按下方预算分摊，已录入的实测记录仍会保留。'}}</view>
        <view class="row between fixture-heading fixture-subhead">
          <view class="strong">单套夹具预算</view>
          <button class="link fixture-reset" @tap="resetBudget">恢复推荐值</button>
        </view>
        <view class="fields two fixture-fields">
          <view class="field fixture-making">
            <view class="label">制作成本</view>
            <NumBox v-model="plan.makingCost" suffix="元" :placeholder="recommendedPrice"/>
          </view>
          <view class="field fixture-life">
            <view class="label">使用寿命</view>
            <NumBox v-model="plan.lifeUses" integer suffix="次" :placeholder="recommendedLife"/>
          </view>
        </view>
        <view class="fixture-card">
          <view v-if="factor">推荐成本 ¥{{digits(selectedType.baseCost)}} × {{factor}} = ¥{{recommendedPrice}}</view>
          <view v-else>推荐成本按重算后的零件复杂度确定。</view>
          <view>推荐寿命 {{recommendedLife}} 次，装夹一次计一次使用。</view>
          <view class="caption">留空采用推荐值，手填成本按整套金额计，不再乘复杂度系数。</view>
        </view>
        <view class="note fixture-scope">保存后用于本单和新订单。若机时费已含夹具费，可关闭单独计费，装夹调机工时照常计算。</view>
        <button v-if="current" class="link fixture-disable" @tap="disable">关闭单独计费并重算</button>
      </view>

      <view v-else-if="page==='history'">
        <view class="caption">本机最近 20 次录入。已保存的历史报价保留原参数。</view>
        <view class="fixture-record" v-for="(entry,i) in history" :key="entry.id">
          <view class="strong">{{entry.name}} · {{entry.quantity}} 件</view>
          <view class="caption">{{stamp(entry.id)}}{{entry.undone?' · 已撤销':''}}</view>
          <view class="note">{{scope(entry.measurement)}}</view>
          <view class="note">{{receipt(entry.measurement)}}</view>
          <view class="fixture-card">
            <view class="row between"><text>夹具分摊</text><text>¥{{money(entry.oldCost)}} → ¥{{money(entry.newCost)}}</text></view>
            <view class="row between"><text>整批未税价</text><text>¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</text></view>
          </view>
          <button v-if="i===0 && canUndo && !entry.undone" class="link fixture-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
        </view>
      </view>

      <view v-else-if="page==='preview'" class="fixture-comparison">
        <view class="strong">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
        <view class="caption">{{scope(measurement)}}</view>
        <view class="fixture-card">
          <view class="caption">整批未税报价</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="fixture-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>夹具费 ¥{{money(result.beforeQuote.cost.fixture)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="fixture-money fixture-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>夹具费 ¥{{money(result.quote.cost.fixture)}}</view>
            </view>
          </view>
          <view class="fixture-delta">报价变化 {{delta}} · 装夹调机工时不变</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note fixture-warning">{{warning}}</view>
        <view class="strong">本次实测</view>
        <view class="note">{{receipt(measurement)}}</view>
        <view class="note">按原单次费用估算，使用 {{measurement.actualUses}} 次需 ¥{{money(measurement.estimatedCost)}}。</view>
        <view class="strong fixture-subhead">本单分摊 · {{adjusted.uses}} 次</view>
        <view class="caption">累计 {{adjusted.samples}} 笔 · ¥{{money(adjusted.actualCost)}} ÷ {{adjusted.actualUses}} 次</view>
        <view class="line-item"><text>每次使用</text><text>{{digits(current.costPerUse,6)}} → {{digits(adjusted.costPerUse,6)}} 元</text></view>
        <view class="line-item"><text>每件分摊</text><text>{{digits(current.costPerPiece,6)}} → {{digits(adjusted.costPerPiece,6)}} 元</text></view>
      </view>

      <view v-else>
        <view class="row between fixture-heading">
          <view class="strong">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
          <button v-if="history.length" class="link fixture-history-entry" @tap="open('history')">
            <UiIcon name="history" color="#2163f4" :size="16"/>校准记录 · {{history.length}}
          </button>
        </view>
        <view v-if="current" class="caption">{{scope(current)}}</view>
        <view class="fixture-card">
          <view v-if="current">
            <view class="row between">
              <text>本单使用 {{current.uses}} 次</text>
              <text class="strong fixture-blue">分摊 ¥{{money(quote.cost.fixture)}}</text>
            </view>
            <view v-if="current.source==='actual'">累计 {{current.samples}} 笔 · ¥{{money(current.actualCost)}} ÷ {{current.actualUses}} 次</view>
            <view v-else>单套预算 ¥{{money(current.makingCost)}} ÷ 寿命 {{current.lifeUses}} 次</view>
            <view class="caption">¥{{digits(current.costPerUse,6)}} / 次 · 每件分摊 ¥{{digits(current.costPerPiece,6)}}</view>
          </view>
          <view v-else>本单未单独计入工装夹具费。</view>
          <button class="row between fixture-settings" @tap="openSettings">
            {{current?'设置夹具类型、成本与寿命':'选择夹具并开启分摊'}}<UiIcon name="right" color="#2163f4" :size="15"/>
          </button>
        </view>
        <button v-if="canRefresh" class="link fixture-refresh" @tap="refreshQuote">按本机最新记录重算<UiIcon name="right" color="#2163f4" :size="14"/></button>
        <view v-if="current">
          <view class="strong">录入实际夹具费用</view>
          <view class="fields two fixture-fields">
            <view class="field fixture-cost">
              <view class="label">实际工装夹具费</view>
              <NumBox v-model="actualCost" suffix="元" placeholder="未税合计"/>
            </view>
            <view class="field fixture-uses">
              <view class="label">实际使用次数</view>
              <NumBox v-model="actualUses" integer suffix="次" placeholder="装夹总次数"/>
            </view>
          </view>
          <view v-if="unitHint" class="caption fixture-estimate">{{unitHint}}</view>
          <view class="note tip">每次装夹计一次使用。请填同一完整使用周期的费用与次数，整套制作费应对应全寿命次数。排除调机、人工和机时费，每个周期只录一次。</view>
        </view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error fixture-error">{{error}}</view>
      <button v-if="page==='history'" class="btn line" :disabled="busy" @tap="back">返回工装夹具校准</button>
      <view v-else-if="page==='settings'" class="button-row">
        <button class="btn line" :disabled="busy" @tap="back">取消</button>
        <button class="btn primary fixture-save-settings" :disabled="busy" @tap="saveSettings">{{busy?'正在保存…':'保存并重算'}}</button>
      </view>
      <view v-else-if="page==='preview'">
        <view class="caption fixture-footer">应用后按累计费用和使用次数分摊，同类夹具优先匹配相同复杂度及装夹次数的记录。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary fixture-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="dismiss">关闭</button>
        <button v-if="current" class="btn primary fixture-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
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
const {catalog,settings,rules,history,canUndo,canRefresh,configure,apply,undo,refresh} = inject('fixturePricing')
const page = ref('input')
const titles = {input:'工装夹具成本校准',settings:'工装夹具设置',preview:'工装夹具校准预览',history:'工装夹具校准记录'}
const busy = ref(false)
const error = ref('')
const current = computed(()=>props.quote.fixtureCost)
const plan = ref({...settings.value})
const types = computed(()=>catalog.value.fixture.types)
const selectedType = computed(()=>types.value.find(item=>item.id===plan.value.type))
const complexity = computed(()=>current.value?.complexity || props.quote.programming?.complexity ||
  props.quote.defectCost?.complexity || props.quote.inspectionCost?.complexity)
const complexityName = computed(()=>({simple:'简单',medium:'中等',complex:'复杂'})[complexity.value])
const factor = computed(()=>catalog.value.fixture.factors[complexity.value])
const recommendedPrice = computed(()=>factor.value ? digits(selectedType.value.baseCost*factor.value) : '自动估算')
const recommendedLife = computed(()=>String(selectedType.value.lifeUses))
const actualCost = ref('')
const actualUses = ref('')
const result = shallowRef(null)
const measurement = computed(()=>result.value?.measurement)
const adjusted = computed(()=>result.value?.quote.fixtureCost)
const delta = computed(()=>{
  const change = result.value.quote.cost.total-result.value.beforeQuote.cost.total
  return (change>0?'+':change<0?'−':'') + '¥' + money(Math.abs(change))
})
const unitHint = computed(()=>{
  if (!String(actualCost.value).trim() || !Number.isFinite(Number(actualCost.value)) || !(Number(actualUses.value)>0)) return ''
  return '本次实测 '+digits(Number(actualCost.value)/Number(actualUses.value),6)+' 元/次'
})
function scope(d) {
  return d.typeName+' · '+d.complexityName+'复杂度 · 每件装夹 '+d.setups+' 次'
}
function receipt(m) {
  return '¥'+money(m.actualCost)+' ÷ '+m.actualUses+' 次 = '+digits(m.costPerUse,6)+' 元/次'
}
function count(raw,label) {
  const text = String(raw ?? '').trim()
  if (!/^\d+$/.test(text) || Number(text)<1 || Number(text)>1e8) throw new Error(label+'应为 1 至 100000000 的整数')
  return Number(text)
}
function amount(raw,label) {
  const text = String(raw ?? '').trim()
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || Number(text)>1e9) throw new Error(label+'应为 0 至 1000000000 元')
  if ((text.split('.')[1] || '').length>2) throw new Error(label+'最多保留 2 位小数')
  return Number(text)
}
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
function resetBudget() {
  plan.value.makingCost = ''
  plan.value.lifeUses = ''
  error.value = ''
}
function choose(id) {
  if (plan.value.type===id) return
  plan.value.type=id
  resetBudget()
}
function openSettings() {
  plan.value = {makingCost:'',lifeUses:'',...(props.quote.part.fixture || settings.value)}
  open('settings')
}
async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = e.message } finally { busy.value = false }
}
function disable() {
  return run(async()=>{
    await configure(null)
    back()
  })
}
function saveSettings() {
  return run(async()=>{
    const {mode,type,makingCost,lifeUses} = plan.value
    const next = {type,mode}
    if (String(makingCost).trim()) next.makingCost=amount(makingCost,'制作成本')
    if (String(lifeUses).trim()) next.lifeUses=count(lifeUses,'使用寿命')
    const previous = current.value?.type
    await configure(next)
    if (previous!==type) {
      actualCost.value = ''
      actualUses.value = ''
    }
    back()
  })
}
function preview() {
  return run(async()=>{
    const {part,toolpath} = props.quote
    result.value = await api('calibrate-fixture',{
      part,toolpath,rules:rules.value,actualCost:amount(actualCost.value,'实际工装夹具费'),
      actualUses:count(actualUses.value,'实际使用次数')
    })
    open('preview')
  })
}
function finish(action) {
  return run(async()=>{
    await action()
    emit('applied')
  })
}
function applyPreview() { return finish(()=>apply(result.value)) }
function refreshQuote() { return finish(refresh) }
function confirmUndo() {
  uni.showModal({
    title:'撤销最近一次校准？',
    content:'恢复这次录入前的夹具记录，已保存的历史报价保持原值。',
    confirmText:'撤销',
    success:answer=>{ if (answer.confirm) finish(undo) }
  })
}
</script>

<style>
.fixture-sheet { overflow-wrap: anywhere; }
.fixture-sheet .note { font-size: 13px; }
.fixture-pending { pointer-events: none; }
.fixture-heading,.fixture-card .row { flex-wrap: wrap; gap: 3px 8px; }
.fixture-heading { margin-bottom: 4px; }
.fixture-card { background: #f0f5ff; border-radius: 10px; padding: 11px 13px; margin: 10px 0 14px; color: #405375; font-size: 13px; line-height: 1.7; }
.fixture-card .caption { margin-top: 3px; }
.fixture-settings,.fixture-delta { border-top: 1px solid #dbe6fc; padding-top: 8px; margin-top: 8px; color: #185aee; }
.fixture-settings { width: 100%; font-size: 13px; }
.fixture-refresh { margin: -5px 0 12px; }
.fixture-types,.fixture-choices { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; margin: 10px 0; }
.fixture-choices { background: #f1f4f9; border-radius: 9px; padding: 3px; gap: 3px; }
.fixture-types button,.fixture-choices button { min-width: 0; min-height: 34px; justify-content: center; font-size: 13px; border-radius: 7px; color: #63718b; }
.fixture-types button { border: 1px solid #dce4ef; }
.fixture-types .fixture-selected { border-color: #2163f4; background: #edf4ff; color: #185aee; font-weight: 600; }
.fixture-choices .fixture-selected { color: #1d5ef0; background: #fff; box-shadow: 0 1px 4px rgba(25,47,93,.11); }
.fixture-fields { margin-top: 10px; }
.fixture-scope { margin-bottom: 8px; }
.fixture-estimate { color: #305b99; margin-top: 9px; line-height: 1.6; }
.fixture-comparison .fields { margin-top: 7px; }
.fixture-comparison .note { margin: 3px 0; }
.fixture-comparison .line-item { padding: 6px 0; flex-wrap: wrap; gap: 2px 8px; }
.fixture-subhead { margin-top: 12px; }
.fixture-money { font-size: 19px; line-height: 1.4; font-weight: 650; }
.fixture-blue { color: #185aee; }
.fixture-sheet .fixture-warning { color: #92540a; background: #fff7e7; border-radius: 8px; padding: 10px; margin-bottom: 12px; }
.fixture-error.error,.fixture-footer { margin: 0 0 10px; }
.fixture-record { padding-top: 12px; margin-top: 12px; border-top: 1px solid #e7eef7; }
.fixture-record .note { margin: 4px 0; }
.fixture-record .fixture-card { margin-bottom: 5px; }
@media(max-width:540px) {
  .fixture-apply.btn { padding: 0 6px; font-size: 14px; }
  .fixture-comparison .fields { font-size: 12px; }
}
</style>
