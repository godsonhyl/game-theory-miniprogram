# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

微信小程序「概率与博弈」（好友房 + AI 对战的德州扑克）。产品名为「概率与博弈」，但玩法是 Texas Hold'em——文档/合规语境中的「德州扑克」指玩法本身，不可替换为产品名。纯 JavaScript，零框架，无构建步骤（微信开发者工具直接编译）。

## 常用命令

```bash
npm test                        # 全部测试（改动后必须跑）
npm run test:engine             # 引擎断言（test-core.js）
npm run test:mp                 # 牌桌页逻辑仿真（mock wx/Page）
npm run test:cards              # 房卡逻辑仿真（rpc 幂等/流水/扣卡；名字是历史遗留，不是牌面——牌面渲染在 test:mp）
npm run test:cloud              # 云服务接入规范校验
npm run test:sdk                # SDK 加载
npm run test:pack               # 打包排除清单与 project.config.json 漂移校验
npm run test:wxml               # WXML 静态检查（标签闭合 + wx:for-item 声明 + 表达式边界 + 白板守卫）
npm run pack                    # 打包 dist/*.zip（三层校验：引擎存在/体积<2MB/页面四件套齐全）
npm run upload                  # miniprogram-ci 命令行上传体验版——CONFIG.appId 仍是 touristappid 占位、无 key，当前走不通，实际靠开发者工具 GUI 上传（见 docs/DEPLOY-体验版.md）
npm run preview                 # 仅生成预览包，不上传
npm run visual                  # 视觉回归：7 场景（2/5/6/7/8/9 人桌 + 9 人结算单）× 3 视口 = 21 张图，与基线比对
npm run visual:render           # 只渲染到 scripts/visual/out/，不比对
npm run visual:update           # 确认画面变化符合预期后更新基线
```

测试全部是自研断言脚本（无 jest/mocha），**统一放在仓库根 `tests/`**（2026-12-29 目录整理从 miniprogram/ 与根目录收拢而来），直接 `node tests/xxx.js` 运行，失败项会打印 label。跑单个测试：`node tests/test-room-sync.js` 或对应 npm script。`npm test` = 13 个脚本全跑（`tests/` 下 8 个 test-*.js + `scripts/` 下 4 个 check-*.js + `visual/selftest.js`，合计 13 个套件），分两类：**行为/格式校验**（引擎 test-core / 牌桌页 test-miniprogram-logic / 房卡 test-cards（名字历史遗留，内容不是牌面）/ 云规范 test-cloud-integration / 首页 test-index-logic / 跨设备同步 test-room-sync / SDK test-sdk-load / 存储层 `poker_room_seats` 守卫 test-store-seat-gap / JS 语法 check-js-syntax / WXML check-wxml / 打包规则 check-pack-rules / 视觉回归工具自检 visual/selftest）与**云端迁移护栏 check-cloud-migration**（见下）。改动后必须过。断言数是硬口径——改动后新增/删除断言要在 commit message 里说明。截图脚本（`visual/run.js`、`visual/compare.js`）依赖本机 Chrome 与基线图，**故意不并入 `npm test`**，跑 `npm run visual` 单独执行；`visual/selftest.js` 是纯 JS，已并入 `npm test`。

## 目录结构与双树结构（易踩坑）

仓库根 = `project.config.json` 所在工程目录，小程序源码在 `miniprogram/` 子目录（`miniprogramRoot: "miniprogram/"`）。发布指引等文档里的「poker 目录」即指本仓库根目录。2026-12-29 做过一次目录整理，划分如下：

```
仓库根
├── core/poker-core.js        # 引擎源
├── miniprogram/              # 小程序源码（唯一上传源）
├── tests/                    # 全部 8 个 test-*.js（test-core / test-miniprogram-logic / test-cards /
│                             #   test-cloud-integration / test-index-logic / test-room-sync / test-sdk-load /
│                             #   test-store-seat-gap）
├── scripts/                  # check-*.js、pack-rules.js、gen-*.js、minify-vendor.js（scripts 下 4 个 check-* + visual/selftest 亦并入 npm test）
│   ├── visual/               # 视觉回归（baseline/ 进版本库，out/ gitignored）
│   └── repro/                # 历史 bug 复现脚本（留档，不维护）
├── prototype/                # index.html 浏览器原型 + previews/ 历史设计预览
├── docs/                     # 全部文档（编码规范 / 服务端化蓝图 / review / plans/ / 发布指引 / DEPLOY / README-体验版上传）
├── migrations/               # 云端 rpc 迁移 SQL（000 基础表 / 001 房卡战绩 / 002 房间复盘 / 003 计账加固 / 004 房主位与成员读保护）
├── pack.js / upload.js       # 打包 / 上传入口（package.json scripts 调用）
└── project.config.json / package.json / .gitignore / .gitattributes / README.md / CLAUDE.md
```

