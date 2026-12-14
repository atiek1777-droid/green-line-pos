-- =====================================================================
-- GREEN LINE - migration_v2.sql
-- للمشاريع التي شغّلت schema.sql القديم (النسخة 1) وتريد الترقية دون فقدان البيانات.
-- شغّله مرة واحدة في SQL Editor. إذا كنت تنشئ مشروعاً جديداً فاستخدم schema.sql فقط.
-- =====================================================================

-- 1) رقم الدخول في ملف المستخدم
alter table public.profiles add column if not exists username text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_username_key') then
    alter table public.profiles add constraint profiles_username_key unique (username);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_username_chk') then
    alter table public.profiles add constraint profiles_username_chk
      check (username is null or username ~ '^[a-z0-9._-]{1,40}$');
  end if;
end $$;

-- تعبئة رقم الدخول للمستخدمين الحاليين من إيميلاتهم (1@greenline.com -> 1)
update public.profiles p
   set username = lower(split_part(u.email, '@', 1))
  from auth.users u
 where u.id = p.id and p.username is null
   and lower(split_part(u.email, '@', 1)) ~ '^[a-z0-9._-]{1,40}$'
   and not exists (select 1 from public.profiles q
                    where q.username = lower(split_part(u.email, '@', 1)) and q.id <> p.id);

-- 2) صورة الخدمة وترتيبها
alter table public.services add column if not exists image text;
alter table public.services add column if not exists sort_order int not null default 100;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'services_image_chk') then
    alter table public.services add constraint services_image_chk
      check (image is null or image ~ '^[a-z0-9_-]{1,30}$');
  end if;
end $$;

-- 3) إنشاء الملف الشخصي للمستخدمين الجدد (مع رقم الدخول)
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

-- 4) الخدمات الجديدة (لا تُضاف إذا وُجدت خدمة بنفس الاسم تماماً)
insert into public.services (name, description, price_small, price_medium, price_large, image, sort_order) values
  ('الغسيل العادي',            null,                       20,  25,  30,  'normal',    10),
  ('غسيل الواكس',              null,                       25,  30,  35,  'wax',       20),
  ('غسيل النانو',              null,                       35,  40,  45,  'nano',      30),
  ('غسيل الشامبو التحضيري',    null,                       25,  30,  35,  'shampoo',   40),
  ('التلميع الداخلي',          'السعر حسب حالة السيارة',  250, 250, 250, 'interior',  50),
  ('غسيل بستم (أسفل السيارة)', 'السعر يحدده المدير',        0,   0,   0,  'underbody', 60),
  ('رش ماء',                   null,                        5,   5,   5,  'spray',     70)
on conflict do nothing;

notify pgrst, 'reload schema';
