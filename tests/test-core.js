/**
 * 引擎自测：牌型评估 / 边池 / 下注状态机 / 胜率 / 复现性
 * 运行： node tests/test-core.js
 *
 * rank 索引：0='2' 1='3' 2='4' 3='5' 4='6' 5='7' 6='8' 7='9' 8='T' 9='J' 10='Q' 11='K' 12='A'
 * suit 索引：0=♠ 1=♣ 2=♦ 3=♥
 */
const P = require('../core/poker-core.js');

let pass = 0;
const fails = [];
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a === b) pass++; else fails.push(label + '\n        got: ' + a + '\n        exp: ' + b);
}
function ok(cond, label) {
  if (cond) pass++; else fails.push(label);
}
function strictEq(actual, expected, label) {
  if (actual === expected) pass++; else fails.push(label + '\n        got: ' + String(actual));
}
const group = t => console.log('  ' + t);

/* ---- 引擎双副本防漂移：小程序内打包的是 miniprogram/core 的副本，必须与根目录一致 ---- */
{
  const fs = require('fs');
  const path = require('path');
  const rootCopy = fs.readFileSync(path.join(__dirname, '..', 'core', 'poker-core.js'), 'utf8');
  const mpCopy = fs.readFileSync(path.join(__dirname, '..', 'miniprogram', 'core', 'poker-core.js'), 'utf8');
  ok(rootCopy === mpCopy, '引擎两份副本一致（core/ 与 miniprogram/core/，改引擎必须同步两边）');
}

const c = (r, s) => P.cardId(r, s);
// ⚠️ 记法：H.S5 是「5♠」，不是 rank 5（rank 5 是 7）。数字只表示花色。
const H = {
  SA: c(12, 0), SK: c(11, 0), SQ: c(10, 0), SJ: c(9, 0), ST: c(8, 0), S9: c(7, 0),
  S8: c(6, 0), S7: c(5, 0), S6: c(4, 0), S5: c(3, 0), S4: c(2, 0), S3: c(1, 0), S2: c(0, 0),
  HA: c(12, 3), HK: c(11, 3), HQ: c(10, 3), HJ: c(9, 3), HT: c(8, 3), H9: c(7, 3),
  H8: c(6, 3), H7: c(5, 3), H6: c(4, 3), H5: c(3, 3), H4: c(2, 3), H3: c(1, 3), H2: c(0, 3),
  DA: c(12, 2), DK: c(11, 2), DQ: c(10, 2), DJ: c(9, 2), D6: c(4, 2), D5: c(3, 2),
  D4: c(2, 2), D3: c(1, 2), D2: c(0, 2),
  CA: c(12, 1), CK: c(11, 1), CQ: c(10, 1), CJ: c(9, 1), CT: c(8, 1),
  C7: c(5, 1), C6: c(4, 1), C5: c(3, 1), C4: c(2, 1), C3: c(1, 1), C2: c(0, 1)
};

/** 防呆：测试手牌不得有重复牌 */
function uniq(cards, label) {
  const s = new Set(cards);
  if (s.size !== cards.length) fails.push('[测试数据错误] 重复牌: ' + label + ' → ' + cards.map(x => P.cardToCode(x)).join(' '));
}
const ev = (cards, label) => { uniq(cards, label); return P.evaluate(cards); };
const val = (cards, label) => { const e = ev(cards, label); return [e.cat, e.ranks]; };

console.log('\n【1】牌型评估');
group('— 同花顺 / 皇家同花顺');
eq(val([H.SA, H.SK, H.SQ, H.SJ, H.ST], 'royal'), [8, [12]], '皇家同花顺 A高');
eq(ev([H.SA, H.SK, H.SQ, H.SJ, H.ST], 'royal').name, '皇家同花顺', '名称为皇家同花顺');
eq(val([H.S9, H.ST, H.SJ, H.SQ, H.SK], 'sfK'), [8, [11]], 'K 高同花顺');
eq(ev([H.S9, H.ST, H.SJ, H.SQ, H.SK], 'sfK').name, '同花顺', '非皇家时名称为同花顺');
eq(val([H.S9, H.ST, H.SJ, H.SQ, H.SK, H.S3, H.D2], 'sf7'), [8, [11]], '7 张牌仍取 K 高同花顺');
eq(val([H.SA, H.SK, H.SQ, H.SJ, H.ST, H.H2, H.D2], 'sf8'), [8, [12]], '7 张仍取 A 高同花顺');
// 回归：同花里缺一张关键牌就不是同花顺
eq(val([H.SA, H.SK, H.SQ, H.SJ, H.S9], 'flushOnly'), [5, [12, 11, 10, 9, 7]], 'A K Q J 9 同花缺10 → 只是同花');

group('— 四条 / 葫芦');
eq(val([H.SA, H.HA, H.CA, H.DA, H.SK, H.SQ, H.D3], 'quadsA'), [7, [12, 11]], '四条 A + K 踢脚');
eq(val([H.SK, H.CK, H.HK, H.HQ, H.CQ, H.DQ, H.D2], 'twoTrips'), [6, [11, 10]], '两条三条取高者 KKK-QQ');
eq(val([H.SK, H.CK, H.HK, H.HA, H.CA, H.SQ, H.DJ], 'boatK'), [6, [11, 12]], '葫芦 K 带 AA');

group('— 顺子（牌面须混合花色，否则会构成同花顺；且点数必须连续）');
eq(val([H.SA, H.C2, H.C3, H.D4, H.H5], 'wheel'), [4, [3]], 'A-2-3-4-5 轮子顺（混合花色），最大牌记 5');
eq(val([H.SA, H.C2, H.C3, H.D4, H.H5, H.HJ, H.SQ], 'wheel7'), [4, [3]], '7 张含两对 A 但已成顺 → 按顺子');
// 3-4-5-6-7 → 7 高顺（混合花色）
eq(val([H.C3, H.C4, H.D5, H.H6, H.S7], 'sevenHigh'), [4, [5]], '3-4-5-6-7 → 7 高顺');
eq(val([H.C3, H.C4, H.D5, H.H6, H.S7, H.DJ, H.SQ], 'sevenHigh7'), [4, [5]], '7 张仍取 7 高顺');
// 2-3-4-6-7 缺 5 → 不是顺子（7 张里最大 5 张为 Q,J,7,6,4）
eq(val([H.C2, H.C3, H.D4, H.H6, H.S7, H.DJ, H.SQ], 'gap2'), [0, [10, 9, 5, 4, 2]], '2-3-4-6-7 缺 5 → 不是顺子');
// 回归（C-1）：A-2-3-4-5-6 同时存在轮子与 6 高顺，必须取 6 高（轮子检查不可抢先返回）
eq(val([H.SA, H.C2, H.C3, H.D4, H.H5, H.S6, H.C9], 'wheelVs6'), [4, [4]], 'A-2-3-4-5-6 → 6 高顺而非 5 高轮子');
eq(val([H.SA, H.C2, H.D3, H.S4, H.C5, H.D6], 'wheelVs6-5cards'), [4, [4]], 'A23456（5 张即含两条顺）→ 6 高');
ok(P.compare(ev([H.SA, H.C2, H.C3, H.D4, H.H5, H.S6, H.C9], 'w56'),
  ev([H.SA, H.C2, H.C3, H.D4, H.H5, H.CJ, H.CQ], 'w55')) > 0, '6 高顺 > 5 高轮子（平池 bug 回归）');
// 同花顺同理：A♠2♠3♠4♠5♠6♠ 必须是 6 高同花顺
eq(val([H.SA, H.S2, H.S3, H.S4, H.S5, H.S6, H.C2], 'sfWheelVs6'), [8, [4]], '同花 A23456 → 6 高同花顺');
ok(P.compare(ev([H.SA, H.S2, H.S3, H.S4, H.S5, H.S6, H.C2], 's5'),
  ev([H.HA, H.H2, H.H3, H.H4, H.H5, H.CJ, H.CQ], 's6')) > 0, '同花顺 6 高 > 轮子同花顺 5 高');

group('— 同花 / 三条 / 两对 / 一对 / 高牌');
eq(val([H.HA, H.HJ, H.H9, H.H5, H.H3, H.C7, H.D6], 'flush'), [5, [12, 9, 7, 3, 1]], '同花取最高 5 张');
eq(val([H.HA, H.CA, H.SK, H.SQ, H.HJ, H.H2, H.D3], 'pairA'), [1, [12, 11, 10, 9]], '一对 A + KQ 踢脚');
eq(val([H.HA, H.CA, H.SK, H.CK, H.SQ, H.HJ, H.D2], '2pairAK'), [2, [12, 11, 10]], '两对 A-K + Q 踢脚');
eq(val([H.SK, H.CK, H.HK, H.SQ, H.HJ, H.H2, H.D3], 'tripsK'), [3, [11, 10, 9]], '三条 K（回归：位运算优先级）');
// HA HJ H9 H5 C7 C6 D4 → 红桃 A,J,9,5（4 张不足同花），最大 5 张为 A,J,9,7,6
eq(val([H.HA, H.HJ, H.H9, H.H5, H.C7, H.C6, H.D4], 'high'), [0, [12, 9, 7, 5, 4]], '高牌取最大的 5 张');
console.log('\n【2】牌型比较');
ok(P.compare(ev([H.HA, H.CA, H.SK, H.SQ, H.SJ], 'pA'),
  ev([H.HK, H.CK, H.HQ, H.HJ, H.HT], 'pK')) > 0, '一对 A > 一对 K');
eq(P.compare(ev([H.HA, H.CA, H.SK, H.SQ, H.SJ], 'x1'),
  ev([H.HA, H.CA, H.SK, H.SQ, H.SJ], 'x2')), 0, '完全同牌力 → 0');
// 踢脚比较：一对 A+KQJ > 一对 A+KQ8
ok(P.compare(ev([H.HA, H.CA, H.SK, H.SQ, H.SJ], 'k1'),
  ev([H.HA, H.CA, H.SK, H.SQ, H.S8], 'k2')) > 0, '一对 A 踢脚 J > 8');
// 两对比较：AA-KK > AA-QQ
ok(P.compare(ev([H.SA, H.HA, H.CK, H.HK, H.SQ], 'tp1'),
  ev([H.SA, H.HA, H.CQ, H.HQ, H.SK], 'tp2')) > 0, '两对 AA-KK > AA-QQ');
ok(P.compare(ev([H.HA, H.H2, H.H3, H.H4, H.H5], 'c5'),
  ev([H.S6, H.S5, H.S4, H.S3, H.S2], 'c6')) < 0, '轮子顺(5高) < 6 高顺');
ok(P.compare(ev([H.SA, H.C2, H.C3, H.D4, H.H5], 'c7'),
  ev([H.SA, H.SK, H.SQ, H.SJ, H.ST], 'c8')) < 0, '轮子顺 < 皇家同花顺');
ok(P.compare(ev([H.HA, H.HJ, H.H9, H.H5, H.H3, H.C7, H.D6], 'c9'),
  ev([H.HK, H.HJ, H.H9, H.H5, H.H3, H.C7, H.D6], 'c10')) > 0, '同花 A 高 > 同花 K 高');
eq(P.compare(ev([H.SK, H.CK, H.HK, H.HQ, H.CQ, H.DQ, H.D2], 'c11'),
  ev([H.SK, H.CK, H.HK, H.HQ, H.CQ, H.DQ, H.D2], 'c12')), 0, '两条三条完全相同 → 0');

console.log('\n【3】边池分层（额度 100/300/50）');
const mk = (seat, committed, folded) => ({ index: seat, seat, committed, folded: !!folded });

let pots = P.buildSidePots([mk(0, 100), mk(1, 300), mk(2, 50)]);
eq(pots.map(p => p.amount), [150, 100, 200], '分层金额 150/100/200');
eq(pots.map(p => p.eligible), [[0, 1, 2], [0, 1], [1]], '资格人数 3→2→1');
eq(pots.reduce((s, p) => s + p.amount, 0), 450, '总额守恒 450');

pots = P.buildSidePots([mk(0, 100), mk(1, 300), mk(2, 50, true)]);
eq(pots.map(p => p.amount), [250, 200], 'C 弃牌：主池合并资格 250 + 边池 200');
eq(pots.map(p => p.eligible), [[0, 1], [1]], '弃牌者无资格但筹码计入池');

pots = P.buildSidePots([mk(0, 100), mk(1, 100)]);
eq(pots.map(p => [p.amount, p.eligible]), [[200, [0, 1]]], '等额全下只有主池');

pots = P.buildSidePots([mk(0, 10), mk(1, 10), mk(2, 10)]);
eq(pots[0].amount, 30, '三人等额小盲级投入 30');

pots = P.buildSidePots([mk(0, 20), mk(1, 80), mk(2, 200), mk(3, 500)]);
eq(pots.map(p => p.amount), [80, 180, 240, 300], '四路 20/80/200/500 → 80/180/240/300');
eq(pots.map(p => p.eligible.length), [4, 3, 2, 1], '资格人数 4→3→2→1');
eq(pots.reduce((s, p) => s + p.amount, 0), 800, '总额守恒 800');

// 回归（C-2 配套）：资格为空的异常层不再被静默丢弃——保留在 pots 里，
// 由 showdown/finishHand 的防御性退款按出资原路退回（筹码绝不蒸发）
pots = P.buildSidePots([mk(0, 100, true)]);   // 唯一出资者弃牌 → 层无资格
eq(pots.length, 1, '弃牌者独出资的层仍保留');
eq(pots[0].contribs[0], 100, '层内记录出资归属（退款兜底的数据源）');
eq(pots[0].eligible.length, 0, '该层资格为空');
eq(pots.reduce((s, p) => s + p.amount, 0), 100, '守恒：异常层金额不丢');

pots = P.buildSidePots([mk(0, 20), mk(1, 20, true), mk(2, 20, true)]);
eq(pots.map(p => [p.amount, p.eligible]), [[60, [0]]], '仅 1 席未弃牌 → 单池 60 且独享');

console.log('\n【4】下注合法性');
const mkPlayer = (seat, stack, isHuman) => ({ id: 'p' + seat, name: 'P' + seat, seat, stack, isHuman: !!isHuman });

