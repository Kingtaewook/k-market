-- 지금까지의 신호 알림 정리 (눌림목 · 다이아몬드 · 황금 다이아몬드) — 태욱 12/10
delete from public.notifications where kind in ('signal', 'diamond');
delete from public.signals;
delete from public.signal_cand;
