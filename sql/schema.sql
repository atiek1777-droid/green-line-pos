-- =====================================================================
-- GREEN LINE - مغسلة الخط الأخضر
-- schema.sql  (Supabase / PostgreSQL)
-- شغّله مرة واحدة في Supabase > SQL Editor على مشروع جديد فارغ.
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1) الجداول
-- ---------------------------------------------------------------------
create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  username   text unique check (username is null or username ~ '^[a-z0-9._-]{1,40}$'),  -- رقم الدخول (1، 2، ...)
  full_name  text not null default '' check (length(full_name) <= 100),
  role       text not null default 'cashier' check (role in ('admin','cashier')),
  is_active  boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.app_settings (
  key        text primary key,
  value      jsonb not null,
  is_public  boolean not null default false,   -- هل يقرؤها الكاشير؟
  updated_at timestamptz not null default now()
);

create table public.employees (
  id         uuid primary key default gen_random_uuid(),
  full_name  text not null check (length(btrim(full_name)) between 2 and 100),
  status     text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- بيانات حساسة (للمدير فقط)
create table public.employee_private (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  phone       text,
  base_salary numeric(12,2) not null default 0 check (base_salary >= 0),
  hired_at    date,
  notes       text
);

create table public.services (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (length(btrim(name)) between 2 and 80),
  description  text,
  is_active    boolean not null default true,
  image        text check (image is null or image ~ '^[a-z0-9_-]{1,30}$'),   -- مفتاح صورة البطاقة (normal, wax, ...)
  sort_order   int not null default 100,
  price_small  numeric(12,2) not null check (price_small  >= 0),
  price_medium numeric(12,2) not null check (price_medium >= 0),
  price_large  numeric(12,2) not null check (price_large  >= 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index services_name_uq on public.services (lower(btrim(name)));

create table public.vehicles (
  id                uuid primary key default gen_random_uuid(),
  plate_normalized  text not null unique check (length(plate_normalized) between 2 and 15),
  plate_display     text not null,
  car_type          text check (length(car_type) <= 50),
  phone_normalized  text,
  paid_counter      int not null default 0 check (paid_counter >= 0),       -- غسلات مدفوعة منذ آخر مجانية
  total_paid_washes int not null default 0 check (total_paid_washes >= 0),
  total_free_washes int not null default 0 check (total_free_washes >= 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index vehicles_phone_idx on public.vehicles (phone_normalized);
create index vehicles_plate_prefix_idx on public.vehicles (plate_normalized text_pattern_ops);

-- عدّاد الفواتير (تسلسل بلا فجوات)
create table public.invoice_counter (
  id      int primary key check (id = 1),
  last_no bigint not null default 0
);

create table public.discount_codes (
  id          uuid primary key default gen_random_uuid(),
  label       text not null check (length(btrim(label)) between 2 and 60),
  code_hash   text not null,                      -- bcrypt، لا يُخزَّن الكود نفسه
  max_percent numeric(5,2) check (max_percent > 0 and max_percent <= 100),
  is_active   boolean not null default true,
  created_by  uuid references public.profiles(id),
  created_at  timestamptz not null default now()
);

create table public.invoices (
  id                        uuid primary key default gen_random_uuid(),
  invoice_no                bigint not null unique,
  client_request_id         uuid not null unique,       -- منع التكرار عند إعادة الإرسال
  vehicle_id                uuid not null references public.vehicles(id) on delete restrict,
  plate_snapshot            text not null,
  car_type_snapshot         text,
  phone_snapshot            text,
  car_class                 text not null check (car_class in ('small','medium','large')),
  employee_id               uuid not null references public.employees(id) on delete restrict,
  subtotal                  numeric(12,2) not null check (subtotal >= 0),
  discount_amount           numeric(12,2) not null default 0 check (discount_amount >= 0),
  loyalty_discount          numeric(12,2) not null default 0 check (loyalty_discount >= 0),
  total                     numeric(12,2) not null check (total >= 0),
  payment_method            text check (payment_method in ('cash','card','transfer')),
  payment_status            text not null check (payment_status in ('paid','unpaid')),
  status                    text not null default 'issued' check (status in ('issued','cancelled')),
  is_free_wash              boolean not null default false,
  loyalty_required_at_issue int not null check (loyalty_required_at_issue >= 1),
  paid_at                   timestamptz,
  paid_by                   uuid references public.profiles(id),
  cancelled_at              timestamptz,
  cancelled_by              uuid references public.profiles(id),
  cancel_reason             text,
  created_by                uuid not null references public.profiles(id),
  created_at                timestamptz not null default now(),
  constraint invoices_total_chk  check (total = subtotal - discount_amount - loyalty_discount),
  constraint invoices_paid_chk   check (payment_status = 'unpaid' or payment_method is not null),
  constraint invoices_cancel_chk check ((status = 'cancelled') = (cancelled_at is not null))
);
create index invoices_created_idx on public.invoices (created_at);
create index invoices_vehicle_idx on public.invoices (vehicle_id, created_at desc);
create index invoices_creator_idx on public.invoices (created_by, created_at desc);

create table public.invoice_items (
  id                uuid primary key default gen_random_uuid(),
  invoice_id        uuid not null references public.invoices(id) on delete restrict,
  service_id        uuid references public.services(id) on delete restrict,  -- null = خدمة مخصصة
  name_snapshot     text not null,
  is_custom         boolean not null default false,
  base_price        numeric(12,2) not null check (base_price >= 0),  -- السعر المعتمد وقت الإصدار
  final_price       numeric(12,2) not null,
  adjustment_reason text,
  constraint items_price_chk  check (final_price >= base_price),
  constraint items_custom_chk check ((is_custom and service_id is null) or (not is_custom and service_id is not null)),
  constraint items_reason_chk check (final_price = base_price or length(btrim(coalesce(adjustment_reason,''))) >= 3)
);
create index invoice_items_invoice_idx on public.invoice_items (invoice_id);
create unique index invoice_items_inv_svc_uq on public.invoice_items (invoice_id, service_id) where service_id is not null;

create table public.wash_jobs (
  id                uuid primary key default gen_random_uuid(),
  invoice_id        uuid not null unique references public.invoices(id) on delete restrict,
  vehicle_id        uuid not null references public.vehicles(id) on delete restrict,
  employee_id       uuid not null references public.employees(id) on delete restrict,
  commission_amount numeric(12,2) not null default 0 check (commission_amount >= 0),
  washed_at         timestamptz not null default now()
);
create index wash_jobs_employee_idx on public.wash_jobs (employee_id, washed_at);

create table public.discount_approvals (
  id         uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references public.invoices(id) on delete restrict,
  code_id    uuid not null references public.discount_codes(id) on delete restrict,
  used_by    uuid not null references public.profiles(id),
  amount     numeric(12,2) not null check (amount > 0),
  reason     text not null check (length(btrim(reason)) >= 3),
  created_at timestamptz not null default now()
);

create table public.discount_attempts (          -- محاولات الكود الفاشلة (للحد من التخمين)
  id           bigint generated always as identity primary key,
  user_id      uuid not null,
  attempted_at timestamptz not null default now()
);
create index discount_attempts_idx on public.discount_attempts (user_id, attempted_at);

create table public.loyalty_events (
  id            bigint generated always as identity primary key,
  vehicle_id    uuid not null references public.vehicles(id) on delete restrict,
  invoice_id    uuid not null references public.invoices(id) on delete restrict,
  event_type    text not null check (event_type in ('earn','redeem','reverse_earn','reverse_redeem')),
  counter_after int not null,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  unique (invoice_id, event_type)                -- يمنع مكافأة مكررة لنفس الفاتورة
);
create index loyalty_events_vehicle_idx on public.loyalty_events (vehicle_id);

create table public.expenses (
  id           uuid primary key default gen_random_uuid(),
  category     text not null check (length(btrim(category)) between 2 and 50),
  description  text,
  amount       numeric(12,2) not null check (amount > 0),
  expense_date date not null default current_date,
  created_by   uuid default auth.uid() references public.profiles(id),
  created_at   timestamptz not null default now()
);
create index expenses_date_idx on public.expenses (expense_date);

create table public.employee_advances (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid not null references public.employees(id) on delete restrict,
  amount       numeric(12,2) not null check (amount > 0),
  advance_date date not null default current_date,
  deduct_month date not null check (extract(day from deduct_month) = 1),  -- أول يوم من شهر الخصم
  note         text,
  created_by   uuid default auth.uid() references public.profiles(id),
  created_at   timestamptz not null default now()
);
create index employee_advances_idx on public.employee_advances (employee_id, deduct_month);

create table public.employee_deductions (
  id             uuid primary key default gen_random_uuid(),
  employee_id    uuid not null references public.employees(id) on delete restrict,
  amount         numeric(12,2) not null check (amount > 0),
  deduction_date date not null default current_date,
  reason         text not null check (length(btrim(reason)) >= 3),
  created_by     uuid default auth.uid() references public.profiles(id),
  created_at     timestamptz not null default now()
);
create index employee_deductions_idx on public.employee_deductions (employee_id, deduction_date);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  table_name text not null,
  record_id  text,
  action     text not null,
  old_data   jsonb,
  new_data   jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index audit_log_idx on public.audit_log (table_name, changed_at desc);

-- ---------------------------------------------------------------------
-- 2) قيم الإعدادات الأولية (إعدادات النظام وليست بيانات تجريبية)
-- ---------------------------------------------------------------------
insert into public.invoice_counter (id, last_no) values (1, 0);

insert into public.app_settings (key, value, is_public) values
  ('business_name',           '"GREEN LINE - مغسلة الخط الأخضر"', true),
  ('business_phone',          '"0558544362"',  true),
  ('currency_code',           '"SAR"',         true),
  ('currency_symbol',         '"ر.س"',         true),
  ('timezone',                '"Asia/Riyadh"', true),
  ('invoice_prefix',          '"GL-"',         true),
  ('loyalty_enabled',         'true',          true),
  ('loyalty_paid_required',   '4',             true),   -- 4 مدفوعة ثم الخامسة مجانية
  ('commission_mode',         '"none"',        false),  -- none | percent | fixed
  ('commission_value',        '0',             false),
  ('commission_on_free_wash', 'false',         false);

-- الخدمات الأولية (أسعار العميل، ويعدّلها المدير من شاشة الخدمات)
insert into public.services (name, description, price_small, price_medium, price_large, image, sort_order) values
  ('الغسيل العادي',            null,                       20,  25,  30,  'normal',    10),
  ('غسيل الواكس',              null,                       25,  30,  35,  'wax',       20),
  ('غسيل النانو',              null,                       35,  40,  45,  'nano',      30),
  ('غسيل الشامبو التحضيري',    null,                       25,  30,  35,  'shampoo',   40),
  ('التلميع الداخلي',          'السعر حسب حالة السيارة',  250, 250, 250, 'interior',  50),
  ('غسيل بستم (أسفل السيارة)', 'السعر يحدده المدير',        0,   0,   0,  'underbody', 60),
  ('رش ماء',                   null,                        5,   5,   5,  'spray',     70)
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 3) دوال مساعدة
-- ---------------------------------------------------------------------
create or replace function public.normalize_plate(p text) returns text
language sql immutable set search_path = pg_catalog as $$
  select nullif(
    regexp_replace(
      upper(translate(coalesce(p, ''),
        '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹أإآٱى',
        '01234567890123456789ااااي')),
      '[^0-9A-Z\u0621-\u063A\u0641-\u064A]', '', 'g'),
    '')
$$;

create or replace function public.normalize_phone(p text) returns text
language plpgsql immutable set search_path = pg_catalog as $$
declare d text;
begin
  d := regexp_replace(
         translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
         '[^0-9]', '', 'g');
  if d = '' then return null; end if;
  if d like '00966%' then d := '0' || substr(d, 6);
  elsif d like '966%' and length(d) = 12 then d := '0' || substr(d, 4);
  elsif d like '5%' and length(d) = 9 then d := '0' || d;
  end if;
  return d;
end $$;

create or replace function public.current_user_role() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.is_active
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.current_user_role() = 'admin', false)
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.current_user_role() in ('admin','cashier'), false)
$$;

create or replace function public.setting(p_key text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select value from public.app_settings where key = p_key
$$;

-- ---------------------------------------------------------------------
-- 4) Triggers: إنشاء الملف الشخصي، الحماية، عدم التعديل، التدقيق
-- ---------------------------------------------------------------------
-- أي مستخدم جديد يُنشأ كاشير غير مفعّل. الدور لا يُقرأ من بيانات المستخدم أبداً.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user text := lower(split_part(coalesce(new.email, ''), '@', 1));
begin
  if v_user !~ '^[a-z0-9._-]{1,40}$' or exists (select 1 from public.profiles where username = v_user) then
    v_user := null;
  end if;
  insert into public.profiles (id, username, full_name, role, is_active)
  values (new.id, v_user,
          left(coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email,''), '@', 1)), 100),
          'cashier', false)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- منع حذف/تعطيل آخر مدير
