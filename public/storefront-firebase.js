import * as FB from '/firebase-store.js';

const B = window.VOM_BRIDGE;
let fbUser = null;
let fbProfile = null;
let fbIsAdmin = false;
let fbConfig = { ...FB.DEFAULT_CONFIG };
let fbProductsCount = 0;
let fbOrders = [];
let fbAddresses = [];
let fbPrefs = { plan: 'free', email: true, sms: false, wa: false, drops: true, offers: true, restock: true };
let fbTab = 'ov';
let fbEditingAddr = null;

// Auth panel UI state
let fbAuthPortal = 'customer'; // 'customer' | 'admin'
let fbCustAuthMode = 'in'; // 'in' | 'up'
let fbLoginMode = sessionStorage.getItem('vom_login_mode') || 'customer'; // 'customer' | 'admin'
let fbAdminDeniedMsg = '';

// Admin-only live data (subscribed ONLY when verified admin is in admin view)
let fbAllUsers = [];
let fbAllOrders = [];
let fbAdminsList = [];
let fbAdminTab = 'aov';
let fbAdminUserSearch = '';
let fbAdminOrderSearch = '';
let fbAdminOrderFilter = 'All';
let fbAdminProdSearch = '';
let fbExpandedUid = null;
let fbExpandedAddrs = [];
let fbExpandedLoading = false;

let userUnsubs = [];
let adminUnsubs = [];
let catalogUnsubs = [];
let syncingFromRemote = false;

const $ = (s) => document.querySelector(s);
const fmtDate = (ts) => {
  if (!ts) return 'Just now';
  const d = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const safeAttr = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function setLoginMode(mode) {
  fbLoginMode = mode === 'admin' ? 'admin' : 'customer';
  sessionStorage.setItem('vom_login_mode', fbLoginMode);
}

function clearUserSubs() {
  userUnsubs.forEach((fn) => fn && fn());
  userUnsubs = [];
}

function clearAdminSubs() {
  adminUnsubs.forEach((fn) => fn && fn());
  adminUnsubs = [];
  fbAllUsers = [];
  fbAllOrders = [];
  fbAdminsList = [];
  fbExpandedUid = null;
  fbExpandedAddrs = [];
}

function applyStoreConfigToDOM(cfg) {
  window.VOM_CONFIG = { ...FB.DEFAULT_CONFIG, ...cfg };
  let bar = document.getElementById('vom-ann-bar');
  const txt = String(cfg.announcementText || '').trim();
  if (cfg.announcementEnabled && txt) {
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'vom-ann-bar';
      document.body.insertBefore(bar, document.body.firstChild);
    }
    bar.textContent = txt;
    bar.hidden = false;
  } else if (bar) {
    bar.hidden = true;
  }
  const igWrap = document.querySelector('.ft-ig');
  if (igWrap) {
    igWrap.hidden = cfg.showInstagramBanner === false;
    const igBtn = igWrap.querySelector('a.ig-btn');
    if (igBtn && cfg.instagramUrl && /^https:\/\//.test(cfg.instagramUrl)) {
      igBtn.href = cfg.instagramUrl;
    }
  }
  const cp = document.querySelector('footer .cp');
  if (cp) {
    cp.textContent = `© 2026 Vault Of Men. Free shipping above ₹${Number(cfg.freeShippingMin ?? 999)}. Prices include GST.`;
  }
  if (!document.querySelector('form:focus-within')) {
    const h = (location.hash || '#home').slice(1);
    if (['home', 'contact', 'checkout'].includes(h)) B.route();
  }
}

function ensureAdminSubsIfActive() {
  if (fbUser && fbIsAdmin && fbLoginMode === 'admin') {
    if (adminUnsubs.length) return;
    adminUnsubs.push(
      FB.subscribeUsers((rows) => {
        fbAllUsers = rows;
        if (location.hash === '#account' && (fbAdminTab === 'aov' || fbAdminTab === 'aus')) refreshAccountIfOpen();
      }, (err) => console.warn('Admin users sync:', err)),
      FB.subscribeOrders(fbUser.uid, true, (rows) => {
        fbAllOrders = rows;
        if (location.hash === '#account' && (fbAdminTab === 'aov' || fbAdminTab === 'aus' || fbAdminTab === 'aor')) refreshAccountIfOpen();
      }, (err) => console.warn('Admin orders sync:', err)),
      FB.subscribeAdmins((rows) => {
        fbAdminsList = rows;
        if (location.hash === '#account' && fbAdminTab === 'aus') refreshAccountIfOpen();
      }, (err) => console.warn('Admin roles sync:', err))
    );
  } else {
    clearAdminSubs();
  }
}

function getEffectiveTotals(method = 'upi') {
  const today = new Date().toISOString().slice(0, 10);
  const sub = B.cart.reduce((s, i) => {
    const p = B.D.find((x) => x && Number(x.id) === Number(i.id));
    if (!p) return s;
    const price = p.offerUntil && p.offerUntil < today ? Number(p.m) : Number(p.p);
    return s + price * Number(i.qty);
  }, 0);
  const applied = B.coupon > 0;
  const pct = applied ? Number(fbConfig.couponPercent ?? 10) / 100 : 0;
  const d = Math.round(sub * pct);
  const sh = sub > 0 && sub - d < Number(fbConfig.freeShippingMin ?? 999) ? Number(fbConfig.shippingFee ?? 79) : 0;
  const cod = method === 'cod' ? Number(fbConfig.codFee ?? 49) : 0;
  return { sub, d, sh, cod, t: Math.max(0, sub - d + sh + cod), code: applied ? String(fbConfig.couponCode || 'VOM10') : '' };
}

function applyRemoteCatalog(rows) {
  const live = rows.filter((p) => !p.del);
  fbProductsCount = live.length;
  if (!rows.length) return;

  const existingMap = new Map(B.D.filter(Boolean).map((p) => [Number(p.id), p]));

  rows.forEach((p) => {
    const id = Number(p.id);
    const merged = { ...(existingMap.get(id) || {}), ...p, id };
    if (p.photo) {
      const key = 'fb_photo_' + id;
      B.IM[key] = p.photo;
      merged.img = [key];
    }
    B.D[id - 1] = merged;
  });

  const remoteIds = new Set(rows.map((p) => Number(p.id)));
  B.D.forEach((p) => {
    if (p && !remoteIds.has(Number(p.id))) p.del = true;
  });

  if (!document.querySelector('form:focus-within')) {
    const h = (location.hash || '#home').slice(1);
    if (h !== 'checkout') B.route();
  }
}

function applyRemoteCategories(rows) {
  if (!rows.length) return;
  const names = rows.map((c) => c.name);
  if (JSON.stringify(B.CATS) !== JSON.stringify(names)) {
    B.CATS.splice(0, B.CATS.length, ...names);
    if (!document.querySelector('form:focus-within')) B.route();
  }
}

function isUserAdminId(uid, email) {
  if (String(email || '').toLowerCase() === FB.BOOTSTRAP_ADMIN_EMAIL) return true;
  return fbAdminsList.some((a) => a.id === uid || a.uid === uid);
}

// ---------- Sign-In Panels (Customer & Admin) ----------

function googleBtnHtml(id, label = 'Continue with Google') {
  return `<button type="button" class="btn o full" id="${id}" style="gap:10px"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"/></svg><span>${label}</span></button>`;
}

