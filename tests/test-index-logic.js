/**
 * 首页逻辑层仿真测试：覆盖「我的房间」加载与点击进入。
 * mock wx / Page / getApp，桩 auth.listMyRooms，真实调用页面方法。
 */
const path = require('path');
// 测试统一放 tests/，小程序源码在 miniprogram/（MP 是源码根）
const MP = path.join(__dirname, '..', 'miniprogram');

let failures = [];
let passes = 0;
const toasts = [];
function ok(c, l) { if (c) passes++; else failures.push(l); }

global.wx = {
  login: ({ success }) => success({ code: 'mock' }),
  showToast: o => { toasts.push(o.title); },
  // 与真实 wx.showModal 语义一致：确认与取消都回调 success（取消时 res.cancel=true、
  // confirm=false），只有弹窗本身失败才走 fail。此前 mock 没有 cancel 分支，取消时
  // 什么也不回调——依赖它的「取消删除」用例验证的不是真机会走的路径（评审 MEDIUM）。
  showModal: o => {
    global.__lastModal = o;
    const m = global.__modalMode;
    if (m === 'confirm' && o.success) o.success({ confirm: true, cancel: false });
    else if (m === 'cancel' && o.success) o.success({ confirm: false, cancel: true });
    else if (m === 'fail' && o.fail) o.fail();
  },
  navigateTo: o => { global.__nav = o.url; },
  navigateBack: () => { global.__navBack = true; },
  reLaunch: () => {}, setClipboardData: () => {},
  showLoading: o => { global.__lastLoading = o; }, hideLoading: () => {},
  stopPullDownRefresh: () => { global.__stoppedPull = true; },
  showActionSheet: o => { global.__sheet = o; }, getUserProfile: () => {},
  showShareMenu: () => {},
  getStorageSync: k => global.__storage[k],
  setStorageSync: (k, v) => { global.__storage[k] = v; },
  removeStorageSync: k => { delete global.__storage[k]; }
};
global.__storage = {};
// getApp 返回单例：index.js 在模块加载时以 const app = getApp() 捕获引用，
// 测试要改 methods（如 consumeRoomCard）必须改这份单例，新建对象改不动已加载页面。
const __appSingleton = {
  globalData: {
    ready: true, loginError: '',
    profile: { nickname: '玩家', room_cards: 12, total_hands: 10, total_wins: 4, total_net: 30, owner_id: 'u_test' }
  },
  login: async () => {},
  // 记录入参 token：index.js onCreateRoom 现在传 room.room_no 做幂等 token（不再只传 1）
  consumeRoomCard: async (n, token) => { global.__consumeArgs = { n, token }; return { ok: true, roomCards: 12 - n }; }
};
global.getApp = () => __appSingleton;

let currentPage = null;
global.Page = cfg => { currentPage = cfg; };

// 桩掉 listMyRooms（避免真实网络请求，验证首页映射逻辑）
// 两个新鲜房间 + 一个限时已到期的僵尸房（30 分钟房，建于 2 小时前）
const authMod = require(path.join(MP, 'utils', 'auth.js'));
const NOW = Date.now();
// 三个房间都带 status:'active' —— 新 loadMyRooms 的僵尸清理只针对 active 房
// （ended 房保留 7 天，不能在此被重置计时），缺 status 会让 999999 永不进 stale。
authMod.auth.listMyRooms = () => Promise.resolve([
  { room_no: '123456', mode: 'friend', max_players: 6, status: 'active', created_at: new Date(NOW - 3600e3).toISOString() },
  { room_no: '654321', mode: 'friend', max_players: 6, status: 'active', created_at: new Date(NOW - 3600e3).toISOString() },
  { room_no: '999999', mode: 'friend', max_players: 6, status: 'active', duration_min: 30, created_at: new Date(NOW - 2 * 3600e3).toISOString() }
].filter(r => (global.__closed || []).indexOf(r.room_no) === -1));
// 桩掉 createRoom：记录入参，返回固定房间号（避免真实网络请求）
authMod.auth.createRoom = (mode, maxPlayers, durationMin) => {
  global.__created = { mode, maxPlayers, durationMin };
  return Promise.resolve({ room_no: '888888' });
};
// 桩掉 closeRoom：记录被关闭的房间号（避免真实网络请求）
authMod.auth.closeRoom = roomNo => {
  global.__closed = (global.__closed || []).concat(roomNo);
  return Promise.resolve({ ok: true, status: 'closed' });
};
// 桩掉 purgeRoom（ended 房彻底清除，连复盘一起删）：同样记录房间号
authMod.auth.purgeRoom = roomNo => {
  global.__closed = (global.__closed || []).concat(roomNo);
  return Promise.resolve({ ok: true });
};

require(path.join(MP, 'pages', 'index', 'index.js'));
const cfg = currentPage;
ok(!!cfg, 'index.js 调用了 Page()');
ok(typeof cfg.onShow === 'function', '定义了 onShow');
ok(typeof cfg.onEnterRoom === 'function', '定义了 onEnterRoom');

const dataStore = Object.assign({}, cfg.data);
const pageCtx = Object.assign({}, cfg, {
  data: dataStore,
  setData(p, cb) { Object.keys(p).forEach(k => { dataStore[k] = p[k]; }); if (cb) cb(); }
});

