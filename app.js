{
  // ---------- helpers ----------
  const KEY = 'billtrack.v1';
  const $ = s => document.querySelector(s);
  // Dialogs and the undo toast are shared by every page.
  document.body.insertAdjacentHTML('beforeend', `
  <dialog id="itemDlg" aria-labelledby="itemTitle">
    <form id="itemForm" method="dialog">
      <h2 id="itemTitle">Add subscription</h2>
      <fieldset class="kind">
        <legend class="sr">Type</legend>
        <label><input type="radio" name="kind" value="sub"> Subscription</label>
        <label><input type="radio" name="kind" value="bill"> Bill</label>
      </fieldset>
      <div class="grid">
        <label class="wide">Start from a common one
          <select id="preset"></select>
        </label>
        <label class="wide">Name
          <input name="name" required maxlength="80" autocomplete="off">
        </label>
        <label>Amount ($)
          <input name="amount" type="number" min="0" step="0.01" required inputmode="decimal">
        </label>
        <label>How often
          <select name="cycle"></select>
        </label>
        <label><span id="nextLabel">Next charge</span>
          <input name="next" type="date" required>
        </label>
        <label>Category
          <select name="category"></select>
        </label>
        <label class="wide">Account or cancellation page (optional)
          <input name="url" type="url" placeholder="https://">
        </label>
        <label class="wide">Notes (optional)
          <input name="notes" maxlength="160">
        </label>
      </div>
      <details id="extra">
        <summary>Details for better suggestions</summary>
        <div class="grid">
          <label>Last time I used it
            <input name="lastUsed" type="date">
          </label>
          <label class="chk"><input name="student" type="checkbox"> Already a student plan</label>
          <label>Storage used (GB)
            <input name="usedGB" type="number" min="0" step="1">
          </label>
          <label>Plan size (GB)
            <input name="planGB" type="number" min="0" step="1">
          </label>
        </div>
      </details>
      <p id="formErr" class="err" role="alert"></p>
      <div class="row end">
        <button type="button" class="btn ghost" data-act="close">Close</button>
        <button type="submit" class="btn">Save</button>
      </div>
    </form>
  </dialog>

  <dialog id="cancelDlg" aria-labelledby="cancelTitle">
    <form id="cancelForm" method="dialog">
      <h2 id="cancelTitle">Cancel subscription</h2>
      <p id="cancelInfo"></p>
      <fieldset class="opts">
        <legend>When should it stop?</legend>
        <label><input type="radio" name="when" value="end" checked> <span id="cancelEndLabel">At the end of this billing period</span></label>
        <label><input type="radio" name="when" value="now"> Right away</label>
      </fieldset>
      <div class="provider" id="cancelProvider"></div>
      <div class="row end">
        <button type="button" class="btn ghost" data-act="close">Keep it</button>
        <button type="submit" class="btn danger-solid">Cancel subscription</button>
      </div>
    </form>
  </dialog>

  <div id="toast" class="toast" role="status" hidden><span id="toastMsg"></span><button id="undo" class="link">Undo</button></div>
`);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = String(s || '').split('-').map(Number); return new Date(y || 1970, (m || 1) - 1, d || 1); };
  const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const addMonths = (d, n, anchor) => {
    const day = anchor || d.getDate();
    const r = new Date(d.getFullYear(), d.getMonth() + n, 1);
    const last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
    r.setDate(Math.min(day, last));
    return r;
  };
  const daysBetween = (a, b) => Math.round((b - a) / 864e5);
  const fmt = (d, o) => d.toLocaleDateString('en-US', o || { month: 'short', day: 'numeric' });
  const uid = () => Math.random().toString(36).slice(2, 10);
  const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';

  const CYCLES = {
    weekly: { label: 'Weekly', per: 52 / 12 },
    monthly: { label: 'Monthly', m: 1, per: 1 },
    quarterly: { label: 'Every 3 months', m: 3, per: 1 / 3 },
    semester: { label: 'Every semester (6 months)', m: 6, per: 1 / 6 },
    yearly: { label: 'Yearly', m: 12, per: 1 / 12 },
    once: { label: 'One time', per: 0 }
  };
  const CATS = ['Storage', 'Music', 'Video', 'Shopping', 'Software', 'Fitness', 'Phone', 'Tuition', 'School', 'Parking', 'Housing', 'Food', 'Transport', 'Insurance', 'Utilities', 'Other'];
  const step = (d, it) => it.cycle === 'weekly' ? addDays(d, 7) : addMonths(d, CYCLES[it.cycle].m, it.anchor);
  const perMonth = it => it.amount * (CYCLES[it.cycle]?.per || 0);

  const APPLE = 'https://support.apple.com/en-us/118428';
  const PRESETS = [
    { kind: 'sub', name: 'iCloud+ 50 GB', category: 'Storage', amount: 0.99, cycle: 'monthly', url: APPLE, planGB: 50 },
    { kind: 'sub', name: 'iCloud+ 200 GB', category: 'Storage', amount: 2.99, cycle: 'monthly', url: APPLE, planGB: 200 },
    { kind: 'sub', name: 'iCloud+ 2 TB', category: 'Storage', amount: 9.99, cycle: 'monthly', url: APPLE, planGB: 2000 },
    { kind: 'sub', name: 'Apple Music', category: 'Music', amount: 10.99, cycle: 'monthly', url: APPLE },
    { kind: 'sub', name: 'Spotify Premium', category: 'Music', amount: 11.99, cycle: 'monthly', url: 'https://www.spotify.com/account/subscription/' },
    { kind: 'sub', name: 'Netflix', category: 'Video', amount: 17.99, cycle: 'monthly', url: 'https://www.netflix.com/cancelplan' },
    { kind: 'sub', name: 'YouTube Premium', category: 'Video', amount: 13.99, cycle: 'monthly', url: 'https://www.youtube.com/paid_memberships' },
    { kind: 'sub', name: 'Amazon Prime', category: 'Shopping', amount: 14.99, cycle: 'monthly', url: 'https://www.amazon.com/mc' },
    { kind: 'sub', name: 'Gym membership', category: 'Fitness', amount: 25, cycle: 'monthly' },
    { kind: 'bill', name: 'Tuition', category: 'Tuition', amount: 5000, cycle: 'semester' },
    { kind: 'bill', name: 'Parking ticket', category: 'Parking', amount: 50, cycle: 'once' },
    { kind: 'bill', name: 'Parking permit', category: 'Parking', amount: 200, cycle: 'semester' },
    { kind: 'bill', name: 'Rent', category: 'Housing', amount: 800, cycle: 'monthly' },
    { kind: 'bill', name: 'Meal plan', category: 'Food', amount: 1800, cycle: 'semester' },
    { kind: 'bill', name: 'Phone plan', category: 'Phone', amount: 45, cycle: 'monthly' },
    { kind: 'bill', name: 'Textbooks', category: 'School', amount: 250, cycle: 'once' },
    { kind: 'bill', name: 'Library fine', category: 'School', amount: 15, cycle: 'once' },
    { kind: 'bill', name: 'Car insurance', category: 'Insurance', amount: 120, cycle: 'monthly' },
    { kind: 'bill', name: 'Utilities', category: 'Utilities', amount: 60, cycle: 'monthly' }
  ];
  // Approximate US student prices; shown with a note to check the provider's site.
  const STUDENT = [
    { re: /spotify/i, name: 'Spotify Premium Student', price: 5.99 },
    { re: /apple music/i, name: 'Apple Music Student', price: 5.99 },
    { re: /amazon prime|^prime\b/i, name: 'Prime Student', price: 7.49 },
    { re: /youtube premium/i, name: 'YouTube Premium Student', price: 7.99 }
  ];
  const ICLOUD = [
    { gb: 50, price: 0.99, name: 'iCloud+ 50 GB' },
    { gb: 200, price: 2.99, name: 'iCloud+ 200 GB' },
    { gb: 2000, price: 9.99, name: 'iCloud+ 2 TB' },
    { gb: 6000, price: 29.99, name: 'iCloud+ 6 TB' },
    { gb: 12000, price: 59.99, name: 'iCloud+ 12 TB' }
  ];

  // ---------- state ----------
  let S = { items: [], sample: false };
  let range = 30, trend = 30, tab = 'subs', undoSnap = null, toastTimer = 0, editing = null, cancelling = null;

  const norm = raw => {
    const it = {
      id: /^[\w-]{1,40}$/.test(String(raw.id ?? '')) ? String(raw.id) : uid(),
      kind: raw.kind === 'bill' ? 'bill' : 'sub',
      name: String(raw.name || 'Untitled').slice(0, 80),
      category: CATS.includes(raw.category) ? raw.category : 'Other',
      amount: Math.max(0, Number(raw.amount) || 0),
      cycle: CYCLES[raw.cycle] ? raw.cycle : 'monthly',
      next: /^\d{4}-\d{2}-\d{2}$/.test(raw.next || '') ? raw.next : ymd(today()),
      url: safeUrl(raw.url),
      notes: String(raw.notes || '').slice(0, 160),
      lastUsed: /^\d{4}-\d{2}-\d{2}$/.test(raw.lastUsed || '') ? raw.lastUsed : '',
      usedGB: Number(raw.usedGB) || 0,
      planGB: Number(raw.planGB) || 0,
      student: !!raw.student,
      status: raw.status,
      endsOn: raw.endsOn || '',
      cancelledOn: raw.cancelledOn || '',
      history: Array.isArray(raw.history) ? raw.history.filter(h => h && h.date).map(h => ({ date: String(h.date), amount: Number(h.amount) || 0, auto: !!h.auto, ...(/^\d{4}-\d{2}-\d{2}$/.test(h.from || '') ? { from: h.from } : {}) })) : []
    };
    if (it.kind === 'sub' && it.cycle === 'once') it.cycle = 'monthly';
    if (it.kind === 'sub' && !['active', 'cancelled'].includes(it.status)) it.status = 'active';
    if (it.kind === 'bill' && !['due', 'paid'].includes(it.status)) it.status = 'due';
    it.anchor = Math.min(31, Math.max(1, Math.round(Number(raw.anchor)) || parse(it.next).getDate()));
    return it;
  };

  const sampleItems = () => {
    const t = today(), d = n => ymd(addDays(t, n));
    const items = [
      { kind: 'sub', name: 'iCloud+ 200 GB', category: 'Storage', amount: 2.99, cycle: 'monthly', next: d(4), url: APPLE, usedGB: 31, planGB: 200 },
      { kind: 'sub', name: 'Spotify Premium', category: 'Music', amount: 11.99, cycle: 'monthly', next: d(9), url: 'https://www.spotify.com/account/subscription/', lastUsed: d(-1) },
      { kind: 'sub', name: 'Apple Music', category: 'Music', amount: 10.99, cycle: 'monthly', next: d(17), url: APPLE, lastUsed: d(-48) },
      { kind: 'sub', name: 'Netflix', category: 'Video', amount: 17.99, cycle: 'monthly', next: d(12), url: 'https://www.netflix.com/cancelplan', lastUsed: d(-3) },
      { kind: 'sub', name: 'Campus gym', category: 'Fitness', amount: 15, cycle: 'monthly', next: d(22) },
      { kind: 'bill', name: 'Spring tuition installment', category: 'Tuition', amount: 2450, cycle: 'semester', next: d(20), notes: 'Pay through the student portal' },
      { kind: 'bill', name: 'Parking ticket, Lot C', category: 'Parking', amount: 45, cycle: 'once', next: d(-2) },
      { kind: 'bill', name: 'Parking ticket, Library garage', category: 'Parking', amount: 35, cycle: 'once', next: d(-40), status: 'paid', history: [{ date: d(-41), amount: 35 }] },
      { kind: 'bill', name: 'Phone plan', category: 'Phone', amount: 40, cycle: 'monthly', next: d(6) },
      { kind: 'bill', name: 'Meal plan', category: 'Food', amount: 1500, cycle: 'semester', next: d(35) },
      { kind: 'bill', name: 'Chemistry textbook', category: 'School', amount: 128.5, cycle: 'once', next: d(2) }
    ].map(norm);
    // A year of past payments, so Spending trends has something to show.
    for (const it of items) {
      if (it.cycle !== 'monthly' || it.history.length) continue;
      for (let k = 12; k >= 1; k--) {
        const when = addMonths(parse(it.next), -k);
        if (when < t && when >= addDays(t, -365)) it.history.push({ date: ymd(when), amount: it.amount, ...(it.kind === 'sub' ? { auto: true } : {}) });
      }
    }
    const extra = { 'Spring tuition installment': [[-160, 2450]], 'Meal plan': [[-150, 1500]] };
    for (const it of items) for (const [n, amt] of extra[it.name] || []) it.history.push({ date: d(n), amount: amt });
    items.push(norm({ kind: 'bill', name: 'Fall textbooks', category: 'School', amount: 214.75, cycle: 'once', next: d(-120), status: 'paid', history: [{ date: d(-121), amount: 214.75 }] }));
    items.push(norm({ kind: 'bill', name: 'Lab fee', category: 'School', amount: 60, cycle: 'once', next: d(-9), status: 'paid', history: [{ date: d(-10), amount: 60 }] }));
    return items;
  };

  const load = () => {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(KEY)); } catch (e) { data = null; }
    if (data && Array.isArray(data.items)) S = { items: data.items.map(norm), sample: !!data.sample };
    else S = { items: sampleItems(), sample: true };
  };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage unavailable */ } };

  // Subscriptions charge on their own: move past dates forward and log them.
  const rollForward = () => {
    const t = today();
    for (const it of S.items) {
      if (it.kind !== 'sub') continue;
      if (it.status === 'active') {
        let n = parse(it.next), guard = 0;
        while (n < t && guard++ < 400) { it.history.push({ date: ymd(n), amount: it.amount, auto: true }); n = step(n, it); }
        it.next = ymd(n);
      }
    }
  };

  const snapshot = () => { undoSnap = JSON.stringify(S); };
  const commit = msg => { save(); render(); if (msg) toast(msg); };

  // ---------- derived data ----------
  const isOpen = it => it.kind === 'sub' ? it.status === 'active' : it.status === 'due';

  const upcoming = days => {
    const t = today(), end = addDays(t, days), out = [];
    for (const it of S.items) {
      if (!isOpen(it)) continue;
      let n = parse(it.next), guard = 0;
      while (n <= end && guard++ < 80) {
        out.push({ it, date: n, over: n < t });
        if (it.cycle === 'once') break;
        n = step(n, it);
      }
    }
    return out.sort((a, b) => a.date - b.date || b.it.amount - a.it.amount);
  };

  const recs = () => {
    const out = [], t = today();
    const subs = S.items.filter(i => i.kind === 'sub' && i.status === 'active');
    const bills = S.items.filter(i => i.kind === 'bill');

    for (const it of bills.filter(b => b.status === 'due')) {
      const d = daysBetween(t, parse(it.next));
      if (d < 0) out.push({ cls: 'alert', ids: [], title: `Pay ${it.name}: ${-d} day${d === -1 ? '' : 's'} overdue`, body: `${money(it.amount)} was due ${fmt(parse(it.next))}. Paying soon can avoid late fees or holds on your account.`, act: { label: 'Mark paid', act: 'pay', id: it.id } });
      else if (d <= 3) out.push({ cls: 'alert', ids: [], title: `${it.name} is due ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`}`, body: `${money(it.amount)} due ${fmt(parse(it.next), { weekday: 'long', month: 'short', day: 'numeric' })}.`, act: { label: 'Mark paid', act: 'pay', id: it.id } });
    }

    for (const it of subs) {
      const mo = perMonth(it);
      const s = STUDENT.find(x => x.re.test(it.name));
      if (s && !it.student && mo > s.price + 0.01) {
        out.push({ cls: 'save-it', ids: [it.id], save: (mo - s.price) * 12, title: `Switch to ${s.name}`, body: `About ${money(s.price)} a month with student verification, instead of ${money(mo)}.`, act: { label: 'I switched', act: 'apply', id: it.id, patch: { name: s.name, amount: s.price, cycle: 'monthly', student: true } } });
      }
      if (/icloud/i.test(it.name) && it.usedGB > 0) {
        const fit = ICLOUD.find(x => x.gb >= it.usedGB * 1.25) || ICLOUD[ICLOUD.length - 1];
        if (fit.price < mo - 0.01) {
          out.push({ cls: 'save-it', ids: [it.id], save: (mo - fit.price) * 12, title: `Downgrade to ${fit.name}`, body: `You use ${it.usedGB} GB, so ${fit.name} at ${money(fit.price)} a month still leaves room to grow.`, act: { label: 'I downgraded', act: 'apply', id: it.id, patch: { name: fit.name, amount: fit.price, cycle: 'monthly', planGB: fit.gb } } });
        } else if (it.planGB && it.usedGB / it.planGB >= 0.9) {
          const up = ICLOUD.find(x => x.gb > it.planGB);
          out.push({ cls: 'tip', ids: [], title: 'iCloud storage is almost full', body: `${it.usedGB} of ${it.planGB} GB used. Clear old backups and videos first${up ? `, or move up to ${up.name} at ${money(up.price)} a month` : ''}.` });
        }
      }
      if (it.lastUsed) {
        const d = daysBetween(parse(it.lastUsed), t);
        if (d >= 30) out.push({ cls: 'save-it', ids: [it.id], save: mo * 12, title: `Cancel ${it.name}?`, body: `Last used ${d} days ago. Cancelling saves ${money(mo * 12)} a year.`, act: { label: 'Cancel…', act: 'cancel', id: it.id } });
      }
    }

    for (const cat of ['Music', 'Video']) {
      // Keep the most recently used one; if usage is unknown, the cheapest.
      const used = i => i.lastUsed ? parse(i.lastUsed).getTime() : 0;
      const list = subs.filter(i => i.category === cat).sort((a, b) => used(b) - used(a) || perMonth(a) - perMonth(b));
      if (list.length > 1) {
        const extra = list.slice(1);
        out.push({ cls: 'save-it', ids: extra.map(i => i.id), save: extra.reduce((s, i) => s + perMonth(i) * 12, 0), title: `${list.length} ${cat.toLowerCase()} services overlap`, body: `${list.map(i => i.name).join(', ')}. Keeping only ${list[0].name}${used(list[0]) ? ', the one you used most recently,' : ''} saves ${money(extra.reduce((s, i) => s + perMonth(i) * 12, 0))} a year.` });
      }
    }

    const yearAgo = addDays(t, -365);
    const tickets = bills.filter(b => b.category === 'Parking' && /ticket|citation|fine/i.test(b.name) && parse(b.next) >= yearAgo);
    if (tickets.length >= 2) {
      const total = tickets.reduce((s, b) => s + b.amount, 0);
      out.push({ cls: 'tip', ids: [], title: `${tickets.length} parking tickets this year, ${money(total)} in total`, body: 'Compare that with a semester parking permit from your campus parking office. Most campuses also let you appeal a ticket within a short window.' });
    }

    const big = bills.find(b => b.status === 'due' && b.category === 'Tuition' && b.amount >= 1000 && daysBetween(t, parse(b.next)) <= 45);
    if (big) out.push({ cls: 'tip', ids: [], title: `Plan for ${money(big.amount)} in tuition`, body: `Due ${fmt(parse(big.next))}. If that's hard to pay at once, ask your bursar's office about a payment plan, and check whether financial aid or scholarships are still to be applied.` });

    const rank = { alert: 0, 'save-it': 1, tip: 2 };
    return out.sort((a, b) => rank[a.cls] - rank[b.cls] || (b.save || 0) - (a.save || 0));
  };

  const savingsTotal = list => {
    const best = new Map();
    for (const r of list) {
      if (!r.save) continue;
      const share = r.save / r.ids.length;
      for (const id of r.ids) best.set(id, Math.max(best.get(id) || 0, share));
    }
    return [...best.values()].reduce((s, v) => s + v, 0);
  };

  // ---------- spending trends ----------
  const payments = () => S.items.flatMap(it => it.history.map(h => ({ it, date: parse(h.date), amount: +h.amount || 0 })));
  const spentIn = (from, to) => payments().filter(p => p.date >= from && p.date <= to);
  const niceMax = v => { if (v <= 0) return 10; const e = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map(m => m * e).find(m => m >= v); };
  const short = n => n >= 1000 ? '$' + (n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : '$' + Math.round(n);

  const yearStart = t => new Date(t.getFullYear(), t.getMonth() - 11, 1);

  const renderTrends = () => {
    if (!$('#trendChart')) return;
    document.querySelectorAll('[data-trend]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.trend === trend)));
    const t = today();
    const year = trend === 365;
    const from = year ? yearStart(t) : addDays(t, -trend + 1);
    const list = spentIn(from, t);
    const total = list.reduce((s, p) => s + p.amount, 0);
    const subs = list.filter(p => p.it.kind === 'sub').reduce((s, p) => s + p.amount, 0);
    const prevFrom = year ? new Date(from.getFullYear() - 1, from.getMonth(), 1) : addDays(from, -trend);
    const prev = spentIn(prevFrom, addDays(from, -1)).reduce((s, p) => s + p.amount, 0);
    const label = year ? 'the last 12 months' : `the last ${trend} days`;
    const diff = total - prev;
    // Only compare when your records go back far enough to cover the period before.
    const first = payments().reduce((m, p) => p.date < m ? p.date : m, t);
    const cmp = !prev || first > prevFrom ? '' : Math.abs(diff) < 0.005 ? ' That is the same as the period before.' : ` That is ${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than the ${year ? '12 months' : `${trend} days`} before.`;
    $('#trendSummary').innerHTML = total
      ? `<strong>${money(total)}</strong> spent in ${label}: ${money(subs)} on subscriptions and ${money(total - subs)} on bills.${cmp}`
      : `Nothing spent in ${label} yet. Payments show up here when you mark a bill paid or a subscription renews.`;

    // one bucket per day, or per month for the year view
    const buckets = [];
    if (year) for (let i = 0; i < 12; i++) { const s0 = new Date(from.getFullYear(), from.getMonth() + i, 1); buckets.push({ from: s0, to: new Date(s0.getFullYear(), s0.getMonth() + 1, 0), name: fmt(s0, { month: 'long', year: 'numeric' }), tick: fmt(s0, { month: 'short' }) }); }
    else for (let i = 0; i < trend; i++) { const d0 = addDays(from, i); buckets.push({ from: d0, to: d0, name: fmt(d0, { weekday: 'short', month: 'short', day: 'numeric' }), tick: fmt(d0) }); }
    for (const b of buckets) b.sum = list.filter(p => p.date >= b.from && p.date <= b.to).reduce((s, p) => s + p.amount, 0);
    const max = niceMax(Math.max(...buckets.map(b => b.sum)));
    const every = year ? 1 : trend <= 14 ? 2 : 5;
    $('#trendChart').innerHTML = `
      <div class="grid-y" aria-hidden="true">${[1, 0.5, 0].map(f => `<span style="bottom:${f * 100}%">${short(max * f)}</span>`).join('')}</div>
      <ol class="bars" aria-label="Spending ${year ? 'by month' : 'by day'} for ${label}">
        ${buckets.map((b, i) => `<li class="col" tabindex="0" data-tip="${esc(b.name)}: ${money(b.sum)}" aria-label="${esc(b.name)}: ${money(b.sum)}">
          <span class="bar" style="height:${(b.sum / max) * 100}%"></span>
          <span class="tick${(buckets.length - 1 - i) % every ? ' hide' : ''}" aria-hidden="true">${esc(b.tick)}</span></li>`).join('')}
      </ol>
      <div class="tip" id="tip" hidden></div>`;

    // categories
    const cats = new Map();
    for (const p of list) cats.set(p.it.category, (cats.get(p.it.category) || 0) + p.amount);
    const rows = [...cats].sort((a, b) => b[1] - a[1]);
    const top = rows.length ? rows[0][1] : 1;
    $('#trendCats').innerHTML = rows.length ? `<ul class="hbars">${rows.map(([c, v]) => `<li><span class="hb-name">${esc(c)}</span><span class="hb-track"><span class="hb-bar" style="width:${(v / top) * 100}%"></span></span><span class="hb-val">${money(v)} <small>${Math.round((v / total) * 100)}%</small></span></li>`).join('')}</ul>` : '<p class="empty">No spending in this range.</p>';

    $('#trendTable').innerHTML = `<table class="tbl"><thead><tr><th>${year ? 'Month' : 'Day'}</th><th class="num">Spent</th></tr></thead><tbody>${buckets.map(b => `<tr><td>${esc(b.name)}</td><td class="num">${money(b.sum)}</td></tr>`).join('')}<tr class="tfoot"><td>Total</td><td class="num">${money(total)}</td></tr></tbody></table>`;
  };

  // chart tooltip, for mouse and keyboard
  const showTip = col => {
    const tip = $('#tip'); if (!tip) return;
    tip.textContent = col.dataset.tip; tip.hidden = false;
    const box = $('#trendChart').getBoundingClientRect(), r = col.getBoundingClientRect();
    tip.style.left = Math.min(Math.max(r.left - box.left + r.width / 2, 70), box.width - 70) + 'px';
  };
  const hideTip = () => { const tip = $('#tip'); if (tip) tip.hidden = true; };
  document.addEventListener('pointerover', e => { const c = e.target.closest?.('.col'); if (c) showTip(c); else if (!e.target.closest?.('.chart')) hideTip(); });
  document.addEventListener('focusin', e => { const c = e.target.closest?.('.col'); if (c) showTip(c); else hideTip(); });

  // ---------- rendering ----------
  const render = () => {
    const t = today();
    const next30 = upcoming(30);
    const due30 = next30.filter(o => !o.over).reduce((s, o) => s + o.it.amount, 0);
    const overdue = S.items.filter(i => i.kind === 'bill' && i.status === 'due' && parse(i.next) < t);
    const overAmt = overdue.reduce((s, i) => s + i.amount, 0);
    const active = S.items.filter(i => i.kind === 'sub' && i.status === 'active');
    const subMo = active.reduce((s, i) => s + perMonth(i), 0);
    const list = recs();
    const yearly = savingsTotal(list);

    const page = document.body.dataset.page;
    const openBills = S.items.filter(i => i.kind === 'bill' && i.status === 'due');
    const statList = (sel, stats) => { const el = $(sel); if (el) el.innerHTML = stats.map(s => `<div class="${s.c || ''}"><dt>${s.l}</dt><dd>${s.v}</dd>${s.d ? `<small>${esc(s.d)}</small>` : ''}</div>`).join(''); };

    // stats at the top of each category page
    if (page === 'upcoming') {
      const next7 = upcoming(7).filter(o => !o.over);
      const big = next30.filter(o => !o.over).sort((a, b) => b.it.amount - a.it.amount)[0];
      statList('#pageStats', [
        { l: 'Due in 7 days', v: money(next7.reduce((s, o) => s + o.it.amount, 0)) },
        { l: 'Due in 30 days', v: money(due30) },
        { l: 'Overdue', v: money(overAmt), c: overAmt ? 'over' : '' },
        { l: 'Biggest in 30 days', v: big ? money(big.it.amount) : '—', d: big ? big.it.name : '' }
      ]);
    } else if (page === 'bills') {
      statList('#pageStats', [
        { l: 'Active subscriptions', v: active.length },
        { l: 'Subscriptions per month', v: money(subMo) },
        { l: 'Unpaid bills', v: openBills.length },
        { l: 'Unpaid total', v: money(openBills.reduce((s, i) => s + i.amount, 0)), c: overAmt ? 'over' : '' }
      ]);
    } else if (page === 'suggestions') {
      statList('#pageStats', [
        { l: 'Ideas', v: list.length },
        { l: 'Need attention', v: list.filter(r => r.cls === 'alert').length, c: list.some(r => r.cls === 'alert') ? 'over' : '' },
        { l: 'Possible savings per year', v: money(yearly), c: yearly ? 'good' : '' },
        { l: 'Per month', v: money(yearly / 12), c: yearly ? 'good' : '' }
      ]);
    } else if (page === 'trends') {
      const spent = days => spentIn(addDays(t, -days + 1), t).reduce((s, p) => s + p.amount, 0);
      const yr = spentIn(yearStart(t), t).reduce((s, p) => s + p.amount, 0);
      statList('#pageStats', [
        { l: 'Last 14 days', v: money(spent(14)) },
        { l: 'Last 30 days', v: money(spent(30)) },
        { l: 'Last 12 months', v: money(yr) },
        { l: 'Average per month', v: money(yr / 12) }
      ]);
    } else if (page === 'data') {
      statList('#pageStats', [
        { l: 'Items tracked', v: S.items.length },
        { l: 'Subscriptions', v: S.items.filter(i => i.kind === 'sub').length },
        { l: 'Bills', v: S.items.filter(i => i.kind === 'bill').length },
        { l: 'Payments recorded', v: S.items.reduce((s, i) => s + i.history.length, 0) }
      ]);
    }

    renderTrends();

    // metro line
    if ($('#line')) {
    document.querySelectorAll('[data-range]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.range === range)));
    const occ = upcoming(range);
    $('#line').innerHTML = occ.length ? occ.map((o, i) => {
      const d = daysBetween(t, o.date);
      const rel = o.over ? `<span class="late">${-d} day${d === -1 ? '' : 's'} overdue</span>` : d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d} days`;
      const kind = o.it.kind === 'sub' ? 'Subscription' : 'Bill';
      return `<li class="stop ${o.over ? 'over' : o.it.kind}" style="animation-delay:${i * 30}ms">
        <div class="when">${esc(fmt(o.date))}<small>${esc(fmt(o.date, { weekday: 'short' }))}</small></div>
        <div class="dot" aria-hidden="true"></div>
        <div class="what"><strong>${esc(o.it.name)}</strong><span>${kind} · ${esc(o.it.category)} · ${rel}</span></div>
        <div class="amt">${money(o.it.amount)}</div></li>`;
    }).join('') : `<li class="empty">Nothing due in the next ${range} days.</li>`;
    if (!$('#lineKey')) $('#line').insertAdjacentHTML('afterend', '<ul class="key" id="lineKey"><li style="--c:var(--blue)">Subscription</li><li style="--c:var(--amber)">Bill</li><li style="--c:var(--red)">Overdue</li></ul>');
    }

    // suggestions
    if ($('#recs')) {
    $('#saveTotal').textContent = yearly ? `Save up to ${money(yearly)} a year` : '';
    $('#recs').innerHTML = list.length ? list.map(r => `<article class="rec ${r.cls}">
        <span class="ring" aria-hidden="true"></span>
        <div><h3>${esc(r.title)}</h3><p>${esc(r.body)}${r.save ? ` <span class="yr">Saves about ${money(r.save)}/year.</span>` : ''}</p></div>
        ${r.act ? `<div class="row"><button class="btn sm ghost" data-act="${r.act.act}" data-id="${esc(r.act.id)}"${r.act.patch ? ` data-patch="${esc(JSON.stringify(r.act.patch))}"` : ''}>${esc(r.act.label)}</button></div>` : ''}
      </article>`).join('') + '<p class="fine">Student prices are approximate US prices. Check the provider\'s site, and change your plan there too: buttons here only update this tracker.</p>'
      : '<p class="empty">No suggestions right now. Add “last used” dates and storage use to your subscriptions for more.</p>';
    }

    renderTab();
  };

  const matches = it => {
    const q = $('#q').value.trim().toLowerCase();
    const show = $('#show').value;
    if (q && !(`${it.name} ${it.category} ${it.notes}`.toLowerCase().includes(q))) return false;
    if (show === 'open') return isOpen(it);
    if (show === 'closed') return !isOpen(it);
    return true;
  };

  const td = (label, html, cls = '') => `<td data-l="${label}"${cls ? ` class="${cls}"` : ''}>${html}</td>`;

  const renderTab = () => {
    if (!$('#tabBody')) return;
    document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    $('#show').disabled = tab === 'hist';
    const t = today();
    const body = $('#tabBody');
    body.setAttribute('role', 'tabpanel');
    body.setAttribute('aria-labelledby', `tab-${tab}`);

    if (tab === 'subs') {
      const rows = S.items.filter(i => i.kind === 'sub' && matches(i)).sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || parse(a.next) - parse(b.next));
      if (!rows.length) { body.innerHTML = '<p class="empty">No subscriptions match. <button class="link" data-act="add" data-kind="sub">Add a subscription</button></p>'; return; }
      const mo = rows.filter(i => i.status === 'active').reduce((s, i) => s + perMonth(i), 0);
      body.innerHTML = `<table class="tbl stack"><thead><tr><th>Name</th><th>Billing</th><th class="num">Amount</th><th>Next charge</th><th>Status</th><th class="num">Actions</th></tr></thead><tbody>
        ${rows.map(it => {
          const on = it.status === 'active';
          const ended = !on && it.endsOn && parse(it.endsOn) < t;
          const status = on ? '<span class="pill ok">Active</span>' : `<span class="pill off">${ended || !it.endsOn ? 'Cancelled' : `Ends ${esc(fmt(parse(it.endsOn)))}`}</span>`;
          return `<tr class="${on ? '' : 'dim'}">
            ${td('Name', `<strong>${esc(it.name)}</strong><small>${esc(it.category)}${it.student ? ' · Student plan' : ''}${it.notes ? ' · ' + esc(it.notes) : ''}</small>`)}
            ${td('Billing', esc(CYCLES[it.cycle].label))}
            ${td('Amount', money(it.amount), 'num')}
            ${td('Next charge', on ? `<span class="nowrap">${esc(fmt(parse(it.next), { month: 'short', day: 'numeric', year: 'numeric' }))}</span>` : '—')}
            ${td('Status', status)}
            ${td('Actions', `<div class="acts">${on ? `<button class="btn sm ghost danger" data-act="cancel" data-id="${esc(it.id)}">Cancel</button>` : `<button class="btn sm ghost" data-act="reactivate" data-id="${esc(it.id)}">Reactivate</button>`}<button class="btn sm ghost" data-act="edit" data-id="${esc(it.id)}">Edit</button><button class="btn sm ghost" data-act="del" data-id="${esc(it.id)}" aria-label="Delete ${esc(it.name)}">Delete</button></div>`, 'num')}
          </tr>`;
        }).join('')}
        <tr class="tfoot"><td data-l="">Active total</td><td></td>${td('Per month', money(mo), 'num')}<td></td><td></td><td></td></tr>
        </tbody></table>`;
    } else if (tab === 'bills') {
      const rows = S.items.filter(i => i.kind === 'bill' && matches(i)).sort((a, b) => (a.status === 'due' ? 0 : 1) - (b.status === 'due' ? 0 : 1) || parse(a.next) - parse(b.next));
      if (!rows.length) { body.innerHTML = '<p class="empty">No bills match. <button class="link" data-act="add" data-kind="bill">Add a bill</button></p>'; return; }
      const dueSum = rows.filter(i => i.status === 'due').reduce((s, i) => s + i.amount, 0);
      body.innerHTML = `<table class="tbl stack"><thead><tr><th>Name</th><th>Repeats</th><th class="num">Amount</th><th>Due</th><th>Status</th><th class="num">Actions</th></tr></thead><tbody>
        ${rows.map(it => {
          const due = it.status === 'due';
          const d = daysBetween(t, parse(it.next));
          const status = !due ? '<span class="pill ok">Paid</span>' : d < 0 ? `<span class="pill late">${-d}d overdue</span>` : `<span class="pill due">${d === 0 ? 'Due today' : `Due in ${d}d`}</span>`;
          const last = it.history[it.history.length - 1];
          const canUnpay = !due || (last && last.from);
          return `<tr class="${due ? '' : 'dim'}">
            ${td('Name', `<strong>${esc(it.name)}</strong><small>${esc(it.category)}${it.notes ? ' · ' + esc(it.notes) : ''}</small>`)}
            ${td('Repeats', esc(CYCLES[it.cycle].label))}
            ${td('Amount', money(it.amount), 'num')}
            ${td('Due', due ? `<span class="nowrap">${esc(fmt(parse(it.next), { month: 'short', day: 'numeric', year: 'numeric' }))}</span>` : last ? `Paid ${esc(fmt(parse(last.date)))}` : '—')}
            ${td('Status', status)}
            ${td('Actions', `<div class="acts">${due ? `<button class="btn sm" data-act="pay" data-id="${esc(it.id)}">Mark paid</button>` : ''}${canUnpay ? `<button class="btn sm ghost" data-act="unpay" data-id="${esc(it.id)}"${due ? ` aria-label="Undo last payment of ${esc(it.name)}"` : ''}>${due ? 'Undo payment' : 'Mark unpaid'}</button>` : ''}<button class="btn sm ghost" data-act="edit" data-id="${esc(it.id)}">Edit</button><button class="btn sm ghost" data-act="del" data-id="${esc(it.id)}" aria-label="Delete ${esc(it.name)}">Delete</button></div>`, 'num')}
          </tr>`;
        }).join('')}
        <tr class="tfoot"><td data-l="">Unpaid total</td><td></td>${td('Unpaid', money(dueSum), 'num')}<td></td><td></td><td></td></tr>
        </tbody></table>`;
    } else {
      const q = $('#q').value.trim().toLowerCase();
      const rows = S.items.flatMap(it => it.history.map(h => ({ it, h })))
        .filter(r => !q || `${r.it.name} ${r.it.category}`.toLowerCase().includes(q))
        .sort((a, b) => parse(b.h.date) - parse(a.h.date)).slice(0, 100);
      if (!rows.length) { body.innerHTML = '<p class="empty">No payments yet. Bills you mark paid and subscription charges that go through show up here.</p>'; return; }
      const total = rows.reduce((s, r) => s + r.h.amount, 0);
      body.innerHTML = `<table class="tbl stack"><thead><tr><th>Date</th><th>Name</th><th>Type</th><th class="num">Amount</th></tr></thead><tbody>
        ${rows.map(r => `<tr>${td('Date', `<span class="nowrap">${esc(fmt(parse(r.h.date), { month: 'short', day: 'numeric', year: 'numeric' }))}</span>`)}${td('Name', `<strong>${esc(r.it.name)}</strong><small>${esc(r.it.category)}</small>`)}${td('Type', r.it.kind === 'sub' ? 'Subscription charge' : 'Bill payment')}${td('Amount', money(r.h.amount), 'num')}</tr>`).join('')}
        <tr class="tfoot"><td data-l="">Total shown</td><td></td><td></td>${td('Total', money(total), 'num')}</tr>
        </tbody></table>`;
    }
  };

  // ---------- toast and undo ----------
  const toast = msg => {
    $('#toastMsg').textContent = msg;
    $('#undo').hidden = !undoSnap;
    $('#toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6000);
  };
  $('#undo').addEventListener('click', () => {
    if (!undoSnap) return;
    const data = JSON.parse(undoSnap);
    S = { items: data.items.map(norm), sample: !!data.sample };
    undoSnap = null;
    save(); render();
    $('#toast').hidden = true;
  });

  // ---------- add / edit dialog ----------
  const dlg = $('#itemDlg'), form = $('#itemForm');
  form.elements.cycle.innerHTML = Object.entries(CYCLES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  form.elements.category.innerHTML = CATS.map(c => `<option>${c}</option>`).join('');

  const setKind = kind => {
    form.elements.kind.value = kind;
    $('#itemTitle').textContent = `${editing ? 'Edit' : 'Add'} ${kind === 'sub' ? 'subscription' : 'bill'}`;
    $('#nextLabel').textContent = kind === 'sub' ? 'Next charge' : 'Due date';
    form.elements.cycle.querySelector('[value=once]').disabled = kind === 'sub';
    if (kind === 'sub' && form.elements.cycle.value === 'once') form.elements.cycle.value = 'monthly';
    $('#preset').innerHTML = '<option value="">Choose one, or type your own below</option>' + PRESETS.map((p, i) => p.kind === kind ? `<option value="${i}">${esc(p.name)} (${money(p.amount)}, ${CYCLES[p.cycle].label.toLowerCase()})</option>` : '').join('');
    $('#extra').hidden = kind !== 'sub';
  };

  const openItem = (kind, it) => {
    editing = it || null;
    form.reset();
    $('#formErr').textContent = '';
    setKind(it ? it.kind : kind);
    const f = form.elements;
    if (it) {
      f.name.value = it.name; f.amount.value = it.amount; f.cycle.value = it.cycle; f.next.value = it.next;
      f.category.value = it.category; f.url.value = it.url; f.notes.value = it.notes;
      f.lastUsed.value = it.lastUsed; f.usedGB.value = it.usedGB || ''; f.planGB.value = it.planGB || ''; f.student.checked = it.student;
    } else {
      f.next.value = ymd(addDays(today(), 7));
      f.category.value = kind === 'sub' ? 'Other' : 'School';
    }
    form.querySelectorAll('[name=kind]').forEach(r => { r.disabled = !!it; });
    dlg.showModal();
    (it ? f.name : $('#preset')).focus();
  };

  form.querySelectorAll('[name=kind]').forEach(r => r.addEventListener('change', () => setKind(r.value)));
  $('#preset').addEventListener('change', e => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    const f = form.elements;
    f.name.value = p.name; f.amount.value = p.amount; f.cycle.value = p.cycle; f.category.value = p.category; f.url.value = p.url || '';
    f.planGB.value = p.planGB || '';
    f.amount.focus();
  });

  form.addEventListener('submit', e => {
    e.preventDefault();
    const f = form.elements;
    const name = f.name.value.trim(), amount = parseFloat(f.amount.value);
    if (!name) { $('#formErr').textContent = 'Give it a name.'; f.name.focus(); return; }
    if (!(amount >= 0)) { $('#formErr').textContent = 'Enter an amount, like 9.99.'; f.amount.focus(); return; }
    if (!f.next.value) { $('#formErr').textContent = 'Pick a date.'; f.next.focus(); return; }
    if (f.url.value && !safeUrl(f.url.value)) { $('#formErr').textContent = 'Links need to start with https://'; f.url.focus(); return; }
    snapshot();
    const fields = {
      kind: f.kind.value, name, amount: Math.round(amount * 100) / 100, cycle: f.cycle.value, next: f.next.value,
      category: f.category.value, url: f.url.value.trim(), notes: f.notes.value.trim(),
      lastUsed: f.lastUsed.value, usedGB: f.usedGB.value, planGB: f.planGB.value, student: f.student.checked
    };
    if (editing) {
      const idx = S.items.findIndex(i => i.id === editing.id);
      const keep = S.items[idx];
      const changedDate = keep.next !== fields.next;
      S.items[idx] = norm({ ...keep, ...fields, anchor: changedDate ? 0 : keep.anchor });
    } else {
      S.items.push(norm(fields));
    }
    S.sample = S.sample && !!editing;
    dlg.close();
    rollForward();
    commit(editing ? `Saved ${name}` : `Added ${name}`);
    if (!editing) { tab = fields.kind === 'sub' ? 'subs' : 'bills'; renderTab(); }
  });

  // ---------- cancel dialog ----------
  const cdlg = $('#cancelDlg'), cform = $('#cancelForm');
  const openCancel = it => {
    cancelling = it;
    $('#cancelTitle').textContent = `Cancel ${it.name}`;
    $('#cancelInfo').textContent = `You pay ${money(it.amount)} ${CYCLES[it.cycle].label.toLowerCase()}. Cancelling removes ${money(perMonth(it) * 12)} a year from your upcoming charges.`;
    $('#cancelEndLabel').textContent = `At the end of this billing period (keep access until ${fmt(parse(it.next), { month: 'long', day: 'numeric' })})`;
    cform.elements.when.value = 'end';
    const url = safeUrl(it.url);
    $('#cancelProvider').innerHTML = `<p><strong>This stops tracking the charge here.</strong> To stop being billed, cancel with the provider too${url ? ':' : '. Add the provider’s account page to this subscription to get a direct link here.'}</p>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Open the ${esc(it.name)} cancellation page</a>` : ''}`;
    cdlg.showModal();
  };
  cform.addEventListener('submit', e => {
    e.preventDefault();
    const it = S.items.find(i => i.id === cancelling?.id);
    if (!it) { cdlg.close(); return; }
    snapshot();
    it.status = 'cancelled';
    it.cancelledOn = ymd(today());
    it.endsOn = cform.elements.when.value === 'end' ? it.next : it.cancelledOn;
    S.sample = false;
    cdlg.close();
    commit(`Cancelled ${it.name}`);
  });

  // ---------- actions ----------
  const byId = id => S.items.find(i => i.id === id);
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act],[data-range],[data-trend],[data-tab]');
    if (!b) return;
    if (b.dataset.range) { range = +b.dataset.range; render(); return; }
    if (b.dataset.trend) { trend = +b.dataset.trend; renderTrends(); return; }
    if (b.dataset.tab) { tab = b.dataset.tab; renderTab(); return; }
    const it = byId(b.dataset.id);
    switch (b.dataset.act) {
      case 'add': openItem(b.dataset.kind || 'sub'); break;
      case 'edit': if (it) openItem(it.kind, it); break;
      case 'close': b.closest('dialog').close(); break;
      case 'cancel': if (it) openCancel(it); break;
      case 'reactivate':
        if (!it) break;
        snapshot(); it.status = 'active'; it.endsOn = ''; it.cancelledOn = '';
        if (parse(it.next) < today()) it.next = ymd(today());
        rollForward(); commit(`Reactivated ${it.name}`); break;
      case 'pay':
        if (!it) break;
        snapshot();
        if (it.cycle === 'once') { it.history.push({ date: ymd(today()), amount: it.amount }); it.status = 'paid'; }
        else { it.history.push({ date: ymd(today()), amount: it.amount, from: it.next }); it.next = ymd(step(parse(it.next), it)); it.status = 'due'; }
        S.sample = false;
        commit(`Marked ${it.name} paid`); break;
      case 'unpay':
        if (!it) break;
        snapshot();
        { const h = it.history.pop(); if (h && h.from) it.next = h.from; }
        it.status = 'due';
        commit(`${it.name} is unpaid again`); break;
      case 'apply':
        if (!it) break;
        snapshot();
        Object.assign(it, JSON.parse(b.dataset.patch || '{}'));
        commit(`Updated ${it.name}`); break;
      case 'del':
        if (!it) break;
        snapshot(); S.items = S.items.filter(i => i !== it);
        commit(`Deleted ${it.name}`); break;
      case 'clear':
        snapshot(); S = { items: [], sample: false };
        commit('Cleared everything'); break;
      case 'sample':
        snapshot(); S = { items: sampleItems(), sample: true };
        commit('Loaded sample data'); break;
      case 'copy': {
        const txt = JSON.stringify(S, null, 1);
        $('#io').value = txt;
        const done = ok => { $('#ioMsg').textContent = ok ? 'Backup copied. Paste it somewhere safe.' : 'Backup is in the box above. Select it and copy.'; };
        try { navigator.clipboard.writeText(txt).then(() => done(true), () => { $('#io').select(); done(false); }); }
        catch (err) { $('#io').select(); done(false); }
        break;
      }
      case 'import': {
        try {
          const data = JSON.parse($('#io').value);
          const items = Array.isArray(data) ? data : data.items;
          if (!Array.isArray(items)) throw new Error('no items');
          snapshot();
          S = { items: items.map(norm), sample: false };
          rollForward();
          commit(`Imported ${S.items.length} item${S.items.length === 1 ? '' : 's'}`);
          $('#ioMsg').textContent = 'Import complete.';
        } catch (err) { $('#ioMsg').textContent = 'That doesn’t look like a backup from this tracker.'; }
        break;
      }
    }
  });

  if ($('#q')) {
    ['input', 'change'].forEach(ev => { $('#q').addEventListener(ev, renderTab); });
    $('#show').addEventListener('change', renderTab);
  }

  // ---------- old links ----------
  // Links from the earlier one-page version, like index.html#tracker or #/bills, go to the new pages.
  const OLD = { upcoming: 'upcoming.html', tracker: 'bills.html', bills: 'bills.html', ideas: 'suggestions.html', suggestions: 'suggestions.html', data: 'data.html' };
  const oldHash = location.hash.replace(/^#\/?/, '');
  if (document.body.dataset.page === 'home' && OLD[oldHash]) location.replace(OLD[oldHash]);

  // ---------- start ----------
  $('#year').textContent = new Date().getFullYear();
  load();
  rollForward();
  save();
  render();
}
