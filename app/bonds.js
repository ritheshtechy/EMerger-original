// Emerger Bond: members invest in the pool, earn interest worked out daily and paid every month end.
// Same patterns as loans: read and e-sign an agreement, pay by UPI and enter the UTR, the owner confirms.
let brd=null,bten=6; // brd: bond agreement open in the reader ({amt,months}); bten: chosen tenure
const BLIVE=['awaiting_payment','awaiting_confirmation','active'];
const BNM={awaiting_payment:'Pay now',awaiting_confirmation:'Confirming',active:'Active',closed:'Closed',cancelled:'Cancelled',expired:'Expired'};
const BSC={awaiting_payment:'wa',awaiting_confirmation:'in',active:'ok',closed:'',cancelled:'',expired:''};
const PKN={interest:'Interest',withdrawal:'Withdrawal',maturity:'Maturity'};
const bondsOn=()=>+(D.set.bonds_enabled||0)===1;
const bRate=()=>+(D.set.bond_rate_bps||1200),bMin=()=>+(D.set.bond_min||10000),bFee=()=>+(D.set.bond_early_fee_bps||100);
const bInt=(amt,rate,days)=>R(amt*rate/10000*days/365);              // interest for a number of days
const bMonthAccrued=b=>R((D.bacc||[]).filter(a=>a.bond_id===b.id).reduce((s,a)=>s+ +a.amount,0));
const bTag=b=>'<span class="chip '+(BSC[b.status]||'')+'">'+(b.status==='closed'?(b.closed_reason==='matured'?'Matured':'Withdrawn'):BNM[b.status])+'</span>';
const monthEnd=()=>{const t=new Date(ist()+'T00:00:00');return new Date(t.getFullYear(),t.getMonth()+1,0)};
const addMonths=(ymd,n)=>{const d=new Date(ymd+'T00:00:00');d.setMonth(d.getMonth()+n);return d};

// ---- agreement (the exact text is fingerprinted with SHA-256 and checked by the database)
function bondText(amt,months,m,rate,fee){const o=D.owner||{};
 return['## Parties','Borrower (pool owner): '+(o.name||'Owner')+' (UPI '+(o.upi_id||'')+')','Investor: '+m.full_name+' ('+(m.email||'')+', mobile '+(m.mobile||'')+', UPI '+m.upi_id+')',
 '## Bond terms','Amount invested: '+Rs(amt),'Tenure: '+months+' months, starting on the day the owner confirms your payment.','Interest: '+rate/100+'% a year, worked out every day on the amount still in the bond (amount x '+rate/100+'% / 365 for each day).',
 '## Interest payments','Interest earned in each calendar month is paid to your UPI ID after the month ends. Interest for the last part of the tenure is paid at maturity.',
 '## Maturity','At the end of the tenure the full amount still in the bond is paid back to your UPI ID with no fee.',
 '## Early withdrawal','You may withdraw any amount of at least '+Rs(bMin())+' before maturity. A fee of '+fee/100+'% of the amount you withdraw is deducted. What stays in the bond must be zero or at least '+Rs(bMin())+'. Interest continues on what stays.',
 '## Use of money and risk','Your money joins the lending pool and is lent to other members of this private circle. If borrowers do not repay, payments to you may be delayed or reduced. This is not a bank deposit and is not covered by DICGC deposit insurance.',
 '## Payments','You pay by UPI to the owner and enter the UTR. The bond starts only after the owner confirms the payment against the UTR. All payments to you are made by UPI and recorded in the app.',
 '## Electronic acceptance','By clicking "I agree, e-sign" you confirm that you have read this whole agreement, that you understand it, and that you accept it. Your acceptance is recorded with your account, the date and time, and a fingerprint of this exact text. This is a template and not legal advice.'].reduce((a,x)=>a+(x.startsWith('## ')?(a?'\n\n':'')+x:'\n'+x),'')}
