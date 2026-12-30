/**
 * 房卡逻辑仿真测试
 *
 * 覆盖「房卡不足怎么办」这条路径：
 *  - 发放（每日领取 / 对局奖励）与扣减（创建房间）全部走 rpc（服务端权威化第一期）
 *  - 建房原子化（003 收口）：auth.createRoom 走 rpc poker_create_room，
 *    验卡 + 生成房间号 + insert poker_rooms + 扣卡 + 记流水同一事务完成
 *  - 每日只能领一次（rpc 幂等：唯一约束 (owner_id, token='daily:<日期>')）
 *  - 对局奖励按累计手数发放且有单次上限，FOR UPDATE 抢占并发只发一批
 *  - 并发双领防护：rpc 在服务端事务内原子完成，客户端不再有「两段提交」中间态
 *  - 战绩累计统计：rpc 在同一函数内 insert 流水 + update 档案，并发不丢手
 *  - 扣卡幂等：同 token 重发不二次扣
 *  - 流水落表：poker_card_ledger 有对应 reason 的记录（delta/reason/token/balance_after）
 *  - 首页有可点的领卡入口（WXML 静态检查）
 *
 * ⚠️ 与真实 SQL 契约对齐（migrations/001 + 003）：
 *  - 表名是 poker_card_ledger（不是文档旧名 poker_card_grants），列模型也不同：
 *      (id, owner_id, delta, reason, token, balance_after, created_at)
 *    reason ∈ consume_room | daily | hand_bonus；正=发卡、负=扣卡；token 为幂等键。
 *  - rpc 返回契约（关键：已领过 / 不够领仍是 ok:true,gained:0,reason，不是 ok:false）：
 *      poker_claim_daily 重复 → {ok:true, gained:0, roomCards, reason:'今日已领取'}
 *      poker_claim_daily 成功 → {ok:true, gained:2, roomCards}
 *      poker_claim_hands 不足 → {ok:true, gained:0, roomCards, reason:'还差 N 手'}
 *      poker_claim_hands 成功 → {ok:true, gained:n, roomCards}
 *      poker_consume 不足 → {ok:false, reason:'房卡不足'}
 *      poker_consume 幂等命中 → {ok:true, roomCards, reason:'幂等命中'}
 *      poker_consume 成功 → {ok:true, roomCards}
 *    首页 index.js 的领取 handler 据此改判 gained>0 而非 ok（避免给已领用户 toast「+0 张房卡」）。
 *  - 003 原子建房 rpc 契约（migrations/003-accounting-hardening.sql）：
 *      poker_create_room 房卡不足 → {ok:false, reason:'房卡不足', roomCards}（不建房间不扣卡）
 *      poker_create_room 成功 → {ok:true, room_no, roomCards, max_players, duration_min}
 *    语义：余额校验（FOR UPDATE）→ 生成 6 位房号（撞唯一约束重试 5 次）→
 *    insert poker_rooms → 扣 1 张卡 + 记流水（token=room_no，与 consume 同一
 *    幂等口径）→ 全在同一事务。客户端 index.js 建房后再调 consumeRoomCard(1,
 *    room_no) 是幂等确认（token 命中唯一索引 → 返回余额不二次扣）。
 *
 * 用内存版 cloud.database + rpc 派发模拟云端表与 PostgreSQL 函数，避免依赖真实网络。
 */
const path = require('path');
const Module = require('module');
// 测试统一放 tests/，小程序源码在 miniprogram/（MP 是源码根）
const MP = path.join(__dirname, '..', 'miniprogram');

let passes = 0;
const failures = [];
function ok(cond, label) {
  if (cond) passes++;
  else failures.push(label);
}
function eq(a, b, label) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x === y) passes++; else failures.push(label + '\n        got: ' + x + '\n        exp: ' + y);
}

/* ---------- mock 微信运行时 ---------- */
global.wx = {
  login: ({ success }) => success({ code: 'mock_code' }),
  showToast: () => {},
  showLoading: () => {},
  hideLoading: () => {},
  setStorageSync: () => {},
  getStorageSync: () => null,
  removeStorageSync: () => {}
};

/* ---------- 内存版云端数据库 ----------
 * 列模型对齐 migrations/001-server-authoritative-cards.sql 的 poker_card_ledger：
 *   (id bigserial, owner_id text, delta integer, reason text, token text, balance_after integer, created_at timestamptz)
 */
const store = {
  poker_profiles: [],
  poker_records: [],
  poker_rooms: [],
  poker_card_ledger: []
};
let seq = 1;
let ledgerSeq = 1;           // poker_card_ledger 的 id 序列

const DEFAULTS = {
  poker_profiles: { room_cards: 12, total_hands: 0, total_wins: 0, total_net: 0, last_checkin: '', bonus_base: 0 },
  // 000-base-tables.sql 的列基线：mode='friend' / status='active'（DEFAULTS 在
  // makeQuery 的 insert 分支套用；003 后客户端已不能直插此表，仅 rpc mock 用）
  poker_rooms: { mode: 'friend', max_players: 6, duration_min: 0, status: 'active' }
};

const MOCK_UID = 'mock_uid';
const CARD_RULES = { daily: 2, handsPerCard: 10, bonusCap: 5 };

