-- Additive migration. Run once through the Supabase SQL editor or migration CLI.
create table if not exists public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  product_id text not null check (product_id = 'nextup-exam-pass'),
  mode text not null check (mode in ('test','live')),
  key_id text not null,
  razorpay_order_id text unique,
  receipt text not null unique,
  amount integer not null default 9900 check (amount = 9900),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'creating' check (status in ('creating','created','attempted','paid','refunded','create_failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reconciled_at timestamptz,
  reconciliation_error boolean not null default false,
  unique(user_id, product_id, mode)
);
create index if not exists payment_orders_reconcile_idx on public.payment_orders(mode, reconciled_at nulls first);
create table if not exists public.payment_attempts (
  payment_id text primary key,
  order_id uuid not null references public.payment_orders(id),
  status text not null check (status in ('created','authorized','captured','failed','refunded')),
  amount integer not null check (amount = 9900),
  currency text not null check (currency = 'INR'),
  amount_refunded integer not null default 0 check (amount_refunded between 0 and 9900),
  purchased_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists payment_attempts_order_idx on public.payment_attempts(order_id);
create table if not exists public.premium_entitlements (
  user_id uuid not null references auth.users(id), product_id text not null,
  mode text not null check (mode in ('test','live')),
  order_id uuid not null references public.payment_orders(id),
  payment_id text not null references public.payment_attempts(payment_id),
  active boolean not null default false, purchased_at timestamptz not null default now(),
  primary key(user_id,product_id,mode)
);
create table if not exists public.payment_webhook_events (
  event_id text primary key, body_hash text not null,
  event_type text not null, processed_at timestamptz not null default now()
);
create table if not exists public.payment_webhook_inbox (
 event_id text primary key, body_hash text not null, event_type text not null,
 payment_id text not null, mode text not null, created_at timestamptz not null default now(),
 processed_at timestamptz, last_attempt_at timestamptz, failed boolean not null default false
);
create index if not exists payment_webhook_pending_idx on public.payment_webhook_inbox(mode,created_at) where processed_at is null;
create table if not exists public.premium_materials (
  id text primary key, title text not null, subject text not null,
  description text not null, preview_questions jsonb not null default '[]',
  storage_path text not null unique, published boolean not null default false,
  created_at timestamptz not null default now()
);

-- No browser role can modify money, events, entitlements or private storage.
alter table public.payment_orders enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.premium_entitlements enable row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.payment_webhook_inbox enable row level security;
alter table public.premium_materials enable row level security;
revoke all on public.payment_orders, public.payment_attempts, public.premium_entitlements, public.payment_webhook_events, public.premium_materials from anon, authenticated;
revoke all on public.payment_webhook_inbox from anon, authenticated;
grant all on public.payment_webhook_inbox to service_role;
grant select on public.payment_orders, public.premium_entitlements to authenticated;
grant select(id,title,subject,description,preview_questions) on public.premium_materials to anon, authenticated;
grant all on public.payment_orders, public.payment_attempts, public.premium_entitlements, public.payment_webhook_events, public.premium_materials to service_role;
create policy "payment order owner reads" on public.payment_orders for select to authenticated using (auth.uid() = user_id);
create policy "entitlement owner reads" on public.premium_entitlements for select to authenticated using (auth.uid() = user_id);
create policy "published material metadata" on public.premium_materials for select using (published);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('nextup-premium','nextup-premium',false,26214400,array['application/pdf'])
on conflict(id) do nothing;
-- If this bucket already existed publicly, refuse to proceed rather than expose content.
do $$ begin
 if exists(select 1 from storage.buckets where id='nextup-premium' and public) then
  raise exception 'nextup-premium must be a private bucket before payments can be enabled';
 end if;
end $$;

-- This restriction also wins over an older broad permissive Storage policy.
create policy "premium objects are server only" on storage.objects
as restrictive for all to anon, authenticated
using (bucket_id <> 'nextup-premium') with check (bucket_id <> 'nextup-premium');

create or replace function public.reserve_payment_order(p_user uuid, p_mode text, p_key text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v public.payment_orders; v_claim boolean := false;
begin
 insert into payment_orders(user_id,product_id,mode,key_id,receipt)
 values(p_user,'nextup-exam-pass',p_mode,p_key,'nx_'||replace(gen_random_uuid()::text,'-',''))
 on conflict(user_id,product_id,mode) do nothing returning * into v;
 if found then v_claim := true;
 else
  select * into v from payment_orders where user_id=p_user and product_id='nextup-exam-pass' and mode=p_mode for update;
  if v.status='create_failed' and v.razorpay_order_id is null then
   update payment_orders set status='creating',key_id=p_key,updated_at=now() where id=v.id returning * into v;
   v_claim := true;
  end if;
 end if;
 return jsonb_build_object('order',to_jsonb(v),'claimed',v_claim);
end $$;

create or replace function public.apply_verified_payment(p_order uuid,p_payment jsonb,p_event text default null,p_hash text default null,p_type text default null)
returns void language plpgsql security invoker set search_path=public as $$
declare v public.payment_orders; prior public.payment_attempts; chosen public.payment_attempts; prior_hash text;
 v_status text; v_refund integer; v_paid_at timestamptz;
begin
 select * into strict v from payment_orders where id=p_order for update;
 if p_event is not null then
  insert into payment_webhook_events(event_id,body_hash,event_type) values(p_event,p_hash,p_type) on conflict do nothing;
  if not found then
   select body_hash into prior_hash from payment_webhook_events where event_id=p_event;
   if prior_hash <> p_hash then raise exception 'Webhook event collision'; end if;
   return;
  end if;
 end if;
 if (p_payment->>'order_id') is distinct from v.razorpay_order_id or v.razorpay_order_id is null
  or (p_payment->>'amount')::integer is distinct from v.amount or (p_payment->>'currency') is distinct from v.currency
  or (p_payment->>'id') !~ '^pay_[A-Za-z0-9]+$'
  or not (p_payment ?& array['id','order_id','amount','currency','status','captured','amount_refunded','created_at']) then
  raise exception 'Payment mismatch';
 end if;
 v_status := p_payment->>'status'; v_refund := (p_payment->>'amount_refunded')::integer;
 if v_status='captured' and (p_payment->>'captured')::boolean is distinct from true then raise exception 'Capture not confirmed'; end if;
 select * into prior from payment_attempts where payment_id=p_payment->>'id';
 if found and prior.order_id<>v.id then raise exception 'Payment already belongs to another order'; end if;
 v_refund := greatest(v_refund,coalesce(prior.amount_refunded,0));
 if v_refund=9900 or prior.status='refunded' then v_status := 'refunded';
 elsif prior.status='captured' then v_status := 'captured';
 elsif prior.status='authorized' and v_status='created' then v_status := 'authorized'; end if;
 v_paid_at := case when v_status in ('captured','refunded') then coalesce(prior.purchased_at,now()) else prior.purchased_at end;
 insert into payment_attempts(payment_id,order_id,status,amount,currency,amount_refunded,purchased_at)
 values(p_payment->>'id',v.id,v_status,v.amount,v.currency,v_refund,v_paid_at)
 on conflict(payment_id) do update set status=excluded.status,amount_refunded=excluded.amount_refunded,purchased_at=excluded.purchased_at,updated_at=now();
 select * into chosen from payment_attempts where order_id=v.id and status='captured' and amount_refunded<9900 order by purchased_at limit 1;
 if found then
  insert into premium_entitlements(user_id,product_id,mode,order_id,payment_id,active,purchased_at)
  values(v.user_id,v.product_id,v.mode,v.id,chosen.payment_id,true,chosen.purchased_at)
  on conflict(user_id,product_id,mode) do update set active=true,payment_id=excluded.payment_id,purchased_at=excluded.purchased_at;
  update payment_orders set status='paid',updated_at=now(),reconciled_at=now(),reconciliation_error=false where id=v.id;
 else
  update premium_entitlements set active=false where order_id=v.id;
  update payment_orders set status=case when exists(select 1 from payment_attempts where order_id=v.id and status='refunded') then 'refunded' else 'attempted' end,updated_at=now(),reconciled_at=now(),reconciliation_error=false where id=v.id;
 end if;
 if p_event is not null then update payment_webhook_inbox set processed_at=now(),failed=false where event_id=p_event; end if;
end $$;

create or replace function public.payment_admin_metrics(p_mode text)
returns jsonb language sql security invoker set search_path=public as $$
 select jsonb_build_object(
  'successful_payments',(select count(*) from payment_attempts a join payment_orders o on o.id=a.order_id where o.mode=p_mode and a.purchased_at is not null),
  'gross_revenue_paise',(select coalesce(sum(a.amount),0) from payment_attempts a join payment_orders o on o.id=a.order_id where o.mode=p_mode and a.purchased_at is not null),
  'refunded_paise',(select coalesce(sum(a.amount_refunded),0) from payment_attempts a join payment_orders o on o.id=a.order_id where o.mode=p_mode),
  'failed_attempts',(select count(*) from payment_attempts a join payment_orders o on o.id=a.order_id where o.mode=p_mode and a.status='failed'),
  'pending_orders',(select count(*) from payment_orders where mode=p_mode and status in ('creating','created','attempted')),
  'premium_users',(select count(*) from premium_entitlements where mode=p_mode and active),
  'checkout_accounts',(select count(*) from payment_orders where mode=p_mode),
  'reconciliation_errors',(select count(*) from payment_orders where mode=p_mode and reconciliation_error),
  'unreconciled_orders',(select count(*) from payment_orders where mode=p_mode and reconciled_at is null)
 );
$$;
revoke all on function public.reserve_payment_order(uuid,text,text),public.apply_verified_payment(uuid,jsonb,text,text,text),public.payment_admin_metrics(text) from public, anon, authenticated;
grant execute on function public.reserve_payment_order(uuid,text,text),public.apply_verified_payment(uuid,jsonb,text,text,text),public.payment_admin_metrics(text) to service_role;
