<template>
  <Sheet title="实测校准记录" @close="emit('close')">
    <view class="note">本机保留最近 20 次记录。编程和装夹调机每批各计一次，其他工时按实测件数合计。报价按原订单件数计算。</view>
    <view class="history-entry" v-for="(entry,i) in calibrations" :key="entry.id">
      <button class="history-title row between" @tap="opened=opened===entry.id?null:entry.id">
        <view>
          <view class="strong">{{entry.name}} · {{materialName(entry.material)}}</view>
          <view class="caption">{{stamp(entry.id)}} · {{summary(entry)}}{{entry.undone?' · 已撤销':''}}</view>
        </view>
        <UiIcon :name="opened===entry.id?'down':'right'" :size="16"/>
      </button>
      <view v-if="opened===entry.id">
        <view class="history-totals">
          <view>{{entry.quantity}} 件未税 · ¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</view>
          <view>加工工时 {{digits(entry.oldMin)}} → {{digits(entry.newMin)}} 分钟</view>
        </view>
        <view v-if="entry.split || entry.programming" class="caption">
          <text v-if="hasPieceTimes(entry)">实测 {{entry.pieces}} 件 · </text>预估 → 实测
        </view>
        <view v-else class="caption">实测 {{entry.pieces}} 件 · {{entry.basis==='total'?'含辅助时间':'净切削时间'}} · 预估 → 实测</view>
        <view v-if="entry.programming" class="history-group history-programming">
          <view class="row between">
            <text class="strong">编程工时 · 整批</text>
            <text class="history-change">{{deviation(entry.programming.deviationPct)}}</text>
          </view>
          <view class="caption">{{entry.programming.complexityName}} · {{entry.programming.operationCount}} 道工序 · {{entry.programming.setups}} 次装夹 · {{entry.programming.precisionName}}</view>
          <view class="note">{{digits(entry.programming.estimated,4)}} → {{digits(entry.programming.actual,4)}} 分钟</view>
          <view class="note">校准后 {{digits(entry.programming.adjusted,4)}} 分钟 · 累计 {{entry.programming.samples}} 批</view>
        </view>
        <view v-if="entry.split && entry.groups.length" class="history-section">净切削时间</view>
        <view class="history-group" v-for="g in entry.groups" :key="g.operation+'-'+g.diameterMm">
          <view class="row between">
            <text class="strong">{{g.name}} · Ø{{g.diameterMm}}</text>
            <text class="history-change">{{g.deviationPct>0?'+':''}}{{digits(g.deviationPct)}}%</text>
          </view>
          <view class="note">{{digits(g.estimatedMin,4)}} → {{digits(g.actualMin,4)}} 分钟</view>
          <view class="note">进给 {{digits(g.oldFeedMmMin,3)}} → {{digits(g.newFeedMmMin,3)}} mm/min</view>
          <view class="caption history-step" v-for="m in measurements(entry,g)" :key="m.index">
            {{m.index+1}}. {{m.title}} · {{digits(m.estimatedMin,4)}} → {{digits(cuttingMinutes(entry,m),6)}} 分钟
            <text v-if="entry.split && entry.basis==='total'">（含辅助共 {{digits(m.actualMin,6)}} 分钟）</text>
          </view>
        </view>
        <view v-if="entry.auxiliary && entry.auxiliary.length" class="history-section">辅助工时</view>
        <view class="history-group history-aux" :class="'history-aux-'+g.kind"
          v-for="(g,j) in entry.auxiliary" :key="'aux-'+j">
          <view class="row between">
            <text class="strong">{{g.name}}{{g.kind==='setup'?' · 整批':''}}</text>
            <text class="history-change">{{deviation(g.deviationPct)}}</text>
          </view>
          <view v-if="g.operationName" class="caption">{{g.operationName}} · Ø{{g.diameterMm}}</view>
          <view class="note">{{digits(g.estimated,4)}} → {{digits(g.actual,6)}} {{g.unit}}</view>
          <view class="note">校准后 {{digits(g.adjusted,4)}} {{g.unit}} · 累计 {{g.samples}} 条实测</view>
          <view class="caption history-aux-step" v-for="m in measurements(entry,g)" :key="m.index">
            {{m.index+1}}. {{m.title}} · {{digits(g.kind==='toolChange'?m.toolChangeSec:m.rapidSec,6)}} 秒
          </view>
        </view>
        <view class="caption">版本 {{entry.beforeRevision}} → {{entry.revision}}</view>
        <button v-if="!i && canUndo" class="link history-undo" @tap="undo">撤销本次校准</button>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error">{{error}}</view>
      <button class="btn line" @tap="emit('close')">返回参数库</button>
    </template>
  </Sheet>
</template>
<script setup>
import { inject, ref } from 'vue'
import { digits, money, stamp } from '../format'
import Sheet from './Sheet.vue'
import UiIcon from './UiIcon.vue'

const { calibrations, catalog, canUndo, undoCalibration } = inject('processLibrary')
const emit = defineEmits(['close','reverted'])
const opened = ref(calibrations.value[0]?.id)
const error = ref('')
function materialName(id) { return catalog.value.materials.find(m => m.id === id)?.name || id }
function hasPieceTimes(entry) {
  return entry.groups.length > 0 || entry.auxiliary?.some(item => item.kind !== 'setup')
}
function summary(entry) {
  if (!entry.split && !entry.programming) return entry.groups.length + ' 条规则'
  const parts = []
  if (entry.programming) parts.push('编程 1 项')
  if (entry.groups.length) parts.push('切削 ' + entry.groups.length + ' 项')
  if (entry.auxiliary?.length) parts.push('辅助 ' + entry.auxiliary.length + ' 项')
  return parts.join(' · ')
}
function measurements(entry, group) { return entry.measurements.filter(m => group.indices.includes(m.index)) }
function cuttingMinutes(entry, m) {
  if (!entry.split || entry.basis !== 'total') return m.actualMin
  return m.actualMin - (m.toolChangeSec + m.rapidSec) / 60
}
function deviation(n) { return n == null ? '原预估为 0' : (n > 0 ? '+' : '') + digits(n) + '%' }
function undo() {
  uni.showModal({
    title:'撤销最近一次校准？',
    content:'将恢复校准前的本机参数库。若当前报价仍是本次校准结果，将一并恢复。其他报价保持原值。',
    confirmText:'撤销',
    success:res => {
      if (!res.confirm) return
      try {
        const restored = undoCalibration()
        emit('reverted')
        uni.showToast({title:restored?'已恢复参数库和当前报价':'已恢复参数库',icon:'none'})
      } catch (e) { error.value = e.message }
    }
  })
}
</script>
<style>
.history-entry { border-top: 1px solid #e7eef7; margin-top: 14px; overflow-wrap: anywhere; }
.history-title { padding: 13px 0; width: 100%; text-align: left; gap: 10px; }
.history-title .caption { margin-top: 3px; }
.history-totals { font-size: 14px; background: #edf5ff; color: #17489b; padding: 12px; border-radius: 10px; line-height: 1.7; margin-bottom: 12px; }
.history-group { padding: 14px 0; border-bottom: 1px solid #edf1f7; margin-bottom: 6px; }
.history-group .note { font-size: 13px; margin: 4px 0; }
.history-step,.history-aux-step { margin-top: 6px; }
.history-section { font-size: 14px; font-weight: 600; margin-top: 14px; color: #146e65; }
.history-group .row { gap: 6px; flex-wrap: wrap; }
.history-change { color: #1a62da; font-weight: 600; font-size: 14px; }
.history-undo { margin-top: 12px; }
</style>
