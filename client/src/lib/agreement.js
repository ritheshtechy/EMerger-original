// One agreement text is used for the in-app reader, the saved signature record and the PDF.
// The server checks the SHA-256 fingerprint of exactly this text when the member signs.
import { Rs } from './format';

export function agrText(l, m, S, o = {}) {
  return ['## Parties', 'Lender: ' + (o.name || 'Lender') + ' (UPI ' + (o.upi_id || '') + ')', 'Borrower: ' + m.full_name + ' (' + (m.email || '') + ', mobile ' + (m.mobile || '') + ', UPI ' + m.upi_id + ')',
    '## Loan terms', 'Principal (the amount you must repay): ' + Rs(l.principal), 'Processing fee (' + S.fee_rate_bps / 100 + '% of principal): ' + Rs(l.disbursal_fee) + ', deducted from the amount paid out', 'Amount you will receive: ' + Rs(l.principal - l.disbursal_fee), 'Term: ' + S.term_days + ' days from payout. The due date is set when the lender pays out.', 'Interest: none.',
    '## Repayment', 'You may repay in parts or in full on or before the due date. There is no fee on repayment; the only fee is the processing fee above. Payment is made by UPI to the lender and counts only after the lender confirms it against the UTR.',
    '## Late payment', 'If principal remains after the due date plus a grace period of ' + S.grace_days + ' days, a late fee of ' + S.late_fee_rate_bps_per_day / 100 + '% of the outstanding principal is charged per day for up to ' + S.late_fee_max_days + ' days. Accrued late fees are payable together with each repayment. After that period the loan is marked defaulted and your account is suspended.',
    '## Credit limit', 'Your limit is currently ' + Rs(m.current_limit || 0) + '. It may be increased after an on-time full repayment, up to the pool ceiling, and may be changed or withdrawn by the lender.',
    '## Electronic acceptance', 'By clicking "I agree, e-sign" you confirm that you have read this whole agreement, that you understand it, and that you accept it. Your acceptance is recorded with your account, the date and time, and a fingerprint of this exact text. This is a template and not legal advice.',
  ].reduce((a, x) => a + (x.startsWith('## ') ? (a ? '\n\n' : '') + x : '\n' + x), '');
}

// [{h, lines}] for rendering
export const agrBlocks = t => t.split('\n\n').map(b => { const ln = b.split('\n'); return { h: ln[0].replace(/^## /, ''), lines: ln.slice(1) }; });

export const sha256hex = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(x => x.toString(16).padStart(2, '0')).join('');