- `miniprogram/`：真正的上传源。**禁止在 miniprogram/ 下出现 package.json / node_modules / test-*.js / 文档**（历史形态是「npm 依赖 + 开发者工具构建 npm」，30fe664 已彻底移除），SDK 现以内联源码形态放在 `miniprogram/utils/vendor/`，clone 即可上传；`scripts/check-pack-rules.js` 钉死「发布目录无 node_modules + 无 test-*.js + 源码总字节 < 2MB」，违反直接 80051 发布失败。测试挪到 `tests/` 后 `pack-rules.TEST_FILES` 为空（保留前缀兜底 + 守卫防回流），`project.config.json` 的 `packOptions.ignore` 只剩 package*.json / node_modules / dist。
- `tests/` 里的测试通过 `MP = path.join(__dirname, '..', 'miniprogram')`（test-cloud-integration 为 `ROOT`）拼绝对路径读取小程序源码 / migrations，不依赖 cwd；新增测试文件必须登记进 `package.json` 的 `npm test`（check-pack-rules 会拦漏登记）。
- `prototype/index.html` 用 `<script src="../core/poker-core.js">` 引引擎（移动后改了相对路径），本地试玩 `python -m http.server 8899` 后打开 `/prototype/index.html`。
- **引擎有两份 identical 拷贝**：`core/poker-core.js` 与 `miniprogram/core/poker-core.js`。改动任何一份必须同步复制到另一份（`cmp` 确认一致），已落库数据依赖其编码格式稳定。

## 架构

### 引擎（core/poker-core.js）

纯逻辑德州扑克引擎（UMD 包装，CommonJS + 全局双导出），零 DOM/网络依赖，~1780 行（实际 `wc -l` 1777）。要点：

- 牌编码 `0..51`：`rank = id >> 2, suit = id & 3`；金额一律整数筹码。
- 随机源可注入 seed（xorshift128+），同 seed 同动作序列 → 同结果（事件溯源回放的基础，`game.events` 记录全量）。
- 边池按承诺额分层合并，支持任意多路全下。
- `RANK_NAMES`（机读码，定长单字符）与 `RANK_DISPLAY`（UI 显示，T→10）职责严格分离，不可合并——`codeToCard` 等编解码依赖定长。
- 客户端定位：引擎仅做预渲染与 UI 反馈；现有实现为演示态，权威逻辑跑在「房主端」，上线底线是迁服务端。

### 牌桌页权威/镜像模型（pages/table/table.js，~6620 行，核心页面）

- **AI 对战 / 好友房房主端**：引擎跑在本机（权威端）。
- **好友房好友端（remoteMode）**：不跑引擎，把房主广播的快照镜像成本地 game 对象，按「我 = 本地 0 号位」重映射座位，复用同一套渲染与操作逻辑；动作经 room-sync 上行，房主消化后随下一帧广播。
- 座位环用统一的 `ringPositions()`（我固定底部中央，其余铺上方半圆），等待室与游戏中共用坐标（开局无跳变）。**几何纯函数已于 2026-10-21 抽到 `utils/table-geometry.js`**（`ringPositions` / `uhToFelt` / 全部几何常量 / NINE·EIGHT 座位模板）：`table.js` 顶部按名解构引用，本文件内 80 余处引用点不变；改几何只改那个模块，它是几何的**单一来源**。抽出的动因：测试原先只能用正则把 `ringPositions` 和一堆常量从 `table.js` 源码字符串里「抠」出来再 `new Function` 求值——常量截取靠正则锚点，增删注释/调整声明顺序就会漏截，且漏截报 `ReferenceError` 容易被误读成「几何实现错了」（2026-10-21 因多出 `FELT_UH_FALLBACK`/`uhToFelt` 两个依赖被迫改正则）。现在测试直接 `require` 真模块，几何成为真正的单元测试；另有「导出完整性」守卫：`table.js` 解构清单里任何一个符号模块没导出都会红灯（否则页面拿到 `undefined` 算出 NaN 坐标，座位飞出屏幕且难反查）。

