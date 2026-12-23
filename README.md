# 铣算 CNC

微信小程序和本地网页共用一套 uni-app / Vue 3 界面，后端为 Node.js HTTP 服务。首版针对三轴铣削、长方体毛坯、人民币未税报价。图纸识别与工艺编程共用阿里云百炼千问接口。金额由后端公式计算，可以逐项复核。

## 图纸 → 编程 → 工时与材料 → 报价

上传并核对图纸参数后，点「开始编程 → 千问读取原图 · 核对几何」。双面板件可核对圆角、上下倒角、逐孔坐标和各级深度。点「确认并生成刀路仿真」后，系统按工艺库生成三轴刀位，仿真去料，通过检查后按进给、快移、换刀和双面毛坯核算。可查看逐段刀位及成品厚度，按版本出单。按单号回查请打开「报价记录 → 查看版本报价单」。

**法兰安装板实测**　10 件、14 道工序、单件 627 段运动，整批机时 323.49 分钟，编程 28.4 分钟整批另计一次，净材料费 ¥194.17，未税合计 **¥1,409.05**。默认样例点「载入已核对的示例孔表」可使用同一份几何重新生成刀位、仿真和报价。当前采用内置 2.5D 工件去料仿真，未接入实机、厂商 CAM 或 DNC，不能用于上机放行。

[操作、算法和复测说明](docs/simulation.md) · [刀路](docs/simulation-paths.png) · [成品厚度](docs/simulation-stock.png) · [刀位与仿真 JSON](docs/simulation-positions.json) · [报价单 PDF](docs/simulation-quote.pdf)

打开版本单，点 **分享报价单**，可直接导出[客户报价图片](docs/share-poster.png)、复制客户文本，或一键生成 7 天有效的只读链接。客户可打印或保存 PDF。使用本机默认地址时，跨设备请发图片或文字。微信好友卡片和跨设备链接需要可访问的服务地址。详见[分享面板](docs/share.png)和[使用与部署说明](docs/share.md)。

[使用与复测说明](docs/cam.md) · [导入规范](docs/cam-format.md) · [教学 JSON](docs/cam-sample.json) · [千问估算单 PDF](docs/cam-quote.pdf) · [R01 样例试算单 PDF](docs/cam-sample-quote.pdf)

旧版千问工艺草稿和教学报告仍可用于对照。它们使用 13 道工步的估算长度，10 件机时 202.64 分钟，未税合计 ¥1,037.95。外部 CAM 文件可按 v1 结构导入，外部仿真编号只用于追溯。

## 历次校准与测试

[工装夹具校准与样图验证](docs/fixture.md) · [废料回收校准与样图验证](docs/recovery.md) · [报废返工校准与样图验证](docs/defect.md) · [包装运输校准与样图验证](docs/logistics.md) · [质检校准与样图验证](docs/inspection.md) · [机时费率校准与样图验证](docs/machine.md) · [刀具损耗校准与样图验证](docs/wear.md) · [表面处理校准与样图验证](docs/finish.md) · [材料成本校准与样图验证](docs/material.md) · [手机录入页](docs/mobile.png) · [工艺参数库](docs/library.png) · [刀路报价](docs/library-quote.png) · [编程工时校准与样图验证](docs/programming.md) · [辅助工时校准](docs/auxiliary.md) · [多轮实测](docs/library-stability.md) · [桌面预览](docs/desktop.png) · [法兰安装板图纸](src/static/sample.png)

## 刀路报价与工序编辑

1. 核对材料、尺寸、孔数、装夹次数等参数。首页仅校验参数。上传图纸后可以用千问识别，也可以直接填表。
2. 打开「AI 工艺编程」，按需开启「同时将原图发送给千问」。首屏示例可直接开启「同时将示例图发送给千问」。点击「使用千问生成并报价」后，千问提取孔表、外形、倒角和附加工步。后端展开加工工序，匹配工艺参数库，逐步计算工时并更新整批未税价。只传参数时按直角矩形估算，省略倒角，孔加工按厚度和 Ø10 参考进给估算。
3. 在「工时明细」点开工步查看估算依据。若出现外轮廓过短提示，请检查是否漏计直边、圆弧和层数。「校准参数」可录入实际累计刀路、等效进给和辅助秒数，点击「更新报价」即可重算。若缺少进给或装夹等信息，草稿不能出价，可通过「补全工步」修正。重新生成失败时，原有的完整刀路保持不变。
4. 只改数量、名称、工装夹具设置、废料回收参数、报废返工计费方式、包装运输方案、质检方案、机时费率、材料单价或加价率会复用单件刀路，无需再次请求模型。更换图纸或改变材料、成品尺寸、余量、去除率、孔数、装夹、精度或表处会清除当前工艺和价格，需重新编程或导入匹配的 CAM 报告。旧单没有刀路时只能载入参数。

## 工装夹具成本校准

1. 从「报价预览 → 工装夹具费」选择通用虎钳、专用软爪、组合夹具或专用夹具。可修改单套制作成本和使用寿命，留空时按夹具类型、零件复杂度推荐。每次装夹算一次使用，整批按交付数量乘每件装夹次数分摊。机时费已含夹具时可关闭单独计费。
2. 录入同一周期实际工装夹具费用与实际使用次数。整套费用须对应全寿命次数。按「预览校准」核对单次费、整批夹具费与未税报价，点「应用校准并重算」后保存到本机。
3. 相同夹具类型、复杂度和每件装夹次数共用累计费用除以累计使用次数的实测费率。可选择只用预算、查询最近 20 次记录、撤销最近一次校准。历史单可按原参数或本机最新记录重算。

