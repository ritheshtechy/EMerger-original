// Dashboard: the member's whole position at a glance (PRD v2.2). Every figure comes from member_dashboard(),
// one read-only call that returns only the signed-in member's own data.
function dashHero(){const h=memberHome(),i=h.indexOf('</section>'),hero=i>0?h.slice(0,i+10):'',l=myLive();let act='';
 if(me.status!=='active'&&!(l&&OPEN.includes(l.status)))act='';
 else if(!l)act='<button class="blk" data-t="loans" data-ls="current">'+ic('plus',18)+'Request a loan</button>';
 else if(l.status==='awaiting_signature')act='<button class="blk" data-a="readopen" data-id="'+l.id+'">'+ic('pen',18)+'Read and sign agreement</button>';
 else if(OPEN.includes(l.status))act='<button class="blk'+(l.status!=='active'?' bad':'')+'" data-t="loans" data-ls="current">Repay now</button>';
 else act='<button class="sec2 blk" data-t="loans" data-ls="current">View request</button>';
 return hero+(act?'<div class="mt0 dact">'+act+'</div>':'')}
function limitChart(hist,cur,next){
 const pts=hist.length?[hist[0].old].concat(hist.map(x=>x.new)):[cur],w=320,h=96,mx=Math.max(next||0,...pts),mn=Math.min(...pts),n=pts.length,
  sx=i=>n<2?w/2:16+i*(w-32)/(n-1),sy=v=>mx===mn?h/2:h-14-(v-mn)*(h-28)/(mx-mn);
 const line=pts.map((v,i)=>sx(i)+','+sy(v)).join(' '),raises=hist.map((x,i)=>x.reason==='growth'?'<circle cx="'+sx(i+1)+'" cy="'+sy(x.new)+'" r="4.5" fill="var(--gold)"/>':'').join('');
 const label='Your limit went from '+fm(pts[0])+' to '+fm(pts[n-1])+(hist.filter(x=>x.reason==='growth').length?', with '+hist.filter(x=>x.reason==='growth').length+' raises for on-time loans':'');
 return'<svg class="lchart" viewBox="0 0 '+w+' '+h+'" width="100%" height="'+h+'" role="img" aria-label="'+esc(label)+'"><polyline fill="none" stroke="var(--brand)" stroke-width="2.5" stroke-linejoin="round" points="'+line+'"/>'+raises+
  '<circle cx="'+sx(n-1)+'" cy="'+sy(pts[n-1])+'" r="4" fill="var(--brand)"/></svg>'}
function dashView(){const d=D.dash||{},f=d.fund||{},p=d.pay||{},lo=d.loan,hist=d.limit_history||[];let o=dashHero();
 // Borrowing summary
 const rate=d.loans_closed?R(d.closed_on_time*100/d.loans_closed)+'%':'–';
 o+='<div class="card dcard" data-t="loans" data-ls="current"><div class="row sb nw mt0"><h2>Borrowing</h2><button class="txt sm" data-t="loans" data-ls="current" aria-label="Borrowing summary, open Loans">Loans '+ic('right',14)+'</button></div>'+
  (d.loans_taken||lo?'<div class="box mt0">'+kv('Current limit',fm(d.limit))+kv('Owed now',lo&&lo.owed?fm(lo.owed):'₹0')+(lo&&lo.due_date&&lo.owed?kv('Next due date',fdy(lo.due_date)+' · '+rel(dd(lo.due_date))):'')+(lo&&lo.late_due>0?kv('Late fees due','<span class="neg">'+fm(lo.late_due)+'</span>'):'')+
   kv('Loans taken',String(d.loans_taken||0))+kv('Closed on time',(d.closed_on_time||0)+' of '+(d.loans_closed||0))+kv('On-time rate',rate)+'</div>'
  :'<p class="mu">No loans yet. Your limit is '+fm(d.limit||me.current_limit)+'.</p>')+'</div>';
 // Fund summary (only when Emerger Fund is on, or the member already has funds)
 if(f.enabled||f.invested>0)o+='<div class="card dcard" data-t="save"><div class="row sb nw mt0"><h2>Emerger Fund</h2><button class="txt sm" data-t="save" aria-label="Fund summary, open Save">Save '+ic('right',14)+'</button></div>'+
  (f.invested>0||f.interest_earned>0?'<div class="box mt0">'+kv('Total invested',fm(f.invested))+kv('Interest earned so far','<span class="pos">'+fm(f.interest_earned)+'</span>')+kv('Interest this month so far',fm(f.interest_month))+kv('Next interest payment','after '+fd(new Date(Date.parse(f.next_payout)-864e5)))+(f.next_maturity?kv('Next maturity',fdy(f.next_maturity)):'')+'</div>'
  :'<p class="mu">Nothing invested yet. Earn '+(D.set.fund_rate_bps||1200)/100+'% a year, paid monthly.</p>')+'</div>';
 // Spending summary from the member's private Pay ledger
 const last=p.last||[];
 o+='<div class="card dcard" data-t="pay"><div class="row sb nw mt0"><h2>Spending this month</h2><button class="txt sm" data-t="pay" aria-label="Spending summary, open Pay">Pay '+ic('right',14)+'</button></div>'+
  (p.month_spent||last.length?'<div class="big sm2" aria-label="'+sayM(p.month_spent||0)+' spent this month">'+fm(p.month_spent||0)+'</div>'+(p.top_category?'<p class="mu sm">Top category: <b>'+esc(p.top_category)+'</b></p>':'')+
   last.map(x=>'<div class="kv"><span>'+esc(x.payee_name||payMask(x.payee_upi,x.payee_mobile))+' · '+esc(x.category)+'</span><b>'+fm(x.amount)+'</b></div>').join('')
  :'<p class="mu">No payments yet. Start with Scan &amp; Pay.</p>')+(p.pending?'<p class="sm"><span class="chip wa">'+ic('clock',13)+p.pending+' to confirm</span></p>':'')+'</div>';
 // Limit growth
 const raises=hist.filter(x=>x.reason==='growth').length;
 o+='<div class="card"><div class="row sb nw mt0"><h2>Limit growth</h2><span class="chip gold">Next '+fm(d.next_limit||0)+' ↑</span></div>'+limitChart(hist,d.limit||me.current_limit,d.next_limit)+
  '<div class="row sb sm mu mt0"><span>'+(hist.length?'Started at '+fm(hist[0].old):'Starting limit')+'</span><span>Now '+fm(d.limit||me.current_limit)+'</span></div>'+
  '<p class="mu sm">'+(raises?raises+' raise'+(raises>1?'s':'')+' for on-time loans (gold dots).':'Close a loan on time to raise your limit by '+fm(D.set.limit_step)+'.')+'</p>'+
  (hist.length?'<details><summary>Show as table</summary><table><tr><th>Date</th><th class="n">From</th><th class="n">To</th><th>Why</th></tr>'+hist.slice().reverse().map(x=>'<tr><td>'+fd(x.at)+'</td><td class="n">'+fm(x.old)+'</td><td class="n">'+fm(x.new)+'</td><td>'+(x.reason==='growth'?'On time':'Owner')+'</td></tr>').join('')+'</table></details>':'')+'</div>';
 return o}
