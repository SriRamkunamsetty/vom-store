import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  sendEmailVerification
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  limit,
  orderBy,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

export const BOOTSTRAP_ADMIN_EMAIL = 'mohansriramkunamsetty@gmail.com';

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
});

export const ALLOWED_TAGS = Object.freeze(['', 'New', 'Best', 'Sale', 'Limited', 'Trending']);
export const ALL_SIZE_OPTIONS = Object.freeze(['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL', 'Free']);
export const DEFAULT_SIZES = Object.freeze(['S', 'M', 'L', 'XL', 'XXL', '3XL', '5XL']);

export const DEFAULT_CONFIG = Object.freeze({
  lowStockThreshold: 10,
  seeded: false,
  couponCode: 'VOM10',
  couponPercent: 10,
  freeShippingMin: 999,
  shippingFee: 79,
  codFee: 49,
  announcementEnabled: false,
  announcementText: '',
  storeOpen: true,
  closedMessage: 'We are currently updating the store. Orders will resume shortly.',
  globalMaxPerOrder: 0,
  homepageBestsellerLimit: 8,
  promoLeftTitle: 'Flat 40% off on Marvel tees',
  promoLeftSub: 'Use code VOM10 for 10% more at checkout.',
  promoRightTitle: 'New arrivals every Friday',
  promoRightSub: 'Hoodies, sweatshirts and fresh drops.',
  showInstagramBanner: true,
  instagramUrl: 'https://www.instagram.com/vom_vault_of_men?fqnt=eHB6MGJ2bzdzOXRy',
  supportEmail: '',
  supportPhone: '',
  returnsPolicy: '7-day easy returns, unworn with tags.'
});

export function getEffectivePrice(prod, today = new Date().toISOString().slice(0, 10)) {
  if (!prod) return 0;
  return prod.offerUntil && prod.offerUntil < today ? Number(prod.m) : Number(prod.p);
}

export function getEffectiveMaxQty(prod, config = DEFAULT_CONFIG, today = new Date().toISOString().slice(0, 10)) {
  if (!prod) return 0;
  const stock = Math.max(0, Math.floor(Number(prod.stock ?? 0)));
  let cap = stock;
  const pMax = Math.floor(Number(prod.maxPerOrder || 0));
  if (pMax > 0) cap = Math.min(cap, pMax);
  const gMax = Math.floor(Number(config?.globalMaxPerOrder || 0));
  if (gMax > 0) cap = Math.min(cap, gMax);
  const effPrice = getEffectivePrice(prod, today);
  const oLimit = Math.floor(Number(prod.offerLimit || 0));
  if (oLimit > 0 && effPrice < Number(prod.m)) cap = Math.min(cap, oLimit);
  return Math.max(0, cap);
}

function sanitizeSizes(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const s of raw) {
    const clean = clampStr(s, 8);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= 10) break;
  }
  return out;
}

function sanitizeHexColor(val, fallback) {
  const s = clampStr(val, 20);
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  return fallback;
}

let appInstance = null;
let dbInstance = null;
let authInstance = null;
let googleProvider = null;
let initPromise = null;
let activeSignInPromise = null;
let firebaseConfig = null;
const profileInFlight = new Map();

function sanitizeId(raw, fallback = 'id') {
  const cleaned = String(raw ?? '').replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 128);
  return cleaned || fallback;
}

function clampStr(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

export function cartKeyFor(productId, size) {
  const cleanSize = String(size || 'L').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8) || 'L';
  return `p${Number(productId)}_${cleanSize}`;
}

export function slugifyCategory(name) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || `cat-${Date.now()}`;
}

export function makeOrderId() {
  const rand = Math.random().toString(36).replace(/[^a-z0-9]/g, '').slice(0, 6).toUpperCase();
  return `VOM-${Date.now()}-${rand}`;
}