/** mock 服务端日期（与 SQL 的 current_date 同格式，YYYY-M-D 不补零也对得上文本比较） */
function mockToday() {
  const d = new Date();
  const p = n => (n < 10 ? '0' : '') + n;
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function matches(row, filters) {
  return filters.every(f => {
    const v = row[f[0]];
    // PostgREST 语义：eq(NULL 列, 任何值) 永不命中；is(col, null) 命中 NULL 列
    if (f[1] === null) return v === null || v === undefined;
    // lt 过滤：字段值 < 指定值才命中（NULL 不命中，与 PostgREST 一致）
    if (f[2] === 'lt') return v !== null && v !== undefined && v < f[1];
    return v !== null && v !== undefined && String(v) === String(f[1]);
  });
}

const makeQuery = table => {
  const q = {
    _table: table, _op: 'select', _payload: null, _filters: [],
    _wantSelect: false, _single: false, _maybeSingle: false, _cols: '*',
    _order: null, _limit: null
  };
  q.select = cols => { q._cols = cols || '*'; q._wantSelect = true; return q; };
  q.insert = row => { q._op = 'insert'; q._payload = row; return q; };
  q.update = patch => { q._op = 'update'; q._payload = patch; return q; };
  q.eq = (a, b) => { q._filters.push([a, b]); return q; };
  q.is = (a, b) => { q._filters.push([a, b === null ? null : b]); return q; };
  q.lt = (a, b) => { q._filters.push([a, b, 'lt']); return q; };
  // .order/.limit 功能化：记录排序字段与截断条数，在 then 里真正执行
  // （之前是 no-op，listRecords 的游标分页依赖 .lt + .order + .limit 协作）
  q.order = (col, opts) => { q._order = { col: col, asc: !!(opts && opts.ascending) }; return q; };
  q.limit = n => { q._limit = n; return q; };
  q.single = () => { q._single = true; return q; };
  q.maybeSingle = () => { q._maybeSingle = true; return q; };

  // 任意链尾都能 await：then 里真正执行
  q.then = (resolve, reject) => {
    let out;
    try {
      const rows = store[table] || [];
      if (q._op === 'insert') {
        const row = Object.assign({ id: seq++, owner_id: MOCK_UID, created_at: new Date().toISOString() },
          DEFAULTS[table] || {}, q._payload);
        rows.push(row);
        out = { data: [row], error: null };
      } else if (q._op === 'update') {
        // PostgREST 语义：update 只改「全部过滤条件都命中」的行；
        // 乐观锁条件（如 .eq('last_checkin', 旧值)）不命中 → 0 行 → 上层判失败。
        // 命中后的新值以库中当前行为底再套 patch（模拟服务端读到-改回）。
        const hit = rows.filter(r => matches(r, q._filters));
        const hitIds = new Set(hit.map(r => r.id));
        rows.forEach(r => {
          if (hitIds.has(r.id)) Object.assign(r, q._payload);
        });
        out = { data: q._wantSelect ? rows.filter(r => hitIds.has(r.id)) : hit, error: null };
      } else {
        const hit = rows.filter(r => matches(r, q._filters));
        // select 分支：按 .order 指定字段排序（默认 created_at 降序未指定时保持原序）
        let sorted = hit;
        if (q._order) {
          sorted = hit.slice().sort((a, b) => {
            const av = a[q._order.col], bv = b[q._order.col];
            if (av === bv) return 0;
            if (av === null || av === undefined) return 1;
            if (bv === null || bv === undefined) return -1;
            return q._order.asc ? (av < bv ? -1 : 1) : (av < bv ? 1 : -1);
          });
        }
        // .limit 截断
        if (q._limit != null) sorted = sorted.slice(0, q._limit);
        out = { data: sorted, error: null };
      }
      if (q._maybeSingle) out = { data: out.data.length ? out.data[0] : null, error: null };
      if (q._single) {
        if (!out.data.length) out = { data: null, error: { message: 'no rows' } };
        else out = { data: out.data[0], error: null };
      }
    } catch (e) {
      out = { data: null, error: { message: e.message } };
    }
    return Promise.resolve(out).then(resolve, reject);
  };
  return q;
};

/* ---------- mock rpc 派发（模拟 4 个 PL/pgSQL SECURITY DEFINER 函数） ----------
 * 严格对齐 migrations/001-server-authoritative-cards.sql 的返回契约（见文件头注释）。
 */
function getProfile() {
  return store.poker_profiles.find(r => r.owner_id === MOCK_UID) || null;
}

const rpcHandlers = {
  /**
   * 每日领卡：幂等键 token = 'daily:<current_date>'，唯一约束冲突 = 今日已领。
   * 服务端定 current_date，客户端不传敏感日期。
   * 已领过返回 {ok:true, gained:0, reason:'今日已领取'}（注意 ok 仍为 true）。
   */
  poker_claim_daily(/* args */) {
    const p = getProfile();
    if (!p) return { data: null, error: { message: '档案不存在' } };

    const token = 'daily:' + mockToday();
    // 幂等：流水里已有 (owner_id, token) → 今日已领，返回 gained:0（ok 仍为 true）
    const exists = store.poker_card_ledger.some(
      g => g.owner_id === MOCK_UID && g.token === token
    );
    if (exists) {
      return { data: { ok: true, gained: 0, roomCards: p.room_cards, reason: '今日已领取' }, error: null };
    }

    // 插流水 + 发卡 + 置 last_checkin（同一事务）
    const bal = p.room_cards + CARD_RULES.daily;
    store.poker_card_ledger.push({
      id: ledgerSeq++, owner_id: MOCK_UID, delta: CARD_RULES.daily,
      reason: 'daily', token: token, balance_after: bal, created_at: new Date().toISOString()
    });
    p.room_cards = bal;
    p.last_checkin = mockToday();
    return { data: { ok: true, gained: CARD_RULES.daily, roomCards: bal }, error: null };
  },

  /**
   * 对局奖励：FOR UPDATE 抢占，拉档发卡。
   * mock 中 getProfile 返回引用，并发顺序调用天然串行化。
   * 不足时返回 {ok:true, gained:0, reason:'还差 N 手'}（注意 ok 仍为 true）。
   */
  poker_claim_hands(/* args */) {
    const p = getProfile();
    if (!p) return { data: null, error: { message: '档案不存在' } };

    const hands = p.total_hands || 0;
    const base = p.bonus_base || 0;
    const gained = Math.min(CARD_RULES.bonusCap, Math.floor((hands - base) / CARD_RULES.handsPerCard));
    if (gained <= 0) {
      const left = CARD_RULES.handsPerCard - ((hands - base) % CARD_RULES.handsPerCard);
      return { data: { ok: true, gained: 0, roomCards: p.room_cards, reason: '还差 ' + left + ' 手' }, error: null };
    }

    const newBase = base + gained * CARD_RULES.handsPerCard;
    const bal = p.room_cards + gained;
    p.bonus_base = newBase;
    p.room_cards = bal;
    store.poker_card_ledger.push({
      id: ledgerSeq++, owner_id: MOCK_UID, delta: gained,
      reason: 'hand_bonus', token: 'hands:' + String(newBase), balance_after: bal,
      created_at: new Date().toISOString()
    });
    return { data: { ok: true, gained: gained, roomCards: bal }, error: null };
  },

  /**
   * 建房扣卡：余额校验 + 扣减 + 流水 + token 幂等。
   * 不足返回 {ok:false, reason:'房卡不足'}；幂等命中返回 {ok:true, roomCards, reason:'幂等命中'}。
   */
  poker_consume_room_card(args) {
    const count = args.p_count || 1;
    const token = args.p_token || null;
    const p = getProfile();
    if (!p) return { data: null, error: { message: '档案不存在' } };

    // 幂等：同 token 已扣过 → 返回当前余额（ok 仍为 true）
    if (token) {
      const existing = store.poker_card_ledger.some(
        g => g.owner_id === MOCK_UID && g.token === token
      );
      if (existing) {
        return { data: { ok: true, roomCards: p.room_cards, reason: '幂等命中' }, error: null };
      }
    }

    // 余额校验（不足返回 ok:false）
    if (p.room_cards < count) {
      return { data: { ok: false, reason: '房卡不足', roomCards: p.room_cards }, error: null };
    }

    // 扣减 + 流水（同一事务）
    const bal = p.room_cards - count;
    p.room_cards = bal;
    store.poker_card_ledger.push({
      id: ledgerSeq++, owner_id: MOCK_UID, delta: -count,
      reason: 'consume_room', token: token, balance_after: bal, created_at: new Date().toISOString()
    });
    return { data: { ok: true, roomCards: bal }, error: null };
  },

  /**
   * 原子建房（migrations/003，review M4b）：验卡 + 房号生成（撞唯一重试 5 次）
   * + insert poker_rooms + 扣 1 卡 + 记流水，同一事务（mock 中天然串行）。
   * 契约：不足 → {ok:false, reason:'房卡不足', roomCards}（不建房间不扣卡）；
   *       成功 → {ok:true, room_no, roomCards, max_players, duration_min}。
   * 流水 token = room_no：与 poker_consume_room_card 同一幂等口径，客户端
   * 建房后的幂等确认调用（index.js onCreateRoom）命中后返回余额不二次扣。
   */
  poker_create_room(args) {
    const p = getProfile();
    if (!p) return { data: null, error: { message: '档案不存在' } };

    // 余额校验（FOR UPDATE 同事务）：不足 → 不建房间、不扣卡
    if ((p.room_cards || 0) < 1) {
      return { data: { ok: false, reason: '房卡不足', roomCards: p.room_cards }, error: null };
    }

    // 桌型钳取（服务端权威）：人数 2..9 默认 6，时长 >= 0 默认 0
    const vMax = Math.min(9, Math.max(2, args.p_max != null ? Math.round(Number(args.p_max) || 6) : 6));
    const vDur = Math.max(0, Number(args.p_dur) || 0);

    // 生成 6 位房间号，撞唯一（同 owner 房间号重复）重试最多 5 次
    let roomNo = null;
    for (let i = 0; i < 5; i++) {
      const cand = String(Math.floor(100000 + Math.random() * 900000));
      const clash = store.poker_rooms.some(r => r.room_no === cand);
      if (!clash) { roomNo = cand; break; }
    }
    if (!roomNo) {
      return { data: { ok: false, reason: '房间号生成失败，请重试' }, error: null };
    }

    // insert poker_rooms（003 后客户端无直插权限，只有 rpc 能写）
    store.poker_rooms.push({
      id: seq++,
      owner_id: MOCK_UID,             // 服务端 auth.uid() 填
      room_no: roomNo,
      mode: 'friend',
      max_players: vMax,
      duration_min: vDur,
      status: 'active',
      created_at: new Date().toISOString()
    });

    // 同一事务扣 1 张卡 + 记流水（token = room_no）
    const bal = p.room_cards - 1;
    p.room_cards = bal;
    store.poker_card_ledger.push({
      id: ledgerSeq++, owner_id: MOCK_UID, delta: -1,
      reason: 'consume_room', token: roomNo, balance_after: bal,
      created_at: new Date().toISOString()
    });
    return { data: { ok: true, room_no: roomNo, roomCards: bal, max_players: vMax, duration_min: vDur }, error: null };
  },

  /**
   * 战绩上报：insert poker_records + update poker_profiles 累计统计。
   * p_row 不含 owner_id，由服务端 auth.uid() 填。返回 to_json(v_rec) 即插入的行。
   */
  poker_record_hand(args) {
    const p_row = args.p_row;
    const p = getProfile();
    if (!p) return { data: null, error: { message: '档案不存在' } };

    const row = {
      id: seq++,
      owner_id: MOCK_UID,               // 服务端 auth.uid() 填
      table_id: p_row.table_id || 'ai',
      hand_no: p_row.hand_no || 1,
      seat: p_row.seat || 0,
      hole_cards: p_row.hole_cards || '',
      board: p_row.board || '',
      hand_type: p_row.hand_type || '',
      net: p_row.net || 0,
      won: !!p_row.won,
      created_at: new Date().toISOString()
    };
    store.poker_records.push(row);

    // 同函数累计档案统计
    p.total_hands = (p.total_hands || 0) + 1;
    p.total_wins = (p.total_wins || 0) + (row.won ? 1 : 0);
    p.total_net = (p.total_net || 0) + row.net;

    return { data: row, error: null };
  }
};

const fakeCloud = {
  database: {
    from: table => {
      if (!store[table]) store[table] = [];
      return makeQuery(table);
    },
    rpc: (fn, args) => {
      const handler = rpcHandlers[fn];
      if (!handler) return Promise.resolve({ data: null, error: { message: '未知函数: ' + fn } });
      // rpc 返回 thenable，与 SDK 的 PostgrestFilterBuilder 一致
      return Promise.resolve(handler(args || {}));
    }
  }
};

/* ---------- 拦截 require('./cloud') ---------- */
const origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === './cloud') return { cloud: fakeCloud };
  return origRequire.apply(this, arguments);
};
const auth = require(path.join(MP, 'utils', 'auth.js')).auth;
Module.prototype.require = origRequire;