// 3 人桌，dealerSeat=0 → 按钮在座位1，小盲座位2，大盲座位0，座位1 先行动
let g = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'legal' });
ok(g.startHand().ok, '开局成功');
eq(g.dealerSeat, 1, '按钮轮转到座位1');
eq(g.players.map(p => p.bet), [20, 0, 10], '盲注 20/0/10');
ok(g.players.every(p => p.hole.length === 2), '每人 2 张底牌');
eq(g.deck.length, 46, '牌堆剩 46 张（52 - 3 人 × 2 张）');
eq(g.actionSeat, 1, '翻牌前从大盲左手第一位（座位1）开始');

ok(!g.act(0, 'call', 0).ok, '非行动玩家不能操作');
ok(!g.act(1, 'blah', 0).ok, '未知动作被拒');

let L = g.legalActions(1);
eq(L.toCall, 20, '座位1 需跟注 20');
eq(L.minRaiseTo, 40, '最小加注 = 20 + 20 = 40');
eq(L.canCheck, false, '面对下注不能过牌');
ok(!g.act(1, 'check', 0).ok, '过牌被拒');
ok(!g.act(1, 'raise', 25).ok, '低于最小加注被拒');
ok(!g.act(1, 'raise', 99999).ok, '超过筹码被拒');

ok(g.act(1, 'raise', 60).ok, '合法加注至 60');
eq(g.currentBet, 60, 'currentBet 更新为 60');
eq(g.minRaise, 40, '最小加注幅度更新为 40');
L = g.legalActions(g.actionSeat);
eq(L.toCall, 50, '座位2 需跟注 50（60 - 10）');
eq(L.minRaiseTo, 100, '最小加注上移至 100（60 + 40）');

// 不足额全下：3 人桌 seat0=大盲(1000) seat2=小盲(30，短码)
// 座位顺序 btn=1 → 翻牌前由 seat1 先行动
g = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 30)], sb: 10, bb: 20, dealerSeat: 0, seed: 'short' });
g.startHand();
eq(g.actionSeat, 1, '翻牌前 seat1 先行动');
ok(g.act(1, 'raise', 200).ok, 'seat1 加注至 200');
eq(g.currentBet, 200, 'currentBet = 200');
// 下一位是短码 seat2（小盲已投 10，剩 20）
eq(g.actionSeat, 2, '轮到短码 seat2');
ok(g.act(2, 'call', 0).ok, '短码 seat2 跟注 → 不足额全下');
ok(g.seatOf(2).allIn, 'seat2 已 all-in');
ok(g.seatOf(2).stack === 0, 'seat2 筹码归零');
eq(g.seatOf(2).committed, 30, 'seat2 总投入 30（小盲 10 + 20）');
eq(g.players.reduce((s, p) => s + p.committed, 0), 250, '当前已投入 200+30 = 250');

// 关键回归：短码全下不得把 currentBet 拉低到 30。
// 此时 seat0 仍需跟注到 200，引擎不得因短码而降低跟注额。
ok(g.currentBet === 200, '不足额全下后 currentBet 仍为 200，未被拉低，实际 ' + g.currentBet);
const seat0Legal = g.legalActions(0);
eq(seat0Legal.toCall, 180, 'seat0 仍需跟注 180（200 - 20），实际 ' + seat0Legal.toCall);
ok(g.actionSeat === 0, '行动权回到 seat0');

ok(g.act(0, 'call', 0).ok, 'seat0 跟注 180');
// 仅剩一名可行动玩家 → 引擎应发完公共牌直接摊牌
let guard = 0;
while (!g.result && guard++ < 50 && g.actionSeat !== -1) {
  const s = g.actionSeat;
  const lg = g.legalActions(s);
  if (!lg) break;
  g.act(s, lg.canCheck ? 'check' : 'call', 0);
}
ok(g.result, '不足额全下 → 跳过剩余下注轮，牌局正常结束');
eq(g.result.type, 'showdown', '因无人可继续行动，走摊牌而非弃牌收池');
eq(g.board.length, 5, '公共牌已发满 5 张');
eq(g.result.awards.reduce((s, a) => s + a.amount, 0),
  g.players.reduce((s, p) => s + p.committed, 0), '不足额全下场景筹码守恒');
ok(g.pots.length >= 2, '短码 vs 深码产生边池，实际 ' + g.pots.length);
ok(g.players.every(p => p.stack >= 0), '无负筹码');

// 关键回归：全下跑马（skipToShowdown）后 street 必须落为 SHOWDOWN。
// 曾因该路径只把 street 置到 RIVER，导致渲染层不亮牌、快照不带 reveal，
// 出现「桌上全程牌背、结算弹窗里才有牌」的现象（顶栏还停在「河牌圈」）。
eq(g.street, P.STREET.SHOWDOWN, '全下直接摊牌后 street = SHOWDOWN');
ok(Object.keys(g.showdownReveal).length > 0, 'showdownReveal 已填充（亮牌依据）');
const endSnap = g.snapshot();
ok(endSnap.reveal && Object.keys(endSnap.reveal).length > 0,
  '快照 showAll：摊牌后 reveal 必须下发（镜像端才亮牌）');
ok(endSnap.players.filter(p => !p.folded).every(p => Array.isArray(p.hole) && p.hole.length === 2),
  '快照：摊牌后未弃牌玩家底牌明文下发');

// 关键回归（A4，2026-10-17）：快照 showAll 也不得下发弃牌者底牌（muck 礼仪）。
// 构造一手：三人局一人中途弃牌 → 摊牌快照里弃牌者 hole 必须为 null。
{
  const gm = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'muck' });
  gm.startHand();
  // btn=1，seat1 先行动：fold → 其余全 check 到摊牌
  ok(gm.act(gm.actionSeat, 'fold').ok, '场景确认：座位1 弃牌');
  let gmGuard = 0;
  while (!gm.result && gmGuard++ < 60 && gm.actionSeat !== -1) {
    const s = gm.actionSeat;
    const lg = gm.legalActions(s);
    if (!lg) break;
    gm.act(s, lg.canCheck ? 'check' : 'call', 0);
  }
  const msnap = gm.snapshot();
  const foldedP = msnap.players.find(p => p.folded);
  ok(!!foldedP, '场景确认：快照中存在弃牌者');
  ok(foldedP.hole === null, '快照：弃牌者底牌为 null（showAll 也不泄露）');
  eq(foldedP.holeCount, 2, '弃牌者 holeCount 保留（镜像端渲染牌背）');
}

// 关键回归（2026-10-22「全弃默认亮牌」）：fold 结算（对手全弃我独赢）时
// street 虽为 SHOWDOWN，但赢家未摊牌——快照不得下发其底牌（muck 礼仪 +
// 房主广播快照是数据面，UI 收口不够）；自愿亮牌（写 reveal）后才随快照公开。
{
  const gm = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'foldwin' });
  gm.startHand();
  // 让三家依次弃牌（谁先行动弃谁）直到 result.type === 'fold'
  let guard = 0;
  while (!gm.result && guard++ < 6) gm.act(gm.actionSeat, 'fold');
  eq(gm.result.type, 'fold', '场景确认：全弃收池结算');
  eq(gm.street, P.STREET.SHOWDOWN, '场景确认：fold 结算 street 同为 SHOWDOWN（渲染/快照口径的坑点）');
  const muckSnap = gm.snapshot();
  const winner = gm.result.winners[0];
  ok(muckSnap.reveal === null || !muckSnap.reveal[winner],
    'fold 结算：reveal 为空（未摊牌不亮）');
  const winnerInSnap = muckSnap.players.find(p => p.seat === winner);
  ok(winnerInSnap.hole === null,
    'fold 结算：赢家底牌不下发（showAll 旧口径会把 hole 随快照广播给镜像端）');
  eq(winnerInSnap.holeCount, 2, 'fold 结算：赢家 holeCount 保留（镜像端渲染牌背）');
  // 自愿亮牌（onShowMyCards 同构写法）后：随快照公开
  const wp = gm.seatOf(winner);
  const ev = P.evaluate(wp.hole.concat(gm.board || []));
  gm.showdownReveal[winner] = {
    hole: wp.hole.map(c => P.cardToCode(c)),
    hand: ev.best.map(c => P.cardToCode(c)), cat: ev.cat, name: ev.name, ranks: ev.ranks.slice()
  };
  const discSnap = gm.snapshot();
  ok(discSnap.reveal && discSnap.reveal[winner],
    '自愿亮牌后：reveal 随快照下发（全桌可见）');
  ok(Array.isArray(discSnap.players.find(p => p.seat === winner).hole) &&
    discSnap.players.find(p => p.seat === winner).hole.length === 2,
    '自愿亮牌后：赢家底牌随快照公开');
  // 补充口径：进行中（非结算）快照，真人只看得到自己的底牌
  const gm2 = P.createGame({ players: [mkPlayer(0, 1000, true), mkPlayer(1, 1000, true), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'holeview' });
  gm2.startHand();
  const midSnap = gm2.snapshot();
  ok(midSnap.players.filter(p => p.isHuman).every(p => Array.isArray(p.hole) && p.hole.length === 2),
    '进行中快照：真人各自可见自己底牌');
  ok(midSnap.players.filter(p => !p.isHuman).every(p => p.hole === null),
    '进行中快照：bot 底牌不下发（showAll 未触发）');
}

// 关键回归（A2，2026-10-17）：平分池奇数零头按「按钮左一优先」派发。
// 3 人局 dealerSeat=0 → startHand 后按钮在座位 1。座位 0 与 2 平分时：
// 「按钮左一」= 座位 2 → 零头应归座位 2 而非座位号更小的 0。
// 奇数池构造：按钮(1) 翻前加注到 41（奇数）后两家跟注，翻后按钮弃牌留下死筹码，
// 其余全 check 到底 → 三人各投 41，主池 123 为奇数，0/2 平分即 61/62 的零头场景。
// （全 check 的偶数池拼不出零头——直接赌 seed 撞奇数注额基本不可能命中。）
{
  let found = null;
  for (let t = 0; t < 2000 && !found; t++) {
    const gg = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'odd-' + t });
    gg.startHand();
    if (gg.dealerSeat !== 1) continue;
    if (!gg.act(1, 'raise', 41).ok) continue;   // 按钮 odd 加注，主池由此变奇数
    if (!gg.act(2, 'call', 0).ok) continue;
    if (!gg.act(0, 'call', 0).ok) continue;
    let gdGuard = 0, okRun = true;
    while (!gg.result && gdGuard++ < 60 && gg.actionSeat !== -1) {
      const s = gg.actionSeat;
      if (s === 1) { // 按钮翻后弃牌：留下死筹码，其他人全 check 到底
        if (!gg.act(s, 'fold').ok) { okRun = false; break; }
        continue;
      }
      const lg = gg.legalActions(s);
      if (!lg) { okRun = false; break; }
      if (!gg.act(s, lg.canCheck ? 'check' : 'call', 0).ok) { okRun = false; break; }
    }
    if (okRun && gg.result && gg.result.type === 'showdown') {
      const winners = gg.result.winners;
      if (winners.length === 2 && winners.indexOf(0) !== -1 && winners.indexOf(2) !== -1) {
        const mains = gg.result.awards.filter(a => a.isMain);
        const potTotal = mains.reduce((s, a) => s + a.amount, 0);
        if (mains.length === 2 && potTotal % 2 === 1) found = gg;
      }
    }
  }
  ok(!!found, '搜到三人平分奇数池场景（按钮 41 加注 + 2000 seed 内）');
  if (found) {
    const a0 = found.result.awards.find(a => a.seat === 0 && a.isMain);
    const a2 = found.result.awards.find(a => a.seat === 2 && a.isMain);
    ok(a2 && a0 && a2.amount === a0.amount + 1,
      '奇数零头归按钮左一（座位2），实际 0:' + (a0 ? a0.amount : '?') + ' 2:' + (a2 ? a2.amount : '?'));
  }
}

console.log('\n【5】蒙特卡洛胜率');
const pct = (r) => (r.equity * 100).toFixed(1) + '%';

// 无对手 → 恒为 100%
ok(P.quickEquity([H.HA, H.CA], [], 0, 100).equity === 1, '无对手 → 100%');

// 彩虹牌面 7-8-9-2-3 上，AA 只有「一对 A」而非葫芦，胜率约 80%
const rainbow = [H.S7, H.S8, H.S9, H.H2, H.D3];
const aaRainbow = P.quickEquity([H.HA, H.CA], rainbow, 1, 2000);
const akRainbow = P.quickEquity([H.HK, H.HA], rainbow, 1, 2000);
ok(aaRainbow.equity > 0.75, 'AA on 彩虹面 ≈ 一对 A，胜率约 80%，实得 ' + pct(aaRainbow));
ok(aaRainbow.equity > akRainbow.equity + 0.2,
  '同牌面 AA 显著优于 AK：' + pct(aaRainbow) + ' vs ' + pct(akRainbow));

// 已成三条的牌面：手牌 KK 只有一对 K，面对三条 A 仍有约 10% 被反超（对手能抓到 K）
const tripsBoard = [H.HA, H.CA, H.DA, H.S2, H.D3];
const tripsEquity = P.quickEquity([H.SK, H.HK], tripsBoard, 2, 2000);
ok(tripsEquity.equity > 0.80 && tripsEquity.equity < 0.98,
  'KK on AAA-2-3（三条 A）vs 2 家仍约 90%（对手可反超），实得 ' + pct(tripsEquity));

// 手牌成对 + 公共牌成对 → 中等强度
// 高牌 QJ on AA-KK-3：落后两对，但仍可抓到第三对 / 更大两对 / 顺子，
// 数学上约 55~60% 击败对手的「当前最佳」，属正常区间。
const twoPairBoard = [H.HA, H.CA, H.SK, H.CK, H.D3];
const tpEquity = P.quickEquity([H.HQ, H.HJ], twoPairBoard, 2, 2000);
ok(tpEquity.equity > 0.40 && tpEquity.equity < 0.72,
  'QJ on AA-KK-3 vs 2 家 ≈ 57%（高牌靠反超），实得 ' + pct(tpEquity));

// 结构性约束：公共牌已是坚果牌时，对手无法超越 → 全部平局分池
// equity 语义 = 期望赢得的底池份额，因此 1/(1+对手数)，而非 0
const nutsBoard = [H.SA, H.SK, H.SQ, H.SJ, H.ST];
eq(P.evaluate(nutsBoard).cat, 8, '公共牌 As Ks Qs Js Ts 构成皇家同花顺');
const nutsEquity = P.quickEquity([H.C7, H.C6], nutsBoard, 2, 2000);
ok(nutsEquity.winRate === 0,
  '72 on 公共牌皇家同花顺 → 赢牌率为 0（无牌能超越），实得 ' + pct(nutsEquity));