function bondAgrModal(){if(!brd)return'';const {amt,months}=brd,r=bRate(),t=bondText(amt,months,me,r,bFee());
 const kt='<div class="keyt" aria-label="Key terms">'+kv('You invest',fm(amt))+kv('Tenure',months+' months')+kv('Interest',r/100+'% a year, paid monthly')+kv('Interest over tenure','about '+fm(R(amt*r/10000*months/12)))+kv('Early withdrawal fee',bFee()/100+'% of the amount withdrawn')+'</div>';
 return'<div class="reader" id="modal-agreement" role="dialog" aria-modal="true" aria-labelledby="agr-t"><div class="rh"><div class="r"><button class="txt" data-a="bondclose" aria-label="Close agreement">'+ic('x',22)+'</button><b id="agr-t">Bond agreement</b><span class="mu sm" id="agrpct">0% read</span></div><div class="pbar" role="progressbar" aria-label="Reading progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="agrbar"><i id="agrp"></i></div></div>'+
  '<div id="agr" tabindex="0"><div class="in">'+kt+agrHtml(t)+'<p class="mu cn" style="margin-top:24px">End of agreement</p></div></div>'+
  '<div class="rf"><div class="in"><p class="mu sm cn" id="agrhint">'+(agrRead?'You have read the whole agreement.':'Scroll to the end to unlock signing')+'</p><p class="sm cn mu">Signing as <b>'+esc(me.full_name)+'</b> · saved with a unique fingerprint (SHA-256)</p><button class="blk mt" id="signb" data-a="bondsign"'+(agrRead?'':' disabled')+'>'+ic('pen',18)+'I agree, e-sign</button></div></div></div>'}

// ---- member: Bonds tab
function newBondForm(){const r=bRate(),mn=bMin();
 return'<div class="card"><h2>New bond</h2><label class="f mt0 cn" for="bamt">How much?</label><div class="amt"><span>₹</span><input id="bamt" type="number" inputmode="decimal" placeholder="0" min="0" aria-describedby="bph"></div><div class="amtline"></div><p class="help cn" id="bph">Minimum '+fm(mn)+'</p>'+
  '<p class="f cn" style="margin-top:12px">For how long?</p><div class="seg" role="group" aria-label="Tenure in months">'+[3,6,9,12].map(n=>'<button type="button" data-bt="'+n+'" class="'+(bten===n?'on':'')+'" aria-pressed="'+(bten===n)+'" aria-label="'+n+' months">'+n+' mo</button>').join('')+'</div>'+
  '<div class="box" aria-live="polite">'+kv('You invest','<span id="bp-a">₹0</span>')+kv('Interest','<span>'+r/100+'% a year</span>')+kv('Interest each month (about)','<span id="bp-m" class="pos">₹0</span>')+kv('Interest over the tenure (about)','<span id="bp-t" class="pos">₹0</span>','tot')+'<div class="kv hi"><span>At maturity you get back</span><b><span id="bp-r">₹0</span></b></div><div style="height:8px"></div></div>'+
  '<p class="mu sm">Interest is worked out every day and paid to your UPI after each month ends. Withdraw early any time: a '+bFee()/100+'% fee applies to the amount you take out.</p>'+
  '<button class="blk mt" data-a="bondread">'+ic('pen',18)+'Read and sign bond agreement</button></div>'}
function bprev(){const a=P('bamt'),r=bRate(),mn=bMin(),h=$('bph');if(!$('bp-a'))return;
 $('bp-a').textContent=fm(a);$('bp-m').textContent=fm(R(a*r/10000/12));$('bp-t').textContent=fm(R(a*r/10000*bten/12));$('bp-r').textContent=fm(a);
 const e=a&&a<mn?'Minimum is '+fm(mn):'';h.textContent=e||'Minimum '+fm(mn);h.classList.toggle('bad',!!e)}
