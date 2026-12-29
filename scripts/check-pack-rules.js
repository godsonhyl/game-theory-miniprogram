/**
 * 打包/上传排除清单 —— 漂移校验（单一来源的「警察」）
 *
 * 排除清单唯一来源是 scripts/pack-rules.js；project.config.json 是静态 JSON
 * 没法 require 模块，就用本校验拦漂移：
 *   1. project.config.json 的 packOptions.ignore 必须与 pack-rules.devtoolsIgnores()
 *      完全一致（多一项少一项都算失败）；
 *   2. 测试文件已统一挪到仓库根 tests/（2026-12-29 目录整理）：miniprogram/ 下
 *      不得再出现 test-*.js（开发时误放回打包目录会直接进包）；tests/ 下的每个
 *      test-*.js 必须已登记进 npm scripts（防止新增测试漏跑）；
 *   3. 云 SDK 产物必须不在任何排除清单里（排除 = 体验版白屏，历史事故）。
 *      形态已变过一次：miniprogram_npm/（构建 npm 产物）→ utils/vendor/（内联）。
 *
 * 用法：node scripts/check-pack-rules.js（纳进 npm test）
 */
const fs = require('fs');
const path = require('path');
const RULES = require('./pack-rules');

let failures = [];
let passes = 0;
function ok(cond, label) {
  if (cond) passes++;
  else failures.push(label);
}

/* ---------- 1) project.config.json 与单一来源逐项一致 ---------- */
const cfgPath = path.join(__dirname, '..', 'project.config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const expect = RULES.devtoolsIgnores();
const actual = (cfg.packOptions && cfg.packOptions.ignore) || [];
ok(JSON.stringify(actual) === JSON.stringify(expect),
  'project.config.json packOptions.ignore 与 pack-rules 一致' +
  (JSON.stringify(actual) === JSON.stringify(expect) ? '' :
    '\n        JSON 实际: ' + JSON.stringify(actual) + '\n        规则期望: ' + JSON.stringify(expect)));

/* ---------- 2) 测试文件在 tests/，打包目录不得残留 test-*.js ----------
 * 递归扫描 miniprogram/ 全部子目录：此前只扫顶层，miniprogram/pages/... 等
 * 子目录里误放的 test-*.js 发现不了，照样会进开发者工具包 / 上传包。 */
const MP = path.join(__dirname, '..', 'miniprogram');
const TESTS = path.join(__dirname, '..', 'tests');
const walkTestFiles = (dir) => {
  let found = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return found; }
  names.forEach(n => {
    if (n === 'node_modules' || n === 'miniprogram_npm') return;   // 不会有 test-，跳过省时
    const full = path.join(dir, n);
    let st;
    try { st = fs.statSync(full); } catch (e) { return; }
    if (st.isDirectory()) found = found.concat(walkTestFiles(full));
    else if (n.startsWith('test-') && n.endsWith('.js')) found.push(path.relative(MP, full));
  });
  return found;
};
const onDisk = walkTestFiles(MP).sort();
ok(onDisk.length === 0,
  'miniprogram/ 下（含子目录）无 test-*.js（测试已统一挪到 tests/，残留会进开发者工具包）' +
  (onDisk.length ? '（残留：' + onDisk.join(', ') + '）' : ''));
const testFiles = fs.existsSync(TESTS)
  ? fs.readdirSync(TESTS).filter(n => n.startsWith('test-') && n.endsWith('.js')).sort()
  : [];
ok(testFiles.length > 0, 'tests/ 目录存在且有 test-*.js 测试文件');
const pkgScripts = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).scripts || {}; }
  catch (e) { return {}; }
})();
const allTestScripts = JSON.stringify(pkgScripts);
const unregistered = testFiles.filter(n => allTestScripts.indexOf('tests/' + n) < 0);
ok(unregistered.length === 0,
  'tests/ 下的 test-*.js 全部已登记进 package.json 的 npm scripts（新增测试漏登记会漏跑）' +
  (unregistered.length ? '（漏登记：' + unregistered.join(', ') + '）' : ''));

/* ---------- 3) 云 SDK 产物绝不被排除（历史事故：排除 = 体验版白屏） ---------- */
// 2026-10-17 起 SDK 以构建产物内联在 miniprogram/utils/vendor/workbuddy-cloud-sdk.js
// （去掉「构建 npm」环节，换机器 clone 即可上传）；早期形态是 npm 依赖 + 微信
// 「构建 npm」生成的 miniprogram_npm/。两种形态都不能进任何排除清单。
const allIgnores = [].concat(
  actual.map(x => x.value),
  RULES.ciIgnores()
);
ok(allIgnores.every(v => String(v).indexOf('miniprogram_npm') === -1),
  'miniprogram_npm 不在任何排除清单（SDK 的历史形态，排除会导致体验版白屏）');
ok(allIgnores.every(v => String(v).indexOf('vendor') === -1),
  'utils/vendor 不在任何排除清单（云 SDK 内联产物，排除会令 require 失败白屏）');
