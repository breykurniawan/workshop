SELECT
  (SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace) fk,
  (SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace AND NOT convalidated) fk_invalid,
  count(*)::int coa,
  (count(*) FILTER (WHERE normal_balance='debit'))::int debit,
  (count(*) FILTER (WHERE normal_balance='credit'))::int kredit,
  (count(*) FILTER (WHERE parent_code IS NOT NULL AND NOT EXISTS (SELECT FROM accounts p WHERE p.code=a.parent_code)))::int induk_hilang,
  (SELECT count(*)::int FROM roles) roles,
  (SELECT count(*)::int FROM user_roles u JOIN roles r ON u.role_id=r.id WHERE r.code='owner') owner,
  (SELECT count(*)::int FROM items) item,
  (SELECT count(*)::int FROM labor_rates) tarif,
  (SELECT count(*)::int FROM settings WHERE key='company') pengaturan,
  (SELECT count(*)::int FROM (
    SELECT j.id FROM journal_entries j LEFT JOIN journal_lines l ON j.id=l.entry_id
    WHERE j.status='posted' GROUP BY j.id
    HAVING count(l.id)<2 OR sum(l.debit)<>sum(l.credit) OR sum(l.debit)<=0
  ) bad) jurnal_bermasalah
FROM accounts a
