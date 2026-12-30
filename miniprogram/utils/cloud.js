/**
 * 云服务客户端
 *
 * ⚠️ 安全要点：
 *  - endpoint 与 publishableKey 是唯一可以放进前端代码的配置，
 *    来自 workbuddy_cloud_service 返回的 publicConfig。
 *  - 真正的环境 ID 与服务端密钥永远不下发，绝不能写进本文件。
 *  - 不要手写 wx.request 访问 /.cloud/** —— 那会绕过凭证注入与会话管理。
 */
// 云 SDK 以「构建产物内联」方式随源码分发（utils/vendor/workbuddy-cloud-sdk.js）。
// 不再走 npm 依赖 + 微信「构建 npm」：node_modules 不进版本库，换台机器拉代码
// 后上传会因依赖缺失导致「小程序依赖构建失败」（真机反馈 2026-10-17）。
// 内联后 require 走相对路径，任何机器 clone 即可构建发布，无需 npm install。
const { createMiniProgramWorkBuddyCloud } = require('./vendor/workbuddy-cloud-sdk');
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics');

// ↓↓↓ 云服务开通后由平台下发，请勿手工修改或提交到公开仓库 ↓↓↓
const PUBLIC_CONFIG = {
  endpoint: 'https://mp-api.app.workbuddy.host',
  // 当前应用 wbapp_3X5tkhGEU0F2hOFOROYxIy（「概率与博弈」，2026-12-30 新建）。
  // 由 workbuddy_cloud_service activate 返回的 publicConfig 下发；
  // 该应用与小程序应用卡同一身份（.wbapp_3X5tkhGEU0F2hOFOROYxIy），后续发布复用。
  // 旧应用 wbapp_uIauWafvwoMnWTVRBo6MKh 云端登记名固化为「德州扑克体验版」无法改，
  // 故用新名重建应用并已在空库重跑 000/001/002 迁移。
  publishableKey: 'wbpk_3X5tkhGEU0F2hOFOROYxIy_ATAYv0YhfpXouv7rJTZm2Ad4FK6qvZAQ'
};
// ↑↑↑ ↑↑↑

const cloud = createMiniProgramWorkBuddyCloud({
  endpoint: PUBLIC_CONFIG.endpoint,
  publishableKey: PUBLIC_CONFIG.publishableKey,
  wx: createDiagnosticWx(wx)
});

module.exports = { cloud, PUBLIC_CONFIG };