function renderSignInPanel() {
  const isAdminPortal = fbAuthPortal === 'admin';
  const portalTabs = `<div class="tabs" style="justify-content:center;margin-bottom:18px" role="tablist">
    <button type="button" role="tab" aria-selected="${!isAdminPortal}" class="chip ${!isAdminPortal ? 'on' : ''}" data-fb-portal="customer">Customer Login</button>
    <button type="button" role="tab" aria-selected="${isAdminPortal}" class="chip ${isAdminPortal ? 'on' : ''}" data-fb-portal="admin">Admin Login</button>
  </div>`;

  if (isAdminPortal) {
    return `<section class="wrap pg"><div class="box login-panel" style="max-width:460px;margin:0 auto">
      <p class="mt" style="letter-spacing:.25em">VAULT OF MEN</p>
      <h1 class="d" style="font-size:42px;margin:6px 0 8px">Admin login</h1>
      ${portalTabs}
      <p class="mt" style="font-size:14px;margin-bottom:16px">Restricted to authorized store admins. Manage customers, orders, products, stock, and store settings.</p>
      <form id="fb-admin-login-form" style="display:grid;gap:12px;text-align:left;margin-bottom:14px">
        <div><label for="fb-adm-em">Admin email</label><input class="in" id="fb-adm-em" name="email" type="email" autocomplete="email" required maxlength="160" placeholder="admin@example.com"></div>
        <div><label for="fb-adm-pw">Password</label><input class="in" id="fb-adm-pw" name="password" type="password" autocomplete="current-password" required minlength="6"></div>
        <button class="btn full" type="submit" id="fb-adm-submit"><span>Sign in as Admin</span></button>
      </form>
      <div class="mt" style="font-size:12px;margin:10px 0">or</div>
      ${googleBtnHtml('fb-admin-google-signin', 'Continue with Google (Admin)')}
      <p class="er" id="fb-auth-err" role="alert" style="margin-top:10px"></p>
      <p class="mt" style="font-size:12px;margin-top:10px">You can also open the full <a href="/editor" style="color:var(--gold);text-decoration:underline">Admin Editor console</a> directly.</p>
    </div></section>`;
  }

  const isUp = fbCustAuthMode === 'up';
  const modeTabs = `<div class="tabs" style="justify-content:center;margin-bottom:14px">
    <button type="button" class="chip ${!isUp ? 'on' : ''}" data-fb-cmode="in">Sign in</button>
    <button type="button" class="chip ${isUp ? 'on' : ''}" data-fb-cmode="up">Create account</button>
  </div>`;

  const formHtml = isUp
    ? `<form id="fb-cust-register-form" style="display:grid;gap:12px;text-align:left;margin-bottom:14px">
        <div><label for="fb-reg-nm">Full name</label><input class="in" id="fb-reg-nm" name="name" autocomplete="name" required maxlength="120" placeholder="Your full name"></div>
        <div><label for="fb-reg-ph">Mobile number (optional)</label><input class="in" id="fb-reg-ph" name="phone" type="tel" autocomplete="tel" maxlength="20" placeholder="10-digit mobile"></div>
        <div><label for="fb-reg-em">Email address</label><input class="in" id="fb-reg-em" name="email" type="email" autocomplete="email" required maxlength="160" placeholder="you@example.com"></div>
        <div><label for="fb-reg-pw">Password</label><input class="in" id="fb-reg-pw" name="password" type="password" autocomplete="new-password" required minlength="6" placeholder="At least 6 characters"></div>
        <button class="btn full" type="submit" id="fb-reg-submit"><span>Create Customer Account</span></button>
      </form>`
    : `<form id="fb-cust-login-form" style="display:grid;gap:12px;text-align:left;margin-bottom:14px">
        <div><label for="fb-log-em">Email address</label><input class="in" id="fb-log-em" name="email" type="email" autocomplete="email" required maxlength="160" placeholder="you@example.com"></div>
        <div><label for="fb-log-pw">Password</label><input class="in" id="fb-log-pw" name="password" type="password" autocomplete="current-password" required minlength="6" placeholder="Your password"></div>
        <div style="display:flex;justify-content:flex-end"><button type="button" class="lnk" id="fb-forgot-pw" style="font-size:13px">Forgot password?</button></div>
        <button class="btn full" type="submit" id="fb-log-submit"><span>Sign in</span></button>
      </form>`;

  return `<section class="wrap pg"><div class="box login-panel" style="max-width:460px;margin:0 auto">
    <p class="mt" style="letter-spacing:.25em">VAULT OF MEN</p>
    <h1 class="d" style="font-size:42px;margin:6px 0 8px">${isUp ? 'Create account' : 'Customer login'}</h1>
    ${portalTabs}
    ${modeTabs}
    ${formHtml}
    <div class="mt" style="font-size:12px;margin:10px 0">or</div>
    ${googleBtnHtml('fb-google-signin', 'Continue with Google')}
    <p class="er" id="fb-auth-err" role="alert" style="margin-top:10px"></p>
  </div></section>`;
}

// ---------- Customer Dashboard Rendering ----------

