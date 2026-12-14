// One clock for the whole server. Tests shift it with setOffsetDays() to simulate the passing of days.
// "today" is the calendar date in India (Asia/Kolkata), as a 'YYYY-MM-DD' string, like Postgres `date`.
let offsetMs = 0;

const now = () => new Date(Date.now() + offsetMs);
const setOffsetDays = d => { offsetMs = d * 86400000; };
const ist = d => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const today = () => ist(now());
const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + Number(n)); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); // b - a
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ddMon = ymd => ymd.slice(8, 10) + ' ' + MON[Number(ymd.slice(5, 7)) - 1];

module.exports = { now, today, ist, addDays, daysBetween, ddMon, setOffsetDays };
