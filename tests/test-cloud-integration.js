/**
 * 云服务接入自检
 *
 * 校验项来自 cloud-service skill 的完成标准：
 *  - 每个客户端调用点都传了 publicConfig 的 endpoint 与 publishableKey
 *  - 使用小程序专用工厂，未混用 web 根入口
 *  - 未手写 /.cloud/** 请求
 *  - 登录走 wx.login + signInWithWechat(code, appid)，无匿名登录
 *  - 插入未携带 owner_id
 *  - app.json 开启 lazyCodeLoading，页面四件套齐全
 *  - 隐私清单存在
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'miniprogram');  // 小程序源码根（测试已统一挪到 tests/）
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const has = (f, s) => read(f).indexOf(s) >= 0;

let pass = 0;
const fails = [];
function ok(cond, label) {
  if (cond) pass++; else fails.push(label);
}

console.log('='.repeat(52));
console.log('云服务接入自检');
console.log('='.repeat(52));

/* ---- app.json ---- */
const appJson = JSON.parse(read('app.json'));
ok(appJson.lazyCodeLoading === 'requiredComponents',
  'app.json 开启 lazyCodeLoading = "requiredComponents"');
console.log('lazyCodeLoading :', appJson.lazyCodeLoading);
console.log('页面数          :', appJson.pages.length);

let allFiles = true;
appJson.pages.forEach(p => {
  ['js', 'json', 'wxml', 'wxss'].forEach(ext => {
    if (!fs.existsSync(path.join(ROOT, p + '.' + ext))) {
      allFiles = false;
      fails.push('缺少页面文件 ' + p + '.' + ext);
    }
  });
});
ok(allFiles, '所有页面四件套齐全');

/* ---- 隐私清单 ---- */
// ⚠️ 应用 ID 不能写死：云端应用会被整体替换（2026-10-17 远端就把公钥换过一次，
// 换到的新应用尚未授权，真机登录报「小程序未授权给 WorkBuddy」）。写死时
// 这条断言会一直去校验「已经不用的那个应用」的清单并永远通过——典型的测试盲区：
// 客户端早就换了应用，测试还在绿。改为从 cloud.js 的 publishableKey 反解应用 ID。
const cloudSrc = read('utils/cloud.js');
const keyMatch = cloudSrc.match(/wbpk_([A-Za-z0-9]+)_/);
const appId = keyMatch ? keyMatch[1] : '';
ok(!!appId, 'cloud.js 的 publishableKey 可反解出应用 ID（实际 ' + (appId || '解析失败') + '）');
// 平台按应用下发的真实清单（.wbapp_<appId>.privacy.json）被 .gitignore 排除（不进版本库），
// 缺失属环境问题。但「代码调用 vs 声明」的比对不能随之漂移——clean checkout 上跳过
// 会让断言数漂移、且漏报无人发现。故：仓库内放一份与真实清单同内容的基准夹具
// tests/fixtures/privacy.json（进版本库），比对永远对着夹具跑；本机若存在按应用
// 下发的真实清单，再提示与当前应用是否对应（环境提示，不参与断言数）。
const FIXTURE_PRIV = path.join(__dirname, 'fixtures', 'privacy.json');
const privFiles = fs.readdirSync(ROOT).filter(f => /^\.wbapp_[A-Za-z0-9]+\.privacy\.json$/.test(f));
const curFile = appId ? '.wbapp_' + appId + '.privacy.json' : '';
const staleFiles = privFiles.filter(f => f !== curFile);
const localPrivPath = privFiles.indexOf(curFile) >= 0 ? path.join(ROOT, curFile) : '';
console.log('当前应用        :', appId || '解析失败');
console.log('本机隐私清单    :', localPrivPath || '未随应用下发（.gitignore 已排除，属正常）');
if (staleFiles.length) {
  console.log('[WARN] 存在非当前应用的隐私清单（疑似旧应用残留，可清理）：' + staleFiles.join(', '));
}
// 本机真实清单与夹具内容若有出入要及时同步夹具（以真实下发为准——同一应用
// 平台重新下发时可能调整文案），但文案差异只告警：比对断言跑在夹具上保持稳定。
if (localPrivPath) {
  try {
    const local = JSON.parse(fs.readFileSync(localPrivPath, 'utf8'));
    const fixture = JSON.parse(fs.readFileSync(FIXTURE_PRIV, 'utf8'));
    const lKeys = local.map(x => Object.keys(x)[0]).join(',');
    const fKeys = fixture.map(x => Object.keys(x)[0]).join(',');
    if (lKeys !== fKeys) {
      console.log('[WARN] 本机清单声明项与 tests/fixtures/privacy.json 不一致，请同步夹具：本机=' + lKeys + ' 夹具=' + fKeys);
    } else {
      console.log('本机清单与夹具声明项一致（Clipboard/UserInfo）');
    }
  } catch (e) {
    console.log('[WARN] 本机清单或夹具解析失败：' + e.message);
  }
}
// 比对源：仓库夹具（永远存在）。
const privPath = FIXTURE_PRIV;