function renderOrderCard(o, isAdminCard = false) {
  const steps = ['Placed', 'Packed', 'Shipped', 'Delivered'];
  const idx = steps.indexOf(o.status);
  const stepper = o.status === 'Cancelled'
    ? '<p class="stk r">This order was cancelled</p>'
    : `<div class="stp">${steps.map((s, i) => `<i class="${i <= idx ? 'on' : ''}">${s}</i>`).join('')}</div>`;
  const sc = { Placed: 'b', Packed: 'p', Shipped: 'a', Delivered: 'g', Cancelled: 'r' }[o.status] || 'b';
  const itemsHtml = (o.items || []).map((i) => {
    const p = B.D.find((x) => x && Number(x.id) === Number(i.id));
    const name = p ? p.n : (i.n || `Product #${i.id}`);
    return `<a href="#product-${i.id}" class="oit"><span class="tn">${p ? B.art(p) : ''}</span><span>${safeAttr(name)}<small>Size ${safeAttr(i.size)} · ×${i.qty} · ${B.R(i.price || 0)}</small></span></a>`;
  }).join('');
  const canCancel = !isAdminCard && ['Placed', 'Packed'].includes(o.status);
  return `<div class="box" style="margin-bottom:14px">
    <div class="oh">
      <div><b>${safeAttr(o.id)}</b><small>${fmtDate(o.createdAt)} · ${safeAttr(String(o.paymentMethod || '').toUpperCase())}${isAdminCard ? ` · ${safeAttr(o.customerName || '')} (${safeAttr(o.customerEmail || '')})` : ''}</small></div>
      <span class="bg2 ${sc}">${safeAttr(o.status)}</span>
      <b>${B.R(o.total || 0)}</b>
    </div>
    ${isAdminCard ? '' : stepper}
    <div class="oi">${itemsHtml}</div>
    <p class="mt" style="font-size:13px;margin:8px 0 0">Ship to: ${safeAttr(o.address || '')}${o.customerPhone ? ` · Phone: ${safeAttr(o.customerPhone)}` : ''}</p>
    <div class="ac">
      ${isAdminCard
        ? `<select class="in" style="width:auto;padding:6px 10px" data-fb-admin-order-status="${safeAttr(o.id)}" aria-label="Update status for ${safeAttr(o.id)}">
            ${['Placed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'].map((s) => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>`
        : `<button class="sb" data-fb-act="reorder" data-id="${safeAttr(o.id)}">Reorder</button>${canCancel ? `<button class="sb dg" data-fb-act="cancel-order" data-id="${safeAttr(o.id)}">Cancel order</button>` : ''}`}
    </div>
  </div>`;
}

function renderCustomerTabBody() {
  const displayName = (fbProfile && fbProfile.name) || fbUser.displayName || 'Customer';
  const phone = (fbProfile && fbProfile.phone) || '';
  const activeOrders = fbOrders.filter((o) => o.status !== 'Cancelled');
  const spent = activeOrders.reduce((s, o) => s + Number(o.total || 0), 0);

  const verifyBanner = !fbUser.emailVerified
    ? `<div class="box" style="margin-bottom:14px;border-color:var(--gold)">
        <div class="oh"><div><b>Verify your email address</b><small>We sent a verification link to ${safeAttr(fbUser.email || '')}</small></div>
        <button class="sb pr" type="button" id="fb-resend-verify">Resend email</button></div>
      </div>`
    : '';

  const adminDeniedBanner = fbAdminDeniedMsg
    ? `<div class="box" style="margin-bottom:14px;border-color:#e5484d">
        <p style="margin:0;color:#e5484d">${safeAttr(fbAdminDeniedMsg)}</p>
      </div>`
    : '';

  if (fbTab === 'ov') {
    const adminHintCard = fbIsAdmin
      ? `<div class="box" style="margin-bottom:14px">
          <div class="oh"><div><b>Store Admin Access Available</b><small>You are viewing your Customer profile. Switch anytime to manage all customers and orders.</small></div>
          <div class="ac" style="margin:0"><button class="sb pr" type="button" data-fb-switch-mode="admin">Switch to Admin View</button><a class="sb" href="/editor">Open Editor ↗</a></div></div>
        </div>`
      : '';
    return `<h2 class="d dh">Welcome, ${safeAttr(displayName.split(' ')[0])}</h2>
      <p class="mt">Customer Account · Real-time Firebase sync active</p>
      ${adminDeniedBanner}
      ${verifyBanner}
      <div class="kp">
        <div class="box"><small>Orders</small><b>${fbOrders.length}</b></div>
        <div class="box"><small>Total spent</small><b>${B.R(spent)}</b></div>
        <div class="box"><small>Liked products</small><b>${B.wish.length}</b></div>
        <div class="box"><small>Items in cart</small><b>${B.cart.reduce((a, i) => a + i.qty, 0)}</b></div>
      </div>
      ${adminHintCard}
      <div class="box"><h3>Recent orders</h3>${fbOrders.slice(0, 3).map((o) => {
        const sc = { Placed: 'b', Packed: 'p', Shipped: 'a', Delivered: 'g', Cancelled: 'r' }[o.status] || 'b';
        return `<div class="al"><div style="flex:1"><b>${safeAttr(o.id)}</b><small class="mt" style="display:block">${fmtDate(o.createdAt)}</small></div><span class="bg2 ${sc}">${safeAttr(o.status)}</span><b>${B.R(o.total || 0)}</b></div>`;
      }).join('') || '<p class="mt">No orders yet. Start shopping to place your first real-time order.</p>'}</div>`;
  }

  if (fbTab === 'co') {
    return `<h2 class="d dh">My orders</h2>${verifyBanner}${fbOrders.map((o) => renderOrderCard(o, false)).join('') || '<div class="box empty">No orders placed yet.<br><br><a class="btn" href="#shop"><span>Browse catalog</span></a></div>'}`;
  }

  if (fbTab === 'cw') {
    const items = B.wish.map((id) => B.D.find((x) => x && Number(x.id) === Number(id))).filter((p) => p && !p.del);
    return `<h2 class="d dh">Liked products</h2>${items.length ? `<div class="grid">${items.map(B.card).join('')}</div>` : '<div class="box empty">No liked products yet. Tap the heart on any item to save it to Firebase.</div>'}`;
  }

  if (fbTab === 'cc') {
    if (!B.cart.length) {
      return `<h2 class="d dh">My cart</h2><div class="box empty">Your cart is empty.<br><br><a class="btn" href="#shop"><span>Start shopping</span></a></div>`;
    }
    return `<h2 class="d dh">My cart</h2><div class="box">${B.cart.map((i) => {
      const p = B.D.find((x) => x && Number(x.id) === Number(i.id));
      if (!p) return '';
      return `<div class="al"><span class="tn">${B.art(p)}</span><div style="flex:1"><b>${safeAttr(p.n)}</b><small class="mt" style="display:block">Size ${safeAttr(i.size)} · ×${i.qty}</small></div><b>${B.R(p.p * i.qty)}</b></div>`;
    }).join('')}<div class="ac"><a class="btn" href="#cart"><span>Open cart</span></a><a class="btn o" href="#checkout"><span>Checkout</span></a></div></div>`;
  }

  if (fbTab === 'ca') {
    const formHtml = fbEditingAddr
      ? `<form class="box" id="fb-addr-form" style="margin-bottom:14px">
          <div class="fg">
            <div><label>Label</label><input class="in" name="label" required maxlength="40" value="${safeAttr(fbEditingAddr.label || 'Home')}"></div>
            <div><label>Full name</label><input class="in" name="name" required maxlength="120" value="${safeAttr(fbEditingAddr.name || displayName)}"></div>
            <div><label>Phone</label><input class="in" name="phone" required maxlength="20" value="${safeAttr(fbEditingAddr.phone || phone)}"></div>
            <div><label>PIN code</label><input class="in" name="pin" required pattern="\\d{6}" maxlength="6" value="${safeAttr(fbEditingAddr.pin || '')}"></div>
            <div class="w"><label>Address</label><input class="in" name="line" required maxlength="250" value="${safeAttr(fbEditingAddr.line || '')}"></div>
            <div><label>City</label><input class="in" name="city" required maxlength="80" value="${safeAttr(fbEditingAddr.city || '')}"></div>
          </div>
          <p class="er" id="fb-addr-err" role="alert"></p>
          <div class="ac"><button class="sb pr" type="submit">Save address</button><button class="sb" type="button" data-fb-act="cancel-addr">Cancel</button></div>
        </form>`
      : `<div style="margin-bottom:12px"><button class="sb pr" data-fb-act="new-addr">+ Add new address</button></div>`;
    const listHtml = fbAddresses.map((a) => `<div class="box addr" style="margin-bottom:10px">
      <div><b>${safeAttr(a.label)}</b> ${a.isDefault ? '<span class="bg2 g">Default</span>' : ''}<br>${safeAttr(a.name)} · ${safeAttr(a.phone)}<br><span class="mt">${safeAttr(a.line)}, ${safeAttr(a.city)} ${safeAttr(a.pin)}</span></div>
      <div class="ac">
        ${a.isDefault ? '' : `<button class="sb" data-fb-act="def-addr" data-id="${safeAttr(a.id)}">Make default</button>`}
        <button class="sb" data-fb-act="edit-addr" data-id="${safeAttr(a.id)}">Edit</button>
        <button class="sb dg" data-fb-act="del-addr" data-id="${safeAttr(a.id)}">Delete</button>
      </div>
    </div>`).join('') || '<div class="box empty">No saved addresses yet.</div>';
    return `<h2 class="d dh">Saved addresses</h2>${formHtml}${listHtml}`;
  }

  if (fbTab === 'cs') {
    const sw = (key, val, label) => `<div class="sw"><span>${label}</span><input type="checkbox" class="sw2" data-fb-pref="${key}" ${val ? 'checked' : ''} aria-label="${label}"></div>`;
    return `<h2 class="d dh">Subscription</h2>
      <div class="kp">
        <div class="box"><h3>Free</h3><p class="mt">Order updates, drops, and restock alerts.</p>${fbPrefs.plan !== 'plus' ? '<span class="bg2 g">Current plan</span>' : '<button class="sb" data-fb-act="set-plan" data-plan="free">Switch to Free</button>'}</div>
        <div class="box"><h3>VOM Plus · ₹199/month</h3><p class="mt">Early access to drops and exclusive member perks.</p>${fbPrefs.plan === 'plus' ? '<span class="bg2 g">Current plan</span>' : '<button class="sb pr" data-fb-act="set-plan" data-plan="plus">Select Plus</button>'}</div>
      </div>
      <div class="box"><h3>Channels</h3>${sw('email', fbPrefs.email, 'Email')}${sw('sms', fbPrefs.sms, 'SMS')}${sw('wa', fbPrefs.wa, 'WhatsApp')}<h3 style="margin-top:14px">Topics</h3>${sw('drops', fbPrefs.drops, 'New drops')}${sw('offers', fbPrefs.offers, 'Offers & discounts')}${sw('restock', fbPrefs.restock, 'Back in stock alerts')}</div>`;
  }

  if (fbTab === 'pf') {
    return `<h2 class="d dh">Profile settings</h2>
      <form class="box" id="fb-profile-form">
        <div class="fg">
          <div><label>Full name</label><input class="in" name="name" required maxlength="120" value="${safeAttr(displayName)}"></div>
          <div><label>Mobile number</label><input class="in" name="phone" maxlength="20" value="${safeAttr(phone)}"></div>
          <div class="w"><label>Email</label><input class="in" value="${safeAttr(fbUser.email || '')}" readonly></div>
        </div>
        <p class="er" id="fb-pf-err" role="alert"></p>
        <div class="ac"><button class="sb pr" type="submit">Save profile</button></div>
      </form>`;
  }

  return '';
}

// ---------- Inline Admin Dashboard Rendering ----------

function renderAdminTabBody() {
  const validOrders = fbAllOrders.filter((o) => o.status !== 'Cancelled');
  const revenue = validOrders.reduce((s, o) => s + Number(o.total || 0), 0);
  const pendingCount = fbAllOrders.filter((o) => ['Placed', 'Packed'].includes(o.status)).length;
  const lowStock = B.D.filter((p) => p && !p.del && Number(p.stock) <= Number(fbConfig.lowStockThreshold ?? 10));

  if (fbAdminTab === 'aov') {
    const seedBanner = fbProductsCount === 0
      ? `<div class="box" style="margin-bottom:14px;border-color:var(--gold)">
          <div class="oh"><div><b>Firebase catalog is empty</b><small>Sync the 35 default VOM products and 8 categories to Firebase once.</small></div>
          <button class="btn" id="fb-seed-catalog"><span>Seed Catalog</span></button></div>
        </div>`
      : '';
    return `<h2 class="d dh">Admin overview</h2>
      <p class="mt">Verified Admin · Live store data across all customers and orders</p>
      ${seedBanner}
      <div class="kp">
        <div class="box"><small>Total customers</small><b>${fbAllUsers.length}</b></div>
        <div class="box"><small>Total orders</small><b>${fbAllOrders.length}</b></div>
        <div class="box"><small>Active / pending</small><b>${pendingCount}</b></div>
        <div class="box"><small>Total revenue</small><b>${B.R(revenue)}</b></div>
      </div>
      <div class="box" style="margin-bottom:14px">
        <div class="oh"><div><h3>Low stock alerts</h3><small>${lowStock.length} product${lowStock.length === 1 ? '' : 's'} at or below ${Number(fbConfig.lowStockThreshold ?? 10)} units</small></div><a class="sb pr" href="/editor">Manage inventory ↗</a></div>
        ${lowStock.slice(0, 5).map((p) => `<div class="al"><div style="flex:1"><b>${safeAttr(p.n)}</b><small class="mt" style="display:block">${safeAttr(p.cat)}</small></div><span class="bg2 ${p.stock <= 0 ? 'r' : 'a'}">${p.stock} left</span></div>`).join('') || '<p class="mt">All products are well stocked.</p>'}
      </div>
      <div class="box">
        <div class="oh"><h3>Recent orders</h3><button class="sb" data-fb-admin-tab="aor">View all orders</button></div>
        ${fbAllOrders.slice(0, 5).map((o) => {
          const sc = { Placed: 'b', Packed: 'p', Shipped: 'a', Delivered: 'g', Cancelled: 'r' }[o.status] || 'b';
          return `<div class="al"><div style="flex:1"><b>${safeAttr(o.id)}</b><small class="mt" style="display:block">${safeAttr(o.customerName || '')} · ${fmtDate(o.createdAt)}</small></div><span class="bg2 ${sc}">${safeAttr(o.status)}</span><b>${B.R(o.total || 0)}</b></div>`;
        }).join('') || '<p class="mt">No orders placed yet.</p>'}
      </div>`;
  }

  if (fbAdminTab === 'aus') {
    const term = fbAdminUserSearch.trim().toLowerCase();
    const filtered = fbAllUsers.filter((u) => !term || [u.name, u.email, u.phone, u.uid].join(' ').toLowerCase().includes(term));
    const listHtml = filtered.map((u) => {
      const uid = u.uid || u.id;
      const uOrders = fbAllOrders.filter((o) => o.userId === uid);
      const uSpend = uOrders.filter((o) => o.status !== 'Cancelled').reduce((s, o) => s + Number(o.total || 0), 0);
      const userIsAdmin = isUserAdminId(uid, u.email);
      const isExpanded = fbExpandedUid === uid;
      let detailHtml = '';
      if (isExpanded) {
        const addrHtml = fbExpandedLoading
          ? '<p class="mt">Loading addresses…</p>'
          : (fbExpandedAddrs.map((a) => `<div class="mt" style="font-size:13px;margin:4px 0"><b>${safeAttr(a.label)}:</b> ${safeAttr(a.name)}, ${safeAttr(a.line)}, ${safeAttr(a.city)} ${safeAttr(a.pin)} (${safeAttr(a.phone)})</div>`).join('') || '<p class="mt" style="font-size:13px">No saved addresses.</p>');
        const ordHtml = uOrders.map((o) => {
          const sc = { Placed: 'b', Packed: 'p', Shipped: 'a', Delivered: 'g', Cancelled: 'r' }[o.status] || 'b';
          return `<div class="al" style="font-size:13px"><div style="flex:1"><b>${safeAttr(o.id)}</b> · ${fmtDate(o.createdAt)}</div><span class="bg2 ${sc}">${safeAttr(o.status)}</span><b>${B.R(o.total || 0)}</b></div>`;
        }).join('') || '<p class="mt" style="font-size:13px">No orders from this customer yet.</p>';
        detailHtml = `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
          <b style="font-size:13px">Saved addresses</b>${addrHtml}
          <b style="font-size:13px;display:block;margin-top:10px">Orders (${uOrders.length})</b>${ordHtml}
        </div>`;
      }
      return `<div class="box" style="margin-bottom:10px">
        <div class="oh">
          <div><b>${safeAttr(u.name || 'Customer')}</b> <span class="bg2 ${userIsAdmin ? 'p' : 'b'}">${userIsAdmin ? 'Admin' : 'Customer'}</span><small>${safeAttr(u.email || '')}${u.phone ? ' · ' + safeAttr(u.phone) : ''} · Joined ${fmtDate(u.createdAt)}</small></div>
          <div style="text-align:right"><b>${B.R(uSpend)}</b><small class="mt" style="display:block">${uOrders.length} order${uOrders.length === 1 ? '' : 's'}</small></div>
        </div>
        <div class="ac">
          <button class="sb" data-fb-act="toggle-user" data-id="${safeAttr(uid)}">${isExpanded ? 'Hide details' : 'View orders & addresses'}</button>
        </div>
        ${detailHtml}
      </div>`;
    }).join('') || '<div class="box empty">No matching users found.</div>';

    return `<h2 class="d dh">All customers (${fbAllUsers.length})</h2>
      <div style="margin-bottom:12px"><input class="in" id="fb-admin-user-q" placeholder="Search by name, email, or phone…" value="${safeAttr(fbAdminUserSearch)}"></div>
      ${listHtml}`;
  }

  if (fbAdminTab === 'aor') {
    const statuses = ['All', 'Placed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'];
    const term = fbAdminOrderSearch.trim().toLowerCase();
    const filtered = fbAllOrders.filter((o) => {
      if (fbAdminOrderFilter !== 'All' && o.status !== fbAdminOrderFilter) return false;
      if (!term) return true;
      return [o.id, o.customerName, o.customerEmail, o.customerPhone, o.address].join(' ').toLowerCase().includes(term);
    });
    return `<h2 class="d dh">All orders (${fbAllOrders.length})</h2>
      <div style="margin-bottom:10px"><input class="in" id="fb-admin-order-q" placeholder="Search by order ID, customer, email, or phone…" value="${safeAttr(fbAdminOrderSearch)}"></div>
      <div class="tabs" style="margin-bottom:14px">${statuses.map((s) => `<button type="button" class="chip ${fbAdminOrderFilter === s ? 'on' : ''}" data-fb-order-filter="${s}">${s}</button>`).join('')}</div>
      ${filtered.map((o) => renderOrderCard(o, true)).join('') || '<div class="box empty">No matching orders found.</div>'}`;
  }

  if (fbAdminTab === 'apr') {
    const term = fbAdminProdSearch.trim().toLowerCase();
    const allLive = B.D.filter((p) => p && !p.del);
    const filtered = allLive.filter((p) => !term || [p.n, p.cat, p.coll, p.sku, '#' + p.id].join(' ').toLowerCase().includes(term));
    const catOptions = (B.CATS.length ? B.CATS : ['Oversized Tees', 'Hoodies', 'Regular Tees', 'Polo Tees', 'Sweatshirts', 'Bottoms', 'Caps', 'Accessories'])
      .map((c) => `<option value="${safeAttr(c)}">${safeAttr(c)}</option>`).join('');
    const listHtml = filtered.map((p) => {
      const off = Number(p.m) > 0 && Number(p.p) < Number(p.m) ? Math.round((1 - Number(p.p) / Number(p.m)) * 100) : 0;
      const isHidden = p.visible === false;
      return `<div class="box" style="margin-bottom:10px${isHidden ? ';opacity:.72' : ''}">
        <div class="oh">
          <div>
            <b>${safeAttr(p.n)}</b>
            ${isHidden ? ' <span class="bg2 r">Hidden</span>' : ''}
            ${p.featured ? ' <span class="bg2 p">Featured</span>' : ''}
            ${p.tag ? ` <span class="bg2 a">${safeAttr(p.tag)}</span>` : ''}
            <small>#${p.id} · ${B.R(p.p)} (MRP ${B.R(p.m)}${off ? ` · ${off}% off` : ''}) · ${safeAttr(p.cat)}${p.maxPerOrder > 0 ? ` · Max ${p.maxPerOrder}/order` : ''}</small>
          </div>
          <span class="bg2 ${p.stock <= 0 ? 'r' : p.stock <= Number(fbConfig.lowStockThreshold ?? 10) ? 'a' : 'g'}">Stock ${p.stock}</span>
        </div>
        <div class="ac" style="flex-wrap:wrap;gap:6px">
          <select class="in" style="width:auto;padding:5px 8px;font-size:12px" data-fb-quick-disc="${p.id}" aria-label="Quick discount for ${safeAttr(p.n)}">
            <option value="__skip">Set % off…</option>
            <option value="0">0% (MRP)</option>
            <option value="10">10% off</option>
            <option value="20">20% off</option>
            <option value="30">30% off</option>
            <option value="40">40% off</option>
            <option value="50">50% off</option>
          </select>
          <button class="sb" data-fb-act="p-stock" data-id="${p.id}">+10 stock</button>
          <button class="sb" data-fb-act="p-vis" data-id="${p.id}">${isHidden ? 'Show' : 'Hide'}</button>
          <a class="sb" href="/editor">Full edit ↗</a>
        </div>
      </div>`;
    }).join('') || '<div class="box empty">No matching products found.</div>';

    return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
        <h2 class="d dh" style="margin:0">Products &amp; discounts (${allLive.length})</h2>
        <a class="sb pr" href="/editor">Bulk campaigns &amp; full editor ↗</a>
      </div>
      <form id="fb-quick-add-product" class="box" style="margin-bottom:16px">
        <h3 style="margin-bottom:10px">Quick add new product</h3>
        <div class="fg">
          <div class="w"><label>Product name</label><input class="in" name="n" required maxlength="120" placeholder="e.g. Venom Oversized Tee"></div>
          <div><label>Category</label><select class="in" name="cat" required>${catOptions}</select></div>
          <div><label>Collection</label><input class="in" name="coll" value="Marvel" maxlength="80"></div>
          <div><label>MRP (₹)</label><input class="in" name="m" type="number" min="1" value="1999" required></div>
          <div><label>Discounted price (₹)</label><input class="in" name="p" type="number" min="1" value="1199" required></div>
          <div><label>Stock</label><input class="in" name="stock" type="number" min="0" value="25" required></div>
          <div><label>Max qty / order (0 = off)</label><input class="in" name="maxPerOrder" type="number" min="0" max="100" value="0"></div>
          <div><label>Offer end date</label><input class="in" name="offerUntil" type="date"></div>
          <div><label>Offer ribbon</label><input class="in" name="offerLabel" maxlength="40" placeholder="FLASH SALE"></div>
          <div><label>Badge</label><select class="in" name="tag"><option value="">None</option><option value="New">New</option><option value="Best">Bestseller</option><option value="Sale">Sale</option><option value="Limited">Limited</option><option value="Trending">Trending</option></select></div>
          <div><label>Offer qty limit (0 = off)</label><input class="in" name="offerLimit" type="number" min="0" max="1000" value="0"></div>
        </div>
        <div class="ac" style="margin-top:12px"><button class="sb pr" type="submit">Add product live</button></div>
      </form>
      <div style="margin-bottom:12px"><input class="in" id="fb-admin-prod-q" placeholder="Search products by name, category, collection, or #ID…" value="${safeAttr(fbAdminProdSearch)}"></div>
      ${listHtml}`;
  }

  if (fbAdminTab === 'asg') {
    return `<h2 class="d dh">Quick store settings</h2>
      <p class="mt" style="margin-bottom:12px">Changes apply live to all visitors immediately. Open the <a href="/editor" style="color:var(--gold);text-decoration:underline">Full Admin Editor</a> for promo cards, categories, and bulk campaigns.</p>
      <form id="fb-quick-config-form" class="box">
        <div class="fg">
          <div class="w"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" name="storeOpen" ${fbConfig.storeOpen !== false ? 'checked' : ''}> Store open (accepting orders)</label></div>
          <div class="w"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" name="announcementEnabled" ${fbConfig.announcementEnabled ? 'checked' : ''}> Show top announcement bar</label></div>
          <div class="w"><label>Announcement bar text</label><input class="in" name="announcementText" maxlength="160" value="${safeAttr(fbConfig.announcementText || '')}" placeholder="FLASH SALE: Extra 10% off with VOM10"></div>
          <div><label>Coupon code</label><input class="in" name="couponCode" maxlength="20" value="${safeAttr(fbConfig.couponCode || 'VOM10')}"></div>
          <div><label>Coupon discount (%)</label><input class="in" name="couponPercent" type="number" min="0" max="50" value="${Number(fbConfig.couponPercent ?? 10)}"></div>
          <div><label>Free shipping min (₹)</label><input class="in" name="freeShippingMin" type="number" min="0" value="${Number(fbConfig.freeShippingMin ?? 999)}"></div>
          <div><label>Global max qty / order (0 = off)</label><input class="in" name="globalMaxPerOrder" type="number" min="0" max="50" value="${Number(fbConfig.globalMaxPerOrder ?? 0)}"></div>
          <div><label>Homepage bestsellers count</label><input class="in" name="homepageBestsellerLimit" type="number" min="4" max="24" value="${Number(fbConfig.homepageBestsellerLimit ?? 8)}"></div>
          <div><label>Shipping fee (₹)</label><input class="in" name="shippingFee" type="number" min="0" value="${Number(fbConfig.shippingFee ?? 79)}"></div>
        </div>
        <div class="ac" style="margin-top:12px"><button class="sb pr" type="submit">Save store settings</button></div>
      </form>`;
  }

  return '';
}

window._vomLoginLanding = function loginLanding() {
  if (!fbUser) return renderSignInPanel();
  const displayName = (fbProfile && fbProfile.name) || fbUser.displayName || 'Customer';
  const initials = displayName.split(/\s+/).map((s) => s[0] || '').join('').slice(0, 2).toUpperCase() || 'U';
  const inAdminView = fbIsAdmin && fbLoginMode === 'admin';

  if (inAdminView) {
    const adminNav = [
      ['aov', 'Overview'],
      ['apr', 'Products & discounts'],
      ['aor', `All orders (${fbAllOrders.length})`],
      ['aus', `All customers (${fbAllUsers.length})`],
      ['asg', 'Store settings']
    ];
    return `<div class="wrap pg dash">
      <aside class="box dside">
        <div class="pf">
          <span class="av">${safeAttr(initials)}</span>
          <div><b>${safeAttr(displayName)}</b><small>Admin</small></div>
        </div>
        <div class="dn">
          ${adminNav.map(([k, l]) => `<button class="${fbAdminTab === k ? 'on' : ''}" data-fb-admin-tab="${k}">${l}</button>`).join('')}
          <a href="/editor" class="sb pr" style="text-align:center;margin-top:6px">Full Admin Editor ↗</a>
          <button class="sb" type="button" data-fb-switch-mode="customer" style="margin-top:4px">Switch to Customer View</button>
        </div>
        <button class="sb" id="fb-signout-btn">Sign out</button>
      </aside>
      <section id="fb-dash-content">${renderAdminTabBody()}</section>
    </div>`;
  }

  const navItems = [
    ['ov', 'Overview'],
    ['co', 'My orders'],
    ['cw', 'Liked products'],
    ['cc', 'My cart'],
    ['ca', 'Addresses'],
    ['cs', 'Subscription'],
    ['pf', 'Profile settings']
  ];
  return `<div class="wrap pg dash">
    <aside class="box dside">
      <div class="pf">
        <span class="av">${safeAttr(initials)}</span>
        <div><b>${safeAttr(displayName)}</b><small>Customer</small></div>
      </div>
      <div class="dn">
        ${navItems.map(([k, l]) => `<button class="${fbTab === k ? 'on' : ''}" data-fb-tab="${k}">${l}</button>`).join('')}
        ${fbIsAdmin ? `<button class="sb pr" type="button" data-fb-switch-mode="admin" style="margin-top:6px">Admin Console</button><a href="/editor" class="sb" style="text-align:center;margin-top:4px">Full Editor ↗</a>` : ''}
      </div>
      <button class="sb" id="fb-signout-btn">Sign out</button>
    </aside>
    <section id="fb-dash-content">${renderCustomerTabBody()}</section>
  </div>`;
};

function refreshAccountIfOpen() {
  if ((location.hash || '#home') === '#account') {
    const app = $('#app');
    if (app) app.innerHTML = window._vomLoginLanding();
  }
}

// ---------- Real-Time Checkout Rendering ----------

window._vomReviewOrder = function reviewOrder() {
  if (!B.cart.length) return B.cartPg();
  const T = getEffectiveTotals('upi');
  const defAddr = fbAddresses.find((a) => a.isDefault) || fbAddresses[0] || null;
  const fullName = (defAddr && defAddr.name) || (fbProfile && fbProfile.name) || (fbUser && fbUser.displayName) || '';
  const email = (fbUser && fbUser.email) || '';
  const phone = (defAddr && defAddr.phone) || (fbProfile && fbProfile.phone) || '';
  const line = (defAddr && defAddr.line) || '';
  const city = (defAddr && defAddr.city) || '';
  const pin = (defAddr && defAddr.pin) || '';

  const isStoreClosed = fbConfig.storeOpen === false;
  const closedBanner = isStoreClosed
    ? `<div class="box" style="margin-bottom:18px;border-color:#e5484d"><b>Orders temporarily paused</b><p class="mt" style="margin:4px 0 0">${safeAttr(fbConfig.closedMessage || FB.DEFAULT_CONFIG.closedMessage)}</p></div>`
    : '';
  const signInCallout = !fbUser
    ? `<div class="box" style="margin-bottom:18px">
        <h3 style="margin-bottom:6px">Sign in to complete your order</h3>
        <p class="mt" style="margin-bottom:12px">Your order and live tracking updates are saved directly to your Firebase account.</p>
        <div class="ac" style="flex-wrap:wrap">
          ${googleBtnHtml('fb-checkout-signin', 'Sign in with Google')}
          <a class="btn full" href="#account" style="margin-top:8px"><span>Sign in or register with email</span></a>
        </div>
      </div>`
    : '';

  return `<section class="wrap pg" style="padding-block:40px">
    <h1 class="d" style="font-size:clamp(34px,4.5vw,52px);margin-bottom:20px">Checkout</h1>
    ${closedBanner}
    ${signInCallout}
    <form class="two" id="fb-checkout-form">
      <div class="box">
        <h3 style="margin-bottom:14px">Shipping details</h3>
        <div class="fg">
          <div><label for="co-nm">Full name</label><input class="in" id="co-nm" name="nm" required maxlength="120" value="${safeAttr(fullName)}"></div>
          <div><label for="co-ph">Phone</label><input class="in" id="co-ph" name="ph" required maxlength="20" value="${safeAttr(phone)}"></div>
          <div class="w"><label for="co-em">Email</label><input class="in" id="co-em" name="em" type="email" required maxlength="160" value="${safeAttr(email)}" ${fbUser ? 'readonly' : ''}></div>
          <div class="w"><label for="co-ad">Street address</label><input class="in" id="co-ad" name="ad" required maxlength="250" value="${safeAttr(line)}"></div>
          <div><label for="co-ct">City</label><input class="in" id="co-ct" name="ct" required maxlength="80" value="${safeAttr(city)}"></div>
          <div><label for="co-pin">PIN code</label><input class="in" id="co-pin" name="pin" required pattern="\\d{6}" maxlength="6" value="${safeAttr(pin)}"></div>
        </div>
        <h3 style="margin:20px 0 8px">Payment method</h3>
        <div class="pay">
          <label><input type="radio" name="py" value="upi" checked> UPI (demo instant confirmation)</label>
          <label><input type="radio" name="py" value="card"> Card (demo confirmation)</label>
          <label><input type="radio" name="py" value="cod"> Cash on Delivery (+${B.R(Number(fbConfig.codFee ?? 49))})</label>
        </div>
        <p class="mt" style="font-size:13px">No real money is charged. Orders, inventory deductions, and live status updates save directly to Firebase.</p>
        <p class="er" id="fb-order-err" role="alert"></p>
      </div>
      <div class="box">
        <h3 style="margin-bottom:12px">Order summary</h3>
        ${B.cart.map((i) => {
          const p = B.D.find((x) => x && Number(x.id) === Number(i.id));
          if (!p) return '';
          return `<div class="row"><span>${safeAttr(p.n)} · ${safeAttr(i.size)} × ${i.qty}</span><b>${B.R(p.p * i.qty)}</b></div>`;
        }).join('')}
        <div class="row"><span>Subtotal</span><span>${B.R(T.sub)}</span></div>
        ${T.d ? `<div class="row"><span>Discount (${safeAttr(T.code)})</span><span>−${B.R(T.d)}</span></div>` : ''}
        <div class="row"><span>Shipping</span><span>${T.sh ? B.R(T.sh) : 'Free'}</span></div>
        <div class="row" id="fb-cod-row" hidden><span>COD fee</span><span>${B.R(Number(fbConfig.codFee ?? 49))}</span></div>
        <div class="row tot"><span>Total</span><b id="fb-co-total">${B.R(T.t)}</b></div>
        <button class="btn full" type="submit" id="fb-place-order" style="margin-top:16px" ${fbUser && !isStoreClosed ? '' : 'disabled'}><span>${isStoreClosed ? 'Orders temporarily paused' : fbUser ? 'Place order' : 'Sign in above to order'}</span></button>
        <a class="btn o full" href="#cart" style="margin-top:10px"><span>Back to cart</span></a>
      </div>
    </form>
  </section>`;
};

// Re-render immediately if the user landed straight on #account or #checkout.
if (['#account', '#checkout'].includes(location.hash)) {
  B.route();
}

// ---------- Sync Local Cart / Wishlist Mutations to Firestore ----------

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (!b || !fbUser) return;
  const a = b.dataset.a;
  if (a === 'wish') {
    const pid = Number(b.dataset.id);
    setTimeout(() => {
      const active = B.wish.includes(pid);
      FB.setWishlistItem(fbUser.uid, pid, active).catch((err) => B.toast(FB.parseFriendlyError(err)));
    }, 0);
  } else if (a === 'add' || a === 'buy') {
    const pid = Number(b.dataset.id);
    const size = B.sel.size;
    setTimeout(() => {
      const item = B.cart.find((i) => Number(i.id) === pid && i.size === size);
      if (item) {
        FB.saveCartItem(fbUser.uid, pid, item.size, item.qty).catch((err) => B.toast(FB.parseFriendlyError(err)));
      }
    }, 0);
  } else if (a === 'cq') {
    const idx = Number(b.dataset.k);
    const snapshotItem = B.cart[idx];
    if (!snapshotItem) return;
    setTimeout(() => {
      const updated = B.cart.find((i) => Number(i.id) === Number(snapshotItem.id) && i.size === snapshotItem.size);
      if (updated) {
        FB.saveCartItem(fbUser.uid, updated.id, updated.size, updated.qty).catch((err) => B.toast(FB.parseFriendlyError(err)));
      }
    }, 0);
  } else if (a === 'rm') {
    const idx = Number(b.dataset.k);
    const item = B.cart[idx];
    if (item) {
      FB.removeCartItem(fbUser.uid, item.id, item.size).catch((err) => B.toast(FB.parseFriendlyError(err)));
    }
  }
}, true);

// ---------- Dashboard, Auth & Checkout Event Handlers ----------

document.addEventListener('click', async (e) => {
  const portalBtn = e.target.closest('[data-fb-portal]');
  if (portalBtn) {
    fbAuthPortal = portalBtn.dataset.fbPortal;
    fbAdminDeniedMsg = '';
    refreshAccountIfOpen();
    return;
  }

  const cmodeBtn = e.target.closest('[data-fb-cmode]');
  if (cmodeBtn) {
    fbCustAuthMode = cmodeBtn.dataset.fbCmode;
    refreshAccountIfOpen();
    return;
  }

  const switchBtn = e.target.closest('[data-fb-switch-mode]');
  if (switchBtn) {
    const next = switchBtn.dataset.fbSwitchMode;
    if (next === 'admin' && !fbIsAdmin) return;
    setLoginMode(next);
    fbAdminDeniedMsg = '';
    ensureAdminSubsIfActive();
    refreshAccountIfOpen();
    return;
  }

  const signInBtn = e.target.closest('#fb-google-signin') || e.target.closest('#fb-admin-google-signin') || e.target.closest('#fb-checkout-signin');
  if (signInBtn) {
    if (signInBtn.disabled) return;
    const isAdminAttempt = signInBtn.id === 'fb-admin-google-signin';
    setLoginMode(isAdminAttempt ? 'admin' : 'customer');
    fbAdminDeniedMsg = '';
    const errEl = $('#fb-auth-err') || $('#fb-order-err');
    if (errEl) errEl.textContent = '';
    signInBtn.disabled = true;
    try {
      const user = await FB.signInWithGoogle();
      if (isAdminAttempt && !(await FB.checkIsAdmin(user))) {
        setLoginMode('customer');
        fbAdminDeniedMsg = 'This account does not have admin access. Showing your Customer account instead.';
      }
      B.toast(isAdminAttempt && !fbAdminDeniedMsg ? 'Signed in as Admin' : 'Signed in with Google');
    } catch (err) {
      if (errEl) errEl.textContent = FB.parseFriendlyError(err);
      else B.toast(FB.parseFriendlyError(err));
    } finally {
      if (signInBtn.isConnected) signInBtn.disabled = false;
    }
    return;
  }

  if (e.target.closest('#fb-forgot-pw')) {
    const emailEl = $('#fb-log-em');
    const errEl = $('#fb-auth-err');
    try {
      await FB.sendResetPasswordEmail(emailEl?.value || '');
      if (errEl) errEl.textContent = '';
      B.toast('Password reset link sent to your email.');
    } catch (err) {
      if (errEl) errEl.textContent = FB.parseFriendlyError(err);
    }
    return;
  }

  if (e.target.closest('#fb-resend-verify')) {
    const btn = e.target.closest('#fb-resend-verify');
    btn.disabled = true;
    try {
      await FB.resendVerificationEmail();
      B.toast('Verification email sent. Please check your inbox.');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    } finally {
      if (btn.isConnected) btn.disabled = false;
    }
    return;
  }

  if (e.target.closest('#fb-signout-btn')) {
    clearUserSubs();
    clearAdminSubs();
    setLoginMode('customer');
    fbAdminDeniedMsg = '';
    await FB.logOut();
    B.toast('Signed out');
    refreshAccountIfOpen();
    return;
  }

  if (e.target.closest('#fb-seed-catalog')) {
    const btn = e.target.closest('#fb-seed-catalog');
    btn.disabled = true;
    try {
      const [pr, cr] = await Promise.all([fetch('/catalog.json'), fetch('/categories.json')]);
      const [prods, cats] = await Promise.all([pr.json(), cr.json()]);
      const res = await FB.seedInitialCatalog(prods, cats);
      B.toast(`Seeded ${res.products} products to Firebase`);
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
      btn.disabled = false;
    }
    return;
  }

  const tabBtn = e.target.closest('[data-fb-tab]');
  if (tabBtn) {
    fbTab = tabBtn.dataset.fbTab;
    fbEditingAddr = null;
    refreshAccountIfOpen();
    return;
  }

  const aTabBtn = e.target.closest('[data-fb-admin-tab]');
  if (aTabBtn && fbIsAdmin) {
    fbAdminTab = aTabBtn.dataset.fbAdminTab;
    refreshAccountIfOpen();
    return;
  }

  const filterBtn = e.target.closest('[data-fb-order-filter]');
  if (filterBtn && fbIsAdmin) {
    fbAdminOrderFilter = filterBtn.dataset.fbOrderFilter;
    refreshAccountIfOpen();
    return;
  }

  const actBtn = e.target.closest('[data-fb-act]');
  if (!actBtn) return;
  const act = actBtn.dataset.fbAct;

  if (act === 'toggle-user' && fbIsAdmin) {
    const uid = actBtn.dataset.id;
    if (fbExpandedUid === uid) {
      fbExpandedUid = null;
      fbExpandedAddrs = [];
      refreshAccountIfOpen();
      return;
    }
    fbExpandedUid = uid;
    fbExpandedAddrs = [];
    fbExpandedLoading = true;
    refreshAccountIfOpen();
    try {
      fbExpandedAddrs = await FB.getUserAddressesOnce(uid);
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    } finally {
      fbExpandedLoading = false;
      if (fbExpandedUid === uid) refreshAccountIfOpen();
    }
  } else if (act === 'cancel-order') {
    try {
      await FB.updateOrderStatus(actBtn.dataset.id, 'Cancelled');
      B.toast('Order cancelled');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  } else if (act === 'reorder') {
    const ord = fbOrders.find((o) => o.id === actBtn.dataset.id);
    if (!ord) return;
    for (const item of ord.items || []) {
      const p = B.D.find((x) => x && Number(x.id) === Number(item.id));
      if (p && !p.del && p.stock > 0) {
        const cur = B.cart.find((c) => Number(c.id) === Number(item.id) && c.size === item.size);
        const qty = cur ? Math.min(p.stock, cur.qty + item.qty) : Math.min(p.stock, item.qty);
        if (fbUser) await FB.saveCartItem(fbUser.uid, item.id, item.size, qty).catch(() => {});
        else if (cur) cur.qty = qty;
        else B.cart.push({ id: Number(item.id), size: item.size, qty });
      }
    }
    B.badge();
    B.toast('Available items added to cart');
    location.hash = '#cart';
  } else if (act === 'new-addr') {
    fbEditingAddr = { label: 'Home' };
    refreshAccountIfOpen();
  } else if (act === 'edit-addr') {
    fbEditingAddr = fbAddresses.find((a) => a.id === actBtn.dataset.id) || null;
    refreshAccountIfOpen();
  } else if (act === 'cancel-addr') {
    fbEditingAddr = null;
    refreshAccountIfOpen();
  } else if (act === 'def-addr') {
    try {
      await FB.setDefaultAddress(fbUser.uid, actBtn.dataset.id, fbAddresses);
      B.toast('Default address updated');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  } else if (act === 'del-addr') {
    try {
      await FB.deleteAddress(fbUser.uid, actBtn.dataset.id);
      B.toast('Address deleted');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  } else if (act === 'p-stock' && fbIsAdmin) {
    const pid = Number(actBtn.dataset.id);
    const p = B.D.find((x) => x && Number(x.id) === pid);
    if (!p) return;
    try {
      await FB.restockProduct(pid, 10, p.n);
      B.toast(`Added +10 stock to ${p.n}`);
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  } else if (act === 'p-vis' && fbIsAdmin) {
    const pid = Number(actBtn.dataset.id);
    const p = B.D.find((x) => x && Number(x.id) === pid);
    if (!p) return;
    const nextVis = p.visible === false;
    try {
      await FB.quickUpdateProduct(pid, { visible: nextVis }, `${p.n} -> ${nextVis ? 'Visible' : 'Hidden'}`);
      B.toast(`${p.n} is now ${nextVis ? 'live' : 'hidden'}`);
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  } else if (act === 'set-plan') {
    try {
      await FB.savePreferences(fbUser.uid, { ...fbPrefs, plan: actBtn.dataset.plan });
      B.toast('Subscription updated');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'fb-admin-user-q') {
    fbAdminUserSearch = e.target.value;
    const pos = e.target.selectionStart;
    refreshAccountIfOpen();
    const inp = $('#fb-admin-user-q');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  } else if (e.target.id === 'fb-admin-order-q') {
    fbAdminOrderSearch = e.target.value;
    const pos = e.target.selectionStart;
    refreshAccountIfOpen();
    const inp = $('#fb-admin-order-q');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  } else if (e.target.id === 'fb-admin-prod-q') {
    fbAdminProdSearch = e.target.value;
    const pos = e.target.selectionStart;
    refreshAccountIfOpen();
    const inp = $('#fb-admin-prod-q');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.name === 'py' && $('#fb-checkout-form')) {
    const method = e.target.value;
    const T = getEffectiveTotals(method);
    const codRow = $('#fb-cod-row');
    if (codRow) codRow.hidden = method !== 'cod';
    const totEl = $('#fb-co-total');
    if (totEl) totEl.textContent = B.R(T.t);
  }
  const quickDiscId = e.target.dataset?.fbQuickDisc;
  if (quickDiscId && fbIsAdmin && e.target.value !== '__skip') {
    const pid = Number(quickDiscId);
    const pct = Number(e.target.value);
    const p = B.D.find((x) => x && Number(x.id) === pid);
    if (p) {
      const nextP = Math.max(1, Math.round(Number(p.m) * (1 - pct / 100)));
      try {
        await FB.quickUpdateProduct(pid, { p: nextP }, `${p.n} discount -> ${pct}%`);
        B.toast(`${p.n}: ${pct}% off (${B.R(nextP)})`);
      } catch (err) {
        B.toast(FB.parseFriendlyError(err));
      }
    }
    e.target.value = '__skip';
  }
  const orderId = e.target.dataset?.fbAdminOrderStatus;
  if (orderId && fbIsAdmin) {
    try {
      await FB.updateOrderStatus(orderId, e.target.value);
      B.toast(`Order ${orderId} updated to ${e.target.value}`);
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  }
  const prefKey = e.target.dataset?.fbPref;
  if (prefKey && fbUser) {
    try {
      await FB.savePreferences(fbUser.uid, { ...fbPrefs, [prefKey]: e.target.checked });
      B.toast('Preferences saved');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target;

  if (form.id === 'fb-cust-register-form') {
    e.preventDefault();
    const errEl = $('#fb-auth-err');
    const btn = $('#fb-reg-submit');
    if (errEl) errEl.textContent = '';
    const v = Object.fromEntries(new FormData(form));
    setLoginMode('customer');
    fbAdminDeniedMsg = '';
    btn.disabled = true;
    try {
      await FB.registerWithEmail(v);
      B.toast('Account created! Please check your email to verify.');
    } catch (err) {
      if (errEl) errEl.textContent = FB.parseFriendlyError(err);
      btn.disabled = false;
    }
    return;
  }

  if (form.id === 'fb-cust-login-form') {
    e.preventDefault();
    const errEl = $('#fb-auth-err');
    const btn = $('#fb-log-submit');
    if (errEl) errEl.textContent = '';
    const v = Object.fromEntries(new FormData(form));
    setLoginMode('customer');
    fbAdminDeniedMsg = '';
    btn.disabled = true;
    try {
      await FB.signInWithEmail(v);
      B.toast('Signed in');
    } catch (err) {
      if (errEl) errEl.textContent = FB.parseFriendlyError(err);
      btn.disabled = false;
    }
    return;
  }

  if (form.id === 'fb-admin-login-form') {
    e.preventDefault();
    const errEl = $('#fb-auth-err');
    const btn = $('#fb-adm-submit');
    if (errEl) errEl.textContent = '';
    const v = Object.fromEntries(new FormData(form));
    setLoginMode('admin');
    fbAdminDeniedMsg = '';
    btn.disabled = true;
    try {
      const user = await FB.signInWithEmail(v);
      const ok = await FB.checkIsAdmin(user);
      if (!ok) {
        setLoginMode('customer');
        fbAdminDeniedMsg = user.emailVerified
          ? 'This account does not have admin access. Showing your Customer account instead.'
          : 'Admin login requires a verified email address. Please verify your email or use Google Admin Sign-In.';
      } else {
        B.toast('Signed in as Admin');
      }
    } catch (err) {
      if (errEl) errEl.textContent = FB.parseFriendlyError(err);
      btn.disabled = false;
    }
    return;
  }

  if (form.id === 'fb-quick-add-product' && fbIsAdmin) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      const id = await FB.saveProductDoc({ ...data, visible: true, featured: false, sizes: FB.DEFAULT_SIZES }, null);
      form.reset();
      B.toast(`Added product #${id} live!`);
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
    return;
  }

  if (form.id === 'fb-quick-config-form' && fbIsAdmin) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      await FB.saveStoreConfig({
        ...fbConfig,
        ...data,
        storeOpen: form.elements.storeOpen.checked,
        announcementEnabled: form.elements.announcementEnabled.checked,
        seeded: B.D.some((p) => p && !p.del)
      });
      B.toast('Store settings saved live!');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
    return;
  }

  if (form.id === 'fb-profile-form' && fbUser) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      await FB.updateUserProfile(fbUser.uid, data);
      B.toast('Profile updated in Firebase');
    } catch (err) {
      const el = $('#fb-pf-err');
      if (el) el.textContent = FB.parseFriendlyError(err);
    }
    return;
  }

  if (form.id === 'fb-addr-form' && fbUser) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      await FB.saveAddress(fbUser.uid, { ...data, id: fbEditingAddr?.id, isDefault: fbEditingAddr?.isDefault }, fbAddresses);
      fbEditingAddr = null;
      B.toast('Address saved');
      refreshAccountIfOpen();
    } catch (err) {
      const el = $('#fb-addr-err');
      if (el) el.textContent = FB.parseFriendlyError(err);
    }
    return;
  }

  if (form.id === 'fb-checkout-form') {
    e.preventDefault();
    const errEl = $('#fb-order-err');
    const btn = $('#fb-place-order');
    if (errEl) errEl.textContent = '';
    if (!fbUser) {
      if (errEl) errEl.textContent = 'Please sign in to place your order.';
      return;
    }
    const v = Object.fromEntries(new FormData(form));
    btn.disabled = true;
    try {
      const order = await FB.placeOrderAtomic({
        user: fbUser,
        items: B.cart,
        liveProducts: B.D.filter(Boolean),
        customerName: v.nm,
        customerEmail: v.em,
        customerPhone: v.ph,
        address: [v.ad, v.ct, v.pin].filter(Boolean).join(', '),
        paymentMethod: v.py,
        couponCode: B.coupon > 0 ? String(fbConfig.couponCode || 'VOM10') : '',
        config: fbConfig
      });
      B.cart = [];
      B.coupon = 0;
      B.badge();
      const app = $('#app');
      app.innerHTML = `<div class="wrap pg"><div class="box ps">
        <div class="art"><div class="rp"><b></b><b></b></div><svg class="ck" viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M14 27l8 8 16-17"/></svg></div>
        <h2 class="d">Order confirmed</h2>
        <p style="margin:6px 0 4px">Order <b>${safeAttr(order.id)}</b> saved to Firebase.</p>
        <p style="color:var(--mute)">Total ${B.R(order.total)} · ${safeAttr(order.paymentMethod.toUpperCase())}</p>
        <div class="ac" style="justify-content:center;margin-top:18px">
          <a class="btn" href="#account"><span>Track order</span></a>
          <a class="btn o" href="#shop"><span>Continue shopping</span></a>
        </div>
      </div></div>`;
      scrollTo(0, 0);
      setLoginMode('customer');
      fbTab = 'co';
    } catch (err) {
      if (errEl) errEl.textContent = FB.parseFriendlyError(err);
      btn.disabled = false;
    }
    return;
  }

  if (form.id === 'ms') {
    e.preventDefault();
    e.stopImmediatePropagation();
    const inputs = form.querySelectorAll('input, textarea');
    const name = (inputs[0] && inputs[0].value) || '';
    const email = (inputs[1] && inputs[1].value) || '';
    const message = (inputs[2] && inputs[2].value) || '';
    try {
      await FB.submitContactMessage({ name, email, message });
      form.reset();
      B.toast('Message sent and saved to Firebase!');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
  }
}, true);