[样图报价对照](docs/fixture.md)中，10 件共装夹 20 次。通用虎钳按推荐成本 750 元、寿命 3,000 次分摊 5 元。模拟实际费用 900 元、使用 1,800 次后分摊 10 元，整批未税价从 ¥1,037.95 调整至 ¥1,043.95。下方历次案例按当时未单列夹具费的方式复算。

## 废料回收收益校准

1. 在「报价预览」的净材料费下点「废料回收校准」。新单按材料牌号优先采用本机历史回收率和单价，无记录时使用演示预算。可修改该材料的预算、只用预算或关闭抵扣。采购价已经扣过废料款时请关闭抵扣。
2. 按同一批次填实际投入件数、报废件数、回收净重和未税回收总金额。理论废料为投入毛坯总重减去合格品净重，已包含报废件的切屑。额外采购损耗不参与回收。录入回收凭证不会改变生产报废率。
3. 核对「预览校准」后点「应用校准并重算」。同牌号按累计回收重量除以累计理论废料重量修正回收率，按累计收入除以累计实收重量修正单价。可查最近 20 笔本机记录、撤销最近一次。抵扣后净材料费最低为零。

[样图测试](docs/recovery.md)模拟投入 100 件，最终报废 4 件，回收 25 kg，收入 300 元。保持报价预计报废率 2% 时，10 件回收抵扣由 ¥26.46 调整为 ¥29.74，未税总价从 ¥1,031.95 降至 ¥1,028.02。另按下方生产工单同步校准报废与返工后，10 件抵扣 ¥31.25，未税 ¥1,055.70。下方历次案例保留未扣除回收款的原口径。

## 报废率与返工成本校准

1. 在「报价预览」中点「报废补做费」或「返工费」。默认优先匹配同材料、复杂度、精度、装夹次数和工序组合的累计记录。无匹配工序记录时使用演示基准。
2. 每批填一次实际投入件数、最终报废数和返工后合格数。投入含补做件。返工后仍报废的只计报废，同一件多次返工只计一件，返工工时和费用填合计。
3. 返工费选择「额外费用」时，工时按本单机时费率另计。选择「含工时总费用」时，费用已经包含工时，返工分钟只统计一次。核对「预览校准」后再点「应用校准并重算」。
4. 可以只用基准估算、关闭单独计费、按本机最新记录重算或撤销最近一次录入。本机保留累计数据、最近 20 次录入和历史单原参数。客户报价不显示报废、返工等内部数据。

[示例图测试](docs/defect.md)使用模拟工单，投入 100 件、最终报废 4 件、返工合格 8 件、返工 60 分钟、额外费用 40 元。10 件未税总价由 ¥1,063.70 调整至 ¥1,093.20。下方包装运输和更早案例按原口径复核，未单列报废与返工。

## 包装与运输成本校准

1. 在「报价预览」的「费用构成」点「包装费」或「运输费」，修改包装方式、运输距离和运费单价。默认演示方案是纸箱、300 公里、0.01 元/(kg·km)，请按实际线路调整。自提填 0 公里，保留包装费。也可关闭两项单独计费。
2. 按成品尺寸、单边缓冲和成品净重计算单箱件数，再按订单数量向上取整。整批运费按毛重与体积重的较大值向上取到 0.1 kg，乘运输距离和单价。超常规箱规时标明需复核的单件定制箱估价。
3. 填本次实际包装费或运费的整批未税总额，两项可分开录入。未到账的费用留空，确实免费才填 0。点「预览校准」核对变化，再点「应用校准并重算」。包装按方式累计校准，运费按包装方式及里程段累计。固定运费单价模式仍采用包装校准记录。
4. 本机保存累计记录和最近 20 次录入，可撤销最近一次。历史报价保留当时设置，支持按本机最新记录重算。复制给客户的报价会说明包装方式、含运费或自提，不列内部费用明细。

[示例图报价](docs/logistics.md)中，10 件装 1 箱，计费重 5.2 kg。模拟实际包装费 18 元、运费 24 元后，未税总价从 ¥1,041.16 变为 ¥1,056.32。以下质检、机时及更早的测试均保留当时未单列包装与运费的口径。

## 质检工时与费用校准

1. 点「报价预览」→「费用构成」→「质检费」，可选外观、尺寸、孔径与孔位、形位公差、粗糙度。设置抽检比例和检测费率。默认选外观、尺寸，抽检 20%，预算 90 元/小时。请按图纸与客户验收要求确定实际方案。
2. 检测件数按订单数量乘抽检比例向上取整。未校准时按检测项目基准分钟之和乘零件复杂度和精度系数估时。独立的质检工时计入总工时，加工费只使用原加工分钟。若机时费率已含质检费，可在质检设置关闭单独计费。
3. 填写本批实检件数、实际质检总分钟和未税总费用。点「预览校准」后核对报价，确认再点「应用校准并重算」。按复杂度、精度及项目组合分别累计，单件分钟按实检量加权，检测费率按实际用时加权。
4. 本机保留累计记录及最近 20 次录入，可撤销最近一次。历史单沿用原方案，也可按本机最新质检记录重算。客户报价只列质检范围和数量，不显示内部成本和费率。

[样图对比](docs/inspection.md)中，10 件计划检测 2 件。用模拟数据将质检工时从 5 分钟校准至 8 分钟，质检费从 ¥7.50 调整为 ¥16.00，整批未税报价从 ¥1,005.92 变为 ¥1,016.12。下文机时、刀具及更早的校准案例均保留当时未单列质检费的口径。