/* ---- 云客户端 ---- */
console.log('-'.repeat(52));
const cloudJs = read('utils/cloud.js');
ok(has('utils/cloud.js', 'createMiniProgramWorkBuddyCloud'), '使用小程序专用工厂');
ok(has('utils/cloud.js', 'endpoint:'), '初始化传入 endpoint');
ok(has('utils/cloud.js', 'publishableKey:'), '初始化传入 publishableKey');
ok(has('utils/cloud.js', 'createDiagnosticWx(wx)'), '注入诊断 wx');
ok(!/[^i]\bcreateWorkBuddyCloud\s*\(/.test(cloudJs), '未混用 web 根入口工厂');
// 剥离注释后再检查，避免把「不要手写 /.cloud/**」这类警示语误判为真实请求
const stripComments = src => src
  .replace(/\/\*[\s\S]*?\*\//g, '')   // 块注释
  .replace(/(^|[^:])\/\/.*$/gm, '$1'); // 行注释（避免误伤 http://）
ok(stripComments(cloudJs).indexOf('/.cloud/') < 0,
  '未手写 /.cloud/** 请求（已排除注释）');
ok(!/anonKey|Authorization\s*[:=]\s*['"]/.test(cloudJs), '未硬编码 anonKey 或 Authorization');
console.log('云客户端        : 检查完毕');

/* ---- 登录 ---- */
const authJs = read('utils/auth.js');
ok(has('utils/auth.js', 'wx.login'), '登录调用 wx.login');
ok(has('utils/auth.js', 'signInWithWechat(code, appid)'), '调用 signInWithWechat(code, appid)');
ok(has('utils/auth.js', 'getAccountInfoSync().miniProgram.appId'), '从运行时读取 appid');
ok(!/appid\s*[:=]\s*['"]wx/.test(authJs), '未硬编码 appid');
ok(authJs.indexOf('signInAnonymously') < 0, '未使用匿名登录');
ok(!authJs.includes('@cloudbase/js-sdk'), '未引入 @cloudbase/js-sdk');
ok(stripComments(authJs).indexOf('/.cloud/') < 0,
  '登录模块未手写 /.cloud/** 请求');
console.log('登录模块        : 检查完毕');

/* ---- 数据库写入 ---- */
// insert 语句里不得出现 owner_id（由 DEFAULT auth.uid() 填充）
const insertBodies = authJs.match(/\.insert\(\s*\{[^}]*\}\s*\)/g) || [];
let ownerLeak = false;
insertBodies.forEach(b => { if (b.indexOf('owner_id') >= 0) ownerLeak = true; });
// 服务端权威化第一期：saveRecord 走 rpc，auth.js 的 .insert 减少（只剩 ensureProfile 建档）。
// 003 收口后 createRoom 也走 rpc（poker_create_room），房间表直插通道被 REVOKE 收回，
// 客户端不再能直接 insert poker_rooms——insert 调用只剩建档一条，其余全归 rpc。
ok(insertBodies.length >= 1, '存在 insert 调用（建档必须保留，其余写操作走 rpc）');
ok(!ownerLeak, 'insert 未携带 owner_id（由数据库 DEFAULT 填充）');
// “owner 由服务端决定”此前是恒真断言（… || true），已删掉恒真兜底。真实的守卫有两条：
//   ① 客户端 insert 片段不含 owner_id（上面 ownerLeak 断言已覆盖）；
//   ② 服务端确有 DEFAULT auth.uid()：migrations/000-base-tables.sql 里 4 张基础表
//      的 owner_id 列都必须带 DEFAULT auth.uid()，否则换新应用重建库时插入会失败。
const migBaseSql = fs.readFileSync(
  path.join(__dirname, '..', 'migrations', '000-base-tables.sql'), 'utf8');
ok((migBaseSql.match(/owner_id\s+text NOT NULL DEFAULT auth\.uid\(\)/g) || []).length >= 4,
  '000 迁移里 4 张基础表的 owner_id 都带 DEFAULT auth.uid()（owner 由服务端决定）');
console.log('insert 语句数   :', insertBodies.length, '| owner_id 泄漏:', ownerLeak ? '有 ✗' : '无 ✓');

/* ---- 服务端权威化第一期守卫 ---- */
// 1. auth.js 的 4 个写入口全部走 rpc（不再直接 insert/update profiles 的关键列）
ok(has('utils/auth.js', 'poker_claim_daily'), 'auth.js 走 rpc: poker_claim_daily');
ok(has('utils/auth.js', 'poker_claim_hands'), 'auth.js 走 rpc: poker_claim_hands');
ok(has('utils/auth.js', 'poker_consume_room_card'), 'auth.js 走 rpc: poker_consume_room_card');
ok(has('utils/auth.js', 'poker_record_hand'), 'auth.js 走 rpc: poker_record_hand');
// 2. 003 原子建房：auth.createRoom 也走 rpc，不再直插 poker_rooms
ok(has('utils/auth.js', 'poker_create_room'), 'auth.js 走 rpc: poker_create_room（003 原子建房，免卡直插通道收回）');
// 2. auth.js 不再直接 update room_cards/total_hands/bonus_base/last_checkin（列权限收口）
//    仅 nickname/avatar 允许客户端 update（updateProfile/saveNickname 路径）
const restrictedCols = ['room_cards', 'total_hands', 'total_wins', 'total_net', 'bonus_base', 'last_checkin'];
// 剥离注释后检查 .update({...}) 的 patch 字段不含受限列
const authSrcStripped = stripComments(authJs);
let restrictedLeak = false;
restrictedCols.forEach(col => {
  // 匹配 .update({ ... col ... }) 里的列名（作为 key 出现）
  const re = new RegExp('\\.update\\(\\s*\\{[^}]*\\b' + col + '\\b[^}]*\\}', 'm');
  if (re.test(authSrcStripped)) restrictedLeak = true;
});
ok(!restrictedLeak,
  'auth.js 不再直接 update 受限列（room_cards/total_hands/total_wins/total_net/bonus_base/last_checkin）——列权限收口');
// 3. auth.js 不再暴露 today() 方法 / grantRoomCards 方法（已被 rpc 收编）
ok(!/today\s*\(\s*\)\s*\{/.test(authSrcStripped), 'auth.js 不再定义 today() 方法（客户端日期已删）');
ok(!/grantRoomCards\s*\(/.test(authSrcStripped), 'auth.js 不再定义 grantRoomCards（已被 rpc 收编）');
console.log('rpc 写入口        : 5 函数已切 rpc（含 003 poker_create_room）| 列权限收口:', restrictedLeak ? '有泄漏 ✗' : '无 ✓');

/* ---- wx.* 隐私接口 ---- */
console.log('-'.repeat(52));
const PRIVACY_MAP = {
  'setClipboardData': 'Clipboard', 'getClipboardData': 'Clipboard',
  'getLocation': 'Location', 'getFuzzyLocation': 'Location', 'startLocationUpdate': 'Location',
  'chooseLocation': 'ChooseLocation', 'chooseAddress': 'Address',
  'chooseInvoice': 'Invoice', 'chooseLicensePlate': 'LicensePlate',
  'getWeRunData': 'RunData', 'chooseImage': 'Album', 'chooseMedia': 'Album',
  'chooseVideo': 'Album', 'saveImageToPhotosAlbum': 'AlbumWriteOnly',
  'startRecord': 'Record', 'chooseMessageFile': 'MessageFile',
  'addPhoneContact': 'Contact', 'addPhoneCalendar': 'CalendarWriteOnly',
  'openBluetoothAdapter': 'BlueTooth', 'startAccelerometer': 'Accelerometer',
  'startCompass': 'Compass', 'startDeviceMotionListening': 'DeviceMotion',
  'startGyroscope': 'Gyroscope'
};

// 扫描源码里出现的 wx.* 调用（剥离注释 + 跳过 vendor 内联 SDK）：
//   注释里的 wx.request 只是警示语举例，不是真实调用；utils/vendor 是内联的
//   WorkBuddy SDK 源码（SDK 内部实现，不代表小程序业务直接调用隐私接口）。
//   不剥不跳会让 called 集合混入 request/getUserProfile 等假阳性。
const jsFiles = [];
(function walk(dir) {
  fs.readdirSync(dir).forEach(name => {
    if (name === 'node_modules' || name === 'miniprogram_npm' || name === 'vendor') return;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full);
    else if (name.endsWith('.js')) jsFiles.push(full);
  });
})(ROOT);

const called = new Set();
jsFiles.forEach(f => {
  const src = stripComments(fs.readFileSync(f, 'utf8'));
  const m = src.match(/wx\.[a-zA-Z]+/g) || [];
  m.forEach(x => called.add(x.slice(3)));
});
console.log('源码 wx.* 调用  :', Array.from(called).sort().join(', '));

const expectedKeys = new Set();
called.forEach(api => {
  if (PRIVACY_MAP[api]) expectedKeys.add(PRIVACY_MAP[api]);
});

// wxml 中的 open-type 也算
jsFiles.length && fs.readdirSync(path.join(ROOT, 'pages'), { recursive: true })
  .filter(n => String(n).endsWith('.wxml'))
  .forEach(n => {
    const src = fs.readFileSync(path.join(ROOT, 'pages', String(n)), 'utf8');
    if (src.indexOf('open-type="chooseAvatar"') >= 0) expectedKeys.add('UserInfo');
    if (src.indexOf('open-type="getPhoneNumber"') >= 0) expectedKeys.add('PhoneNumber');
    if (/<input[^>]*type="nickname"/.test(src)) expectedKeys.add('UserInfo');
  });

// 比对源改为仓库夹具（永远存在、进版本库），断言数在 clean checkout 上稳定。
const declared = (JSON.parse(fs.readFileSync(privPath, 'utf8')) || []).map(x => Object.keys(x)[0]);

console.log('代码应声明      :', Array.from(expectedKeys).join(', ') || '(无)');
console.log('清单已声明      :', declared.join(', ') || '(无)');
console.log('比对源          : tests/fixtures/privacy.json（进版本库；本机真实清单只做环境提示）');

Array.from(expectedKeys).forEach(k => {
  ok(declared.indexOf(k) >= 0, '隐私清单声明了 ' + k);
});
declared.forEach(k => {
  ok(expectedKeys.has(k), '隐私清单未多报 ' + k);
});
// 一条不漏、一条不多
ok(declared.length === expectedKeys.size,
  '隐私声明数量一致：代码 ' + expectedKeys.size + ' 项 vs 清单 ' + declared.length + ' 项');

/* ---- 输出 ---- */
console.log('='.repeat(52));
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