// ---------- Live Search Panel (Reads Real-Time Synced Catalog) ----------

(() => {
  const hd = document.querySelector('.hd');
  const q = document.querySelector('#q');
  if (!hd || !q) return;
  const panel = document.createElement('div');
  panel.id = 'live-results';
  panel.setAttribute('aria-label', 'Search results');
  hd.appendChild(panel);
  const close = () => panel.classList.remove('open');

  q.addEventListener('input', () => {
    const term = q.value.trim().toLowerCase();
    if (!term) { close(); return; }
    const words = term.split(/\s+/).filter(Boolean);
    const matches = B.D.filter((p) => p && !p.del && words.every((w) => [p.n, p.cat, p.coll, p.tag].join(' ').toLowerCase().includes(w)));
    panel.replaceChildren();
    if (!matches.length) panel.textContent = 'No matching products';
    matches.slice(0, 8).forEach((p) => {
      const a = document.createElement('a');
      a.href = '#product-' + p.id;
      if (p.img && p.img.length && B.IM[p.img[0]]) {
        const img = document.createElement('img');
        img.src = B.IM[p.img[0]];
        img.alt = '';
        a.append(img);
      }
      const t = document.createElement('span');
      t.textContent = p.n;
      const sub = document.createElement('small');
      sub.textContent = `${p.coll} · ${B.R(p.p)}`;
      t.append(sub);
      a.append(t);
      a.onclick = () => {
        close();
        document.querySelector('#search-toggle')?.click();
      };
      panel.append(a);
    });
    panel.classList.add('open');
  });

  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Enter') close();
    if (e.key === 'ArrowDown' && panel.classList.contains('open')) {
      e.preventDefault();
      panel.querySelector('a')?.focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!panel.contains(e.target) && !q.closest('.srch').contains(e.target)) close();
  });
})();