export function handleFirestoreError(error, operationType, path) {
  const user = authInstance?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path: path ?? null,
    authInfo: {
      userId: user?.uid ?? null,
      email: user?.email ?? null,
      emailVerified: user?.emailVerified ?? null,
      isAnonymous: user?.isAnonymous ?? null,
      tenantId: user?.tenantId ?? null,
      providerInfo: user?.providerData?.map((p) => ({
        providerId: p.providerId ?? null,
        email: p.email ?? null
      })) ?? []
    }
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function parseFriendlyError(error) {
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.error) {
      if (/permission/i.test(parsed.error)) {
        return 'Permission denied by Firestore security rules. Please verify your Google sign-in.';
      }
      if (/quota/i.test(parsed.error)) {
        return 'Firestore free-tier quota exceeded. Quota resets daily at midnight Pacific.';
      }
      return parsed.error;
    }
  } catch {}
  if (/popup-closed-by-user/i.test(raw)) return 'Sign-in popup was closed before completing.';
  if (/cancelled-popup-request/i.test(raw)) return 'A sign-in popup is already open. Please finish or close it and try again.';
  if (/popup-blocked/i.test(raw)) return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
  if (/pending promise was never set/i.test(raw)) return 'Sign-in timed out while waiting for the popup. Please try again.';
  if (/email-already-in-use/i.test(raw)) return 'An account with this email already exists. Please sign in instead.';
  if (/invalid-credential|wrong-password|user-not-found/i.test(raw)) return 'Incorrect email or password. Please check your details and try again.';
  if (/weak-password/i.test(raw)) return 'Password must be at least 6 characters long.';
  if (/invalid-email/i.test(raw)) return 'Please enter a valid email address.';
  if (/too-many-requests/i.test(raw)) return 'Too many attempts. Please wait a moment and try again.';
  if (/unauthorized-domain/i.test(raw)) {
    const host = (typeof window !== 'undefined' && window.location && window.location.hostname) || 'this domain';
    return `Domain "${host}" is not authorized for Firebase sign-in. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (/operation-not-allowed/i.test(raw)) return 'Email/Password sign-in is not enabled yet in Firebase Console (Authentication → Sign-in method → Email/Password). Use Google Sign-In or enable it first.';
  if (/permission/i.test(raw)) return 'Permission denied. Please sign in with an authorized account.';
  if (/offline/i.test(raw)) return 'Unable to reach Firebase Firestore. Please check your connection.';
  return raw;
}

export async function initFirebase() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('Unable to load firebase-applet-config.json');
    firebaseConfig = await res.json();
    appInstance = getApps().length ? getApp() : initializeApp(firebaseConfig);
    dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
    authInstance = getAuth(appInstance);
    googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    testConnection();
    return { app: appInstance, db: dbInstance, auth: authInstance, config: firebaseConfig };
  })();
  return initPromise;
}

async function testConnection() {
  try {
    await getDocFromServer(doc(dbInstance, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export function getFirebaseConfig() {
  return firebaseConfig;
}

export function getCurrentUser() {
  return authInstance?.currentUser ?? null;
}

export function signInWithGoogle() {
  if (activeSignInPromise) return activeSignInPromise;

  const runPopup = () => {
    let popupPromise;
    try {
      popupPromise = signInWithPopup(authInstance, googleProvider);
    } catch (err) {
      return Promise.reject(err);
    }
    return popupPromise
      .then(async (cred) => {
        if (cred.user?.emailVerified) {
          await ensureUserProfile(cred.user);
        }
        return cred.user;
      })
      .catch(async (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (/popup-closed-by-user|pending promise was never set/i.test(msg) && authInstance?.currentUser) {
          const settledUser = authInstance.currentUser;
          if (settledUser.emailVerified) {
            await ensureUserProfile(settledUser);
          }
          return settledUser;
        }
        throw err;
      });
  };

  // Call signInWithPopup synchronously within the click gesture when Firebase is already initialized.
  const promise = (authInstance && googleProvider)
    ? runPopup()
    : initFirebase().then(runPopup);

  activeSignInPromise = promise.finally(() => {
    activeSignInPromise = null;
  });
  return activeSignInPromise;
}

export async function registerWithEmail({ name, email, password, phone = '' }) {
  await initFirebase();
  const cleanName = clampStr(name, 120);
  const cleanEmail = clampStr(email, 160).toLowerCase();
  const cleanPhone = clampStr(phone, 20);
  if (!cleanName) throw new Error('Please enter your full name.');
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!password || String(password).length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  const cred = await createUserWithEmailAndPassword(authInstance, cleanEmail, password);
  await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
  sendEmailVerification(cred.user).catch(() => {});
  await ensureUserProfile(cred.user, { name: cleanName, phone: cleanPhone });
  return cred.user;
}

export async function signInWithEmail({ email, password }) {
  await initFirebase();
  const cleanEmail = clampStr(email, 160).toLowerCase();
  if (!cleanEmail || !password) {
    throw new Error('Please enter both your email and password.');
  }
  const cred = await signInWithEmailAndPassword(authInstance, cleanEmail, password);
  await ensureUserProfile(cred.user).catch(() => {});
  return cred.user;
}

export async function sendResetPasswordEmail(email) {
  await initFirebase();
  const cleanEmail = clampStr(email, 160).toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Enter your email address first so we can send a reset link.');
  }
  await sendPasswordResetEmail(authInstance, cleanEmail);
}

export async function resendVerificationEmail() {
  await initFirebase();
  const user = authInstance.currentUser;
  if (!user) throw new Error('Please sign in first.');
  await sendEmailVerification(user);
}

export async function logOut() {
  await initFirebase();
  return signOut(authInstance);
}

export function onAuth(callback) {
  let unsubscribe = () => {};
  initFirebase()
    .then(() => {
      unsubscribe = onAuthStateChanged(authInstance, callback);
    })
    .catch((err) => {
      console.error('Auth init failed:', err);
      callback(null);
    });
  return () => unsubscribe();
}

export async function checkIsAdmin(user) {
  if (!user || !user.emailVerified) return false;
  if (String(user.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) return true;
  await initFirebase();
  try {
    const snap = await getDoc(doc(dbInstance, 'admins', sanitizeId(user.uid)));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function ensureUserProfile(user, extras = {}) {
  if (!user) return null;
  await initFirebase();
  const uid = sanitizeId(user.uid);
  if (profileInFlight.has(uid)) return profileInFlight.get(uid);
  const path = `users/${uid}`;
  const ref = doc(dbInstance, 'users', uid);
  const task = (async () => {
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        const payload = {
          uid,
          name: clampStr(extras.name || user.displayName || user.email?.split('@')[0] || 'Customer', 120),
          email: clampStr(user.email || '', 160),
          phone: clampStr(extras.phone || user.phoneNumber || '', 20),
          photoURL: clampStr(user.photoURL || '', 500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };
        await setDoc(ref, payload);
        return payload;
      }
      return { id: snap.id, ...snap.data() };
    } catch (error) {
      // If a concurrent session created the profile between getDoc and setDoc, read the winner cleanly.
      const recheck = await getDoc(ref).catch(() => null);
      if (recheck && recheck.exists()) {
        return { id: recheck.id, ...recheck.data() };
      }
      handleFirestoreError(error, OperationType.WRITE, path);
    } finally {
      profileInFlight.delete(uid);
    }
  })();
  profileInFlight.set(uid, task);
  return task;
}

export async function updateUserProfile(uid, { name, phone }) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}`;
  const cleanName = clampStr(name, 120);
  const cleanPhone = clampStr(phone, 20);
  if (!cleanName) throw new Error('Please enter your full name.');
  try {
    await updateDoc(doc(dbInstance, 'users', safeUid), {
      name: cleanName,
      phone: cleanPhone,
      updatedAt: serverTimestamp()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------- Real-time Subscriptions ----------

export function subscribeCategories(onData, onError) {
  let unsub = () => {};
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'categories'), limit(50));
      unsub = onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name)));
          onData(rows);
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, 'categories');
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeProducts(onData, onError) {
  let unsub = () => {};
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'products'), limit(200));
      unsub = onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs
            .map((d) => ({ docId: d.id, ...d.data() }))
            .sort((a, b) => Number(a.id) - Number(b.id));
          onData(rows);
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, 'products');
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeConfig(onData, onError) {
  let unsub = () => {};
  initFirebase()
    .then(() => {
      unsub = onSnapshot(
        doc(dbInstance, 'config', 'store'),
        (snap) => {
          onData(snap.exists() ? { ...DEFAULT_CONFIG, ...snap.data() } : { ...DEFAULT_CONFIG });
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.GET, 'config/store');
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeUserProfile(uid, onData, onError) {
  let unsub = () => {};
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}`;
  initFirebase()
    .then(() => {
      unsub = onSnapshot(
        doc(dbInstance, 'users', safeUid),
        (snap) => onData(snap.exists() ? { id: snap.id, ...snap.data() } : null),
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.GET, path);
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeUserCart(uid, onData, onError) {
  let unsub = () => {};
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}/cart`;
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'users', safeUid, 'cart'), limit(100));
      unsub = onSnapshot(
        q,
        (snap) => {
          const items = snap.docs.map((d) => ({
            key: d.id,
            id: Number(d.data().productId),
            size: d.data().size,
            qty: Number(d.data().qty)
          }));
          onData(items);
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, path);
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeUserWishlist(uid, onData, onError) {
  let unsub = () => {};
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}/wishlist`;
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'users', safeUid, 'wishlist'), limit(100));
      unsub = onSnapshot(
        q,
        (snap) => {
          const ids = snap.docs.map((d) => Number(d.data().productId)).filter(Number.isFinite);
          onData(ids);
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, path);
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeUserAddresses(uid, onData, onError) {
  let unsub = () => {};
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}/addresses`;
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'users', safeUid, 'addresses'), limit(25));
      unsub = onSnapshot(
        q,
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
          onData(list);
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, path);
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeUserPrefs(uid, onData, onError) {
  let unsub = () => {};
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}/preferences/settings`;
  initFirebase()
    .then(() => {
      unsub = onSnapshot(
        doc(dbInstance, 'users', safeUid, 'preferences', 'settings'),
        (snap) => {
          onData(
            snap.exists()
              ? snap.data()
              : { plan: 'free', email: true, sms: false, wa: false, drops: true, offers: true, restock: true }
          );
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.GET, path);
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

function sortByCreatedDesc(rows) {
  return rows.sort((a, b) => {
    const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Number(a.createdAt || 0);
    const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Number(b.createdAt || 0);
    return tb - ta;
  });
}

export function subscribeOrders(uid, isAdmin, onData, onError) {
  let unsub = () => {};
  const safeUid = sanitizeId(uid);
  initFirebase()
    .then(() => {
      const q = isAdmin
        ? query(collection(dbInstance, 'orders'), orderBy('createdAt', 'desc'), limit(100))
        : query(collection(dbInstance, 'orders'), where('userId', '==', safeUid), limit(100));
      unsub = onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          onData(isAdmin ? rows : sortByCreatedDesc(rows));
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, 'orders');
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeMessages(onData, onError) {
  let unsub = () => {};
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'messages'), orderBy('createdAt', 'desc'), limit(100));
      unsub = onSnapshot(
        q,
        (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, 'messages');
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeAudit(onData, onError) {
  let unsub = () => {};
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'audit'), orderBy('createdAt', 'desc'), limit(100));
      unsub = onSnapshot(
        q,
        (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, 'audit');
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeUsers(onData, onError) {
  let unsub = () => {};
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'users'), limit(100));
      unsub = onSnapshot(
        q,
        (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, 'users');
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export function subscribeAdmins(onData, onError) {
  let unsub = () => {};
  initFirebase()
    .then(() => {
      const q = query(collection(dbInstance, 'admins'), limit(100));
      unsub = onSnapshot(
        q,
        (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, 'admins');
        }
      );
    })
    .catch((err) => onError?.(err));
  return () => unsub();
}

export async function getUserAddressesOnce(uid) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  try {
    const snap = await getDocs(query(collection(dbInstance, 'users', safeUid, 'addresses'), limit(25)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${safeUid}/addresses`);
  }
}

