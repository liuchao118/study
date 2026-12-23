<template>
  <view class="app-shell">
    <view class="topbar" :style="{paddingTop: statusTop+'px',paddingRight: capsuleGap+'px'}">
      <view class="wrap row header" :style="headerStyle">
        <view class="brand row"><image src="/static/brand.svg" class="logo" /><text>铣算</text><text class="brand-code">CNC</text></view>
        <view class="divider desktop" />
        <view class="nav row desktop">
          <button class="active-nav" @tap="toStart"><UiIcon name="calc" :size="18" color="#1e60f2"/>智能报价</button>
          <button @tap="panel='history'"><UiIcon name="history" />报价记录</button>
          <button class="library-entry" :disabled="!catalog" @tap="panel='library'"><UiIcon name="tools"/>工艺参数库</button>
        </view>
        <view class="spacer" />
        <button class="nav-action mobile" @tap="panel='history'" aria-label="报价记录"><UiIcon name="history" :size="21" color="#354764"/></button>
        <button class="nav-action" @tap="openRates" aria-label="费率设置" :disabled="!catalog">
          <UiIcon name="sliders" :size="19" color="#354764"/><text class="desktop">费率设置</text>
        </button>
      </view>
    </view>

    <view class="wrap workspace" v-if="catalog">
      <view class="left-col">
        <view class="hero">
          <view class="grid-bg" />
          <view class="hero-art">
            <image class="drawing-lines" src="/static/dimensions.svg" mode="scaleToFill" />
            <image class="part" src="/static/part.png" mode="aspectFit" />
          </view>
          <view class="hero-copy">
            <view class="hero-title">AI 编程报价</view>
            <view class="hero-sub">图纸 → 编程 → 核算 → 报价</view>
            <view class="hero-actions row">
              <button class="upload" @tap="panel='upload'"><UiIcon name="upload" :size="18" color="#1559e5"/>上传图纸</button>
              <button class="browse" @tap="panel='sample'">查看示例<UiIcon name="right" :size="14" color="#ffffff"/></button>
            </view>
          </view>
        </view>

        <button v-if="quote" class="card cam-entry row" :disabled="!ready" @tap="panel='cam'">
          <view class="code-icon"><UiIcon name="code" color="#2163f4" :size="22"/></view>
          <view class="program-desc">
            <view class="subheading">核算工时与材料</view>
            <view class="caption">{{quote.toolpath.operations.length}} 道工步 · 核对费用、出单与分享</view>
          </view>
          <view class="spacer"/><UiIcon name="right" :size="18" color="#2163f4"/>
        </button>
        <view class="card params">
          <view class="section-head row between">
            <view class="section-title"><UiIcon name="box" :size="22" color="#2163F4"/>零件参数<text class="example" v-if="isSample && !path">示例</text></view>
            <button class="minor" @tap="clearForm"><UiIcon name="reset" :size="15" />清空</button>
          </view>
          <view v-if="path" class="reference row between">
            <button class="link" @tap="viewImage"><UiIcon name="file" :size="16" color="#2262e9"/>查看当前图纸</button>
            <button class="minor" @tap="detach">移除</button>
          </view>
          <view class="fields three basic">
            <view class="field name-field"><view class="label">零件名称</view>
              <input class="control" type="text" :maxlength="80" v-model="form.name" placeholder="输入零件名称" placeholder-class="hint"/>
            </view>
            <view class="field">
              <view class="label">加工材料</view>
              <button class="control selector" @tap="panel='material'">
                <text :class="{ hint: !material }">{{material ? material.name : '请选择材料'}}</text><UiIcon name="down" :size="16"/>
              </button>
            </view>
            <view class="field">
              <view class="label">加工数量 <text class="label-unit">件</text></view>
              <NumBox v-model="form.quantity" step />
            </view>
          </view>
          <view class="field dimension">
            <view class="label">成品尺寸 <text class="label-unit">mm</text></view>
            <view class="fields three">
              <NumBox prefix="长" v-model="form.length"/>
              <NumBox prefix="宽" v-model="form.width"/>
              <NumBox prefix="高" v-model="form.height"/>
            </view>
          </view>
          <view class="rule"/>
          <view class="section-head row between">
            <view class="section-title"><UiIcon name="gear" :size="23" color="#2163F4"/>加工要求</view>
            <view class="row process-tools">
              <button class="link mobile library-entry" @tap="panel='library'">工艺参数库</button>
              <button class="minor" @tap="panel='help'"><UiIcon name="help" :size="16" />参数说明</button>
            </view>
          </view>
          <view class="fields process-options">
            <view class="field">
              <view class="label">加工精度</view>
              <view class="choices">
                <button v-for="item in catalog.precisions" :key="item.id" :class="{'choice-active':form.precision===item.id}" @tap="form.precision=item.id">{{item.name}}</button>
              </view>
            </view>
            <view class="field">
              <view class="label row between">表面处理
                <button class="link finish-shortcut" v-if="finishDetail && ready" @tap="showFinishCost">校准</button>
              </view>
              <button class="control selector" @tap="panel='finish'"><text>{{finish ? finish.name : '请选择'}}</text><UiIcon name="down" :size="16"/></button>
            </view>
          </view>
          <view class="fields three machining">
            <view class="field"><view class="label">去除率</view><NumBox v-model="form.removalPct" suffix="%" /></view>
            <view class="field"><view class="label">每件孔数</view><NumBox v-model="form.holes" step :min="0" :max="500"/></view>
            <view class="field"><view class="label">装夹次数</view><NumBox v-model="form.setups" step :max="12"/></view>
          </view>
          <view class="error" v-if="error">{{error}}</view>
        </view>
      </view>

      <view class="right-col">
        <view v-if="!quote" class="prep-panel">
          <view class="desktop">
            <view class="row between">
              <view class="section-title"><UiIcon name="file" :size="21" color="#2163f4"/>编程准备</view>
              <view class="prep-state">{{stage}}</view>
            </view>
            <button v-if="path || isSample" class="prep-drawing" @tap="previewDrawing">
              <image :src="path || '/static/sample.png'" mode="aspectFit"/>
              <view class="prep-enlarge">{{path?'查看原图':'查看示例图'}}</view>
            </button>
            <view v-else class="prep-manual">
              <UiIcon name="box" color="#7399dc" :size="36"/>
              <view class="note">可按已填写的参数编程，或上传图纸补充加工特征。</view>
            </view>
            <view class="row between prep-name"><text>{{form.name || '待填写零件名称'}}</text><text v-if="form.quantity">{{form.quantity}} 件</text></view>
            <view class="line-item"><text>材料</text><text>{{material ? material.name : '待选择'}}</text></view>
            <view class="line-item"><text>成品尺寸</text><text>{{form.length || '—'}} × {{form.width || '—'}} × {{form.height || '—'}} mm</text></view>
            <view class="line-item"><text>加工要求</text><text>{{form.setups || '—'}} 次装夹 · {{form.holes === '' ? '—' : form.holes}} 孔</text></view>
            <view class="prep-note">{{program && program.timingIssue ? '工步信息不完整，请补齐后核算。' : '双面板件可从图纸生成刀路，仿真去料后按机时与材料报价。也可导入 CAM 报告。'}}</view>
          </view>
          <view class="start-bar bottom-bar">
            <view class="mobile stage-text">
              <view class="strong">{{stage}}</view>
              <view class="caption">{{error ? '请检查零件参数' : 'CAM 编程与仿真'}}</view>
            </view>
            <button class="btn primary cam-entry" :disabled="!canProgram && !error" @tap="startJob">
              {{error ? '重新校验' : program && program.timingIssue ? '补全工步' : '开始编程'}}<UiIcon name="arrow" color="#ffffff" :size="18"/>
            </button>
          </view>
        </view>
        <view v-else class="card quote-panel desktop">
          <Estimate :quote="quote" :pending="pending" :error="error" :saved="saved" @save="saveQuote" @share="panel='cam'" @copy="copyQuote()" @details="showDetails(false)" @wear="showWearCost" @machine="showMachineCost" @inspection="showInspectionCost" @logistics="showLogisticsCost" @defect="showDefectCost" @recovery="showRecoveryCost" @fixture="showFixtureCost" @retry="recalculate" />
        </view>
        <button class="card program-entry row" @tap="showProgram" :disabled="!canProgram">
          <view class="code-icon"><UiIcon name="code" color="#265ef3" :size="24"/></view>
          <view class="program-desc">
            <view class="row subheading">AI 工艺编程<view class="ai-tag"><UiIcon name="spark" :size="13" color="#5854d7"/>千问</view></view>
            <view class="caption">{{ programCaption }}</view>
          </view>
          <view class="spacer"/><UiIcon name="right" :size="20" color="#8b9ab2"/>
        </button>
        <button v-if="quote" class="card material-entry row" :disabled="!ready" @tap="showMaterialCost">
          <view class="code-icon material-icon"><UiIcon name="stack" color="#10766b" :size="23"/></view>
          <view class="program-desc">
            <view class="subheading">材料成本校准</view>
            <view v-if="quote && quote.materialCost && quote.materialCost.samples" class="caption">同规格 {{quote.materialCost.samples}} 批 · {{digits(quote.materialCost.pricePerKg,3)}} 元/kg · 损耗 {{digits(quote.materialCost.lossPct)}}%</view>
            <view v-else class="caption">录入实际重量和采购成本</view>
          </view>
          <view class="spacer"/><UiIcon name="right" :size="20" color="#8b9ab2"/>
        </button>
        <button v-if="finish && finishDetail" class="card finish-entry row" :disabled="!ready" @tap="showFinishCost">
          <view class="code-icon finish-icon"><UiIcon name="drop" color="#b76712" :size="24"/></view>
          <view class="program-desc">
            <view class="subheading">表面处理成本校准</view>
            <view class="caption">{{finish.name}} · {{digits(finishDetail.totalAreaDm2,6)}} dm² · ¥{{money(quote.cost.finish)}}</view>
          </view>
          <view class="spacer"/><UiIcon name="right" :size="20" color="#8b9ab2"/>
        </button>
        <view class="footnote">三轴铣削 · 报价按实际工序核算</view>
      </view>
    </view>
    <view v-else class="connect">
      <view>{{ error || '正在连接计算服务…' }}</view>
      <button class="btn primary" v-if="error" @tap="connect">重新连接</button>
    </view>

    <view v-if="catalog && quote" class="mobile bottom-bar">
      <view>
        <view class="caption">刀路报价（未税）</view>
        <view class="mini-amount">{{ pending ? '计算中…' : '¥' + money(quote.cost.total) }}</view>
      </view>
      <button class="btn primary" @tap="showQuote" :disabled="pending">{{error?'重新计算':'查看报价'}}<UiIcon name="arrow" color="#ffffff" :size="18"/></button>
    </view>

    <block v-if="catalog">
      <Sheet v-if="panel==='material'||panel==='finish'" :title="panel==='material'?'加工材料':'表面处理'" @close="close">
        <button class="option row" v-for="item in options" :key="item.id" @tap="chooseOption(item)">
          <view>{{item.name}}</view>
          <view class="spacer"/>
          <view class="caption" v-if="panel==='material'">{{item.density}} g/cm³</view>
          <view class="caption" v-else-if="item.id!=='none'">{{item.learned?'已校准 · ':''}}¥{{digits(item.pricePerDm2,6)}}/dm² · {{item.minimum}} 元起</view>
          <UiIcon v-if="form[panel]===item.id" name="check" color="#1b62ff"/>
        </button>
      </Sheet>
      <Sheet v-if="panel==='rates'" title="费率设置" @close="close">
        <view class="note">单价与采购损耗率按材料牌号分别保存。损耗率指锯缝和边料等额外采购重量占理论毛重的比例。</view>
        <view class="fields two gap-top">
          <view class="field" v-if="material">
            <view class="label">{{material.name}} 单价</view>
            <NumBox v-model="edit.pricePerKg" suffix="元/kg"/>
          </view>
          <view class="field rate-hour"><view class="label">机时费率</view><NumBox v-model="edit.ratePerHour" suffix="元/h"/></view>
          <view class="field"><view class="label">单边余量</view><NumBox v-model="edit.allowance" suffix="mm"/></view>
          <view class="field"><view class="label">成本加价率</view><NumBox v-model="edit.markupPct" suffix="%"/></view>
          <view v-if="material" class="field rate-loss"><view class="label">采购损耗率</view><NumBox v-model="edit.lossPct" suffix="%"/></view>
        </view>
        <view class="caption rate-machine-hint">{{quote && quote.machineCost && !edit.resetMachine?quote.machineCost.machineName:'立式加工中心'}} · 改动机时费率会将该机型设为手填价。要切换机型或按运行费用校准，请点报价里的「加工费」。</view>
        <view v-if="material" class="row between material-auto">
          <view>
            <view class="strong">优先使用同规格采购记录</view>
            <view class="caption">{{edit.auto?'匹配时使用实购单价与损耗，未匹配时用上方设置。':'新报价使用上方单价与损耗，保留采购记录。'}}</view>
          </view>
          <switch color="#2163f4" :checked="edit.auto" @change="edit.auto=$event.detail.value"/>
        </view>
        <view class="row between wear-switch">
          <view>
            <view class="strong">单独计算刀具损耗费</view>
            <view class="caption">若机时费率已含刀具费用，请关闭此项。已校准的刀具记录会保留。</view>
          </view>
          <switch color="#2163f4" :checked="edit.wear" @change="edit.wear=$event.detail.value"/>
        </view>
        <view class="error" v-if="rateError">{{rateError}}</view>
        <template #actions>
          <view class="button-row">
            <button class="btn line" @tap="beginRates(true)">恢复默认</button>
            <button class="btn primary" @tap="applyRates">{{ready ? '保存并重算' : '保存费率'}}</button>
          </view>
        </template>
      </Sheet>
      <Sheet v-if="panel==='help'" title="参数说明" @close="close">
        <view class="subheading">成品尺寸与单边余量</view>
        <view class="note">填写成品最小外接长方体的长、宽、高。毛坯每个方向增加两倍单边余量，可在费率设置中调整。</view>
        <view class="subheading gap-top">去除率与孔数</view>
        <view class="note">去除率为成品外接长方体中要铣掉、钻掉的体积比例，含孔和槽腔，不含毛坯外层余量。实心矩形板为 0%。同一孔的台阶不重复计数。刀路报价按钻孔、镗孔等工步分别计时。</view>
        <view class="subheading gap-top">装夹与精度</view>
        <view class="note">填入每件定位装夹的总次数。精度影响编程、调机和质检要求，切削时间按刀路和进给速度计算。具体公差请按图复核。</view>
        <view class="subheading gap-top">表面处理</view>
        <view class="note">默认按成品外接长方体的六面面积估算。整批按面积计费，低于最低收费时按起步价收取一次。在「表面处理成本校准」中可修改单件处理面积和费率，或按实际外协账单校准。</view>
        <view class="subheading gap-top">工装夹具费</view>
        <view class="note">点报价中的「工装夹具费」选择夹具类型、单套制作成本和寿命。每件装夹一次计一次使用。填写同一周期的实际费用和使用次数，按夹具类型、零件复杂度和每件装夹次数累计。装夹调机工时单独计入加工费。机时费率已含夹具时，可关闭单独计费。</view>
        <view class="subheading gap-top">废料回收</view>
        <view class="note">点报价中「废料回收」设置回收率与单价，或录入同一批实际投入件数、最终报废数、回收净重与回收总金额。按材料牌号累计。合格件按切屑、报废件按整块毛坯估算，回收收益只抵扣一次。采购价格已扣回收款时请关闭抵扣。</view>
        <view class="subheading gap-top">报废与返工</view>
        <view class="note">点击报价中的「报废补做」或「返工费」，按同一批投入填写最终报废数和返工合格数。按材料、复杂度、精度、装夹次数和工序组合累计。补做与返工只增加预计成本，交付数量和计划工时保持不变。返工账单已经包含工时时请选「含工时总费用」。</view>
        <view class="subheading gap-top">包装与运输</view>
        <view class="note">点报价内的「包装费」或「运输费」，按订单设置包装方式、距离和运费单价。包装按成品外形、重量和数量估算箱数，运费按毛重和体积重的较大值计费。自提填 0 公里。实际包装费用、运费可分开录入，未到的账单请留空。</view>
        <view class="subheading gap-top">质检工时与费用</view>
        <view class="note">点报价内的「质检费」选择检测项目、抽检比例和费率。按复杂度与精度估算单件时间，抽检件数向上取整。实检件数、总分钟和费用分别用于校准单件时间和检测费率。质检工时单列，不计入机时费。请按客户验收要求确定抽检方案。</view>
        <view class="subheading gap-top">机时费率</view>
        <view class="note">在报价里点「加工费」，按机型填写同一周期的折旧、人工、电费、维护费及有效加工工时。自动模式优先采用该机型累计实测费用除以累计有效工时。调整费率不改变当前三轴工序和工时。</view>
        <view class="subheading gap-top">刀具损耗</view>
        <view class="note">按材料、刀具类型和刀径合并净切削时间。每组损耗费为净切削分钟除以每把寿命，再乘单价。刀具按工步匹配。点报价内的「刀具损耗费」可修改本单寿命和单价，或用实际消耗量和费用校准。</view>
        <view class="subheading gap-top">按刀路报价</view>
        <view class="note">在 AI 工艺编程中生成工序，后端会按各工步的单件切削长度和等效进给重新计价。精度已体现在刀路和进给中，切削时间不再乘精度系数。修改数量或费率可复用刀路，调整尺寸、材料或加工要求后需重新编程。</view>
        <view class="subheading gap-top">工艺参数库</view>
        <view class="note">新生成的工序按材料、工序和刀径匹配参数。保存参数库只影响本机新编程。需要更新现有刀路时，可在库内按新参数重算。历史刀路可按原参数复算。</view>
        <view class="subheading gap-top">外轮廓与倒角</view>
        <view class="note">外轮廓按单边余量和精加工留量分配粗精铣去除量。每刀切深决定分层数，侧向步距决定每层圈数。上下边倒角按各自长度计时。可在「校准参数」中分别填写上边和下边的实际长度，留空时按成品外形计算。</view>
      </Sheet>
      <Sheet v-if="panel==='quote' && quote" title="报价预览" @close="close">
        <button class="link" :disabled="!ready" @tap="panel='cam'"><UiIcon name="share" color="#2163f4" :size="16"/>核对并分享版本报价单</button>
        <Estimate compact :quote="quote" :pending="pending" :error="error" @details="showDetails(true)" @wear="showWearCost" @machine="showMachineCost" @inspection="showInspectionCost" @logistics="showLogisticsCost" @defect="showDefectCost" @recovery="showRecoveryCost" @fixture="showFixtureCost" @retry="recalculate"/>
        <template #actions>
          <view class="button-row">
            <button class="btn primary" :disabled="!ready || saved" @tap="saveQuote">
              <UiIcon :name="saved?'check':'save'" color="#ffffff"/>{{ saved ? '已保存' : '保存报价' }}
            </button>
            <button class="btn line" :disabled="!ready" @tap="copyQuote()"><UiIcon name="copy" color="#40516b" :size="17" />复制报价</button>
          </view>
          <view class="row between quote-tools" :class="{'with-finish':finishDetail}">
            <button class="link centered" @tap="showProgram"><UiIcon v-if="!finishDetail" name="code" color="#2163f4"/>查看 AI 工艺编程</button>
            <button class="link centered" @tap="showMaterialCost"><UiIcon v-if="!finishDetail" name="stack" color="#2163f4"/>材料成本校准</button>
            <button v-if="finishDetail" class="link centered finish-quote-entry" @tap="showFinishCost">表面处理校准</button>
          </view>
        </template>
      </Sheet>
      <Sheet v-if="panel==='details' && quote" title="计算明细" @close="returnDetails">
        <Breakdown :quote="quote"/>
        <template #actions><button class="btn primary" @tap="returnDetails">返回报价</button></template>
      </Sheet>
      <Sheet v-if="panel==='history'" title="报价记录" @close="close">
        <button class="cam-archive row between" @tap="panel='camHistory'"><UiIcon name="file" color="#2163f4" :size="18"/>查看版本报价单<view class="spacer"/><UiIcon name="right" color="#2163f4" :size="16"/></button>
        <view v-if="!records.length" class="empty"><UiIcon name="history" :size="40" color="#b8c6da"/>保存后可在这里查看报价记录</view>
        <view class="note" v-else>本机保留最近 30 份报价，图纸不会随记录保存。</view>
        <view class="record" v-for="r in records" :key="r.id">
          <view class="row between subheading"><text class="record-name">{{r.quote.part.name}}</text><text v-if="r.quote.toolpath">¥{{money(r.quote.cost.total)}}</text></view>
          <view class="note">{{ stamp(r.id) }} · {{ materialName(r.quote.part.material) }} · {{ r.quote.part.quantity }} 件 · {{ r.quote.toolpath ? '刀路报价' : '仅有参数 · 待编程' }}</view>
          <view class="note">{{r.quote.part.length}} × {{r.quote.part.width}} × {{r.quote.part.height}} mm<text v-if="r.quote.toolpath"> · 单件 ¥{{ money(r.quote.cost.unit) }}</text></view>
          <view class="row record-tools">
            <button class="minor" @tap="removeRecord(r.id)" aria-label="删除报价"><UiIcon name="trash" :size="16" /></button>
            <view class="spacer"/>
            <button v-if="r.quote.toolpath" class="minor record-timing" @tap="recordPath=recordPath===r.id?null:r.id">{{recordPath===r.id?'收起明细':'工时明细'}}</button>
            <button v-if="r.quote.toolpath" class="minor" @tap="copyQuote(r.quote)">复制报价</button>
            <button class="link" @tap="reuse(r)">{{r.quote.toolpath ? '按原参数重算' : '载入参数'}}</button>
          </view>
          <view v-if="recordPath===r.id" class="gap-top"><PathSummary :quote="r.quote"/></view>
        </view>
      </Sheet>
      <LibrarySheet v-if="panel==='library'" @close="close" @matched="showProgram"/>
      <MaterialSheet v-if="panel==='materialCost' && quote" :quote="quote" :material-name="materialName(quote.part.material)" @close="closeMaterialCost" @applied="appliedMaterialCost"/>
      <FixtureSheet v-if="panel==='fixtureCost' && quote" :quote="quote" @close="closeFixtureCost" @applied="appliedFixtureCost"/>
      <RecoverySheet v-if="panel==='recoveryCost' && quote" :quote="quote" :material-name="materialName(quote.part.material)" @close="closeRecoveryCost" @applied="appliedRecoveryCost"/>
      <DefectSheet v-if="panel==='defectCost' && quote" :quote="quote" @close="closeDefectCost" @applied="appliedDefectCost"/>
      <LogisticsSheet v-if="panel==='logisticsCost' && quote" :quote="quote" @close="closeLogisticsCost" @applied="appliedLogisticsCost"/>
      <InspectionSheet v-if="panel==='inspectionCost' && quote" :quote="quote" @close="closeInspectionCost" @applied="appliedInspectionCost"/>
      <MachineSheet v-if="panel==='machineCost' && quote" :quote="quote" @close="closeMachineCost" @applied="appliedMachineCost"/>
      <WearSheet v-if="panel==='wearCost' && quote" :quote="quote" :material-name="materialName(quote.part.material)" @close="closeWearCost" @applied="appliedWearCost"/>
      <FinishSheet v-if="panel==='finishCost' && quote && finish && finishDetail" :quote="quote" :detail="finishDetail" :material-name="materialName(quote.part.material)" :finish-name="finish.name" @close="closeFinishCost" @applied="appliedFinishCost"/>
      <DrawingSheet v-if="panel==='upload'||panel==='sample'" :sample-mode="panel==='sample'" :catalog="catalog" :ai="aiEnabled" @close="close" @sample="applySample"/>
      <CamSheet v-if="panel==='camHistory'" history-only @close="panel='history'"/>
      <CamSheet v-if="panel==='cam' && job" :quote="job" :sample="isSample && !path" :drawing-path="path" :ai="aiEnabled" @close="close" @program="startCamProgram"/>
      <ProgramSheet :for-cam="fromCam" @versions="panel='cam'" v-if="panel==='program' && job" :quote="job" :ai="aiEnabled" :attached="!!path" :sample="isSample && !path" :previous="program" @close="closeProgram" @priced="viewPrice"/>
    </block>
  </view>
