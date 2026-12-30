/**
 * store 座位空洞修复回归（M5）
 *
 * 背景：replay-store.js / highlight-store.js 原按 `g.players[mySeat]` / `g.players[hs.sb]`
 * 当数组下标取人。引擎 createGame 的 g.players 是数组，但座位号 ≠ 数组下标——踢人/
 * 离座/`createGame({players})` 传非连续 seat 后，数组下标与 p.seat 不一致。后果：
 *   · `myHole` 取到 undefined（mySeat 超出数组长度）→ 底牌丢失；或取到别的座位玩家
 *     的底牌（mySeat 落在数组中段但对应的是另一个 seat）→ 错拿别人的底牌；
 *   · 盲注补录的「该座位玩家存在」判据 `g.players[hs.sb]` 当下标取，在 hs.sb ≥
 *     players.length 时恒为 undefined → 判据失败 → 盲注金额回落 planned，短码夹取
 *     `min(盲注, stack+committed)` 被跳过，复盘底池还原偏大。
 * 正确口径是 `g.seatOf(seat)`（引擎 `game.seatOf = seat => players.find(p => p.seat === seat)`）。
 *
 * 本测试构造「座位号有空洞」的 mock game（数组下标与 p.seat 不一致），验证：
 *   1. buildReplayPayload 的 myHole = seatOf(mySeat).hole（不是 players[mySeat]）；
 *   2. addHighlight 的 rec.myHole 同上；
 *   3. 盲注虚拟事件金额按 seatOf(seat).stack + committed 夹取，不受下标错位影响；
 *   4. 不带 g.seatOf 的 game 形态走 filter fallback 也能正确取人；
 *   5. 连续座位（无空洞）不回归。
 *
 * 不依赖真引擎：手搓 game 对象（只含 store 真正读的字段：events/result/players/
 * handNo/sb/bb/board，可选 seatOf）。store 层「只存不判」，结算态字段由本测试直接给定。
 */
const path = require('path');
const MP = path.join(__dirname, '..', 'miniprogram');

let passes = 0;
const failures = [];
function ok(c, l) { if (c) passes++; else failures.push(l); }
function eq(a, b, l) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x === y) passes++;
  else failures.push(l + '\n        got: ' + x + '\n        exp: ' + y);
}

/* ---------- mock 微信运行时（两个 store 仅用 storage 三件套）---------- */
global.__storage = {};
global.wx = {
  setStorageSync: (k, v) => { global.__storage[k] = v; },
  getStorageSync: k => global.__storage[k],
  removeStorageSync: k => { delete global.__storage[k]; }
};

const replayStore = require(path.join(MP, 'utils', 'replay-store.js'));
const highlightStore = require(path.join(MP, 'utils', 'highlight-store.js'));

/* ---------- 工具：构造手搓 game（座位有空洞） ----------
 * seats：座位号列表（可不连续，如 [0,2,5]）；players 数组按 seats 顺序排列，
 * 故数组下标 ≠ seat。每名玩家含 store 真正读的字段：seat/name/isHuman/hole/committed/stack。
 * withSeatOf=true 时挂上引擎同款 seatOf（验证主路径）；false 时验证 filter fallback。
 * hole 给互不相同的牌 id，便于断言「取到的是哪个座位的底牌」。
 */
function mkGame(seats, opts) {
  const o = opts || {};
  const sb = o.sb || 10;
  const bb = o.bb || 20;
  // 每座位的底牌 / committed / stack 可由 opts 覆盖
  const holeOf = o.holeOf || (() => [seats[0] * 100, seats[0] * 100 + 1]);
  const stackOf = o.stackOf || (() => 1000);
  const committedOf = o.committedOf || (() => 0);
  const players = seats.map(s => ({
    id: 'p' + s, name: '座位' + s, seat: s,
    isHuman: s === (o.humanSeat !== undefined ? o.humanSeat : seats[0]),
    hole: holeOf(s),
    stack: stackOf(s),
    committed: committedOf(s)
  }));
  const g = {
    handNo: o.handNo || 1,
    sb, bb,
    board: o.board || [],
    players,
    events: o.events || [],
    result: o.result
  };
  if (o.withSeatOf !== false) {
    g.seatOf = seat => g.players.find(p => p.seat === seat);
  }
  return g;
}