create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if old.role = 'admin' and old.is_active
       and not exists (select 1 from public.profiles p
                       where p.id <> old.id and p.role = 'admin' and p.is_active) then
      raise exception 'cannot_remove_last_admin';
    end if;
    return old;
  end if;

  if new.id <> old.id then raise exception 'id_immutable'; end if;
  if old.role = 'admin' and old.is_active and (new.role <> 'admin' or not new.is_active)
     and not exists (select 1 from public.profiles p
                     where p.id <> old.id and p.role = 'admin' and p.is_active) then
    raise exception 'cannot_remove_last_admin';
  end if;
  return new;
end $$;

create trigger profiles_guard_trg
  before update or delete on public.profiles
  for each row execute function public.profiles_guard();

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin new.updated_at := now(); return new; end $$;

create trigger employees_touch before update on public.employees for each row execute function public.touch_updated_at();
create trigger services_touch  before update on public.services  for each row execute function public.touch_updated_at();
create trigger vehicles_touch  before update on public.vehicles  for each row execute function public.touch_updated_at();

-- التحقق من قيم الإعدادات
create or replace function public.validate_setting() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare v text := new.value #>> '{}';
begin
  case new.key
    when 'loyalty_paid_required' then
      if jsonb_typeof(new.value) <> 'number' or v !~ '^[1-9][0-9]{0,2}$' then
        raise exception 'invalid_setting: loyalty_paid_required'; end if;
    when 'commission_mode' then
      if jsonb_typeof(new.value) <> 'string' or v not in ('none','percent','fixed') then
        raise exception 'invalid_setting: commission_mode'; end if;
    when 'commission_value' then
      if jsonb_typeof(new.value) <> 'number' or v::numeric < 0 or v::numeric > 100000 then
        raise exception 'invalid_setting: commission_value'; end if;
    when 'loyalty_enabled', 'commission_on_free_wash' then
      if jsonb_typeof(new.value) <> 'boolean' then
        raise exception 'invalid_setting: %', new.key; end if;
    when 'timezone' then
      if jsonb_typeof(new.value) <> 'string'
         or not exists (select 1 from pg_timezone_names where name = v) then
        raise exception 'invalid_setting: timezone'; end if;
    when 'business_name','business_phone','currency_code','currency_symbol','invoice_prefix' then
      if jsonb_typeof(new.value) <> 'string' or length(btrim(v)) = 0 or length(v) > 100 then
        raise exception 'invalid_setting: %', new.key; end if;
    else null;
  end case;
  new.updated_at := now();
  return new;