// ---------- Boot Real-Time Firebase Listeners ----------

catalogUnsubs.push(
  FB.subscribeCategories(applyRemoteCategories, (err) => console.warn('Categories sync:', err)),
  FB.subscribeProducts(applyRemoteCatalog, (err) => console.warn('Products sync:', err)),
  FB.subscribeConfig((cfg) => { fbConfig = cfg; applyStoreConfigToDOM(cfg); }, (err) => console.warn('Config sync:', err))
);

FB.onAuth(async (user) => {
  clearUserSubs();
  clearAdminSubs();
  fbUser = user;
  fbProfile = null;
  fbIsAdmin = false;
  fbOrders = [];
  fbAddresses = [];

  if (!user) {
    refreshAccountIfOpen();
    if ((location.hash || '#home') === '#checkout') B.route();
    return;
  }

  fbIsAdmin = await FB.checkIsAdmin(user);
  if (!fbIsAdmin && fbLoginMode === 'admin') {
    setLoginMode('customer');
  }

  await FB.ensureUserProfile(user).catch((err) => console.warn(err));
  if (B.cart.length || B.wish.length) {
    await FB.mergeLocalCartAndWish(user.uid, B.cart, B.wish).catch(() => {});
  }
  userUnsubs.push(
    FB.subscribeUserProfile(user.uid, (prof) => { fbProfile = prof; refreshAccountIfOpen(); }),
    FB.subscribeUserCart(user.uid, (items) => {
      syncingFromRemote = true;
      B.cart.splice(0, B.cart.length, ...items.map((i) => ({ id: i.id, size: i.size, qty: i.qty })));
      B.badge();
      syncingFromRemote = false;
      if (['#cart', '#account'].includes(location.hash)) B.route();
    }),
    FB.subscribeUserWishlist(user.uid, (ids) => {
      syncingFromRemote = true;
      B.wish.splice(0, B.wish.length, ...ids);
      B.badge();
      syncingFromRemote = false;
      if (['#wishlist', '#account'].includes(location.hash)) B.route();
    }),
    FB.subscribeUserAddresses(user.uid, (list) => {
      fbAddresses = list;
      if (location.hash === '#account' && fbTab === 'ca') refreshAccountIfOpen();
    }),
    FB.subscribeUserPrefs(user.uid, (prefs) => {
      fbPrefs = prefs;
      if (location.hash === '#account' && fbTab === 'cs') refreshAccountIfOpen();
    }),
    // Customer tab always displays ONLY the signed-in user's own orders.
    FB.subscribeOrders(user.uid, false, (orders) => {
      fbOrders = orders;
      if (location.hash === '#account' && fbLoginMode !== 'admin') refreshAccountIfOpen();
    })
  );

  ensureAdminSubsIfActive();
  refreshAccountIfOpen();
  if ((location.hash || '#home') === '#checkout') B.route();
});