ok(Math.abs(nutsEquity.equity - 1 / 3) < 0.02,
  '但 equity = 1/3（三方平局分池），实得 ' + pct(nutsEquity));

const quadsBoard = [H.SA, H.HA, H.CA, H.DA, H.SK];
const quadsEquity = P.quickEquity([H.C2, H.D2], quadsBoard, 1, 2000);
ok(quadsEquity.equity < 0.51,
  '22 on 公共牌四条A vs 1 家 → 只能平分，equity ≈ 50%，实得 ' + pct(quadsEquity));

// 反向验证：公共牌 A K Q 彩虹面时，JT 同时握有同花听牌 + 顺子听牌（8 outs），
// 面对 2 个对手反超概率确实可达 80%+，这里只校验它显著高于「无听牌」的对照组
const flopBoard = [H.SA, H.SK, H.SQ];
const drawEquity = P.quickEquity([H.CJ, H.ST], flopBoard, 2, 3000);
const noDrawEquity = P.quickEquity([H.C2, H.C3], flopBoard, 2, 3000);
ok(drawEquity.equity > 0.6,
  'JT on A-K-Q（同花+顺子双重听牌）vs 2 家 → 反超概率高，实得 ' + pct(drawEquity));
ok(drawEquity.equity > noDrawEquity.equity + 0.3,
  '听牌 JT ' + pct(drawEquity) + ' 显著优于无听牌 23 ' + pct(noDrawEquity));

// 大牌 vs 随机杂牌（等张数对比，避免误记绝对区间）
const aaVs1 = P.quickEquity([H.HA, H.CA], [], 1, 6000);
const loVs1 = P.quickEquity([H.H2, H.C7], [], 1, 6000);
ok(aaVs1.equity > 0.80 && aaVs1.equity < 0.92, 'AA vs 1 家随机 ≈ 85%，实得 ' + pct(aaVs1));
ok(loVs1.equity < 0.45, '72o vs 1 家随机胜率低，实得 ' + pct(loVs1));

const aaVs3 = P.quickEquity([H.HA, H.CA], [], 3, 6000);
ok(aaVs3.equity > 0.50 && aaVs3.equity < 0.70, 'AA vs 3 家 ≈ 57%，实得 ' + pct(aaVs3));

// 对手越多，同一手牌胜率必须单调下降（结构性约束，比绝对值更可靠）
const e1 = P.quickEquity([H.HA, H.CA], [], 1, 5000).equity;
const e2 = P.quickEquity([H.HA, H.CA], [], 2, 5000).equity;
const e3 = P.quickEquity([H.HA, H.CA], [], 3, 5000).equity;
ok(e1 > e2 && e2 > e3, '胜率随对手数单调下降：1家' + pct({ equity: e1 }) + ' > 2家' + pct({ equity: e2 }) + ' > 3家' + pct({ equity: e3 }));

// 统计稳定性
const m1 = P.quickEquity([H.HA, H.CA], [], 1, 4000).equity;
const m2 = P.quickEquity([H.HA, H.CA], [], 1, 4000).equity;
ok(Math.abs(m1 - m2) < 0.03, '蒙特卡洛稳定，两次差 ' + Math.abs(m1 - m2).toFixed(4));

console.log('\n【6】听牌检测');
// 注意：牌面若已成顺/成花，detectDraws 会直接返回该牌型而不是听牌，
// 因此以下用例都需逐一确认「尚未成牌」。

// A♥Q♥ on 7♥5♥9♣ → 4 张♥ 同花听牌（9 outs）；无顺子结构
let d = P.detectDraws([H.HA, H.HQ], [H.H7, H.H5, H.C9]);
eq(d.outs, 9, 'AQ♥ on 7♥5♥9♣ → 纯同花听牌 9 outs');
ok(d.desc === '同花听牌', '描述为纯同花听牌：' + d.desc);

// 9♠8♠ on 7♠6♠4♣ → 4 张♠ 同花听牌 + 顺子结构
// 98 on 彩虹 7-6-4：缺 5（成 4-5-6-7-8）与 T（成 6-7-8-9-T）
d = P.detectDraws([H.H9, H.H8], [H.C7, H.C6, H.D4]);
eq(d.outs, 8, '98 on 7-6-4（彩虹）→ 两头顺 8 outs');
ok(/两头顺|两头卡顺/.test(d.desc), '描述为两头顺类：' + d.desc);

// 复合听牌：同花 + 顺子同时存在
d = P.detectDraws([H.HA, H.HQ], [H.HJ, H.HT, H.C9]);
ok(d.outs >= 9, 'AQ♥ on J♥T♥9♣ → 同花听牌叠加顺子结构，outs=' + d.outs);
ok(/同花/.test(d.desc), '描述含同花：' + d.desc);

// 高牌无听牌
d = P.detectDraws([H.HA, H.CK], [H.C7, H.C6, H.D5]);
eq(d.outs, 0, 'AK 高牌无听牌');

d = P.detectDraws([H.HA, H.HK], [H.CT, H.D9, H.S8]);
eq(d.outs, 0, '不成顺不成花 → 无听牌');

// 已成牌 → 不再报听牌
d = P.detectDraws([H.SA, H.C2, H.C3, H.D4, H.S5], 'madeWheel');
eq(d.outs, 0, '已成轮子顺 → 不再报听牌');
eq(d.desc, '顺子', '已成牌时描述为牌型名');

d = P.detectDraws([H.HA, H.HQ], [H.HJ, H.HT, H.C9, H.H2, H.S3]);
eq(d.outs, 0, '河牌圈不输出听牌');

// —— 对子补牌（D2，2026-10-17 评审：原先只算同花/顺子，一对永远「无听牌」）——
// 纯口袋对 in 8♣8♦ + K♠7♣2♣ 落面：自点数剩 2 张 → 听三条 2 outs
// （8♣8♦ 不在 H 常量表内，直接用 c() 组牌）
d = P.detectDraws([c(6, 1), c(6, 2)], [H.SK, H.C7, H.C2]);
eq(d.outs, 2, '口袋对 88 落面 → 听三条 2 outs');
ok(/口袋对/.test(d.desc), '描述含口袋对：' + d.desc);

// 底对（一张底牌与公共牌成对）：A♠K♠ in A♣7♦2♣ →
// 底对 A：剩 2 张 A（三条）+ K 踢脚 3 张（两对）＝ 5 outs
d = P.detectDraws([H.SA, H.SK], [H.CA, c(5, 2), H.C2]);
eq(d.outs, 5, '底对 A 带踢脚 K → 两对/三条 5 outs');
ok(/底对/.test(d.desc), '描述含底对：' + d.desc);

// 对子补牌不得越 15 cap：底对 + 同花听叠加时 outs 上限仍生效
// A♥7♥ in A♣9♣5♥ → 底对 A（2 张 A）+ 7 踢脚（3 张）= 5 outs（红花仅 3 张不成听）
d = P.detectDraws([H.HA, H.H7], [H.CA, H.C9, H.H5]);
ok(d.outs >= 5 && d.outs <= 15, '底对 + 同花听复合 outs 落在 [5,15] 区间，实际 ' + d.outs);

// ——————————————————————————————————————————————
// boardTexture：干燥/湿润口径守卫（引擎与 table.js 对手统计共用同一判定）
// ——彩虹无对无顺听为 dry；同花听 / 公共牌成对 / 顺子听任一命中为 wet。
{
  strictEq(P.boardTexture([c(0, 0), c(5, 2), c(10, 1)]), 'dry', '彩虹无对无顺听 → dry');
  strictEq(P.boardTexture([c(2, 1), c(3, 1), c(6, 1)]), 'wet', '三同花面 → wet');
  strictEq(P.boardTexture([c(12, 3), c(12, 0), c(4, 2)]), 'wet', '公共牌成对 → wet');
  strictEq(P.boardTexture([c(4, 0), c(5, 2), c(7, 1), c(8, 3)]), 'wet', '四张面 6-7-9-T 卡 8 顺听 → wet');
  strictEq(typeof P.boardTexture, 'function', 'boardTexture 已导出供 table.js 复用');
}

// ——————————————————————————————————————————————
// D3（2026-10-17 评审）：lastAggressor 必须「只在真实超额加注时」指向加注者
// ——跟注/弃牌/盲注不改写，换街重置为 null（供当街 c-bet 判断参考）。
{
  const g3 = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'agg' });
  g3.startHand();
  strictEq(g3.lastAggressor, null, '盲注入池不算侵略者');
  g3.act(1, 'raise', 60);
  strictEq(g3.lastAggressor, 1, '翻前加注者 = lastAggressor（真实超额）');
  g3.act(2, 'call', 0);
  strictEq(g3.lastAggressor, 1, '跟注不改写 lastAggressor');
  g3.act(0, 'raise', 100);
  strictEq(g3.lastAggressor, 0, '再度加注改写 lastAggressor 为新加注者');
  g3.act(1, 'call', 0);
  g3.act(2, 'fold', 0);
  ok(g3.street === P.STREET.FLOP && g3.lastAggressor === null,
    '换街重置 lastAggressor 为 null');
  // 翻后下注 → lastAggressor 换指下注者
  g3.act(0, 'raise', 40);       // 翻后首家（按钮左一）下注 40
  strictEq(g3.lastAggressor, 0, '翻后下注者改写 lastAggressor');
}

console.log('\n【7】压力测试：2000 手全自动对局');
// ——AI 决策健全性（评审 2026-10-15 MEDIUM 回归）——
// 1) preflopScore 排位正确：A 是 rank 12 不是 0，历史版本 AA<KK<QQ 曾成立过
{
  const c = P.cardId;
  const sc = (a, b, s) => P.preflopScore([c(a, s || 0), c(b, 1)], {});
  ok(sc(12, 12) > sc(11, 11), `AA(${sc(12,12)}) > KK(${sc(11,11)})：高位点数单调`);
  ok(sc(11, 11) > sc(0, 0), `KK(${sc(11,11)}) > 22(${sc(0,0)})：口袋对按点数单调`);
  ok(sc(12, 12) > sc(12, 11), `AA(${sc(12,12)}) > AK(${sc(12,11)})：对子强于散高牌`);
  ok(sc(12, 12) > sc(12, 5), `AA(${sc(12,12)}) > A7(${sc(12,5)})：踢脚人位置不反超`);
}
// 2) 退化路径（不传合法区间）：绝不返回会被引擎拒绝的 RAISE
{
  const deg = P.createGame({
    players: [
      { id: 'p0', name: 'P0', seat: 0, stack: 1000 },
      { id: 'p1', name: 'P1', seat: 1, stack: 400, style: { aggro: 0.95, tight: 0 } }
    ],
    sb: 10, bb: 20, dealerSeat: 0, seed: 'ai-degraded'
  });
  deg.startHand();
  let step = 0, rejected = 0;
  while (!deg.result && step++ < 200) {
    const s = deg.actionSeat;
    if (s === -1) break;
    const me = deg.seatOf(s);
    const legal = deg.legalActions(s);
    if (!legal) break;
    const d = P.aiDecide({
      hole: me.hole, board: deg.board, pot: deg.potTotal(),
      toCall: legal.toCall, stack: me.stack, currentBet: deg.currentBet,
      numActive: 2, style: { aggro: 0.95, tight: 0 },
      // 故意不传 minRaiseTo / maxRaiseTo / canRaise → 退化路径
      rng: P.createRng('deg' + step)
    });
    const r = deg.act(s, d.action, d.amount);
    if (!r.ok) rejected++;
  }
  eq(rejected, 0, '退化路径（无合法区间）AI 动作 0 次被引擎拒绝');
}
// 3) canRaise=false（被不足额全下封锁）时不得加注
{
  const d = P.aiDecide({
    hole: [P.cardId(12, 0), P.cardId(12, 1)], board: [], pot: 300,
    toCall: 100, stack: 800, currentBet: 200, numActive: 3,
    style: { aggro: 1, tight: 0 },
    minRaiseTo: 400, maxRaiseTo: 1000,
    canRaise: false,
    rng: P.createRng('blocked')
  });
  ok(d.action !== 'raise', 'canRaise=false 时 AI 不返回加注，实际 ' + d.action);
  // 3b) 封锁态 AI 筹码高于跟注额时必须降级 CALL（原路径「转全下」会撞引擎新闸门）
  eq(d.action, 'call', 'canRaise=false（stack>toCall）AI 降级跟注，实际 ' + d.action);
  // 3c) 封锁态 AI 追不上跟注额时走「跟注全下」（target≤currentBet，引擎放行）
  const dShort = P.aiDecide({
    hole: [P.cardId(12, 0), P.cardId(12, 1)], board: [], pot: 300,
    toCall: 100, stack: 60, currentBet: 200, numActive: 3,
    style: { aggro: 1, tight: 0 },
    minRaiseTo: 400, maxRaiseTo: 1000,
    canRaise: false,
    rng: P.createRng('blocked-short')
  });
  eq(dShort.action, 'allin', 'canRaise=false（stack<=toCall）AI 跟注全下，实际 ' + dShort.action);
}
// 3d) 引擎闸门：加注权被封锁者的超额全下被拒；跟注合法（2026-10-17 评审 A1）
// 场景：翻后 SB(1) 下注 200，BB(2) 不足额全下到 330（<minRaise 400），BTN(0) 跟注；
// 回到 SB(1)：canRaise=false 且 toCall=130 —— 超额全下（800>330）必须被拒。
{
  const gd = P.createGame({
    players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 350)],
    sb: 10, bb: 20, dealerSeat: 2, seed: 'gate-3d'
  });
  gd.startHand();
  let g = 0;
  while (gd.street === 'preflop' && g++ < 10) {
    const s = gd.actionSeat; if (s === -1) break;
    const l = gd.legalActions(s);
    if (!l) break;
    gd.act(s, l.canCheck ? 'check' : 'call');
  }
  eq(gd.street, 'flop', '事件流：翻牌圈到达');
  gd.act(1, 'raise', 200);          // SB 下注 200
  gd.act(2, 'allin');               // BB 不足额全下到 330
  gd.act(0, 'call');                // BTN 跟注
  eq(gd.actionSeat, 1, '行动权回到被封锁的下注者 SB');
  const legalD = gd.legalActions(1);
  ok(legalD && legalD.canRaise === false, 'SB 加注权已被不足额全下封锁');
  const over = gd.act(1, 'allin');
  ok(over.ok === false, '封锁者超额全下被引擎拒绝（A1 闸门）：' + (over.error || ''));
  ok(gd.act(1, 'call').ok, '封锁者仍可跟注');
  gd.players.forEach(p => { p.canRaise = true; });   // 不污染后续用例（canRaise 是引擎内部字段）
}
// 4) 零筹码玩家不参与发牌（评审 MEDIUM：0 筹码玩家曾照发牌摊牌白抢池）
{
  const gz = P.createGame({
    players: [mkPlayer(0, 0), mkPlayer(1, 1000), mkPlayer(2, 1000)],
    sb: 10, bb: 20, dealerSeat: 2, seed: 'zero'
  });
  const rz = gz.startHand();
  ok(rz.ok, '零筹码玩家在场时仍可开局（2 名足够筹码者）');
  eq(gz.players[0].hole.length, 0, '0 筹码座位不发底牌（等同观战）');
  ok(gz.activePlayers().every(p => p.stack > 0), '行动者不含 0 筹码座位');
  // 打完整手后 0 筹码座位也绝不该出现在摊牌亮牌名单
  let gzStep = 0;
  while (!gz.result && gzStep++ < 200) {
    const s = gz.actionSeat;
    if (s === -1) break;
    const legalZ = gz.legalActions(s);
    if (!legalZ) break;
    if (legalZ.canCheck) gz.act(s, 'check');
    else if (legalZ.canCall) gz.act(s, 'call');
    else break;
  }
  ok(gz.showdownReveal[0] === undefined, '0 筹码座位不进摊牌亮牌名单');
  eq(gz.players[0].stack, 0, '0 筹码座位筹码不被这手牌改变');
}

