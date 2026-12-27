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
let userUnsubs = [];
let catalogUnsubs = [];
let syncingFromRemote = false;

const $ = (s) => document.querySelector(s);
const fmtDate = (ts) => {
  if (!ts) return 'Just now';
  const d = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const safeAttr = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function clearUserSubs() {
  userUnsubs.forEach((fn) => fn && fn());
  userUnsubs = [];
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

// ---------- Account / Dashboard Rendering ----------

function googleBtnHtml(id, label = 'Continue with Google') {
  return `<button type="button" class="btn full" id="${id}" style="gap:10px"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#111" d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"/></svg><span>${label}</span></button>`;
}

function renderSignInPanel() {
  return `<section class="wrap pg"><div class="box login-panel">
    <p class="mt" style="letter-spacing:.25em">VAULT OF MEN</p>
    <h1 class="d" style="font-size:44px;margin:8px 0 12px">Sign in</h1>
    <p class="login-note" style="margin-bottom:20px">Sign in with Google to sync your cart, wishlist, saved addresses, and live order tracking across devices.</p>
    ${googleBtnHtml('fb-google-signin')}
    <p class="er" id="fb-auth-err" role="alert" style="margin-top:10px"></p>
  </div></section>`;
}

function renderOrderCard(o) {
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
  const canCancel = ['Placed', 'Packed'].includes(o.status);
  return `<div class="box" style="margin-bottom:14px">
    <div class="oh">
      <div><b>${safeAttr(o.id)}</b><small>${fmtDate(o.createdAt)} · ${safeAttr(String(o.paymentMethod || '').toUpperCase())}</small></div>
      <span class="bg2 ${sc}">${safeAttr(o.status)}</span>
      <b>${B.R(o.total || 0)}</b>
    </div>
    ${stepper}
    <div class="oi">${itemsHtml}</div>
    <p class="mt" style="font-size:13px;margin:8px 0 0">Ship to: ${safeAttr(o.address || '')}</p>
    <div class="ac">
      <button class="sb" data-fb-act="reorder" data-id="${safeAttr(o.id)}">Reorder</button>
      ${canCancel ? `<button class="sb dg" data-fb-act="cancel-order" data-id="${safeAttr(o.id)}">Cancel order</button>` : ''}
    </div>
  </div>`;
}

function renderTabBody() {
  const displayName = (fbProfile && fbProfile.name) || fbUser.displayName || 'Customer';
  const phone = (fbProfile && fbProfile.phone) || '';
  const activeOrders = fbOrders.filter((o) => o.status !== 'Cancelled');
  const spent = activeOrders.reduce((s, o) => s + Number(o.total || 0), 0);

  if (fbTab === 'ov') {
    const seedCard = fbIsAdmin
      ? `<div class="box" style="margin-bottom:14px">
          <div class="oh"><div><b>Admin Store Console</b><small>${fbProductsCount} products synced to Firebase</small></div>
          <div class="ac" style="margin:0">${fbProductsCount === 0 ? '<button class="btn" id="fb-seed-catalog"><span>Seed Catalog</span></button>' : ''}<a class="btn o" href="/editor"><span>Open Editor</span></a></div></div>
        </div>`
      : '';
    return `<h2 class="d dh">Welcome, ${safeAttr(displayName.split(' ')[0])}</h2>
      <p class="mt">${fbIsAdmin ? 'Verified Admin' : 'Verified Customer'} · Real-time Firebase sync active</p>
      <div class="kp">
        <div class="box"><small>Orders</small><b>${fbOrders.length}</b></div>
        <div class="box"><small>Total spent</small><b>${B.R(spent)}</b></div>
        <div class="box"><small>Liked products</small><b>${B.wish.length}</b></div>
        <div class="box"><small>Items in cart</small><b>${B.cart.reduce((a, i) => a + i.qty, 0)}</b></div>
      </div>
      ${seedCard}
      <div class="box"><h3>Recent orders</h3>${fbOrders.slice(0, 3).map((o) => {
        const sc = { Placed: 'b', Packed: 'p', Shipped: 'a', Delivered: 'g', Cancelled: 'r' }[o.status] || 'b';
        return `<div class="al"><div style="flex:1"><b>${safeAttr(o.id)}</b><small class="mt" style="display:block">${fmtDate(o.createdAt)}</small></div><span class="bg2 ${sc}">${safeAttr(o.status)}</span><b>${B.R(o.total || 0)}</b></div>`;
      }).join('') || '<p class="mt">No orders yet. Start shopping to place your first real-time order.</p>'}</div>`;
  }

  if (fbTab === 'co') {
    return `<h2 class="d dh">My orders</h2>${fbOrders.map(renderOrderCard).join('') || '<div class="box empty">No orders placed yet.<br><br><a class="btn" href="#shop"><span>Browse catalog</span></a></div>'}`;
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
          <div class="w"><label>Google Email</label><input class="in" value="${safeAttr(fbUser.email || '')}" readonly></div>
        </div>
        <p class="er" id="fb-pf-err" role="alert"></p>
        <div class="ac"><button class="sb pr" type="submit">Save profile</button></div>
      </form>`;
  }

  return '';
}

window._vomLoginLanding = function loginLanding() {
  if (!fbUser) return renderSignInPanel();
  const displayName = (fbProfile && fbProfile.name) || fbUser.displayName || 'Customer';
  const initials = displayName.split(/\s+/).map((s) => s[0] || '').join('').slice(0, 2).toUpperCase() || 'U';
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
        <div><b>${safeAttr(displayName)}</b><small>${fbIsAdmin ? 'Admin' : 'Customer'}</small></div>
      </div>
      <div class="dn">
        ${navItems.map(([k, l]) => `<button class="${fbTab === k ? 'on' : ''}" data-fb-tab="${k}">${l}</button>`).join('')}
        ${fbIsAdmin ? '<a href="/editor" class="sb" style="text-align:center;margin-top:6px">Admin Editor ↗</a>' : ''}
      </div>
      <button class="sb" id="fb-signout-btn">Sign out</button>
    </aside>
    <section id="fb-dash-content">${renderTabBody()}</section>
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

  const signInCallout = !fbUser
    ? `<div class="box" style="margin-bottom:18px">
        <h3 style="margin-bottom:6px">Sign in to complete your order</h3>
        <p class="mt" style="margin-bottom:12px">Your order and live tracking updates are saved directly to your Firebase account.</p>
        ${googleBtnHtml('fb-checkout-signin', 'Sign in with Google')}
      </div>`
    : '';

  return `<section class="wrap pg" style="padding-block:40px">
    <h1 class="d" style="font-size:clamp(34px,4.5vw,52px);margin-bottom:20px">Checkout</h1>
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
        <button class="btn full" type="submit" id="fb-place-order" style="margin-top:16px" ${fbUser ? '' : 'disabled'}><span>${fbUser ? 'Place order' : 'Sign in above to order'}</span></button>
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
  if (!b || !fbUser || !fbUser.emailVerified) return;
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
  if (e.target.closest('#fb-google-signin') || e.target.closest('#fb-checkout-signin')) {
    const errEl = $('#fb-auth-err') || $('#fb-order-err');
    try {
      await FB.signInWithGoogle();
      B.toast('Signed in with Google');
    } catch (err) {
      if (errEl) errEl.textContent = FB.parseFriendlyError(err);
      else B.toast(FB.parseFriendlyError(err));
    }
    return;
  }

  if (e.target.closest('#fb-signout-btn')) {
    clearUserSubs();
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

  const actBtn = e.target.closest('[data-fb-act]');
  if (!actBtn) return;
  const act = actBtn.dataset.fbAct;

  if (act === 'cancel-order') {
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
  } else if (act === 'set-plan') {
    try {
      await FB.savePreferences(fbUser.uid, { ...fbPrefs, plan: actBtn.dataset.plan });
      B.toast('Subscription updated');
    } catch (err) {
      B.toast(FB.parseFriendlyError(err));
    }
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
      if (errEl) errEl.textContent = 'Please sign in with Google to place your order.';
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
  FB.subscribeConfig((cfg) => { fbConfig = cfg; }, (err) => console.warn('Config sync:', err))
);

FB.onAuth(async (user) => {
  clearUserSubs();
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
  if (user.emailVerified) {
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
      FB.subscribeOrders(user.uid, fbIsAdmin, (orders) => {
        fbOrders = orders;
        if (location.hash === '#account') refreshAccountIfOpen();
      })
    );
  }

  refreshAccountIfOpen();
  if ((location.hash || '#home') === '#checkout') B.route();
});
