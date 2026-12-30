/**
 * 牌桌视图派生纯函数（game / 状态 → view model 映射）
 *
 * 定位：把 table.js 内与实例状态、渲染时序、wx API 无关的「视图对象/列表派生组装」
 * 抽到这里，与 table-format（标量格式化）、table-geometry（几何坐标）同属一类
 * 可独立单测的纯函数模块。
 *
 * 约束：
 *  - 无 this、无页面 data、无 wx 调用、无闭包可变状态；入参进、结果出。
 *  - markBest 原地写传入卡片对象的 hi 字段，属调用方持有对象，不产生外部副作用。
 *  - table.js 保留同名方法薄转发，页面内既有 `this.xxx(...)` 调用点不动，
 *    把回归面压到最小；单一实现来源在本模块。
 */

/**
 * _mirrorDiffActs 的纯推断核心（可单测）。返回 [{seat, text, cls}]。
 * 对比上一帧基线 prev 与当前 players，推断弃牌/全下/跟注/加注/下注/过牌文案。
 *
 * @param {Object} prev 上一帧基线：bets/folded/allIn 按座位索引，actionSeat 上一行动权座
 * @param {Array} players 当前座位：seat/bet/folded/allIn
 * @param {number} currentBet 街内最高注
 */
function diffActLabels(prev, players, currentBet) {
  const out = [];
  players.forEach(p => {
    const beforeBet = Number(prev.bets[p.seat]);
    const wasFolded = !!prev.folded[p.seat];
    const wasAllIn = !!prev.allIn[p.seat];
    if (!wasFolded && p.folded) {
      out.push({ seat: p.seat, text: '弃牌', cls: 'act-f' });
      return;
    }
    if (!wasAllIn && p.allIn) {
      out.push({ seat: p.seat, text: '全下', cls: 'act-a' });
      return;
    }
    if (p.bet > beforeBet) {
      if (p.bet >= currentBet) {
        // += 到达当前注：增前街内有注是加注，无注是首个下注（与 actLabel 同口径）
        const verb = beforeBet > 0 ? '加注 ' : '下注 ';
        out.push({ seat: p.seat, text: verb + p.bet, cls: 'act-r' });
      } else {
        out.push({ seat: p.seat, text: '跟注', cls: '' });
      }
    } else if (p.bet === beforeBet && p.seat === prev.actionSeat &&
               currentBet === p.bet) {
      // bet 不变且该座位上一帧持有行动权且注 = 街内最高注 → 过牌。
      // 附 currentBet===p.bet 防 preflop 盲注位被误标（盲注推入后 bet=currentBet
      // 但从不是他的主动动作……严格说盲注位 actionSeat afterEach 会离开，正常
      // 帧序下不会命中；此判据宁空不错，边角漏标不误导）。
      out.push({ seat: p.seat, text: '过牌', cls: '' });
    }
  });
  return out;
}

/** 摊牌时把「最佳成手 5 张」标出来：传入 code 集合，给牌数据打 hi 标记 */
function markBest(cards, bestSet) {
  if (!bestSet) return cards;
  return cards.map(c => {
    c.hi = bestSet.has(c.code);
    return c;
  });
}

/** 把 style 字段转风格条数组（每项 {label, pct}），pct = 字段值*100 取整。 */
function buildStyleBars(style) {
  if (!style) return [];
  return [
    { label: '激进', pct: Math.round((style.aggro || 0) * 100) },
    { label: '紧度', pct: Math.round((style.tight || 0) * 100) },
    { label: '诈唬', pct: Math.round((style.bluffFreq || 0) * 100) },
    { label: '英雄跟', pct: Math.round((style.heroCall || 0) * 100) },
    { label: '慢打', pct: Math.round((style.slowplay || 0) * 100) }
  ];
}

module.exports = {
  diffActLabels,
  markBest,
  buildStyleBars
};