- **座位块/中央盘面的纵向隔离（2026-10-19 用户反馈「顶排筹码被底池遮挡」→ 2026-10-21 单位混算根因修复）**：座位块以锚点为中心四外延伸（pie 环单一排布），块高 ≈26.4uh；下注胶囊浮到锚点上方（`.seat-bet` absolute）不占块底；底池 `top:35%`（`POT_ANCHOR.y` 必须同步）。⚠️ **uh 与 felt% 是两套单位**：纵向 CSS 尺寸全是 uh（视口高 1%），而座位 x/y、底池 top 是 felt%（相对 `.felt`，flex:1 弹性容器，playing 态实测仅 ≈65.9uh）——两套单位直减是历史病根。修正口径：`measureFelt()` 用 SelectorQuery **运行时实测** .felt 真实像素高 → `this.feltUh`（不写死任何机型数值；失败回退 `FELT_UH_FALLBACK=65`，取「换算放大、天花板收紧」的保守方向；测量固化到下一次 resize，不在 resultbar/readyPhase 压矮 felt 时重算——开局无跳变约束）。所有 uh→felt% 判定经 `uhToFelt()` 换算；**走廊座位锚点天花板按「无牌态内容栈」（`SEAT_META_STACK_UH`，走廊座位牌背被 topRow 判据隐藏、真实盒只有 meta 栈高）现算**：potTop − meta 半栈 − `RING_CEIL_GAP`；按 26.4uh 完整块算会把头像段压出 felt 顶被 page overflow 裁掉（数学上装不下，table.js 头注释有推导）。已知残余（接受）：翻前 SB/BB 座位 pos-tag 行可能探入底池带 ≈2 felt%。桌型分布：4 座以下全顶弧；5~7 座每侧 1 侧位；8 位桌每侧 2 侧位（同侧两座必须横向错开 > 名牌宽：内侧位 x=26 与外侧 x=12 差 14%，曾放 x=10 交叠）+ 顶部 3 座；9 位桌每侧 2 侧位 + 顶部 4 座。`test-miniprogram-logic.js` 的 `guardSeatCardNoOverlap` 直接 `require` 该模块、真跑「三档视口（fb/60/65.9/92）× 人数 [2..9]」组合断言几何，并有「8/9 位桌模板项数 = total−1、侧位镜像、任意两座宽内容不交叠」守卫（模板缺项会走 placeOnArc 兜底挤死顶排；两两间距是唯一能拦住「同侧两座只差 2%」这类回归的判据）——**改任何一处块尺寸必须同步常量（SEAT_H_PX_UH / SEAT_META_STACK_UH / POT_PILL_H / RING_CEIL_GAP 等）与 WXSS 表，否则测试会红**。曾试过的 `.seat.down` 窄视口兜底已删除：纵向尺寸全为 uh 相对量，触发条件在数学上不存在。
- 音效走 `utils/sfx.js` 的 WebAudio 实时合成（17 个 PRESETS 音色，零资源文件），`drainSfx()` 300ms 事件泵轮询 `game.events`（`sfxSeq` 游标）；提示音（倒计时警告/限时局/被动代弃/收到消息）挂在 startTimer/startClock/autoStandUnready/pushChat，全部 `soundOn` 门控，`unlock()` 必须在用户手势栈内（`onFirstTouch`）调用一次。

### 页面与牌桌模式

`app.json` 五个页面：`index`（首页：好友房 / AI 对战 / SNG / 每日一题 / 我的房间 / 房卡与设置）、`table`（牌桌，核心）、`profile`（战绩 / 图表 / 高光徽章 / 最近 SNG 结算）、`replay`（复盘）、`puzzle`（每日一题）。

`table.js` 的 `onLoad` 按参数分派三种模式（`this.mode`）：`ai`（默认）/ `sng`（`opts.mode === 'sng'`）/ `friend`（`opts.room` 非空）。另有 `quick=1` 快速入桌（AI 桌跳过选座直接开局）、`ended=1` 进 ended 房直接重定向到复盘页。

