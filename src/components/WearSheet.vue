<template>
  <Sheet :key="mode" :title="title" :locked="busy" @close="dismiss">
    <view class="wear-sheet">
      <view v-if="mode==='history'">
        <view class="caption">按录入时间排列。已保存的历史报价保留原刀具费。</view>
        <view class="wear-record" v-for="(entry,i) in history" :key="entry.id">
          <view class="strong">{{entry.materialName}} · {{toolLabel(entry.measurement)}}</view>
          <view class="caption">{{entry.name}} · {{stamp(entry.id)}}{{entry.undone?' · 已撤销':''}}</view>
          <view class="note">{{entry.measurement.pieces}} 件 · {{entry.measurement.actualCutMin?'实测':'估算'}}净切削 {{digits(entry.measurement.cutMin,6)}} 分钟</view>
          <view class="note">实耗 {{digits(entry.measurement.actualConsumption,6)}} 把 · 合计 ¥{{money(entry.measurement.actualCost)}}</view>
          <view class="wear-card">
            <view>{{entry.quantity}} 件刀具费　¥{{money(entry.oldWear)}} → ¥{{money(entry.newWear)}}</view>
            <view>整批未税报价　¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</view>
          </view>
          <button v-if="i===0 && canUndo && !entry.undone" class="link wear-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
        </view>
      </view>

      <view v-else-if="mode==='choose'">
        <view class="caption">{{materialName}} · {{quote.part.quantity}} 件 · 选择本次实测的刀具</view>
        <button v-for="(row,i) in groups" :key="i" class="wear-group" :class="{'wear-active':selected===i}" @tap="selectGroup(i)">
          <view class="wear-group-info">
            <view class="row between"><text class="strong">{{toolLabel(row)}}</text><text>¥{{money(row.cost)}}</text></view>
            <view class="caption">净切削 {{digits(row.cutMin,4)}} 分钟 · {{digits(row.consumption,6)}} 把{{row.estimated?' · 估算选刀':''}}</view>
          </view>
          <UiIcon :name="selected===i?'check':'right'" :color="selected===i?'#2163f4':'#8999b1'" :size="17"/>
        </button>
      </view>

      <view v-else-if="mode==='settings'">
        <view class="strong">{{materialName}} · {{toolLabel(group)}}</view>
        <view class="note">本单 {{quote.part.quantity}} 件，该刀具净切削 {{digits(group.cutMin,6)}} 分钟。</view>
        <view class="fields two gap-top">
          <view class="field wear-life">
            <view class="label">刀具寿命</view>
            <NumBox v-model="life" suffix="分钟/把"/>
          </view>
          <view class="field wear-price">
            <view class="label">刀具单价</view>
            <NumBox v-model="price" suffix="元/把"/>
          </view>
        </view>
        <view class="note tip">刀具费按净切削时间除以寿命，再乘单价计算。请统一使用同一种计量单位，避免与机时费中的刀具费用重复。</view>
        <view class="note">修改只作用于本单的这组刀具。应用实际消耗校准后，新订单才能复用校准结果。</view>
      </view>

      <view v-else-if="mode==='preview'" class="wear-comparison">
        <view class="strong">{{materialName}} · {{toolLabel(measurement)}}</view>
        <view class="wear-card">
          <view class="caption">整批未税报价 · {{quote.part.quantity}} 件</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="wear-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>刀具费 ¥{{money(result.beforeQuote.cost.wear)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="wear-money wear-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>刀具费 ¥{{money(result.quote.cost.wear)}}</view>
            </view>
          </view>
          <view class="wear-delta">报价变化 {{delta}} · 工时不变</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note wear-warning">{{warning}}</view>
        <view class="strong">所选刀具 · 实测 {{measurement.pieces}} 件</view>
        <view v-if="measurement.actualCutMin" class="line-item"><text>净切削（分钟）</text><text>{{digits(measurement.estimatedCutMin,6)}} → {{digits(measurement.cutMin,6)}}</text></view>
        <view v-else class="line-item"><text>预估净切削</text><text>{{digits(measurement.cutMin,6)}} 分钟</text></view>
        <view class="line-item"><text>预估 → 实耗</text><text>{{digits(measurement.estimatedConsumption,6)}} → {{digits(measurement.actualConsumption,6)}} 把</text></view>
        <view class="line-item"><text>预估 → 实付</text><text>¥{{money(measurement.estimatedCost)}} → ¥{{money(measurement.actualCost)}}</text></view>
        <view class="strong gap-top">同规格累计校准 · {{measurement.samples}} 批</view>
        <view class="line-item"><text>寿命（分钟/把）</text><text>{{digits(group.lifeMin,4)}} → {{digits(adjusted.lifeMin,4)}}</text></view>
        <view class="line-item"><text>单价（元/把）</text><text>{{digits(group.unitPrice,4)}} → {{digits(adjusted.unitPrice,4)}}</text></view>
        <view class="line-item"><text>本单该刀具费用</text><text>¥{{money(group.cost)}} → ¥{{money(adjusted.cost)}}</text></view>
      </view>

      <view v-else :class="{'wear-pending':busy}">
        <view class="row between wear-heading">
          <view class="strong">{{materialName}} · {{quote.part.quantity}} 件</view>
          <button v-if="history.length" class="link wear-history-entry" :disabled="busy" @tap="open('history')">
            <UiIcon name="history" color="#2163f4" :size="16"/>校准记录 · {{history.length}}
          </button>
        </view>
        <view v-if="!quote.wearCost" class="note tip">当前报价未单独计入刀具损耗。可按本机记录重算，原报价记录保持不变。</view>
        <view v-else-if="!group" class="note tip">当前没有可计费的净切削时间。请核对零件参数或先生成刀路。</view>
        <view v-else>
          <view class="caption">{{quote.part.name}} · {{groups.length}} 组刀具 · 整批刀具费 ¥{{money(quote.cost.wear)}}</view>
          <view class="wear-card">
            <button class="row between wear-choose" :disabled="busy" @tap="open('choose')">
              <text class="strong">{{toolLabel(group)}}</text>
              <view class="row wear-blue">{{groups.length>1?'切换刀具':'查看刀具'}}<UiIcon name="down" color="#2163f4" :size="16"/></view>
            </button>
            <view class="caption wear-source">{{source}}</view>
            <view class="row between wear-current"><text>本单净切削</text><text>{{digits(group.cutMin,4)}} 分钟</text></view>
            <view class="row between wear-current"><text>预估消耗</text><text>{{digits(group.consumption,6)}} 把 · ¥{{money(group.cost)}}</text></view>
            <button class="row between wear-settings" :disabled="busy" @tap="edit">
              <text>寿命 {{digits(group.lifeMin,4)}} 分钟 · {{digits(group.unitPrice,4)}} 元/把</text>
              <view class="row wear-blue">修改<UiIcon name="right" color="#2163f4" :size="15"/></view>
            </button>
          </view>
          <view v-if="group.estimated" class="caption wear-advice">选刀为估算值，请核对刀具类型与刀径。</view>
          <view class="fields two wear-fields">
            <view class="field wear-pieces">
              <view class="label">实测件数</view>
              <NumBox v-model="draft.pieces" integer suffix="件"/>
            </view>
            <view class="field wear-cut">
              <view class="label">净切削时间（选填）</view>
              <NumBox v-model="draft.cut" suffix="分钟" :placeholder="cutHint"/>
            </view>
            <view class="field wear-consumption">
              <view class="label">实际刀具消耗量</view>
              <NumBox v-model="draft.consumption" suffix="把" placeholder="可填小数"/>
            </view>
            <view class="field wear-cost-input">
              <view class="label">实际刀具费用</view>
              <NumBox v-model="draft.cost" suffix="元" placeholder="未税合计"/>
            </view>
          </view>
          <view class="note tip">只填所选刀具的实测合计值。可转位刀具按一套可用刃折算为一把。净切削时间不含换刀和快移，留空按单件估时乘实测件数计算。</view>
        </view>
        <view v-if="canRefresh || !quote.wearCost">
          <view v-if="group" class="caption">按最新记录重算会清除本单手填的刀具寿命和单价。</view>
          <button class="link wear-refresh" :disabled="busy" @tap="refreshQuote">按最新刀具记录重算<UiIcon name="right" color="#2163f4" :size="14"/></button>
        </view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error wear-error">{{error}}</view>
      <button v-if="mode==='history' || mode==='choose'" class="btn line" :disabled="busy" @tap="back">返回刀具校准</button>
      <view v-else-if="mode==='settings'" class="button-row">
        <button class="btn line" :disabled="busy" @tap="back">取消</button>
        <button class="btn primary wear-save-settings" :disabled="busy" @tap="saveSettings">{{busy?'正在计算…':'更新报价'}}</button>
      </view>
      <view v-else-if="mode==='preview'">
        <view class="caption wear-footer">应用后，同材料、同类型、同刀径的订单可复用。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary wear-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="dismiss">取消</button>
        <button v-if="group" class="btn primary wear-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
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