end $$;

create trigger app_settings_validate
  before insert or update on public.app_settings
  for each row execute function public.validate_setting();

-- السلفة: شهر الخصم يُضبط تلقائياً على أول الشهر
create or replace function public.advances_defaults() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  new.deduct_month := date_trunc('month', coalesce(new.deduct_month, new.advance_date)::timestamp)::date;
  return new;
end $$;

create trigger employee_advances_defaults
  before insert or update on public.employee_advances
  for each row execute function public.advances_defaults();

-- السجلات المالية غير قابلة للتعديل أو الحذف
create or replace function public.block_mutation() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'immutable_record: % on %', tg_op, tg_table_name using errcode = '55000';
end $$;

create trigger invoice_items_immutable      before update or delete on public.invoice_items      for each row execute function public.block_mutation();
create trigger wash_jobs_immutable          before update or delete on public.wash_jobs          for each row execute function public.block_mutation();
create trigger discount_approvals_immutable before update or delete on public.discount_approvals for each row execute function public.block_mutation();
create trigger loyalty_events_immutable     before update or delete on public.loyalty_events     for each row execute function public.block_mutation();
create trigger audit_log_immutable          before update or delete on public.audit_log          for each row execute function public.block_mutation();

-- الفاتورة: لا حذف، ولا تعديل لحقولها المالية. يُسمح فقط بالدفع والإلغاء عبر الدوال
create or replace function public.invoices_guard() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'immutable_record: DELETE on invoices' using errcode = '55000';
  end if;
  if (new.id, new.invoice_no, new.client_request_id, new.vehicle_id, new.plate_snapshot,
      new.car_class, new.employee_id, new.subtotal, new.discount_amount,
      new.loyalty_discount, new.total, new.is_free_wash, new.created_by, new.created_at)
     is distinct from
     (old.id, old.invoice_no, old.client_request_id, old.vehicle_id, old.plate_snapshot,
      old.car_class, old.employee_id, old.subtotal, old.discount_amount,
      old.loyalty_discount, old.total, old.is_free_wash, old.created_by, old.created_at) then
    raise exception 'immutable_fields' using errcode = '55000';
  end if;
  return new;