- **SNG 淘汰赛（`mode === 'sng'`）**：复用 AI 桌引擎路径，纯客户端赛制编排、不消耗房卡、无好友同步。全员固定 `SNG_START_STACK = 2000`（不弹买入）、禁中途加入、不补筹；筹码归零由 `_sngCheckFinalize` 记名次（`sngPlacement`），最后存活者夺冠。默认 `blind=3`（3 分钟涨盲）；涨盲有封顶 `bbCapOf` = `max(初始bb, min(初始bb×16, DEFAULT_BUY_IN/2))`，到顶只 toast 一次。结算单存本地 `sng-store`（FIFO 10 场），战绩页可回看（`replay?from=sng`）。`sngPlacement` 已入 `_lastRenderFp`（淘汰灰显否则被跳过吞掉）；「再来一局」须同步重置赛制状态。
- **AI 难度档位**：`rookie` / `advanced` / `expert`，仅 `ai`/`sng` 生效，经 `botProfiles.styleFor(idx, level)` 调角色 style 梯度；好友房 bot 恒 `advanced`。`bot-profiles.js` **9 个角色**（style + 台词 + 马脚），按序号与 `table.js` 的 `BOT_NAMES`（9 个）**一一对齐**（林小满/陈默/苏晴/赵岩/周叙/顾清/沈舟/陆离/许安；2026-12-29 补齐后 4 个——此前 9 人名池只有 5 份档案，第 6~9 号靠 `idx % 5` 取模重复前 5 个人设）。等待室取名统一走 `_assignBotNames(seats)`：按座位升序给所有 bot 赋名，**名字序号 = `botSeq`（座位升序的 bot 序号），与 `startGame`/`_computeOppCard`/`scheduleAI` 取档案的 `botIdx` 完全同口径**——踢人 / 加人后名字始终与 `botProfiles` 档案对齐（旧 `botNamesFor` 按数量取名 + `addBot` 按数量取名 + `startGame` 按座位序取档案三条口径错位，踢低座位后再加会「名字陈默、档案林小满」；好友房 `botNamesFor` 不看 mode 还会把「好友N」改成 BOT_NAMES 名）。好友房 bot 仍叫「好友N」且不走 profile。`scheduleAI`/`_computeOppCard` 的 `isAiBot` 门控为 `(mode === 'ai' || mode === 'sng') && botSeats[seat]`——SNG bot 同样有台词/马脚/对手卡。引擎翻前诈唬分支曾误用 `rnd()`（注入 rng 返回 uint32 → 比较恒假），已统一 `rndFloat()`（2026-12-29）。
- **复盘（`pages/replay`）**：四种数据源，按 query 分派——`from=sng`（SNG 结算单）/ `room=`（ended 好友房的云端 `poker_hand_replays`，仅房主可读，`_enterRoomMode`）/ `from=highlight`（高光存档）/ 默认 `replay-store` 本地缓存。纯解析事件流（`buildStreets`），**不重跑引擎**。
- **每日一题（`pages/puzzle`）**：纯教学（事后静态局面，非实时建议），硬编码题库按日期取题，或 `from=highlight` 从真人高光局构造题目；胜率用 `P.quickEquity` + 赔率 `toCall/(pot+toCall)`，**不走 `advise()`**。
- **本地存档三件**（均纯本地、不进云、存储失败静默降级）：`replay-store`（FIFO 20 局，同源产出云端复盘 payload）、`highlight-store`（FIFO 50 条，独立存 events，只存不判——判定在 table.js 结算时）、`sng-store`（FIFO 10 场）。`style-analyzer` 吃 `replay-store` 存量做行为画像（VPIP/AGG/摊牌，样本 < `VPipMin=10` 返回 insufficient），`chart-stats` 吃 `poker_records` 做纯 CSS 图表；`advisor` 是纯规则教学文案（起手牌分类 + 牌理解释）——`explainAdvice` 只被 `renderAdvice`（`mode !== 'ai'` 门控）调用，而 `classifyHole` 还用于 render 里常驻的翻前起手牌标签（纯牌力事实、非行动建议，故不受门控——改合规门槛时两处要一起看）。

### 渲染脏检查指纹（三处，改动 render/sync 前必读）

牌桌有三道「同势跳过」指纹，避免轮询/计时每帧空转 setData 与写库。三者结构相同（拼关键状态字段 → 与缓存键比对 → 命中跳过），**改动任一指纹的字段集必须同步覆盖所有由它派生、且会写进 setData/写库的字段**，否则跳过分支会吞掉该字段的变化导致画面/同步漏帧：