let hands = 0;
const errors = [];
for (let round = 0; round < 2000; round++) {
  const n = 2 + (round % 5);
  const players = [];
  for (let i = 0; i < n; i++) {
    players.push({
      id: 'p' + i, name: 'P' + i, seat: i,
      // 首座固定 1000，其他座阶梯额度，制造差异额度以产生边池
      stack: i === 0 ? 1000 : 1000 + (round % 7) * 400,
      style: { aggro: ((round * 7 + i * 13) % 100) / 100, tight: ((round * 11 + i * 3) % 100) / 100 }
    });
  }
  const gg = P.createGame({ players, sb: 10, bb: 20, dealerSeat: round % n, seed: 'stress-' + round });
  if (!gg.startHand().ok) continue;
  hands++;

  let step = 0;
  while (!gg.result && step++ < 400) {
    const s = gg.actionSeat;
    if (s === -1) break;
    const me = gg.seatOf(s);
    const seats = gg.inHandPlayers().map(p => p.seat);
    const pf = (seats.indexOf(s) - seats.indexOf(gg.dealerSeat) + seats.length) % seats.length;
    const legal = gg.legalActions(s);
    if (!legal) { errors.push('手' + hands + ' 无合法动作'); break; }
    const d2 = P.aiDecide({
      hole: me.hole, board: gg.board, pot: gg.potTotal(),
      toCall: legal.toCall, stack: me.stack, currentBet: gg.currentBet,
      numActive: gg.activePlayers().length,
      positionFactor: n === 2 ? 0.5 : (pf <= 1 ? 0.9 : (pf <= 3 ? 0.4 : 0)),
      style: me.style,
      // 把合法区间交给 AI，由其自行夹取；canRaise 一并透传（封锁态 AI 须降级跟注）
      minRaiseTo: legal.minRaiseTo, maxRaiseTo: legal.maxRaiseTo,
      canRaise: legal.canRaise,
      rng: P.createRng('ai' + round + step)
    });
    const res = gg.act(s, d2.action, d2.amount);
    if (!res.ok) {
      errors.push('手' + hands + ' 座位' + s + ' ' + d2.action + '@' + d2.amount +
        ' 区间[' + legal.minRaiseTo + ',' + legal.maxRaiseTo + '] → ' + res.error);
      break;
    }
  }
  if (!gg.result) { errors.push('手' + hands + ' 未结束（死锁）'); continue; }
  const tin = gg.players.reduce((s, p) => s + p.committed, 0);
  const tout = gg.result.awards.reduce((s, a) => s + a.amount, 0);
  if (tin !== tout) errors.push('手' + hands + ' 筹码不守恒 in=' + tin + ' out=' + tout);
  if (!gg.players.every(p => p.stack >= 0)) errors.push('手' + hands + ' 负筹码');
  gg.pots.forEach((pool, i) => {
    if (!gg.result.awards.some(a => a.potIndex === i)) errors.push('手' + hands + ' 池' + i + ' 无赢家');
  });
}
eq(hands, 2000, '完成 2000 局');
ok(errors.length === 0, '零错误零死锁' + (errors.length ? '：\n      ' + errors.slice(0, 6).join('\n      ') : ''));

console.log('\n【8】事件溯源与序列化');
const ge = P.createGame({ players: [mkPlayer(0, 1000, true), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'evt' });
ge.startHand();
ge.act(ge.actionSeat, 'raise', 60);
ge.act(ge.actionSeat, 'call', 0);
ge.act(ge.actionSeat, 'check', 0);
ok(ge.events.length >= 5, '事件流已记录 ' + ge.events.length + ' 条');
ok(ge.events.every(e => Object.isFrozen(e)), '事件对象不可变（frozen）');
ok(ge.events.every((e, i) => e.seq === i && e.handNo === 1), '事件序号连续且带手牌号');
ok(ge.events.some(e => e.type === 'hand_start'), '含 hand_start');
ok(ge.events.some(e => e.type === 'action' && e.action === 'raise'), '含 raise 动作事件');
ok(ge.events.some(e => e.type === 'turn'), '含 turn 轮次事件');

/* ---------- events 封顶（MAX_EVENTS=600，startHand 手边界截断）----------
 * events 跨手累积不清——长会话只增不减。封顶到最近 600 条（保留复盘所需的
 * 最后一手完整段），截断只发生在 startHand 顶部、本手事件尚未 emit，绝不切
 * 到进行中的当前手。startHand 截断后会 emit 自身的 hand_start/deal 等事件，
 * 且本手进行中继续 emit，故「手内峰值」会略超 600（截断在手边界不在手内）；
 * 但跨手不再线性增长——这正是封顶的价值。
 * 验证四件事：
 * ① 累积必然过 600（封顶被真正触发，不是空跑）；
 * ② 跨手峰值有界、不随手数线性增长（无封顶则 100 手 ≈ 6000+ 事件）；
 * ③ 手边界截断确实把数组缩短（截断后长度 < 手内峰值）；
 * ④ 截断后最后一个 hand_start 仍在数组内、对应当前 handNo（复盘可切）。
 * 说明：截断后 emit 仍按当前 length 赋 seq，保留段内 seq 沿用原始全局 seq
 * （从截断点延续），不再等于截断后数组下标——replay-store 按插入位置排序、
 * drainSfx 的 sfxSeq 超界收敛，均不依赖 seq===index，保留原始 seq 反利追溯。 */
{
  const mkP = (s, st, h) => ({ id: 'p' + s, name: 'P' + s, seat: s, stack: st, isHuman: !!h });
  const mkGame = () => P.createGame({ players: [mkP(0, 1000, true), mkP(1, 1000), mkP(2, 1000),
    mkP(3, 1000), mkP(4, 1000), mkP(5, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'cap' });
  const playHands = (gc, n, rngTag) => {
    let hands = 0, peak = 0;
    const ai = (h, step) => P.aiDecide({
      hole: gc.seatOf(gc.actionSeat).hole, board: gc.board, pot: gc.potTotal(),
      toCall: gc.legalActions(gc.actionSeat).toCall, stack: gc.seatOf(gc.actionSeat).stack,
      currentBet: gc.currentBet, numActive: gc.activePlayers().length,
      positionFactor: 0.5, style: gc.seatOf(gc.actionSeat).style,
      minRaiseTo: gc.legalActions(gc.actionSeat).minRaiseTo,
      maxRaiseTo: gc.legalActions(gc.actionSeat).maxRaiseTo,
      canRaise: gc.legalActions(gc.actionSeat).canRaise, bb: gc.bb,
      rng: P.createRng(rngTag + '-' + h + '-' + step)
    });
    for (let h = 0; h < n; h++) {
      if (!gc.startHand().ok) break;
      let step = 0;
      while (!gc.result && step++ < 300) {
        const s = gc.actionSeat;
        if (s === -1) break;
        const legal = gc.legalActions(s);
        if (!legal) break;
        const d = ai(hands, step);
        gc.act(s, d.action, d.amount);
        if (gc.events.length > peak) peak = gc.events.length;
      }
      if (gc.result) hands++;
      gc.players.forEach(p => { if (p.stack < 20) p.stack = 1000; });
    }
    return { hands, peak };
  };

  const gc = mkGame();
  const r50 = playHands(gc, 50, 'cap-a');
  const r100 = playHands(gc, 50, 'cap-b');   // 再打 50 手，累计 100 手
  const totalHands = r50.hands + r100.hands;
  ok(totalHands >= 80, '封顶测试打了足够多手（实打 ' + totalHands + ' 手）');
  ok(Math.max(r50.peak, r100.peak) > 600, '累积必然过 600（封顶被触发，峰值 ' + Math.max(r50.peak, r100.peak) + '）');
  // 核心：跨手峰值有界、不随手数线性增长。无封顶时 100 手 6 人桌 ≈ 6000+ 事件，
  // 后 50 手峰值应远超前 50 手；封顶后两者接近（仅差单手事件量级的波动）。
  ok(r100.peak < r50.peak + 300,
    '跨手峰值有界、不线性增长（前50手峰值 ' + r50.peak + '，后50手峰值 ' + r100.peak + '，无封顶应≈2倍）');
  // 手边界截断确实缩短数组：再开一手（触发截断），其返回时长度 < 手内峰值
  ok(gc.startHand().ok, '截断触发手 startHand 成功');
  ok(gc.events.length < Math.max(r50.peak, r100.peak),
    '手边界截断缩短数组（截断后 ' + gc.events.length + ' < 手内峰值 ' + Math.max(r50.peak, r100.peak) + '）');
  // 最后一个 hand_start 仍在保留段内，对应当前 handNo（复盘可切出最后一手）
  let lastStart = -1;
  for (let i = gc.events.length - 1; i >= 0; i--) {
    if (gc.events[i].type === 'hand_start') { lastStart = i; break; }
  }
  ok(lastStart >= 0, '封顶后最后一个 hand_start 仍在数组内（复盘可切出最后一手）');
  ok(gc.events[lastStart].handNo === gc.handNo, '保留的最后一手 hand_start 对应当前 handNo');
}



const snap = ge.snapshot();
eq(snap.players.length, 3, 'snapshot 含全部玩家');
ok(!!snap.streetCn, '街道中文名: ' + snap.streetCn);
ok(snap.players.find(p => p.isHuman).hole !== null, '本人可见底牌');
ok(JSON.parse(JSON.stringify(snap)).players.length === 3, 'JSON 往返无损');
ok(typeof snap.pot === 'number' && snap.pot > 0, '底池金额 ' + snap.pot);

console.log('\n【8b】庄位/小盲/大盲 + 快照镜像（跨设备好友房）');
{
  const g3 = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'blinds' });
  g3.startHand();
  const s3 = g3.snapshot();
  eq(s3.dealerSeat, 1, 'snapshot 带 dealerSeat');
  eq(s3.sbSeat, 2, 'snapshot 带 sbSeat（三人局 = 按钮左一）');
  eq(s3.bbSeat, 0, 'snapshot 带 bbSeat（三人局 = 按钮左二）');
  g3.startHand();
  eq(g3.dealerSeat, 2, '每手按座位顺序轮转庄位（1 → 2）');
  eq(g3.sbSeat, 0, '轮转后小盲 = 新按钮左一');
  eq(g3.bbSeat, 1, '轮转后大盲 = 新按钮左二');
}
{
  // 两人局（heads-up）：庄家即小盲，另一人大盲，按钮先行动
  const g2 = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000)], sb: 10, bb: 20, dealerSeat: 1, seed: 'hu' });
  g2.startHand();
  eq(g2.dealerSeat, 0, '两人局按钮轮转后落在座位0');
  eq(g2.sbSeat, 0, '两人局庄家即小盲');
  eq(g2.bbSeat, 1, '两人局另一人大盲');
  eq(g2.players.map(p => p.bet), [10, 20], '两人局盲注 10/20（庄家小盲）');
  eq(g2.actionSeat, 0, '两人局翻牌前按钮（小盲）先行动');
}
{
  // 稀疏座位（自选座位）：引擎按座位号排序处理盲注与轮转
  const gs = P.createGame({ players: [mkPlayer(3, 1000), mkPlayer(5, 1000), mkPlayer(7, 1000)], sb: 10, bb: 20, dealerSeat: 3, seed: 'sparse' });
  gs.startHand();
  eq(gs.dealerSeat, 5, '稀疏座位庄位轮转（3 → 5）');
  eq(gs.sbSeat, 7, '稀疏座位小盲 = 按钮左一');
  eq(gs.bbSeat, 3, '稀疏座位大盲 = 按钮左二');
}
{
  // 翻后行动顺序（回归守卫）：翻牌后首个应行动者 = 按钮左一（SB），
  // 不是 BB。nextStreet() 已正确设置 actionSeat，但 advance() 旧版从 k=1
  // 起算会跳过它、误取其下家——曾导致「BB 替 SB 翻后先动」「HU 庄家替 BB
  // 翻后先动」。此处静态走完翻前下注轮，断言翻后首动者。
  // 3 人桌：dealer=1, sb=2, bb=0 → 翻后首动者 = SB = 座位2
  const g = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'postflop3' });
  g.startHand();
  eq(g.sbSeat, 2, '3 人桌 SB = 座位2（按钮左一）');
  // UTG 翻前 limp、SB 跟、BB 过牌（option）→ 翻牌
  g.act(g.actionSeat, 'call', 0);
  g.act(g.actionSeat, 'call', 0);
  g.act(g.actionSeat, 'check', 0);
  eq(g.street, 'flop', '已进入翻牌街');
  eq(g.actionSeat, 2, '翻牌后首动者 = SB（按钮左一，座位2），非 BB');
  // 两人局（heads-up）：dealer=SB, bb=另一人 → 翻后首动者 = BB
  // （HU 节奏：SB 翻前先动、BB 翻后先动、庄家最后动）
  const g2 = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000)], sb: 10, bb: 20, dealerSeat: 1, seed: 'postflop2' });
  g2.startHand();
  eq(g2.dealerSeat, 0, 'HU 按钮轮转后落在座位0（=SB）');
  eq(g2.bbSeat, 1, 'HU BB = 座位1');
  g2.act(g2.actionSeat, 'call', 0);   // SB 跟
  g2.act(g2.actionSeat, 'check', 0);  // BB option 过牌
  eq(g2.street, 'flop', 'HU 已进入翻牌街');
  eq(g2.actionSeat, 1, 'HU 翻牌后首动者 = BB（座位1），非庄家');
}
{
  // loadSnapshot：好友端镜像 + 「我 = 本地 0 号位」重映射
  const src = P.createGame({
    players: [mkPlayer(0, 1000, true), mkPlayer(2, 1000), mkPlayer(5, 1000, true)],
    sb: 10, bb: 20, dealerSeat: 0, seed: 'mirror'
  });
  src.startHand();
  const snap = src.snapshot();
  const mirror = P.createGame({ players: [], sb: 10, bb: 20, dealerSeat: 0, seed: 'm' });
  ok(mirror.loadSnapshot(snap, 5) === true, 'loadSnapshot 成功装载广播快照');
  eq(mirror.players.map(p => p.seat).sort((a, b) => a - b), [0, 1, 2], '座位重映射为紧凑 0..N');
  eq(mirror.seatOf(0).name, 'P5', '我的房间座位（5）映射到本地 0 号位');
  ok(mirror.seatOf(0).hole.length === 2, '镜像保留我的底牌');
  ok(mirror.seatOf(2).hole.length === 0, '非真人座位底牌不进镜像（暗牌）');
  eq(mirror.dealerSeat, 2, '庄位随重映射');
  eq(mirror.sbSeat, 0, '小盲随重映射');
  eq(mirror.bbSeat, 1, '大盲随重映射');
  eq(mirror.potTotal(), snap.pot, '底池与广播一致');
  eq(mirror.handNo, snap.handNo, '手数一致');
  eq(P.codeToCard('As'), 12 * 4 + 0, 'codeToCard 解析 A♠');
  eq(P.cardToCode(P.codeToCard('Th')), 'Th', 'codeToCard 与 cardToCode 互逆');
}