(async () => {
  pageCtx.onShow();                 // syncFromCloud -> loadMyRooms
  await new Promise(r => setTimeout(r, 250));

  ok(Array.isArray(dataStore.myRooms) && dataStore.myRooms.length === 2,
    '我的房间列表加载 2 条，实际 ' + (dataStore.myRooms ? dataStore.myRooms.length : 0));
  ok(dataStore.myRooms[0].roomNo === '123456', '房间号映射正确: ' + (dataStore.myRooms && dataStore.myRooms[0].roomNo));
  ok(dataStore.myRooms[0].maxPlayers === 6, 'maxPlayers 映射正确');

  global.__nav = null;
  pageCtx.onEnterRoom({ currentTarget: { dataset: { room: '654321' } } });
  ok(global.__nav && global.__nav.indexOf('room=654321') > 0, '点击房间卡片进入对应房间: ' + global.__nav);
  ok(global.__nav.indexOf('own=1') > 0, '以房主身份进入（own=1），可续局/开牌: ' + global.__nav);

  // 有本地牌局快照的房间显示「继续第 N 手」，进入后可续局
  global.__storage['poker_room_snap_123456'] = {
    ts: Date.now(), handNo: 7, dealerSeat: 1,
    seats: [{ seat: 0, name: '你（房主）', stack: 880, isMe: true }]
  };
  await pageCtx.loadMyRooms();
  const liveRoom = dataStore.myRooms.find(r => r.roomNo === '123456');
  ok(liveRoom && liveRoom.live === true, '有快照的房间标记为可续局');
  ok(liveRoom && liveRoom.liveText === '继续第 7 手', '续局文案显示手数: ' + (liveRoom && liveRoom.liveText));
  const waitRoom = dataStore.myRooms.find(r => r.roomNo === '654321');
  ok(waitRoom && waitRoom.live === false && waitRoom.liveText === '等待中', '无快照的房间显示等待中');

  // 加载失败态：listMyRooms reject → roomsError=true，用户可重试
  const goodListMyRooms = authMod.auth.listMyRooms;
  authMod.auth.listMyRooms = () => Promise.reject(new Error('net'));
  await pageCtx.loadMyRooms();
  ok(dataStore.roomsError === true && dataStore.roomsLoading === false,
    '房间列表加载失败标记 roomsError（区分「没有房间」与「加载失败」）');
  authMod.auth.listMyRooms = goodListMyRooms;
  pageCtx.onRetryRooms();
  await new Promise(r => setTimeout(r, 250));
  ok(dataStore.roomsError === false && dataStore.myRooms.length === 2,
    '重试后恢复正常列表');

  /* ---------- 创建房间：人数与时长 ---------- */
  pageCtx.onCreateTap();
  ok(dataStore.createShow === true, '创建房间弹窗可打开');
  ok(dataStore.cMax === 6 && dataStore.cDur === 30, '默认 6 人桌 · 30 分钟（建档默认时长，不再是不限时）');
  // 人数 2–9 逐人可调（± 按钮），越界自动夹取
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '1' } } });
  ok(dataStore.cMax === 7, '人数可逐人 +1');
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  ok(dataStore.cMax === 6, '人数可逐人 −1');
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '1' } } });
  ok(dataStore.cMax === 9, '人数上限夹到 9');
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  pageCtx.onMaxStep({ currentTarget: { dataset: { step: '-1' } } });
  ok(dataStore.cMax === 2, '人数下限夹到 2（连点 − 不会越界）');
  // 时长 10 分钟一档 + 不限时开关
  pageCtx.onDurStep({ currentTarget: { dataset: { step: '1' } } });
  ok(dataStore.cDur === 40, '时长可 ±10 分钟');
  pageCtx.onToggleUnlimited();
  ok(dataStore.cDur === 0 && dataStore.durLabel === '不限时', '「不限时」开关：切到不限时');
  pageCtx.onDurStep({ currentTarget: { dataset: { step: '1' } } });
  ok(dataStore.cDur === 50, '从不限时 +1：接续上次的 40 再 +10（而非从 10 起算）');
  pageCtx.onToggleUnlimited();
  ok(dataStore.cDur === 0 && dataStore.cDurLast === 50, '「不限时」→ 再点开关：cDurLast 仍保留 50');
  pageCtx.onToggleUnlimited();
  ok(dataStore.cDur === 50 && dataStore.durLabel === '50 分钟', '再点开关：恢复上次的有限时长 50');
  ok(pageCtx.durText(90) === '1 小时 30 分钟', '90 分钟显示为「1 小时 30 分钟」');
  for (let i = 0; i < 40; i++) pageCtx.onDurStep({ currentTarget: { dataset: { step: '1' } } });
  ok(dataStore.cDur === 300, '时长上限夹到 300 分钟（连点 + 不会越界）');
  for (let i = 0; i < 40; i++) pageCtx.onDurStep({ currentTarget: { dataset: { step: '-1' } } });
  ok(dataStore.cDur === 10, '时长下限夹到 10 分钟（连点 − 不会越界）');
  pageCtx.onPickMax({ currentTarget: { dataset: { max: '9' } } });
  ok(dataStore.cMax === 9, '可选 9 人（上限）');
  pageCtx.onPickMax({ currentTarget: { dataset: { max: '2' } } });
  ok(dataStore.cMax === 2, '可选 2 人（下限）');
  pageCtx.onPickDur({ currentTarget: { dataset: { d: '30' } } });
  ok(dataStore.cDur === 30, '可选 30 分钟');
  pageCtx.onPickDur({ currentTarget: { dataset: { d: '120' } } });
  ok(dataStore.cDur === 120, '可选 2 小时（120 分钟）');
  ok(pageCtx.durText(30) === '30 分钟' && pageCtx.durText(60) === '1 小时' && pageCtx.durText(0) === '不限时',
    '时长文案转换正确');
  // 确认创建：建房后弹自定义成功弹窗（分享/复制/进入），不再用 wx.showModal
  global.__nav = null;
  global.__lastModal = null;
  global.__clipboard = null;
  await pageCtx.onCreateConfirm();
  await new Promise(r => setTimeout(r, 60));
  ok(dataStore.createShow === false, '确认后关闭创建弹窗');
  ok(dataStore.createdShow === true, '建房成功弹出自定义成功弹窗');
  ok(dataStore.createdRoomNo === '888888', '成功弹窗带房间号');
  ok(dataStore.createdDesc.indexOf('2 人桌') >= 0,
    '成功弹窗显示人数设置: ' + dataStore.createdDesc);
  ok(dataStore.createdDesc.indexOf('2 小时') > 0, '成功弹窗显示时长设置');
  ok(dataStore.createdRoomUrl.indexOf('max=2') > 0 && dataStore.createdRoomUrl.indexOf('dur=120') > 0,
    '成功弹窗的进入 URL 带人数与时长: ' + dataStore.createdRoomUrl);
  ok(global.__created && global.__created.maxPlayers === 2 && global.__created.durationMin === 120,
    '创建房间把人数与时长写入云端: ' + JSON.stringify(global.__created));
  // 分享卡片：onShareAppMessage 用成功弹窗的房间号
  const share = pageCtx.onShareAppMessage();
  ok(share && share.path.indexOf('room=888888') > 0, '分享路径带房间号: ' + (share && share.path));
  // 复制房号
  global.wx.setClipboardData = o => { global.__clipboard = o.data; if (o.success) o.success(); };
  pageCtx.onCreatedCopy();
  ok(global.__clipboard === '888888', '复制房号写入剪贴板');
  // 进入房间
  global.__nav = null;
  pageCtx.onCreatedEnter();
  ok(global.__nav && global.__nav.indexOf('room=888888') > 0, '进入房间跳转牌桌: ' + global.__nav);
  ok(dataStore.createdShow === false, '进入后关闭成功弹窗');
  // 关闭弹窗
  dataStore.createdShow = true;
  pageCtx.onCreatedClose();
  ok(dataStore.createdShow === false, '稍后按钮关闭成功弹窗');
  ok(dataStore.myRooms[0].durText === '不限时', '房间列表显示时长文案');

  /* ---------- 牌桌设置（四色牌 / 反馈 / 动画）---------- */
  ok(dataStore.sFourColor === true, '设置：默认启用四色牌');
  ok(dataStore.sSound === true && dataStore.sVibrate === true && dataStore.sAnim === true, '设置：默认开启音效、震动与动画');
  pageCtx.onSettingsTap();
  ok(dataStore.setShow === true, '设置弹窗可打开');
  pageCtx.onToggle({ currentTarget: { dataset: { k: 'fourColor' } } });
  ok(dataStore.sFourColor === false, '四色牌可关闭');
  ok(global.__storage.poker_settings && global.__storage.poker_settings.fourColor === false,
    '设置已持久化到 storage');
  pageCtx.onToggle({ currentTarget: { dataset: { k: 'sound' } } });
  ok(dataStore.sSound === false, '音效可关闭');
  pageCtx.onToggle({ currentTarget: { dataset: { k: 'vibrate' } } });
  ok(dataStore.sVibrate === false, '震动可独立关闭');
  ok(global.__storage.poker_settings && global.__storage.poker_settings.vibrate === false,
    '震动开关已持久化');
  pageCtx.onToggle({ currentTarget: { dataset: { k: 'animation' } } });
  ok(dataStore.sAnim === false, '牌桌动画可关闭');
  pageCtx.onToggle({ currentTarget: { dataset: { k: 'fourColor' } } });
  ok(dataStore.sFourColor === true, '四色牌可再次开启');
  pageCtx.onSettingsClose();
  ok(dataStore.setShow === false, '设置弹窗可关闭');

  /* ---------- 僵尸房自动过期 + 手动删除 ---------- */
  // 过期规则：限时房到期即过期；不限时房 24 小时后过期
  ok(authMod.auth.roomExpired({ created_at: new Date(NOW - 2 * 3600e3).toISOString(), duration_min: 30 }, NOW) === true,
    '限时房到期即判定过期');
  ok(authMod.auth.roomExpired({ created_at: new Date(NOW - 25 * 3600e3).toISOString(), duration_min: 0 }, NOW) === true,
    '不限时房超 24 小时判定过期');
  ok(authMod.auth.roomExpired({ created_at: new Date(NOW - 2 * 3600e3).toISOString(), duration_min: 0 }, NOW) === false,
    '不限时房 24 小时内不过期');
  ok(authMod.auth.roomExpired({ created_at: '' }, NOW) === false && authMod.auth.roomExpired(null, NOW) === false,
    '脏数据（空/缺房间）不误判过期');

  // loadMyRooms：僵尸房被过滤并自动关闭 + 清快照，列表只剩 2 条新鲜房
  global.__storage['poker_room_snap_999999'] = { ts: Date.now(), handNo: 3, seats: [{ seat: 0 }] };
  global.__closed = [];
  await pageCtx.loadMyRooms();
  ok(dataStore.myRooms.length === 2, '过期僵尸房不进列表，剩 2 条: ' + dataStore.myRooms.length);
  ok(!dataStore.myRooms.find(r => r.roomNo === '999999'), '僵尸房 999999 已被过滤');
  ok(global.__closed.indexOf('999999') !== -1, '僵尸房 999999 已自动关闭: ' + JSON.stringify(global.__closed));
  ok(!global.__storage['poker_room_snap_999999'], '僵尸房本地续局快照已清除');

  // 僵尸房清理关房失败不再静默吞：closeRoom reject → console.error 记日志
  {
    global.__closed = [];
    const origClose = authMod.auth.closeRoom;
    const errs = []; const origErr = console.error;
    console.error = (...a) => { errs.push(a.join(' ')); };
    authMod.auth.closeRoom = () => Promise.reject(new Error('stale close boom'));
    await pageCtx.loadMyRooms();
    await new Promise(r => setTimeout(r, 30));
    ok(errs.some(s => s.indexOf('loadMyRooms-stale') >= 0),
      '僵尸房关房失败 → console.error 记录（不静默吞，含 stage=loadMyRooms-stale）');
    console.error = origErr;
    authMod.auth.closeRoom = origClose;
  }

  // 手动删除：确认后关闭房间 + 清快照 + 刷新列表
  global.__storage['poker_room_snap_123456'] = { ts: Date.now(), handNo: 7, seats: [{ seat: 0, isMe: true }] };
  await pageCtx.loadMyRooms();
  ok(dataStore.myRooms.length === 2, '删除前列表 2 条');
  global.__modalMode = 'confirm';   // 模拟在确认弹窗上点「删除」
  global.__closed = [];
  pageCtx.onCloseRoom({ currentTarget: { dataset: { room: '123456' } } });
  await new Promise(r => setTimeout(r, 60));
  ok(global.__closed.indexOf('123456') !== -1, '确认删除后关闭云端房间 123456');
  ok(!global.__storage['poker_room_snap_123456'], '删除后清掉本地续局快照');
  await new Promise(r => setTimeout(r, 60));
  ok(dataStore.myRooms.length === 1 && dataStore.myRooms[0].roomNo === '654321',
    '删除后列表刷新，只剩 654321: ' + JSON.stringify((dataStore.myRooms || []).map(r => r.roomNo)));

  // 取消删除：不关房间（真实 wx 语义——取消同样回调 success，res.cancel=true）
  global.__modalMode = 'cancel';
  global.__closed = [];
  pageCtx.onCloseRoom({ currentTarget: { dataset: { room: '654321' } } });
  await new Promise(r => setTimeout(r, 60));
  ok(global.__closed.length === 0, '取消删除时不关闭房间');
  ok(dataStore.myRooms.length === 1, '取消删除后列表不变');

  // 白盒：验证 mock 的 cancel 分支确实回调 success（res.cancel=true），
  // 而不是依赖「未匹配 → 不回调」的旧行为——评审 MEDIUM 指出旧 mock 取消时
  // 什么也不回调，依赖它的「取消」用例验证的不是真机会走的路径。
  {
    let got = null;
    global.wx.showModal({ success: res => { got = res; } });
    ok(!!got && got.cancel === true && got.confirm === false,
      'mock showModal：cancel 模式回调 success({cancel:true,confirm:false})（与真实 wx 一致）');
  }

  /* ---------- 建房扣卡抛异常 → 房间回滚关闭（防泄漏 active 房） ---------- */
  global.__created = null;
  global.__closed = [];
  global.__cardError = true;   // 让 consumeRoomCard 抛错（模拟扣卡瞬间断网）
  const origConsume = __appSingleton.consumeRoomCard;
  __appSingleton.consumeRoomCard = async () => {
    if (global.__cardError) throw new Error('network down');
    return origConsume(1);
  };
  await pageCtx.onCreateRoom(6, 30);
  await new Promise(r => setTimeout(r, 60));
  ok(global.__created !== null, '异常路径：云端房间已建出');
  ok(global.__closed.indexOf('888888') !== -1,
    '扣卡抛异常 → 已建房间被回滚关闭: ' + JSON.stringify(global.__closed));
  global.__cardError = false;   // 恢复正常扣卡
  global.__created = null;
  global.__closed = [];
  await pageCtx.onCreateRoom(6, 30);
  await new Promise(r => setTimeout(r, 60));
  ok(global.__closed.length === 0, '恢复正常扣卡后建房成功（不触发回滚）');
  __appSingleton.consumeRoomCard = origConsume;   // 还原，不影响后续场景

  // 回滚关房本身失败也不再静默吞：catch 应 console.error 记录（与 table.js 离房清理同口径）。
  // 扣卡抛异常 + closeRoom 也 reject → 记日志，不抛穿 onCreateRoom 的外层 catch（外层只 toast）。
  global.__cardError = true;
  __appSingleton.consumeRoomCard = async () => { throw new Error('network down'); };
  const origCloseRoom = authMod.auth.closeRoom;
  const errs = [];
  const origErr = console.error;
  console.error = (...a) => { errs.push(a.join(' ')); };
  authMod.auth.closeRoom = () => Promise.reject(new Error('closeRoom boom'));
  await pageCtx.onCreateRoom(6, 30);
  await new Promise(r => setTimeout(r, 60));
  ok(errs.some(s => s.indexOf('createRoom-cardErr') >= 0),
    '扣卡异常回滚关房失败 → console.error 记录（不静默吞，含 stage=createRoom-cardErr）');
  console.error = origErr;
  __appSingleton.consumeRoomCard = origConsume;
  authMod.auth.closeRoom = origCloseRoom;
  global.__cardError = false;

  /* ---------- 建房扣卡 token 透传：index.js 用 room.room_no 做幂等 token ----------
   * 真实云 rpc poker_consume_room_card 靠 (owner_id, p_token) 唯一约束做幂等。
   * index.js onCreateRoom 现在把 room.room_no 透传到 app.consumeRoomCard(1, room.room_no)，
   * 同一房间重发不二次扣。此处验证单例入参拿到的是 room_no='888888'（createRoom stub 返回）。 */
  {
    __appSingleton.consumeRoomCard = origConsume;
    global.__consumeArgs = null;
    await pageCtx.onCreateRoom(6, 30);
    await new Promise(r => setTimeout(r, 60));
    ok(global.__consumeArgs && global.__consumeArgs.n === 1,
      'consumeRoomCard 传入 count=1: ' + JSON.stringify(global.__consumeArgs));
    ok(global.__consumeArgs && global.__consumeArgs.token === '888888',
      'consumeRoomCard 传入 token=room.room_no(888888) 做幂等键: ' + JSON.stringify(global.__consumeArgs));
  }

  /* ---------- 分享参数校验：onLoad 的 room 参数 ---------- */
  // 合法 6 位数字 → 自动尝试加入
  global.__nav = null;
  global.__joinedRoom = null;
  const origTryJoin = pageCtx.tryJoin;
  pageCtx.tryJoin = function (no) { global.__joinedRoom = no; return Promise.resolve(); };
  pageCtx.onLoad({ room: '700123' });
  ok(global.__joinedRoom === '700123', '分享带合法 6 位房号 → 自动 tryJoin');
  ok(dataStore.joinShow === true && dataStore.joinNo === '700123', '分享进入：加入弹窗带房号');
  // 脏参数（拼接的 query / 脚本串）→ 不自动加入，只提示
  global.__joinedRoom = null;
  pageCtx.onLoad({ room: '700123&own=1' });
  ok(global.__joinedRoom === null, '分享参数带拼接 query → 不自动加入');
  global.__joinedRoom = null;
  pageCtx.onLoad({ room: 'abc123' });
  ok(global.__joinedRoom === null, '非 6 位数字参数 → 不自动加入');
  global.__joinedRoom = null;
  pageCtx.onLoad({});
  ok(global.__joinedRoom === null, '无 room 参数 → 不触发加入流程');
  pageCtx.tryJoin = origTryJoin;
  // 恢复：手动打开加入弹窗的路径不受影响
  global.__nav = null;

  /* ---------- 下拉刷新 ---------- */
  ok(typeof cfg.onPullDownRefresh === 'function', 'index.js 定义了 onPullDownRefresh');
  // syncFromCloud 返回 loadMyRooms 的 promise（而非发射即忘），下拉刷新才能等列表就绪
  ok(/return this\.loadMyRooms\(\)/.test(require('fs').readFileSync(
    require('path').join(MP, 'pages/index/index.js'), 'utf8')),
    'syncFromCloud 返回 loadMyRooms 的 promise（下拉刷新等列表真正就绪再收起转圈）');
  global.__stoppedPull = false;
  await pageCtx.onPullDownRefresh();
  ok(global.__stoppedPull === true, 'onPullDownRefresh 调用 wx.stopPullDownRefresh 收起刷新');
  const idxJsonSrc = require('fs').readFileSync(require('path').join(MP, 'pages/index/index.json'), 'utf8');
  ok(/enablePullDownRefresh/.test(idxJsonSrc), 'index.json 启用 enablePullDownRefresh');

  /* ---------- 朋友圈分享 ---------- */
  ok(typeof cfg.onShareTimeline === 'function', 'index.js 定义了 onShareTimeline');
  const tl = pageCtx.onShareTimeline();
  ok(tl && tl.title.indexOf('概率与博弈') >= 0, 'onShareTimeline 返回带标题的分享内容');

  /* ---------- 领卡失败 UI 分支：onClaimDaily / onClaimHands 的 toast 与 loading 配对 ----------
   * auth 层 rpc 幂等/并发在 test-cards.js 已充分覆盖，此处补页面层：
   *   ① 每日领取成功 → toast「+N 张房卡」并刷新展示；
   *   ② 每日领取已领过（真实契约 ok:true,gained:0,reason:'今日已领取'）→ toast reason；
   *   ③ 对局奖励无可领（真实契约 ok:true,gained:0,reason:'还差 N 手'）→ toast reason；
   *   ④ 底层抛错 → catch toast「领取失败」且 hideLoading 必被调用（防转圈卡死）。
   * ⚠️ 真实 rpc：已领过/不足都返回 ok:true,gained:0（不是 ok:false）——页面 handler 据此
   *    改判「!r.ok || !r.gained」决定是否提示，否则会给已领用户 toast「+0 张房卡」。
   * toasts 数组捕获 showToast 标题，hideLoading 用计数器验证配对。 */
  {
    const origClaimDaily = authMod.auth.claimDailyCards;
    const origClaimHands = authMod.auth.claimHandBonus;
    let hideCount = 0;
    const origHide = global.wx.hideLoading;
    global.wx.hideLoading = () => { hideCount++; };

    // ① 每日领取成功
    authMod.auth.claimDailyCards = async () => ({ ok: true, gained: 2, roomCards: 14 });
    toasts.length = 0; hideCount = 0;
    await pageCtx.onClaimDaily();
    ok(toasts.indexOf('+2 张房卡') >= 0, '每日领取成功 → toast「+2 张房卡」');
    ok(dataStore.roomCards === 14, '每日领取成功后 roomCards 刷新展示');
    ok(hideCount === 1, '每日领取成功路径调用 hideLoading 收起转圈');

    // ② 每日领取已领过（真实契约 ok:true, gained:0, reason:'今日已领取'）
    authMod.auth.claimDailyCards = async () => ({ ok: true, gained: 0, reason: '今日已领取', roomCards: 12 });
    toasts.length = 0; hideCount = 0;
    await pageCtx.onClaimDaily();
    ok(toasts.indexOf('今日已领取') >= 0,
      '每日领取已领过（ok:true,gained:0）→ toast 显示 reason「今日已领取」');
    ok(hideCount === 1, '每日领取 gained:0 路径也调用 hideLoading（不卡转圈）');

    // ④ 每日领取底层抛错 → catch toast「领取失败」
    authMod.auth.claimDailyCards = async () => { throw new Error('网络异常'); };
    toasts.length = 0; hideCount = 0;
    await pageCtx.onClaimDaily();
    ok(toasts.indexOf('网络异常') >= 0, '每日领取底层抛错 → toast 显示错误信息');
    ok(hideCount === 1, '每日领取抛错路径调用 hideLoading（catch 内不漏收转圈）');

    // ①' 对局奖励成功
    authMod.auth.claimHandBonus = async () => ({ ok: true, gained: 1, roomCards: 15 });
    toasts.length = 0; hideCount = 0;
    await pageCtx.onClaimHands();
    ok(toasts.indexOf('+1 张房卡') >= 0, '对局奖励成功 → toast「+1 张房卡」');
    ok(dataStore.roomCards === 15, '对局奖励成功后 roomCards 刷新展示');
    ok(hideCount === 1, '对局奖励成功路径调用 hideLoading 收起转圈');

    // ③ 对局奖励无可领（真实契约 ok:true, gained:0, reason:'还差 N 手'）
    authMod.auth.claimHandBonus = async () => ({ ok: true, gained: 0, reason: '还差 3 手', roomCards: 15 });
    toasts.length = 0; hideCount = 0;
    await pageCtx.onClaimHands();
    ok(toasts.indexOf('还差 3 手') >= 0,
      '对局奖励无可领（ok:true,gained:0）→ toast 显示 reason「还差 3 手」');
    ok(hideCount === 1, '对局奖励 gained:0 路径也调用 hideLoading（不卡转圈）');

    // ④' 对局奖励底层抛错 → catch toast
    authMod.auth.claimHandBonus = async () => { throw new Error('发放失败'); };
    toasts.length = 0; hideCount = 0;
    await pageCtx.onClaimHands();
    ok(toasts.indexOf('发放失败') >= 0, '对局奖励底层抛错 → toast 显示错误信息');
    ok(hideCount === 1, '对局奖励抛错路径调用 hideLoading（catch 内不漏收转圈）');

    global.wx.hideLoading = origHide;
    authMod.auth.claimDailyCards = origClaimDaily;
    authMod.auth.claimHandBonus = origClaimHands;
  }

  /* ---------- 加入防抖 + showLoading mask ---------- */
  ok(/this\.joining/.test(require('fs').readFileSync(require('path').join(MP, 'pages/index/index.js'), 'utf8')),
    'index.js 有 joining 防抖标记');
  ok(global.__lastLoading && global.__lastLoading.mask === true,
    'tryJoin showLoading 带 mask（防查找期间误触）');
  // 行为：joining 期间 onJoinConfirm 不触发 tryJoin（不跳转）
  global.__nav = null;
  pageCtx.joining = true;
  pageCtx.data.joinNo = '123456';
  pageCtx.onJoinConfirm();
  ok(global.__nav === null, 'joining 期间连点不重复触发加入');
  pageCtx.joining = false;

  /* ---------- tryJoin 携带云端房间的 max/dur（2026-10-22 用户反馈「9 人房好友进来变 6 人」） ----------
   * 行为：findRoom 查到的房间行带 max_players/duration_min，进桌 URL 必须带上
   *   ——否则 table.onLoad 默认 maxSeats=6，好友首帧画 6 座（此前要等房主广播纠偏）。
   *   房间行是权威（分享卡 path 上不塞 max/dur 缓存，以此处为准）。
   * 迁移不动的老 URL（只有 room）也能进，只是首帧先画 6 座、随房主广播纠偏。 */
  {
    const realFind = authMod.auth.findRoom;
    // 9 人桌 · 60 分钟：findRoom 返回什么就带什么
    authMod.auth.findRoom = roomNo => Promise.resolve(
      roomNo === '778899'
        ? { room_no: '778899', max_players: 9, duration_min: 60, status: 'active' }
        : null);
    global.__nav = null;
    await pageCtx.tryJoin('778899');
    ok(global.__nav && global.__nav.indexOf('room=778899') > 0, 'tryJoin 进桌跳转带房间号: ' + global.__nav);
    ok(global.__nav && global.__nav.indexOf('max=9') > 0, 'tryJoin 进桌 URL 带云端房间人数 max=9: ' + global.__nav);
    ok(global.__nav && global.__nav.indexOf('dur=60') > 0, 'tryJoin 进桌 URL 带云端房间时长 dur=60: ' + global.__nav);
    // 房间不存在分支维持原文案
    toasts.length = 0;
    global.__nav = null;
    await pageCtx.tryJoin('000000');
    ok(toasts.indexOf('房间不存在或已结束') >= 0, '房间落空仍提示「房间不存在或已结束」');
    ok(global.__nav === null, '房间落空不跳转');
    authMod.auth.findRoom = realFind;
  }

  /* ---------- tryJoin 登录等待有 5s 上限（不空等卡死） ----------
   * 行为：app.globalData.ready 一直为 false 时，tryJoin 的登录等待 Promise 5 秒后兜底放行，
   *   不让用户对着「登录中…」转圈空等。此处用假时钟直接验证等待 Promise 带 setTimeout 兜底。 */
  {
    const origReady = __appSingleton.globalData.ready;
    __appSingleton.globalData.ready = false;
    const realFind = authMod.auth.findRoom;
    authMod.auth.findRoom = () => Promise.resolve({ room_no: '500001', max_players: 6, duration_min: 0, status: 'active' });
    global.__nav = null;
    const p = pageCtx.tryJoin('500001');
    // 等足够久（超过 5s 兜底 + findRoom），观察最终能进桌而非一直 pending
    await new Promise(r => setTimeout(r, 5800));
    ok(global.__nav && global.__nav.indexOf('room=500001') > 0,
      'ready 一直 false：5s 兜底放行后仍能进桌（不空等卡死）: ' + global.__nav);
    __appSingleton.globalData.ready = origReady;
    authMod.auth.findRoom = realFind;
  }

  /* ---------- 房间保留 7 天 + 复盘入口（新需求 2026-10-18） ----------
   * 行为：listMyRooms 返回 ended 房（expires_at 在未来）→ 列表标记为 ended、
   *   剩余天数 > 0、进入文案「复盘」、liveText「复盘 · 剩 X 天」；点卡片进房带 ended=1。 */
  {
    const realList = authMod.auth.listMyRooms;
    const expAt = new Date(NOW + 3 * 86400e3).toISOString();
    authMod.auth.listMyRooms = () => Promise.resolve([
      { room_no: '222222', mode: 'friend', max_players: 6, status: 'ended', expires_at: expAt, created_at: new Date(NOW - 3600e3).toISOString() }
    ]);
    await pageCtx.loadMyRooms();
    const er = dataStore.myRooms.find(r => r.roomNo === '222222');
    ok(!!er && er.ended === true, 'ended 房标记为 ended');
    ok(er && er.daysLeft === 3, 'ended 房剩余天数按 expires_at 计算: ' + (er && er.daysLeft));
    ok(er && er.enterLabel === '复盘', 'ended 房进入文案为「复盘」（区别于「继续/进入」）: ' + (er && er.enterLabel));
    ok(er && er.liveText.indexOf('复盘') >= 0, 'ended 房 liveText 含「复盘」: ' + (er && er.liveText));
    authMod.auth.listMyRooms = realList;

    // 点 ended 房卡片 → 进入带 ended=1（table 据此跳复盘浏览，不跑引擎）
    global.__nav = null;
    pageCtx.onEnterRoom({ currentTarget: { dataset: { room: '222222', ended: true, max: 6, dur: 0 } } });
    ok(global.__nav && global.__nav.indexOf('ended=1') > 0, 'ended 房进入带 ended=1: ' + global.__nav);
  }

  /* ---------- 结构守卫：auth 新 rpc 桥接 ---------- */
  {
    const authSrc = require('fs').readFileSync(require('path').join(MP, 'utils/auth.js'), 'utf8');
    ok(/poker_close_room/.test(authSrc), 'auth.closeRoom 走 rpc poker_close_room');
    ok(/poker_list_my_rooms/.test(authSrc), 'auth.listMyRooms 走 rpc poker_list_my_rooms');
    ok(/async saveHandReplay\(/.test(authSrc), 'auth 暴露 saveHandReplay（结算云端落库）');
    ok(/async listRoomReplays\(/.test(authSrc), 'auth 暴露 listRoomReplays（进房看复盘）');
    ok(/async purgeRoom\(/.test(authSrc), 'auth 暴露 purgeRoom（彻底清除 ended 房）');
    ok(/async findRoomForReplay\(/.test(authSrc), 'auth 暴露 findRoomForReplay（不限 status 查房）');
  }

  /* ---------- 结构守卫：迁移文件 5 个 rpc + 复盘表 + 7 天逻辑 ---------- */
  {
    const fs = require('fs');
    const migDir = require('path').join(MP, '..', 'migrations');
    const files = fs.readdirSync(migDir).filter(f => /002-room-retention-replay/.test(f));
    ok(files.length === 1, '存在房间保留迁移文件 002-room-retention-replay.sql');
    if (files.length === 1) {
      const m = fs.readFileSync(require('path').join(migDir, files[0]), 'utf8');
      ['poker_close_room', 'poker_save_hand_replay', 'poker_list_room_replays', 'poker_list_my_rooms', 'poker_purge_room']
        .forEach(n => ok(m.indexOf(n) >= 0, '迁移含 rpc ' + n));
      ok(/poker_hand_replays/.test(m), '迁移新建复盘表 poker_hand_replays');
      ok(/expires_at/.test(m), '迁移为 poker_rooms 加 expires_at 列');
      ok(/interval '7 days'/.test(m), 'close_room 有对战→ ended + 7 天逻辑');
    }
  }

  /* ---------- 结构守卫：基础表 DDL（000-base-tables.sql）落地 ----------
   * 001/002 的 rpc 都假设 4 张基础表 + RLS 已存在（poker_profiles/records/rooms/room_seats），
   * 但此前仓库里没有它们的 CREATE TABLE DDL——换云端应用重跑时表都不存在，rpc 全报
   * "relation does not exist"。此处守卫 000 迁移文件存在且含 4 表建表语句。 */
  {
    const fs = require('fs');
    const migDir = require('path').join(MP, '..', 'migrations');
    const f = fs.readdirSync(migDir).filter(x => /000-base-tables/.test(x));
    ok(f.length === 1, '存在基础表迁移文件 000-base-tables.sql');
    if (f.length === 1) {
      const m = fs.readFileSync(require('path').join(migDir, f[0]), 'utf8');
      ['CREATE TABLE IF NOT EXISTS public.poker_profiles',
       'CREATE TABLE IF NOT EXISTS public.poker_records',
       'CREATE TABLE IF NOT EXISTS public.poker_rooms',
       'CREATE TABLE IF NOT EXISTS public.poker_room_seats']
        .forEach(t => ok(m.indexOf(t) >= 0, '000 迁移含 ' + t));
      // RLS + owner 策略是隔离基础
      ok(/ENABLE ROW LEVEL SECURITY/.test(m), '000 迁移启用 RLS');
      ok(/auth\.uid\(\)/.test(m), '000 迁移含 auth.uid() 默认值/策略');
    }
  }

  /* ---------- 结构守卫：table 对 ended=1 跳复盘；replay 房间模式 ---------- */
  {
    const tableSrc = require('fs').readFileSync(require('path').join(MP, 'pages/table/table.js'), 'utf8');
    ok(/ended === '1'[\s\S]*?redirectTo[\s\S]*?replay/.test(tableSrc),
      'table 对 ended=1 重定向到 replay 页（不跑引擎）');
    const replaySrc = require('fs').readFileSync(require('path').join(MP, 'pages/replay/replay.js'), 'utf8');
    ok(/_enterRoomMode/.test(replaySrc), 'replay 页有房间复盘模式 _enterRoomMode');
    ok(/listRoomReplays/.test(replaySrc), 'replay 页调 auth.listRoomReplays 拉全部复盘');
  }

  /* ---------- 结构守卫：L2 replay 拉取失败不再静默吞（与「暂无」可区分） ----------
   * _enterRoomMode 的 catch 此前 `rows = []` 无日志：网络失败与非房主查无记录
   * 不可区分，用户只看到「暂无复盘（仅房主可看）」误以为没资格。守卫三条：
   *   ① catch 内 console.error 留痕（stage=room-replays + room + err）；
   *   ② 失败态写 data.roomLoadError（进房时置 false，catch 置 true）；
   *   ③ wxml 按 roomLoadError 显示「加载失败」空态，「暂无复盘」态排除 roomLoadError。 */
  {
    const fs = require('fs');
    const replaySrc = fs.readFileSync(require('path').join(MP, 'pages', 'replay', 'replay.js'), 'utf8');
    const replayWxml = fs.readFileSync(require('path').join(MP, 'pages', 'replay', 'replay.wxml'), 'utf8');
    const roomModeAt = replaySrc.indexOf('_enterRoomMode(room)');
    ok(roomModeAt >= 0, 'replay.js 可定位 _enterRoomMode(room) 函数体');
    if (roomModeAt >= 0) {
      const seg = replaySrc.slice(roomModeAt, roomModeAt + 1600);
      ok(/catch\s*\(\s*e\s*\)\s*\{[\s\S]{0,300}?console\.error/.test(seg),
        '_enterRoomMode 的 catch 内 console.error 留痕（不静默吞拉取失败）');
      ok(/stage:\s*'room-replays'/.test(seg), '失败日志带 stage=room-replays（room + err 一并结构化）');
      ok(/roomLoadError:\s*true/.test(seg) && /roomLoadError:\s*false/.test(seg),
        'roomLoadError 状态：失败置 true，成功/空列表路径置 false（wxml 按此区分空态文案）');
    }
    ok(replayWxml.indexOf('复盘加载失败') >= 0,
      'replay.wxml 有加载失败空态文案「复盘加载失败」');
    ok(/\{\{!roomLoading && !roomLoadError && roomHandCount === 0\}\}/.test(replayWxml),
      '「暂无复盘」空态排除 roomLoadError（失败不再伪装成「仅房主可看」）');
  }

  /* ---------- 结构守卫：L5a tryJoin 等待块两个定时器都清理 ----------
   * 旧实现成功路径只 clear 了 interval，5s 兜底的 setTimeout 残留约 5 秒——
   * 虽无逻辑危害（resolve 幂等），违反「轮询/定时器要配对清理」约定。
   * 行为难测（要劫持全局定时器观察 clear 调用），静态守卫兜底。 */
  {
    const idxSrc = require('fs').readFileSync(require('path').join(MP, 'pages', 'index', 'index.js'), 'utf8');
    const at = idxSrc.indexOf('if (!app.globalData.ready) {');
    ok(at >= 0, 'index.js 可定位 tryJoin 的登录等待块');
    if (at >= 0) {
      const seg = idxSrc.slice(at, at + 1200);
      ok(/clearInterval\(/.test(seg) && /clearTimeout\(/.test(seg),
        'tryJoin 登录等待块同时清理 interval 与 timeout（成功与超时路径都要清）');
      ok(/let done = false/.test(seg) && /if \(!done\)/.test(seg),
        '等待块用 done 标记防双 resolve（interval 先命中后 timeout 再触发不重复 resolve）');
    }
  }

  /* ---------- 结构守卫：L5b profile 登录未就绪不拉云端（onCloudReady + ready 守卫） ----------
   * profile 页此前没有 onCloudReady：onShow 早于 app.login 完成时 globalData.profile
   * 为 null，照常 loadRecords → 云端无会话报错 → 弹「读取战绩失败」。守卫：
   *   ① 有 onCloudReady 方法（app.login finally 遍历页面回调）；
   *   ② loadFromCloud 开头有 ready 守卫（未登录只置 loading，不碰云端、不清本地数据）。 */
  {
    const fs2 = require('fs');
    const profSrc = fs2.readFileSync(require('path').join(MP, 'pages', 'profile', 'profile.js'), 'utf8');
    ok(/onCloudReady\(\)\s*\{/.test(profSrc), 'profile.js 有 onCloudReady（登录完成后补拉云端）');
    ok(/onCloudReady\(\)\s*\{[\s\S]{0,120}?this\.loadFromCloud\(\)/.test(profSrc),
      'onCloudReady 触发 loadFromCloud（登录就绪即拉档案与战绩）');
    const loadAt = profSrc.indexOf('async loadFromCloud()');
    ok(loadAt >= 0, 'profile.js 可定位 loadFromCloud 方法体');
    if (loadAt >= 0) {
      const seg = profSrc.slice(loadAt, loadAt + 900);
      ok(/!app\.globalData \|\| !app\.globalData\.ready[\s\S]{0,200}?return/.test(seg),
        'loadFromCloud 开头有 ready 守卫：登录未完成只置 loading 并 return（不碰云端）');
      ok(/setData\(\{ loading: true \}\)/.test(seg),
        'ready 守卫置 loading=true（登录完成后由 onCloudReady 补拉再收起）');
    }
  }

  if (failures.length === 0) {
    console.log('首页逻辑测试全部通过：' + passes + ' 项断言 ✓');
    process.exit(0);
  } else {
    console.log('通过 ' + passes + ' 项，失败 ' + failures.length + ' 项：');
    failures.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f));
    process.exit(1);
  }
})();
