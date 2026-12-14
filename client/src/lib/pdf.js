// PDFs (agreement, receipt, statement, ledger). jsPDF is loaded only when a PDF is made.
import { Rs, NM, OPEN, ist, mk } from './format';
import { agrText } from './agreement';

export async function makePdf(kind, id, D, extra = {}) {
  const { jsPDF } = await import('jspdf');
  const { U, outP } = mk(D);
  const d = new jsPDF({ unit: 'pt', format: 'a4' }), o = D.owner || {};
  let y = 56;
  const pg = () => { if (y > 790) { d.addPage(); y = 50; } };
  const H = t => { d.setFont('helvetica', 'bold'); d.setFontSize(15); d.text(t, 40, y); y += 24; };
  const B = t => { pg(); d.setFont('helvetica', 'bold'); d.setFontSize(10.5); y += 6; d.text(t, 40, y); y += 15; };
  const T = t => { d.setFont('helvetica', 'normal'); d.setFontSize(10); d.splitTextToSize(t, 515).forEach(x => { pg(); d.text(x, 40, y); y += 13.5; }); };
  const KV = (a, b) => { pg(); d.setFont('helvetica', 'bold'); d.setFontSize(10); d.text(a, 40, y); d.setFont('helvetica', 'normal'); d.text(String(b), 230, y); y += 14; };
  const ROW = (c, bold) => { pg(); d.setFont('helvetica', bold ? 'bold' : 'normal'); d.setFontSize(9); [40, 95, 215, 320, 420].forEach((x, i) => c[i] != null && d.text(String(c[i]), x, y)); y += 13; };
  const stamp = 'Generated ' + new Date().toLocaleString() + ' by the Emerger Loan app.';
  let name;
  if (kind === 'agreement') {
    const l = D.loans.find(x => x.id == id), m = U(l.member_id), tx = l.agreement_text || agrText(l, m, D.set, o);
    name = 'Loan-Agreement-' + l.id;
    H('Loan Agreement - Loan #' + l.id); T(stamp);
    tx.split('\n\n').forEach(blk => { const ln = blk.split('\n'); B(ln[0].replace(/^## /, '')); ln.slice(1).forEach(x => T(x)); });
    B('Signature');
    T(l.signed_at ? 'Accepted electronically by ' + (l.signed_name || m.full_name) + ' on ' + new Date(l.signed_at).toLocaleString() + ' (account ' + (m.email || '') + ').' + (l.agreement_hash ? ' Agreement fingerprint (SHA-256): ' + l.agreement_hash : '') : 'DRAFT. Not yet signed by the borrower.');
  } else if (kind === 'receipt') {
    const r = D.reps.find(x => x.id == id), l = D.loans.find(x => x.id === r.loan_id), m = U(r.member_id);
    name = 'Receipt-' + r.id;
    const left = l.principal - D.reps.filter(x => x.loan_id === l.id && x.status === 'confirmed' && x.id <= r.id).reduce((s, x) => s + x.principal_paid, 0);
    H('Repayment Receipt #' + r.id); T(stamp); B('Details'); KV('Borrower', m.full_name); KV('Loan', '#' + l.id + ' (principal ' + Rs(l.principal) + ')');
    KV('Confirmed on', r.confirmed_at ? new Date(r.confirmed_at).toLocaleString() : ''); KV('UTR', r.utr || ''); KV('Principal paid', Rs(r.principal_paid)); KV('Late fees paid', Rs(r.late_fee_paid)); KV('Total received', Rs(r.total_paid)); KV('Principal outstanding after this', Rs(left));
    T('Received with thanks by ' + (o.name || 'the lender') + '.');
  } else if (kind === 'ledger') {
    name = 'Ledger-' + ist(); H('Ledger'); T(stamp); T('Insert-only record of pool and revenue movements (most recent first).');
    ROW(['Date', 'Account', 'Type', 'Amount', 'Loan'], 1);
    (extra.rows || D.led || []).forEach(x => ROW([new Date(x.created_at).toLocaleDateString(), x.account, x.entry_type, (x.amount < 0 ? '-' : '') + Rs(Math.abs(x.amount)), x.loan_id ? '#' + x.loan_id : '']));
  } else {
    const m = U(id); name = 'Statement-' + m.full_name.replace(/\W+/g, '_');
    const ls = D.loans.filter(x => x.member_id === id), rs = D.reps.filter(x => x.member_id === id && x.status === 'confirmed');
    H('Account Statement - ' + m.full_name); T(stamp); KV('Current limit', Rs(m.current_limit || 0)); KV('Account status', m.status);
    B('Loans'); ROW(['#', 'Principal', 'Status', 'Due', 'Closed on time'], 1); ls.forEach(l => ROW([l.id, Rs(l.principal), NM[l.status], l.due_date || '', l.status === 'closed' ? (l.closed_on_time ? 'Yes' : 'No') : '']));
    B('Confirmed repayments'); ROW(['#', 'Principal', 'Late fees', 'Total'], 1); rs.forEach(r => ROW([r.id, Rs(r.principal_paid), Rs(r.late_fee_paid), Rs(r.total_paid)]));
    B('Totals'); KV('Processing fees paid', Rs(ls.filter(l => l.disbursed_at).reduce((s, l) => s + l.disbursal_fee, 0))); KV('Late fees paid', Rs(rs.reduce((s, r) => s + r.late_fee_paid, 0)));
    KV('Outstanding principal', Rs(ls.filter(l => OPEN.includes(l.status)).reduce((s, l) => s + outP(l), 0)));
  }
  d.save(name + '.pdf');
}

// CSV backup of every table (owner). Cells that look like formulas are neutralised for spreadsheet apps.
export function toCsv(tables) {
  const safe = v => { v = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? ''); return '"' + ((/^[=+\-@\t\r]/.test(v) ? "'" : '') + v).replace(/"/g, '""') + '"'; };
  let out = '';
  for (const [t, data] of tables) {
    if (!data || !data.length) continue;
    const c = Object.keys(data[0]);
    out += '# ' + t + '\n' + c.join(',') + '\n' + data.map(r => c.map(k => safe(r[k])).join(',')).join('\n') + '\n\n';
  }
  return out;
}
export function download(blob, filename) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