## 机时费率校准

1. 在「报价预览」的「费用构成」中点「加工费」，再点「切换机床或修改预算」。支持立式、卧式和龙门加工中心，均按现有三轴工艺估时。无自定义设置时默认选立式加工中心。
2. 输入同一周期的设备折旧、人工成本、电费、维护费用和有效加工小时。预算费率等于四项费用合计除以有效小时。可选「优先用实测」或「使用预算」。原「费率设置」中直接改机时费率会设为该机型的固定手填价。
3. 录入该机型本期实际运行工时。运行中有空转待料等无效时间时，另填扣除后的有效工时。同期费用可填总额或分项录入。请排除单独计费的材料、刀具、质检及外协费，每期只录入一次。
4. 点「预览校准」，核对本期与累计费率、加工费和整批未税价。应用后，该机型按累计费用除以累计有效工时计价。可查询最近 20 次本机记录、撤销最近一次。历史报价保留原费率，也可按最新设置重算。

[示例图及校准结果](docs/machine.md)使用模拟费用 21,600 元，运行 180 小时、有效 160 小时。立式加工中心从 120 元/h 调整到 135 元/h。10 件未税报价从 ¥996.92 变为 ¥1,066.06，工时、材料、刀具和外协费用保持原值。

## 刀具损耗校准

新订单默认单独计算刀具损耗费。若机时费率已含刀具费用，请在「费率设置」关闭「单独计算刀具损耗费」。保留本机实耗记录，历史报价按保存时的计费方式复算。下文早期材料、外协与工时案例均沿用未单列刀具费的口径。

1. 打开「报价预览」，点「刀具损耗费」一行进入校准。刀路报价按材料、刀具类型、刀径归组。录入前请核对刀型和刀径。
2. 点「切换刀具」选本次实测的一组。可点「修改」为本单设置寿命和单价。录入实测件数、所选刀具的实际折算把数和未税总费用。可补填对应的净切削分钟，留空则按该刀单件切削时间乘实测件数计算。
3. 核对「预览校准」的原估价、实际消耗、寿命、单价和整批总价。点「应用校准并重算」后，同材料、同类型、同刀径的新订单可复用。记录保存在本机，可查询最近 20 次、撤销最近一次。

[千问附图编程验证](docs/wear.md)把法兰安装板的 13 道工步归为 8 组刀具。10 件按默认刀具参数计价 ¥996.92，模拟 Ø40 面铣刀实耗 0.30 把、费用 42 元后为 ¥1,016.82。校准只调整刀具成本和对应加价。

## 表面处理成本校准

1. 选择材料和表面处理工艺，点「表面处理」旁的「校准」，或从手机「查看报价」进入「表面处理校准」。选「无表面处理」时费用为零。
2. 确认单件处理面积（dm²）、单价（元/dm²）和每批最低收费。默认按成品外接长方体的六面估算。局部处理、孔壁或遮蔽可在「修改处理面积、单价和最低收费」中按本单修正。
3. 录入这次送件数量和对应的未税外协总额，剔除运费。按「预览校准」核对计费方式，自动判断与账单不符时可返回手选。每张账单只录一次。
4. 点「应用校准并重算」。同材料牌号、同工艺的新订单可复用校准费率。按面积计费和最低收费分别累计。可查看最近 20 次本机记录、撤销最近一次，或从历史报价中选择按最新外协记录重算。

[法兰安装板示例图验证](docs/finish.md)使用模拟外协费校准阳极氧化。10 件按面积计费，未税总价从 ¥921.34 调整为 ¥955.90。2 件按最低收费，未税总价从 ¥334.99 调整为 ¥352.99。工时、刀路和材料成本均保持原值。

## 材料成本校准

1. 在首页或手机「查看报价」中打开「材料成本校准」。需先完成刀路报价。核对材料牌号与毛坯长、宽、厚。
2. 填本次实测件数、这些毛坯的合计采购重量（kg，含锯缝和边料）以及同批采购金额（元，未税，不含运费和加工费）。只填这一次采购，不要重复提交已累计的批次。
3. 「预览校准」显示同件数的预估与实购差异，以及按原订单数量计算的材料费和未税总价。点击「应用校准并重算」后保存到本机。相同材料及毛坯规格自动复用累计单价与损耗，其他规格继续用各自的设置。
4. 在「材料校准记录」查最近 20 次录入，可撤销最近一次。历史报价按原材料数据复算，也能选择「按最新材料记录重算」。工艺参数库与材料采购记录独立保存。
5. 在「费率设置」按牌号设基础单价和采购损耗率，默认损耗为 0%。开启「优先使用同规格采购记录」时，匹配的实购记录优先。关闭后可按手动费率试算，采购记录保留。

千问附图编程得到的 10 件法兰板订单，使用模拟采购记录校准后，材料费由 ¥220.49 调整为 ¥252.00，未税总价由 ¥921.34 调整为 ¥959.15。详见[计算依据、录入截图和两种批量对照](docs/material.md)。

## 录入实际工时和自动校准