- **`render()` 的 `_lastRenderFp`**：渲染前算指纹，命中跳过整帧 setData，但仍调 `_renderTail()`（结算弹窗时序 + `publishPlay`），防漏调度。指纹**必须含 `tick`**——但 `startTimer` 每秒走局部 setData（`seats[actIdx].timer`/`myTimer`，不调 render），故 render 不被每秒触发、指纹稳定；`tick` 入指纹是为「其他触发引起的 render 落在计时中段时也能取到当前残值」。`myActText`/`myActCls`/`myStanding`/`pendingSit`/`foldConfirm`/`raiseTo`/`raiseCustom`/`resultModal` 等派生态都要进指纹。新增任何写入 render 的 setData 字段都要同步加进指纹。
- **`writePlayState()` 的 `_lastPlayFp`**：房主 500ms 节流后仍每帧调到，指纹未变跳过写库；`forcePublish()`（站起/新手牌等关键状态）置 `_lastPlayFp=null` 穿透。
- **`enterRemote()` 的 `_lastRemoteFp`**：好友端 1.5s 轮询拿快照，指纹未变跳过 setData+render；座位重映射后用快照字段拼指纹。

### 渲染层缓存（纯函数 + 浅克隆隔离）

`ringPositions()` 有模块级 `_ringCache`（键 = 排序后 seatSet + mySeat + feltUh，按实测基准分道缓存不同视口），`cardData()` 有按 card id 的 `_cardCache`。两者都是纯函数缓存，命中即返回。**`cardData` 命中时必须浅克隆返回**——`markBest` 会原地写 `c.hi`，不克隆会污染缓存令下一帧 `hi` 残留。新增同类缓存遵循：纯输入 → 缓存 → 被下游原地改的返回值要克隆。

### 跨设备同步（utils/room-sync.js）

基于云端表的轮询模型：每个真人一行（RLS 只许改自己），房主行存房间公开状态（waiting/playing + snapshot + appliedSeqBySeat），好友动作写自己行动作字段上行，房主 1.5s 轮询按序号消化，心跳 5s / 15s 判离线，30s 行动超时代弃牌。云端不可用时静默降级为本地模拟。

- **seq 按座位分道**（不是房主单一全局水位）：`pendingActions(rows, appliedSeqBySeat)` 用「行座位 → 已应用 seq」的映射，seq 只区分同一行内动作的新旧，慢钟设备好友的动作不会被别家高 seq 永久跳过。
- **座位伪冒断言**：`applyFriendAction` 一律以行内 `rowSeat` 为准，payload `seat` 与行座位不符即整条丢弃——好友不能替他人行动。
- **房主心跳僵死检测**：房主行存在但心跳超 `OFFLINE_MS` 起计，超 `HOST_STALE_EXIT_MS`（30s 宽限）仍未恢复 → 好友端判房间僵死自动退出。
- **房主行权威（M3，2026-12-30）**：`poker_room_seats.is_host` 是客户端可写列，好友可伪写它冒充房主广播。双保险：`room-sync.js` 的 `hostRow(rows, hostUid)` / `hostStateOf(rows, hostUid)` / `buildWaitLayout(..., hostUid)` 按 `poker_rooms.owner_id` 精确匹配（`table.js` bootstrapSync 把 `auth.findRoom().owner_id` 存 `this.roomOwnerUid` 传入，取不到时回退旧 `is_host` 口径）；服务端 `004` 迁移的 BEFORE 触发器按房间真实 owner 强制改写 `NEW.is_host`，并把 SELECT 策略收紧为「本人行 OR 同房成员（`poker_is_room_member`）」。
- 已知边界：快照含真人底牌，防作弊需服务端引擎（已议定封存，见 room-sync.js 头注释与 `docs/服务端化蓝图.md`）。好友快捷语不走独立同步通道：room-sync 的动作 schema 无 chat 字段，聊天由**房主广播快照透传**——`writePlayState` 把 `chatLog` 末尾 N 条塞进 state.chats（table.js 快照组装处），镜像端 `enterRemote` 按座次重映射后回放进本地聊天面板，且只回放白名单快捷语（CHAT_TEXT_SET 过滤，系统消息由镜像端本地生成避免重复）。
- **房间生命周期**（2026-10-22 三连 bug 的根因口径，改退出/关房逻辑前必读）：`auth.findRoom` 只查 `status='active'`；`closeRoom`（rpc `poker_close_room`）有对战→'ended' 保留 7 天、无对战→'closed' 立即消失（好友点链接「房间不存在」+ 首页「我的房间」消失都是 'closed' 的直接后果）。**「房主离开 ≠ 解散房间」**：等待室房主独自空等按返回会弹「解散/保留」显式确认（旧实现无条件 closeRoom，建房→发链接→按返回这一高频动作会静默炸房；弹窗异常兜底走「保留」——不可逆销毁不进静默兜底；有他人入座不弹，房主不能单方面解散已在局的房间）；`leaveRoom(dissolve)` 的 `dissolve !== false` 判据保证既有调用点零影响。**分享链接 path 只带 room 不带 max/dur**：桌型权威在云端房间行（分享者本机值可能过期），由 `index.js` 的 `tryJoin` 查 `findRoom` 后拼进 table URL（`max_players`/`duration_min`），好友端首帧即画对桌型，不等房主广播纠偏。

