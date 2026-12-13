-- The Settings screen saves rules through update_setting(k,v), but no migration created it.
-- Owner only, known keys only, sane ranges, and every change is written to the audit log.
-- Run once in Supabase > SQL Editor, after migration_fixes_v2.sql.
create or replace function update_setting(k text, v bigint) returns void language plpgsql security definer set search_path=public as $$
declare o bigint;
begin perform _need_owner();
 select value into o from settings where key=k for update;
 if o is null then raise exception 'Unknown setting %',k; end if;
 if v is null or v<0 then raise exception 'Enter a number of 0 or more'; end if;
 if k='fee_rate_bps' and v>2000 then raise exception 'Processing fee cannot be more than 20%%'; end if;
 if k='late_fee_rate_bps_per_day' and v>200 then raise exception 'Late fee cannot be more than 2%% a day'; end if;
 if k='auto_approve_pct' and v>100 then raise exception 'Instant approval cannot be more than 100%%'; end if;
 if k in('term_days','queue_expiry_days','late_fee_max_days') and (v<1 or v>365) then raise exception 'Enter between 1 and 365 days'; end if;
 if k='grace_days' and v>90 then raise exception 'Grace period cannot be more than 90 days'; end if;
 if k in('min_loan','start_limit') and v<100 then raise exception 'Enter at least ₹1'; end if;
 update settings set value=v where key=k;
 perform _audit('update_setting','settings',k,jsonb_build_object('key',k,'old',o,'new',v)); end $$;
revoke execute on function update_setting(text,bigint) from public, anon;
grant execute on function update_setting(text,bigint) to authenticated;