</template>
<script setup>
import { computed, provide, ref, watch, onUnmounted } from 'vue'
// #ifdef MP-WEIXIN
import { onShareAppMessage, onLoad } from '@dcloudio/uni-app'
// #endif
import { useQuote, toast } from './useQuote'
import { money, stamp, digits } from '../../format'
import { releaseDrawing } from '../../api'
import UiIcon from '../../components/UiIcon.vue'
import Sheet from '../../components/Sheet.vue'
import NumBox from '../../components/NumBox.vue'
import Estimate from '../../components/Estimate.vue'
import DrawingSheet from '../../components/DrawingSheet.vue'
import CamSheet from '../../components/CamSheet.vue'
import ProgramSheet from '../../components/ProgramSheet.vue'
import LibrarySheet from '../../components/LibrarySheet.vue'
import PathSummary from '../../components/PathSummary.vue'
import Breakdown from '../../components/Breakdown.vue'
import MaterialSheet from '../../components/MaterialSheet.vue'
import FinishSheet from '../../components/FinishSheet.vue'
import WearSheet from '../../components/WearSheet.vue'
import FixtureSheet from '../../components/FixtureSheet.vue'
import RecoverySheet from '../../components/RecoverySheet.vue'
import DefectSheet from '../../components/DefectSheet.vue'
import LogisticsSheet from '../../components/LogisticsSheet.vue'
import InspectionSheet from '../../components/InspectionSheet.vue'
import MachineSheet from '../../components/MachineSheet.vue'

