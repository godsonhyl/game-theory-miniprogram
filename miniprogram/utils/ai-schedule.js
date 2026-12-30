/**
 * AI 调度纯计算（scheduleAI 内与定时器 / 实例态解耦的派生片段）。
 *
 * 定位：调度时序（setTimeout 槽位、引擎 act、afterAct、render、聊天上行）仍贴页面实例
 * 留在 table.js；本模块只放无状态、无副作用的纯算术派生，可独立单测。
 *
 * 约束：无 this、无页面 data、无 wx 调用、无闭包可变状态；入参进、结果出。
 */

/**
 * 位置因子：按距按钮的顺时针行动序位归一到 [0,1]。
 * rank 0 = 按钮左一（最先行动 / 最差位），n-1 = 按钮（最后行动 / 最好位）。
 * HU（n=2）翻前给固定中值 0.5；翻后按钮判最好位。
 *
 * @param {number[]} seats 在座座位号列表
 * @param {number} seat 当前行动座位
 * @param {number} dealerSeat 按钮座位
 * @param {number} boardLen 公共牌张数（0 = 翻前）
 */
function positionFactor(seats, seat, dealerSeat, boardLen) {
  let pf = 0;
  const n = seats.length;
  const actIdx = seats.indexOf(seat);
  const dlrIdx = seats.indexOf(dealerSeat);
  const rank = (actIdx - dlrIdx + n) % n;   // 0 = 按钮左一
  if (n === 2) {
    pf = boardLen === 0 ? 0.5 : (rank === 0 ? 0 : 0.9);
    // HU 翻后：按钮后行动 = 位置优势（rank 1 → 0.9）；rank 0 = 按钮本人外那家先行动。
  } else if (n > 2) {
    const lateness = rank / (n - 1);
    pf = lateness >= 0.99 ? 0.9 : (lateness > 0.5 ? 0.4 : 0);
  }
  return pf;
}

/**
 * 诈唬聊天触发率：基础率按马脚调整——诈唬必沉默（0），或诈唬话多（乘增益，封顶 0.9）。
 * 非诈唬帧保持角色基础率不变。
 *
 * @param {number} baseTalkRate 角色基础话痨率
 * @param {Object} tell 角色马脚 tellPattern
 * @param {boolean} thisBluff 本帧是否诈唬
 */
function talkRateFor(baseTalkRate, tell, thisBluff) {
  let talkRate = baseTalkRate;
  if (thisBluff) {
    if (tell.bluffSilent) talkRate = 0;            // 诈唬必沉默
    else if (tell.bluffTalkBoost) talkRate = Math.min(0.9, talkRate * tell.bluffTalkBoost);
  }
  return talkRate;
}

module.exports = {
  positionFactor,
  talkRateFor
};