/* 构造最小事件流：hand_start(btn/sb/bb) + 一条 fold action + street(flop) + hand_end。
 * buildReplayPayload 只要求「存在 hand_start」且 g.result 非空。 */
function mkEvents(btn, sb, bb, handNo) {
  return [
    { type: 'hand_start', handNo: handNo || 1, btn, sb, bb, seq: 0 },
    { type: 'action', seat: btn, action: 'fold', amount: 0, seq: 1, street: 'preflop' },
    { type: 'street', street: 'flop', pot: 30, seq: 2 },
    { type: 'hand_end', winners: [sb], awards: [{ seat: sb, amount: 30 }], seq: 3 }
  ];
}

function mkResult(winnerSeat) {
  return {
    type: 'showdown',
    winners: [winnerSeat],
    awards: [{ seat: winnerSeat, amount: 30, potIndex: 0, isMain: true }],
    board: [],
    evals: (_ => { const e = {}; e[winnerSeat] = { name: '四条', hand: ['Ah', 'Ad', 'Ac', 'As', 'Kh'] }; return e; })()
  };
}

/* ====================================================================
 * 场景一：座位空洞 [0,2,5]，mySeat=5（超出 players.length=3 → 旧代码取 undefined）
 * ==================================================================== */
(function () {
  const seats = [0, 2, 5];
  // 每座位给互不相同的底牌，便于断言取到的是谁
  const holeMap = { 0: [0, 1], 2: [8, 9], 5: [20, 21] };
  const g = mkGame(seats, {
    humanSeat: 5,
    holeOf: s => holeMap[s],
    events: mkEvents(0, 2, 5, 1),   // btn=0 sb=2 bb=5
    result: mkResult(5)
  });

  ok(g.players.length === 3, '场景一 players 数组长度 3（座位空洞 [0,2,5]）');
  ok(g.players[5] === undefined, '场景一 g.players[5] 不存在（数组下标越界，旧 bug 现场准备）');
  ok(g.seatOf(5) && g.seatOf(5).hole === holeMap[5], '场景一 seatOf(5) 按座位号找到 seat5 玩家');

  // —— replay-store.buildReplayPayload ——
  const rec = replayStore.buildReplayPayload(g, 5, 'ai');
  ok(rec !== null, '场景一 buildReplayPayload 非空（有 events + result）');
  ok(Array.isArray(rec.myHole) && rec.myHole.length === 2,
    '场景一 rec.myHole 是长度 2 的数组（旧代码会是 [] 丢失底牌）');
  eq(rec.myHole, holeMap[5],
    '场景一 rec.myHole = seat5 的底牌 [20,21]（不是 players[5]=undefined 的 []）');

  // 盲注补录：sb=2 stack=1000 committed=0 → startStack=1000, min(10,1000)=10
  // 此场景 hs.sb=2 < players.length=3，旧代码 g.players[2]=seat5 玩家(truthy) 判据通过，
  // 且取值用 g.seatOf(2).stack 正确 → 旧代码这里恰好不错；本断言守「不回归」。
  const blindEvts = (rec.events || []).filter(e => e.type === 'action' && e.action === 'blind');
  eq(blindEvts.length, 2, '场景一 盲注补录 2 条虚拟 blind 事件（sb + bb）');
  const sbEvt = blindEvts.find(e => e.seat === 2);
  const bbEvt = blindEvts.find(e => e.seat === 5);
  ok(sbEvt && sbEvt.amount === 10, '场景一 SB(seat2) 盲注金额 = min(sb10, stack1000+0) = 10');
  ok(bbEvt && bbEvt.amount === 20, '场景一 BB(seat5) 盲注金额 = min(bb20, stack1000+0) = 20');

  // —— highlight-store.addHighlight ——
  const added = highlightStore.addHighlight(g, 5, 'ai', 'quads', 0);
  ok(added === true, '场景一 addHighlight 成功');
  const hl = highlightStore.latest();
  ok(!!hl, '场景一 highlight latest() 取到刚存的记录');
  eq(hl.myHole, holeMap[5],
    '场景一 highlight rec.myHole = seat5 的底牌 [20,21]（不是 players[5] 的 []）');
  // summarize 用 rec.result.evals[rec.mySeat] = evals[5].name = '四条'
  ok(/四条/.test(hl.summary), '场景一 highlight summary 含「四条」（evals[mySeat=5].name）');
})();

