// Money, dates and labels. Money is always integer paise from the API.
export const R = Math.round;
export const fm = p => { const v = (p || 0) / 100; return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }); };
export const sayM = p => fm(p).replace('₹', 'rupees ');
export const Rs = p => 'Rs ' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const toPaise = v => R((parseFloat(v) || 0) * 100);

export const NM = { pending_owner_approval: 'Waiting for approval', queued: 'In queue', awaiting_signature: 'Sign agreement', awaiting_payout: 'Payout pending', active: 'Active', overdue: 'Overdue', defaulted: 'Defaulted', closed: 'Closed', rejected: 'Declined', cancelled: 'Cancelled', expired: 'Expired' };
export const SC = { pending_owner_approval: ['in', 'clock'], queued: ['in', 'clock'], awaiting_signature: ['wa', 'pen'], awaiting_payout: ['wa', 'send'], active: ['ok', 'check'], overdue: ['bad', 'alert'], defaulted: ['bad', 'alert'], closed: ['ok', 'check'], rejected: ['bad', 'x'], cancelled: ['', ''], expired: ['', 'clock'] };
export const LIVE = ['pending_owner_approval', 'queued', 'awaiting_signature', 'awaiting_payout', 'active', 'overdue', 'defaulted'];
export const OPEN = ['active', 'overdue', 'defaulted'];
export const PAST = ['closed', 'rejected', 'cancelled', 'expired'];

export const ist = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const dd = d => R((Date.parse(d) - Date.parse(ist())) / 864e5);
export const fd = d => d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
export const fdy = d => d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const fdt = d => d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
export const rel = n => n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 1 ? 'in ' + n + ' days' : n === -1 ? '1 day ago' : -n + ' days ago';
export const ago = t => { const s = (Date.now() - Date.parse(t)) / 1000; return s < 3600 ? Math.max(1, R(s / 60)) + ' min ago' : s < 86400 ? R(s / 3600) + ' h ago' : R(s / 86400) + ' d ago'; };
export const first = n => String(n || '').trim().split(/\s+/)[0];
export const ini = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
export const upiTail = u => { u = String(u || ''); const i = u.indexOf('@'); return i < 0 ? u : '…' + u.slice(i); };
export const maskMob = m => m ? '••••••' + String(m).slice(-4) : '–';
export const tail4 = u => String(u || '').slice(-4);
export const upi = (pa, pn, a, n) => 'upi://pay?pa=' + encodeURIComponent(pa).replace('%40', '@') + '&pn=' + encodeURIComponent(pn) + (a ? '&am=' + (a / 100).toFixed(2) : '') + '&cu=INR&tn=' + encodeURIComponent((n || 'Emerger Loan').slice(0, 40));

// Derived numbers from the data the API returned (D)
export const mk = D => ({
  U: id => D.pr.find(u => u.id === id) || { full_name: '?', upi_id: '' },
  outP: l => l.principal - D.reps.filter(r => r.loan_id === l.id && r.status === 'confirmed').reduce((s, r) => s + r.principal_paid, 0),
  lfDue: l => D.lf.filter(f => f.loan_id === l.id).reduce((s, f) => s + f.amount, 0) - l.late_fee_paid,
  fee: a => R(a * D.set.fee_rate_bps / 10000),
  onTime: mid => { const c = D.loans.filter(l => l.member_id === mid && l.status === 'closed'); return c.length ? c.filter(l => l.closed_on_time).length + ' of ' + c.length + ' on time' : 'No closed loans yet'; },
});

// Onboarding validation (PRD §6.2)
export const cleanMobile = v => String(v || '').replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
export const VAL = {
  ic: v => v.trim().length < 6 ? 'Enter the invite code from the owner' : '',
  nm: v => v.trim().length < 2 ? 'Enter your full name' : '',
  mob: v => /^[6-9]\d{9}$/.test(cleanMobile(v)) ? '' : '10 digits, starting with 6, 7, 8 or 9',
  up: v => /^[\w.\-]{2,}@[a-zA-Z][\w.\-]{1,}$/.test(v.trim()) ? '' : 'Looks like name@bank',
};

// [key, label, multiplier from what the owner types to the stored value, unit, plain-language helper]
export const SETS = [
  ['fee_rate_bps', 'Processing fee', 100, '%', v => 'Taken once at payout. ₹1,000 loan → fee ' + fm(R(100000 * v / 10000))],
  ['late_fee_rate_bps_per_day', 'Late fee per day', 100, '%', v => v / 100 + '% of unpaid principal per day, after the grace period'],
  ['term_days', 'Loan term', 1, 'days', v => 'Members repay within ' + v + ' days of payout'],
  ['grace_days', 'Grace period', 1, 'days', v => 'No late fee for ' + v + ' days after the due date'],
  ['late_fee_max_days', 'Late fee days before default', 1, 'days', () => 'After this, the loan is defaulted and the member suspended'],
  ['start_limit', 'Starting limit', 100, '₹', () => 'Limit for new members'],
  ['limit_step', 'Limit raise', 100, '₹', () => 'Added after each on-time loan'],
  ['auto_approve_pct', 'Instant approval up to', 1, '% of limit', v => 'Requests up to ' + v + '% of a limit skip your approval'],
  ['min_loan', 'Minimum loan', 100, '₹', () => 'Smallest amount a member can request'],
  ['queue_expiry_days', 'Queue and signing expiry', 1, 'days', v => 'Queued or unsigned requests expire after ' + v + ' days'],
];
export const setFmt = (s, v) => s[3] === '₹' ? fm(v) : (v / s[2]) + (s[3] === '%' || s[3] === '% of limit' ? '%' : ' ' + s[3]);
export const LT = { disbursal: 'Loan payout', disbursal_fee: 'Processing fee', repayment_principal: 'Repayment', repayment_fee: 'Repayment fee', late_fee: 'Late fee', topup: 'Top up', withdrawal: 'Withdrawal', revenue_to_pool: 'Revenue to pool' };