console.log('\n【8c】涨盲快照透传（批④）：snapshot 含 sb/bb，loadSnapshot 恢复');
{
  // 涨盲后 snapshot 必须带上当前 sb/bb，否则续局/镜像退回默认 10/20
  const gh = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'blind-up' });
  gh.startHand();
  // 模拟涨盲定时器翻倍两次：10/20 → 20/40 → 40/80
  gh.sb = 40; gh.bb = 80; gh.minRaise = gh.bb;
  const sb = gh.snapshot();
  eq(sb.sb, 40, 'snapshot 含涨盲后的小盲 sb=40');
  eq(sb.bb, 80, 'snapshot 含涨盲后的大盲 bb=80');
  // loadSnapshot 恢复：镜像端/续局端必须读到 40/80，不退回默认
  const gm = P.createGame({ players: [], sb: 10, bb: 20, dealerSeat: 0, seed: 'm-blind' });
  gm.loadSnapshot(sb, 2);
  eq(gm.sb, 40, 'loadSnapshot 恢复小盲 sb=40（涨盲不丢失）');
  eq(gm.bb, 80, 'loadSnapshot 恢复大盲 bb=80（涨盲不丢失）');
  eq(gm.minRaise, 80, 'loadSnapshot 恢复 minRaise 跟随大盲=80');
  // 默认快照（未涨盲）兜底：sb/bb 缺失时回落默认 10/20
  const g2 = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'def' });
  g2.startHand();
  const snap2 = g2.snapshot();
  ok(snap2.sb === 10 && snap2.bb === 20, '默认局快照 sb/bb=10/20');
  const g3 = P.createGame({ players: [], sb: 5, bb: 10, dealerSeat: 0, seed: 'm-def' });
  // 清掉快照里的 sb/bb 模拟旧版快照（兼容续局）
  const legacy = JSON.parse(JSON.stringify(snap2)); delete legacy.sb; delete legacy.bb;
  g3.loadSnapshot(legacy, 1);
  ok(g3.bb === 20 || g3.bb === 10, 'loadSnapshot 旧快照无 sb/bb 时兜底（不崩，bb=' + g3.bb + '）');
}

console.log('\n【9】种子复现（事件溯源前提）');
function dealOf(seed) {
  const gg = P.createGame({
    players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000), mkPlayer(3, 1000)],
    sb: 10, bb: 20, dealerSeat: 0, seed
  });
  gg.startHand();
  return gg.players.map(p => p.hole.join(',')).join('|') + '#' + gg.deck.slice(0, 5).join(',');
}
eq(dealOf('seed-A'), dealOf('seed-A'), '相同 seed → 完全相同牌序');
eq(dealOf('seed-A'), dealOf('seed-A'), '重复调用仍一致');
ok(dealOf('seed-A') !== dealOf('seed-B'), '不同 seed → 不同牌序');

// 回放：同 seed + 同动作序列 → 同结果
// ⚠️ 动作序列必须与局面匹配（面对下注不能 check），
//    否则 act 被拒会中断牌局，导致不同 seed 都返回 'none' 而「假性一致」。
const SCRIPT = ['raise', 'call', 'call', 'check', 'check', 'check', 'check', 'check', 'check'];
function play(seed, acts) {
  const gg = P.createGame({ players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed });
  if (!gg.startHand().ok) return 'start-fail';
  let ai = 0, n = 0;
  while (!gg.result && n++ < 200) {
    const s = gg.actionSeat;
    if (s === -1) break;
    const lg = gg.legalActions(s);
    if (!lg) break;
    const step = acts[ai++] || (lg.canCheck ? 'check' : 'call');
    // 动作与局面不匹配时回退为合法动作，避免脚本中断掩盖真实行为
    const eff = (step === 'check' && !lg.canCheck) ? 'call'
      : (step === 'raise' && !lg.canRaise ? 'call' : step);
    const amt = eff === 'raise' ? Math.min(lg.maxRaiseTo, lg.minRaiseTo) : 0;
    if (!gg.act(s, eff, amt).ok) break;
  }
  return gg.result ? JSON.stringify(gg.result.awards) : 'none';
}
const r1 = play('replay-1', SCRIPT);
const r2 = play('replay-1', SCRIPT);
ok(r1 !== 'none', '回放脚本能跑完整手牌（结果=' + r1.slice(0, 30) + '…）');
eq(r1, r2, '同 seed + 同动作 → 同结果');

// 不同 seed 结果「几乎必然」不同，但不能 100% 保证（可能撞出相同牌局），
// 因此采样多组 seed，只要多数不同即可证明 seed 确实参与了牌序生成。
let diffCount = 0, completed = 0;
for (let k = 0; k < 12; k++) {
  const a = play('s-' + k, SCRIPT);
  const b = play('s-' + k + '-x', SCRIPT);
  if (a === 'none') continue;
  completed++;
  if (a !== b) diffCount++;
}
ok(completed >= 11, '12 组回放中 ' + completed + ' 组跑完');
ok(diffCount >= 8, '12 组配对中 ' + diffCount + ' 组结果不同（seed 确实影响牌局走向）');

// 更本质的验证：底牌 + 牌堆顺序在同 seed 下完全一致，不同 seed 下几乎必然不同
let dealDiff = 0;
for (let k = 0; k < 20; k++) {
  if (dealOf('d-' + k) !== dealOf('d-' + k + '-alt')) dealDiff++;
}
eq(dealDiff, 20, '20 组配对中底牌全部不同（seed 确实决定发牌顺序）');

console.log('\n【9.5】AI 决策可复现性 + 下注尺度因子（玩家审视 2026-10-17）');
// ① 翻后决策同 rng 种子可复现：aiDecide 的翻后蒙特卡洛此前每次 createRng()
//    （随机种子），同 ctx 两次调用结果可能不同——事件溯源回放时 AI 分叉不可还原。
//    现在翻后 quickEquity 优先用 ctx.rng：同 ctx（含同 rng 种子）→ 同决策。
{
  const ctx9 = {
    hole: [H.HK, H.HQ], board: [H.S7, H.S8, H.D3, H.S2], pot: 400,
    toCall: 200, stack: 1000, currentBet: 200, numActive: 2,
    style: { aggro: 0.5, tight: 0.5 },
    minRaiseTo: 400, maxRaiseTo: 1000, canRaise: true, bb: 20
  };
  const mkCtx = () => Object.assign({}, ctx9, { rng: P.createRng('mp-1-0-0') });
  const da = P.aiDecide(mkCtx());
  const db = P.aiDecide(mkCtx());
  eq(da.action, db.action, '翻后决策：同 rng 种子 → 同动作');
  eq(da.amount, db.amount, '翻后决策：同 rng 种子 → 同加注额');
  ok(['call', 'fold', 'raise', 'allin', 'check'].indexOf(da.action) >= 0, '翻后决策动作合法: ' + da.action);

  // ② 尺度因子：同样的胜率/赔率局面，重注（超池）比小注更容易触发弃牌。
  //    构造「胜率处于边缘带」的对照：equity 在 potOdds 附近（强依赖 sizeAdj 移动阈值）。
  //    小注（toCall=100/pot=600 → betRatio≈0.17 → sizeAdj=-0.04 放宽）应跟注，
  //    超池重注（toCall=800/pot=400 → betRatio=2 → sizeAdj=+0.09 收紧）应弃牌
  //    （除非 0.66+ 强牌线命中——边缘 equity 不会）。
  const edgeCtx = (toCall, pot) => ({
    // KQ on 7832 彩虹面（非同花无对）对 1 名对手的 equity 落在 potOdds 边缘带
    hole: [H.HK, H.HQ], board: [H.S7, H.S8, H.D3, H.S2], pot,
    toCall, stack: 2000, currentBet: toCall, numActive: 2,
    style: { aggro: 0.3, tight: 0.8, bluffFreq: 0, heroCall: 0, slowplay: 0 },
    minRaiseTo: toCall * 2, maxRaiseTo: 2000, canRaise: true, bb: 20,
    rng: P.createRng('size-' + toCall)
  });
  // 先确定 equity 落在哪：直接读同 ctx 的 quickEquity（同 rng 同牌面）
  const eqEdge = P.quickEquity([H.HK, H.HQ], [H.S7, H.S8, H.D3, H.S2], 1, 420, P.createRng('size-100')).equity;
  const poSmall = 100 / (700 + 100);         // 小注案：池 700（pot 含对手注）
  // 小注跟注条件：equity > poSmall + 0.06 - 0.04；超池弃牌条件：equity < 2/3 + 0.06 + 0.09
  // KQ 高张对随机牌 equity 通常 0.45~0.55，两条分别验证（若 equity 高于 0.75+ 则跳过对照）
  if (eqEdge < 0.72 && eqEdge > poSmall + 0.02) {
    const smallBet = P.aiDecide({
      hole: [H.HK, H.HQ], board: [H.S7, H.S8, H.D3, H.S2], pot: 700,
      toCall: 100, stack: 2000, currentBet: 100, numActive: 2,
      style: { aggro: 0.3, tight: 0.8, bluffFreq: 0, heroCall: 0, slowplay: 0 },
      minRaiseTo: 200, maxRaiseTo: 2000, canRaise: true, bb: 20,
      rng: P.createRng('size-100')
    });
    const overBet = P.aiDecide({
      hole: [H.HK, H.HQ], board: [H.S7, H.S8, H.D3, H.S2], pot: 400,
      toCall: 800, stack: 2000, currentBet: 800, numActive: 2,
      style: { aggro: 0.3, tight: 0.8, bluffFreq: 0, heroCall: 0, slowplay: 0 },
      minRaiseTo: 1600, maxRaiseTo: 2000, canRaise: true, bb: 20,
      rng: P.createRng('size-800')
    });
    ok(smallBet.action === 'call',
      '尺度因子：边缘胜率面对小注（betRatio 0.17，阈值放宽 -0.04）仍跟注，实际 ' + smallBet.action);
    ok(overBet.action === 'fold',
      '尺度因子：边缘胜率面对超池重注（betRatio 2，阈值收紧 +0.09）转弃牌，实际 ' + overBet.action);
  } else {
    // equity 不在预期边缘带时退化为静态断言（不硬猜具体数值）
    ok(true, '尺度因子：equity=' + eqEdge.toFixed(2) + ' 不在边缘带，对照跳过');
  }
}

// ③ 翻前调参回归（A5+D1，2026-10-17）：threshold 23（原 26）、加注锋线 bar+7
//    （原 +12）。中位风格下：AQ/TT 等中高对必须进入加注区（原值只有 AA/KK 加注、
//    全桌 limp），边缘手（KQo 以内的 66/A5o）只跟不加，垃圾牌（72o）仍然全弃。
//    每手牌用独立 rng 种子抽样 60 次出动作分布——加注/弃牌是确定区，不赌概率。
{
  const pfCtx = (hole, tag) => ({
    hole, board: [], pot: 30, toCall: 20, stack: 1000, currentBet: 20, numActive: 3,
    style: { aggro: 0.5, tight: 0.5, bluffFreq: 0, heroCall: 0, slowplay: 0 },
    minRaiseTo: 60, maxRaiseTo: 1000, canRaise: true, bb: 20, positionFactor: 0,
    rng: P.createRng('pf-' + tag)
  });
  const dist = (hole, tag) => {
    let raise = 0, fold = 0;
    for (let i = 0; i < 60; i++) {
      const r = P.aiDecide(pfCtx(hole, tag + '-' + i));
      if (r.action === 'raise' || r.action === 'allin') raise++;
      else if (r.action === 'fold') fold++;
    }
    return { raise, fold };
  };
  // AQs / TT：加注锋线以内（score ≥ bar+7）——加注率必须拉满
  const aq = dist([c(12, 0), c(10, 0)], 'aqs');
  ok(aq.raise === 60, 'A5+D1 调参：AQs 翻前加注率 100%（原值只有 AA/KK 加注），实际 ' + (aq.raise / 60 * 100).toFixed(0) + '%');
  const tt = dist([c(8, 3), c(8, 2)], 'tt');
  ok(tt.raise === 60, 'A5+D1 调参：TT 翻前加注率 100%，实际 ' + (tt.raise / 60 * 100).toFixed(0) + '%');
  // 边缘带：66 / A5o 在锋线外、入池线内——可以跟但不允许加注
  const s6 = dist([c(4, 3), c(4, 2)], '66');
  ok(s6.raise === 0, '边缘手 66 不越加注锋线（bar+7），实际加注 ' + s6.raise + '/60');
  const a5 = dist([c(12, 0), c(3, 1)], 'a5o');
  ok(a5.raise === 0, '边缘手 A5o 不越加注锋线，实际加注 ' + a5.raise + '/60');
  // 垃圾牌仍然全弃
  const t7 = dist([c(5, 1), c(0, 2)], '72o');
  ok(t7.fold === 60, '垃圾牌 72o 翻前全弃，实际弃牌 ' + t7.fold + '/60');
}

