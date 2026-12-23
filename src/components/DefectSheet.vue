<template>
  <Sheet :key="page" :title="title" :locked="busy" @close="dismiss">
    <view class="defect-sheet" :class="{'defect-pending':busy}">
      <view v-if="page==='settings'">
        <view class="strong">报废与返工计价方式</view>
        <view class="defect-choices">
          <button class="defect-mode-auto" :class="{'defect-selected':mode==='auto'}" @tap="mode='auto'">优先用历史记录</button>
          <button class="defect-mode-budget" :class="{'defect-selected':mode==='budget'}" @tap="mode='budget'">只用基准估算</button>
        </view>
        <view class="note">{{mode==='auto'?'按材料、复杂度、精度、装夹次数和工序组合匹配历史数据，无匹配记录时按基准估算。':'按当前零件和工序的基准报废率、返工率及返工用时估算，保留本机历史记录。'}}</view>
        <view v-if="current" class="defect-card">
          <view class="strong">{{current.materialName}} · {{current.complexityName}}复杂度 · {{current.precisionName}}精度</view>
          <view>刀路报价 · {{quote.part.setups}} 次装夹 · {{current.operationCount}} 道工序</view>
          <view>{{current.operationSummary}}</view>
        </view>
        <view class="note tip">保存后本单和新订单都会使用此设置。如果其他费用已包含报废与返工成本，可关闭单独计费。</view>
        <button v-if="current" class="link defect-disable" @tap="disable">关闭单独计费并重算</button>
      </view>

      <view v-else-if="page==='history'">
        <view class="caption">本机最近 20 次录入。已保存的报价保留原估算结果。</view>
        <view v-for="(entry,i) in history" :key="entry.id" class="defect-record">
          <view class="strong">{{entry.name}} · 交付 {{entry.quantity}} 件</view>
          <view class="caption">{{stamp(entry.id)}} · {{entry.measurement.materialName}}{{entry.undone?' · 已撤销':''}}</view>
          <view class="caption">{{entry.measurement.complexityName}}复杂度 · {{entry.measurement.precisionName}}精度 · {{entry.measurement.operationSummary}}</view>
          <view class="note">{{countsLabel(entry.measurement)}}</view>
          <view v-if="entry.measurement.reworkCount" class="note">{{reworkLabel(entry.measurement)}}</view>
          <view class="defect-card">
            <view class="row between"><text>报废成本</text><text>¥{{money(entry.oldScrap)}} → ¥{{money(entry.newScrap)}}</text></view>
            <view class="row between"><text>返工成本</text><text>¥{{money(entry.oldRework)}} → ¥{{money(entry.newRework)}}</text></view>
            <view class="row between"><text>未税报价</text><text>¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</text></view>
          </view>
          <button v-if="i===0 && canUndo && !entry.undone" class="link defect-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
        </view>
      </view>

      <view v-else-if="page==='preview'" class="defect-comparison">
        <view class="strong">{{quote.part.name}} · 交付 {{quote.part.quantity}} 件</view>
        <view class="defect-card">
          <view class="caption">整批未税报价</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="defect-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>报废 ¥{{money(result.beforeQuote.cost.scrap)}}</view>
              <view>返工 ¥{{money(result.beforeQuote.cost.rework)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="defect-money defect-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>报废 ¥{{money(result.quote.cost.scrap)}}</view>
              <view>返工 ¥{{money(result.quote.cost.rework)}}</view>
            </view>
          </view>
          <view class="defect-delta">报价变化 {{delta}} · 交付数量不变</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note defect-warning">{{warning}}</view>
        <view class="strong">本批实测</view>
        <view class="note">{{countsLabel(measurement)}}</view>
        <view class="note">一次合格率 {{percent(measurement.firstPassPct)}} · 最终良品率 {{percent(measurement.yieldPct)}}</view>
        <view v-if="measurement.reworkCount" class="note">{{reworkLabel(measurement)}}</view>
        <view class="strong defect-subhead">本单估算 · 累计 {{adjusted.samples}} 批记录</view>
        <view class="line-item"><text>最终良品率</text><text>{{percent(original.yieldPct)}} → {{percent(adjusted.yieldPct)}}</text></view>
        <view class="line-item"><text>报废率</text><text>{{percent(original.scrapPct)}} → {{percent(adjusted.scrapPct)}}</text></view>
        <view class="line-item"><text>返工率</text><text>{{percent(original.reworkPct)}} → {{percent(adjusted.reworkPct)}}</text></view>
        <view class="line-item"><text>预计返工工时</text><text>{{digits(original.reworkMin,4)}} → {{digits(adjusted.reworkMin,4)}} 分钟</text></view>
      </view>

      <view v-else>
        <view class="row between defect-heading">
          <view class="strong">{{quote.part.name}} · 交付 {{quote.part.quantity}} 件</view>
          <button v-if="history.length" class="link defect-history-entry" @tap="open('history')">
            <UiIcon name="history" color="#2163f4" :size="16"/>校准记录 · {{history.length}}
          </button>
        </view>
        <view v-if="current" class="caption">{{current.materialName}} · {{current.complexityName}}复杂度 · {{current.precisionName}}精度</view>
        <view v-if="current" class="caption">{{current.estimated?'暂估 ':''}}{{current.operationCount}} 道工序 · {{current.operationSummary}}</view>
        <view class="defect-card">
          <view v-if="current">
            <view class="row between">
              <text>报废率 {{percent(current.scrapPct)}}</text><text class="strong">报废成本 ¥{{money(quote.cost.scrap)}}</text>
            </view>
            <view class="row between">
              <text>返工率 {{percent(current.reworkPct)}}</text><text class="strong">返工成本 ¥{{money(quote.cost.rework)}}</text>
            </view>
            <view class="caption">{{current.source==='actual'?'历史 '+current.samples+' 批':'基准估算'}} · 最终良品率 {{percent(current.yieldPct)}}</view>
          </view>
          <view v-else>本单未单独计入报废和返工成本。</view>
          <button class="row between defect-settings" @tap="openSettings">
            {{current?'修改报废与返工计价方式':'设置报废与返工并开启计费'}}<UiIcon name="right" color="#2163f4" :size="15"/>
          </button>
        </view>
        <button v-if="canRefresh" class="link defect-refresh" @tap="refreshQuote">按本机最新记录重算<UiIcon name="right" color="#2163f4" :size="14"/></button>
        <view v-if="current">
          <view class="fields three defect-counts">
            <view class="field defect-produced">
              <view class="label">实际投入</view>
              <NumBox v-model="draft.producedCount" integer suffix="件"/>
            </view>
            <view class="field defect-scrap">
              <view class="label">最终报废</view>
              <NumBox v-model="draft.scrapCount" integer suffix="件" placeholder="无填 0"/>
            </view>
            <view class="field defect-rework">
              <view class="label">返工合格</view>
              <NumBox v-model="draft.reworkCount" integer suffix="件" placeholder="无填 0"/>
            </view>
          </view>
          <view v-if="observed" class="caption defect-yield">一次合格率 {{percent(observed.firstPassPct)}} · 最终良品率 {{percent(observed.yieldPct)}}</view>
          <view v-if="hasRework">
            <view class="defect-choices">
              <button class="defect-basis-extra" :class="{'defect-selected':draft.costBasis==='extra'}" @tap="draft.costBasis='extra'">额外费用</button>
              <button class="defect-basis-total" :class="{'defect-selected':draft.costBasis==='total'}" @tap="draft.costBasis='total'">含工时总费用</button>
            </view>
            <view class="fields two">
              <view class="field defect-min">
                <view class="label">整批返工工时</view>
                <NumBox v-model="draft.reworkMin" suffix="分钟"/>
              </view>
              <view class="field defect-cost">
                <view class="label">{{draft.costBasis==='extra'?'额外返工费用':'返工总费用'}}</view>
                <NumBox v-model="draft.reworkCost" suffix="元" :placeholder="draft.costBasis==='extra'?'无则留空':'请输入'"/>
              </view>
            </view>
            <view class="caption defect-cost-note">{{draft.costBasis==='extra'?'仅填工时以外的费用，返工时间另按本单机时费率计价。':'填写已含工时的未税总费用。返工时间仅作记录，不再重复收费。'}}</view>
          </view>
          <view class="note tip">实际投入含补做件。返工后仍报废的只计入报废。同一件多次返工只计一件，用时和费用填合计。每批只录一次。</view>
        </view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error defect-error">{{error}}</view>
      <button v-if="page==='history'" class="btn line" :disabled="busy" @tap="back">返回报废与返工校准</button>
      <view v-else-if="page==='settings'" class="button-row">
        <button class="btn line" :disabled="busy" @tap="back">取消</button>
        <button class="btn primary defect-save-settings" :disabled="busy" @tap="saveSettings">{{busy?'正在保存…':'保存并重算'}}</button>
      </view>
      <view v-else-if="page==='preview'">
        <view class="caption defect-footer">应用后按材料、复杂度、精度、装夹次数和工序组合匹配历史记录，优先使用累计实测结果。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary defect-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="dismiss">关闭</button>
        <button v-if="current" class="btn primary defect-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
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
const {settings,rules,history,canUndo,canRefresh,configure,apply,undo,refresh} = inject('defectPricing')
const page = ref('input')
const titles = {input:'报废与返工成本校准',settings:'报废与返工设置',preview:'报废与返工校准预览',history:'报废与返工校准记录'}
const title = computed(()=>titles[page.value])
const busy = ref(false)
const error = ref('')
const current = computed(()=>props.quote.defectCost)
const mode = ref('auto')
const draft = ref(newDraft())
const hasRework = computed(()=>Number(draft.value.reworkCount)>0)
const result = shallowRef(null)
const measurement = computed(()=>result.value?.measurement)
const original = computed(()=>result.value?.beforeQuote.defectCost)
const adjusted = computed(()=>result.value?.quote.defectCost)
const delta = computed(()=>{
  const change = result.value.quote.cost.total-result.value.beforeQuote.cost.total
  return (change>0?'+':change<0?'−':'') + '¥' + money(Math.abs(change))
})
const observed = computed(()=>{
  const {producedCount,scrapCount,reworkCount} = draft.value
  if (![producedCount,scrapCount,reworkCount].every(v=>/^\d+$/.test(String(v)))) return null
  const input = Number(producedCount)
  const good = input - Number(scrapCount)
  if (!input || good<Number(reworkCount)) return null
  return {firstPassPct:(good-Number(reworkCount))*100/input,yieldPct:good*100/input}
})
function newDraft() {
  return {producedCount:props.quote.part.quantity,scrapCount:'',reworkCount:'',reworkMin:'',reworkCost:'',costBasis:'extra'}
}
function percent(value) {
  return value==null?'—':digits(value,4)+'%'
}
function countsLabel(m) {
  return '投入 '+m.producedCount+' 件 · 报废 '+m.scrapCount+' 件 · 返工合格 '+m.reworkCount+' 件'
}
function reworkLabel(m) {
  return '返工 '+digits(m.reworkMin,4)+' 分钟 · '+(m.costBasis==='extra'?'额外费用':'含工时总费用')+' ¥'+money(m.reworkCost)
}
function count(raw,label,min=0) {
  const text = String(raw ?? '').trim()
  if (!/^\d+$/.test(text) || Number(text)<min || Number(text)>1e6) throw new Error(label+'应为 '+min+' 至 1000000 的整数')
  return Number(text)
}
function amount(raw,label,max,places) {
  const text = String(raw ?? '').trim()
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || (text.split('.')[1] || '').length>places) {
    throw new Error(label+'应为非负数，最多保留 '+places+' 位小数')
  }
  if (Number(text)>max) throw new Error(label+'不能超过 '+max)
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
  mode.value = (props.quote.part.defect || settings.value).mode
  open('settings')
}
async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = e.message } finally { busy.value = false }
}
function update(config) {
  return run(async()=>{
    await configure(config)
    draft.value = newDraft()
    back()
  })
}
function disable() { return update(null) }
function saveSettings() { return update({mode:mode.value}) }
function preview() {
  return run(async()=>{
    const {part,toolpath} = props.quote
    const d = draft.value
    const producedCount = count(d.producedCount,'实际投入',1)
    const scrapCount = count(d.scrapCount,'最终报废件数')
    const reworkCount = count(d.reworkCount,'返工合格件数')
    if (scrapCount+reworkCount>producedCount) throw new Error('报废件数与返工合格件数之和不能超过实际投入')
    const costBasis = reworkCount ? d.costBasis : 'extra'
    const reworkMin = reworkCount ? amount(d.reworkMin,'返工工时',1e7,4) : 0
    const reworkCost = !reworkCount || (costBasis==='extra' && !String(d.reworkCost).trim()) ? 0 :
      amount(d.reworkCost,'返工费用',1e9,2)
    result.value = await api('calibrate-defect',{
      part,toolpath,rules:rules.value,producedCount,scrapCount,reworkCount,reworkMin,reworkCost,costBasis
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
    content:'恢复本次录入前的报废与返工记录，已保存的历史报价保持原值。',
    confirmText:'撤销',
    success:answer=>{ if (answer.confirm) finish(undo) }
  })
}
</script>

<style>
.defect-sheet { overflow-wrap: anywhere; }
.defect-sheet .note { font-size: 13px; }
.defect-pending { pointer-events: none; }
.defect-heading,.defect-card .row { flex-wrap: wrap; gap: 2px 8px; }
.defect-heading { margin-bottom: 4px; }
.defect-card { background: #f0f5ff; border-radius: 10px; padding: 11px 13px; margin: 10px 0 14px; color: #405375; font-size: 13px; line-height: 1.7; }
.defect-card .strong { color: #1b2f52; }
.defect-settings,.defect-delta { border-top: 1px solid #dbe6fc; padding-top: 8px; margin-top: 8px; color: #185aee; }
.defect-settings { width: 100%; font-size: 13px; }
.defect-refresh { margin: -5px 0 12px; }
.defect-choices { display: flex; background: #f1f4f9; padding: 3px; gap: 3px; border-radius: 9px; margin: 11px 0; }
.defect-choices button { flex: 1; min-width: 0; min-height: 34px; justify-content: center; font-size: 13px; border-radius: 7px; color: #63718b; text-align: center; }
.defect-choices .defect-selected { color: #1d5ef0; background: #fff; box-shadow: 0 1px 4px rgba(25,47,93,.11); }
.defect-sheet .defect-counts { gap: 10px; }
.defect-cost-note,.defect-yield { margin-top: 7px; line-height: 1.6; }
.defect-yield { color: #305b99; }
.defect-comparison .fields { margin-top: 7px; }
.defect-comparison .note { margin: 3px 0; }
.defect-comparison .line-item { padding: 6px 0; }
.defect-subhead { margin-top: 12px; }
.defect-money { font-size: 19px; line-height: 1.4; font-weight: 650; }
.defect-blue { color: #185aee; }
.defect-sheet .defect-warning { color: #92540a; background: #fff7e7; border-radius: 8px; padding: 10px; margin-bottom: 12px; }
.defect-error.error,.defect-footer { margin: 0 0 10px; }
.defect-record { padding-top: 12px; margin-top: 12px; border-top: 1px solid #e7eef7; }
.defect-record .note { margin: 4px 0; }
.defect-record .defect-card { margin-bottom: 5px; }
@media(max-width:540px) {
  .defect-apply.btn { padding: 0 6px; font-size: 14px; }
  .defect-comparison .fields { font-size: 12px; }
  .defect-sheet .defect-counts { gap: 7px; }
}
</style>