### 云服务（utils/cloud.js + WorkBuddy SDK）

- 表：`poker_profiles` / `poker_records`（RLS 按用户隔离）、`poker_rooms`（按房号公开读；**客户端直插已 REVOKE，建房唯一入口是 rpc `poker_create_room`**——原子完成建房+扣卡+流水，token=room_no 幂等）、`poker_room_seats`（同步座位；**`is_host` 由触发器按 `poker_rooms.owner_id` 强制，客户端伪造会被覆盖——004；SELECT 策略收紧为同房成员可读（`poker_is_room_member`）**）、`poker_hand_replays`（每局复盘，仅房主可读）、`poker_card_ledger`（房卡发放/扣减流水；蓝图文档里叫 `poker_card_grants`，**迁移与 mock 的实际表名是 `poker_card_ledger`**）。
- 登录链路：`wx.login` → `signInWithWechat(code, appid)`，客户端不接触 AppSecret。
- **写操作 rpc 迁移护栏**：`migrations/` 存服务端函数 SQL（001 房卡/战绩 4 个 rpc + 002 房间保留/复盘 5 个 rpc + 003 计账加固 1 个 rpc（`poker_create_room` 原子建房扣卡），共 10 个；004 无 rpc，是触发器 + SELECT 策略加固）；`scripts/check-cloud-migration.js` 静态校验 auth.js 调用的每个 rpc 名都能在 migrations/ 找到 CREATE FUNCTION（防改名失联），`--sql` 打印可粘到云端验证函数真实存在的 SQL（npm test mock 掉 cloud 层，rpc 缺失测不出来——commit ce1516a 的历史事故）。凡是让客户端新增/改调云端 rpc 的改动，必须同步落 migrations/ 并在云端执行。**换云端应用 = 换空库**，000 → 001 → 002 → 003 → 004 必须对着新应用按序重跑（见 `DEPLOY-体验版.md` 一之二）。
- 安全红线：endpoint/publishableKey 是仅有的可放前端的配置；**禁止手写 `wx.request` 访问 `/.cloud/**`**（绕过凭证注入）；insert 不得携带 `owner_id`（服务端 `auth.uid()` 决定）。`test:cloud` 会校验这些规范及隐私声明与实际调用精确一致。
- **房卡与签到已走 rpc 事务**（不再是客户端乐观锁）：`poker_consume_room_card`（token 幂等）、`poker_claim_daily`（服务端 `current_date` 做幂等键）、`poker_claim_hands`（FOR UPDATE 抢占）、`poker_record_hand`（流水 + 累计同事务）、`poker_create_room`（SECURITY DEFINER 原子建房+扣卡+流水）；`poker_profiles` 列权限已双重收口——表级 UPDATE 已 REVOKE（001，客户端只能改 `nickname`/`avatar_url`），INSERT 亦只 GRANT `(nickname, avatar_url)`（003，堵「自建档案擅定 `room_cards` 初值」的篡改口子；PostgreSQL 列级 REVOKE 无效，必须先撤表级再按列 GRANT）。`claimStatus` 的 `dailyReady` 只读 `profile.last_checkin` 做乐观展示，真正资格由 rpc 幂等决定。

### 其余 utils

`table-format.js` / `table-view.js` / `opponent-signal.js` / `ai-schedule.js`（2026-12-30 从 table.js 抽出的纯函数模块：展示格式化与动作文案 / 视图派生 diffActLabels·markBest·buildStyleBars / 读人反制折算 adjustTightByVpip·shrinkPostSignal / AI 调度位置因子·诈唬聊天率；table.js 保留同名薄转发）、`table-geometry.js`（座位环几何纯函数，见牌桌页一节）、`room-snapshot.js`（退出续局，本地缓存，纯体验优化）、`sfx.js`（WebAudio 实时合成音效，零资源文件，异常全部静默）、`settings.js`（本地存储，不进云）、`auth.js`（登录 + 房卡/签到/战绩 rpc 调用 + 房间生命周期 rpc + 房间/复盘查询）、`bot-profiles.js` / `advisor.js` / `style-analyzer.js` / `chart-stats.js`（见「页面与牌桌模式」）、`replay-store.js` / `highlight-store.js` / `sng-store.js`（本地存档三件）、`puzzles.js`（每日一题题库 + 高光构造题）、`workbuddy-cloud-diagnostics.js`。

