<template>
  <view class="backdrop">
    <view class="mask" @tap="dismiss" @touchmove.stop.prevent="block" />
    <view class="sheet">
      <view class="sheet-head row">
        <view class="section-title">{{ title }}</view>
        <button v-if="!locked" class="dismiss" @tap="dismiss" aria-label="关闭"><UiIcon name="close" :size="19" /></button>
      </view>
      <view class="sheet-scroll">
        <view class="inner"><slot /></view>
      </view>
      <view class="sheet-foot"><slot name="actions" /></view>
    </view>
  </view>
</template>
<script setup>
import UiIcon from './UiIcon.vue'
const props = defineProps({ title: String, locked: Boolean })
const emit = defineEmits(['close'])
function dismiss() { if (!props.locked) emit('close') }
function block() {}
</script>
<style>
.backdrop { position: fixed; left: 0; top: 0; right: 0; bottom: 0; z-index: 30; display: flex; align-items: center; justify-content: center; }
.mask { position: absolute; width: 100%; height: 100%; background: rgba(12,26,53,.42); }
.sheet { display: flex; flex-direction: column; max-height: 94vh; position: relative; background: white; border-radius: 19px; width: 540px; max-width: 100%; box-shadow: 0 25px 65px rgba(16,34,73,.13); overflow: hidden; }
.sheet-head,.sheet-foot { flex-shrink: 0; }
.sheet-head { padding: 20px 24px 16px; justify-content: space-between; }
.dismiss { width: 30px; height: 30px; justify-content: center; background: #f2f5f9; border-radius: 50%; }
.sheet-scroll { max-height: 62vh; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
.inner { padding: 3px 24px 8px; }
.sheet-foot { padding: 12px 24px 22px; }
@media(max-width:640px) {
  .backdrop { align-items: flex-end; }
  .sheet { border-radius: 20px 20px 0 0; width: 100%; }
  .sheet-head { padding: 18px; }
  .inner { padding: 0 18px 5px; }
  .sheet-foot { padding: 10px 18px calc(14px + env(safe-area-inset-bottom)); }
}
</style>
