<template>
  <view class="control num-field" :class="{ stepper: step, 'with-label': prefix }">
    <button v-if="step" class="step-btn" :disabled="Number(modelValue) <= min" @tap="move(-1)" aria-label="减少"><UiIcon name="minus" :size="16" color="#384760" /></button>
    <text class="prefix" v-if="prefix">{{ prefix }}</text>
    <input class="value" :value="modelValue" :type="integer || step ? 'number' : 'digit'" :maxlength="12" :placeholder="placeholder" placeholder-class="hint" @input="input" @blur="commit" />
    <text class="suffix" v-if="suffix">{{ suffix }}</text>
    <button v-if="step" class="step-btn" :disabled="Number(modelValue) >= max" @tap="move(1)" aria-label="增加"><UiIcon name="plus" :size="16" color="#384760" /></button>
  </view>
</template>
<script setup>
import UiIcon from './UiIcon.vue'
const props = defineProps({
  modelValue: [Number, String], step: Boolean, prefix: String, suffix: String,
  placeholder: { type: String, default: '请输入' },
  min: { type: Number, default: 1 }, max: { type: Number, default: 10000 }, integer: Boolean
})
const emit = defineEmits(['update:modelValue'])
function input(e) { emit('update:modelValue', e.detail.value) }
// H5 的 input 事件有节流，快速改值后立即点“更新报价”也要提交最后一次输入。
function commit(e) {
  if (e.detail.value !== undefined && String(props.modelValue ?? '') !== String(e.detail.value)) input(e)
}
function move(delta) {
  const n = Math.trunc(Number(props.modelValue)) || 0
  emit('update:modelValue', Math.min(props.max, Math.max(props.min, n + delta)))
}
</script>
<style>
.num-field { display: flex; align-items: center; gap: 6px; }
.value { flex: 1; min-width: 0; width: 0; height: 100%; font: inherit; }
.num-field .suffix, .num-field .prefix { color: #7b879d; font-size: 13px; font-weight: 400; flex-shrink: 0; }
.num-field .prefix { padding-right: 11px; margin-right: 5px; line-height: 15px; border-right: 1px solid #dce2ec; }
.num-field.stepper { padding: 0; gap: 0; }
.stepper .value { text-align: center; }
.step-btn { width: 35px; height: 100%; justify-content: center; }
.step-btn[disabled] { opacity: .35; }
@media(max-width:540px) {
  .num-field .prefix { padding-right: 7px; margin-right: 1px; }
  .step-btn { width: 28px; }
  .num-field { gap: 4px; }
}
</style>