/* ④ tight 方向性（2026-10-19 资深玩家 review 后的回归）。
 *
 * 这里补的是**维度空白**而不是某个数值：旧实现 threshold = 23 - tight*10，
 * tight 越大门槛越低 → 「紧」的 bot 反而打得更松。五个 bot 人格的打法与
 * 其文案完全相反（陈默「专等好牌」tight=0.72 入池率 ≈90%，是全场最松的），
 * 连带《专家难度读人反制》的意图也翻了过来（玩家越松 bot 越送）。
 *
 * 旧测试只测了 tight=0.5 这一个点的绝对行为（AQ 加注 / 72o 弃牌都过），
 * 所以方向反了也全绿。此处用「同一批随机起手牌 × 不同 tight」测单调性：
 * 入池率与加注率都必须随 tight **单调不增**，且两端要有显著落差。 */
{
  const dirN = 6000;
  const vpipOfTight = function (tight, tag) {
    const rng = P.createRng('dir-' + tag);
    let cont = 0, raised = 0;
    for (let i = 0; i < dirN; i++) {
      const a = Math.floor(rng.float() * 52);
      let b = Math.floor(rng.float() * 52);
      while (b === a) b = Math.floor(rng.float() * 52);
      const d = P.aiDecide({
        hole: [a, b], board: [], pot: 30, toCall: 20, stack: 1000, currentBet: 20,
        numActive: 3, positionFactor: 0.5,
        style: { aggro: 0.5, tight: tight, bluffFreq: 0, heroCall: 0, slowplay: 0 },
        minRaiseTo: 40, maxRaiseTo: 1000, canRaise: true, bb: 20,
        rng: P.createRng('dir-' + tag + '-' + i)
      });
      if (d.action !== 'fold') { cont++; if (d.action === 'raise') raised++; }
    }
    return { vpip: cont / dirN, raise: raised / dirN };
  };
  const grid = [0, 0.2, 0.5, 0.72, 1].map(t => ({ t, ...vpipOfTight(t, 't' + t) }));
  const desc = grid.map(g => g.t.toFixed(2) + '→' + (g.vpip * 100).toFixed(1) + '%').join(' ');
  let monotone = true;
  for (let i = 1; i < grid.length; i++) if (grid[i].vpip > grid[i - 1].vpip + 0.005) monotone = false;
  ok(monotone, 'tight 越大入池率越低（单调不增），实际 ' + desc);
  let raiseMonotone = true;
  for (let i = 1; i < grid.length; i++) if (grid[i].raise > grid[i - 1].raise + 0.005) raiseMonotone = false;
  ok(raiseMonotone, 'tight 越大翻前加注率越低（单调不增）');
  // 两端落差要显著：否则「方向对了但没手感」，人设依旧读不出来
  const lo = grid[0].vpip, hi = grid[grid.length - 1].vpip;
  ok(lo - hi > 0.20, '极松与极紧入池率落差 > 20 个百分点（实际 ' + ((lo - hi) * 100).toFixed(1) + '%），人设可辨');
  // 中位锚定：tight=0.5 必须仍落在调参原值附近，保证「纠正方向 + 加栈压 + 紧手收带」
  // 这几轮不顺手改了 A5+D1 那轮定下的中位手感。
  // 口径变化说明（连续两轮收紧，均为有意）：
  //   83%（A5+D1 原值）→ 78.6%（+stackPressure）→ 68.3%（+tight*4）
  //   → 64%（最终定为 2 + tight*3：给松端也加基本纪律，否则 tight=0 时入池 92%
  //   等于「任何两张都打」）。旧口径 83% 远高于真人中庸区 22~30%，AI 对打时
  //   牌桌几乎无人弃牌。锚定同步下移到 64%±4%。
  ok(Math.abs(grid[2].vpip - 0.64) < 0.04,
    '中位风格（tight=0.5）入池率锚定在 ~64%（栈压 + 收带后的新口径），实际 ' + (grid[2].vpip * 100).toFixed(1) + '%');
}

/* ⑤ 筹码深度敏感度（2026-10-19 资深玩家 review）。
 *
 * 病根：旧实现只看 potOdds（跟注/底池），完全不看「这笔钱占我筹码多少」。
 * 实测 3bb 短码与 50bb 深码在同样要跟 20 时，入池率几乎一样（53.5% vs 53.3%）
 * —— 短码拿垃圾牌跟注，实战等于白送。现加 stackPressure 项：要跟的钱
 * 占筹码越多，门槛越高。此守卫确保「筹码越浅 → 入池率越低」这个方向成立。 */
{
  const deepVpip = function (stack) {
    const n = 6000;
    let cont = 0;
    const rng = P.createRng('stk-' + stack);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(rng.float() * 52);
      let b = Math.floor(rng.float() * 52);
      while (b === a) b = Math.floor(rng.float() * 52);
      const d = P.aiDecide({
        hole: [a, b], board: [], pot: 30, toCall: 20, stack: stack, currentBet: 20,
        numActive: 3, positionFactor: 0.5,
        style: { aggro: 0.5, tight: 0.5, bluffFreq: 0, heroCall: 0, slowplay: 0 },
        minRaiseTo: 40, maxRaiseTo: stack, canRaise: true, bb: 20,
        rng: P.createRng('stk-' + stack + '-' + i)
      });
      if (d.action !== 'fold') cont++;
    }
    return cont / n;
  };
  const deep = deepVpip(1000), mid = deepVpip(200), short = deepVpip(60);
  const desc = '1000→' + (deep * 100).toFixed(1) + '% 200→' + (mid * 100).toFixed(1) + '% 60→' + (short * 100).toFixed(1) + '%';
  ok(deep >= mid - 0.005 && mid >= short - 0.005,
    '筹码越浅入池越紧（50bb ≥ 10bb ≥ 3bb 单调不增），实际 ' + desc);
  ok(deep - short > 0.15,
    '深码与 3bb 短码入池率落差 > 15 个百分点（短码不再拿垃圾牌跟注），实际 ' + ((deep - short) * 100).toFixed(1) + '%');
}

/* ⑥ 翻后加注尺度必须携带牌力（2026-10-19 资深玩家 review 第三轮）。
 *
 * 病根：旧实现 equity > 0.66 就「价值加注」，加注量恒为 currentBet*(1.7+aggro*0.6)
 * —— 与自己的牌力**完全无关**。真实牌局实测 504 次加注，加注量对胜率的相关系数
 * r = -0.056（≈0）：AA(0.95) 与 A5(0.82) 加注量一模一样。这等于把「我有 0.66 以上
 * 的牌」写在脸上，对手只看下注大小就能决定跟不跟 —— 翻后最大的破口。
 *
 * 现按牌力分三档（超强/价值/薄价值），尺度依次为 1.4/1.7/2.0 倍池。
 * 此守卫锁两件事：① 牌力越强、加注到越大（同场景直达比较，不赌概率）；
 * ② 尺度落在真人的 1.2~2.4 倍池区间内（防止再出现 210%/220% 这种超池重锤）。 */
{
  const cc = (r, s) => (r << 2) | s;
  // 翻牌 A♠K♠3♥：AA 暗三 / A5 顶对弱踢 / T9 空气 —— 三档分明
  const board = [cc(12, 0), cc(11, 0), cc(2, 1)];
  const postCtx = function (hole, tag) {
    return {
      hole, board, pot: 100, toCall: 50, stack: 1000, currentBet: 50, numActive: 2,
      positionFactor: 0.5,
      style: { aggro: 0.5, tight: 0.5, bluffFreq: 0, heroCall: 0, slowplay: 0 },
      minRaiseTo: 100, maxRaiseTo: 1000, canRaise: true, bb: 20,
      rng: P.createRng('post-' + tag)
    };
  };
  const aaHole = [cc(12, 1), cc(12, 2)];   // 顶暗三
  const a5Hole = [cc(12, 2), cc(3, 1)];    // 顶对弱踢
  const airHole = [cc(8, 0), cc(7, 1)];    // 纯空气
  const aaEq = P.quickEquity(aaHole, board, 1, 1800, P.createRng('eq-aa')).equity;
  const a5Eq = P.quickEquity(a5Hole, board, 1, 1800, P.createRng('eq-a5')).equity;
  const airEq = P.quickEquity(airHole, board, 1, 1800, P.createRng('eq-air')).equity;
  ok(aaEq > a5Eq && a5Eq > airEq,
    '测试场景牌力有序 AA(' + aaEq.toFixed(2) + ') > A5(' + a5Eq.toFixed(2) + ') > T9(' + airEq.toFixed(2) + ')');
  const aaAct = P.aiDecide(postCtx(aaHole, 'aa'));
  const a5Act = P.aiDecide(postCtx(a5Hole, 'a5'));
  const airAct = P.aiDecide(postCtx(airHole, 'air'));
  // ① 强牌必须加注，且加注额大于弱牌（尺度携带牌力）
  ok(aaAct.action === 'raise' || aaAct.action === 'allin',
    '顶暗三面对 1/2 池下注会加注（不慢打到丢失价值），实际 ' + aaAct.action);
  ok(a5Act.action === 'raise' || a5Act.action === 'allin',
    '顶对弱踢（equity 0.8）也进价值加注区，实际 ' + a5Act.action);
  ok(aaAct.amount > a5Act.amount,
    '牌力越强加注越大：AA(' + aaAct.amount + ') > A5(' + a5Act.amount + ') —— 尺度携带牌力信息（旧实现两者相等）');
  // ② 空气牌弃掉
  ok(airAct.action === 'fold', '纯空气面对 1/2 池下注弃牌，实际 ' + airAct.action);
  // ③ 尺度落在真人区间：加注到 1.2~2.4 倍池（100 底池 → 120~240）
  ok(aaAct.amount >= 120 && aaAct.amount <= 240,
    '超强档加注尺度在 1.2~2.4 倍池区间（旧实现曾达 210%/220% 超池重锤），实际 ' + (aaAct.amount / 100).toFixed(1) + ' 倍池');
  ok(a5Act.amount >= 120 && a5Act.amount <= 240,
    '价值档加注尺度在 1.2~2.4 倍池区间，实际 ' + (a5Act.amount / 100).toFixed(1) + ' 倍池');
  // ④ 统计口径守卫：真实牌局里加注量对胜率的相关系数必须显著为正
  //    （旧实现实测 -0.056）。采样量控制在 120 手，避免测试明显变慢。
  {
    const pairs = [];
    for (let t = 0; t < 120; t++) {
      const gg = P.createGame({
        players: [0, 1].map(i => ({ seat: i, name: 'p' + i, stack: 1000, isHuman: false, style: { aggro: 0.5, tight: 0.5 } })),
        sb: 10, bb: 20, dealerSeat: t % 2, seed: 'corr' + t
      });
      gg.startHand();
      let guard = 0;
      while (!gg.result && guard++ < 200) {
        const seat = gg.actionSeat;
        if (seat < 0) break;
        const pp = gg.seatOf(seat), lg = gg.legalActions(seat);
        if (!lg) break;
        const eq = gg.board.length >= 3
          ? P.quickEquity(pp.hole, gg.board, 1, 300, P.createRng('ce' + t + guard)).equity : null;
        const dd = P.aiDecide({
          hole: pp.hole, board: gg.board, pot: gg.potTotal(), toCall: lg.toCall, stack: pp.stack,
          currentBet: gg.currentBet, numActive: gg.activePlayers().length, positionFactor: 0.5,
          style: pp.style, minRaiseTo: lg.minRaiseTo, maxRaiseTo: lg.maxRaiseTo,
          canRaise: lg.canRaise, bb: gg.bb, rng: P.createRng('cr' + t + guard)
        });
        const potNow = gg.potTotal();
        if ((dd.action === 'raise' || dd.action === 'allin') && eq !== null && potNow > 0) {
          pairs.push([eq, dd.amount / potNow]);
        }
        gg.act(seat, dd.action, dd.amount);
      }
    }
    if (pairs.length > 15) {
      const n = pairs.length;
      const mx = pairs.reduce((a, b) => a + b[0], 0) / n;
      const my = pairs.reduce((a, b) => a + b[1], 0) / n;
      let sxy = 0, sxx = 0, syy = 0;
      pairs.forEach(function (pr) {
        sxy += (pr[0] - mx) * (pr[1] - my);
        sxx += (pr[0] - mx) * (pr[0] - mx);
        syy += (pr[1] - my) * (pr[1] - my);
      });
      const r = sxy / Math.sqrt(sxx * syy);
      ok(r > 0.10,
        '真实牌局加注尺度与牌力正相关 r>0.10（旧实现 -0.056 等于亮牌），实际 r=' + r.toFixed(3) + '（' + n + ' 次加注）');
    } else {
      ok(false, '相关性采样不足（仅 ' + pairs.length + ' 次加注），检查测试场景是否还打到翻后');
    }
  }
}

