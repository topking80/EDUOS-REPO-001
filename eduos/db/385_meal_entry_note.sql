-- Optional for existing amount-only clients. Keep internal text off ledger responses.
ALTER TABLE meal_account_entries ADD COLUMN note text
  CHECK (note IS NULL OR (kind IN ('deposit', 'correction') AND length(btrim(note)) BETWEEN 1 AND 200));