const props = defineProps({quote:Object, materialName:String})
const emit = defineEmits(['close','applied'])
const {rules,history,canUndo,canRefresh,apply,undo,refresh,adjust} = inject('wearPricing')
const mode = ref('input')
const labels = {input:'刀具损耗校准',choose:'选择刀具',settings:'本单刀具设置',preview:'刀具损耗校准预览',history:'刀具校准记录'}
const title = computed(() => labels[mode.value])
const error = ref('')
const busy = ref(false)
const selected = ref(0)
const groups = computed(() => props.quote.wearCost?.groups || [])
const group = computed(() => groups.value[selected.value])
// 同一次打开中按刀具分开保留草稿，切换刀具不带入其他刀具的实测数据。
const entries = ref(groups.value.map(() => ({pieces:props.quote.part.quantity,cut:'',consumption:'',cost:''})))
const draft = computed(() => entries.value[selected.value])
const life = ref('')
const price = ref('')
const result = shallowRef(null)
const measurement = computed(() => result.value?.measurement)
const adjusted = computed(() => result.value?.quote.wearCost.groups.find(g =>
  g.toolType===measurement.value.toolType && g.diameterMm===measurement.value.diameterMm))
const toolLabel = row => row.toolName + ' Ø' + row.diameterMm + ' mm'
const source = computed(() => {
  const row = group.value
  const steps = row.operationNumbers?.length ? '工步 ' + row.operationNumbers.join('、') : '工步待核对'
  return steps + ' · ' + (row.manual ? '本单设置' : row.samples ? '已校准 '+row.samples+' 批' : '默认参数')
})
function validPieces(value) {
  return /^\d+$/.test(String(value).trim()) && Number(value)>=1 && Number(value)<=10000
}
const cutHint = computed(() => validPieces(draft.value.pieces)
  ? '预计 '+digits(group.value.cutMinPerPiece*Number(draft.value.pieces),4) : '按件估算')