let statusTop = 0, capsuleGap = 0, headerStyle = ''
// #ifdef MP-WEIXIN
const win = wx.getWindowInfo?.() || wx.getSystemInfoSync()
const capsule = wx.getMenuButtonBoundingClientRect?.()
statusTop = win.statusBarHeight || 0
const validCapsule = capsule && capsule.left > win.windowWidth / 2 && capsule.height > 0
capsuleGap = validCapsule ? win.windowWidth - capsule.left : 92
headerStyle = 'height:' + (validCapsule ? Math.max(44, (capsule.top - statusTop) * 2 + capsule.height) : 44) + 'px'
// #endif

const { catalog, aiEnabled, form, sample, isSample, material, finishes, finish, job, canProgram, quote, ready,
  pending, error, records, saved, edit, rateError, beginRates, saveRates, newPart, connect,
  recalculate, load, selectMaterial, saveQuote, removeRecord, copyQuote,
  program, applyProgram, clearProgram, library, saveLibrary, rematchLibrary,
  calibrations, applyCalibration, canUndo, undoCalibration, materialPricing, finishPricing, wearPricing, machinePricing, inspectionPricing, logisticsPricing, defectPricing, recoveryPricing, fixturePricing } = useQuote()
const panel = ref('')
// #ifdef MP-WEIXIN
// 微信在页面级读取转发信息。只在客户版分享面板打开且凭证有效时提供链接。
let shareCard = null
provide('setQuoteShare', card => { shareCard = card })
onLoad(() => wx.hideShareMenu?.({menus:['shareAppMessage','shareTimeline']}))
onShareAppMessage(event => {
  if (event.from==='button' && shareCard && Date.parse(shareCard.expiresAt)>Date.now()) {
    return { title:shareCard.title, path:'/pages/share/index?token='+shareCard.token, imageUrl:'/static/part.png' }
  }
  return {title:'铣算 CNC',path:'/pages/share/index',imageUrl:'/static/part.png'}
})
// #endif
const recordPath = ref(null)
const path = ref('')
let attachedImage
// 原图仅在逻辑层传递，避免将大段 Base64 发送到小程序渲染层或自定义事件。
provide('drawing', () => attachedImage)
provide('acceptDrawing', applyDrawing)
provide('applyProgram', applyProgram)
provide('materialPricing', materialPricing)
provide('finishPricing', finishPricing)
provide('wearPricing', wearPricing)
provide('machinePricing', machinePricing)
provide('inspectionPricing', inspectionPricing)
provide('logisticsPricing', logisticsPricing)
provide('defectPricing', defectPricing)
provide('recoveryPricing', recoveryPricing)
provide('fixturePricing', fixturePricing)
const finishDetail = computed(() => finishPricing.describe(quote.value))
provide('processLibrary', {
  current: library, save: saveLibrary, rematch: rematchLibrary, catalog, material,
  calibrations, applyCalibration, canUndo, undoCalibration,
  canRematch: computed(() => ready.value && !!quote.value.toolpath)
})
const stage = computed(() => {
  if (error.value) return '参数待核对'
  if (pending.value) return '校验中…'
  if (program.value?.timingIssue) return '工步待补全'
  return '待编程'
})
const programCaption = computed(() => {
  if (quote.value?.toolpath) return quote.value.toolpath.operations.length + ' 道工步 · 单件 ' + digits(quote.value.time.cycleMin) + ' 分钟 · 查看与校准'
  if (program.value?.timingIssue) return '计时数据不完整，待补全'
  return aiEnabled.value ? '按刀路与进给计算工时，自动报价' : '预览本地工艺模板与 NC 草稿'
})
const options = computed(() => panel.value === 'material' ? catalog.value.materials :
  finishes.value.map(f => ({...f,...finishPricing.rates(f,form.value.material)})))