1. 生成刀路报价，或从「报价记录」按原参数载入刀路。在「AI 工艺编程」的「工时明细」里点「录入实际工时」。如果旧单的库版本已变，请先核对工艺条件，再从「工艺参数库」按库重算。
2. 在「实际编程时间」填本批全部装夹的编程合计分钟。只校准编程可留空其他时间。编程和装夹调机各按整批计一次，不乘订单数量或实测件数。
3. 校准按件计的工时，先填实测件数。每步的换刀、快移分别填这些工件的合计秒数，装卸填这些工件的合计分钟。装夹调机填整批所有装夹合计分钟，只计一次。未测项留空，确认未耗时的辅助项填 0。编程和停机不计入这些工时。
4. 需要校准进给时，直接填净切削分钟。如选择「含辅助」填工步总分钟，必须同时提供该步实测换刀和快移秒数。点「预览校准」，核对总价和分项偏差。「应用校准并重算」会更新本机规则、记录和当前报价。仅预览或取消时不会保存。
5. 在「工艺参数库 → 实测校准记录」查最近 20 次录入。库未被再次修改时可撤销最近一次校准。若当前订单仍保持该次校准结果，撤销也会恢复其原报价。已保存的历史报价始终保留原快照。

**编程校准**按复杂度、工序数、装夹次数和精度匹配，每批贡献一个样本。相同条件跨材料共用，修改刀具规则不清除编程统计。生成刀路后使用实际工序数和对应校准系数。详见[初始参数、计算公式与两种批量报价](docs/programming.md)。

**只填编程或辅助时间时，切削时间和进给保持不变。** 换刀和快移按材料、工序、刀径分别累计总秒数和对应件数。装卸与装夹调机按材料、装夹次数和精度分别累计实测与原公式的比值。净切削用累计刀路长度除以累计实测净分钟来校准报价等效进给。旧库没有换刀、快移分项时初始各分一半，保持辅助合计和原报价不变。详见[分项公式和示例图对照](docs/auxiliary.md)。

## 工艺参数库

手机首页在「加工要求」旁进入，桌面端从顶部导航进入，编程和工时明细中也有入口。默认库含 6 种材料、9 类工序、294 条规则。以[样图报价](docs/library-stability.md)为例，该次测试未单列刀具费，10 件未税 921.34 元。

1. 选材料和工序，点刀径编辑，或点「新增刀径」。孔工序按各级目标孔径建规则。辅助秒数按单件每道工步计，同组多孔只计一次该级的辅助时间。
2. 可对非孔工序开启「固定使用此刀径」，同一材料和工序只保留一个指定刀径。点「暂存规则」后再点「保存参数库」。恢复默认也要保存才生效。
3. 自定义库保存在当前设备。首次生成和重新编程时自动应用，参数库和费率不会发送给千问。旧报价沿用工步快照。点击「按库重算当前报价」才会重新选刀，覆盖当前切削参数及相应的人工校准值，保留孔表尺寸和实测倒角边长。重算不需要模型调用。
4. 在工时明细可查指定、精确或就近匹配的刀径，展开工步可查看材料、版本和计算依据。人工校准会移除该步的匹配标识。

| 工序 | 自动选取的参考直径 | 库中工艺参数 |
| --- | --- | --- |
| 粗铣平面、精铣平面 | 成品短边的一半 | 切深、横向步距、进给、辅助时间，精铣另有留量 |
| 粗铣外轮廓、精铣外轮廓 | 成品高度的一半 | 轴向切深、侧向步距、进给、辅助时间，精铣另有留量 |
| 钻孔、锪沉孔、镗孔 | 当前一级孔径 | 进给、辅助时间，镗孔另有径向步距 |
| 倒角、通用铣削 | 分别为 Ø10、Ø12 | 进给、辅助时间 |

只在同材料、同工序内选刀。未指定刀径时先查同径，再选最接近的规格，等距选小径。孔径始终以图纸或校准值计，不会因为就近匹配而改动尺寸。缺少整个匹配组时提示补充规则。面铣沿长边走刀，层数按本步去除量除以切深向上取整。粗精两阶段共用精铣留量，若留量达到或超过单边毛坯余量，则两阶段均分。首级孔按一次等效轴向行程计，其余级 Ø25 及以下按锪孔计，更大孔径按分刀镗削计。额外槽腔或不规则外形沿用分段行程估算，按通用铣削规则计时。

这些默认值和选刀方法是三轴预算假设。请按本厂刀具、设备和历史工时标定，核对孔表与外形标注。参数库和工序草稿不能直接用于机床运行。

## 启动