function payBondCard(b){const o=D.owner||{},u=upi(o.upi_id||'',o.name||'Owner',b.principal,'Emerger bond #'+b.id);
 return'<div class="card"><div class="row sb nw mt0"><div class="f1"><span class="mu sm">Bond #'+b.id+' · '+b.tenure_months+' months · '+b.rate_bps/100+'%</span><div class="big">Pay '+fm(b.principal)+'</div></div>'+bTag(b)+'</div>'+
  (b.pay_rejected?'<div class="note bad">The owner couldn\'t match your last UTR. Please check it and send it again.</div>':'')+
  '<p class="mu sm">to <b>'+esc(o.name||'the owner')+'</b> ('+esc(upiTail(o.upi_id))+')</p><div class="box">'+kv('UPI ID','<span class="mono">'+esc(o.upi_id||'')+'</span>')+kv('Amount',fm(b.principal),'tot')+'</div>'+
  '<a class="btn blk" href="'+u+'">'+ic('send',18)+'Pay in UPI app</a><div class="row">'+cpBtn(o.upi_id,'Copy UPI ID')+cpBtn((b.principal/100).toFixed(2),'Copy amount')+'</div>'+
  '<details class="mt"><summary>'+ic('qr',18)+'UPI app didn\'t open? Show QR</summary>'+qr(u)+'</details>'+
  '<label class="f" for="bu'+b.id+'">After paying, enter the UTR</label><div class="row nw mt0"><div class="utrw f1"><input id="bu'+b.id+'" class="mono" placeholder="12-digit UTR" inputmode="numeric" maxlength="14" autocomplete="off"><span class="cnt" data-cnt="bu'+b.id+'">0/12</span></div><button type="button" class="ghost cp" data-paste="bu'+b.id+'">Paste</button></div>'+
  '<button class="blk mt" data-a="submit_bond_payment" data-id="'+b.id+'" data-need="bu'+b.id+':12" disabled>I have paid, submit</button><button class="txt blk" data-a="cancel_bond" data-cf="1" data-id="'+b.id+'">Cancel bond</button></div>'}
function bondCard(b){const due=(D.bpay||[]).filter(p=>p.bond_id===b.id&&p.status==='due'),earned=bMonthAccrued(b),left=dd(b.maturity_date);
 return'<div class="card"><div class="row sb nw mt0"><div class="f1"><span class="mu sm">Bond #'+b.id+' · '+b.tenure_months+' months · '+b.rate_bps/100+'% a year</span><div class="big" aria-label="'+sayM(b.balance)+'">'+fm(b.balance)+'</div></div>'+bTag(b)+'</div>'+
  '<div class="box">'+kv('Invested',fm(b.principal))+kv('Started',fdy(b.start_date))+kv('Matures',fdy(b.maturity_date)+' · '+rel(left))+kv('Interest this month so far','<span class="pos">'+fm(earned)+'</span>')+kv('Next interest payment','after '+fd(monthEnd()))+'</div>'+
  (due.length?'<p class="mu sm">On its way to you: '+due.map(p=>PKN[p.kind]+' '+fm(p.net)).join(', ')+'</p>':'')+
  '<details class="mt"><summary>Withdraw early</summary><label class="f mt0" for="bw'+b.id+'">Amount to withdraw (₹)</label><input id="bw'+b.id+'" type="number" inputmode="decimal" placeholder="Min '+bMin()/100+'" aria-describedby="bwh'+b.id+'">'+
  '<div class="box" aria-live="polite">'+kv('You withdraw','<span id="bw-a'+b.id+'">₹0</span>')+kv('Early fee ('+b.early_fee_bps/100+'%)','<span id="bw-f'+b.id+'">− ₹0</span>')+kv('You receive','<span id="bw-r'+b.id+'" class="pos">₹0</span>','tot')+kv('Stays in the bond','<span id="bw-s'+b.id+'">'+fm(b.balance)+'</span>')+'</div>'+
  '<p class="help" id="bwh'+b.id+'">Minimum '+fm(bMin())+'. Leave 0 or at least '+fm(bMin())+' in the bond.</p><button class="sec2 blk" data-a="withdraw_bond" data-cf="1" data-id="'+b.id+'">Withdraw</button></details>'+
  '<div class="row">'+(b.agreement_hash?cpBtn(b.agreement_hash,'Copy fingerprint'):'')+'<button class="ghost cp" data-pdf="bond" data-id="'+b.id+'">'+ic('download',16)+'Agreement PDF</button></div></div>'}