## 测试方法

自研轻量框架：脚本内 mock `wx`/`Page`/`getApp` 后真实加载页面 JS 驱动逻辑（`test:mp`/`test-room-sync.js` 通过 reload require-cache 拿多个独立页面闭包模拟房主+好友）。`test-room-sync.js` 用内存版 cloud.database 模拟云端表，不依赖网络。不装微信开发者工具也能跑全部测试。

- 测试分两类：**行为级**（mock 运行时后真实调页面方法，断言 setData 落值）与**静态守卫**（读源码字符串正则，断言「某字段/方法/节点存在」或「不再出现某种写法」）。改 UI 但难在测试里复现的场景用静态守卫兜底——例如 `.chat-badge`/`recordsError` 这类 WXML/WXSS 节点靠正则守卫。
- `test-miniprogram-logic.js` 顶部 mock 的 `wx` 对象是全局共享的，多个 `pageCtx.onLoad()` 复用同一份；若新增 wx API 调用，需在 mock wx 里补桩，否则 `test:cloud` 的「源码 wx.* 调用 vs 隐私声明」清单会对不上。当前声明的 wx.* 调用见 `test-cloud-integration.js` 输出（含 `stopPullDownRefresh` 等）。
- 测 setData 次数可用「包装 setData 计数器」模式（见 `test-miniprogram-logic.js` 中 `_lastPlayFp`/`_lastRemoteFp`/`_lastRenderFp` 三个验证块：`pageCtx.setData = (d) => { count++; return realSetData(d); }`，用 try/finally 还原）。

### 视觉回归（scripts/visual/，详见该目录 README）

行为级与静态守卫都**证明不了「画面看起来是对的」**——历史上座位遮挡、河牌被裁、8 位桌模板缺项，全是靠人工算坐标才发现，而算坐标只能证明「数学上不重叠」，算错了还会得出相反结论（review 中真实发生过三次）。视觉回归补这一环：

- **链路**：真实页面 JS（mock wx/Page + 假时钟）→ 真实 data 快照 → 挑真实 `table.wxml` 渲染器 + `table.wxss` 单位换算 → Chrome headless 截图 → 与基线逐像素比对。**不另写演示页面**（`prototype/index.html` 是自绘样式，没有 `--uh`/`.felt`，测不到真实画面）。
- **两个决定成败的坑**：① 页面用 `seed: 'mp-' + Date.now()` 做牌种，假时钟必须给**固定 epoch** 而非真实时间，否则每次跑出的牌不同、基线永远不稳（踩过：18 张图 14 张每次都不一样）；② 座位数要同时传 `max` 与 `bots`，只传 `bots` 会被截到默认 6 座、所有桌型渲染成同一张图（踩过，靠比对文件 hash 才发现）。
- **场景表**（`scenes.js`）：`ai-2p/5p/6p/7p/8p/9p` + `result-9p`（9 人桌结算单，覆盖 `.sr-board` 河牌被裁事故现场）× 3 视口（780×360 / 844×390 / 926×428）= 21 张基线图（`baseline/` 进版本库）。单独跑场景：`node scripts/visual/run.js --only ai-8p`；只打印统计不判失败：`node scripts/visual/compare.js --report`。
- **判定口径**：像素差 > 24 才算变；变化像素 > 0.5% **且最大连通块 > 0.15%** 才判失败——抗锯齿是零散细线，真实布局问题一定成片，这样既不误报也不漏报（实测注入 x=10 交叠 bug：8 位桌 3 张全部命中，其余 15 张零误报）。
- **进 npm test 的只有 `visual/selftest.js`**（29 项，纯 JS 不依赖浏览器，守渲染器语义 / 场景数据随参数变化 / 渲染确定性 / 单位换算）。截图与比对脚本依赖本机 Chrome 与基线图，`npm run visual` 单独跑。

## 文档