const delta = computed(() => {
  const change = result.value.quote.cost.total - result.value.beforeQuote.cost.total
  return (change>0?'+':change<0?'−':'') + '¥' + money(Math.abs(change))
})

function open(next) {
  mode.value = next
  error.value = ''
}
function back() {
  open('input')
  result.value = null
}
function dismiss() {
  if (mode.value==='input') emit('close')
  else back()
}
function selectGroup(i) {
  selected.value = i
  back()
}
function edit() {
  life.value = Number(group.value.lifeMin.toFixed(6))
  price.value = Number(group.value.unitPrice.toFixed(2))
  open('settings')
}
function decimal(raw,label,places) {
  const text = String(raw).trim()
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || Number(text)<=0 || (text.split('.')[1]||'').length>places) {
    throw new Error(label+'应大于 0，最多保留 '+places+' 位小数')
  }
  return Number(text)
}
async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = e.message } finally { busy.value = false }
}
function saveSettings() {
  return run(async () => {
    const lifeMin = decimal(life.value,'刀具寿命',6)
    const unitPrice = decimal(price.value,'刀具单价',2)
    if (lifeMin>1000000 || unitPrice>1000000) throw new Error('刀具寿命和单价均不能超过 1000000')
    await adjust(group.value,{lifeMin,unitPrice})
    back()
  })
}
function preview() {
  return run(async () => {
    const {part,toolpath} = props.quote
    const {toolType,diameterMm} = group.value
    const {pieces,consumption,cost,cut} = draft.value
    if (!validPieces(pieces)) throw new Error('实测件数应为 1 至 10000 的整数')
    const data = {part,toolpath,rules:rules.value,toolType,diameterMm,pieces:Number(pieces),
      actualConsumption:decimal(consumption,'实际刀具消耗量',6),actualCost:decimal(cost,'实际刀具费用',2)}
    if (String(cut).trim()) data.actualCutMin = decimal(cut,'实测净切削时间',6)
    result.value = await api('calibrate-wear',data)
    open('preview')
  })
}
function applyPreview() {
  return run(() => {
    apply(result.value)
    emit('applied')
  })
}
function refreshQuote() {
  return run(async () => {
    await refresh()
    emit('applied')
  })
}
function confirmUndo() {
  uni.showModal({
    title:'撤销最近一次刀具校准？',
    content:'恢复校准前的刀具记录，已保存的历史报价保持原值。',
    confirmText:'撤销',
    success:answer => {
      if (answer.confirm) run(async () => {
        await undo()
        emit('applied')
      })
    }
  })
}
</script>

