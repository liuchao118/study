<template>
  <view>
    <view class="subheading">{{defect?'整批计划工时':'整批工时'}}</view>
    <view class="line-item"><text>整批编程</text><text>{{ digits(t.programmingMin) }} min</text></view>
    <view v-if="pg" class="caption programming-detail">
      <view>复杂度{{pg.complexityName}} · {{pg.operationCount}} 道工序 · {{pg.setups}} 次装夹 · {{pg.precisionName}}精度</view>
      <view v-if="pg.samples">基准 {{digits(pg.baseMin,4)}} 分钟 × {{digits(pg.factor,4)}} · 累计 {{pg.samples}} 批实测</view>
    </view>
    <view class="line-item"><text>装夹调机 · 整批</text><text>{{ digits(t.setupMin) }} min</text></view>
    <view v-if="quote.toolpath">
      <view class="line-item"><text>单件切削</text><text>{{ digits(quote.toolpath.cutMin,3) }} min</text></view>
      <view v-if="t.toolChangeMin!=null" class="line-item"><text>单件换刀 / 快移</text><text>{{ digits(t.toolChangeMin,3) }} / {{digits(t.rapidMin,3)}} min</text></view>
      <view v-else class="line-item"><text>单件工步辅助</text><text>{{ digits(t.auxMin,3) }} min</text></view>
      <view class="line-item"><text>单件装卸</text><text>{{digits(t.handlingMin,4)}} min</text></view>
    </view>
    <view class="line-item"><text>单件节拍 × 件数</text><text>{{ digits(t.cycleMin) }} min × {{p.quantity}}</text></view>
    <view v-if="inspection">
      <view class="line-item"><text>整批加工工时</text><text>{{ digits(t.totalMin,4) }} min</text></view>
      <view class="line-item inspection-min"><text>整批质检工时</text><text>{{ digits(t.inspectionMin,4) }} min</text></view>
    </view>
    <view class="line-item inspection-combined"><text>合计 {{ digits(totalMin) }} min</text><text>{{ digits(totalMin / 60,4) }} h</text></view>
    <view class="machine-detail">
      <view class="row between subheading gap-top">整批加工费<text>¥{{money(quote.cost.machining)}}</text></view>
      <view class="caption machine-detail-summary">{{machine ? machine.machineName + ' · ' : ''}}{{rateSource}}</view>
      <view class="machine-formula row between">
        <text>{{digits(t.totalMin / 60,4)}} h × ¥{{digits(p.ratePerHour,6)}}/h</text>
        <button v-if="machine" class="link machine-detail-toggle" @tap="showMachine=!showMachine">
          {{showMachine?'收起明细':'费率明细'}}<UiIcon :name="showMachine?'down':'right'" color="#2163f4" :size="14"/>
        </button>
      </view>
      <view v-if="machine && showMachine" class="machine-detail-basis">
        <view class="machine-detail-line caption">
          <text>机床成本（元）</text><text>周期预算</text><text v-if="machine.samples">实测累计</text>
        </view>
        <view v-for="row in machineRows" :key="row.label" class="machine-detail-line" :class="{'machine-total':row.total}">
          <text>{{row.label}}</text><text>{{row.budget}}</text><text v-if="machine.samples">{{row.actual}}</text>
        </view>
        <view v-if="machine.samples" class="caption machine-explanation">
          {{machine.samples}} 次实测共运行 {{digits(machine.actualHours,4)}} h，按累计费用除以累计有效工时校准。
        </view>
        <view v-else class="caption machine-explanation">预算费率按同一周期的四项费用合计除以有效工时计算。</view>
        <view v-if="unallocated" class="caption">只录入总额的费用计入未拆分项。</view>
      </view>
    </view>
    <view v-if="inspection" class="inspection-detail">
      <view class="row between subheading gap-top">整批质检费<text>¥{{money(quote.cost.inspection)}}</text></view>
      <view class="caption inspection-summary">
        <view>复杂度{{inspection.complexityName}} × {{digits(inspection.complexityFactor)}} · {{inspection.precisionName}}精度 × {{digits(inspection.precisionFactor)}}</view>
        <view>各项基准用时（分钟/件）　{{inspectionItems}}</view>
      </view>
      <view class="line-item inspection-count">
        <text>{{inspection.samplePct===100 ? '全检' : '抽检'}}件数</text>
        <text>{{p.quantity}} 件 × {{digits(inspection.samplePct)}}% → {{inspection.sampleCount}} 件</text>
      </view>
      <view class="line-item"><text>单件基准工时</text><text>{{digits(inspection.baseMinPerPiece,4)}} min</text></view>
      <view class="line-item"><text>本批质检工时</text><text>{{digits(inspection.minPerPiece,4)}} min × {{inspection.sampleCount}} 件</text></view>
      <view class="line-item inspection-rate">
        <text>检测费率 · {{inspectionSource}}</text><text>¥{{digits(inspection.ratePerHour,6)}}/h</text>
      </view>
      <view class="caption inspection-basis">
        <view>抽检件数向上取整。质检费按 {{digits(t.inspectionMin,4)}} 分钟 ÷ 60 × 检测费率计算，质检工时不计入加工费。</view>
        <view v-if="inspection.samples">已匹配同复杂度、精度和检测项目的 {{inspection.samples}} 批记录。单件用时按累计实测分钟除以实检件数计算。{{inspection.source==='actual' ? '检测费率按累计费用除以实测小时计算。' : ''}}</view>
        <view v-else>单件基准工时按各项用时之和乘以复杂度和精度系数估算。</view>
      </view>
    </view>
    <view v-if="quote.toolpath">
      <view class="note tip">单件节拍包含切削、快移换刀等辅助时间和装卸时间。每步切削分钟数等于刀路长度除以等效进给，辅助秒数除以 60 后计入。</view>
      <PathSummary :quote="quote" />
    </view>
    <view class="material-detail">
      <view class="subheading gap-top">备料与用量</view>
      <view class="line-item"><text>材料牌号</text><text>{{ grade }}</text></view>
      <view class="line-item"><text>毛坯尺寸</text><text>{{ s.length }} × {{ s.width }} × {{ s.height }} mm</text></view>
      <view class="line-item"><text>单件毛重 / 净重</text><text>{{ digits(s.weightKg,5) }} / {{ digits(s.netWeightKg,5) }} kg</text></view>
      <view class="line-item"><text>单件切除体积</text><text>{{ digits(s.removedCm3,3) }} cm³</text></view>
      <view class="line-item"><text>整批理论毛重</text><text>{{ digits(s.weightKg * p.quantity,5) }} kg</text></view>
      <view class="line-item"><text>采购损耗率</text><text>{{ digits(mc.lossPct,4) }}%</text></view>
      <view v-if="mc.weightFactor < 1" class="line-item"><text>重量修正系数</text><text>× {{ digits(mc.weightFactor,6) }}</text></view>
      <view class="line-item"><text>整批采购重量</text><text>{{ digits(mc.purchaseWeightKg,5) }} kg</text></view>
      <view class="line-item"><text>采购单价</text><text>¥{{ digits(mc.pricePerKg,4) }}/kg</text></view>
      <view class="line-item"><text>{{recovery?'整批采购成本':'整批材料费'}}</text><text>¥{{ money(recovery ? recovery.grossMaterial : quote.cost.material) }}</text></view>
      <view class="caption material-basis">
        <view v-if="mc.samples">同牌号、同毛坯规格已累计校准 {{mc.samples}} 批。</view>
        <view v-if="mc.weightFactor < 1">实测采购重量低于理论毛重，按重量修正系数折算。</view>
        <view v-else>采购重量 = 理论毛重 ×（1 + 采购损耗率）。</view>
        <view>{{recovery?'采购成本':'材料费'}} = 采购重量 × 采购单价，切除量不重复计费。</view>
      </view>
    </view>
    <view v-if="recovery" class="recovery-detail">
      <view class="row between subheading gap-top">废料回收<text class="caption">{{recovery.materialName}} · {{recovery.source==='actual'?'已校准 '+recovery.samples+' 批':'按预算'}}</text></view>
      <view class="line-item"><text>合格件切屑 · {{p.quantity}} 件</text><text>{{digits(recovery.chipKg,6)}} kg</text></view>
      <view class="line-item"><text>预计报废件及其切屑</text><text>{{digits(recovery.expectedScrap,4)}} 件 · {{digits(recovery.scrapKg,6)}} kg</text></view>
      <view class="caption material-basis">
        <view>合格件切屑重量 =（毛坯 {{digits(recovery.blankKg,6)}} kg − 成品 {{digits(recovery.finishedKg,6)}} kg）× 交付件数。</view>
        <view v-if="defect">报废件连同其切屑按整块毛坯计重。采购损耗与返工不额外计算废料。</view>
        <view v-else>本单未计报废补做费，仅估算合格件切屑。</view>
      </view>
      <view class="line-item"><text>理论废料 × 回收率</text><text>{{digits(recovery.theoreticalKg,6)}} kg × {{digits(recovery.ratePct,4)}}%</text></view>
      <view class="line-item"><text>回收重量 × 单价</text><text>{{digits(recovery.recoveredKg,6)}} kg × ¥{{digits(recovery.pricePerKg,4)}}/kg</text></view>
      <view class="line-item"><text>预计回收收益</text><text>¥{{money(recovery.revenue)}}</text></view>
      <view class="caption material-basis" v-if="recovery.capped">回收收益超过整批采购成本，仅抵扣 ¥{{money(recovery.credit)}}，请复核重量和单价。</view>
      <view class="recovery-balance">
        <view class="row between"><text>整批净材料费</text><text>¥{{money(quote.cost.material)}}</text></view>
        <view class="caption">采购成本 ¥{{money(recovery.grossMaterial)}} − 回收抵扣 ¥{{money(recovery.credit)}}</view>
      </view>
    </view>
    <view v-if="surface" class="finish-detail">
      <view class="subheading gap-top">表面处理费</view>
      <view class="line-item"><text>材料与工艺</text><text>{{ grade }} · {{ finishName }}</text></view>
      <view class="line-item"><text>面积来源</text><text>{{surface.customArea ? '本单指定' : '成品包络六面估算'}}</text></view>
      <view class="line-item"><text>单件处理面积</text><text>{{ digits(surface.areaDm2,6) }} dm²</text></view>
      <view class="line-item"><text>整批面积 · {{ p.quantity }} 件</text><text>{{ digits(surface.totalAreaDm2,6) }} dm²</text></view>
      <view class="line-item"><text>外协单价</text><text>¥{{ digits(surface.pricePerDm2,6) }}/dm²</text></view>
      <view class="line-item"><text>按面积小计</text><text>¥{{ money(surface.areaFee) }}</text></view>
      <view class="line-item"><text>每批最低收费</text><text>¥{{ money(surface.minimum) }}</text></view>
      <view class="line-item"><text>本批计费方式</text><text>{{ surface.billedBy==='minimum' ? '按最低收费' : '按面积计费' }}</text></view>
      <view class="line-item"><text>整批表面处理费</text><text>¥{{ money(quote.cost.finish) }}</text></view>
      <view class="caption finish-basis">
        <view>按整批面积乘外协单价，与每批最低收费取较高值。</view>
        <view v-if="surface.areaSamples">外协单价已按 {{surface.areaSamples}} 批面积计费记录校准。</view>
        <view v-if="surface.minimumSamples">最低收费已按 {{surface.minimumSamples}} 批起收价记录校准。</view>
      </view>
    </view>
    <view v-if="wear" class="wear-detail">
      <view class="row between subheading gap-top">刀具损耗费<text>¥{{money(quote.cost.wear)}}</text></view>
      <view class="caption wear-detail-summary">{{grade}} · {{p.quantity}} 件 · {{wear.groups.length}} 组刀具</view>
      <view class="line-item"><text>整批净切削时间</text><text>{{digits(wear.cutMin,4)}} min</text></view>
      <view class="line-item"><text>折算消耗量</text><text>{{digits(wear.consumption,6)}} 把</text></view>
      <view class="caption wear-detail-note">
        <view>每组按净切削时间 ÷ 刀具寿命 × 单价计费。换刀、快移等辅助时间不计入损耗。</view>
        <view v-if="wear.estimated">部分刀具按经验选取，请核对刀径和类型。</view>
        <view>各组金额仅供展示，整批合计后取到分。机时费率若已含刀具费，请在「费率设置」关闭单独计费。</view>
      </view>
      <view v-for="(group,i) in wear.groups" :key="i" class="wear-detail-row">
        <button class="wear-detail-toggle" @tap="expanded = expanded===i ? -1 : i">
          <view class="row between wear-detail-title">
            <view>{{group.toolName}} Ø{{digits(group.diameterMm,6)}} mm</view>
            <view class="row">¥{{money(group.cost)}}<UiIcon :name="expanded===i?'down':'right'" :size="15" color="#7286a7"/></view>
          </view>
          <view class="row caption wear-detail-numbers">
            <text>切削 {{digits(group.cutMin,4)}} min</text><text>消耗 {{digits(group.consumption,6)}} 把</text>
            <text v-if="group.samples" class="wear-detail-learned">已校准 {{group.samples}} 批</text>
            <text v-else-if="group.manual" class="wear-detail-learned">本单设置</text>
          </view>
        </button>
        <view v-if="expanded===i" class="wear-detail-basis">
          <view v-if="group.operationNumbers && group.operationNumbers.length">工步 {{group.operationNumbers.join('、')}}</view>
          <view>单件净切削 {{digits(group.cutMinPerPiece,6)}} min × {{p.quantity}} 件</view>
          <view>寿命 {{digits(group.lifeMin,4)}} min/把 · 单价 ¥{{digits(group.unitPrice,4)}}/把</view>
          <view v-if="group.estimated">本组含经验选刀。</view>
        </view>
      </view>
    </view>
    <view v-if="fixture" class="fixture-detail">
      <view class="row between subheading gap-top">整批工装夹具费<text>¥{{money(quote.cost.fixture)}}</text></view>
      <view class="caption fixture-basis">
        {{fixture.typeName}} · {{fixture.complexityName}}复杂度 · 每件装夹 {{fixture.setups}} 次
      </view>
      <view v-if="fixture.source==='actual'">
        <view class="line-item"><text>累计夹具费用</text><text>¥{{money(fixture.actualCost)}}</text></view>
        <view class="line-item"><text>累计使用次数</text><text>{{fixture.actualUses}} 次</text></view>
        <view class="caption fixture-basis">已匹配 {{fixture.samples}} 条同类型、同复杂度、同装夹次数的记录。单次费用按累计费用除以累计使用次数计算。</view>
      </view>
      <view v-else>
        <view class="line-item"><text>单套制作成本</text><text>¥{{money(fixture.makingCost)}}</text></view>
        <view class="line-item"><text>单套使用寿命</text><text>{{fixture.lifeUses}} 次</text></view>
        <view class="caption fixture-basis">
          <view>{{p.fixture.makingCost!=null?'采用手填制作成本。':'推荐制作成本已计入复杂度系数 × '+digits(fixture.complexityFactor)+'。'}}单次费用按单套制作成本除以使用寿命计算。</view>
          <view v-if="fixture.samples">已保留 {{fixture.samples}} 条匹配记录，本单按预算分摊。</view>
        </view>
      </view>
      <view class="line-item"><text>单次使用费</text><text>¥{{digits(fixture.costPerUse,6)}}/次</text></view>
      <view class="line-item"><text>单件分摊</text><text>¥{{digits(fixture.costPerPiece,6)}}/件</text></view>
      <view class="line-item"><text>整批使用次数</text><text>{{p.quantity}} 件 × {{fixture.setups}} 次/件 = {{fixture.uses}} 次</text></view>
      <view class="caption fixture-basis">每装夹一次计一次使用。按交付数量计算总使用次数，再乘单次费用，跨套按次分摊。装夹调机工时已计入加工费。</view>
    </view>
    <view v-if="defect" class="defect-detail">
      <view class="row between subheading gap-top">报废与返工<text class="caption">{{defect.source==='actual'?'已校准 '+defect.samples+' 批':'基准估算'}}</text></view>
      <view class="caption defect-summary">
        <view>{{defect.materialName}} · {{defect.complexityName}}复杂度 · {{defect.precisionName}}精度 · {{p.setups}} 次装夹</view>
        <view>{{defect.estimated?'暂估 ':''}}{{defect.operationCount}} 道工序 · {{defect.operationSummary}}</view>
        <view v-if="defect.source==='actual'">累计投入 {{defect.producedCount}} 件，报废 {{defect.scrapCount}} 件，返工合格 {{defect.reworkCount}} 件。</view>
        <view v-else-if="defect.samples">已保留 {{defect.samples}} 批实测数据，本次使用基准估算。</view>
      </view>
      <view class="defect-rates">
        <view><view class="caption">一次合格率</view><view>{{digits(defect.firstPassPct,4)}}%</view></view>
        <view><view class="caption">最终良品率</view><view>{{digits(defect.yieldPct,4)}}%</view></view>
        <view><view class="caption">报废率</view><view>{{digits(defect.scrapPct,4)}}%</view></view>
        <view><view class="caption">返工率</view><view>{{digits(defect.reworkPct,4)}}%</view></view>
      </view>
      <view class="caption defect-basis">计划交付 {{p.quantity}} 件。预计补做和返工件数分别按交付数量乘报废率或返工率，再除以最终良品率折算。两项预计工时均单独列示。</view>
      <view class="row between subheading gap-top">预计报废补做费<text>¥{{money(quote.cost.scrap)}}</text></view>
      <view class="line-item"><text>补做件数 × 单件成本</text><text>{{digits(defect.expectedScrap,4)}} 件 × ¥{{digits(defect.scrapUnitCost,4)}}</text></view>
      <view class="line-item"><text>预计补做工时</text><text>{{digits(defect.scrapMin,4)}} min</text></view>
      <view class="caption defect-basis">
        <view>补做材料 ¥{{money(defect.scrapMaterial)}} · 加工 ¥{{money(defect.scrapMachining)}}{{wear?' · 刀具损耗 ¥'+money(defect.scrapWear):''}}</view>
        <view v-if="recovery">补做材料按采购成本计费，报废件回收收益已从整批材料费中抵扣。</view>
        <view>补做只计单件循环所需的成本，编程、调机、质检、表面处理和包装运输均不重复计费。</view>
      </view>
      <view class="row between subheading gap-top">预计返工费<text>¥{{money(quote.cost.rework)}}</text></view>
      <view class="line-item"><text>预计返工件数 / 工时</text><text>{{digits(defect.expectedRework,4)}} 件 / {{digits(defect.reworkMin,4)}} min</text></view>
      <view class="line-item"><text>另计机时 {{digits(defect.billableReworkMin,4)}} min</text><text>¥{{money(defect.reworkMachineCost)}}</text></view>
      <view class="line-item"><text>其余返工费用</text><text>¥{{money(defect.reworkOtherCost)}}</text></view>
      <view class="caption defect-basis">另计的返工分钟按 ¥{{digits(p.ratePerHour,6)}}/h 折算。其余费用含额外支出和已含工时的返工总费用，已含的工时不再收费。</view>
    </view>
    <view v-if="logistics" class="logistics-detail">
      <view class="row between subheading gap-top">整批包装费<text>¥{{money(quote.cost.packaging)}}</text></view>
      <view class="caption logistics-summary">
        {{logistics.methodName}} · {{p.quantity}} 件 · {{logistics.oversized?'单件装箱':'每箱最多 '+logistics.piecesPerBox+' 件'}} · 共 {{logistics.boxCount}} 箱
      </view>
      <view class="line-item"><text>单件成品尺寸</text><text>{{p.length}} × {{p.width}} × {{p.height}} mm</text></view>
      <view v-if="logistics.sizeMm" class="line-item"><text>单箱尺寸</text><text>{{logistics.sizeMm.join(' × ')}} mm</text></view>
      <view class="line-item"><text>整批包材</text><text>{{digits(logistics.areaM2,6)}} m² × ¥{{digits(logistics.areaPrice,4)}}/m²</text></view>
      <view class="line-item"><text>箱体</text><text>{{logistics.boxCount}} 箱 × ¥{{money(logistics.boxPrice)}}/箱</text></view>
      <view class="line-item"><text>包装基准费 × 校准系数</text><text>¥{{money(logistics.basePackaging)}} × {{digits(logistics.packagingFactor,6)}}</text></view>
      <view class="caption logistics-basis">
        <view>包材面积按成品外形六面估算。按含缓冲的尺寸比较六种摆放方向，再按净重限制每箱件数，箱数向上取整。</view>
        <view v-if="logistics.oversized">单件超出常规装箱范围，请确认包装规格及费用。</view>
        <view v-if="logistics.packagingSamples">包装系数已按相同包装方式的 {{logistics.packagingSamples}} 批实付费用校准。</view>
      </view>
      <view class="row between subheading gap-top">整批运输费<text>¥{{money(quote.cost.freight)}}</text></view>
      <view v-if="logistics.source==='pickup'" class="caption logistics-summary">客户自提，运输距离为 0 km，本批只计包装费。</view>
      <view v-else>
        <view class="line-item"><text>成品净重 + 包装重</text><text>{{digits(logistics.netKg,5)}} + {{digits(logistics.packagingKg,5)}} kg</text></view>
        <view class="line-item"><text>整批毛重 / 体积重</text><text>{{digits(logistics.grossKg,5)}} / {{digits(logistics.volumetricKg,5)}} kg</text></view>
        <view class="line-item"><text>计费重 × 运输距离</text><text>{{digits(logistics.billableKg,1)}} kg × {{digits(logistics.distanceKm)}} km</text></view>
        <view class="line-item"><text>运费单价 · {{freightSource}}</text><text>¥{{digits(logistics.ratePerKgKm,8)}}/(kg·km)</text></view>
        <view class="caption logistics-basis">
          <view>毛重和体积重取较大值，向上取到 0.1 kg。运输费按计费重 × 运输距离 × 运费单价计算。</view>
          <view v-if="logistics.source==='actual'">已匹配 {{logistics.freightSamples}} 批运费记录，包装方式为{{logistics.methodName}}，里程{{logistics.distanceBand}}。</view>
        </view>
      </view>
    </view>
    <view class="subheading gap-top">计价依据</view>
    <view class="note tip">编程与调机每批计一次，单件节拍按订单件数累加。{{inspection?'质检按计划检测件数单独计费。':''}}{{costScope}}合计 ¥{{money(quote.cost.subtotal)}}，按 {{p.markupPct}}% 加价 ¥{{money(quote.cost.markup)}}。分项按整批保留到分，展示的重量、工时和均价有舍入。</view>
    <view v-for="(warning,i) in quote.warnings" :key="i" class="note">· {{warning}}</view>
    <view class="note">· 未计税费、{{logistics?'':'包装费、运费、'}}{{fixture?'':'工装夹具费、'}}{{inspection?'所选项目以外的检测':'特殊检测'}}。请按实测节拍与采购成本校准。</view>
  </view>