使用 Node.js 22.13 以上版本，建议使用标准发行版 Node.js 24。如已生成构建目录，直接在项目根目录运行 `npm start`，打开 [本地报价页](http://127.0.0.1:8787/)。如已启动，直接打开链接即可。计算服务只依赖 Node.js 内置模块。

首次从 Git 仓库获取源码后，在项目根目录运行以下命令。

```sh
npm ci
npm run build
npm start
```

如果 macOS 在构建时报告 Rollup 原生模块签名与宿主不一致，使用系统安装的 Node.js。在本机可以运行 `PATH="/usr/local/bin:$PATH" npm run build`。

### 微信开发者工具

1. 保持后端运行。导入 **dist/build/mp-weixin** 文件夹，内含 project.config.json。可先用测试模式在模拟器调试，默认 AppID 是 touristappid。
2. 小程序开发版默认请求 http://127.0.0.1:8787 。本机调试关闭了 URL 校验。模拟器若仍拦截请求，请在开发者工具的本地设置中检查域名校验。手机上的 127.0.0.1 指向手机自身。
3. 真机和上线前，用自己的微信 AppID 替换 src/manifest.json 中 mp-weixin.appid，恢复 urlCheck，给后端配置 HTTPS 域名，并在小程序后台登记 request 合法域名。将项目根目录 .env 内 VITE_WX_API_BASE 改成该服务的 HTTPS 根地址，不带 /api。重新运行 `npm run build:wx`，再导入编译目录。
4. 修改源码时可用 `npm run dev:wx` 监听并导入 dist/dev/mp-weixin。只调浏览器时可用 `npm run dev:h5`，开发代理默认指向本机 8787 端口。

## 千问配置与图纸处理

项目根目录的 `.env` 仅在本机使用。若文件不存在，先从 `.env.example` 复制。给 DASHSCOPE_API_KEY 填入对应地域的百炼 API Key，保存后重新打开小程序或刷新网页。后端在下次请求时读取最新千问配置，无需重启。系统环境变量优先于同名文件配置。修改 HOST 或 PORT 后需要重启服务。API Key 不能放入小程序源码或任何 VITE_ 变量。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| DASHSCOPE_API_KEY | 留空 | 留空时可手填报价、选图对照和预览本地工艺模板 |
| QWEN_BASE_URL | https://dashscope.aliyuncs.com/compatible-mode/v1 | 北京地域兼容接口，也可用同地域业务空间专属地址 |
| QWEN_VISION_MODEL | qwen3.7-flash | 识图，需支持图片、JSON 输出及关闭思考 |
| QWEN_CODE_MODEL | qwen3.7-flash | 工艺编程。如需附图，所选模型也需支持图像 |
| QWEN_TIMEOUT_MS | 45000 | 单次模型请求超时，范围 1 到 180000 毫秒 |
| HOST、PORT | 127.0.0.1、8787 | 默认只在本机提供服务 |

模型能力和地域地址可查阅阿里云[千问模型说明](https://help.aliyun.com/zh/model-studio/qwen3-7-flash)与[兼容 API 文档](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)。本项目只配置千问，未引入其他 AI 服务。

- **上传图纸**支持单张 PNG、JPG、WebP，最多 5 MiB。暂不直接解析 PDF、DWG 或 STEP。选择图片后点击「千问识别」才会将原图经后端交给模型。请先确认图纸外发权限。
- **识图回填**会列出提取结果和复核说明。确认后才替换当前零件，未识别的名称、材料、长宽高或去除率需手填。缺失的数量、孔数、装夹、精度、表处分别暂取 1 件、0 孔、2 次、标准、无表处，务必复核。
- **AI 工艺编程**按已核对的零件与毛坯生成工序和切削动作，后端按同一工序序列生成带占位符的伪 NC 草稿。默认只发加工参数，不发报价金额、费率、批量或表单名称。勾选附图时会再发送原图，包括图中可能存在的客户资料。没有密钥时只展示明确标明来源的本地规则模板。
- **草稿禁止直接上机**。未做控制器后处理、具体刀路、碰撞检查或切削参数验证。请由编程员复核原图、坐标、刀具和夹具，完成仿真及试切。
- **普通报价的保存按钮**只在当前设备保留最近 30 份快照。刀路报价会保存本次计时使用的工步、参数和估算依据。图纸与伪 NC 草稿不写入记录。复制给客户的文本不含内部成本、工时费率、加价率或刀路明细。

- **版本报价单**在服务端 `.local/cam-quotes` 单独存档，包含订单、刀路、材料、费用和版本快照。本机留最近 20 条摘要。该目录不放入源码包。当前接口用于本机，部署到外网前需要鉴权和订单隔离。

## 报价口径与校准

首页载入法兰安装板示例参数。确认后点「开始编程」，可导入 [CAM 教学刀路](docs/cam-sample.json) 或使用千问生成工序。参数校验只返回工件和毛坯。完整刀路生成后再核算工时和费用。

| 示例图 10 件 · 13 道工步 | 结果 |
| --- | --- |
| 单件毛坯 | 124 × 84 × 28 mm，0.78745 kg |
| 单件循环 / 整批调机与首件 | 17.8644 分钟 / 24 分钟 |
| 整批占机 / 编程 / 质检 | 202.64 分钟 / 27.8 分钟 / 5 分钟 |
| 采购成本 / 回收抵扣 / 净材料费 | ¥220.49 / ¥26.46 / ¥194.03 |
| 机时费 / 整批编程费 | ¥405.29 / ¥55.60 |
| 未税整批报价 / 参考均价 | **¥1,037.95** / ¥103.80 |

[版本单据及费用明细](docs/cam.md)分开列示机时费和编程费。普通刀路报价的加工费包含编程，不能再加收编程费。历史测试沿用当时的计费设置，可参阅[编程工时校准](docs/programming.md)和[辅助工时校准](docs/auxiliary.md)。

默认价格、刀具寿命、装卸节拍、精度系数和表面处理费均为演示数据。建议用实际采购、历史工单和外协账单校准。页面「费率设置」可修改单边余量、机时费率、成本加价率、当前材料单价和采购损耗率。材料单价与采购损耗率按牌号保存在本机，机时费率按机型保存，余量和加价率各材料共用。历史重算复用原单据输入值。其余系数见 [server/pricing.js](server/pricing.js) 的 catalog 和 estimateTime。

1. 毛坯长、宽、高各为成品尺寸加两倍单边余量。材料重量 kg = 毛坯体积 mm³ × 密度 g/cm³ ÷ 1,000,000。
2. 净体积 = 成品包络体积 × (1 − 去除率)。去除率含孔槽、排除外层余量。切除体积 = 毛坯体积 − 净体积。
3. 普通刀路报价按「整批加工分钟数 = 编程 + 调机 + 单件节拍 × 数量」计算。编程基准分钟 =（复杂度基础分钟 + 0.6 × 工序数 + 4 × 装夹次数）× 精度系数。刀路报价中的编程、调机与装卸可应用各自的校准系数。
   - 每步切削分钟数 = 单件累计切削长度（mm）÷ 该步等效进给（mm/min）。单件节拍 = 各步切削时间之和 + 各步辅助秒数之和 ÷ 60 + 装卸分钟数。不同进给分别计算。快移、换刀等只计辅助时间。切削时间不再另乘精度系数。
4. 材料费按含采购损耗的计费重量乘采购单价计算，去除率和切屑不再额外计费。加工费按整批加工分钟 ÷ 60 × 机时费率计算。设备折旧、人工、电费和维护费通过机时费率分摊一次。整批表面处理费取「单件处理面积 × 件数 × 面积单价」与「每批最低收费」的较高值。单件面积默认按成品包络六面计算。加价率以成本为基数，与销售毛利率含义不同。
5. 每组刀具费 = 单件净切削分钟 × 件数 ÷ 刀具寿命 × 单价。各组费用按未舍入值合计，整批取到分。净切削时间不含装卸、调机、编程、换刀或快移。
6. 质检分钟 = 单件质检分钟 × 计划检测件数。质检费 = 质检分钟 ÷ 60 × 检测费率。整批总工时为加工和质检工时之和。
7. 包装费 =（箱数 × 箱价 + 成品总包材面积 × 包材单价）× 包装系数。运费 = 计费重 × 运输公里数 × 每公斤公里运费单价。
8. 按合格交付数量分摊补做与返工损失。补做仅计材料、单件循环加工和刀具损耗，固定编程、调机、质检及后续外协物流均不重复计入。预计损失工时单列，不增加计划加工费。
9. 回收收益按交付件切屑加预计报废毛坯的总重，乘回收率和回收单价估算。报废补做费仍用原始采购成本，整批回收抵扣只在材料费中结算一次。
10. 工装夹具费 = 数量 × 每件装夹次数 × 单次使用费。预算按单套制作成本除以寿命次数，实测按同类型、复杂度与装夹次数的累计费用除以累计实际使用次数。调机工时已在加工费中核算。
11. 各分项按整批四舍五入到分，未税总价为净材料费、加工、表面处理、刀具损耗、工装夹具、质检、报废补做、返工、包装和运费中启用的各项成本及加价之和。单件均价为总价除以件数后的展示值。每单按一种夹具方案估算，报价未含所选项目以外的检测。复杂曲面、深腔、薄壁和高精度件需单独核价。

## 面铣、孔系与轮廓校准

「校准参数」支持调整刀径、横向步距、层数、走刀方向、孔径、定深孔深度、孔组数量、镗削径向步距、进给和辅助时间。每次修改由后端重新推导工步。同轴各级共用孔数，改变中间孔径后会联动重算下一台阶。历史刀路仍可按当时的累计长度复算，使用新公式需重新生成工步。

- 面铣按毛坯平面覆盖。首道覆盖一个刀径，余宽除以步距向上取整后再加首道，乘以层数即总道数。每道起止各加半个刀径。
- 钻、锪底孔按一次等效轴向行程估算。分刀镗削按相邻孔径的单边余量计算次数，各级分别使用从同一入口面量起的孔深。计算细节、适用条件及补估说明见[分项实测](docs/geometry-quote.md)。
- 等圆角或直角矩形的外轮廓以单边毛坯余量减精留量作为粗加工余量。轴向切深决定层数，侧向步距决定每层圈数，逐圈按刀具半径和剩余余量修正刀心长度。上、下边倒角各按本侧倒角前的外缘长度计价，支持分别填实测边长。详见[分项算式与校准实测](docs/profile-quote.md)。
- 每行的 `geometry.mode` 可取 `face`、`hole`、`profile` 或 `chamfer`。提交 `toolpath` 重算时，带几何的工步不沿用客户端总长、道数或小计。普通工步仍可提交单件累计长度。可查看[样例响应](docs/library-tests.json)的 `runs[0].program.quote.toolpath` 字段。旧版分项实测文档中的刀具和工时保留原值。

## 接口与测试

所有 POST 均使用 application/json。报价、重匹配和校准需提交有效刀路，版本报价也支持完整 CAM 报告。错误形如 `{"error":"提示信息"}`。服务不写图纸文件，也不记录请求正文。

| 路径 | 请求 | 结果 |
| --- | --- | --- |
| GET /api/health | 无 | 服务状态与是否配置了密钥，未探测账号额度 |
| GET /api/config | 无 | 材料、加工选项、费率、校验范围、示例 part 和 AI 配置状态 |
| GET /api/cam/sample | 无 | 法兰安装板教学报告 |
| POST /api/cam/geometry | part、image | 千问独立读图并校验参数，返回待核对几何 |
| POST /api/cam/preview | part、simulation 或 cam 或 toolpath、可选 options | 返回版本、工时材料、费用、previewId，板件仿真另含完整刀位和去料结果 |
| POST /api/cam/quote | 预览输入和 previewId | 后端复算、校验版本、存档并返回单号 |
| GET /api/cam/quotes/{id} | 单号 | 内部存档快照 |
| GET /api/cam/quotes/{id}/print | 单号 | 内部打印留档，客户版见[分享说明](docs/share.md) |
| POST /api/part | 平铺 part 各字段 | 只返回校验后的 part、stock，不计价 |
| POST /api/quote | 平铺 part 各字段，须带同级 toolpath 对象 | part、stock、time、cost、warnings、编程估算依据 programming，按刀路计时还会返回重新汇总的 toolpath |
| POST /api/calibrate-fixture | `{"part":{…,"fixture":{"type":"vise","mode":"auto"}},"toolpath":{…},"rules":[],"actualCost":900,"actualUses":1800}` | 预览夹具校准，返回 beforeQuote、quote、measurement、rules 和 warnings，须提供有效 toolpath |
| POST /api/calibrate-recovery | `{"part":{…,"recovery":{}},"toolpath":{…},"rules":[],"producedCount":100,"scrapCount":4,"actualWeightKg":25,"actualAmount":300}` | 预览废料回收校准，返回 beforeQuote、quote、measurement、rules 和 warnings |
| POST /api/calibrate-defect | `{"part":{…,"defect":{}},"toolpath":{…},"rules":[],"producedCount":100,"scrapCount":4,"reworkCount":8,"reworkMin":60,"reworkCost":40,"costBasis":"extra"}` | 预览报废返工校准，返回 beforeQuote、quote、measurement、rules 和 warnings |
| POST /api/calibrate-logistics | `{"part":{…,"logistics":{}},"toolpath":{…},"rules":[],"actualPackaging":18,"actualFreight":24}` | 预览包装或运输校准，返回 beforeQuote、quote、rules、measurement、warnings。至少一项费用，须提供有效 toolpath |
| POST /api/calibrate-inspection | `{"part":{…,"inspection":{}},"toolpath":{…},"rules":[],"actualCount":2,"actualMin":8,"actualCost":16}` | 质检校准预览，返回 beforeQuote、quote、rules、measurement、warnings。须提供有效 toolpath |
| POST /api/calibrate-machine | `{"part":{…,"machineType":"vmc"},"toolpath":{…},"rules":[],"actualHours":180,"effectiveHours":160,"actualCost":21600}` | 校准当前机型，返回 beforeQuote、quote、rules、measurement、warnings。可改用 actualCosts 分项录入 |
| POST /api/calibrate-wear | `{"part":{…,"wearRules":[]},"toolpath":{…},"rules":[],"toolType":"faceMill","diameterMm":40,"pieces":10,"actualConsumption":0.3,"actualCost":42}` | 校准一组刀具寿命与单价，返回 beforeQuote、quote、rules、measurement、warnings。可另传 actualCutMin |
| POST /api/calibrate-finish | `{"part":{…},"toolpath":{…},"rules":[],"pieces":10,"actualCost":115.2,"basis":"auto"}` | 预览外协校准，返回 beforeQuote、quote、rules、measurement、warnings。须提供有效 toolpath |
| POST /api/calibrate-material | `{"part":{…},"toolpath":{…},"rules":[],"pieces":5,"actualWeightKg":4.2,"purchaseCost":126}` | 计算材料校准预览，返回 beforeQuote、quote、rules、measurement、warnings。须提供有效 toolpath |
| POST /api/analyze | `{"image":"data:image/png;base64,…"}` | fields、notes |
| GET /api/process-library | 无 | 默认 rules、operations、limits、revision |
| POST /api/process-library | `{"rules":[…],"overheads":[…],"programming":[…]}` | 校验、排序并计算版本，返回规范化的库，不改服务端默认值 |
| POST /api/program | `{"part":{…},"image":"可选的图片 Data URL","library":{"rules":[…]}}` | source、operations、code、warnings。通过校验时附完整 quote，工步含 match。缺少计时数据时附 timingIssue 和 spec 供补全 |
| POST /api/rematch | `{"part":{…},"toolpath":{…},"library":{"rules":[…]}}` | 验证原刀路与工件条件，重新匹配后返回完整报价 |
| POST /api/calibrate | `{"part":{…},"toolpath":{…},"library":{"rules":[…]},"basis":"cut","pieces":2,"programmingMin":42,"handlingMin":6,"setupMin":32,"measurements":[{"index":0,"toolChangeSec":18,"rapidSec":16}]}` | 本机计算预览，返回 beforeQuote、quote、groups、auxiliary、可选的 programming、warnings、beforeRevision、revision 及更新后的 library |

工装夹具的演示参数见 `catalog.fixture`。传 `part.fixture` 和可选的 `part.fixtureRules`。可指定 `makingCost` 和 `lifeUses`。报价返回 `fixtureCost` 分摊依据和 `cost.fixture` 整批费用。不传对应字段沿用旧计价。详见[工装夹具计算规则](docs/fixture.md)。

废料回收的演示参数见 `catalog.recovery.byMaterial`。传 `part.recovery` 和可选的 `part.recoveryRules`，原单用 `part.recoveryRule` 快照。返回 `recoveryCost`，其中 `grossMaterial` 为抵扣前金额。`cost.material` 已扣除 `cost.recovery`，不要再次相减。旧单不传回收字段仍按原价。详见[废料回收复算](docs/recovery.md)。

报废与返工的演示参数见 `catalog.defect`。传 `part.defect` 及可选的 `part.defectRules` 启用。返回 `defectCost`、`cost.scrap` 和 `cost.rework`。旧单省略这两个输入时不单列报废和返工。详见[计算规则、录入示例和复核](docs/defect.md)。

包装方式、箱规、里程段和演示方案见 `catalog.logistics`。传 `part.logistics` 和可选的 `part.logisticsRules` 启用。返回 `logisticsCost`、`cost.packaging` 和 `cost.freight`。旧单省略这两个输入时不单列包装与运费。详见[包装运输字段与复核](docs/logistics.md)。

质检项目与默认方案在 `catalog.inspection`。报价传 `part.inspection` 及可选的 `part.inspectionRules`。结果包含 `inspectionCost`、`cost.inspection`、`time.inspectionMin` 和含质检的 `time.combinedMin`。机时计价仍用 `time.totalMin`。旧单省略质检字段时不单列质检费。详见[质检字段与测试](docs/inspection.md)。

机床列表和初始预算在 `catalog.machines`。新订单可传 `machineType`、`machineMode`、`machineBudget` 和 `machineRules`。返回的 `machineCost` 展示预算、实测和本单采用的费率，`part.machineRule` 保留单机型快照。省略机型时按旧的 `ratePerHour` 计费。详见[字段、公式和复核步骤](docs/machine.md)。

刀具损耗通过 `part.wearRules` 启用。新订单传空数组使用演示参数，或传外部保存的刀具累计记录列表。省略该字段和手填设置时沿用未单列刀具费的旧报价。可用 `part.wearOverrides` 覆盖本单某组刀具寿命和单价。结果包含 `cost.wear` 和 `wearCost.groups`。校准接口的 `rules` 仅用于刀具实耗，请使用返回的完整列表更新本机数据。详见[计算规则、接口说明与样图验证](docs/wear.md)。

表面处理报价可指定 `finishAreaDm2`（单件）、`finishPricePerDm2` 和 `finishMinimum`（整批）。提交 `finishRules` 自动匹配材料和工艺，复算原单则使用 `part.finishRule`，二者互斥。指定本单设置或命中记录时返回 `finishCost` 明细。外协校准的 `actualCost` 为本次未税实付总额，`pieces` 默认为订单数量，`basis` 可选 `auto`、`area` 或 `minimum`。外协接口的 `rules` 只保存该项累计数据，详见[字段和计算方法](docs/finish.md)。

材料基础费率用 `pricePerKg` 和可选的 `lossPct`（0 至 100，百分数）。`/api/quote` 可带 `materialRules` 匹配牌号和毛坯规格。按原单复算用 `part.materialRule` 快照，两种输入不能同时提供。启用材料校准或非零采购损耗时，报价另含 `materialCost` 分项。材料校准接口返回的 `rules` 仅指材料采购记录，和工艺库刀具规则分开保存。

后三个接口省略 `library` 时使用默认库。自定义时提交完整的 `rules` 数组，最多 512 条。规则键为 `material`、`operation`、`diameterMm`，其余数值字段由 `operations[].fields` 定义。非孔工序支持可选的 `preferred: true`。校准统计 `calibration` 随库保存，含 samples、lengthMm 和 cutMin。计费按重新校验后的工步数据计算。

校准接口的 `index` 从 0 起，`pieces` 为 1 至 10000 的整数。工步内可填 `actualMin`、`toolChangeSec`、`rapidSec`，请求顶层可填 `programmingMin`、`handlingMin`、`setupMin`。每项独立选填。每个工步在一次请求中只能出现一次。`basis` 为 `cut`（净切削，界面默认）或 `total`（含换刀快移，接口省略时按此校验）。提供含辅助总分钟时两项实测秒数都必填。接口不持久化、不调用千问。确认后客户端保存返回的完整 `library`，包括规则上的 `auxCalibration` 及可选的顶层 `overheads` 和 `programming`。历史复算保留 `toolpath` 上的 `overhead` 和 `programming` 快照。手动编辑工序后可在 `POST /api/quote` 顶层传 `programmingRules` 数组，按修改后的几何与工序数重新匹配编程规则。

```sh
npm test
npm run build
npm run test:e2e
node tools/check-sample.js --replay docs/profile-sample.json
node tools/check-stability.js --replay docs/library-tests.json
node tools/check-calibration.js --source docs/calibration-source.json --replay docs/calibration.json
node tools/check-auxiliary.js --source docs/aux-source.json --replay docs/aux.json
node tools/check-stability.js --replay docs/programming-source.json
node tools/check-programming.js --replay docs/programming.json
node tools/check-stability.js --replay docs/material-source.json
node tools/check-material.js --replay docs/material.json
node tools/check-stability.js --replay docs/finish-source.json
node tools/check-finish.js --replay docs/finish.json
node tools/check-stability.js --replay docs/wear-source.json
node tools/check-wear.js --replay docs/wear.json
node tools/check-stability.js --replay docs/machine-source.json
node tools/check-machine.js --replay docs/machine.json
node tools/check-stability.js --replay docs/inspection-source.json
node tools/check-inspection.js --replay docs/inspection.json
node tools/check-stability.js --replay docs/logistics-source.json
node tools/check-logistics.js --replay docs/logistics.json
node tools/check-stability.js --replay docs/defect-source.json
node tools/check-defect.js --replay docs/defect.json
node tools/check-stability.js --replay docs/recovery-source.json
node tools/check-recovery.js --replay docs/recovery.json
node tools/check-stability.js --replay docs/fixture-source.json
node tools/check-fixture.js --replay docs/fixture.json
```

浏览器测试使用 Playwright 与本机 Google Chrome，测试的千问响应和剪贴板均由本地替身提供。后端测试监听本机随机端口。示例图源为 [工程图 SVG](tools/sample.svg) 和 [Blender 建模脚本](tools/render_part.py)。

当前版本适合本机评估。服务没有用户鉴权或多租户隔离，模型接口仅有进程级限流。公网开放前请接入微信登录及服务端鉴权，设置按用户的调用额度、图纸访问权限和日志脱敏，并检查反向代理的上传大小与超时配置。请勿直接将本机开发端口暴露到公网。