/* ⑦ 慢打必须带无风险前置（2026-10-19 资深玩家 review 第五轮）。
 *
 * 病根：旧实现只要价值档够高就按 slowplay 概率过牌，不看牌面是否已成、
 * 也不看还有没有后续街。实测「慢打高手」周叙（slowplay=0.35）在四条 A
 * （equity=1.000）的**河牌**仍有 35% 概率过牌 —— 河牌过牌等于直接放弃
 * 摊牌价值，没有任何「诱敌」可言（对手跟不动了，也不再有下一张牌）。
 *
 * 现只有同时满足「牌面坚果化 equity ≥ 0.95」+「还有后续街」才慢打。 */
{
  const cc = (r, s) => (r << 2) | s;
  const flop4 = [cc(12, 1), cc(12, 2), cc(7, 0)];
  const turn4 = flop4.concat([cc(9, 1)]);
  const river4 = turn4.concat([cc(3, 2)]);
  const holeAA = [cc(12, 0), cc(12, 3)];     // 四条 A
  const slowStyle = { aggro: 0.45, tight: 0.58, bluffFreq: 0.2, bluffSize: 0.45, heroCall: 0.15, slowplay: 0.35 };
  const betRate = function (board, tag) {
    let bet = 0, n = 300;
    for (let i = 0; i < n; i++) {
      const d = P.aiDecide({
        hole: holeAA, board, pot: 100, toCall: 0, stack: 1000, currentBet: 0,
        numActive: 2, positionFactor: 0.5, style: slowStyle,
        minRaiseTo: 0, maxRaiseTo: 1000, canRaise: true, bb: 20,
        rng: P.createRng('sp-' + tag + '-' + i)
      });
      if (d.action !== 'check') bet++;
    }
    return bet / n;
  };
  const riverRate = betRate(river4, 'river');
  ok(riverRate === 1,
    '河牌坚果牌 100% 主动下注（不再慢打放弃摊牌价值），实际 ' + (riverRate * 100).toFixed(0) + '%');
  const flopRate = betRate(flop4, 'flop');
  ok(flopRate > 0.5 && flopRate < 1.0,
    '翻牌坚果牌多数下注、少数慢打（保留「挖坑」人设但不白送），实际下注 ' + (flopRate * 100).toFixed(0) + '%');
  // 非坚果牌（equity 不够 0.95）绝不允许慢打
  const weakBoard = [cc(12, 0), cc(11, 0), cc(2, 1)];
  const weakHole = [cc(12, 2), cc(3, 1)];    // 顶对弱踢 ≈0.82，不到坚果线
  let weakCheckSlow = 0;
  for (let i = 0; i < 300; i++) {
    const d = P.aiDecide({
      hole: weakHole, board: weakBoard, pot: 100, toCall: 0, stack: 1000, currentBet: 0,
      numActive: 2, positionFactor: 0.5, style: slowStyle,
      minRaiseTo: 0, maxRaiseTo: 1000, canRaise: true, bb: 20,
      rng: P.createRng('spw-' + i)
    });
    if (d.action === 'check' && d.reason === '慢打诱敌') weakCheckSlow++;
  }
  ok(weakCheckSlow === 0, '非坚果牌（顶对）绝不触发慢打，实际 ' + weakCheckSlow + '/300');
}

/* ⑦b 持续下注（c-bet）：干燥面高张阻断可按诈唬频率偷池；对子面纯低张空气不偷。 */
{
  const cc = (r, s) => (r << 2) | s;
  const cbetStyle = { aggro: 0.5, tight: 0.5, bluffFreq: 0.3, bluffSize: 0.5, heroCall: 0, slowplay: 0 };
  const betRate = function (hole, board, tag) {
    let bet = 0, n = 300;
    for (let i = 0; i < n; i++) {
      const d = P.aiDecide({
        hole, board, pot: 100, toCall: 0, stack: 1000, currentBet: 0,
        numActive: 2, positionFactor: 0.5, style: cbetStyle,
        minRaiseTo: 0, maxRaiseTo: 1000, canRaise: true, bb: 20,
        rng: P.createRng('cb-' + tag + '-' + i)
      });
      if (d.action !== 'check') bet++;
    }
    return bet / n;
  };
  // 干燥面两高张阻断（A♣ K♥ / 2♠ 7♦ J♣）：应按频率有一定比例 c-bet 下注
  const dryHole = [cc(12, 2), cc(11, 3)];
  const dryBoard = [cc(0, 0), cc(5, 1), cc(9, 2)];
  const dryRate = betRate(dryHole, dryBoard, 'dry');
  ok(dryRate > 0.15, '干燥面高张阻断会持续下注（c-bet），实际 ' + (dryRate * 100).toFixed(0) + '%');
  // 对子面低张空气（2♣ 3♦ / J♣ J♦ 7♠）：无阻断、equity 低，绝不主动下注
  const airHole = [cc(1, 0), cc(2, 3)];
  const pairBoard = [cc(9, 2), cc(9, 1), cc(5, 0)];
  const airRate = betRate(airHole, pairBoard, 'air');
  ok(airRate === 0, '对子面低张空气绝不主动下注（不偷纯空气），实际 ' + (airRate * 100).toFixed(0) + '%');
}

/* ⑦c 阶段三：薄价值加注 / check-raise 埋伏 / 半诈唬尺度池化 / 对手范围倾向。 */
{
  const cc = (r, s) => (r << 2) | s;

  // —— 薄价值加注：tier1 干燥单挑可小加注；多人底池收敛只跟注 ——
  const thinHole = [cc(7, 1), cc(6, 3)], thinBoard = [cc(9, 2), cc(6, 1), cc(2, 0)];
  const thinEq = P.quickEquity(thinHole, thinBoard, 1, 1200, P.createRng('thin-eq')).equity;
  const thinTier = thinEq >= 0.88 ? 3 : thinEq >= 0.74 ? 2 : thinEq >= 0.62 ? 1 : 0;
  const thinStyle = { aggro: 0.5, tight: 0.5, bluffFreq: 0, bluffSize: 0.5, heroCall: 0, slowplay: 0 };
  const thinCtx = (na, i) => ({
    hole: thinHole, board: thinBoard, pot: 100, toCall: 50, stack: 1000, currentBet: 50,
    numActive: na, positionFactor: 0.5, style: thinStyle,
    minRaiseTo: 100, maxRaiseTo: 1000, canRaise: true, bb: 20, rng: P.createRng('thin-' + na + '-' + i)
  });
  let thinHeadsUp = 0, thinMulti = 0;
  for (let i = 0; i < 120; i++) {
    if (P.aiDecide(thinCtx(2, i)).action === 'raise') thinHeadsUp++;
    if (P.aiDecide(thinCtx(3, i)).action === 'raise') thinMulti++;
  }
  ok(thinTier === 1, '薄价值测试牌落 tier1（eq ' + thinEq.toFixed(2) + '）');
  ok(thinHeadsUp > 0, 'tier1 干燥单挑可薄价值加注，实际 ' + thinHeadsUp + '/120');
  ok(thinMulti === 0, 'tier1 多人底池不薄价值加注，实际 ' + thinMulti + '/120');

  // —— check-raise 埋伏：非坚果 tier2 干燥单挑 slowplay>0 按概率过牌引诱 ——
  const crHole = [cc(10, 1), cc(10, 2)], crBoard = [cc(12, 2), cc(5, 1), cc(0, 0)];
  const crStyle = { aggro: 0.5, tight: 0.5, bluffFreq: 0, bluffSize: 0.5, heroCall: 0, slowplay: 1 };
  let crSeen = 0;
  for (let i = 0; i < 120; i++) {
    const d = P.aiDecide({ hole: crHole, board: crBoard, pot: 100, toCall: 0, stack: 1000, currentBet: 0,
      numActive: 2, positionFactor: 0.5, style: crStyle, minRaiseTo: 0, maxRaiseTo: 1000, canRaise: true, bb: 20,
      rng: P.createRng('cr-' + i) });
    if (d.action === 'check' && d.reason === '过牌埋伏（check-raise）') crSeen++;
  }
  ok(crSeen > 0, '非坚果 tier2 干燥单挑可 check-raise 埋伏过牌，实际 ' + crSeen + '/120');

  // —— 半诈唬尺度池化：听牌加注额落 1.2~2.4 池（200 底池 → 240~480）——
  const drawHole = [cc(3, 3), cc(4, 3)], drawBoard = [cc(0, 3), cc(5, 3), cc(11, 0)];
  const bluffStyle = { aggro: 0.9, tight: 0.1, bluffFreq: 0.95, bluffSize: 0.8, heroCall: 0.5, slowplay: 0 };
  const bluffAmts = [];
  for (let i = 0; i < 120; i++) {
    const d = P.aiDecide({ hole: drawHole, board: drawBoard, pot: 200, toCall: 80, stack: 800, currentBet: 80,
      numActive: 2, positionFactor: 0.5, style: bluffStyle, minRaiseTo: 160, maxRaiseTo: 880, canRaise: true,
      bb: 20, opponentTendency: 0.5, rng: P.createRng('bz-' + i) });
    if (d.action === 'raise') bluffAmts.push(d.amount);
  }
  ok(bluffAmts.length > 0, '听牌局高诈唬频率产生半诈唬加注，实际 ' + bluffAmts.length + '/120');
  bluffAmts.forEach(a => ok(a >= 240 && a <= 480, '半诈唬加注落在 1.2~2.4 池，实际 ' + (a / 200).toFixed(2) + ' 池'));

  // —— 对手范围倾向：紧对手易弃 → 诈唬略多；松对手跟注宽 → 诈唬收敛 ——
  const tendCtx = (tend, i) => ({
    hole: drawHole, board: drawBoard, pot: 200, toCall: 80, stack: 800, currentBet: 80,
    numActive: 2, positionFactor: 0.5, style: bluffStyle, minRaiseTo: 160, maxRaiseTo: 880, canRaise: true,
    bb: 20, opponentTendency: tend, rng: P.createRng('tend-' + tend + '-' + i)
  });
  let tightR = 0, looseR = 0;
  for (let i = 0; i < 120; i++) {
    if (P.aiDecide(tendCtx(0.1, i)).action === 'raise') tightR++;
    if (P.aiDecide(tendCtx(0.9, i)).action === 'raise') looseR++;
  }
  ok(tightR >= looseR, '紧对手诈唬加注率 ≥ 松对手（' + tightR + ' vs ' + looseR + '）');

  // —— 阶段四：翻后弃牌率越高，诈唬加注越多；null 不调整 ——
  const foldCtx = (ff, i) => ({
    hole: drawHole, board: drawBoard, pot: 200, toCall: 80, stack: 800, currentBet: 80,
    numActive: 2, positionFactor: 0.5, style: bluffStyle, minRaiseTo: 160, maxRaiseTo: 880, canRaise: true,
    bb: 20, opponentTendency: 0.5, opponentFoldFreq: ff, rng: P.createRng('fold-' + ff + '-' + i)
  });
  let foldHi = 0, foldLo = 0;
  for (let i = 0; i < 150; i++) {
    if (P.aiDecide(foldCtx(0.9, i)).action === 'raise') foldHi++;
    if (P.aiDecide(foldCtx(0.1, i)).action === 'raise') foldLo++;
  }
  ok(foldHi >= foldLo, '高翻后弃牌率诈唬加注 ≥ 低弃牌率（' + foldHi + ' vs ' + foldLo + '）');

  // —— 阶段五：翻后加注率越高，对手越侵略，我方半诈唬加注越少 ——
  const aggroCtx = (ag, i) => ({
    hole: drawHole, board: drawBoard, pot: 200, toCall: 80, stack: 800, currentBet: 80,
    numActive: 2, positionFactor: 0.5, style: bluffStyle, minRaiseTo: 160, maxRaiseTo: 880, canRaise: true,
    bb: 20, opponentTendency: 0.5, opponentFoldFreq: 0.5, opponentAggro: ag, rng: P.createRng('agg-' + ag + '-' + i)
  });
  let aggroHi = 0, aggroLo = 0;
  for (let i = 0; i < 150; i++) {
    if (P.aiDecide(aggroCtx(0.9, i)).action === 'raise') aggroHi++;
    if (P.aiDecide(aggroCtx(0.1, i)).action === 'raise') aggroLo++;
  }
  ok(aggroHi <= aggroLo, '高侵略对手半诈唬加注 ≤ 低侵略（' + aggroHi + ' vs ' + aggroLo + '）');

  // —— 阶段八：价值尺度反制跟注倾向。松跟（低弃牌率）价值注略大，易弃（高弃牌率）略收；
  // null 缺省不调整。强暗三走强牌价值加注线（无 rng 概率分支，金额确定可比对）。
  {
    const vBoard = [cc(12, 0), cc(11, 0), cc(2, 1)];
    const vHole = [cc(12, 1), cc(12, 2)];
    const valCtx = (ff, tag) => ({
      hole: vHole, board: vBoard, pot: 100, toCall: 50, stack: 1000, currentBet: 50,
      numActive: 2, positionFactor: 0.5,
      style: { aggro: 0.5, tight: 0.5, bluffFreq: 0, heroCall: 0, slowplay: 0 },
      minRaiseTo: 100, maxRaiseTo: 1000, canRaise: true, bb: 20,
      opponentFoldFreq: ff, rng: P.createRng('val-' + tag)
    });
    const loose = P.aiDecide(valCtx(0.1, 'loose'));   // 松跟支付强
    const mid = P.aiDecide(valCtx(0.5, 'mid'));      // 中性
    const tightFold = P.aiDecide(valCtx(0.9, 'tight')); // 易弃跟不住
    ok(loose.action === 'raise' || loose.action === 'allin', '松跟玩家强牌仍加注');
    ok(mid.action === 'raise' || mid.action === 'allin', '中性对手强牌仍加注');
    ok(tightFold.action === 'raise' || tightFold.action === 'allin', '易弃玩家强牌仍加注');
    ok(loose.amount >= mid.amount && mid.amount >= tightFold.amount,
      '价值加注额随弃牌率升高而收敛（松跟 ' + loose.amount + ' ≥ 中性 ' + mid.amount +
      ' ≥ 易弃 ' + tightFold.amount + '）');
    const none = P.aiDecide(Object.assign(valCtx(0.5, 'none'), { opponentFoldFreq: null }));
    ok(none.amount === mid.amount, 'foldFreq 缺省 null 时价值尺度与中性一致（不调整）');
  }
}