/* ====================================================================
 * 场景二：座位空洞 [3,5,7]，hs.sb=3 ≥ players.length=3 → 旧盲注判据恒失败
 *   验证盲注金额按 seatOf(seat).stack + committed 夹取（短码场景）
 * ==================================================================== */
(function () {
  const seats = [3, 5, 7];
  const holeMap = { 3: [12, 13], 5: [24, 25], 7: [40, 41] };
  // 短码：SB(seat3) stack=2 committed=2 → startStack=4, min(sb10, 4)=4
  //       BB(seat5) stack=5 committed=5 → startStack=10, min(bb20, 10)=10
  const stackMap = { 3: 2, 5: 5, 7: 1000 };
  const committedMap = { 3: 2, 5: 5, 7: 0 };
  const g = mkGame(seats, {
    humanSeat: 7,
    sb: 10, bb: 20,
    holeOf: s => holeMap[s],
    stackOf: s => stackMap[s],
    committedOf: s => committedMap[s],
    events: mkEvents(7, 3, 5, 2),   // btn=7 sb=3 bb=5（hs.sb=3 ≥ players.length=3）
    result: mkResult(7)
  });

  ok(g.players.length === 3 && g.players[3] === undefined,
    '场景二 g.players[3] 不存在（hs.sb=3 越界，旧盲注判据 g.players[hs.sb] 恒失败）');

  const rec = replayStore.buildReplayPayload(g, 7, 'ai');
  ok(rec !== null, '场景二 buildReplayPayload 非空');
  eq(rec.myHole, holeMap[7],
    '场景二 rec.myHole = seat7 的底牌 [40,41]（mySeat=7 越界，旧代码会丢成 []）');

  const blindEvts = (rec.events || []).filter(e => e.type === 'action' && e.action === 'blind');
  eq(blindEvts.length, 2, '场景二 盲注补录 2 条（旧代码 hs.sb 越界 → 判据失败 → 回落 planned 仍会产出 2 条，但金额错）');
  const sbEvt = blindEvts.find(e => e.seat === 3);
  const bbEvt = blindEvts.find(e => e.seat === 5);
  // 关键：短码夹取生效。旧代码 g.players[3] undefined → 判据失败 → 回落 planned=10/20（错）
  ok(sbEvt && sbEvt.amount === 4,
    '场景二 SB(seat3) 盲注 = min(sb10, stack2+committed2=4) = 4（旧代码会错成 planned=10，短码夹取被跳过）');
  ok(bbEvt && bbEvt.amount === 10,
    '场景二 BB(seat5) 盲注 = min(bb20, stack5+committed5=10) = 10（旧代码会错成 planned=20）');

  // highlight 同口径
  const added = highlightStore.addHighlight(g, 7, 'ai', 'quads', 0);
  ok(added === true, '场景二 addHighlight 成功');
  const hl = highlightStore.latest();
  eq(hl.myHole, holeMap[7], '场景二 highlight rec.myHole = seat7 的底牌 [40,41]');
  const hlBlinds = (hl.events || []).filter(e => e.type === 'action' && e.action === 'blind');
  const hlSb = hlBlinds.find(e => e.seat === 3);
  const hlBb = hlBlinds.find(e => e.seat === 5);
  ok(hlSb && hlSb.amount === 4, '场景二 highlight SB 盲注金额夹取 = 4（与 replay-store 同口径）');
  ok(hlBb && hlBb.amount === 10, '场景二 highlight BB 盲注金额夹取 = 10');
})();

