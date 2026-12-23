<template>
  <Sheet :key="page" :title="titles[page]" :locked="busy" @close="dismiss">
    <view class="recovery-sheet" :class="{'recovery-pending':busy}">
      <view v-if="page==='settings'">
        <view class="strong">{{materialLabel}}回收计价方式</view>
        <view class="recovery-choices">
          <button class="recovery-mode-auto" :class="{'recovery-selected':plan.mode==='auto'}" @tap="plan.mode='auto'">优先用历史记录</button>
          <button class="recovery-mode-budget" :class="{'recovery-selected':plan.mode==='budget'}" @tap="plan.mode='budget'">只用预算</button>
        </view>
        <view class="note">{{plan.mode==='auto'?'按同一材料牌号的累计实测数据计算回收率和单价。没有记录时，使用下方预算。':'本单及该材料的新订单按下方预算抵扣，保留本机实测记录。'}}</view>
        <view class="fields two recovery-fields">
          <view class="field recovery-rate">
            <view class="label">预算回收率</view>
            <NumBox v-model="plan.ratePct" suffix="%"/>
          </view>
          <view class="field recovery-price">
            <view class="label">预算回收单价</view>
            <NumBox v-model="plan.pricePerKg" suffix="元/kg"/>
          </view>
        </view>
        <view class="caption recovery-precision">回收率和单价最多保留 4 位小数，单价不超过 10,000 元/kg。</view>
        <view class="note tip">理论废料包含合格件切屑和报废件的全部毛坯重量。乘以回收率和回收单价后，收益从材料费中抵扣，最低扣至 0 元。</view>
        <view class="note recovery-scope">开启或关闭抵扣会影响本单和所有材料的新订单。预算值和校准记录按材料牌号分别保存。</view>
        <button v-if="current" class="link recovery-disable" @tap="disable">关闭回收抵扣并重算</button>
      </view>

      <view v-else-if="page==='history'">
        <view class="caption">本机最近 20 次录入。已保存的报价保留原估算结果。</view>
        <view v-for="(entry,i) in history" :key="entry.id" class="recovery-record">
          <view class="strong">{{entry.name}} · 交付 {{entry.quantity}} 件</view>
          <view class="caption">{{stamp(entry.id)}} · {{entry.measurement.materialName}}{{entry.undone?' · 已撤销':''}}</view>
          <view class="note">{{batchLabel(entry.measurement)}}</view>
          <view class="note">{{receiptLabel(entry.measurement)}}</view>
          <view class="recovery-card">
            <view class="row between"><text>回收抵扣</text><text>¥{{money(entry.oldCredit)}} → ¥{{money(entry.newCredit)}}</text></view>
            <view class="row between"><text>净材料费</text><text>¥{{money(entry.oldMaterial)}} → ¥{{money(entry.newMaterial)}}</text></view>
            <view class="row between"><text>未税报价</text><text>¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</text></view>
          </view>
          <button v-if="i===0 && canUndo && !entry.undone" class="link recovery-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
        </view>
      </view>

      <view v-else-if="page==='preview'" class="recovery-comparison">
        <view class="strong">{{quote.part.name}} · 交付 {{quote.part.quantity}} 件</view>
        <view class="recovery-card">
          <view class="caption">整批未税报价</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="recovery-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>抵扣 ¥{{money(original.credit)}}</view>
              <view>净材料费 ¥{{money(original.netMaterial)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="recovery-money recovery-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>抵扣 ¥{{money(adjusted.credit)}}</view>
              <view>净材料费 ¥{{money(adjusted.netMaterial)}}</view>
            </view>
          </view>
          <view class="recovery-delta">报价变化 {{delta}} · 抵扣前材料费 ¥{{money(adjusted.grossMaterial)}}</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note recovery-warning">{{warning}}</view>
        <view class="strong">本批实测 · {{measurement.materialName}}</view>
        <view class="note">{{batchLabel(measurement)}}</view>
        <view class="note">{{receiptLabel(measurement)}}</view>
        <view class="strong recovery-subhead">本单估算 · 累计 {{adjusted.samples}} 批记录</view>
        <view class="line-item"><text>回收率</text><text>{{percent(original.ratePct)}} → {{percent(adjusted.ratePct)}}</text></view>
        <view class="line-item"><text>回收单价</text><text>{{price(original.pricePerKg)}} → {{price(adjusted.pricePerKg)}} 元/kg</text></view>
        <view class="line-item"><text>预计回收</text><text>{{digits(original.recoveredKg,6)}} → {{digits(adjusted.recoveredKg,6)}} kg</text></view>
        <view v-if="adjusted.capped" class="line-item"><text>预计回收收益</text><text>¥{{money(adjusted.revenue)}}</text></view>
      </view>

      <view v-else>
        <view class="row between recovery-heading">
          <view class="strong">{{quote.part.name}} · 交付 {{quote.part.quantity}} 件</view>
          <button v-if="history.length" class="link recovery-history-entry" @tap="open('history')">
            <UiIcon name="history" color="#2163f4" :size="16"/>校准记录 · {{history.length}}
          </button>
        </view>
        <view v-if="current" class="caption">{{current.materialName}} · 单件毛坯 {{digits(current.blankKg,6)}} kg，成品 {{digits(current.finishedKg,6)}} kg</view>
        <view class="recovery-card">
          <view v-if="current">
            <view class="row between">
              <text>预计回收 {{digits(current.recoveredKg,5)}} kg</text>
              <text class="strong recovery-credit">抵扣 ¥{{money(current.credit)}}</text>
            </view>
            <view class="row between">
              <text>回收率 {{percent(current.ratePct)}}</text>
              <text>单价 {{price(current.pricePerKg)}} 元/kg</text>
            </view>
            <view class="caption">{{current.source==='actual'?'历史 '+current.samples+' 批':'预算价'}} · 净材料费 ¥{{money(current.netMaterial)}}{{current.capped?' · 已抵至上限':''}}</view>
          </view>
          <view v-else>{{materialLabel}}本单未抵扣废料回收收益。</view>
          <button class="row between recovery-settings" @tap="openSettings">
            {{current?'设置回收率与单价':'设置回收参数并开启抵扣'}}<UiIcon name="right" color="#2163f4" :size="15"/>
          </button>
        </view>
        <button v-if="canRefresh" class="link recovery-refresh" @tap="refreshQuote">按本机最新记录重算<UiIcon name="right" color="#2163f4" :size="14"/></button>
        <view v-if="current">
          <view class="strong">录入实际回收数据</view>
          <view class="fields two recovery-fields">
            <view class="field recovery-produced">
              <view class="label">实际投入（含补做）</view>
              <NumBox v-model="draft.producedCount" integer suffix="件"/>
            </view>
            <view class="field recovery-scrap">
              <view class="label">最终报废</view>
              <NumBox v-model="draft.scrapCount" integer suffix="件" placeholder="无填 0"/>
            </view>
            <view class="field recovery-weight">
              <view class="label">实际回收净重</view>
              <NumBox v-model="draft.actualWeightKg" suffix="kg" placeholder="无填 0"/>
            </view>
            <view class="field recovery-amount">
              <view class="label">实际回收总金额</view>
              <NumBox v-model="draft.actualAmount" suffix="元" placeholder="无填 0"/>
            </view>
          </view>
          <view v-if="batchEstimate" class="caption recovery-estimate">{{batchEstimate}}</view>
          <view class="note tip">每批只录一次。净重含切屑和报废件，扣除容器和切削液，金额填整批未税收入。这里仅校准回收率和单价，报废率保持不变。</view>
        </view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error recovery-error">{{error}}</view>
      <button v-if="page==='history'" class="btn line" :disabled="busy" @tap="back">返回废料回收校准</button>
      <view v-else-if="page==='settings'" class="button-row">
        <button class="btn line" :disabled="busy" @tap="back">取消</button>
        <button class="btn primary recovery-save-settings" :disabled="busy" @tap="saveSettings">{{busy?'正在保存…':'保存并重算'}}</button>
      </view>
      <view v-else-if="page==='preview'">
        <view class="caption recovery-footer">应用后，同牌号材料优先采用本机累计实测数据。其他材料的回收记录保持不变。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary recovery-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="dismiss">关闭</button>
        <button v-if="current" class="btn primary recovery-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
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

const props = defineProps({quote:Object,materialName:String})
const emit = defineEmits(['close','applied'])
const {settings,rules,history,canUndo,canRefresh,configure,apply,undo,refresh} = inject('recoveryPricing')
const page = ref('input')
const titles = {input:'废料回收收益校准',settings:'废料回收设置',preview:'废料回收校准预览',history:'废料回收校准记录'}
const busy = ref(false)
const error = ref('')
const current = computed(()=>props.quote.recoveryCost)
const materialLabel = computed(()=>{
  const name = current.value?.materialName || props.materialName
  return name ? name+' · ' : ''
})
const plan = ref({})
const draft = ref({producedCount:props.quote.part.quantity,scrapCount:0,actualWeightKg:'',actualAmount:''})
const result = shallowRef(null)
const measurement = computed(()=>result.value?.measurement)
const original = computed(()=>result.value?.beforeQuote.recoveryCost)
const adjusted = computed(()=>result.value?.quote.recoveryCost)
const delta = computed(()=>{
  const change = result.value.quote.cost.total-result.value.beforeQuote.cost.total
  return (change>0?'+':change<0?'−':'') + '¥' + money(Math.abs(change))
})
const batchEstimate = computed(()=>{
  const {producedCount,scrapCount,actualWeightKg} = draft.value
  if (!current.value || ![producedCount,scrapCount].every(n=>/^\d+$/.test(String(n)))) return ''
  const count = Number(producedCount)
  const good = count - Number(scrapCount)
  if (!count || good<0) return ''
  const kg = Number((count*current.value.blankKg - good*current.value.finishedKg).toFixed(8))
  const hint = '本批理论废料 '+digits(kg,8)+' kg'
  if (!kg || !String(actualWeightKg).trim() || !Number.isFinite(Number(actualWeightKg))) return hint
  return hint+' · 回收率 '+percent(100*Number(actualWeightKg)/kg)
})
function percent(value) {
  return value==null?'—':digits(value,4)+'%'
}
function price(value) {
  return value==null?'—':digits(value,4)
}
function batchLabel(m) {
  return '投入 '+m.producedCount+' 件 · 报废 '+m.scrapCount+' 件 · 理论废料 '+digits(m.theoreticalKg,6)+' kg'
}
function receiptLabel(m) {
  return '回收 '+digits(m.actualWeightKg,6)+' kg（'+percent(m.ratePct)+'） · 收入 ¥'+money(m.actualAmount)
}
function count(raw,label,min=0) {
  const text = String(raw ?? '').trim()
  if (!/^\d+$/.test(text) || Number(text)<min || Number(text)>1e6) throw new Error(label+'应为 '+min+' 至 1000000 的整数')
  return Number(text)
}
function amount(raw,label,places) {
  const text = String(raw ?? '').trim()
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) throw new Error(label+'应为非负数')
  if (places && (text.split('.')[1] || '').length>places) throw new Error(label+'最多保留 '+places+' 位小数')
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
function openSettings() {
  plan.value = {...(props.quote.part.recovery || settings.value)}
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
    const {mode,ratePct,pricePerKg} = plan.value
    const rate = amount(ratePct,'预算回收率',4)
    if (rate>100) throw new Error('预算回收率不能超过 100%')
    const unit = amount(pricePerKg,'预算回收单价',4)
    if (unit>10000) throw new Error('预算回收单价不能超过 10,000 元/kg')
    await configure({mode,ratePct:rate,pricePerKg:unit})
    back()
  })
}
function preview() {
  return run(async()=>{
    const {part,toolpath} = props.quote
    const d = draft.value
    const producedCount = count(d.producedCount,'实际投入',1)
    const scrapCount = count(d.scrapCount,'最终报废件数')
    if (scrapCount>producedCount) throw new Error('最终报废件数不能超过实际投入')
    const actualWeightKg = amount(d.actualWeightKg,'实际回收净重',6)
    const actualAmount = amount(d.actualAmount,'实际回收总金额',2)
    if (!actualWeightKg && actualAmount) throw new Error('实际回收净重为 0 时，回收金额应为 0')
    result.value = await api('calibrate-recovery',{
      part,toolpath,rules:rules.value,producedCount,scrapCount,actualWeightKg,actualAmount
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
    content:'恢复本次录入前的废料回收记录，已保存的历史报价保持原值。',
    confirmText:'撤销',
    success:answer=>{ if (answer.confirm) finish(undo) }
  })
}
</script>

<style>
.recovery-sheet { overflow-wrap: anywhere; }
.recovery-sheet .note { font-size: 13px; }
.recovery-pending { pointer-events: none; }
.recovery-heading,.recovery-card .row { flex-wrap: wrap; gap: 2px 8px; }
.recovery-heading { margin-bottom: 4px; }
.recovery-card { background: #f0f5ff; border-radius: 10px; padding: 11px 13px; margin: 10px 0 14px; color: #405375; font-size: 13px; line-height: 1.7; }
.recovery-credit { color: #087960; }
.recovery-settings,.recovery-delta { border-top: 1px solid #dbe6fc; padding-top: 8px; margin-top: 8px; color: #185aee; }
.recovery-settings { width: 100%; font-size: 13px; }
.recovery-refresh { margin: -5px 0 12px; }
.recovery-choices { display: flex; background: #f1f4f9; padding: 3px; gap: 3px; border-radius: 9px; margin: 11px 0; }
.recovery-choices button { flex: 1; min-width: 0; min-height: 34px; justify-content: center; font-size: 13px; border-radius: 7px; color: #63718b; text-align: center; }
.recovery-choices .recovery-selected { color: #1d5ef0; background: #fff; box-shadow: 0 1px 4px rgba(25,47,93,.11); }
.recovery-fields { margin-top: 10px; }
.recovery-precision { margin-top: 8px; }
.recovery-scope { margin-bottom: 8px; }
.recovery-estimate { color: #305b99; margin-top: 9px; line-height: 1.6; }
.recovery-comparison .fields { margin-top: 7px; }
.recovery-comparison .note { margin: 3px 0; }
.recovery-comparison .line-item { padding: 6px 0; }
.recovery-subhead { margin-top: 12px; }
.recovery-money { font-size: 19px; line-height: 1.4; font-weight: 650; }
.recovery-blue { color: #185aee; }
.recovery-sheet .recovery-warning { color: #92540a; background: #fff7e7; border-radius: 8px; padding: 10px; margin-bottom: 12px; }
.recovery-error.error,.recovery-footer { margin: 0 0 10px; }
.recovery-record { padding-top: 12px; margin-top: 12px; border-top: 1px solid #e7eef7; }
.recovery-record .note { margin: 4px 0; }
.recovery-record .recovery-card { margin-bottom: 5px; }
@media(max-width:540px) {
  .recovery-apply.btn { padding: 0 6px; font-size: 14px; }
  .recovery-comparison .fields { font-size: 12px; }
}
</style>
