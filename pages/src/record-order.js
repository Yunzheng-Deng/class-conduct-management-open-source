// Month-only records follow the dated entries in that month.
// A custom period has no calendar position and sorts after calendar entries.
export const recordDateOrder = `CASE
  WHEN r.occurred_on GLOB '????-??-??' THEN r.occurred_on
  WHEN r.occurred_on GLOB '[1-9]月' OR r.occurred_on GLOB '1[0-2]月' THEN
    printf('%04d-%02d-00',
      CAST(substr(?,1,4) AS INTEGER) +
        (CAST(r.occurred_on AS INTEGER) < CAST(substr(?,6,2) AS INTEGER)),
      CAST(r.occurred_on AS INTEGER))
  ELSE NULL
END DESC, r.created_at DESC, r.rowid DESC`;
