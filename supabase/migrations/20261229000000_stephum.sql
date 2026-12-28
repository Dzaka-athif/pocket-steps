-- The app is called StepHum now, so its name is refused as a nickname in place of the old one.
create or replace function public.is_bad_name(name text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  plain text := translate(lower(normalize(name, NFKC)), '0134578@$!', 'oieastbasi');
  parts text[] := array_remove(regexp_split_to_array(plain, '[^[:alpha:]]+'), '');
  part text;
begin
  if (select bool_and(char_length(p) = 1) from unnest(parts) p) then
    parts := array[array_to_string(parts, '')];
  end if;
  -- Nobody can pass for the app. "Steph Umber" and "Steph Hum" are ordinary names.
  if array_to_string(parts, ' ') ~ '\mstep ?hum(app|team|official)?\M' then return true; end if;
  foreach part in array parts loop
    if part = any (array[
      'shit', 'nazi', 'rapist', 'rape', 'pussy', 'cock', 'penis', 'vagina', 'wank', 'spic', 'chink',
      'gook', 'coon', 'paki', 'twat', 'cum', 'pedo', 'paedo', 'kike', 'kkk', 'heil', 'retard',
      'fag', 'puta', 'puto', 'mierda', 'pendejo', 'salope', 'connard', 'fotze', 'memek', 'bangsat',
      'admin', 'administrator', 'moderator', 'support'
    ]) or part ~ any (array[
      'fuck', 'cunt', 'nigger', 'nigga', 'faggot', 'bitch', 'whore', 'slut', 'wanker', 'porn',
      'jizz', 'dildo', 'blowjob', 'handjob', 'tranny', 'molest', 'hitler', 'pedophile',
      'paedophile', 'shithead', 'bullshit', 'asshole', 'arsehole', 'motherf', 'kontol', 'ngentot',
      'jancok', 'hurensohn', 'arschloch'
    ]) then
      return true;
    end if;
  end loop;
  return false;
end $$;

-- The website's address. The app moves there by itself.
update public.website set address = 'stephum.com';
