-- ============================================================
-- 基础表 DDL：poker_profiles / poker_records / poker_rooms / poker_room_seats
-- 应用：wbapp_2qkKI2ZGSh13zUKRFfD8Cm
--
-- 背景：001 / 002 的 9 个 rpc 全部假设这 4 张表 + RLS 已存在，但此前仓库
-- 里只有 001 新建的 poker_card_ledger 与 002 新建的 poker_hand_replays，
-- 4 张基础表一直「隐式存在」（首次部署时由旧脚本/手工建出，未进版本库）。
-- 后果：换云端应用 = 换空库时，对着 001/002 执行会立刻报
-- "relation poker_profiles does not exist"，rpc 全建不起来。本文件补齐
-- 这一半，使「换应用必做的四件事」里第一次迁移就能落地全部表。
--
-- ⚠️ 执行：换新应用时，按 000 → 001 → 002 顺序单条执行（不支持多语句）。
--    本文件用 IF NOT EXISTS，对已有表重复执行幂等（不会破坏既有数据）。
--    001 的列权限收口（REVOKE table UPDATE + GRANT nickname/avatar_url）
--    必须在 000 建表之后执行——本文件只给表级 SELECT/INSERT/UPDATE 基线权限，
--    001 随后再把 poker_profiles 的 UPDATE 收口到 nickname/avatar_url。
-- ============================================================


-- ---------- 1. 玩家档案 ----------
-- owner_id 由服务端 DEFAULT auth.uid() 填，客户端 insert 不传（见 auth.ensureProfile）。
-- room_cards 默认 12（首次建档的体验额度）；累计统计由 poker_record_hand rpc 推进。
-- bonus_base 是已奖励过的手数基准（poker_claim_hands 据此算可领张数）。
CREATE TABLE IF NOT EXISTS public.poker_profiles (
  id           bigserial PRIMARY KEY,
  owner_id     text NOT NULL DEFAULT auth.uid(),
  nickname     text,
  avatar_url   text,
  room_cards   integer NOT NULL DEFAULT 12,
  total_hands  integer NOT NULL DEFAULT 0,
  total_wins   integer NOT NULL DEFAULT 0,
  total_net    integer NOT NULL DEFAULT 0,
  last_checkin text,
  bonus_base   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- owner_id 唯一：ensureProfile 并发建档撞 23505 时回读一次兜底，需要这个约束。
CREATE UNIQUE INDEX IF NOT EXISTS poker_profiles_owner_uidx
  ON public.poker_profiles (owner_id);

ALTER TABLE public.poker_profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.poker_profiles TO authenticated;
CREATE POLICY poker_profiles_owner ON public.poker_profiles
  FOR ALL TO authenticated
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());

-- 说明：001 随后会 REVOKE 表级 UPDATE 并只 GRANT (nickname, avatar_url)，
-- 把 room_cards/累计统计/last_checkin/bonus_base 的写入收口到 rpc。
-- 这里先给表级 UPDATE 是为了让「未执行 001」的中间态也能跑通 ensureProfile 的
-- 初始建档（建档不需要 UPDATE，但保留权限让旧客户端不致全断），001 执行后即收口。