// pack.js 是按 basename 逐段调 shouldExclude 的，这两段都必须放行
ok(fs.existsSync(path.join(MP, 'utils/vendor/workbuddy-cloud-sdk.js')),
  '云 SDK 内联产物存在：miniprogram/utils/vendor/workbuddy-cloud-sdk.js');
ok(!RULES.shouldExclude('vendor') && !RULES.shouldExclude('workbuddy-cloud-sdk.js'),
  'shouldExclude 放行 vendor 目录与其下的 SDK 文件（pack.js 按 basename 逐段判定）');

/* ---------- 4) pack.js / upload.js 确实接上了单一来源 ---------- */
const packSrc = fs.readFileSync(path.join(__dirname, '..', 'pack.js'), 'utf8');
ok(packSrc.indexOf('pack-rules') >= 0 && packSrc.indexOf('shouldExclude') >= 0,
  'pack.js 通过 pack-rules.shouldExclude 排除');
const uploadSrc = fs.readFileSync(path.join(__dirname, '..', 'upload.js'), 'utf8');
ok(uploadSrc.indexOf('pack-rules') >= 0 && uploadSrc.indexOf('RULES.ciIgnores()') >= 0,
  'upload.js 通过 pack-rules.ciIgnores 排除');

/* ---------- 5) 入包前必须规范化行尾（.gitattributes 只管入库，管不到工作区） ---------- */
// 事故背景：仓库有 `* text=auto eol=lf` 保证入库是 LF，但 Windows 编辑器仍会把
// 工作区写成 CRLF，而 pack.js 读的正是工作区 → 包内行尾与仓库不一致。
// 后果：解压后与仓库 diff 整片红，分不清是真改动还是行尾噪音。
ok(/text=auto eol=lf/.test(
    fs.readFileSync(path.join(__dirname, '..', '.gitattributes'), 'utf8')),
  '.gitattributes 锁定 LF（* text=auto eol=lf）');
// 语义守卫：锁死 pack.js 里的 CRLF→LF 转换与去 BOM 两步都还在
ok(/replace\(\/\\r\\n\/g, '\\n'\)/.test(packSrc) && /replace\(\/\\r\/g, '\\n'\)/.test(packSrc),
  'pack.js 入包前把 CRLF / 裸 CR 统一转 LF');
ok(/0xEF && .*0xBB && .*0xBF/.test(packSrc),
  'pack.js 入包前剥掉 UTF-8 BOM（wcc 对 BOM 比对 CRLF 更敏感）');
// 体积报数口径：必须用规范化后的实际字节，而非 files[].size
ok(/entries\.reduce\(\(s, e\) => s \+ e\.data\.length, 0\)/.test(packSrc),
  'pack.js 体积按规范化后的实际入包字节统计（与 limit 判定的原始 size 口径不同）');

/**
 * ---- 发布体积守卫（2026-10-20：微信上传 errcode 80051 = 源码包超限）----
 * WorkBuddy 的「发布」按 miniprogram/ 目录整包上传，**不套用** pack.js 的排除
 * 清单。历史上 miniprogram/node_modules（86MB 构建残留）把上传包撑到 88MB，
 * 微信直接 80051（source size exceed limit），前端只显示「发布失败」。
 * 这里钉死两条：① 发布目录里不许出现 node_modules；② 源码总字节 < 2MB。
 */
{
  const mpRoot = path.join(__dirname, '..', 'miniprogram');
  ok(!fs.existsSync(path.join(mpRoot, 'node_modules')),
    'miniprogram/ 下无 node_modules（整包上传会算进去 → 80051 发布失败）');
  let bytes = 0;
  const walk = dir => {
    fs.readdirSync(dir).forEach(name => {
      if (name === 'node_modules') return;
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else bytes += st.size;
    });
  };
  if (fs.existsSync(mpRoot)) walk(mpRoot);
  ok(bytes < 2 * 1024 * 1024,
    'miniprogram/ 源码体积 ' + (bytes / 1048576).toFixed(2) + ' MB < 2MB（微信主包上限）');
  /* ---- vendor SDK 单文件守卫（2026-10-20：发布失败 80051 的真凶）----
   * 发布器 babel 到 iOS10 会把文件放大约 1.37×（compact:false 且保留注释）；
   * 微信单文件上限 512KB。SDK 原始 507KB → babel 530KB → 80051「发布失败」。
   * 现在 vendor 已去注释（约 280KB → babel 385KB）。阈值 360KB：
   * 360×1.37≈493KB < 512KB，留余量。超了跑 `node scripts/minify-vendor.js`。 */
  const vendor = path.join(__dirname, '..', 'miniprogram', 'utils', 'vendor', 'workbuddy-cloud-sdk.js');
  if (fs.existsSync(vendor)) {
    const vs = fs.statSync(vendor).size;
    ok(vs < 360 * 1024,
      'vendor SDK ' + (vs / 1024).toFixed(1) + 'KB < 360KB（babel 后 <512KB 单文件上限，否则 80051）');
  }
}

console.log('\n' + '='.repeat(52));
console.log('打包排除清单校验（单一来源：scripts/pack-rules.js）');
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
