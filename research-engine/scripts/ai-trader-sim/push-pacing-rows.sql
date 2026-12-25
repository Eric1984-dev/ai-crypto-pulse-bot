-- Rows for push-pacing-sim.mjs: one row per AI Trader push buy ("[experiment pick]"), read-only.
-- Run against the Pi database through the operator's SSH tunnel; export opened, pnl and down4h as JSON
-- (opened as ISO UTC, pnl and down4h as numbers). Change the date filter to extend the sample.
-- down4h is rebuilt from candles (liquid = EUR 300k turnover over 24 h of 1h candles, last 5m close against
-- the close of the 1h candle opened 4 hours before the review hour). Checked 2026-12-23 against the stored
-- review_context.marketSituation.down4hPercent on 50 reviews: mean difference 4.5 points. From 2026-12-21 17:00
-- the stored value exists and is exact (coalesce it first when the sample is newer).
with e as (
  select s.id sid, s.symbol, s.created_at sig_at, r.started_at rs,
         (r.review_context->'marketSituation'->>'down4hPercent')::numeric st4
  from "AI_Crypto_Bot_AI_Trader_Signals" s
  join "AI_Crypto_Bot_AI_Trader_Runs" r on r.id = s.run_id
  where s.kind = 'ENTRY' and s.thesis like '[experiment pick]%' and s.created_at >= '2026-12-16'
), pos as (
  select e.*, p.id pid, p.created_at opened, p.unrealized_pnl,
         row_number() over (partition by e.sid order by abs(extract(epoch from (p.created_at - e.sig_at)))) rn
  from e join "AI_Crypto_Bot_Positions" p
    on p.symbol = e.symbol and p.strategy_version like '4.0.0%'
   and abs(extract(epoch from (p.created_at - e.sig_at))) < 600
), pp as (select * from pos where rn = 1),
pn as (
  select pp.*, coalesce((select sum(t.realized_pnl) from "AI_Crypto_Bot_Trades" t
                         where t.position_id = pp.pid and t.side = 'SELL'), pp.unrealized_pnl) pnl
  from pp
), liq as (
  select pn.sid, c.symbol from pn
  join "AI_Crypto_Bot_Candles" c on c."interval" = '1h'
   and c."timestamp" > pn.rs - interval '25 hours' and c."timestamp" <= pn.rs
  group by pn.sid, c.symbol having sum(c.close * c.volume) >= 300000
), px as (
  select l.sid, l.symbol,
    (select c.close from "AI_Crypto_Bot_Candles" c where c.symbol = l.symbol and c."interval" = '5m'
       and c."timestamp" <= pn.rs order by c."timestamp" desc limit 1) now5,
    (select c.close from "AI_Crypto_Bot_Candles" c where c.symbol = l.symbol and c."interval" = '1h'
       and c."timestamp" = date_trunc('hour', pn.rs) - interval '4 hours') h4
  from liq l join pn on pn.sid = l.sid
), b as (
  select sid, round(100.0 * sum((now5 < h4)::int) / count(*)) d4 from px
  where now5 is not null and h4 is not null and symbol not like 'USD%' group by sid
)
select pn.opened, pn.symbol, round(pn.pnl::numeric, 2) pnl, coalesce(pn.st4, b.d4) down4h
from pn left join b on b.sid = pn.sid order by pn.opened;