</template>
<script setup>
import { computed, inject, ref } from 'vue'
import { digits, money } from '../format'
import PathSummary from './PathSummary.vue'
import UiIcon from './UiIcon.vue'
const props = defineProps({ quote: Object })
const { catalog } = inject('processLibrary', {})
const { describe } = inject('finishPricing')
const s = computed(() => props.quote.stock)
const p = computed(() => props.quote.part)
const t = computed(() => props.quote.time)
const totalMin = computed(() => t.value.combinedMin ?? t.value.totalMin)
const inspection = computed(() => props.quote.inspectionCost)
const inspectionItems = computed(() => inspection.value?.items.map(item => item.name + ' ' + digits(item.minutes,4)).join('、'))
const inspectionSource = computed(() => {
  if (inspection.value?.source==='actual') return '实测'
  return inspection.value?.source==='manual' ? '手填' : '预算'
})
const pg = computed(() => props.quote.programming)
const machine = computed(() => props.quote.machineCost)
const showMachine = ref(false)
const rateSource = computed(() => {
  const m = machine.value
  if (m?.source==='actual') return '实测费率 · 已校准 '+m.samples+' 次'
  return m?.source==='budget' ? '预算费率' : '手填机时费率'
})
const unallocated = computed(() => {
  const m = machine.value
  return m?.actualCosts ? m.actualCosts.unallocated || 0 : m?.actualCost || 0
})
const machineRows = computed(() => {
  const m = machine.value
  if (!m) return []
  const fields = [['depreciation','设备折旧'],['labor','人工成本'],['electricity','电费'],['maintenance','维护费用']]
  const itemized = m.actualCosts && m.actualCost > unallocated.value
  const rows = fields.map(([key,label]) => ({
    label, budget:money(m.budget[key]), actual:itemized ? money(m.actualCosts[key]) : '—'
  }))
  if (unallocated.value) rows.push({label:'未拆分费用',budget:'—',actual:money(unallocated.value)})
  rows.push(
    {label:'费用合计',budget:money(m.budgetCost),actual:m.samples ? money(m.actualCost) : '',total:true},
    {label:'有效工时（h）',budget:digits(m.budget.effectiveHours,4),actual:m.samples ? digits(m.effectiveHours,4) : ''},
    {label:'费率（元/h）',budget:digits(m.budgetRate,6),actual:m.samples ? digits(m.actualCost/m.effectiveHours,6) : '',total:true}
  )
  return rows
})
const grade = computed(() => catalog?.value?.materials.find(m => m.id === p.value.material)?.name || p.value.material)
const finishName = computed(() => catalog?.value?.finishes.find(f => f.id === p.value.finish)?.name || p.value.finish)
const surface = computed(() => p.value.finish === 'none' ? null : describe(props.quote))
const wear = computed(() => props.quote.wearCost)
const fixture = computed(() => props.quote.fixtureCost)
const recovery = computed(() => props.quote.recoveryCost)
const defect = computed(() => props.quote.defectCost)
const logistics = computed(() => props.quote.logisticsCost)
const freightSource = computed(() => {
  if (logistics.value?.source==='actual') return '实测'
  return logistics.value?.source==='manual' ? '固定' : '预算'
})
const costScope = computed(() => {
  const items = [recovery.value?'净材料费':'材料','加工','表面处理']
  if (wear.value) items.push('刀具损耗')
  if (fixture.value) items.push('工装夹具')
  if (inspection.value) items.push('质检')
  if (defect.value) items.push('报废补做','返工')
  if (logistics.value) {
    items.push('包装')
    if (logistics.value.source!=='pickup') items.push('运输')
  }
  return items.join('、')
})
const expanded = ref(0)
const mc = computed(() => props.quote.materialCost || {
  pricePerKg:p.value.pricePerKg, lossPct:p.value.lossPct || 0,
  purchaseWeightKg:s.value.weightKg * p.value.quantity, weightFactor:1
})
</script>
<style>
.material-basis,.finish-basis,.inspection-basis,.fixture-basis,.logistics-detail .logistics-basis { line-height: 1.7; margin-top: 8px; }
.inspection-detail,.fixture-detail,.logistics-detail,.defect-detail,.recovery-detail { overflow-wrap: anywhere; }
.recovery-balance { background: #edf9f6; color: #126a5a; border-radius: 9px; padding: 10px 12px; margin-top: 10px; font-weight: 600; }
.recovery-balance .caption { margin-top: 3px; color: #48776e; }
.defect-detail .defect-summary,.defect-detail .defect-basis { line-height: 1.65; margin-top: 6px; }
.defect-detail .subheading,.fixture-detail .subheading,.recovery-detail .subheading,.recovery-balance .row { flex-wrap: wrap; gap: 3px 8px; }
.defect-rates { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); align-items: start; gap: 3px; text-align: center; background: #f2f6ff; color: #233351; border-radius: 9px; margin-top: 9px; padding: 9px 4px; font-weight: 600; }
.defect-rates .caption { color: #526787; margin-bottom: 3px; }
@media(max-width:350px) {
  .defect-rates { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 6px; }
  .defect-rates .caption { margin-bottom: 0; }
}
.inspection-detail .inspection-summary,.logistics-detail .logistics-summary { line-height: 1.7; margin-top: 5px; }
.machine-detail { overflow-wrap: anywhere; }
.machine-detail-summary { margin: 5px 0 3px; }
.machine-formula { color: #233351; font-size: 14px; gap: 8px; flex-wrap: wrap; }
.machine-detail-toggle { flex-shrink: 0; }
.machine-detail-basis { background: #f2f6ff; border-radius: 9px; margin-top: 7px; padding: 9px 11px; font-size: 13px; color: #42577a; }
.machine-detail-line { display: flex; gap: 5px; padding: 4px 0; }
.machine-detail-line text { flex: 1; min-width: 0; text-align: right; }
.machine-detail-line text:first-child { flex: 0 0 7em; text-align: left; }
.machine-total { color: #1b2f52; font-weight: 600; border-top: 1px solid #dbe6fc; padding-top: 7px; margin-top: 3px; }
.machine-explanation { line-height: 1.65; margin-top: 5px; }
@media(max-width:350px) {
  .machine-detail-basis { font-size: 12px; padding: 8px; }
  .machine-formula { font-size: 13px; }
}
.wear-detail { overflow-wrap: anywhere; }
.wear-detail-summary { margin-top: 5px; }
.wear-detail-note { line-height: 1.7; margin: 9px 0 4px; }
.wear-detail-row { border-bottom: 1px solid #e9eff7; }
.wear-detail-toggle { display: block; width: 100%; padding: 11px 0; }
.wear-detail-title { color: #233351; font-weight: 600; gap: 8px; }
.wear-detail-title .row { gap: 4px; }
.wear-detail-numbers { margin-top: 5px; flex-wrap: wrap; gap: 3px 12px; }
.wear-detail-learned { color: #146e65; }
.wear-detail-basis { background: #f2f6ff; border-radius: 8px; margin-bottom: 10px; padding: 9px 11px; font-size: 13px; color: #42577a; line-height: 1.7; }
</style>