function bwprev(id){const b=(D.bonds||[]).find(x=>x.id===+id);if(!b||!$('bw-a'+id))return;const a=P('bw'+id),f=R(a*b.early_fee_bps/10000),st=b.balance-a,h=$('bwh'+id);
 $('bw-a'+id).textContent=fm(a);$('bw-f'+id).textContent='− '+fm(f);$('bw-r'+id).textContent=fm(Math.max(0,a-f));$('bw-s'+id).textContent=fm(Math.max(0,st));
 const e=!a?'':a<bMin()||a>b.balance?'Enter between '+fm(bMin())+' and '+fm(b.balance):st>0&&st<bMin()?'Leave at least '+fm(bMin())+', or withdraw all of it':'';
 h.textContent=e||'Minimum '+fm(bMin())+'. Leave 0 or at least '+fm(bMin())+' in the bond.';h.classList.toggle('bad',!!e)}
function memberBonds(){const mine=(D.bonds||[]).filter(b=>b.member_id===me.id),live=mine.filter(b=>BLIVE.includes(b.status)),act=live.filter(b=>b.status==='active'),pay=live.filter(b=>b.status!=='active'),
  past=mine.filter(b=>!BLIVE.includes(b.status)),bal=act.reduce((s,b)=>s+b.balance,0),pays=(D.bpay||[]).filter(p=>p.member_id===me.id),intPaid=pays.filter(p=>p.kind==='interest'&&p.status==='paid').reduce((s,p)=>s+p.net,0),month=act.reduce((s,b)=>s+bMonthAccrued(b),0);
 if(!bondsOn()&&!mine.length)return'<section class="hero"><div class="lb"><span>Emerger Bond</span><span class="gl">'+bRate()/100+'% a year</span></div><div class="big">Coming soon</div><p class="sub">Invest in the pool and earn interest every month. The owner will open bonds soon.</p></section>';
 let o='<section class="hero"><div class="lb"><span>In your bonds</span><span class="gl">'+bRate()/100+'% a year</span></div>'+heroBig(bal)+'<p class="sub">Interest this month so far '+fm(month)+' · paid after '+fd(monthEnd())+'</p><div class="ft"><span>Interest received '+fm(intPaid)+'</span><span>'+act.length+' active bond'+(act.length===1?'':'s')+'</span></div></section>';
 o+=pay.map(b=>b.status==='awaiting_payment'?payBondCard(b):'<div class="card"><span class="chip in">'+ic('clock',13)+'Confirming</span><p class="mt"><b>Waiting for the owner to confirm '+fm(b.principal)+'</b></p><p class="mu sm">Bond #'+b.id+' · UTR …'+esc(String(b.pay_utr||'').slice(-4))+' · submitted '+fdt(b.pay_submitted_at)+'. The bond starts on the day the owner confirms.</p><button class="txt blk" data-a="cancel_bond" data-cf="1" data-id="'+b.id+'">Cancel bond</button></div>').join('');
 if(act.length)o+=sec('Active bonds')+act.map(bondCard).join('');
 if(bondsOn()&&me.status==='active'&&!pay.length)o+=newBondForm();
 else if(!bondsOn())o+='<div class="note">New bonds are paused by the owner. Your existing bonds keep earning interest.</div>';
 if(pays.length)o+=sec('Payments to you')+'<div class="card">'+pays.slice(0,20).map(p=>'<div class="tx">'+ibb(p.status==='paid'?'check':'clock',p.status==='paid'?'ok':'in')+'<div class="bd"><b>'+PKN[p.kind]+' '+fm(p.net)+'</b><span class="mu sm">Bond #'+p.bond_id+(p.fee?' · fee '+fm(p.fee):'')+' · '+(p.status==='paid'?'sent '+fdt(p.paid_at)+(p.utr?' · UTR …'+esc(String(p.utr).slice(-4)):''):'on its way')+'</span></div></div>').join('')+'</div>';
 if(past.length)o+=sec('Past bonds')+'<div class="card">'+past.map(b=>'<div class="tx"><div class="bd"><b>'+fm(b.principal)+' · '+b.tenure_months+' months</b><span class="mu sm">Bond #'+b.id+' · '+fd(b.created_at)+'</span></div>'+bTag(b)+'</div>').join('')+'</div>';
 return o}

