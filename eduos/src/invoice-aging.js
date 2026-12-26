const validAsOf = value => typeof value === "string" && /^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
const agingBucket = ageDays => ageDays <= 30 ? "current" : ageDays <= 60 ? "days31To60"
  : ageDays <= 90 ? "days61To90" : "over90";
const emptyAging = () => ({ currentCents: 0, days31To60Cents: 0, days61To90Cents: 0, over90Cents: 0,
  totalCents: 0, invoiceCount: 0 });
// db/322 and db/294 allow any [A-Z]{3} currency that travels with the request,
// so cents of different currencies never add up: every aggregate is a map of
// currency to its own aging totals.
const addAging = (totals, bucket, amountCents, currency) => {
  const target = totals[currency] || (totals[currency] = emptyAging());
  target[`${bucket}Cents`] += amountCents;
  target.totalCents += amountCents;
  target.invoiceCount += 1;
};
const totalsText = totals => Object.entries(totals)
  .map(([currency, t]) => `${currency}:${t.totalCents}`).join("+") || "none";
// shortcut: only JSON detail stops at 200 rows, add paging when screens need more.
const INVOICE_LIST_LIMIT = 200;
export { validAsOf, agingBucket, addAging, totalsText, INVOICE_LIST_LIMIT };