end $$;

create trigger invoices_guard_trg
  before update or delete on public.invoices
  for each row execute function public.invoices_guard();

-- سجل التدقيق العام
create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old jsonb; v_new jsonb; v_row jsonb;
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old) - 'code_hash'; end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new) - 'code_hash'; end if;
  v_row := coalesce(v_new, v_old);
  insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by)
  values (tg_table_name, coalesce(v_row->>'id', v_row->>'employee_id', v_row->>'key'),
          tg_op, v_old, v_new, auth.uid());
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['app_settings','services','employees','employee_private',
                           'employee_advances','employee_deductions','expenses',
                           'discount_codes','profiles'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function public.audit_row_change()', t);
  end loop;
end $$;

create trigger audit_invoices
  after update on public.invoices
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 5) دوال الأعمال (SECURITY DEFINER)
-- ---------------------------------------------------------------------

-- إنشاء كود خصم (المدير فقط). الكود يُخزَّن مشفّراً ولا يظهر في أي ملف واجهة.
create or replace function public.create_discount_code(
  p_label text, p_code text, p_max_percent numeric default null
) returns uuid
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_id uuid;
begin
  if not public.is_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_code is null or length(p_code) < 6 then raise exception 'code_too_short'; end if;
  insert into public.discount_codes (label, code_hash, max_percent, created_by)
  values (btrim(p_label), crypt(p_code, gen_salt('bf')), p_max_percent, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- إصدار فاتورة. p_items مثال:
-- [{"service_id":"<uuid>","final_price":25,"adjustment_reason":"..."},
--  {"custom_name":"تلميع شمع","price":40}]
create or replace function public.issue_invoice(
  p_client_request_id uuid,
  p_plate             text,
  p_car_type          text,
  p_car_class         text,
  p_phone             text,
  p_employee_id       uuid,
  p_items             jsonb,
  p_payment_method    text    default 'cash',
  p_payment_status    text    default 'paid',
  p_use_free_wash     boolean default false,
  p_discount_code     text    default null,
  p_discount_amount   numeric default 0,
  p_discount_reason   text    default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_uid       uuid := auth.uid();
  v_existing  public.invoices%rowtype;
  v_plate     text;
  v_phone     text;
  v_vid       uuid;
  v_vehicle   public.vehicles%rowtype;
  v_item      jsonb;
  v_svc       public.services%rowtype;
  v_name      text;
  v_base      numeric;
  v_final     numeric;
  v_reason    text;
  v_norm      jsonb := '[]'::jsonb;
  v_subtotal  numeric := 0;
  v_discount  numeric := 0;
  v_loy_disc  numeric := 0;
  v_total     numeric;
  v_code      public.discount_codes%rowtype;
  v_fails     int;
  v_loy_on    boolean;
  v_required  int;
  v_pay_status text := p_payment_status;
  v_pay_method text := p_payment_method;
  v_mode      text;
  v_cval      numeric;
  v_comm      numeric := 0;
  v_no        bigint;
  v_inv       uuid;
  v_counter   int;
begin
  if v_uid is null or not public.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_client_request_id is null then raise exception 'client_request_id_required'; end if;

  -- منع التكرار: قفل على معرّف الطلب ثم فحص وجود فاتورة سابقة
  perform pg_advisory_xact_lock(hashtextextended(p_client_request_id::text, 0));
  select * into v_existing from public.invoices where client_request_id = p_client_request_id;
  if found then
    if v_existing.created_by <> v_uid then raise exception 'request_id_conflict'; end if;
    return jsonb_build_object('ok', true, 'duplicate', true,
             'invoice_id', v_existing.id, 'invoice_no', v_existing.invoice_no,
             'total', v_existing.total);
  end if;

  -- التحقق من المدخلات
  v_plate := public.normalize_plate(p_plate);
  v_phone := public.normalize_phone(p_phone);
  if v_plate is null or length(v_plate) not between 2 and 15 then raise exception 'invalid_plate'; end if;
  if v_phone is not null and length(v_phone) not between 7 and 15 then raise exception 'invalid_phone'; end if;
  if length(coalesce(p_car_type, '')) > 50 then raise exception 'invalid_car_type'; end if;
  if p_car_class is null or p_car_class not in ('small','medium','large') then raise exception 'invalid_car_class'; end if;
  if v_pay_status is null or v_pay_status not in ('paid','unpaid') then raise exception 'invalid_payment_status'; end if;
  if v_pay_status = 'paid' and (v_pay_method is null or v_pay_method not in ('cash','card','transfer')) then
    raise exception 'invalid_payment_method';
  end if;
  if not exists (select 1 from public.employees where id = p_employee_id and status = 'active') then
    raise exception 'invalid_employee';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'invalid_items';
  end if;

  -- الخدمات: السعر الأساسي يُقرأ من قاعدة البيانات
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' then raise exception 'invalid_items'; end if;
    if nullif(v_item->>'service_id', '') is not null then
      select * into v_svc from public.services
       where id = (v_item->>'service_id')::uuid and is_active;
      if not found then raise exception 'invalid_service'; end if;
      v_base  := case p_car_class when 'small' then v_svc.price_small
                                  when 'medium' then v_svc.price_medium
                                  else v_svc.price_large end;
      v_final := round(coalesce(nullif(v_item->>'final_price', '')::numeric, v_base), 2);
      v_reason := nullif(btrim(coalesce(v_item->>'adjustment_reason', '')), '');
      if v_final < v_base then raise exception 'price_below_base'; end if;
      if v_final > 100000 then raise exception 'price_too_high'; end if;
      if v_final > v_base and (v_reason is null or length(v_reason) < 3) then
        raise exception 'adjustment_reason_required';
      end if;
      v_norm := v_norm || jsonb_build_array(jsonb_build_object(
        'service_id', v_svc.id, 'name', v_svc.name, 'is_custom', false,
        'base_price', v_base, 'final_price', v_final, 'reason', v_reason));
    else
      v_name := nullif(btrim(coalesce(v_item->>'custom_name', '')), '');
      if v_name is null or length(v_name) not between 2 and 80 then raise exception 'invalid_custom_name'; end if;
      v_final := round(nullif(v_item->>'price', '')::numeric, 2);
      if v_final is null or v_final <= 0 or v_final > 100000 then raise exception 'invalid_custom_price'; end if;
      v_norm := v_norm || jsonb_build_array(jsonb_build_object(
        'service_id', null, 'name', v_name, 'is_custom', true,
        'base_price', v_final, 'final_price', v_final, 'reason', null));
    end if;
    v_subtotal := v_subtotal + v_final;
  end loop;

  -- الخصم اليدوي: لا يُقبل إلا بكود صحيح محفوظ في قاعدة البيانات
  if coalesce(p_discount_amount, 0) < 0 then raise exception 'invalid_discount'; end if;
  if coalesce(p_discount_amount, 0) > 0 then
    if p_use_free_wash then raise exception 'discount_not_allowed_with_free_wash'; end if;
    if p_discount_code is null or btrim(p_discount_code) = '' then raise exception 'discount_code_required'; end if;
    if p_discount_reason is null or length(btrim(p_discount_reason)) < 3 then raise exception 'discount_reason_required'; end if;
    select count(*) into v_fails from public.discount_attempts
     where user_id = v_uid and attempted_at > now() - interval '15 minutes';
    if v_fails >= 5 then raise exception 'too_many_discount_attempts'; end if;
    v_discount := round(p_discount_amount, 2);
    if v_discount > v_subtotal then raise exception 'discount_exceeds_total'; end if;
    select * into v_code from public.discount_codes
     where is_active and code_hash = crypt(p_discount_code, code_hash) limit 1;
    if not found then
      -- نرجّع نتيجة (بدون exception) حتى تُحفظ محاولة الفشل
      insert into public.discount_attempts (user_id) values (v_uid);
      return jsonb_build_object('ok', false, 'error', 'invalid_discount_code');
    end if;
    if v_code.max_percent is not null
       and v_discount > round(v_subtotal * v_code.max_percent / 100, 2) then
      raise exception 'discount_exceeds_code_limit';
    end if;
  end if;

  v_loy_on   := coalesce((public.setting('loyalty_enabled') #>> '{}')::boolean, false);
  v_required := coalesce((public.setting('loyalty_paid_required') #>> '{}')::int, 4);

  -- السيارة: إنشاء/تحديث ثم قفل الصف
  insert into public.vehicles (plate_normalized, plate_display, car_type, phone_normalized)
  values (v_plate, left(btrim(p_plate), 20), nullif(btrim(coalesce(p_car_type, '')), ''), v_phone)
  on conflict (plate_normalized) do update
    set car_type = coalesce(excluded.car_type, public.vehicles.car_type),
        phone_normalized = coalesce(excluded.phone_normalized, public.vehicles.phone_normalized)
  returning id into v_vid;
  select * into v_vehicle from public.vehicles where id = v_vid for update;

  -- الغسلة المجانية
  if p_use_free_wash then
    if not v_loy_on or v_vehicle.paid_counter < v_required then
      raise exception 'not_eligible_for_free_wash';
    end if;
    v_loy_disc   := v_subtotal;
    v_pay_status := 'paid';
    v_pay_method := coalesce(v_pay_method, 'cash');
  end if;
  if v_pay_status = 'unpaid' then v_pay_method := null; end if;

  v_total := v_subtotal - v_discount - v_loy_disc;

  -- رقم تسلسلي بلا فجوات
  update public.invoice_counter set last_no = last_no + 1 where id = 1 returning last_no into v_no;

  insert into public.invoices (
    invoice_no, client_request_id, vehicle_id, plate_snapshot, car_type_snapshot, phone_snapshot,
    car_class, employee_id, subtotal, discount_amount, loyalty_discount, total,
    payment_method, payment_status, is_free_wash, loyalty_required_at_issue,
    paid_at, paid_by, created_by)
  values (
    v_no, p_client_request_id, v_vid, v_vehicle.plate_display, v_vehicle.car_type, v_vehicle.phone_normalized,
    p_car_class, p_employee_id, v_subtotal, v_discount, v_loy_disc, v_total,
    v_pay_method, v_pay_status, p_use_free_wash, v_required,
    case when v_pay_status = 'paid' then now() end,
    case when v_pay_status = 'paid' then v_uid end,
    v_uid)
  returning id into v_inv;

  insert into public.invoice_items (invoice_id, service_id, name_snapshot, is_custom, base_price, final_price, adjustment_reason)
  select v_inv, nullif(e->>'service_id', '')::uuid, e->>'name', (e->>'is_custom')::boolean,
         (e->>'base_price')::numeric, (e->>'final_price')::numeric, e->>'reason'
    from jsonb_array_elements(v_norm) e;

  if v_discount > 0 then
    insert into public.discount_approvals (invoice_id, code_id, used_by, amount, reason)
    values (v_inv, v_code.id, v_uid, v_discount, btrim(p_discount_reason));
  end if;

  -- العمولة (حسب الإعدادات، والافتراضي none)
  v_mode := coalesce(public.setting('commission_mode') #>> '{}', 'none');
  v_cval := coalesce((public.setting('commission_value') #>> '{}')::numeric, 0);
  if v_mode = 'percent' then v_comm := v_total * v_cval / 100;
  elsif v_mode = 'fixed' then v_comm := v_cval;
  end if;
  if p_use_free_wash
     and not coalesce((public.setting('commission_on_free_wash') #>> '{}')::boolean, false) then
    v_comm := 0;
  end if;

  insert into public.wash_jobs (invoice_id, vehicle_id, employee_id, commission_amount)
  values (v_inv, v_vid, p_employee_id, round(v_comm, 2));

  -- الولاء: المجانية لا تُحتسب مدفوعة. المدفوعة فقط (وإجماليها > 0) تزيد العدّاد
  if p_use_free_wash then
    update public.vehicles
       set paid_counter = 0, total_free_washes = total_free_washes + 1
     where id = v_vid returning paid_counter into v_counter;
    insert into public.loyalty_events (vehicle_id, invoice_id, event_type, counter_after, created_by)
    values (v_vid, v_inv, 'redeem', v_counter, v_uid);
  elsif v_pay_status = 'paid' and v_total > 0 then
    update public.vehicles
       set paid_counter = paid_counter + 1, total_paid_washes = total_paid_washes + 1
     where id = v_vid returning paid_counter into v_counter;
    insert into public.loyalty_events (vehicle_id, invoice_id, event_type, counter_after, created_by)
    values (v_vid, v_inv, 'earn', v_counter, v_uid);
  else
    select paid_counter into v_counter from public.vehicles where id = v_vid;
  end if;

  return jsonb_build_object('ok', true, 'duplicate', false,
           'invoice_id', v_inv, 'invoice_no', v_no, 'total', v_total,
           'is_free_wash', p_use_free_wash, 'paid_counter', v_counter,
           'free_wash_available_next', (v_loy_on and v_counter >= v_required));
end $$;

-- تسديد فاتورة غير مدفوعة
create or replace function public.mark_invoice_paid(p_invoice_id uuid, p_payment_method text default 'cash')
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_inv public.invoices%rowtype; v_counter int;
begin
  if not public.is_staff() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_payment_method is null or p_payment_method not in ('cash','card','transfer') then
    raise exception 'invalid_payment_method';
  end if;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'invoice_not_found'; end if;
  if v_inv.status <> 'issued' then raise exception 'invoice_cancelled'; end if;
  if v_inv.payment_status = 'paid' then
    return jsonb_build_object('ok', true, 'duplicate', true, 'invoice_id', v_inv.id);
  end if;

  perform 1 from public.vehicles where id = v_inv.vehicle_id for update;
  update public.invoices
     set payment_status = 'paid', payment_method = p_payment_method, paid_at = now(), paid_by = v_uid
   where id = v_inv.id;
  if v_inv.total > 0 then
    update public.vehicles
       set paid_counter = paid_counter + 1, total_paid_washes = total_paid_washes + 1
     where id = v_inv.vehicle_id returning paid_counter into v_counter;
    insert into public.loyalty_events (vehicle_id, invoice_id, event_type, counter_after, created_by)
    values (v_inv.vehicle_id, v_inv.id, 'earn', v_counter, v_uid);
  end if;
  return jsonb_build_object('ok', true, 'duplicate', false, 'invoice_id', v_inv.id);
end $$;

-- إلغاء فاتورة (المدير فقط) مع عكس أثر الولاء
create or replace function public.cancel_invoice(p_invoice_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_inv public.invoices%rowtype; v_counter int;
begin
  if not public.is_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'cancel_reason_required'; end if;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'invoice_not_found'; end if;
  if v_inv.status = 'cancelled' then
    return jsonb_build_object('ok', true, 'duplicate', true, 'invoice_id', v_inv.id);
  end if;

  perform 1 from public.vehicles where id = v_inv.vehicle_id for update;
  update public.invoices
     set status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid, cancel_reason = btrim(p_reason)
   where id = v_inv.id;

  if v_inv.is_free_wash then
    update public.vehicles
       set paid_counter = v_inv.loyalty_required_at_issue,
           total_free_washes = greatest(total_free_washes - 1, 0)
     where id = v_inv.vehicle_id returning paid_counter into v_counter;
    insert into public.loyalty_events (vehicle_id, invoice_id, event_type, counter_after, created_by)
    values (v_inv.vehicle_id, v_inv.id, 'reverse_redeem', v_counter, v_uid);
  elsif exists (select 1 from public.loyalty_events e where e.invoice_id = v_inv.id and e.event_type = 'earn') then
    update public.vehicles
       set paid_counter = greatest(paid_counter - 1, 0),
           total_paid_washes = greatest(total_paid_washes - 1, 0)
     where id = v_inv.vehicle_id returning paid_counter into v_counter;
    insert into public.loyalty_events (vehicle_id, invoice_id, event_type, counter_after, created_by)
    values (v_inv.vehicle_id, v_inv.id, 'reverse_earn', v_counter, v_uid);
  end if;
  return jsonb_build_object('ok', true, 'duplicate', false, 'invoice_id', v_inv.id);
end $$;

-- بحث السيارات (لوحة أو جوال) مع آخر 20 فاتورة لكل سيارة
create or replace function public.search_vehicle(p_query text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_q text := btrim(coalesce(p_query, ''));
  v_phone text; v_plate text; v_required int; v_on boolean; v_res jsonb;
begin
  if not public.is_staff() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if length(v_q) < 2 or length(v_q) > 20 then raise exception 'query_length_invalid'; end if;
  v_phone    := public.normalize_phone(v_q);
  v_plate    := public.normalize_plate(v_q);
  v_required := coalesce((public.setting('loyalty_paid_required') #>> '{}')::int, 4);
  v_on       := coalesce((public.setting('loyalty_enabled') #>> '{}')::boolean, false);

  select coalesce(jsonb_agg(r.obj), '[]'::jsonb) into v_res
  from (
    select jsonb_build_object(
      'id', v.id, 'plate', v.plate_display, 'car_type', v.car_type, 'phone', v.phone_normalized,
      'paid_counter', v.paid_counter, 'total_paid_washes', v.total_paid_washes,
      'total_free_washes', v.total_free_washes,
      'free_wash_available', (v_on and v.paid_counter >= v_required),
      'invoices', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id, 'invoice_no', i.invoice_no, 'created_at', i.created_at, 'total', i.total,
          'status', i.status, 'payment_status', i.payment_status, 'is_free_wash', i.is_free_wash,
          'items', (select coalesce(jsonb_agg(jsonb_build_object('name', ii.name_snapshot, 'price', ii.final_price)), '[]'::jsonb)
                      from public.invoice_items ii where ii.invoice_id = i.id)
        ) order by i.created_at desc)
        from (select * from public.invoices x where x.vehicle_id = v.id
               order by x.created_at desc limit 20) i
      ), '[]'::jsonb)
    ) as obj
    from public.vehicles v
    where (v_plate is not null and v.plate_normalized like v_plate || '%')
       or (v_phone is not null and length(v_phone) >= 9 and v.phone_normalized = v_phone)
    order by v.created_at desc
    limit 10
  ) r;
  return v_res;
end $$;

-- ---------------------------------------------------------------------
-- 6) التقارير والرواتب (المدير فقط)
-- ---------------------------------------------------------------------
create or replace function public.report_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_tz text := coalesce(public.setting('timezone') #>> '{}', 'Asia/Riyadh');
  v_start timestamptz; v_end timestamptz;
  v_sales numeric; v_invoices int; v_cars int; v_free int; v_unpaid numeric; v_cancelled int;
  v_expenses numeric; v_comm numeric; v_ded numeric; v_base numeric; v_payroll numeric;
  v_by_service jsonb;
begin
  if not public.is_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_range';
  end if;
  v_start := p_from::timestamp at time zone v_tz;
  v_end   := (p_to + 1)::timestamp at time zone v_tz;

  select coalesce(sum(total) filter (where payment_status = 'paid'), 0),
         count(*) filter (where payment_status = 'paid'),
         count(distinct vehicle_id) filter (where payment_status = 'paid'),
         count(*) filter (where payment_status = 'paid' and is_free_wash),
         coalesce(sum(total) filter (where payment_status = 'unpaid'), 0)
    into v_sales, v_invoices, v_cars, v_free, v_unpaid
    from public.invoices
   where status = 'issued' and created_at >= v_start and created_at < v_end;

  select count(*) into v_cancelled from public.invoices
   where status = 'cancelled' and created_at >= v_start and created_at < v_end;

  -- إيراد كل خدمة (مجموع بنود الفواتير المدفوعة قبل الخصم على مستوى الفاتورة)
  select coalesce(jsonb_agg(jsonb_build_object('service', s.name, 'is_custom', s.is_custom,
                                               'count', s.c, 'revenue', s.r) order by s.r desc), '[]'::jsonb)
    into v_by_service
    from (select ii.name_snapshot as name, ii.is_custom, count(*) as c, sum(ii.final_price) as r
            from public.invoice_items ii
            join public.invoices i on i.id = ii.invoice_id
           where i.status = 'issued' and i.payment_status = 'paid'
             and i.created_at >= v_start and i.created_at < v_end
           group by ii.name_snapshot, ii.is_custom) s;

  select coalesce(sum(amount), 0) into v_expenses from public.expenses
   where expense_date between p_from and p_to;

  select coalesce(sum(w.commission_amount), 0) into v_comm
    from public.wash_jobs w join public.invoices i on i.id = w.invoice_id
   where i.status = 'issued' and i.created_at >= v_start and i.created_at < v_end;

  select coalesce(sum(amount), 0) into v_ded from public.employee_deductions
   where deduction_date between p_from and p_to;

  select coalesce(sum(p.base_salary / extract(day from (date_trunc('month', d) + interval '1 month' - interval '1 day'))), 0)
    into v_base
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
   cross join public.employees e
    join public.employee_private p on p.employee_id = e.id
   where e.status = 'active';

  v_payroll := v_base + v_comm - v_ded;

  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'sales_total', round(v_sales, 2), 'invoices_count', v_invoices, 'cars_count', v_cars,
    'free_washes', v_free, 'unpaid_total', round(v_unpaid, 2), 'cancelled_count', v_cancelled,
    'revenue_by_service', v_by_service,
    'expenses_total', round(v_expenses, 2),
    'payroll_base_cost', round(v_base, 2), 'payroll_commissions', round(v_comm, 2),
    'payroll_deductions', round(v_ded, 2), 'payroll_cost', round(v_payroll, 2),
    'net_profit', round(v_sales - v_expenses - v_payroll, 2),
    'formula', 'net_profit = sales_total - expenses_total - (payroll_base_cost + payroll_commissions - payroll_deductions)');
end $$;

create or replace function public.report_daily(p_from date, p_to date)
returns table (day date, invoices_count bigint, cars_count bigint, sales numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare v_tz text := coalesce(public.setting('timezone') #>> '{}', 'Asia/Riyadh');
begin
  if not public.is_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_range';
  end if;
  return query
  select g.d::date, count(i.id), count(distinct i.vehicle_id), coalesce(sum(i.total), 0)
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as g(d)
    left join public.invoices i
      on i.status = 'issued' and i.payment_status = 'paid'
     and (i.created_at at time zone v_tz)::date = g.d::date
   group by g.d order by g.d;
end $$;

create or replace function public.payroll_for_month(p_month date)
returns table (employee_id uuid, full_name text, status text, base_salary numeric,
               commissions numeric, advances numeric, deductions numeric, net_salary numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_tz text := coalesce(public.setting('timezone') #>> '{}', 'Asia/Riyadh');
  v_m date; v_start timestamptz; v_end timestamptz;
begin
  if not public.is_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_month is null then raise exception 'invalid_month'; end if;
  v_m     := date_trunc('month', p_month::timestamp)::date;
  v_start := v_m::timestamp at time zone v_tz;
  v_end   := (v_m + interval '1 month')::timestamp at time zone v_tz;
  return query
  with x as (
    select e.id as eid, e.full_name as fname, e.status as st,
           coalesce(p.base_salary, 0) as base,
           coalesce((select sum(w.commission_amount)
                       from public.wash_jobs w join public.invoices i on i.id = w.invoice_id
                      where w.employee_id = e.id and i.status = 'issued'
                        and i.created_at >= v_start and i.created_at < v_end), 0) as comm,
           coalesce((select sum(a.amount) from public.employee_advances a
                      where a.employee_id = e.id and a.deduct_month = v_m), 0) as adv,
           coalesce((select sum(d.amount) from public.employee_deductions d
                      where d.employee_id = e.id and d.deduction_date >= v_m
                        and d.deduction_date < (v_m + interval '1 month')::date), 0) as ded
      from public.employees e
      left join public.employee_private p on p.employee_id = e.id)
  select eid, fname, st, base, comm, adv, ded, base + comm - adv - ded
    from x
   where st = 'active' or comm <> 0 or adv <> 0 or ded <> 0
   order by fname;
end $$;

-- ---------------------------------------------------------------------
-- 7) RLS
-- ---------------------------------------------------------------------
alter table public.profiles            enable row level security;
alter table public.app_settings        enable row level security;
alter table public.employees           enable row level security;
alter table public.employee_private    enable row level security;
alter table public.services            enable row level security;
alter table public.vehicles            enable row level security;
alter table public.invoice_counter     enable row level security;   -- بلا سياسات = مغلق
alter table public.discount_codes      enable row level security;
alter table public.discount_attempts   enable row level security;   -- بلا سياسات = مغلق
alter table public.invoices            enable row level security;
alter table public.invoice_items       enable row level security;
alter table public.wash_jobs           enable row level security;
alter table public.discount_approvals  enable row level security;
alter table public.loyalty_events      enable row level security;
alter table public.expenses            enable row level security;
alter table public.employee_advances   enable row level security;
alter table public.employee_deductions enable row level security;
alter table public.audit_log           enable row level security;

-- profiles: المستخدم يقرأ ملفه، والمدير يقرأ ويعدّل الجميع. لا INSERT/DELETE من الواجهة.
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy profiles_update_admin on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- app_settings: الكاشير يقرأ العام فقط، والمدير يقرأ ويعدّل
create policy settings_select on public.app_settings for select to authenticated
  using (public.is_admin() or (is_public and public.is_staff()));
create policy settings_update_admin on public.app_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- employees
create policy employees_select on public.employees for select to authenticated
  using (public.is_admin() or (public.is_staff() and status = 'active'));
create policy employees_insert_admin on public.employees for insert to authenticated
  with check (public.is_admin());
create policy employees_update_admin on public.employees for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy employee_private_admin on public.employee_private for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- services
create policy services_select on public.services for select to authenticated
  using (public.is_admin() or (public.is_staff() and is_active));
create policy services_insert_admin on public.services for insert to authenticated
  with check (public.is_admin());
create policy services_update_admin on public.services for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- vehicles: قراءة للموظفين، والكتابة عبر الدوال فقط
create policy vehicles_select on public.vehicles for select to authenticated
  using (public.is_staff());

-- invoices: المدير يرى الكل. الكاشير فواتيره خلال 24 ساعة فقط. لا كتابة مباشرة.
create policy invoices_select_admin on public.invoices for select to authenticated
  using (public.is_admin());
create policy invoices_select_cashier on public.invoices for select to authenticated
  using (public.is_staff() and created_by = auth.uid() and created_at > now() - interval '24 hours');
create policy invoice_items_select on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_items.invoice_id));

-- بيانات مالية حساسة: المدير فقط
create policy wash_jobs_select_admin on public.wash_jobs for select to authenticated using (public.is_admin());
create policy discount_codes_select_admin on public.discount_codes for select to authenticated using (public.is_admin());
create policy discount_codes_update_admin on public.discount_codes for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy discount_approvals_select_admin on public.discount_approvals for select to authenticated using (public.is_admin());
create policy loyalty_events_select_admin on public.loyalty_events for select to authenticated using (public.is_admin());
create policy audit_log_select_admin on public.audit_log for select to authenticated using (public.is_admin());
create policy expenses_admin on public.expenses for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy advances_admin on public.employee_advances for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy deductions_admin on public.employee_deductions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- 8) الصلاحيات (GRANT): نبدأ من الصفر ثم نمنح بالحد الأدنى. anon لا يملك شيئاً
-- ---------------------------------------------------------------------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant usage on schema public to authenticated;

grant select on public.profiles, public.app_settings, public.employees, public.employee_private,
                public.services, public.vehicles, public.invoices, public.invoice_items,
                public.wash_jobs, public.discount_approvals, public.loyalty_events,
                public.audit_log, public.expenses, public.employee_advances,
                public.employee_deductions to authenticated;
grant select (id, label, max_percent, is_active, created_at) on public.discount_codes to authenticated;  -- بدون code_hash

grant update (full_name, role, is_active) on public.profiles to authenticated;
grant update (value) on public.app_settings to authenticated;
grant insert, update on public.employees, public.employee_private, public.services to authenticated;
grant update (label, max_percent, is_active) on public.discount_codes to authenticated;
grant insert, update, delete on public.expenses, public.employee_advances, public.employee_deductions to authenticated;

grant execute on function public.current_user_role(), public.is_admin(), public.is_staff() to authenticated;
grant execute on function public.issue_invoice(uuid,text,text,text,text,uuid,jsonb,text,text,boolean,text,numeric,text) to authenticated;
grant execute on function public.mark_invoice_paid(uuid,text)            to authenticated;
grant execute on function public.cancel_invoice(uuid,text)               to authenticated;
grant execute on function public.search_vehicle(text)                    to authenticated;
grant execute on function public.create_discount_code(text,text,numeric) to authenticated;
grant execute on function public.report_summary(date,date)               to authenticated;
grant execute on function public.report_daily(date,date)                 to authenticated;
grant execute on function public.payroll_for_month(date)                 to authenticated;
-- كل دالة تتحقق من الدور داخلياً (is_admin / is_staff)، ولا تعتمد على الـ GRANT وحده.

notify pgrst, 'reload schema';
