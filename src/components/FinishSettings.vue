<template>
  <Sheet title="本单表面处理设置" :locked="busy" @close="emit('close')">
    <view class="finish-setting-summary">
      <view class="strong">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
      <view class="note">当前整批 {{digits(detail.totalAreaDm2,6)}} dm²，表面处理费 ¥{{money(quote.cost.finish)}}</view>
    </view>
    <view class="field finish-area-edit">
      <view class="label">单件处理面积</view>
      <NumBox v-model="area" suffix="dm²" :placeholder="'六面估算 '+digits(envelope,6)"/>
      <view class="caption">局部处理、遮蔽或孔槽内壁可按外协厂核定的面积填写。</view>
    </view>
    <view class="fields two gap-top">
      <view class="field finish-rate-edit">
        <view class="label">处理单价</view>
        <NumBox v-model="rate" suffix="元/dm²" :placeholder="digits(defaultRate,6)"/>
      </view>
      <view class="field finish-min-edit">
        <view class="label">最低收费</view>
        <NumBox v-model="minimum" suffix="元/批" :placeholder="money(defaultMin)"/>
      </view>
    </view>
    <view class="note gap-top">整批取面积费用与最低收费的较高值。留空沿用本单原有费率或六面估算，填写 0 可取消最低收费。</view>
    <view class="note">本单设置随数量保留，更换材料、工艺或尺寸后重置。只有应用外协校准才会更新后续订单的费率。</view>
    <button class="link finish-reset-settings" :disabled="busy" @tap="clearValues">清空本单设置</button>
    <template #actions>
      <view v-if="error" class="error finish-error">{{error}}</view>
      <view class="button-row">
        <button class="btn line" :disabled="busy" @tap="emit('close')">取消</button>
        <button class="btn primary finish-save-settings" :disabled="busy" @tap="save">{{busy?'计算中…':'更新报价'}}</button>
      </view>
    </template>
  </Sheet>
</template>

<script setup>
import { inject, ref } from 'vue'
import { digits, money } from '../format'
import Sheet from './Sheet.vue'
import NumBox from './NumBox.vue'

const props = defineProps({quote:Object, detail:Object})
const emit = defineEmits(['close'])
const {adjust,defaults,envelopeArea} = inject('finishPricing')
const part = props.quote.part
const envelope = envelopeArea(part)
const {pricePerDm2:defaultRate, minimum:defaultMin} = defaults(part)
const area = ref(part.finishAreaDm2 ?? '')
const rate = ref(part.finishPricePerDm2 ?? '')
const minimum = ref(part.finishMinimum ?? '')
const error = ref('')
const busy = ref(false)
function clearValues() {
  area.value = rate.value = minimum.value = error.value = ''
}
async function save() {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    const fields = {}
    if (area.value !== '') fields.finishAreaDm2 = area.value
    if (rate.value !== '') fields.finishPricePerDm2 = rate.value
    if (minimum.value !== '') fields.finishMinimum = minimum.value
    await adjust(fields)
    emit('close')
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
</script>
<style>
.finish-setting-summary { margin-bottom: 18px; }
.finish-area-edit .caption { margin-top: 7px; }
.finish-reset-settings { margin-top: 12px; }
</style>