(async () => {
  /* ---------- 建档：默认 12 张 ---------- */
  const p0 = await auth.ensureProfile();
  eq(p0.room_cards, 12, '首次建档默认 12 张房卡');
  eq(p0.last_checkin, '', '未领过卡时 last_checkin 为空');
  eq(p0.bonus_base, 0, '未领过对局奖励时 bonus_base = 0');

  /* ---------- 可领状态 ---------- */
  let st = auth.claimStatus(p0);
  ok(st.dailyReady === true, '新用户今日可领每日卡');
  eq(st.dailyCount, 2, '每日领取 2 张');
  eq(st.handCards, 0, '0 手时无可领对局奖励');
  eq(st.handsToNext, 10, '还差 10 手可领 1 张');

  /* ---------- 每日领取：rpc 幂等，一天只能一次 ---------- */
  const d1 = await auth.claimDailyCards();
  ok(d1.ok === true && d1.gained === 2, '首次每日领取 +2，实际 ' + JSON.stringify(d1));
  eq(d1.roomCards, 14, '领取后余额 14');

  // 流水落表：poker_card_ledger 有一条 daily 记录
  eq(store.poker_card_ledger.filter(g => g.reason === 'daily').length, 1,
    'rpc 路径：daily 流水落表 1 条');
  eq(store.poker_card_ledger[0].balance_after, 14,
    '流水 balance_after = 领取后余额 14');
  eq(store.poker_card_ledger[0].delta, 2, '流水 delta = +2（发卡为正）');
  ok(String(store.poker_card_ledger[0].token).indexOf('daily:') === 0,
    '流水 token = "daily:<日期>"：' + store.poker_card_ledger[0].token);

  const d2 = await auth.claimDailyCards();
  // 真实契约：已领过仍 ok:true, gained:0（不是 ok:false）——index.js 据 gained 判是否提示
  ok(d2.ok === true && d2.gained === 0, '同一天第二次领取：ok 仍 true、gained=0（rpc 幂等）');
  ok((d2.reason || '').indexOf('今日已领取') >= 0, '已领原因提示今日已领取：' + d2.reason);
  eq(d2.roomCards, 14, '重复领取不改变余额');

  // 幂等：流水仍只有 1 条 daily（不重复发）
  eq(store.poker_card_ledger.filter(g => g.reason === 'daily').length, 1,
    'rpc 幂等：同日重发不新增 daily 流水');

  st = auth.claimStatus(await auth.ensureProfile());
  ok(st.dailyReady === false, '领过之后 dailyReady = false（按钮置灰）');

  // 换一天：把 last_checkin 改成昨天、删除流水即可再领（模拟次日）
  const cur = await auth.ensureProfile();
  cur.last_checkin = '2000-01-01';
  store.poker_card_ledger = store.poker_card_ledger.filter(g => g.reason !== 'daily');
  const d3 = await auth.claimDailyCards();
  ok(d3.ok === true && d3.gained === 2, '换日之后可以再领 +2');
  eq(d3.roomCards, 16, '换日领取后余额 16');

  /* ---------- 对局奖励：每 10 手 1 张，单次上限 5 ---------- */
  const me = await auth.ensureProfile();
  me.total_hands = 9;
  const h1 = await auth.claimHandBonus();
  // 真实契约：不足时 ok:true, gained:0, reason:'还差 N 手'（不是 ok:false）
  ok(h1.ok === true && h1.gained === 0, '9 手时：ok 仍 true、gained=0（无可领）');
  ok((h1.reason || '').indexOf('还差 1 手') >= 0, '提示「还差 1 手」：' + h1.reason);

  me.total_hands = 25;
  const h2 = await auth.claimHandBonus();
  ok(h2.ok === true && h2.gained === 2, '25 手（基准 0）领 2 张，实际 ' + h2.gained);
  eq(h2.roomCards, 18, '领奖后余额 18');
  const after = await auth.ensureProfile();
  eq(after.bonus_base, 20, 'bonus_base 推进到 20（已奖励的手数基准）');

  // 流水落表：hand_bonus 流水
  ok(store.poker_card_ledger.some(g => g.reason === 'hand_bonus' && g.delta === 2),
    'rpc 路径：hand_bonus 流水落表（delta=+2）');

  st = auth.claimStatus(after);
  eq(st.handCards, 0, '25 手且基准 20 → 暂不可再领');
  eq(st.handsToNext, 5, '还差 5 手可领下一张');

  // 上限：一次最多补 5 张
  me.total_hands = 200;
  me.bonus_base = 0;
  const h3 = await auth.claimHandBonus();
  eq(h3.gained, 5, '长时间未领时单次最多补 5 张（防一次性刷爆），实际 ' + h3.gained);
  eq((await auth.ensureProfile()).bonus_base, 50, '上限档位只推进 50 手基准');

  /* ---------- 扣卡：rpc 路径，不足时不扣、不透支 ---------- */
  const poor = await auth.ensureProfile();
  poor.room_cards = 0;
  const c1 = await auth.consumeRoomCard(1, 'token_test_1');
  ok(c1.ok === false, '房卡为 0 时创建房间被拒绝（ok:false）');
  eq(c1.reason, '房卡不足', '拒绝原因 = 房卡不足');
  eq((await auth.ensureProfile()).room_cards, 0, '拒绝后余额仍为 0（不会变负数）');

  poor.room_cards = 3;
  const c2 = await auth.consumeRoomCard(1, 'token_test_2');
  ok(c2.ok === true, '有余量时扣卡成功');
  eq(c2.roomCards, 2, '扣 1 张后余额 2');

  // 扣卡流水落表
  ok(store.poker_card_ledger.some(g => g.reason === 'consume_room' && g.delta === -1 && g.token === 'token_test_2'),
    'rpc 路径：consume_room 流水落表（delta=-1、含 token）');

  /* ---------- 扣卡幂等：同 token 重发不二次扣 ---------- */
  const c2b = await auth.consumeRoomCard(1, 'token_test_2');   // 同 token
  ok(c2b.ok === true, '同 token 重发返回 ok（幂等命中）');
  ok((c2b.reason || '').indexOf('幂等') >= 0, '幂等命中提示：' + c2b.reason);
  eq(c2b.roomCards, 2, '幂等命中：余额不二次扣（仍为 2）');
  eq(store.poker_card_ledger.filter(g => g.token === 'token_test_2').length, 1,
    '幂等：同 token 流水只有 1 条（不重复扣）');

  // 不同 token 正常扣
  const c3 = await auth.consumeRoomCard(1, 'token_test_3');
  ok(c3.ok === true, '不同 token 正常扣卡');
  eq(c3.roomCards, 1, '扣后余额 1');

  /* ---------- 建房扣卡 token 透传：同 room_no 重试不二次扣（index.js 的真实用法） ---------- */
  {
    const r = await auth.ensureProfile();
    r.room_cards = 10;
    // 模拟 index.js onCreateRoom：建房后用 room.room_no 做 token 扣卡
    const room_no = '900001';
    const a = await auth.consumeRoomCard(1, room_no);
    ok(a.ok === true && a.roomCards === 9, '建房 token=room_no 首次扣卡成功（余额 9）');
    // 网络抖动重试同一房间号扣卡 → 幂等命中，不二次扣
    const b = await auth.consumeRoomCard(1, room_no);
    ok(b.ok === true && (b.reason || '').indexOf('幂等') >= 0,
      '同 room_no 重试扣卡 → 幂等命中（不二次扣）：' + JSON.stringify(b));
    eq(b.roomCards, 9, '同 room_no 重试余额不变（仍 9）');
    eq(store.poker_card_ledger.filter(g => g.token === room_no).length, 1,
      '同 room_no 扣卡流水只有 1 条（幂等防重扣）');
  }

  /* ---------- 原子建房 rpc（poker_create_room，003 收口） ----------
   * ① 有卡：createRoom 成功 → poker_rooms 新增 1 行 + 扣 1 卡 + ledger 有
   *    token=room_no 的 consume_room(-1)；返回的对象兼容旧调用方形状。
   * ② 无卡：拒绝且不建房间不扣卡（poker_rooms 行数不变、ledger 无新流水）。
   * ③ 幂等确认：建房后 index.js 仍调 consumeRoomCard(1, room_no) → 命中
   *    同一 (owner_id, token) 流水，ok:true + reason 含「幂等」、余额不再变。
   * ④ 桌型钳取：越界参数被服务端收口到 2..9 / >=0。 */
  {
    const roomsBefore = store.poker_rooms.length;
    const ledgerBefore = store.poker_card_ledger.length;
    const me4 = await auth.ensureProfile();
    me4.room_cards = 5;

    // ① 有卡建房：原子完成，返回房间对象
    const room1 = await auth.createRoom('friend', 6, 30);
    ok(/^\d{6}$/.test(room1.room_no), 'createRoom 返回 6 位房间号: ' + room1.room_no);
    eq(room1.mode, 'friend', '房间对象带 mode=friends（兼容旧调用方形状）');
    eq(room1.max_players, 6, '房间对象带 max_players=6');
    eq(room1.duration_min, 30, '房间对象带 duration_min=30');
    eq(room1.roomCards, 4, 'rpc 已扣 1 卡，返回余额 4');
    eq(store.poker_rooms.length, roomsBefore + 1, '建房成功：poker_rooms 新增 1 行');
    eq((await auth.ensureProfile()).room_cards, 4, '建房后档案余额 4（rpc 内扣卡）');
    const rowBuilt = store.poker_rooms.filter(r => r.room_no === room1.room_no)[0];
    ok(!!rowBuilt && rowBuilt.status === 'active' && rowBuilt.owner_id === MOCK_UID,
      'poker_rooms 行 status=active、owner_id 由服务端 auth.uid() 填');
    ok(store.poker_card_ledger.some(g => g.reason === 'consume_room' && g.delta === -1 && g.token === room1.room_no),
      'rpc 路径：建房扣卡流水落表（reason=consume_room、token=room_no、delta=-1）');
    const built1 = store.poker_card_ledger.filter(g => g.token === room1.room_no)[0];
    eq(built1 && built1.balance_after, 4, '建房流水 balance_after = 4');

    // ③ 幂等确认：index.js 建房后的 consumeRoomCard(1, room_no) 不二次扣
    const confirm1 = await auth.consumeRoomCard(1, room1.room_no);
    ok(confirm1.ok === true && (confirm1.reason || '').indexOf('幂等') >= 0,
      '建房后的幂等确认调用命中（不二次扣）：' + JSON.stringify(confirm1));
    eq(confirm1.roomCards, 4, '幂等确认后余额仍 4');
    eq(store.poker_card_ledger.filter(g => g.token === room1.room_no).length, 1,
      '同 room_no 流水仍只有 1 条（建房+确认合计不重复扣）');

    // ④ 桌型钳取：服务端钳取后 auth.createRoom 返回的是 rpc 回传值（不是入参回声）
    const room2 = await auth.createRoom('friend', 9, 0);
    eq(room2.max_players, 9, 'rpc 内人数钳取 2..9（9 人桌合法）');
    eq(room2.duration_min, 0, '不限时（0）合法：duration_min=0');
    eq((await auth.ensureProfile()).room_cards, 3, '第二间房再扣 1 卡（余额 3）');

    // ② 无卡建房：拒绝且不建房间、不扣卡
    const roomsBefore2 = store.poker_rooms.length;
    const ledgerBefore2 = store.poker_card_ledger.length;
    const me5 = await auth.ensureProfile();
    me5.room_cards = 0;
    let rejected = null;
    try { await auth.createRoom('friend', 6, 30); }
    catch (e) { rejected = e; }
    ok(!!rejected, '房卡不足时 createRoom 抛错（rpc 业务失败转 throw）');
    ok(!!rejected && rejected.message.indexOf('房卡不足') >= 0,
      '拒绝原因透传 rpc reason:「' + (rejected && rejected.message) + '」');
    eq(store.poker_rooms.length, roomsBefore2, '房卡不足：poker_rooms 不新增行');
    eq(store.poker_card_ledger.length, ledgerBefore2, '房卡不足：无新扣卡流水');
    eq((await auth.ensureProfile()).room_cards, 0, '房卡不足：余额仍为 0');
  }

  /* ---------- 并发双领防护（rpc 事务原子，不再有客户端两段中间态） ---------- */
  {
    // 重置到干净的并发起点
    const me2 = await auth.ensureProfile();
    me2.last_checkin = '';
    me2.room_cards = 100;
    store.poker_card_ledger = store.poker_card_ledger.filter(g => g.reason !== 'daily');
    const beforeA = me2.room_cards;

    // rpc 幂等：两个并发 claimDailyCards 只有第一个 gained>0，另一个 gained=0
    const [rA, rB] = await Promise.all([
      auth.claimDailyCards(),
      auth.claimDailyCards()
    ]);
    // 两个都 ok:true（真实契约），但只有一个 gained>0
    const gainedCount = [rA, rB].filter(r => r.gained > 0).length;
    eq(gainedCount, 1, 'rpc 并发：双领只有一个 gained>0（事务原子幂等），实际 ' + gainedCount);
    eq(me2.room_cards, beforeA + 2, '并发领取后余额只增加一份（不再双领）');
    eq(store.poker_card_ledger.filter(g => g.reason === 'daily').length, 1,
      'rpc 并发：daily 流水只有 1 条');
  }

  /* ---------- 对局奖励并发：rpc FOR UPDATE 抢占 ---------- */
  {
    const me3 = await auth.ensureProfile();
    me3.total_hands = 25;
    me3.bonus_base = 0;
    const beforeCards = me3.room_cards;

    const [rA, rB] = await Promise.all([
      auth.claimHandBonus(),
      auth.claimHandBonus()
    ]);
    // 第一个 gained=2，第二个 gained=0（基准已推进）
    const totalGained = (rA.gained || 0) + (rB.gained || 0);
    eq(totalGained, 2, 'rpc 并发：对局奖励只发一批（FOR UPDATE 抢占），实际总共 ' + totalGained);
    eq(me3.bonus_base, 20, 'bonus_base 只被推进一次（并发不重发）');
    eq(me3.room_cards, beforeCards + 2, '并发对局奖励余额只加一份');
  }

  /* ---------- 战绩累计统计：rpc 同函数 insert + update，并发不丢手 ---------- */
  {
    const before = (await auth.ensureProfile()).total_hands;
    const beforeWins = (await auth.ensureProfile()).total_wins;
    const [r1, r2] = await Promise.all([
      auth.saveRecord({ tableId: 'ai', handNo: 1, seat: 0, net: 10, won: true }),
      auth.saveRecord({ tableId: 'ai', handNo: 2, seat: 0, net: -5, won: false })
    ]);
    const after = (await auth.ensureProfile());
    eq(after.total_hands, before + 2, 'rpc 路径：连打两手累计不丢（同函数原子累计）');
    eq(after.total_wins, beforeWins + 1, 'rpc 路径：胜场 +1（一胜一负）');
    ok(r1 && r1.owner_id === MOCK_UID, 'rpc 路径：saveRecord 返回行 owner_id 由服务端填');
    ok(r2 && r2.owner_id === MOCK_UID, 'rpc 路径：第二条 saveRecord 返回行 owner_id 由服务端填');
    ok(Array.isArray(store.poker_records) && store.poker_records.length >= 2,
      '战绩流水两条都在（rpc insert 流水无并发问题）');
  }

  /* ---------- NULL last_checkin 的历史行也能领签到（rpc 幂等不依赖 NULL 比较） ---------- */
  {
    // rpc 路径：last_checkin 为 NULL 的历史行，claimDailyCards 走 rpc 幂等检查
    // 流水里没有当日记录 → 可领，领后 last_checkin 被服务端置为今天。
    const old = await auth.ensureProfile();
    old.last_checkin = null;
    store.poker_card_ledger = store.poker_card_ledger.filter(g => g.reason !== 'daily');
    const r = await auth.claimDailyCards();
    ok(r.ok === true, 'last_checkin 为 NULL 的历史行可以领每日卡（rpc 幂等检查流水）');
    eq(old.last_checkin, mockToday(), 'NULL 行领取后标记置为今天（服务端 current_date）');
    eq(store.poker_card_ledger.filter(g => g.reason === 'daily').length, 1,
      'NULL 行领取：daily 流水落表 1 条');
  }

  /* ---------- auth.js 不再含 today()/grantRoomCards（服务端权威化收口） ---------- */
  {
    const authSrc = require('fs').readFileSync(path.join(MP, 'utils', 'auth.js'), 'utf8');
    // today() 方法已删除；claimStatus 内联 todayStr 闭包仅供 dailyReady 乐观展示
    ok(!/this\.today\(\)/.test(authSrc) && !/auth\.today\(\)/.test(authSrc),
      'auth.js 不再暴露 today() 方法（客户端日期判定已收口）');
    ok(authSrc.indexOf('grantRoomCards') < 0, 'auth.js 不再含 grantRoomCards（已被 rpc 收编）');
    ok(authSrc.indexOf('poker_claim_daily') >= 0, 'auth.js 调用 rpc poker_claim_daily');
    ok(authSrc.indexOf('poker_claim_hands') >= 0, 'auth.js 调用 rpc poker_claim_hands');
    ok(authSrc.indexOf('poker_consume_room_card') >= 0, 'auth.js 调用 rpc poker_consume_room_card');
    ok(authSrc.indexOf('poker_record_hand') >= 0, 'auth.js 调用 rpc poker_record_hand');
    // 003 收口：建房走 rpc，不再直接 insert poker_rooms（免卡直插通道已收回）
    ok(authSrc.indexOf('poker_create_room') >= 0, 'auth.js 建房走 rpc poker_create_room（003 原子化）');
    const createRoomAt = authSrc.indexOf('async createRoom(');
    ok(createRoomAt >= 0, 'auth.js 可定位 createRoom 方法体');
    if (createRoomAt >= 0) {
      // createRoom 实现段（到下一个方法为止）：不能再碰 T.room 直插
      const implEnd = authSrc.indexOf('async closeRoom(', createRoomAt);
      const createRoomImpl = authSrc.slice(createRoomAt, implEnd < 0 ? undefined : implEnd);
      ok(!/from\(T\.room\)/.test(createRoomImpl),
        'auth.createRoom 不再直接 insert 房间表（poker_rooms 直插通道已收回）');
      ok(/rpc\(\s*'poker_create_room'/.test(createRoomImpl),
        'auth.createRoom 用 .rpc 单引号形态调 poker_create_room（check-cloud-migration 提取口径）');
    }
    // 建档 insert 只含昵称列：受限列（room_cards 等）不能由客户端塞（003 列权限收口）
    ok(/insert\(\s*\{\s*nickname\s*:\s*DEFAULT_NICK\s*\}\s*\)/.test(authSrc),
      '建档 insert 只有 { nickname: DEFAULT_NICK }（受限列不进客户端 insert，003 列权限对齐）');
    ok(!/insert\(\s*\{[^}]*room_cards/.test(authSrc),
      '任何 insert 片段都不含 room_cards（建档余额只能走 DEFAULT 12）');
  }

  const fs = require('fs');
  const indexWxml = fs.readFileSync(path.join(MP, 'pages', 'index', 'index.wxml'), 'utf8');
  const indexJs = fs.readFileSync(path.join(MP, 'pages', 'index', 'index.js'), 'utf8');
  ok(indexWxml.indexOf('cards-add') >= 0, '首页房卡区有「+」入口');
  ok(indexWxml.indexOf('bindtap="onCardsTap"') >= 0, '房卡可点（onCardsTap）');
  ok(indexWxml.indexOf('获取房卡') >= 0, '存在「获取房卡」弹窗');
  ok(indexWxml.indexOf('onClaimDaily') >= 0 && indexWxml.indexOf('onClaimHands') >= 0,
    '弹窗内每日领取与对局奖励按钮均已绑定');
  ok(indexWxml.indexOf('不消耗房卡') >= 0, '弹窗说明加入好友房不消耗房卡');
  ok(indexJs.indexOf('onJoinFromCards') >= 0, '弹窗内「去加入」有对应处理');
  ok(indexJs.indexOf("confirmText: '去领卡'") >= 0 && indexJs.indexOf("cancelText: 'AI 桌'") >= 0,
    '房卡不足弹窗给出「去领卡 / AI 桌」两条出路');
  ok(indexJs.indexOf('去领卡') >= 0 && '去领卡'.length <= 4 && 'AI 桌'.length <= 4,
    '弹窗按钮文案 ≤ 4 字（超长真机静默失败）');

  /* ---------- index.js 领取 handler 据真实契约改判 gained>0（非 ok） ---------- */
  // 真实 rpc：已领过/不足都返回 ok:true,gained:0；handler 必须看 gained 提示，
  // 否则会给已领用户 toast「+0 张房卡」。onClaimDaily/onClaimHands 都含「!r.ok || !r.gained」。
  ok(indexJs.indexOf('!r.ok || !r.gained') >= 0,
    'index.js 领取 handler 判据含「!r.ok || !r.gained」（按真实契约看 gained）');

  /* ---------- 战绩深化图表（方向 A）纯函数单测 ---------- */
  const chartStats = require(path.join(MP, 'utils', 'chart-stats'));

  // ---- 空数组容错 ----
  eq(chartStats.computeWinRate([]), { chunks: [], overallPct: 0 },
    'computeWinRate 空数组 → { chunks:[], overallPct:0 }');
  eq(chartStats.computeHandTypes([]), [], 'computeHandTypes 空数组 → []');
  eq(chartStats.computeNetTrend([]), { bars: [], sum: 0, sumText: '0' },
    'computeNetTrend 空数组 → { bars:[], sum:0, sumText:"0" }');
  eq(chartStats.computeWinRate(null).overallPct, 0, 'computeWinRate null 入参容错 → overallPct=0');
  eq(chartStats.computeNetTrend(null).sumText, '0', 'computeNetTrend null 入参容错 → sumText="0"');

  // ---- CHUNK_SIZE 常量 ----
  eq(chartStats.CHUNK_SIZE, 10, 'CHUNK_SIZE = 10');

  // ---- 胜率曲线：10 手 60% 胜（6 won）→ 一块 ----
  const rows10 = Array.from({ length: 10 }, (_, i) => ({ won: i < 6, net: 10, hand_type: '' }));
  const wr10 = chartStats.computeWinRate(rows10);
  eq(wr10.chunks.length, 1, '10 手 → 1 块');
  eq(wr10.chunks[0].pct, 60, '10 手 6 胜 → 块 pct=60');
  eq(wr10.chunks[0].color, '#4caf7d', '60% 胜率 → 绿色（≥50%）');
  eq(wr10.chunks[0].scale, 0.6, '60% 胜率 → scale=0.6');
  eq(wr10.chunks[0].range, '1-10', '10 手块 range="1-10"');
  eq(wr10.overallPct, 60, '总胜率 overallPct=60');

  // ---- 胜率曲线：25 手 → 3 块（10+10+5）----
  const rows25 = Array.from({ length: 25 }, (_, i) => ({ won: i < 10, net: 5, hand_type: '' }));
  const wr25 = chartStats.computeWinRate(rows25);
  eq(wr25.chunks.length, 3, '25 手 → 3 块');
  eq(wr25.chunks[2].range, '21-25', '25 手第 3 块 range="21-25"');
  eq(wr25.chunks[2].pct, 0, '第 3 块 5 手仅 0 胜 → pct=0（<30% 红）');
  eq(wr25.chunks[2].color, '#e05c4b', '20% 胜率 → 红色（<30%）');

  // ---- 胜率曲线颜色阈值：30–50% 金 ----
  const rowsGold = Array.from({ length: 10 }, (_, i) => ({ won: i < 4, net: 0, hand_type: '' }));
  eq(chartStats.computeWinRate(rowsGold).chunks[0].color, '#d9a441', '40% 胜率 → 金色（30–50%）');

  // ---- 牌型分布：降序 + 获胜兜底（won=true 无 hand_type → '获胜'）----
  const rowsTypes = [
    { won: true, net: 10, hand_type: '同花' },
    { won: true, net: 20, hand_type: '同花' },
    { won: true, net: 5, hand_type: '一对' },
    { won: false, net: -10, hand_type: '' },   // won=false 无 hand_type → '未中牌'
    { won: true, net: 30, hand_type: '' }      // won=true 无 hand_type → '获胜'
  ];
  const ht = chartStats.computeHandTypes(rowsTypes);
  eq(ht.length, 4, '牌型分布返回 4 种（零计数类型不返回）');
  eq(ht[0].name, '同花', '牌型降序：同花（2 次）排第一');
  eq(ht[0].count, 2, '同花 count=2');
  eq(ht[0].pct, 100, '同花出现最多 → pct=100');
  ok(ht.findIndex(e => e.name === '获胜') >= 0, '牌型分布含「获胜」兜底（won=true 无 hand_type）');
  ok(ht.findIndex(e => e.name === '未中牌') >= 0, '牌型分布含「未中牌」兜底（won=false 无 hand_type）');
  eq(ht.filter(e => e.name === '高牌').length, 0, '零计数类型「高牌」不返回');

  // ---- 盈亏走势：sum/maxAbs/scale/cls 正负符号 ----
  const rowsNet = [
    { won: true, net: 100, hand_type: '' },
    { won: false, net: -50, hand_type: '' },
    { won: true, net: 200, hand_type: '' },
    { won: false, net: -200, hand_type: '' }
  ];
  const nt = chartStats.computeNetTrend(rowsNet);
  eq(nt.bars.length, 4, '盈亏走势 4 根柱');
  eq(nt.sum, 50, '净盈亏 sum=100-50+200-200=50');
  eq(nt.sumText, '+50', '正净盈亏 sumText="+50"');
  eq(nt.bars[0].val, 100, '第 1 根 val=100');
  eq(nt.bars[0].cls, 'up', '正 net → cls=up');
  eq(nt.bars[1].cls, 'down', '负 net → cls=down');
  eq(nt.bars[2].scale, 1, 'maxAbs=200 → |200|/200=1（scale 最大）');
  eq(nt.bars[0].scale, 0.5, '|100|/200=0.5');

  // ---- 盈亏走势：负净盈亏 sumText 带负号 ----
  const rowsNeg = [{ won: false, net: -100, hand_type: '' }, { won: false, net: -50, hand_type: '' }];
  const ntNeg = chartStats.computeNetTrend(rowsNeg);
  eq(ntNeg.sum, -150, '负净盈亏 sum=-150');
  eq(ntNeg.sumText, '-150', '负净盈亏 sumText="-150"');

  // ---- 盈亏走势：全零 net → sumText='0'，scale=0 ----
  const rowsZero = [{ won: true, net: 0, hand_type: '' }, { won: false, net: 0, hand_type: '' }];
  const ntZero = chartStats.computeNetTrend(rowsZero);
  eq(ntZero.sum, 0, '全零 net → sum=0');
  eq(ntZero.sumText, '0', '全零 net → sumText="0"');
  eq(ntZero.bars[0].scale, 0, 'maxAbs=0 → scale=0（不除零）');

  /* ---------- listRecords 大窗口 + .lt 游标分页 ---------- */
  // 造 105 条 poker_records，验证 .order（created_at 降序）+ .limit + .lt 协作
  {
    store.poker_records = [];
    for (let i = 0; i < 105; i++) {
      store.poker_records.push({
        id: 1000 + i,
        owner_id: 'mock_uid',
        hand_no: i + 1,
        net: i % 2 === 0 ? 10 : -5,
        won: i % 3 === 0,
        hand_type: i % 4 === 0 ? '同花' : '',
        created_at: '2026-01-' + String(i + 1).padStart(2, '0') + 'T00:00:00.000Z'
      });
    }
    // 第一页：limit=100，从最新开始（created_at 降序）→ 应返回 100 条
    const page1 = await auth.listRecords(100, null);
    eq(page1.length, 100, 'listRecords(100, null) 返回恰好 100 条');
    // 最新一条 created_at 应是 2026-01-105 不存在，实际是按 id/created_at 倒序
    // 因造数时 created_at 日期为 01-105（不存在月份日），用字符串比较仍按字典序
    // 第 105 条 created_at 最大 → 排第一
    ok(page1[0].created_at >= page1[1].created_at, 'listRecords 按 created_at 降序排列');

    // 第二页：用第一页最后一条的 created_at 作游标，.lt 返回剩余 5 条
    const cursor = page1[page1.length - 1].created_at;
    const page2 = await auth.listRecords(100, cursor);
    eq(page2.length, 5, 'listRecords(100, cursor) 第二页返回剩余 5 条');
    ok(page2.every(r => r.created_at < cursor), '第二页所有记录 created_at < 游标（.lt 生效）');
  }

  /* ---------- 输出 ---------- */
  console.log('\n' + '='.repeat(52));
  if (failures.length === 0) {
    console.log('房卡逻辑仿真测试全部通过：' + passes + ' 项断言 ✓');
    console.log('='.repeat(52) + '\n');
    process.exit(0);
  } else {
    console.log('通过 ' + passes + ' 项，失败 ' + failures.length + ' 项：\n');
    failures.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f));
    console.log('='.repeat(52) + '\n');
    process.exit(1);
  }
})();