/* ====================================================================
 * 场景三：不带 g.seatOf 的 game（验证 filter fallback 路径）
 *   好友端镜像 game / 手搓 game 可能无 seatOf —— helper 必须回落 players.find
 * ==================================================================== */
(function () {
  const seats = [0, 2, 5];
  const holeMap = { 0: [2, 3], 2: [10, 11], 5: [30, 31] };
  const g = mkGame(seats, {
    humanSeat: 5,
    holeOf: s => holeMap[s],
    events: mkEvents(0, 2, 5, 3),
    result: mkResult(5),
    withSeatOf: false        // 关键：不挂 seatOf
  });
  ok(typeof g.seatOf !== 'function', '场景三 game 无 seatOf（验证 filter fallback）');

  const rec = replayStore.buildReplayPayload(g, 5, 'ai');
  ok(rec !== null, '场景三 buildReplayPayload 非空（无 seatOf 也能跑）');
  eq(rec.myHole, holeMap[5],
    '场景三 无 seatOf 时 myHole 经 filter fallback 仍取 seat5 的底牌 [30,31]');

  const added = highlightStore.addHighlight(g, 5, 'ai', 'quads', 0);
  ok(added === true, '场景三 addHighlight 成功（无 seatOf）');
  const hl = highlightStore.latest();
  eq(hl.myHole, holeMap[5], '场景三 无 seatOf 时 highlight myHole 经 fallback 取 seat5 底牌');
})();

/* ====================================================================
 * 场景四：连续座位 [0,1,2]（无空洞）不回归
 *   旧代码 g.players[mySeat] 在连续座位时恰好等于 seatOf(mySeat)；新代码不得改变此行为
 * ==================================================================== */
(function () {
  const seats = [0, 1, 2];
  const holeMap = { 0: [6, 7], 1: [14, 15], 2: [22, 23] };
  const g = mkGame(seats, {
    humanSeat: 2,
    holeOf: s => holeMap[s],
    events: mkEvents(0, 1, 2, 4),
    result: mkResult(2)
  });
  ok(g.players[2] && g.players[2].seat === 2, '场景四 连续座位下 players[2] 恰为 seat2（无空洞）');

  const rec = replayStore.buildReplayPayload(g, 2, 'ai');
  eq(rec.myHole, holeMap[2], '场景四 连续座位 myHole = seat2 底牌 [22,23]（不回归）');
  const blindEvts = (rec.events || []).filter(e => e.type === 'action' && e.action === 'blind');
  const sbEvt = blindEvts.find(e => e.seat === 1);
  const bbEvt = blindEvts.find(e => e.seat === 2);
  ok(sbEvt && sbEvt.amount === 10, '场景四 连续座位 SB(seat1) 盲注 = 10（不回归）');
  ok(bbEvt && bbEvt.amount === 20, '场景四 连续座位 BB(seat2) 盲注 = 20（不回归）');

  const added = highlightStore.addHighlight(g, 2, 'ai', 'quads', 0);
  ok(added === true, '场景四 addHighlight 成功（连续座位不回归）');
  eq(highlightStore.latest().myHole, holeMap[2], '场景四 连续座位 highlight myHole = seat2 底牌');
})();

/* ====================================================================
 * 场景五：mySeat 落在数组中段但对应别的 seat（错拿别人底牌的隐蔽形态）
 *   seats=[0,2,5], mySeat=2 → players[2]=seat5 玩家 → 旧代码错拿 seat5 的底牌
 * ==================================================================== */
