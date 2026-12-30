-- ============================================================
-- M3（2026-12-30 全量 review）：poker_room_seats 房主伪冒防护
--   is_host 客户端可写 + hostRow() 信任它 → 伪造房主广播
--   + SELECT 策略 USING(true) 任意登录用户可读全库所有房间的 state/snapshot
--
-- 背景：
--   1) poker_room_seats.is_host 是行上普通布尔列，客户端 join/upsert 可任意写。
--      好友写 is_host:true 伪冒房主 → 客户端 hostRow() 旧口径取「第一条
--      is_host 行」，伪造行的 state（牌局快照）会被镜像端当真 → 牌局被劫持。
--      客户端配套修复：room-sync.js 的 hostRow(rows, hostUid) 改为按
--      poker_rooms.owner_id 精确匹配（table.js 传入房间真实 owner uid）。
--      本文件在服务端再加一道：BEFORE 触发器按房间真实 owner 强制改写
--      NEW.is_host——好友伪写 true 落库前被覆盖为 false，双向兜底。
--   2) 000 的 poker_room_seats_read_room 策略 USING(true)：任意登录用户
--      可读**全库所有房间**的座位行 state（含真人底牌快照）。收紧为
--      「自己的行 OR 同房成员可读同房全部行」。
--
-- ⚠️ 执行方式：按块单条/分组执行，重复执行幂等（OR REPLACE / IF EXISTS）。
-- ⚠️ 换应用 = 换空库：本文件必须在 000（建表）之后执行，顺序 000→001→002→003→004。
-- ============================================================


-- ---------- 1. 触发器：is_host 由房间真实 owner 决定（客户端无法伪冒） ----------
-- BEFORE INSERT OR UPDATE：查 poker_rooms 里该房号的 active/ended 房间行
-- （status <> 'closed'；closed 房已销毁，找不房间行 → false），拿真实 owner
-- 与当前登录用户比对：
--   房主本人插入/更新自己的行  → is_host 被改写为 true（即使客户端漏传）
--   好友伪写 is_host=true      → 落库前被覆盖为 false（伪冒在服务端消除）
--   房间不存在 / 已 closed     → false（closeRoom 后残留行不再有房主语义）
-- SECURITY DEFINER 使触发器函数以表 owner 身份查 poker_rooms——绕过
-- poker_rooms 的 RLS 读限制（好友房房间行对所有登录用户可读，这里主要为
-- 统一口径），同时避免递归/权限问题；SET search_path 固定 public，
-- 防搜索路径挟持（与 001/002 的 rpc 写法一致）。
CREATE OR REPLACE FUNCTION public.poker_room_seats_guard_host()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_owner text;
BEGIN
  SELECT owner_id INTO v_owner
    FROM public.poker_rooms
   WHERE room_no = NEW.room_no AND status <> 'closed'
   ORDER BY id DESC LIMIT 1;
  NEW.is_host := (v_owner IS NOT NULL AND v_owner = COALESCE(auth.uid(), NEW.owner_id));
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_poker_room_seats_host ON public.poker_room_seats;
CREATE TRIGGER trg_poker_room_seats_host
  BEFORE INSERT OR UPDATE ON public.poker_room_seats
  FOR EACH ROW EXECUTE FUNCTION public.poker_room_seats_guard_host();


-- ---------- 2. 成员判定辅助函数（供 SELECT 策略用） ----------
-- 「我在房间 p_room 里有自己的座位行」→ 是该房成员 → 可读该房全部座位行。
-- 必须是 SECURITY DEFINER：函数属主（表 owner）查表绕过 RLS，避免策略
-- 自引用递归（普通 SQL 函数在 RLS 策略里查本表，会把该策略再套一层，
-- 直接报错/语义错乱）。STABLE：同语句内重复调用可缓存，降低每行开销。
CREATE OR REPLACE FUNCTION public.poker_is_room_member(p_room text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.poker_room_seats s
     WHERE s.room_no = p_room AND s.owner_id = auth.uid())
$fn$;

GRANT EXECUTE ON FUNCTION public.poker_is_room_member(text) TO authenticated;


-- ---------- 3. 收紧 SELECT 策略 ----------
-- 旧（000）：USING (true) —— 任意登录用户可读全库所有房间的 state/snapshot
--            （state 含真人底牌快照，这是本次被点名的越权面）。
-- 新：本人行可读，或「同房成员」（在该房有自己的行）可读同房全部行。
-- 必要性时序（好友冷启动）：bootstrapSync 先 poll（好友尚无 seat 行，
--            member 判定为 false、本人也无行 → 返回空），随后 join 建立
--            自己的行，之后的 poll 即读到同房全部行——「先 poll 再 join」
--            的既有流程与该策略自洽，冷启动首拍空行是既有行为（等待室
--            本来就还没人），不是回归。
--
-- 关于旧策略 poker_room_seats_modify_owner（FOR ALL USING/WITH CHECK
-- owner_id=auth.uid()）：PG 对同一角色的 PERMISSIVE 策略按 OR 合并——
-- read_room 与它的 SELECT 分支取并集。读**他人行**时 modify_owner 的
-- USING(owner_id=auth.uid()) 为 false，不影响本策略的 member 判定；
-- 读**自己行**时两条都放行（新策略 OR 条件已含 owner_id=auth.uid()）。
-- 故保留 FOR ALL 原样（DROP+CREATE 确保重跑幂等），宽严程度不变：
-- 收紧只发生在「非本人在库行」的读上。若日后要拆成 INSERT/UPDATE/DELETE
-- 三条非 ALL 策略，务必先确认 SELECT 语义不再由 modify_owner 提供。
DROP POLICY IF EXISTS poker_room_seats_read_room ON public.poker_room_seats;
CREATE POLICY poker_room_seats_read_room ON public.poker_room_seats
  FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR public.poker_is_room_member(room_no));

-- 写删策略原样重建（幂等；语义同 000：RLS 只允许改/删自己的行）。
-- is_host 列的写入虽仍走这条策略放行，但任何 is_host 值都会被上面 ① 的
-- BEFORE 触发器按房间真实 owner 强制改写——客户端「能写」但「写了不算」。
DROP POLICY IF EXISTS poker_room_seats_modify_owner ON public.poker_room_seats;
CREATE POLICY poker_room_seats_modify_owner ON public.poker_room_seats
  FOR ALL TO authenticated
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());


-- ============================================================
-- 验证脚本（迁移后必跑）
-- ============================================================
-- 1) 触发器存在：
--    SELECT tgname, tgenabled FROM pg_trigger
--     WHERE tgrelid = 'public.poker_room_seats'::regclass AND NOT tgisinternal;
--    期望：trg_poker_room_seats_host
--
-- 2) 策略（read_room 必须含两个 OR 分支）：
--    SELECT policyname, cmd, qual FROM pg_policies
--     WHERE schemaname='public' AND tablename='poker_room_seats';
--    期望：poker_room_seats_read_room / SELECT /
--         (owner_id = auth.uid() OR public.poker_is_room_member(room_no))
--
-- 3) 冒烟 —— 房主插行 is_host 强制 true；好友伪写强制 false（需两个会话或
--    SET request.jwt.claims 模拟 auth.uid()，admin 上下文 auth.uid() 为 NULL）：
--    -- 房主（uid=房主）：INSERT ... is_host 省略 → SELECT 后应见 is_host=true
--    -- 好友（uid≠房主）：INSERT ... is_host=true → SELECT 后应见 is_host=false
-- ============================================================
