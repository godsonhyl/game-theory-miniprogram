/**
 * 牌桌展示格式化 / 动作文案（纯函数模块）
 *
 * 定位：把 table.js 内与实例状态、渲染时序、wx API 无关的「纯文本/纯数值换算」
 * 抽到这里，与 table-geometry.js 同属一类可独立单测的纯函数模块。
 *
 * 约束（与 table-geometry 一致）：
 *  - 无 this、无页面 data、无 wx 调用、无闭包可变状态；入参进、结果出。
 *  - 不碰引擎双副本：仅复用引擎导出的牌面字母表做展示编码（只读）。
 *  - table.js 保留同名方法薄转发，页面内既有 `this.xxx(...)` 调用点不动，
 *    把回归面压到最小；单一实现来源在本模块。
 */
const P = require('../core/poker-core.js');

/** 盲注级文案：sb/bb →「10/20」 */
function fmtBlind(sb, bb) {
  return Math.round(sb) + '/' + Math.round(bb);
}

/**
 * 筹码量紧凑文案：座位环/myzone 共用。
 * 一万以下原样显示；一万以上折「X.X万」（去尾零：2.5万 / 1万）。
 * 非数字/空原样返回（空位 stack='' 的 wx:if 语义保持）。
 */
function fmtStack(n) {
  if (typeof n !== 'number' || !isFinite(n)) return n;
  if (Math.abs(n) < 10000) return String(n);
  const wan = Math.round(n / 1000) / 10;   // 万位保留 1 位小数
  return (wan % 1 === 0 ? String(Math.round(wan)) : String(wan)) + '万';
}

/** 剩余秒 → mm:ss（超过 1 小时显示 h:mm:ss） */
function fmtRemain(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const mm = String(m).padStart(2, '0');
  const sss = String(ss).padStart(2, '0');
  return h > 0 ? (h + ':' + mm + ':' + sss) : (mm + ':' + sss);
}

/** 行动气泡文案：根据动作 + 当前注额生成「弃牌/过牌/跟注/全下/下注 N/加注 N」 */
function actLabel(d, currentBet) {
  if (d.action === 'fold') return '弃牌';
  if (d.action === 'check') return '过牌';
  if (d.action === 'call') return '跟注';
  if (d.action === 'allin') return '全下';
  return ((currentBet | 0) === 0 ? '下注 ' : '加注 ') + d.amount;
}

/** 行动气泡配色类名：fold/raise/allin 对应，其余无类名 */
function actClsOf(action) {
  if (action === 'fold') return 'act-f';
  if (action === 'raise') return 'act-r';
  if (action === 'allin') return 'act-a';
  return '';
}

/** 机读牌码 'As' → 展示 'A♠'；'Th' → '10♥'；无法解析原样返回 */
function codeToStr(code) {
  // 解析仍按机读码（单字符点数）走，只有输出改用显示文本
  const r = P.RANK_NAMES.indexOf(code[0]);
  const s = P.SUIT_NAMES.indexOf(code[1]);
  return (r < 0 || s < 0) ? code : P.RANK_DISPLAY[r] + P.SUIT_CHARS[s];
}

module.exports = {
  fmtBlind,
  fmtStack,
  fmtRemain,
  actLabel,
  actClsOf,
  codeToStr
};