(function () {
  const seats = [0, 2, 5];
  const holeMap = { 0: [0, 1], 2: [8, 9], 5: [20, 21] };
  const g = mkGame(seats, {
    humanSeat: 2,
    holeOf: s => holeMap[s],
    events: mkEvents(5, 0, 2, 5),   // btn=5 sb=0 bb=2
    result: mkResult(2)
  });
  // 旧代码 g.players[2] = seat5 玩家 → myHole = [20,21]（错拿 seat5 的底牌！）
  // 新代码 seatOf(2) = seat2 玩家 → myHole = [8,9]（正确）
  ok(g.players[2] && g.players[2].seat === 5,
    '场景五 players[2] 实为 seat5 玩家（旧代码会错拿 seat5 底牌当 myHole）');
  const rec = replayStore.buildReplayPayload(g, 2, 'ai');
  eq(rec.myHole, holeMap[2],
    '场景五 myHole = seat2 的底牌 [8,9]（不是 players[2]=seat5 的 [20,21]，防错拿）');

  const added = highlightStore.addHighlight(g, 2, 'ai', 'quads', 0);
  ok(added === true, '场景五 addHighlight 成功');
  eq(highlightStore.latest().myHole, holeMap[2],
    '场景五 highlight myHole = seat2 底牌 [8,9]（防错拿别人底牌）');
})();

/* ====================================================================
 * 静态守卫：两个 store 源码已改用 seatOf，不再有 g.players[mySeat]/g.players[hs.sb] 当下标取
 * ==================================================================== */
(function () {
  const fs = require('fs');
  const rsSrc = fs.readFileSync(path.join(MP, 'utils', 'replay-store.js'), 'utf8');
  const hlSrc = fs.readFileSync(path.join(MP, 'utils', 'highlight-store.js'), 'utf8');
  // 旧病根写法应已消失（注释里的提及不算——剥掉注释行再判）
  const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok(!/g\.players\[mySeat\]/.test(strip(rsSrc)),
    'replay-store 非注释代码不再有 g.players[mySeat] 当下标取（M5 已改 seatOf）');
  ok(!/g\.players\[hs\.sb\]/.test(strip(rsSrc)),
    'replay-store 非注释代码不再有 g.players[hs.sb] 当下标取（M5 已改 seatOf）');
  ok(!/g\.players\[mySeat\]/.test(strip(hlSrc)),
    'highlight-store 非注释代码不再有 g.players[mySeat] 当下标取（M5 已改 seatOf）');
  ok(!/g\.players\[hs\.sb\]/.test(strip(hlSrc)),
    'highlight-store 非注释代码不再有 g.players[hs.sb] 当下标取（M5 已改 seatOf）');
  // 新 helper 存在
  ok(/function seatOf\(g, seat\)/.test(rsSrc), 'replay-store 定义 seatOf(g, seat) helper');
  ok(/function seatOf\(g, seat\)/.test(hlSrc), 'highlight-store 定义 seatOf(g, seat) helper');
  // 旧 g.seatOf(seat).stack 裸调用（seat 不存在会抛错）应已包成 target.stack
  ok(!/g\.seatOf\(seat\)\.stack/.test(strip(rsSrc)),
    'replay-store 不再裸调 g.seatOf(seat).stack（先赋 target 再判空，防 seat 不存在抛错）');
  ok(!/g\.seatOf\(seat\)\.stack/.test(strip(hlSrc)),
    'highlight-store 不再裸调 g.seatOf(seat).stack（先赋 target 再判空）');
})();

/* ---------- 输出 ---------- */
console.log('\n' + '='.repeat(52));
console.log('store 座位空洞修复回归（M5）');
if (failures.length === 0) {
  console.log('全部通过：' + passes + ' 项断言 ✓');
  console.log('='.repeat(52) + '\n');
  process.exit(0);
} else {
  console.log('通过 ' + passes + ' 项，失败 ' + failures.length + ' 项：\n');
  failures.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f));
  console.log('='.repeat(52) + '\n');
  process.exit(1);
}