<style>
.wear-sheet { overflow-wrap: anywhere; }
.wear-sheet .note { font-size: 13px; }
.wear-pending { pointer-events: none; }
.wear-heading,.wear-current,.wear-group-info .row { flex-wrap: wrap; gap: 2px 8px; }
.wear-heading { margin-bottom: 3px; }
.wear-card { background: #f0f5ff; border-radius: 10px; padding: 11px 13px; margin: 10px 0 13px; color: #405375; font-size: 13px; }
.wear-choose,.wear-settings { width: 100%; gap: 8px; }
.wear-choose .strong,.wear-current text:last-child { color: #1b2f52; font-weight: 600; }
.wear-blue,.wear-delta { color: #185aee; }
.wear-choose .wear-blue,.wear-settings .wear-blue { flex-shrink: 0; gap: 3px; }
.wear-source { margin: 3px 0 6px; }
.wear-current { line-height: 1.75; }
.wear-settings { border-top: 1px solid #dbe6fc; padding-top: 8px; margin-top: 8px; font-size: 13px; }
.wear-advice { margin: -3px 0 12px; color: #92540a; }
.wear-fields { row-gap: 12px; }
.wear-group { width: 100%; padding: 12px 0; border-bottom: 1px solid #e7eef7; gap: 12px; }
.wear-group-info { flex: 1; min-width: 0; }
.wear-group-info .caption,.wear-record .caption { margin: 4px 0; }
.wear-group.wear-active { color: #2163f4; }
.wear-record { padding-top: 12px; margin-top: 12px; border-top: 1px solid #e7eef7; }
.wear-record .wear-card { line-height: 1.7; margin-bottom: 5px; }
.wear-comparison .fields { margin-top: 7px; }
.wear-comparison .line-item { padding: 7px 0; }
.wear-comparison .gap-top { margin-top: 14px; }
.wear-money { font-size: 19px; font-weight: 650; margin: 1px 0; }
.wear-delta { border-top: 1px solid #dbe6fc; padding-top: 8px; margin-top: 8px; }
.wear-warning { color: #92540a; background: #fff7e7; border-radius: 8px; padding: 10px; margin-bottom: 12px; }
.wear-error.error,.wear-footer { margin: 0 0 10px; }
@media(max-width:540px) {
  .wear-apply.btn { padding: 0 6px; font-size: 14px; }
  .wear-comparison .fields { font-size: 12px; }
}
</style>
