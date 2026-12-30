-- ============================================================
-- 账务信任边界收口（M4）：建档列权限 + 建房原子化
-- 应用：wbapp_2qkKI2ZGSh13zUKRFfD8Cm（首次执行于 2026-12-30）
--
-- 背景（review 2026-12-30 M4，两处账务信任边界漏洞）：
--   M4a poker_profiles 建档 INSERT 全列开放：
--       000 基线给的是表级 GRANT SELECT, INSERT, UPDATE，001 只收口了
--       UPDATE（REVOKE 表级 → GRANT nickname/avatar_url 两列），INSERT
--       仍是表级——客户端首次建档虽只 insert {nickname}，但攻击者可以在
--       同一条 insert 里夹带 room_cards:999999 直接绕过房卡。
--   M4b 建房与扣卡两步分离：
--       000 给 authenticated 表级 INSERT ON poker_rooms（见 000:109），
--       跳过 rpc 直接 insert 就能免卡建房；且 index.js「先建房后扣卡」
--       两步非原子，扣卡失败虽回滚 closeRoom，网络异常时仍会泄漏
--       active 房间。
--
-- 本文件三件事：
--   1) poker_profiles 的 INSERT 按「先撤表级、再按列授权」收口到
--      (nickname, avatar_url)——与 001 收口 UPDATE 同一套路。
--   2) 新增 SECURITY DEFINER rpc `poker_create_room`：余额校验 + 生成
--      房间号 + insert poker_rooms + 扣 1 张卡 + 记流水，**同一事务**完成。
--      token = room_no（与 poker_consume_room_card 同一幂等口径，客户端
--      建房后的幂等确认调用命中「幂等命中」不二次扣）。
--   3) REVOKE INSERT ON poker_rooms：直插通道整体收回，建房只能走 rpc。
--
-- ⚠️ 执行：按块单条/分组执行。涉及云端 rpc 名单变化，执行后必跑末尾
--    「验证脚本」（scripts/check-cloud-migration.js --sql 可打印同款）。
-- ⚠️ 换云端应用 = 换空库，本文件须对着当前应用重跑（顺序 000→001→002→003）。
-- ============================================================


-- ---------- 1. 建档列权限收口（M4a） ----------
-- ⚠️ PostgreSQL 陷阱（与 001 同款）：**列级 REVOKE 无效**——列级权限是
--    「追加授权」而非「限制」，只要表级 INSERT 还在，REVOKE INSERT (room_cards)
--    不会有任何效果。必须先撤表级，再按列重新授权。
REVOKE INSERT ON public.poker_profiles FROM authenticated;
GRANT INSERT (nickname, avatar_url) ON public.poker_profiles TO authenticated;
-- 收口后 authenticated 对 profiles 的 INSERT 只剩 nickname/avatar_url 两列：
--   owner_id   由 DEFAULT auth.uid() 填（客户端本来就禁止显式传）
--   room_cards / total_* / bonus_base 全走 DEFAULT（12 / 0 / 0）
--   last_checkin 只能由 poker_claim_daily rpc 写
-- 建档入口 auth.ensureProfile 传的就是 { nickname }，正常零改动；
-- 攻击者再往 insert 里塞 room_cards 会因列权限直接 42501。
-- 注：RLS 策略 poker_profiles_owner 是 FOR ALL，INSERT 走 WITH CHECK
--    (owner_id = auth.uid())，owner_id 仍由 DEFAULT 决定，不受影响。


-- ---------- 2. 原子建房 rpc（M4b）：验卡 + 生成房号 + 建房 + 扣卡 + 流水 ----------
-- 语义与客户端旧两步等价，但全部落在同一事务内：
--   未登录 / 无档案 / 房卡不足 → 不建房间、不扣卡（ok:false + reason）；
--   房号唯一索引冲突（23505）重试最多 5 次；
--   扣卡流水 token = room_no，与 poker_consume_room_card 的幂等键同一口径
--   （客户端建房后的重复确认调用命中唯一索引，不会二次扣）。
CREATE OR REPLACE FUNCTION public.poker_create_room(p_max integer DEFAULT 6, p_dur integer DEFAULT 0)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid  text := auth.uid();
  v_cards integer;
  v_new   integer;
  v_room  text;
  v_max   integer;
  v_dur   integer;
  i       integer;