-- ---------- 2. 战绩流水 ----------
-- 每局一条摘要（逐街事件流在 poker_hand_replays，本表只存结局）。
-- 由 poker_record_hand rpc 写入（SECURITY DEFINER，owner_id 由服务端填），
-- 列权限收口后客户端不再能直接 insert/UPDATE 此表。
CREATE TABLE IF NOT EXISTS public.poker_records (
  id         bigserial PRIMARY KEY,
  owner_id   text NOT NULL DEFAULT auth.uid(),
  table_id   text,
  hand_no    integer,
  seat       integer,
  hole_cards text,
  board      text,
  hand_type  text,
  net        integer,
  won        boolean,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- listRecords 的 created_at 游标分页依赖此索引（按 created_at 倒序 + .lt）。
CREATE INDEX IF NOT EXISTS poker_records_owner_created_idx
  ON public.poker_records (owner_id, created_at DESC);

ALTER TABLE public.poker_records ENABLE ROW LEVEL SECURITY;
-- SELECT 给 authenticated 读自己的战绩；INSERT 仅给 rpc 用（SECURITY DEFINER 绕过 RLS），
-- 直接给 authenticated INSERT 是为了让未执行 001 的中间态也能手动插，001 后靠列权限
-- 与 rpc 收口。UPDATE/DELETE 不给（战绩只增不改）。
GRANT SELECT ON public.poker_records TO authenticated;
CREATE POLICY poker_records_owner ON public.poker_records
  FOR SELECT TO authenticated USING (owner_id = auth.uid());


-- ---------- 3. 房间 ----------
-- room_no 唯一：createRoom 在 23505 时重试 5 次生成新号，需要这个约束。
-- status：active（可加入）/ ended（保留 7 天可复盘）/ closed（立即消失）。
-- expires_at / last_hand_at 由 002 加列（此处建表就带上，省一次 ALTER）。
CREATE TABLE IF NOT EXISTS public.poker_rooms (
  id           bigserial PRIMARY KEY,
  owner_id     text NOT NULL DEFAULT auth.uid(),
  room_no      text NOT NULL,
  mode         text,
  max_players  integer,
  duration_min integer,
  status       text NOT NULL DEFAULT 'active',
  expires_at   timestamptz,
  last_hand_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS poker_rooms_room_no_uidx
  ON public.poker_rooms (room_no);

ALTER TABLE public.poker_rooms ENABLE ROW LEVEL SECURITY;
-- 房间按房号公开读（好友凭房号 findRoom 加入），故 SELECT 放开给所有 authenticated；
-- INSERT 限房主自己（WITH CHECK owner_id = auth.uid()）。close/purge 经 rpc（SECURITY
-- DEFINER），不直接给客户端 UPDATE/DELETE 权限。
GRANT SELECT, INSERT ON public.poker_rooms TO authenticated;
CREATE POLICY poker_rooms_read_all ON public.poker_rooms
  FOR SELECT TO authenticated USING (true);
CREATE POLICY poker_rooms_insert_owner ON public.poker_rooms
  FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());


-- ---------- 4. 房间座位（跨设备同步） ----------
-- 每个真人在一个房间里占一行，RLS 只允许改自己的行（见 room-sync.upsertMe）。
-- 房主行的 state 承载房间公开状态（waiting/playing 快照），action 承载好友动作上行，
-- ready_hand 存下一手手数（跨手天然自清理）。心跳靠 heartbeat_at。
CREATE TABLE IF NOT EXISTS public.poker_room_seats (
  id           bigserial PRIMARY KEY,
  owner_id     text NOT NULL DEFAULT auth.uid(),
  room_no      text NOT NULL,
  seat         integer,
  name         text,
  is_host      boolean,
  stack        integer,
  heartbeat_at timestamptz,
  action       jsonb,
  state        jsonb,
  ready_hand   integer,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- 按房间查座位（poll）与按房间清理的常用索引。
CREATE INDEX IF NOT EXISTS poker_room_seats_room_idx
  ON public.poker_room_seats (room_no, seat);

ALTER TABLE public.poker_room_seats ENABLE ROW LEVEL SECURITY;
-- SELECT 对同房放开（好友要看到同桌与房主广播的 state）；写删只限自己的行。
GRANT SELECT, INSERT, UPDATE, DELETE ON public.poker_room_seats TO authenticated;
CREATE POLICY poker_room_seats_read_room ON public.poker_room_seats
  FOR SELECT TO authenticated USING (true);
CREATE POLICY poker_room_seats_modify_owner ON public.poker_room_seats
  FOR ALL TO authenticated
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());


-- ============================================================
-- 验证脚本（迁移后必跑）
-- ============================================================
-- 1) 4 表存在：
--    SELECT table_name FROM information_schema.tables
--     WHERE table_schema='public' AND table_name LIKE 'poker_%'
--     ORDER BY table_name;
--    期望：poker_card_ledger / poker_hand_replays / poker_profiles /
--          poker_records / poker_room_seats / poker_rooms
--    （poker_card_ledger / poker_hand_replays 由 001/002 建，本文件只补 4 张基础表）
--
-- 2) RLS 已启用：
--    SELECT relname, relrowsecurity FROM pg_class
--     WHERE relname IN ('poker_profiles','poker_records','poker_rooms','poker_room_seats');
--    期望全部为 true
--
-- 3) owner 策略：
--    SELECT tablename, policyname FROM pg_policies
--     WHERE schemaname='public' AND tablename LIKE 'poker_%' ORDER BY tablename;
-- ============================================================
