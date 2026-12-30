/**
 * 对手读数反制信号折算（纯函数模块）
 *
 * 定位：把 table.js 内「人类读数 → AI 风格/反应强度」的折算逻辑抽成可独立单测的
 * 纯函数，与 table-format.js / table-geometry.js 同属一类无状态纯函数模块。
 *
 * 约束：
 *  - 纯算术：无 this、无页面 data、无 wx、无闭包可变状态；入参进、结果出。
 *  - 不调用概率路径（rnd()/rng.float()）；不修改入参对象（需要副本时先 Object.assign）。
 *  - table.js 保留同名方法薄转发，既有 this.xxx(...) 调用点不动。
 */

/** VPIP 紧/松基准 0.28，与 style-analyzer VPIP_LOOSE 同口径 */
const VPIP_BASELINE = 0.28;

/**
 * 批⑨：根据人类滚动 VPIP 调整 AI 风格 tight 值（零引擎改动，纯包装层）。
 * 引擎 aiDecide 翻前用 style.tight（现口径 threshold = 13 + tight*10，tight 越大门槛越高），
 * 此处构造调整后的 style 副本传入。
 * 人类 VPIP 高（松）→ delta 正 → bot 收紧（不陪松玩家）；人类 VPIP 低（紧）→ delta 负 → bot 放松（多偷池）。
 *
 * @param {object} baseStyle 基础决策 style（tight/aggro/bluffFreq/...），不会被修改
 * @param {number} humanVpip 人类自愿进池比例 0..1
 * @returns {object} 调整后的 style 副本
 */
function adjustTightByVpip(baseStyle, humanVpip) {
  const adjusted = Object.assign({}, baseStyle);
  const delta = (humanVpip - VPIP_BASELINE) * 0.5;
  adjusted.tight = Math.max(0, Math.min(1, baseStyle.tight + delta));
  // 读人反制扩展：人类松（高 VPIP）爱跟注 → 诈唬不划算，bot 降诈唬；
  // 人类紧/易弃（低 VPIP）→ 容易偷下，bot 提诈唬。方向与 tight 镜像。
  // bluffFreq 为 null（走引擎兜底系数）时不凭空造值，保持 null。
  if (baseStyle.bluffFreq != null) {
    adjusted.bluffFreq = Math.max(0, Math.min(1, baseStyle.bluffFreq - delta * 0.6));
  }
  return adjusted;
}

/**
 * 阶段七：小样本向中性基线收缩（经验贝叶斯，先验当量 priorK）。
 * 观测比例 obs 在 n 手样本下，按 w = n/(n+priorK) 向 baseline 回归：样本越少
 * 越贴近引擎不调整的中性基准，压制小样本极端值误导；样本充足时趋近观测值。
 * n≤0 返回 null（不反制）。fold 中性基线 0.5（乘子 1.0），aggro 中性 0.25。
 *
 * @param {number} obs 观测比例 0..1
 * @param {number} n 样本手数
 * @param {number} baseline 中性基线
 * @param {number} priorK 先验当量（等效先验样本数）
 * @returns {number|null} 收缩后的比例 0..1；n≤0 返回 null
 */
function shrinkPostSignal(obs, n, baseline, priorK) {
  if (!n || n <= 0) return null;
  const w = n / (n + priorK);
  const v = baseline + (obs - baseline) * w;
  return Math.max(0, Math.min(1, v));
}

module.exports = { adjustTightByVpip, shrinkPostSignal, VPIP_BASELINE };