// ---- owner: inbox cards and pool section
const bondInboxN=()=>(D.bonds||[]).filter(b=>b.status==='awaiting_confirmation').length+(D.bpay||[]).filter(p=>p.status==='due').length;
function bondConfirmCard(b){const m=U(b.member_id),i=b.id;
 return'<div class="dc">'+dhd('Bond','ok',m,ago(b.pay_submitted_at||b.created_at))+'<div class="amtl">'+esc(first(m.full_name))+' invested '+fm(b.principal)+'</div><div class="math">'+b.tenure_months+' months at '+b.rate_bps/100+'% a year · bond #'+i+'</div>'+
  '<div class="box mt0">'+kv('Amount',fm(b.principal))+kv('UTR','<span class="mono">'+esc(b.pay_utr||'')+'</span>')+kv('Sent',fdt(b.pay_submitted_at))+'</div><div class="row mt0">'+cpBtn(b.pay_utr,'Copy UTR')+'</div>'+
  '<p class="mu sm mt">Check in your bank or UPI app</p><label class="ckr"><input type="checkbox" id="bca'+i+'"><span>Amount '+fm(b.principal)+' received</span></label><label class="ckr"><input type="checkbox" id="bcs'+i+'"><span>Sender is '+esc(m.full_name)+'</span></label><label class="ckr"><input type="checkbox" id="bcu'+i+'"><span>UTR matches</span></label>'+
  '<div class="two"><button class="sec2" data-a="reject_bond_payment" data-cf="1" data-id="'+i+'">Reject UTR</button><button data-a="confirm_bond_payment" data-cf="1" data-id="'+i+'" data-need="bca'+i+',bcs'+i+',bcu'+i+'" disabled>Confirm</button></div></div>'}
function bondPayCard(p){const m=U(p.member_id),u=upi(m.upi_id,m.full_name,p.net,'Emerger bond #'+p.bond_id+' '+PKN[p.kind].toLowerCase()),i=p.id;
 return'<div class="dc">'+dhd(PKN[p.kind],'wa',m,'Bond #'+p.bond_id+' · '+ago(p.created_at))+'<div class="amtl" aria-label="Send '+sayM(p.net)+'">Send '+fm(p.net)+'</div><div class="math">'+(p.kind==='withdrawal'?fm(p.gross)+' withdrawn − '+fm(p.fee)+' early fee':p.kind==='interest'?'Interest'+(p.period&&p.period!=='final'?' for '+esc(p.period):' (final)'):'Bond matured: amount paid back')+'</div>'+
  '<div class="box">'+kv('Pay','<b>'+esc(m.full_name)+'</b> ('+esc(upiTail(m.upi_id))+')')+kv('UPI ID','<span class="mono">'+esc(m.upi_id)+'</span>')+'</div>'+
  '<a class="btn blk" href="'+u+'">'+ic('send',18)+'Pay in UPI app</a><div class="row">'+cpBtn(m.upi_id,'Copy UPI ID')+cpBtn((p.net/100).toFixed(2),'Copy amount')+'</div>'+
  '<label class="f" for="pu'+i+'">UTR from your UPI app</label><div class="utrw"><input id="pu'+i+'" class="mono" inputmode="numeric" maxlength="14" autocomplete="off" placeholder="12-digit UTR"><span class="cnt" data-cnt="pu'+i+'">0/12</span></div>'+
  '<label class="ckr"><input type="checkbox" id="pk'+i+'"><span>I have sent <b>'+fm(p.net)+'</b> to <b>'+esc(m.full_name)+'</b> and the money has left my account.</span></label>'+
  '<button class="blk" data-a="mark_bond_payout_paid" data-cf="1" data-id="'+i+'" data-need="pu'+i+':12,pk'+i+'" disabled>Mark as paid</button></div>'}