BEGIN
  IF v_uid IS NULL THEN RETURN json_build_object('ok', false, 'reason', '未登录'); END IF;

  -- FOR UPDATE 锁行：与 poker_consume_room_card / poker_claim_* 同一套
  -- 抢占口径，并发调用只有先拿到锁的一方能看到扣卡前的余额。
  SELECT room_cards INTO v_cards FROM public.poker_profiles
   WHERE owner_id = v_uid ORDER BY id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'reason', '档案不存在'); END IF;
  IF v_cards < 1 THEN
    RETURN json_build_object('ok', false, 'reason', '房卡不足', 'roomCards', v_cards);
  END IF;

  -- 桌型钳取：人数 2..9（引擎与座位环的实际上限，牌桌侧还会再夹一次），
  -- 时长 >= 0（0 = 不限时）。越界参数按默认值收口，不报错——分享链接拼进来的
  -- 参数天然不可信，服务端给的安全值就是权威。
  v_max := LEAST(9, GREATEST(2, COALESCE(p_max, 6)));
  v_dur := GREATEST(0, COALESCE(p_dur, 0));

  -- 生成 6 位房间号，撞唯一索引（23505 = unique_violation）重试最多 5 次
  FOR i IN 1..5 LOOP
    v_room := (100000 + floor(random() * 900000))::text;
    BEGIN
      INSERT INTO public.poker_rooms (owner_id, room_no, mode, max_players, duration_min, status)
      VALUES (v_uid, v_room, 'friend', v_max, v_dur, 'active');
      EXIT;   -- 插入成功，跳出重试循环
    EXCEPTION
      WHEN unique_violation THEN
        IF i = 5 THEN
          RETURN json_build_object('ok', false, 'reason', '房间号生成失败，请重试');
        END IF;
    END;
  END LOOP;

  -- 同一事务扣 1 张卡 + 记流水。token = room_no：
  --  · 本函数自身天然不会重复（同一事务、同一次调用）；
  --  · 客户端 index.js 建房后仍会调一次 poker_consume_room_card(1, room_no)
  --    做幂等确认——(owner_id, token) 唯一索引命中，返回余额、不再扣。
  v_new := v_cards - 1;
  UPDATE public.poker_profiles SET room_cards = v_new WHERE owner_id = v_uid;
  INSERT INTO public.poker_card_ledger (owner_id, delta, reason, token, balance_after)
  VALUES (v_uid, -1, 'consume_room', v_room, v_new);

  RETURN json_build_object('ok', true, 'room_no', v_room, 'roomCards', v_new,
                           'max_players', v_max, 'duration_min', v_dur);
END;
$fn$;


-- ---------- 3. 函数执行授权 + 收回直插通道 ----------
GRANT EXECUTE ON FUNCTION public.poker_create_room(integer, integer) TO authenticated;

-- 建房直插通道收回（M4b 核心）：客户端不再能绕过扣卡凭空 insert 房间。
-- SELECT 保留（好友凭房号 findRoom / tryJoin 要读房间行的
-- max_players/duration_min 画桌型）。UPDATE/DELETE 从来就没给过（002 的
-- close/purge 均走 SECURITY DEFINER rpc）。
-- 注 1：000 的 RLS 策略 poker_rooms_insert_owner（WITH CHECK owner_id =
--   auth.uid()）随表级 INSERT 收回一并失效；保留不删——权限层已挡死，
--   DROP POLICY 多一次执行出错的机会面，留着无副作用。
-- 注 2：执行顺序必须在 GRANT EXECUTE **之后**、对 rpc 冷启动窗口的影响：
--   本块内 REVOKE 只影响客户端直插路径，rpc 经 SECURITY DEFINER 绕过表级
--   权限（函数以表 owner 身份执行 INSERT），故 poker_create_room 的 insert
--   不受本条 REVOKE 影响。
REVOKE INSERT ON public.poker_rooms FROM authenticated;


-- ============================================================
-- 验证脚本（迁移后必跑）
-- ============================================================
-- 1) 函数存在且 SECURITY DEFINER（应看到 10 行，poker_create_room 在列）：
--    SELECT p.proname AS fn, pg_get_function_identity_arguments(p.oid) AS args,
--           p.prosecdef AS security_definer
--      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--     WHERE n.nspname = 'public' AND p.proname LIKE 'poker%' ORDER BY p.proname;
--
-- 2) 权限矩阵（四个表级 INSERT 必须全为 false，两列 INSERT 必须为真）：
--    SELECT has_table_privilege('authenticated','public.poker_profiles','INSERT') AS profile_insert_table,
--           has_table_privilege('authenticated','public.poker_profiles','UPDATE') AS profile_update_table,
--           has_table_privilege('authenticated','public.poker_rooms','INSERT')     AS rooms_insert_table,
--           has_function_privilege('authenticated','public.poker_create_room(integer,integer)','EXECUTE') AS fn_create_room;
--    期望：profile_insert_table=f / profile_update_table=f / rooms_insert_table=f / fn_create_room=t
--
-- 3) 列级 INSERT 只剩两列：
--    SELECT column_name FROM information_schema.column_privileges
--     WHERE table_schema='public' AND table_name='poker_profiles'
--       AND grantee='authenticated' AND privilege_type='INSERT';
--    期望：avatar_url, nickname
--    （UPDATE 那组期望同为 avatar_url, nickname——001 收口后不应漂移）
--
-- 4) 冒烟（admin 上下文 auth.uid() 为 NULL，应返回「未登录」）：
--    SELECT public.poker_create_room(6, 0);
--
-- 5) 有档案用户实测（游戏内建房一次后）：
--    SELECT * FROM public.poker_card_ledger
--     WHERE reason='consume_room' ORDER BY id DESC LIMIT 1;
--    期望 balance_after = 建房前余额 - 1，token = 本次房间号。
-- ============================================================
