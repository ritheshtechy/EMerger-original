-- Mandatory in-app agreement reading + e-sign record.
-- The app now saves the exact agreement text the member read, its SHA-256 fingerprint, and the member's name at signing.
-- Run once in Supabase > SQL Editor, after the earlier migrations.

alter table loans add column if not exists signed_name text, add column if not exists agreement_text text, add column if not exists agreement_hash text;

-- The old sign_loan(lid) is removed so a loan cannot be signed without the agreement text and fingerprint.
drop function if exists sign_loan(bigint);

create or replace function sign_loan(lid bigint, txt text, h text) returns void language plpgsql security definer set search_path=public as $$
declare l loans; nm text;
begin
 if txt is null or length(txt)<300 or length(txt)>20000 then raise exception 'Agreement text is missing'; end if;
 if h is null or h <> encode(sha256(convert_to(txt,'UTF8')),'hex') then raise exception 'Agreement fingerprint does not match'; end if;
 select full_name into nm from profiles where id=auth.uid();
 update loans set status='awaiting_payout',signed_at=now(),signed_name=nm,agreement_text=txt,agreement_hash=h
  where id=lid and member_id=auth.uid() and status='awaiting_signature' returning * into l;
 if l.id is null then raise exception 'Nothing to sign'; end if;
 perform _notify(_owner_id(),'Pay out now','Send '||_inr(l.principal-l.disbursal_fee)||' to '||(select full_name from profiles where id=l.member_id)); end $$;

revoke execute on function sign_loan(bigint,text,text) from public, anon;
grant execute on function sign_loan(bigint,text,text) to authenticated;