- `README.md`：合规一号风险（版号/ICP/行动建议限制）、服务端权威架构蓝图（WebSocket + 事件溯源 + MySQL/Redis）、上线检查清单。
- `docs/编码规范.md`：写代码时的约定（三条铁律、注释/命名/日志/错误处理、WXML 表达式边界、重排红线、云端安全红线、配色、测试规范、commit 规范、打包红线、布局与身份权威约定、合规硬红线）。
- `docs/review-2026-10-15.md`：全项目评审报告 + 修复记录（残余 CRITICAL/HIGH 均已修复，含每项修复的设计取舍；后续工作先查这里避免重蹈覆辙）。
- `docs/服务端化蓝图.md`：房卡货币化前必须实施的服务端改造清单（**文内表名 `poker_card_grants` 与实际迁移的 `poker_card_ledger` 不一致，后者为准**）。
- `docs/plans/`：三期设计文档（牌桌互动、复盘教学风格分析、服务端权威化第一期 SQL）。
- `docs/DEPLOY-体验版.md`：体验版部署清单与「换云端应用必做的五件事」。
- `docs/发布指引.md`：打包/上传/CI 三条路径与文件索引（§七 已对齐新目录）。
- `docs/README-体验版上传.md`：开发者工具上传体验版的分步操作（§八 已对齐新目录）。
- `scripts/visual/README.md`：视觉回归原理、用法与判定口径。

## 约定与注意事项

- 注释、文档、commit message 用中文；文件头注释解释「为什么这么设计」是本仓库的强约定，修改前先读目标文件头部注释（内含不可破坏的格式约定和踩坑记录）。
- `scripts/check-wxml.js` 的规则来自历史事故：标签闭合平衡、wx:for 内别名插值（文本**与属性**位置都查）必须声明 `wx:for-item`；预处理剥离注释；VOID_TAGS 覆盖官方 WXML void 元素集；完整标签栈做词法作用域（内层可见外层别名）；规则 3 拦截「三元/逻辑运算里调方法」（开发者工具不报错、真机上传才编译失败 `Bad attr ... unexpected token ':'`）；另有专项守卫（replay.wxss 禁用 `var(--uh/--uw)`、`.bc/.hc/.pc` 必须给出基础深色防梅花白板）。
- 牌桌动画只用 `transform`/`opacity` + CSS keyframes，不动 `top/left/width`（重排红线，目标 60fps）；包体积红线 2MB。
- 打包/上传排除清单唯一来源是 `scripts/pack-rules.js`（pack.js / upload.js / project.config.json 三处共用）——改清单只改它，`npm test` 里的 `scripts/check-pack-rules.js` 会拦住 project.config.json 漂移和 `miniprogram_npm` 被误排除（历史事故：排除 = 体验版白屏）。
- 位运算必须加括号（`&` 优先级高于 `===` 曾导致顺子判定全错）；任何决策输出过引擎 `act()` 前必须夹取到合法区间。
- `project.private.config.json`、`private.*.key`、`miniprogram/.wbapp_*.privacy.json` 等本地/密钥文件不进版本库（已在 .gitignore）。
- 「行动建议」类功能（`advise(game, seat, { practiceMode: true })`）仅在练习模式/AI 对战启用（引擎层默认返回 null，`renderAdvice` 再加 `mode !== 'ai'` 门槛），好友房与匹配对战必须关闭（合规硬约束）。
- 战绩/签到/房卡已服务端化第一期（rpc 事务 + `poker_card_ledger` 流水 + `poker_profiles` 列权限收口，见「云服务」一节）；残余：签到日期由 `poker_claim_daily` 用服务端 `current_date`（已 OK），但 `poker_record_hand` 的 `total_hands` 仍由客户端上报（刷手数只能靠服务端事件流根治）。后续完整改造见 `docs/服务端化蓝图.md`，接支付前照单实施。注意蓝图文档里的表名 `poker_card_grants` 与迁移/测试里的 `poker_card_ledger` 不一致——以迁移为准。
- 同步链路禁止裸 `.catch(() => {})` 静默吞错（`test-miniprogram-logic.js` 的 `SILENT_OK_COUNT` 守卫拦截）：上行失败要么 `syncFailToast` 提示用户，要么 `console.error` 记录。离房清理（closeRoom/roomSync.leave）原为静默吞，已全部改 `console.error`。当前 `SILENT_OK_COUNT = EMOTE_OK_COUNT = 3`：氛围功能（emote）的 3 处静默 catch 为命名常量豁免（带注释说明为何安全），其余场景守卫仍全量拦截。
- 改动 `table.js` 的同步链路（`pollOnce`/`bootstrapSync`/`writePlayState`/`enterRemote`）时注意：`pollOnce` 有 `_polling` 重入守卫（防 1.5s 轮询与上次 await 重叠），`bootstrapSync` catch 先 `stopSync()` 再降级（防定时器泄漏）。新增轮询/定时器要配对清理。