function bondInbox(){const old=(a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at),cb=(D.bonds||[]).filter(b=>b.status==='awaiting_confirmation').sort(old),dp=(D.bpay||[]).filter(p=>p.status==='due').sort(old);let o='';
 if(cb.length)o+=sec('Bond payments to confirm','<span class="chip ok">'+cb.length+'</span>')+cb.map(bondConfirmCard).join('');
 if(dp.length)o+=sec('Bond money to send','<span class="chip wa">'+dp.length+'</span>')+dp.map(bondPayCard).join('');
 return o}
function bondPool(){const act=(D.bonds||[]).filter(b=>b.status==='active'),fs=D.fs||{};if(!act.length&&!bondsOn())return'';
 return sec('Bonds','<span class="chip">'+act.length+'</span>')+'<div class="card"><div class="tiles mt0"><div class="tile"><span>Bond money</span><b>'+fm(fs.bonds||0)+'</b></div><div class="tile"><span>Owed now</span><b>'+fm(fs.bond_due||0)+'</b></div><div class="tile"><span>Interest paid</span><b>'+fm(fs.bond_interest_paid||0)+'</b></div></div>'+
  (act.length?act.map(b=>'<div class="tx">'+av(U(b.member_id).full_name,'sm')+'<div class="bd"><b>'+esc(U(b.member_id).full_name)+' · '+fm(b.balance)+'</b><span class="mu sm">Bond #'+b.id+' · '+b.rate_bps/100+'% · matures '+fd(b.maturity_date)+'</span></div></div>').join(''):empty('No active bonds yet.','wallet'))+
  '<p class="help cn">Bond money is lent like your own pool, but you can withdraw only your own money.'+(bondsOn()?'':' New bonds are off: turn them on in More → Rules.')+'</p></div>'}

// ---- actions
Object.assign(ARGS,{submit_bond_payment:d=>({bid:+d.id,utr:utrOf('bu'+d.id)}),cancel_bond:d=>({bid:+d.id}),withdraw_bond:d=>({bid:+d.id,amt:P('bw'+d.id)}),
 confirm_bond_payment:d=>({bid:+d.id}),reject_bond_payment:d=>({bid:+d.id}),mark_bond_payout_paid:d=>({pid:+d.id,utr:utrOf('pu'+d.id)})});
Object.assign(OK,{submit_bond_payment:'Payment submitted. The owner will check their bank before confirming.',cancel_bond:'Bond cancelled.',withdraw_bond:'Withdrawal requested. The owner will send the money to your UPI.',
 confirm_bond_payment:'Bond started and recorded in the ledger.',reject_bond_payment:'Payment rejected. The member will be asked to check the UTR.',mark_bond_payout_paid:'Marked as paid and recorded in the ledger.'});