export async function getUserPrefsOnce(uid) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  try {
    const snap = await getDoc(doc(dbInstance, 'users', safeUid, 'preferences', 'settings'));
    return snap.exists() ? snap.data() : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${safeUid}/preferences/settings`);
  }
}

export async function grantAdminRole(uid, email) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  const cleanEmail = clampStr(email, 160);
  try {
    await setDoc(doc(dbInstance, 'admins', safeUid), {
      uid: safeUid,
      email: cleanEmail,
      grantedAt: serverTimestamp()
    });
    await logAudit('Admin granted', `${cleanEmail} (${safeUid})`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `admins/${safeUid}`);
  }
}

export async function revokeAdminRole(uid, email = '') {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  if (String(email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error('The primary store admin cannot be removed.');
  }
  try {
    await deleteDoc(doc(dbInstance, 'admins', safeUid));
    await logAudit('Admin removed', `${email || safeUid}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `admins/${safeUid}`);
  }
}

// ---------- Cart & Wishlist Sync ----------

export async function saveCartItem(uid, productId, size, qty) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  const key = cartKeyFor(productId, size);
  const safeQty = Math.min(50, Math.max(1, Math.floor(Number(qty) || 1)));
  const safeSize = clampStr(size || 'L', 8).toUpperCase();
  const path = `users/${safeUid}/cart/${key}`;
  try {
    await setDoc(doc(dbInstance, 'users', safeUid, 'cart', key), {
      productId: Math.floor(Number(productId)),
      size: safeSize,
      qty: safeQty,
      updatedAt: serverTimestamp()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeCartItem(uid, productId, size) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  const key = cartKeyFor(productId, size);
  const path = `users/${safeUid}/cart/${key}`;
  try {
    await deleteDoc(doc(dbInstance, 'users', safeUid, 'cart', key));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function setWishlistItem(uid, productId, active) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  const id = String(Math.floor(Number(productId)));
  const path = `users/${safeUid}/wishlist/${id}`;
  try {
    const ref = doc(dbInstance, 'users', safeUid, 'wishlist', id);
    if (active) {
      const existing = await getDoc(ref);
      if (existing.exists()) return;
      await setDoc(ref, {
        productId: Math.floor(Number(productId)),
        createdAt: serverTimestamp()
      });
    } else {
      await deleteDoc(ref);
    }
  } catch (error) {
    handleFirestoreError(error, active ? OperationType.CREATE : OperationType.DELETE, path);
  }
}

export async function mergeLocalCartAndWish(uid, localCart = [], localWish = []) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  if ((!localCart || !localCart.length) && (!localWish || !localWish.length)) return;
  try {
    const [cartSnap, wishSnap] = await Promise.all([
      getDocs(query(collection(dbInstance, 'users', safeUid, 'cart'), limit(100))),
      getDocs(query(collection(dbInstance, 'users', safeUid, 'wishlist'), limit(100)))
    ]);
    const existingCartKeys = new Set(cartSnap.docs.map((d) => d.id));
    const existingWishIds = new Set(wishSnap.docs.map((d) => d.id));

    const batch = writeBatch(dbInstance);
    let writeCount = 0;

    for (const item of localCart.slice(0, 50)) {
      const pid = Math.floor(Number(item.id));
      const qty = Math.min(50, Math.max(1, Math.floor(Number(item.qty) || 1)));
      if (!Number.isInteger(pid) || pid < 1) continue;
      const key = cartKeyFor(pid, item.size);
      if (existingCartKeys.has(key)) continue;
      existingCartKeys.add(key);
      batch.set(doc(dbInstance, 'users', safeUid, 'cart', key), {
        productId: pid,
        size: clampStr(item.size || 'L', 8).toUpperCase(),
        qty,
        updatedAt: serverTimestamp()
      });
      writeCount += 1;
    }

    for (const wid of localWish.slice(0, 50)) {
      const pid = Math.floor(Number(wid));
      if (!Number.isInteger(pid) || pid < 1) continue;
      const key = String(pid);
      if (existingWishIds.has(key)) continue;
      existingWishIds.add(key);
      batch.set(doc(dbInstance, 'users', safeUid, 'wishlist', key), {
        productId: pid,
        createdAt: serverTimestamp()
      });
      writeCount += 1;
    }

    if (writeCount > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${safeUid}/cart-wishlist-merge`);
  }
}

// ---------- Addresses & Preferences ----------

export async function saveAddress(uid, addr, existingAddresses = []) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  const id = addr.id ? sanitizeId(addr.id) : `addr-${Date.now()}`;
  const path = `users/${safeUid}/addresses/${id}`;
  const cleanPin = String(addr.pin || '').replace(/\D/g, '').slice(0, 6);
  if (!/^[0-9]{6}$/.test(cleanPin)) throw new Error('PIN code must be exactly 6 digits.');
  const payload = {
    label: clampStr(addr.label || 'Home', 40),
    name: clampStr(addr.name, 120),
    phone: clampStr(addr.phone, 20),
    line: clampStr(addr.line, 250),
    city: clampStr(addr.city, 80),
    pin: cleanPin,
    isDefault: Boolean(addr.isDefault || !existingAddresses.length),
    updatedAt: serverTimestamp()
  };
  if (!payload.name || payload.phone.length < 7 || !payload.line || !payload.city) {
    throw new Error('Please fill in all address fields.');
  }
  try {
    if (addr.id) {
      await updateDoc(doc(dbInstance, 'users', safeUid, 'addresses', id), payload);
    } else {
      await setDoc(doc(dbInstance, 'users', safeUid, 'addresses', id), {
        ...payload,
        createdAt: serverTimestamp()
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, addr.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function setDefaultAddress(uid, targetId, allAddresses) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  try {
    const batch = writeBatch(dbInstance);
    for (const a of allAddresses) {
      batch.update(doc(dbInstance, 'users', safeUid, 'addresses', sanitizeId(a.id)), {
        isDefault: a.id === targetId,
        updatedAt: serverTimestamp()
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${safeUid}/addresses`);
  }
}

export async function deleteAddress(uid, addressId) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  const id = sanitizeId(addressId);
  try {
    await deleteDoc(doc(dbInstance, 'users', safeUid, 'addresses', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${safeUid}/addresses/${id}`);
  }
}

export async function savePreferences(uid, prefs) {
  await initFirebase();
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}/preferences/settings`;
  const payload = {
    plan: prefs.plan === 'plus' ? 'plus' : 'free',
    email: Boolean(prefs.email),
    sms: Boolean(prefs.sms),
    wa: Boolean(prefs.wa),
    drops: Boolean(prefs.drops),
    offers: Boolean(prefs.offers),
    restock: Boolean(prefs.restock),
    updatedAt: serverTimestamp()
  };
  try {
    await setDoc(doc(dbInstance, 'users', safeUid, 'preferences', 'settings'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------- Atomic Order Placement ----------

export function computeOrderTotals({ items, productsById, couponCode = '', paymentMethod = 'upi', config = DEFAULT_CONFIG }) {
  if (config && config.storeOpen === false) {
    throw new Error(config.closedMessage || 'Orders are temporarily paused by the store admin.');
  }
  const today = new Date().toISOString().slice(0, 10);
  const counts = new Map();
  let subtotal = 0;
  const lineItems = [];
  const globalMax = Math.floor(Number(config?.globalMaxPerOrder || 0));

  for (const item of items) {
    const pid = Math.floor(Number(item.id));
    const qty = Math.floor(Number(item.qty));
    const prod = productsById.get(pid);
    if (!prod || prod.del || prod.visible === false) throw new Error('One of the items in your cart is no longer available.');
    if (!Number.isInteger(qty) || qty < 1) throw new Error('Invalid item quantity.');
    const effectivePrice = getEffectivePrice(prod, today);
    const totalQty = (counts.get(pid) || 0) + qty;
    if (totalQty > Number(prod.stock)) {
      throw new Error(`Only ${prod.stock} left for ${prod.n}.`);
    }
    const maxPerOrder = Math.floor(Number(prod.maxPerOrder || 0));
    if (maxPerOrder > 0 && totalQty > maxPerOrder) {
      throw new Error(`Maximum ${maxPerOrder} unit${maxPerOrder === 1 ? '' : 's'} per order allowed for ${prod.n}.`);
    }
    if (globalMax > 0 && totalQty > globalMax) {
      throw new Error(`Store limit of ${globalMax} unit${globalMax === 1 ? '' : 's'} per item reached for ${prod.n}.`);
    }
    if (Number(prod.offerLimit) > 0 && effectivePrice < Number(prod.m) && totalQty > Number(prod.offerLimit)) {
      throw new Error(`Offer limit of ${prod.offerLimit} reached for ${prod.n}.`);
    }
    counts.set(pid, totalQty);
    subtotal += effectivePrice * qty;
    lineItems.push({
      id: pid,
      n: clampStr(prod.n, 120),
      size: clampStr(item.size || 'L', 8).toUpperCase(),
      qty,
      price: effectivePrice
    });
  }

  const normalizedCoupon = clampStr(couponCode, 20).toUpperCase();
  const cfgCoupon = String(config.couponCode || 'VOM10').toUpperCase();
  const discount = normalizedCoupon && normalizedCoupon === cfgCoupon
    ? Math.round(subtotal * (Number(config.couponPercent ?? 10) / 100))
    : 0;
  const freeMin = Number(config.freeShippingMin ?? 999);
  const shipping = subtotal > 0 && subtotal - discount < freeMin ? Number(config.shippingFee ?? 79) : 0;
  const codFee = paymentMethod === 'cod' ? Number(config.codFee ?? 49) : 0;
  const total = Math.max(0, subtotal - discount + shipping + codFee);
  return { lineItems, counts, subtotal, discount, shipping, codFee, total, couponCode: discount > 0 ? cfgCoupon : '' };
}

export async function placeOrderAtomic({
  user,
  items,
  liveProducts,
  customerName,
  customerEmail,
  customerPhone,
  address,
  paymentMethod,
  couponCode,
  config = DEFAULT_CONFIG
}) {
  await initFirebase();
  if (!user) {
    throw new Error('Please sign in to place your order.');
  }
  if (!Array.isArray(items) || !items.length) {
    throw new Error('Your cart is empty.');
  }

  const productsById = new Map();
  for (const p of liveProducts) productsById.set(Number(p.id), p);

  const calc = computeOrderTotals({
    items,
    productsById,
    couponCode,
    paymentMethod,
    config
  });

  // Verify the products exist in Firestore before attempting atomic stock decrement.
  const productRefs = [];
  for (const [pid, qty] of calc.counts.entries()) {
    const ref = doc(dbInstance, 'products', String(pid));
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error('Catalog has not been synced to Firebase yet. Ask the store admin to click "Seed Catalog to Firebase" in /editor.');
    }
    const remote = snap.data();
    const nextStock = Number(remote.stock) - qty;
    if (nextStock < 0) {
      throw new Error(`Insufficient stock for ${remote.n}. Only ${remote.stock} available.`);
    }
    productRefs.push({ ref, nextStock });
  }

  const orderId = makeOrderId();
  const safeUid = sanitizeId(user.uid);
  const orderRef = doc(dbInstance, 'orders', orderId);

  const orderDoc = {
    id: orderId,
    userId: safeUid,
    customerName: clampStr(customerName || user.displayName || 'Customer', 120),
    customerEmail: clampStr(customerEmail || user.email || '', 160),
    customerPhone: clampStr(customerPhone || '', 20),
    address: clampStr(address, 400),
    paymentMethod: ['upi', 'card', 'cod'].includes(paymentMethod) ? paymentMethod : 'upi',
    paymentStatus: paymentMethod === 'cod' ? 'cod_due' : 'paid_demo',
    items: calc.lineItems,
    subtotal: calc.subtotal,
    discount: calc.discount,
    shipping: calc.shipping,
    codFee: calc.codFee,
    total: calc.total,
    couponCode: calc.couponCode,
    status: 'Placed',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  if (!orderDoc.address) throw new Error('Please enter a delivery address.');

  try {
    const batch = writeBatch(dbInstance);
    batch.set(orderRef, orderDoc);
    for (const pr of productRefs) {
      batch.update(pr.ref, {
        stock: pr.nextStock,
        lastOrderId: orderId,
        updatedAt: serverTimestamp()
      });
    }
    for (const item of items) {
      batch.delete(doc(dbInstance, 'users', safeUid, 'cart', cartKeyFor(item.id, item.size)));
    }
    await batch.commit();
    return { ...orderDoc, createdAt: Date.now() };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orders/${orderId}`);
  }
}

export async function updateOrderStatus(orderId, status) {
  await initFirebase();
  const allowed = ['Placed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'];
  if (!allowed.includes(status)) throw new Error('Invalid order status.');
  const safeId = sanitizeId(orderId);
  const path = `orders/${safeId}`;
  try {
    await updateDoc(doc(dbInstance, 'orders', safeId), {
      status,
      updatedAt: serverTimestamp()
    });
    const user = authInstance.currentUser;
    if (user && (await checkIsAdmin(user))) {
      await logAudit('Order status', `${safeId} -> ${status}`);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------- Contact Messages ----------

export async function submitContactMessage({ name, email, message }) {
  await initFirebase();
  const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const path = `messages/${id}`;
  const payload = {
    name: clampStr(name, 120),
    email: clampStr(email, 160),
    message: clampStr(message, 2000),
    status: 'new',
    createdAt: serverTimestamp()
  };
  if (!payload.name || !payload.email || !payload.message) {
    throw new Error('Please fill in your name, email, and message.');
  }
  try {
    await setDoc(doc(dbInstance, 'messages', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markMessageRead(id) {
  await initFirebase();
  const safeId = sanitizeId(id);
  try {
    await updateDoc(doc(dbInstance, 'messages', safeId), { status: 'read' });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `messages/${safeId}`);
  }
}

export async function deleteMessageDoc(id) {
  await initFirebase();
  const safeId = sanitizeId(id);
  try {
    await deleteDoc(doc(dbInstance, 'messages', safeId));
    await logAudit('Message deleted', safeId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `messages/${safeId}`);
  }
}

// ---------- Admin Catalog & Config Management ----------

export async function seedInitialCatalog(catalogProducts, categoryNames) {
  await initFirebase();
  try {
    const batch = writeBatch(dbInstance);
    categoryNames.forEach((name, idx) => {
      const id = slugifyCategory(name);
      batch.set(doc(dbInstance, 'categories', id), {
        name: clampStr(name, 60),
        order: idx,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });
    for (const p of catalogProducts) {
      const pid = Math.floor(Number(p.id));
      batch.set(doc(dbInstance, 'products', String(pid)), {
        id: pid,
        n: clampStr(p.n, 120),
        desc: clampStr(p.desc || '', 2000),
        cat: clampStr(p.cat, 60),
        coll: clampStr(p.coll || 'Minimal Essentials', 80),
        p: Number(p.p),
        m: Math.max(Number(p.p), Number(p.m)),
        stock: Math.max(0, Math.floor(Number(p.stock ?? 10))),
        offerLimit: Math.max(0, Math.floor(Number(p.offerLimit ?? 0))),
        offerUntil: clampStr(p.offerUntil || '', 10),
        tag: ['', 'New', 'Best'].includes(p.tag) ? p.tag : '',
        c: clampStr(p.c || '#151515', 20),
        a: clampStr(p.a || '#d4a23a', 20),
        img: Array.isArray(p.img) ? p.img.slice(0, 8).map((k) => clampStr(k, 80)) : [],
        photo: clampStr(p.photo || '', 180000),
        del: Boolean(p.del),
        lastOrderId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
    batch.set(doc(dbInstance, 'config', 'store'), {
      ...DEFAULT_CONFIG,
      seeded: true,
      updatedAt: serverTimestamp()
    });
    await batch.commit();
    await logAudit('Catalog seeded', `${catalogProducts.length} products, ${categoryNames.length} categories`);
    return { products: catalogProducts.length, categories: categoryNames.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products');
  }
}

export async function saveCategoryDoc(name, order = 0) {
  await initFirebase();
  const cleanName = clampStr(name, 60);
  if (!cleanName) throw new Error('Enter a category name up to 60 characters.');
  const id = slugifyCategory(cleanName);
  const path = `categories/${id}`;
  try {
    await setDoc(doc(dbInstance, 'categories', id), {
      name: cleanName,
      order: Math.max(0, Math.min(1000, Math.floor(Number(order) || 0))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await logAudit('Category added', cleanName);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function renameCategoryDoc(catId, newName) {
  await initFirebase();
  const safeId = sanitizeId(catId);
  const cleanName = clampStr(newName, 60);
  if (!cleanName) throw new Error('Enter a valid category name.');
  try {
    await updateDoc(doc(dbInstance, 'categories', safeId), {
      name: cleanName,
      updatedAt: serverTimestamp()
    });
    await logAudit('Category renamed', `${safeId} -> ${cleanName}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `categories/${safeId}`);
  }
}

export async function reorderCategories(orderedList) {
  await initFirebase();
  if (!Array.isArray(orderedList) || !orderedList.length) return;
  try {
    const batch = writeBatch(dbInstance);
    orderedList.forEach((cat, idx) => {
      batch.update(doc(dbInstance, 'categories', sanitizeId(cat.id)), {
        order: Math.min(1000, idx),
        updatedAt: serverTimestamp()
      });
    });
    await batch.commit();
    await logAudit('Categories reordered', `${orderedList.length} categories`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'categories');
  }
}

export async function deleteCategoryDoc(catId, catName = '') {
  await initFirebase();
  const safeId = sanitizeId(catId);
  try {
    await deleteDoc(doc(dbInstance, 'categories', safeId));
    await logAudit('Category removed', catName || safeId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `categories/${safeId}`);
  }
}

export async function saveProductDoc(input, existingId = null) {
  await initFirebase();
  const n = clampStr(input.n, 120);
  const desc = clampStr(input.desc || '', 2000);
  const cat = clampStr(input.cat, 60);
  const coll = clampStr(input.coll || 'Minimal Essentials', 80);
  const p = Number(input.p);
  const m = Number(input.m);
  const stock = Math.floor(Number(input.stock));
  const offerLimit = Math.floor(Number(input.offerLimit || 0));
  const offerUntil = clampStr(input.offerUntil || '', 10);
  const offerLabel = clampStr(input.offerLabel || '', 40);
  const maxPerOrder = Math.floor(Number(input.maxPerOrder || 0));
  const sku = clampStr(input.sku || '', 40);
  const sizes = sanitizeSizes(input.sizes);
  const featured = Boolean(input.featured);
  const visible = input.visible !== false && input.visible !== 'false';
  const tag = ALLOWED_TAGS.includes(input.tag) ? input.tag : '';
  const c = sanitizeHexColor(input.c, '#151515');
  const a = sanitizeHexColor(input.a, '#d4a23a');
  const photo = clampStr(input.photo || '', 180000);

  if (!n || !cat) throw new Error('Enter a product name and category.');
  if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(m) || m < p) {
    throw new Error('Selling price must be positive and MRP must be greater than or equal to selling price.');
  }
  if (!Number.isInteger(stock) || stock < 0 || stock > 100000) {
    throw new Error('Stock must be an integer between 0 and 100,000.');
  }
  if (!Number.isInteger(offerLimit) || offerLimit < 0 || offerLimit > 1000) {
    throw new Error('Offer quantity limit must be between 0 and 1,000.');
  }
  if (!Number.isInteger(maxPerOrder) || maxPerOrder < 0 || maxPerOrder > 100) {
    throw new Error('Max quantity per order must be between 0 and 100.');
  }
  if (offerUntil && !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(offerUntil)) {
    throw new Error('Offer end date must be YYYY-MM-DD.');
  }
  if (photo && !/^data:image\/(png|jpeg|webp);base64,/.test(photo) && !/^https:\/\//.test(photo)) {
    throw new Error('Photo must be a PNG, JPEG, WebP image or HTTPS URL.');
  }

  let productId = existingId ? Math.floor(Number(existingId)) : null;
  if (!productId) {
    const snap = await getDocs(query(collection(dbInstance, 'products'), limit(200)));
    let maxId = 0;
    snap.docs.forEach((d) => {
      const idNum = Number(d.data().id || d.id);
      if (Number.isFinite(idNum) && idNum > maxId) maxId = idNum;
    });
    productId = maxId + 1;
  }

  const ref = doc(dbInstance, 'products', String(productId));
  const path = `products/${productId}`;
  try {
    if (existingId) {
      await updateDoc(ref, {
        n,
        desc,
        cat,
        coll,
        p,
        m,
        stock,
        offerLimit,
        offerUntil,
        offerLabel,
        maxPerOrder,
        sku,
        sizes,
        featured,
        visible,
        tag,
        c,
        a,
        photo,
        del: false,
        updatedAt: serverTimestamp()
      });
      await logAudit('Product updated', `${n} (#${productId}) — ₹${p}/${m}`);
    } else {
      await setDoc(ref, {
        id: productId,
        n,
        desc,
        cat,
        coll,
        p,
        m,
        stock,
        offerLimit,
        offerUntil,
        offerLabel,
        maxPerOrder,
        sku,
        sizes,
        featured,
        visible,
        tag,
        c,
        a,
        img: Array.isArray(input.img) ? input.img.slice(0, 8).map((k) => clampStr(k, 80)) : [],
        photo,
        del: false,
        lastOrderId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await logAudit('Product created', `${n} (#${productId}) — ₹${p}/${m}`);
    }
    return productId;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function quickUpdateProduct(productId, patch, auditDetails = '') {
  await initFirebase();
  const id = String(Math.floor(Number(productId)));
  const safePatch = {};
  if ('p' in patch) {
    const val = Number(patch.p);
    if (!Number.isFinite(val) || val <= 0 || val > 1000000) throw new Error('Invalid selling price.');
    safePatch.p = val;
  }
  if ('m' in patch) {
    const val = Number(patch.m);
    if (!Number.isFinite(val) || val <= 0 || val > 1000000) throw new Error('Invalid MRP.');
    safePatch.m = val;
  }
  if ('stock' in patch) {
    const val = Math.floor(Number(patch.stock));
    if (!Number.isInteger(val) || val < 0 || val > 100000) throw new Error('Invalid stock count.');
    safePatch.stock = val;
  }
  if ('offerLimit' in patch) {
    const val = Math.floor(Number(patch.offerLimit));
    if (!Number.isInteger(val) || val < 0 || val > 1000) throw new Error('Invalid offer limit.');
    safePatch.offerLimit = val;
  }
  if ('maxPerOrder' in patch) {
    const val = Math.floor(Number(patch.maxPerOrder));
    if (!Number.isInteger(val) || val < 0 || val > 100) throw new Error('Invalid max per order.');
    safePatch.maxPerOrder = val;
  }
  if ('offerUntil' in patch) {
    const s = clampStr(patch.offerUntil, 10);
    if (s && !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) throw new Error('Invalid offer end date.');
    safePatch.offerUntil = s;
  }
  if ('offerLabel' in patch) safePatch.offerLabel = clampStr(patch.offerLabel, 40);
  if ('cat' in patch) safePatch.cat = clampStr(patch.cat, 60);
  if ('coll' in patch) safePatch.coll = clampStr(patch.coll, 80);
  if ('tag' in patch) safePatch.tag = ALLOWED_TAGS.includes(patch.tag) ? patch.tag : '';
  if ('featured' in patch) safePatch.featured = Boolean(patch.featured);
  if ('visible' in patch) safePatch.visible = Boolean(patch.visible);
  if ('sizes' in patch) safePatch.sizes = sanitizeSizes(patch.sizes);
  if ('del' in patch) safePatch.del = Boolean(patch.del);

  safePatch.updatedAt = serverTimestamp();
  try {
    await updateDoc(doc(dbInstance, 'products', id), safePatch);
    if (auditDetails) await logAudit('Quick update', auditDetails);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${id}`);
  }
}

export async function bulkUpdateProducts(targetProducts, buildPatch, auditAction = 'Bulk update', auditDetails = '') {
  await initFirebase();
  if (!Array.isArray(targetProducts) || !targetProducts.length) return 0;
  try {
    let count = 0;
    for (let i = 0; i < targetProducts.length; i += 400) {
      const slice = targetProducts.slice(i, i + 400);
      const batch = writeBatch(dbInstance);
      for (const prod of slice) {
        const patch = buildPatch(prod);
        if (!patch || !Object.keys(patch).length) continue;
        batch.update(doc(dbInstance, 'products', String(Math.floor(Number(prod.id)))), {
          ...patch,
          updatedAt: serverTimestamp()
        });
        count += 1;
      }
      await batch.commit();
    }
    if (count > 0) {
      await logAudit(auditAction, auditDetails || `Updated ${count} products`);
    }
    return count;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'products');
  }
}

export async function duplicateProductDoc(prod) {
  await initFirebase();
  if (!prod) throw new Error('Product not found.');
  return saveProductDoc({
    n: `${clampStr(prod.n, 112)} (Copy)`,
    desc: prod.desc || '',
    cat: prod.cat,
    coll: prod.coll || 'Minimal Essentials',
    p: Number(prod.p),
    m: Number(prod.m),
    stock: Number(prod.stock ?? 0),
    offerLimit: Number(prod.offerLimit ?? 0),
    offerUntil: prod.offerUntil || '',
    offerLabel: prod.offerLabel || '',
    maxPerOrder: Number(prod.maxPerOrder ?? 0),
    sku: prod.sku ? `${clampStr(prod.sku, 34)}-COPY` : '',
    sizes: Array.isArray(prod.sizes) ? prod.sizes : [],
    featured: false,
    visible: false,
    tag: ALLOWED_TAGS.includes(prod.tag) ? prod.tag : '',
    c: prod.c || '#151515',
    a: prod.a || '#d4a23a',
    img: Array.isArray(prod.img) ? prod.img : [],
    photo: prod.photo || ''
  }, null);
}

export async function removeProductDoc(productId, name = '') {
  await initFirebase();
  const id = String(Math.floor(Number(productId)));
  try {
    await updateDoc(doc(dbInstance, 'products', id), {
      del: true,
      updatedAt: serverTimestamp()
    });
    await logAudit('Product removed', name || `#${id}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${id}`);
  }
}

export async function restockProduct(productId, addQty, name = '') {
  await initFirebase();
  const id = String(Math.floor(Number(productId)));
  const delta = Math.floor(Number(addQty));
  if (!Number.isInteger(delta) || delta === 0) throw new Error('Enter a valid stock change.');
  const ref = doc(dbInstance, 'products', id);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Product not found in Firebase.');
    const cur = Number(snap.data().stock || 0);
    const next = Math.max(0, Math.min(100000, cur + delta));
    await updateDoc(ref, {
      stock: next,
      updatedAt: serverTimestamp()
    });
    await logAudit('Product restocked', `${name || '#' + id}: ${cur} -> ${next}`);
    return next;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${id}`);
  }
}

export async function saveStoreConfig(cfg) {
  await initFirebase();
  const instaRaw = clampStr(cfg.instagramUrl ?? DEFAULT_CONFIG.instagramUrl, 240);
  if (instaRaw && !/^https:\/\//.test(instaRaw)) {
    throw new Error('Instagram URL must start with https://');
  }
  const payload = {
    lowStockThreshold: Math.max(1, Math.min(100, Math.floor(Number(cfg.lowStockThreshold ?? 10)))),
    seeded: Boolean(cfg.seeded),
    couponCode: clampStr(cfg.couponCode || 'VOM10', 20).toUpperCase(),
    couponPercent: Math.max(0, Math.min(50, Number(cfg.couponPercent ?? 10))),
    freeShippingMin: Math.max(0, Math.min(10000, Number(cfg.freeShippingMin ?? 999))),
    shippingFee: Math.max(0, Math.min(1000, Number(cfg.shippingFee ?? 79))),
    codFee: Math.max(0, Math.min(500, Number(cfg.codFee ?? 49))),
    announcementEnabled: Boolean(cfg.announcementEnabled),
    announcementText: clampStr(cfg.announcementText || '', 160),
    storeOpen: cfg.storeOpen !== false && cfg.storeOpen !== 'false',
    closedMessage: clampStr(cfg.closedMessage || DEFAULT_CONFIG.closedMessage, 200),
    globalMaxPerOrder: Math.max(0, Math.min(50, Math.floor(Number(cfg.globalMaxPerOrder ?? 0)))),
    homepageBestsellerLimit: Math.max(4, Math.min(24, Math.floor(Number(cfg.homepageBestsellerLimit ?? 8)))),
    promoLeftTitle: clampStr(cfg.promoLeftTitle || '', 80),
    promoLeftSub: clampStr(cfg.promoLeftSub || '', 140),
    promoRightTitle: clampStr(cfg.promoRightTitle || '', 80),
    promoRightSub: clampStr(cfg.promoRightSub || '', 140),
    showInstagramBanner: cfg.showInstagramBanner !== false && cfg.showInstagramBanner !== 'false',
    instagramUrl: instaRaw,
    supportEmail: clampStr(cfg.supportEmail || '', 160),
    supportPhone: clampStr(cfg.supportPhone || '', 20),
    returnsPolicy: clampStr(cfg.returnsPolicy || '', 200),
    updatedAt: serverTimestamp()
  };
  try {
    await setDoc(doc(dbInstance, 'config', 'store'), payload);
    await logAudit('Config updated', `Coupon ${payload.couponCode} ${payload.couponPercent}% · Store ${payload.storeOpen ? 'Open' : 'Paused'}`);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'config/store');
  }
}

export async function logAudit(action, details = '') {
  await initFirebase();
  const user = authInstance.currentUser;
  if (!user || !user.emailVerified) return;
  const id = `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    await setDoc(doc(dbInstance, 'audit', id), {
      action: clampStr(action, 80),
      details: clampStr(details, 300),
      actorId: sanitizeId(user.uid),
      actorEmail: clampStr(user.email || '', 160),
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.warn('Audit log skipped:', err);
  }
}

export function compressImageFile(file, maxWidth = 640, maxBytes = 165000) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      reject(new Error('Please choose a PNG, JPEG, or WebP image.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        let url = canvas.toDataURL('image/webp', 0.78);
        if (url.length > maxBytes) url = canvas.toDataURL('image/webp', 0.55);
        if (url.length > maxBytes) url = canvas.toDataURL('image/jpeg', 0.5);
        if (url.length > maxBytes) {
          reject(new Error('Image is still too large after compression. Choose a smaller photo.'));
          return;
        }
        resolve(url);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

window.VOM_FB = {
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_CONFIG,
  ALLOWED_TAGS,
  ALL_SIZE_OPTIONS,
  DEFAULT_SIZES,
  getEffectivePrice,
  getEffectiveMaxQty,
  initFirebase,
  getFirebaseConfig,
  getCurrentUser,
  signInWithGoogle,
  registerWithEmail,
  signInWithEmail,
  sendResetPasswordEmail,
  resendVerificationEmail,
  logOut,
  onAuth,
  checkIsAdmin,
  ensureUserProfile,
  updateUserProfile,
  subscribeCategories,
  subscribeProducts,
  subscribeConfig,
  subscribeUserProfile,
  subscribeUserCart,
  subscribeUserWishlist,
  subscribeUserAddresses,
  subscribeUserPrefs,
  subscribeOrders,
  subscribeMessages,
  subscribeAudit,
  subscribeUsers,
  subscribeAdmins,
  getUserAddressesOnce,
  getUserPrefsOnce,
  grantAdminRole,
  revokeAdminRole,
  saveCartItem,
  removeCartItem,
  setWishlistItem,
  mergeLocalCartAndWish,
  saveAddress,
  setDefaultAddress,
  deleteAddress,
  savePreferences,
  computeOrderTotals,
  placeOrderAtomic,
  updateOrderStatus,
  submitContactMessage,
  markMessageRead,
  deleteMessageDoc,
  seedInitialCatalog,
  saveCategoryDoc,
  renameCategoryDoc,
  reorderCategories,
  deleteCategoryDoc,
  saveProductDoc,
  quickUpdateProduct,
  bulkUpdateProducts,
  duplicateProductDoc,
  removeProductDoc,
  restockProduct,
  saveStoreConfig,
  logAudit,
  compressImageFile,
  parseFriendlyError
};
