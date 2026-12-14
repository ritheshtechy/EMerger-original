// Money is always an integer number of paise. 100000 = ₹1,000.00
const inr = p => '₹' + (Number(p) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Postgres round(): half away from zero
const roundHalf = x => Math.sign(x) * Math.round(Math.abs(x));
const isPaise = v => Number.isSafeInteger(v);
module.exports = { inr, roundHalf, isPaise };