let fromMobile = false

connect()
// #ifdef H5
watch(panel, value => { document.body.style.overflow = value ? 'hidden' : '' })
// #endif
onUnmounted(() => releaseDrawing(path.value))
function materialName(id) { return catalog.value.materials.find(m => m.id === id)?.name || id }
function close() { panel.value = ''; recordPath.value = null }
function toStart() { close(); uni.pageScrollTo({ scrollTop: 0, duration: 200 }) }
function chooseOption(item) {
  if (panel.value === 'material') selectMaterial(item)
  else form.value.finish = item.id
  close()
}
function openRates() { if (catalog.value) { beginRates(); panel.value = 'rates' } }
function applyRates() { if (saveRates()) { close(); toast('已保存费率') } }
function showQuote() { if (error.value) recalculate(); else if (ready.value) panel.value = 'quote' }
function showDetails(mobile) { fromMobile = mobile; panel.value = 'details' }
function returnDetails() { panel.value = fromMobile ? 'quote' : '' }
const fromCam = ref(false)
function showProgram() {
  fromCam.value = false
  if (canProgram.value) panel.value = 'program'
}
function startJob() {
  if (error.value) return recalculate()
  if (!canProgram.value) return
  if (program.value?.timingIssue) return startCamProgram()
  panel.value = 'cam'
}
function previewDrawing() { if (path.value) viewImage(); else panel.value = 'sample' }
function startCamProgram() { fromCam.value = true; panel.value = 'program' }
function closeProgram() { if (fromCam.value) panel.value = 'cam'; else close() }
let materialOrigin = ''
function showMaterialCost() {
  if (!ready.value) return
  materialOrigin = panel.value
  panel.value = 'materialCost'
}
function closeMaterialCost() { panel.value = materialOrigin }
function appliedMaterialCost() { viewPrice(); toast('已更新材料记录和报价') }
let finishOrigin = ''
function showFinishCost() {
  if (!ready.value || !finishDetail.value) return
  finishOrigin = panel.value
  panel.value = 'finishCost'
}
function closeFinishCost() { panel.value = finishOrigin }
function appliedFinishCost() { viewPrice(); toast('已更新表面处理报价') }
let fixtureOrigin = ''
function showFixtureCost() {
  if (!ready.value) return
  fixtureOrigin = panel.value
  panel.value = 'fixtureCost'
}
function closeFixtureCost() { panel.value = fixtureOrigin }
function appliedFixtureCost() { viewPrice(); toast('已更新夹具分摊和报价') }
let recoveryOrigin = ''
function showRecoveryCost() {
  if (!ready.value) return
  recoveryOrigin = panel.value
  panel.value = 'recoveryCost'
}
function closeRecoveryCost() { panel.value = recoveryOrigin }
function appliedRecoveryCost() { viewPrice(); toast('已更新回收抵扣和报价') }
let defectOrigin = ''
function showDefectCost() {
  if (!ready.value) return
  defectOrigin = panel.value
  panel.value = 'defectCost'
}
function closeDefectCost() { panel.value = defectOrigin }
function appliedDefectCost() { viewPrice(); toast('已更新报废与返工报价') }
let logisticsOrigin = ''
function showLogisticsCost() {
  if (!ready.value) return
  logisticsOrigin = panel.value
  panel.value = 'logisticsCost'
}
function closeLogisticsCost() { panel.value = logisticsOrigin }
function appliedLogisticsCost() { viewPrice(); toast('已更新包装运输报价') }
let inspectionOrigin = ''
function showInspectionCost() {
  if (!ready.value) return
  inspectionOrigin = panel.value
  panel.value = 'inspectionCost'
}
function closeInspectionCost() { panel.value = inspectionOrigin }
function appliedInspectionCost() { viewPrice(); toast('已更新质检记录和报价') }
let machineOrigin = ''
function showMachineCost() {
  if (!ready.value) return
  machineOrigin = panel.value
  panel.value = 'machineCost'
}
function closeMachineCost() { panel.value = machineOrigin }
function appliedMachineCost() { viewPrice(); toast('已更新机时费率和报价') }
let wearOrigin = ''
function showWearCost() {
  if (!ready.value) return
  wearOrigin = panel.value
  panel.value = 'wearCost'
}
function closeWearCost() { panel.value = wearOrigin }
function appliedWearCost() { viewPrice(); toast('已更新刀具损耗报价') }
function viewPrice() {
  if (!ready.value) return
  // #ifdef H5
  if (window.innerWidth >= 860) { close(); return }
  // #endif
  panel.value = 'quote'
}
function viewImage() { uni.previewImage({ urls: [path.value] }) }
function detach() {
  releaseDrawing(path.value)
  path.value = ''
  attachedImage = null
  clearProgram()
}
function clearForm() { detach(); newPart() }
function applySample() { detach(); load(sample.value); close(); toast('已载入示例参数') }
function applyDrawing({ drawing, fields }) {
  detach()
  path.value = drawing.path
  attachedImage = drawing.image
  newPart(fields)
  close()
}
function reuse(r) {
  detach()
  load(r.quote.part, r.quote.toolpath, !!r.quote.toolpath)
  toStart()
  toast(r.quote.toolpath ? '已载入原参数与费率' : '已载入参数，请先编程')
}
</script>
<style>
@import './index.css';
</style>