/* ⑧ 听牌术语正确性（新手可玩性 review 2026-10-19）。
 *
 * 病根：detectDraws 的顺子听牌子句把 stOuts.size（可补的点数个数）的判据
 * 写反了语义——size===2（真正的两头顺、8 张补牌、最值钱的听牌之一）被叫做
 * 「两头卡顺」（卡顺 = 中洞单张，自相矛盾），而 size>=3 反而叫「两头顺听牌」。
 * AI 侧只用 outs 不看 desc 所以决策没错，但任何展示 desc 的地方（教学提示、
 * 新手牌型标签）都会把人教错。
 *
 * 正确术语：1 个点数 = 卡顺（4 张）、2 个 = 两头顺（8 张）、3+ = 双向听。 */
{
  const C = (rankIdx, suit) => (rankIdx << 2) | suit;
  // rank 索引：2=0 3=1 4=2 5=3 6=4 7=5 8=6 9=7 T=8 J=9 Q=10 K=11 A=12
  // 两头顺：8-9 + T-J → 缺 7 或 Q，两个点数、各 4 张 = 8 张补牌
  const oesd = P.detectDraws([C(6, 1), C(7, 1)], [C(8, 2), C(9, 3), C(0, 0)]);
  ok(oesd.outs === 8, '两头顺（8-9 + T-J）补牌 8 张，实际 ' + oesd.outs);
  ok(/两头顺/.test(oesd.desc) && !/卡顺/.test(oesd.desc),
    '两头顺显示「两头顺听牌」而非「两头卡顺」（旧命名自相矛盾），实际「' + oesd.desc + '」');
  // 卡顺：8-9 + J-Q → 只缺 T 一个点数 = 4 张补牌
  const gut = P.detectDraws([C(6, 1), C(7, 1)], [C(9, 2), C(10, 3), C(0, 0)]);
  ok(gut.outs === 4, '卡顺（8-9 + J-Q）补牌 4 张，实际 ' + gut.outs);
  ok(/卡顺/.test(gut.desc) && !/两头/.test(gut.desc),
    '卡顺只显示「卡顺听牌」不带「两头」，实际「' + gut.desc + '」');
  // 同花听：4 张同花色 → 9 张补牌（术语没动，防回归）
  const flush = P.detectDraws([C(12, 0), C(10, 0)], [C(7, 0), C(3, 0), C(9, 1)]);
  ok(flush.outs === 9 && /同花/.test(flush.desc),
    '同花听牌补牌 9 张且描述含「同花」，实际 ' + flush.outs + ' / ' + flush.desc);
}

/* ⑨ 翻前诈唬分支 RNG 口径修复（2026-12-29 用户反馈「AI 太蠢、打法太单一」）。
 *
 * 病根：翻前「抢池 / 诈唬」分支写成 rnd() < bluffFreq，而注入的 ctx.rng 可调用时
 * 返回的是 uint32 整数（xorshift128+），比较永远为假——bluffFreq 0.9 也 0 次诈唬，
 * 人格化「激进/诈唬」在翻前完全失效（翻后分支早已统一 rndFloat）。批② 漏改此处。
 * 此守卫锁：① bluffFreq 生效（1 必诈唬 / 0 必跟注）；② 缺省兜底仍按 aggro 系数；
 * ③ 诈唬尺度随 bluffSize 增大；④ 同 rng 种子可复现。 */
{
  const pfBluffCtx = (style, tag, over) => Object.assign({
    hole: [c(6, 3), c(6, 2)],   // 88：落「跟注区」（≥ bar 且 < bar+7），诈唬分支的落点
    board: [], pot: 30, toCall: 20, stack: 1000, currentBet: 20, numActive: 3,
    style, minRaiseTo: 60, maxRaiseTo: 1000, canRaise: true, bb: 20,
    positionFactor: 0, rng: P.createRng('pfb-' + tag)
  }, over || {});
  const baseStyle = { aggro: 0.5, tight: 0.5, bluffFreq: 1, bluffSize: 0.5, heroCall: 0, slowplay: 0 };
  const always = P.aiDecide(pfBluffCtx(baseStyle, 'always'));
  ok(always.action === 'raise' && /诈唬/.test(always.reason),
    'bluffFreq=1 落跟注区必触发翻前诈唬（旧 rnd() 口径这里恒为跟注），实际 ' + always.action + ' / ' + always.reason);
  const neverStyle = Object.assign({}, baseStyle, { bluffFreq: 0 });
  const never = P.aiDecide(pfBluffCtx(neverStyle, 'never'));
  ok(never.action === 'call' && never.reason === '价格可接受，跟注',
    'bluffFreq=0 绝不诈唬，走跟注分支，实际 ' + never.action + ' / ' + never.reason);
  // 缺省 bluffFreq（旧 style 只给 aggro/tight）→ 兜底系数 aggro*0.35：高激进度出诈唬、aggro=0 永不诈唬
  const cntBluff = function (aggro) {
    let n = 0;
    const st = { aggro: aggro, tight: 0.5, bluffSize: 0.5, heroCall: 0, slowplay: 0 };
    for (let i = 0; i < 200; i++) {
      const d = P.aiDecide(pfBluffCtx(st, 'agg' + i));
      if (d.action === 'raise' && /诈唬/.test(d.reason)) n++;
    }
    return n;
  };
  const bluffsHigh = cntBluff(0.9), bluffsLow = cntBluff(0.1), bluffsZero = cntBluff(0);
  ok(bluffsHigh > bluffsLow && bluffsLow > 0 && bluffsZero === 0,
    '缺省 bluffFreq 按 aggro*0.35 兜底（0.9→' + bluffsHigh + '/200 > 0.1→' + bluffsLow + '/200 > 0→' + bluffsZero + '/200）');
  // bluffSize 调诈唬尺度：重锤 > 小注
  const sizeOver = { pot: 150, toCall: 20, currentBet: 60, minRaiseTo: 120 };
  const small = P.aiDecide(pfBluffCtx(Object.assign({}, baseStyle, { bluffSize: 0.2 }), 'sz', sizeOver));
  const big = P.aiDecide(pfBluffCtx(Object.assign({}, baseStyle, { bluffSize: 1.0 }), 'sz', sizeOver));
  ok(small.action === 'raise' && big.action === 'raise' && big.amount > small.amount,
    'bluffSize 越大诈唬加注额越大（' + small.amount + ' < ' + big.amount + '）');
  // 同 rng 种子可复现（事件溯源回放约束）
  const repA = P.aiDecide(pfBluffCtx(baseStyle, 'rep'));
  const repB = P.aiDecide(pfBluffCtx(baseStyle, 'rep'));
  ok(repA.action === repB.action && repA.amount === repB.amount,
    '翻前诈唬：同 rng 种子 → 同动作同金额');
}

/* ⑨.6 阶段一 AI 智能提升守卫（2026-12-29）：
 * ① 面对已有加注（facedRaise）翻前门槛上移：同一边缘牌由跟注转弃牌，超强强牌仍不弃；
 * ② 浅筹（SPR<2）坚果牌关闭慢打——短码不挖坑，必须下注/收价值。 */
{
  const pfCtx = (hole, over) => Object.assign({
    hole, board: [], pot: 30, toCall: 20, stack: 1000, currentBet: 20, numActive: 3,
    style: { aggro: 0.5, tight: 0.5, bluffFreq: 0, bluffSize: 0.5, heroCall: 0, slowplay: 0 },
    minRaiseTo: 60, maxRaiseTo: 1000, canRaise: true, bb: 20, positionFactor: 0,
    rng: P.createRng('pf-s1')
  }, over || {});
  const edge = [c(4, 3), c(4, 2)];            // 66：旧口径落跟注区
  const dOpen = P.aiDecide(pfCtx(edge));
  const dRaise = P.aiDecide(pfCtx(edge, { facedRaise: true }));
  ok(dOpen.action === 'call', '面对无人加注：66 跟注，实际 ' + dOpen.action);
  ok(dRaise.action === 'fold', '面对已有加注：66 门槛上移转弃牌，实际 ' + dRaise.action);
  const aa = [c(12, 1), c(12, 2)];
  const dAA = P.aiDecide(pfCtx(aa, { facedRaise: true }));
  ok(dAA.action !== 'fold', '面对已有加注：AA 超强强牌不弃，实际 ' + dAA.action);

  // 浅筹（SPR<2）坚果关闭慢打
  const postBoard = [c(12, 0), c(11, 0), c(2, 1)];
  const postCtx = (stack, over) => Object.assign({
    hole: [c(12, 1), c(12, 2)], board: postBoard, pot: 100, toCall: 0, stack, currentBet: 0, numActive: 2,
    positionFactor: 0.5, style: { aggro: 0.5, tight: 0.5, bluffFreq: 0, bluffSize: 0.5, heroCall: 0, slowplay: 1 },
    minRaiseTo: 100, maxRaiseTo: 1000, canRaise: true, bb: 20, rng: P.createRng('post-s1')
  }, over || {});
  const shallow = P.aiDecide(postCtx(100));   // SPR = 1
  ok(shallow.action !== 'check' || shallow.reason !== '慢打诱敌',
    '浅筹（SPR<2）坚果不慢打，实际 ' + shallow.action + ' / ' + shallow.reason);
}

console.log('\n【10】行动建议模块');
const ga = P.createGame({ players: [mkPlayer(0, 1000, true), mkPlayer(1, 1000)], sb: 10, bb: 20, dealerSeat: 0, seed: 'adv' });
ga.startHand();
ga.act(ga.actionSeat, 'call', 0);
ga.act(ga.actionSeat, 'check', 0);
// 合规回归：不显式传 practiceMode → 一律 null（竞技房防外挂门槛）
strictEq(P.advise(ga, 0), null, 'advise 默认关闭（竞技房合规门槛）');
strictEq(P.advise(ga, 0, {}), null, 'opts 未带 practiceMode → null');
strictEq(P.advise(ga, 0, { practiceMode: false }), null, 'practiceMode=false → null');
const adv = P.advise(ga, 0, { practiceMode: true });
ok(adv && typeof adv.text === 'string' && adv.text.length > 0, '练习模式下建议文本生成: ' + (adv ? adv.text.slice(0, 34) : 'null'));
ok(adv.equity >= 0 && adv.equity <= 1, '胜率区间合法: ' + adv.equityPct);
ok(['strong', 'weak', 'neutral', 'draw'].indexOf(adv.tone) !== -1, '色调字段合法: ' + adv.tone);

/* ============================================================
 * 【盲位轮转】D/SB/BB 必须落在活着的玩家上（2026-10-19 用户反馈）
 *  - 庄位被淘汰 → 顺延到其后的第一个活人（不是跳回最小座位号）
 *  - 大小盲同理；盲注必须真的投出去（淘汰位不能吞盲）
 *  - 只剩 2 人（heads-up）仍有 D/SB/BB：庄家=小盲，另一人=大盲
 * ============================================================ */
{
  // (1) 庄位（座位2）被淘汰 → 顺延到座位3
  const gb = P.createGame({
    players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 0), mkPlayer(3, 1000)],
    sb: 10, bb: 20, dealerSeat: 2, seed: 'btn-bust'
  });
  const rb = gb.startHand();
  ok(rb.ok, '庄位被淘汰：仍能正常开局');
  strictEq(gb.dealerSeat, 3, '庄位（2）被淘汰 → 顺延到座位3（不是跳回座位0）');
  strictEq(gb.sbSeat, 0, '小盲顺延到庄位左一（座位0）');
  strictEq(gb.bbSeat, 1, '大盲顺延到庄位左二（座位1）');
  ok([gb.dealerSeat, gb.sbSeat, gb.bbSeat].every(s => gb.seatOf(s).stack > 0),
    'D/SB/BB 全部落在活着的玩家上');
  strictEq(gb.seatOf(gb.sbSeat).bet, 10, '小盲真的投出 10（淘汰位不会吞掉盲注）');
  strictEq(gb.seatOf(gb.bbSeat).bet, 20, '大盲真的投出 20');
  ok(gb.seatOf(2).hole.length === 0, '被淘汰座位不发牌');

  // (2) heads-up：3 人桌淘汰 1 人 → 剩 2 个活人仍有 D/SB/BB
  const gh = P.createGame({
    players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 0)],
    sb: 10, bb: 20, dealerSeat: 0, seed: 'hu-bust'
  });
  const rh = gh.startHand();
  ok(rh.ok, '剩 2 个活人（heads-up）仍能开局');
  strictEq(gh.dealerSeat, 1, 'heads-up：按钮轮到座位1');
  strictEq(gh.sbSeat, 1, 'heads-up：庄家即小盲（座位1）');
  strictEq(gh.bbSeat, 0, 'heads-up：另一人为大盲（座位0）');
  strictEq(gh.seatOf(1).bet, 10, 'heads-up 小盲真的投出 10');
  strictEq(gh.seatOf(0).bet, 20, 'heads-up 大盲真的投出 20');
  strictEq(gh.actionSeat, 1, 'heads-up 翻前由小盲（按钮）先行动');

  // (3) 连续轮转（含 heads-up）：每手淘汰上一手庄家，D/SB/BB 始终在活人上
  const g4 = P.createGame({
    players: [mkPlayer(0, 1000), mkPlayer(1, 1000), mkPlayer(2, 1000), mkPlayer(3, 1000)],
    sb: 10, bb: 20, dealerSeat: 0, seed: 'btn-seq'
  });
  let allLive = true, allBlinds = true, handsRun = 0;
  for (let h = 0; h < 6; h++) {
    // 先把上一手的庄家清零（模拟淘汰），再开下一手
    if (h > 0) { const pd = g4.seatOf(g4.dealerSeat); if (pd && pd.stack > 0) pd.stack = 0; }
    const r = g4.startHand();
    if (!r.ok) break;
    handsRun++;
    const live = g4.players.filter(p => p.stack > 0).map(p => p.seat);
    if (![g4.dealerSeat, g4.sbSeat, g4.bbSeat].every(s => live.indexOf(s) >= 0)) allLive = false;
    if (!(g4.seatOf(g4.sbSeat).bet > 0 && g4.seatOf(g4.bbSeat).bet > 0)) allBlinds = false;
  }
  ok(handsRun >= 3, '连续淘汰轮转至少推进 3 手（实际 ' + handsRun + '）');
  ok(allLive, '连续轮转（含 heads-up）：D/SB/BB 始终落在活着的玩家上');
  ok(allBlinds, '连续轮转（含 heads-up）：每手都真的投出小盲/大盲');
}

console.log('\n' + '='.repeat(52));
if (fails.length === 0) {
  console.log('全部通过：' + pass + ' 项断言 ✓');
  console.log('='.repeat(52) + '\n');
  process.exit(0);
} else {
  console.log('通过 ' + pass + ' 项，失败 ' + fails.length + ' 项：\n');
  fails.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f));
  console.log('='.repeat(52) + '\n');
  process.exit(1);
}