['submit_bond_payment','cancel_bond','withdraw_bond','confirm_bond_payment','reject_bond_payment','mark_bond_payout_paid','bondsign','bondread'].forEach(x=>MONEY.add(x));
Object.assign(CF,{
 cancel_bond(d){const b=D.bonds.find(x=>x.id===+d.id);return{t:'Cancel this bond?',b:'<p>Bond #'+b.id+' for <b>'+fm(b.principal)+'</b> will be cancelled. If you already paid, tell the owner so they can send it back.</p>',ok:'Cancel bond',no:'Keep it',bad:1}},
 withdraw_bond(d){const b=D.bonds.find(x=>x.id===+d.id),a=P('bw'+d.id),f=R(a*b.early_fee_bps/10000),st=b.balance-a;
  if(!a)return'Enter the amount to withdraw.';if(a<bMin()||a>b.balance)return'Enter between '+fm(bMin())+' and '+fm(b.balance)+'.';if(st>0&&st<bMin())return'Leave at least '+fm(bMin())+' in the bond, or withdraw all of it.';
  return{t:'Withdraw '+fm(a)+' early?',b:'<div class="box">'+row('You withdraw',fm(a))+row('Early fee ('+b.early_fee_bps/100+'%)','− '+fm(f))+row('You receive','<span class="pos">'+fm(a-f)+'</span>','tot')+row('Stays in the bond',fm(st))+'</div><p class="mu">'+(st?'Interest continues on '+fm(st)+'.':'The bond closes and any interest earned so far is paid too.')+' The owner sends the money to your UPI.</p>',ok:'Withdraw'}},
 confirm_bond_payment(d){const b=D.bonds.find(x=>x.id===+d.id),m=U(b.member_id);return{t:'Confirm '+fm(b.principal)+' from '+esc(m.full_name)+'?',b:'<div class="box">'+row('Bond','#'+b.id+' · '+b.tenure_months+' months · '+b.rate_bps/100+'%')+row('UTR','<span class="mono">'+esc(b.pay_utr||'')+'</span>')+row('Interest you will pay (about)',fm(R(b.principal*b.rate_bps/10000*b.tenure_months/12)),'tot')+'</div><p class="mu">The bond starts today and the money joins the pool. This adds a line to the ledger.</p>',ok:'Confirm'}},
 reject_bond_payment(d){const b=D.bonds.find(x=>x.id===+d.id),m=U(b.member_id);return{t:'Reject this UTR?',b:'<p>'+esc(first(m.full_name))+' will be asked to check the UTR and send it again.</p>',ok:'Reject UTR',no:'Go back',bad:1}},
 mark_bond_payout_paid(d){const p=D.bpay.find(x=>x.id===+d.id),m=U(p.member_id),u=utrOf('pu'+d.id);if(!/^\d{12}$/.test(u))return'Enter the 12-digit UTR from your UPI app first.';
  return{t:'Mark '+fm(p.net)+' as paid?',b:'<div class="box">'+row('Sent',fm(p.net))+row('To',esc(m.full_name))+row('For',PKN[p.kind]+' · bond #'+p.bond_id)+row('UTR','<span class="mono">'+esc(u)+'</span>')+'</div><div class="note">Only confirm after '+fm(p.net)+' has left your account.</div>',ok:'Mark as paid'}}});
Object.assign(ACT2,{
 bondread(){const a=P('bamt');if(!a){msg='Enter how much you want to invest.';return}if(a<bMin()){msg='Minimum investment is '+fm(bMin())+'.';return}brd={amt:a,months:bten};agrRead=false},
 bondclose(){brd=null;agrRead=false},
 async bondsign(){if(!brd)return;if(!agrRead){msg='Read the whole agreement to the end first.';return}
  const {amt,months}=brd,txt=bondText(amt,months,me,bRate(),bFee()),h=await sha256hex(txt);
  const {error}=await sb.rpc('invest_bond',{amt,months,txt,h});
  if(error){msg=error.message;srv=true;return}
  brd=null;agrRead=false;msg='Signed. Now pay '+fm(amt)+' to the owner and enter the UTR.';mk='s';fresh=true;await load()}});

// tenure buttons and live previews (no redraw, so typed amounts are kept)
document.addEventListener('click',e=>{const t=e.target.closest('[data-bt]');if(!t)return;bten=+t.dataset.bt;document.querySelectorAll('[data-bt]').forEach(x=>{const on=+x.dataset.bt===bten;x.classList.toggle('on',on);x.setAttribute('aria-pressed',on)});bprev()});
document.addEventListener('input',e=>{const i=e.target.id||'';if(i==='bamt')bprev();else if(/^bw\d+$/.test(i))bwprev(i.slice(2))});
