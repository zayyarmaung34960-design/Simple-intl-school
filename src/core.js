import * as XLSX from 'xlsx';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { GoogleAuth } from '@codetrix-studio/capacitor-google-auth';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  onSnapshot
} from 'firebase/firestore';

import { t, getLang } from './i18n.js';
import {
  escapeHtml,
  buildNotificationPayload,
  isNotiRead,
  getUserNotifications,
  flushPendingNotifications
} from './notifications.js';
import {
  renderOwnerRenewalCardHTML,
  renderSchoolOfficeCardHTML,
  bindGuideEvents
} from './guide.js';

// ============================================================================
// Simple Intl School v1.0 — Core Engine (src/core.js)
//   - Firebase Init (Offline persistentLocalCache) & Google Sign-In
//   - Cascade Multi-Tenant Auth (Founder renews ONLY School Owner account)
//   - SchoolStore (0ms offline writes + Sync Queue + school_* Cloud Sync)
//   - Cascading Notification Helpers & Audit Log
//   - Client-side Image Compression (keeps Firestore docs well under 1 MB)
//   - Multi-Sheet Excel Export (.xlsx) & Founder Console Renderer
// ============================================================================

export const FOUNDER_EMAIL = 'zayyarmaung34960@gmail.com';
export const SESSION_KEY = 'school_session_v1';
export const TENANTS_KEY = 'school_tenants_v1';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || ''
};

export const WEB_CLIENT_ID = import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID || '';

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
  firebaseConfig.projectId &&
  !firebaseConfig.apiKey.includes('YOUR_')
);

export let auth = null;
export let db = null;

if (isFirebaseConfigured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
}

export function initNativeGoogleAuth() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    GoogleAuth.initialize({
      clientId: WEB_CLIENT_ID,
      scopes: ['profile', 'email'],
      grantOfflineAccess: true
    });
  } catch (e) {
    console.warn('GoogleAuth init:', e);
  }
}
document.addEventListener('deviceready', initNativeGoogleAuth);
initNativeGoogleAuth();

// ---------- Shared Utilities ----------
export const formatKs = (n) => `${Number(n || 0).toLocaleString('en-US')} Ks`;

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDaysISO(baseISO, days) {
  const [y, m, d] = (baseISO || todayISO()).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(days || 0)));
  return dt.toISOString().slice(0, 10);
}

export function monthStartISO() {
  return `${todayISO().slice(0, 8)}01`;
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function sanitizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function parseEmails(raw) {
  return Array.from(new Set(
    String(raw || '')
      .split(/[\s,;]+/)
      .map(sanitizeEmail)
      .filter((e) => e && e.includes('@'))
  ));
}

export function daysBetweenInclusive(startISO, endISO) {
  if (!startISO) return 1;
  const s = new Date(`${startISO}T00:00:00Z`).getTime();
  const e = new Date(`${(endISO || startISO)}T00:00:00Z`).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 1;
  return Math.round((e - s) / 86400000) + 1;
}

export function makePickupPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function isTenantExpired(tenant) {
  if (!tenant) return false;
  if (tenant.planStatus === 'expired') return true;
  if (tenant.expireDate && /^\d{4}-\d{2}-\d{2}$/.test(tenant.expireDate)) {
    return tenant.expireDate < todayISO();
  }
  return false;
}

export function formatTimestamp(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts));
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${iso} ${hm}`;
}

// Client-side photo resize/compression for medical certs & activity images
export function compressImageToDataUrl(file, maxWidth = 760, quality = 0.62) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    if (!/^image\//i.test(file.type || '')) {
      return reject(new Error('Image file only'));
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const out = canvas.toDataURL('image/jpeg', quality);
        if (out.length > 520000) {
          resolve(canvas.toDataURL('image/jpeg', 0.42));
        } else {
          resolve(out);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- Auth Wrappers ----------
export function bindAuthListener(cb) {
  if (!auth) return () => {};
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogleFlow() {
  if (!isFirebaseConfigured) {
    const u = { email: FOUNDER_EMAIL, displayName: 'App Founder (Local Mode)' };
    localStorage.setItem(SESSION_KEY, JSON.stringify(u));
    return u;
  }
  let fbUser;
  if (Capacitor.isNativePlatform()) {
    initNativeGoogleAuth();
    const g = await GoogleAuth.signIn();
    const idToken = g?.authentication?.idToken;
    if (!idToken) throw new Error('Google ID Token မရရှိပါ');
    fbUser = (await signInWithCredential(auth, GoogleAuthProvider.credential(idToken))).user;
  } else {
    fbUser = (await signInWithPopup(auth, new GoogleAuthProvider())).user;
  }
  const userObj = {
    email: sanitizeEmail(fbUser.email),
    displayName: fbUser.displayName || sanitizeEmail(fbUser.email).split('@')[0]
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(userObj));
  return userObj;
}

export async function signOutSchoolUser() {
  localStorage.removeItem(SESSION_KEY);
  try {
    if (auth) await signOut(auth);
  } catch (e) {}
  try {
    if (Capacitor.isNativePlatform()) await GoogleAuth.signOut();
  } catch (e) {}
}

// ---------- Cascade Multi-Tenant Profile Resolver ----------
export async function resolveProfile(user) {
  const email = sanitizeEmail(user?.email);
  const displayName = String(user?.displayName || email.split('@')[0] || 'User').trim();

  if (email === FOUNDER_EMAIL.toLowerCase()) {
    return {
      email,
      displayName: user?.displayName || 'App Founder',
      role: 'founder',
      active: true,
      tenantId: 'founder_master',
      classIds: [],
      studentIds: [],
      tenant: {
        tenantId: 'founder_master',
        schoolName: 'Simple Intl School (Founder)',
        ownerEmail: email,
        planStatus: 'active',
        expireDate: '2099-12-31',
        contactPhone: '09 453735198',
        academicYear: '2026-2027'
      }
    };
  }

  const cacheKey = `school_prof_${email}`;
  const cached = localStorage.getItem(cacheKey);

  if (isFirebaseConfigured && db && navigator.onLine) {
    try {
      const result = await Promise.race([
        (async () => {
          const uRef = doc(db, 'users', email);
          const uSnap = await getDoc(uRef);
          if (uSnap.exists()) {
            const uData = uSnap.data();
            const tSnap = await getDoc(doc(db, 'tenants', uData.tenantId));
            const tenant = tSnap.exists() ? tSnap.data() : null;
            const prof = {
              email,
              displayName: uData.displayName || displayName,
              role: uData.role || 'parent',
              active: uData.active !== false,
              tenantId: uData.tenantId,
              phone: uData.phone || '',
              officeHours: uData.officeHours || '',
              classIds: Array.isArray(uData.classIds) ? uData.classIds : [],
              studentIds: Array.isArray(uData.studentIds) ? uData.studentIds : [],
              tenant
            };
            localStorage.setItem(cacheKey, JSON.stringify(prof));
            return prof;
          }

          // New School Owner self-registration (30-day Free Trial)
          const tid = `school_${email.replace(/[^a-z0-9]/g, '_')}`;
          const newTenant = {
            tenantId: tid,
            schoolName: `${displayName} International School`,
            ownerEmail: email,
            planStatus: 'active',
            expireDate: addDaysISO(todayISO(), 30),
            contactPhone: '',
            academicYear: '2026-2027'
          };
          const newUser = {
            email,
            displayName,
            role: 'owner',
            active: true,
            tenantId: tid,
            classIds: [],
            studentIds: []
          };
          await setDoc(doc(db, 'tenants', tid), newTenant, { merge: true });
          await setDoc(uRef, newUser, { merge: true });
          const prof = { ...newUser, tenant: newTenant };
          localStorage.setItem(cacheKey, JSON.stringify(prof));
          return prof;
        })(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('profile_timeout')), 4000))
      ]);
      return result;
    } catch (err) {
      console.warn('resolveProfile offline/timeout fallback:', err);
    }
  }

  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {}
  }

  // Pure offline first-time fallback (Owner sandbox mode)
  const localTid = `school_${email.replace(/[^a-z0-9]/g, '_')}`;
  return {
    email,
    displayName,
    role: 'owner',
    active: true,
    tenantId: localTid,
    classIds: [],
    studentIds: [],
    tenant: {
      tenantId: localTid,
      schoolName: `${displayName} International School`,
      ownerEmail: email,
      planStatus: 'active',
      expireDate: addDaysISO(todayISO(), 30),
      contactPhone: '',
      academicYear: '2026-2027'
    }
  };
}

// ---------- Founder Helpers (ONLY School Owner Accounts) ----------
export async function fetchTenants() {
  if (isFirebaseConfigured && db && navigator.onLine) {
    try {
      const snap = await Promise.race([
        getDocs(collection(db, 'tenants')),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
      ]);
      const list = snap.docs
        .map((d) => ({ tenantId: d.id, ...d.data() }))
        .filter((x) => x.tenantId !== 'founder_master');
      localStorage.setItem(TENANTS_KEY, JSON.stringify(list));
      return list;
    } catch (e) {
      console.warn('fetchTenants fallback:', e);
    }
  }
  try {
    return JSON.parse(localStorage.getItem(TENANTS_KEY) || '[]');
  } catch (e) {
    return [];
  }
}

function saveTenantsCache(list) {
  try {
    localStorage.setItem(TENANTS_KEY, JSON.stringify(list));
  } catch (e) {}
}

export async function createOrUpdateSchoolOwner({ schoolName, ownerEmail, days = 30, contactPhone = '', academicYear = '2026-2027' }) {
  const email = sanitizeEmail(ownerEmail);
  const tid = `school_${email.replace(/[^a-z0-9]/g, '_')}`;
  const exp = addDaysISO(todayISO(), Number(days || 30));
  const tenantObj = {
    tenantId: tid,
    schoolName: String(schoolName || '').trim(),
    ownerEmail: email,
    planStatus: 'active',
    expireDate: exp,
    contactPhone: String(contactPhone || '').trim(),
    academicYear: String(academicYear || '2026-2027').trim(),
    updatedAt: Date.now()
  };
  const ownerUser = {
    email,
    displayName: tenantObj.schoolName,
    role: 'owner',
    active: true,
    tenantId: tid,
    classIds: [],
    studentIds: []
  };
  if (isFirebaseConfigured && db && navigator.onLine) {
    await setDoc(doc(db, 'tenants', tid), tenantObj, { merge: true });
    await setDoc(doc(db, 'users', email), ownerUser, { merge: true });
  }
  return tenantObj;
}

export function renderFounderPanelHTML(tenants = []) {
  return `
    <div class="topbar">
      <div class="topbar-title">
        <h2>👑 Simple Intl School — Founder Panel</h2>
        <span class="role-pill">Master SaaS</span>
      </div>
      <div class="topbar-actions">
        <button id="f-go-demo" class="btn btn-gold btn-sm">🏫 Owner View စမ်းကြည့်ရန်</button>
        <button id="f-logout" class="btn btn-ghost btn-sm">ထွက်မည်</button>
      </div>
    </div>
    <div class="container">
      <div class="note-box">
        ℹ️ <strong>Cascade သက်တမ်းတိုးစနစ်:</strong> ဤနေရာမှ <strong>ကျောင်းပိုင်ရှင် (School Owner)</strong> အကောင့် တစ်ခုတည်းကိုသာ ဖွင့်/ပိတ်/သက်တမ်းတိုးပေးရန် လိုအပ်ပါသည်။ သက်တမ်းတိုးပေးလိုက်သည်နှင့် ထိုကျောင်းအောက်ရှိ <strong>ဆရာမနှင့် မိဘအကောင့်အားလုံး</strong> အလိုအလျောက် ဆက်လက်အသုံးပြုနိုင်ပါမည်။
      </div>
      <div class="card">
        <div class="card-title">➕ ကျောင်းပိုင်ရှင် (School Owner) အကောင့် အသစ်ဖွင့်ပေးရန်</div>
        <div class="form-grid">
          <div class="field"><label>ကျောင်းအမည် *</label><input id="f-school" placeholder="Apex International School" /></div>
          <div class="field"><label>ကျောင်းပိုင်ရှင် Gmail *</label><input id="f-email" type="email" placeholder="principal@gmail.com" /></div>
          <div class="field"><label>ကျောင်းရုံးခန်းဖုန်း</label><input id="f-phone" placeholder="09-xxxxxxxxx" /></div>
          <div class="field">
            <label>သက်တမ်းကာလ</label>
            <select id="f-days">
              <option value="30">၃၀ ရက် (၁ လ Trial)</option>
              <option value="90">၉၀ ရက် (၃ လ / 1 Term)</option>
              <option value="180">၁၈၀ ရက် (၆ လ)</option>
              <option value="365">၃၆၅ ရက် (၁ နှစ်)</option>
            </select>
          </div>
        </div>
        <button id="f-create" class="btn btn-primary" style="margin-top:10px;">✅ ကျောင်းအကောင့် ဖွင့်ပေးမည်</button>
      </div>

      <div class="card">
        <div class="card-title">
          <span>📋 ကျောင်းပိုင်ရှင်များ စာရင်း (${tenants.length} ကျောင်း)</span>
          <button id="f-refresh" class="btn btn-xs btn-outline">🔄 ပြန်စစ်မည်</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ကျောင်းအမည်</th><th>Owner Gmail</th><th>အခြေအနေ</th><th>သက်တမ်းကုန်ရက်</th><th>စီမံရန်</th></tr>
            </thead>
            <tbody>
              ${tenants.length === 0 ? `<tr><td colspan="5" style="text-align:center; color:#64748b;">ကျောင်းအကောင့် မရှိသေးပါ</td></tr>` : ''}
              ${tenants.map((tn) => {
                const expired = isTenantExpired(tn);
                return `
                  <tr>
                    <td><strong>${escapeHtml(tn.schoolName || tn.businessName || tn.tenantId)}</strong></td>
                    <td>${escapeHtml(tn.ownerEmail || '-')}</td>
                    <td><span class="badge ${expired ? 'badge-expired' : 'badge-ok'}">${expired ? 'EXPIRED' : 'ACTIVE'}</span></td>
                    <td>${escapeHtml(tn.expireDate || '-')}</td>
                    <td style="display:flex; gap:5px; flex-wrap:wrap;">
                      <button class="btn btn-xs btn-outline" data-f-toggle="${escapeHtml(tn.tenantId)}" data-st="${expired ? 'expired' : 'active'}">${expired ? 'ပြန်ဖွင့်မည်' : 'ပိတ်မည်'}</button>
                      <button class="btn btn-xs btn-teal" data-f-ext="${escapeHtml(tn.tenantId)}" data-days="30" data-ex="${escapeHtml(tn.expireDate || todayISO())}">+၃၀ ရက်</button>
                      <button class="btn btn-xs btn-gold" data-f-ext="${escapeHtml(tn.tenantId)}" data-days="365" data-ex="${escapeHtml(tn.expireDate || todayISO())}">+၁ နှစ်</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

export function bindFounderPanelEvents({ root, tenantsRef, onUpdateTenants, onPreviewOwner, onLogout, toast }) {
  const goDemo = root.querySelector('#f-go-demo');
  if (goDemo) goDemo.onclick = onPreviewOwner;
  const logoutBtn = root.querySelector('#f-logout');
  if (logoutBtn) logoutBtn.onclick = onLogout;

  const refBtn = root.querySelector('#f-refresh');
  if (refBtn) {
    refBtn.onclick = async () => {
      const next = await fetchTenants();
      onUpdateTenants(next);
      toast('🔄 ကျောင်းစာရင်း ပြန်ဆွဲပြီးပါပြီ');
    };
  }

  const createBtn = root.querySelector('#f-create');
  if (createBtn) {
    createBtn.onclick = async () => {
      const schoolName = root.querySelector('#f-school').value.trim();
      const ownerEmail = sanitizeEmail(root.querySelector('#f-email').value);
      const contactPhone = root.querySelector('#f-phone').value.trim();
      const days = Number(root.querySelector('#f-days').value || 30);
      if (!schoolName || !ownerEmail.includes('@')) {
        return toast('ကျောင်းအမည်နှင့် မှန်ကန်သော Gmail ထည့်ပါ');
      }
      try {
        const obj = await createOrUpdateSchoolOwner({ schoolName, ownerEmail, days, contactPhone });
        const next = [obj, ...tenantsRef.filter((x) => x.tenantId !== obj.tenantId)];
        saveTenantsCache(next);
        onUpdateTenants(next);
        toast(`✅ "${schoolName}" ဖွင့်လှစ်ပြီး သက်တမ်း ${obj.expireDate} ထိ ပေးပြီးပါပြီ`);
      } catch (e) {
        toast(`Error: ${e.message || e}`);
      }
    };
  }

  root.querySelectorAll('[data-f-toggle]').forEach((btn) => {
    btn.onclick = () => {
      const tid = btn.dataset.fToggle;
      const nextStatus = btn.dataset.st === 'active' ? 'expired' : 'active';
      const next = tenantsRef.map((tn) => (tn.tenantId === tid ? { ...tn, planStatus: nextStatus } : tn));
      saveTenantsCache(next);
      if (isFirebaseConfigured && db && navigator.onLine) {
        setDoc(doc(db, 'tenants', tid), { planStatus: nextStatus }, { merge: true }).catch(() => {});
      }
      onUpdateTenants(next);
      toast(nextStatus === 'active' ? '✅ ကျောင်းအကောင့် ပြန်ဖွင့်ပြီးပါပြီ' : '⛔ ကျောင်းအကောင့် ခေတ္တပိတ်ပြီးပါပြီ');
    };
  });

  root.querySelectorAll('[data-f-ext]').forEach((btn) => {
    btn.onclick = () => {
      const tid = btn.dataset.fExt;
      const addDays = Number(btn.dataset.days || 30);
      const base = (btn.dataset.ex && btn.dataset.ex >= todayISO()) ? btn.dataset.ex : todayISO();
      const newExp = addDaysISO(base, addDays);
      const next = tenantsRef.map((tn) => (tn.tenantId === tid ? { ...tn, planStatus: 'active', expireDate: newExp } : tn));
      saveTenantsCache(next);
      if (isFirebaseConfigured && db && navigator.onLine) {
        setDoc(doc(db, 'tenants', tid), { planStatus: 'active', expireDate: newExp }, { merge: true }).catch(() => {});
      }
      onUpdateTenants(next);
      toast(`✅ သက်တမ်းကို ${newExp} အထိ တိုးပေးပြီးပါပြီ (ဆရာမ/မိဘအားလုံး အော်တိုသက်တမ်းဆက်ပြီး)`);
    };
  });
}

// ============================================================================
// Multi-Tenant SchoolStore (0ms Offline Queue + Cascading Notifications)
// ============================================================================
const SCHOOL_COLLECTIONS = [
  'classes',
  'students',
  'leaves',
  'attendance',
  'events',
  'diary',
  'pickups',
  'messages',
  'fees',
  'audits',
  'notifications'
];

function fsCollectionName(col) {
  if (col === 'tenants') return 'tenants';
  if (col === 'members') return 'users';
  return `school_${col}`;
}

export class SchoolStore {
  constructor(profile, { onUpdate, onNotiTap } = {}) {
    this.profile = profile;
    this.tenantId = profile.tenantId;
    this.onUpdate = onUpdate;
    this.onNotiTap = onNotiTap;
    this.unsubs = [];
    this.state = {
      members: [],        // Firestore: users (scoped by tenantId)
      classes: [],
      students: [],
      leaves: [],
      attendance: [],
      events: [],
      diary: [],
      pickups: [],
      messages: [],
      fees: [],
      audits: [],
      notifications: []
    };

    const saved = localStorage.getItem(`school_data_${this.tenantId}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        Object.keys(this.state).forEach((k) => {
          if (Array.isArray(parsed[k])) this.state[k] = parsed[k];
        });
      } catch (e) {}
    }

    this.seedDefaultsForOwner();
    this.bindCloud();
    if (navigator.onLine) this.flushOfflineQueue();
  }

  save(skipRender = false) {
    try {
      localStorage.setItem(`school_data_${this.tenantId}`, JSON.stringify(this.state));
    } catch (e) {
      console.warn('localStorage quota:', e);
    }
    if (!skipRender && typeof this.onUpdate === 'function') this.onUpdate(false);
  }

  queueKey() {
    return `school_sync_q_${this.tenantId}`;
  }

  getPendingQueue() {
    try {
      return JSON.parse(localStorage.getItem(this.queueKey()) || '[]');
    } catch (e) {
      return [];
    }
  }

  enqueueSync(op) {
    const q = this.getPendingQueue().filter((x) => !(x.col === op.col && x.id === op.id));
    q.push({ ...op, ts: Date.now() });
    try {
      localStorage.setItem(this.queueKey(), JSON.stringify(q));
    } catch (e) {}
  }

  dequeueSync(col, id) {
    const q = this.getPendingQueue().filter((x) => !(x.col === col && x.id === id));
    try {
      localStorage.setItem(this.queueKey(), JSON.stringify(q));
    } catch (e) {}
  }

  async flushOfflineQueue() {
    if (!isFirebaseConfigured || !db || !navigator.onLine) return;
    const pending = this.getPendingQueue();
    if (pending.length === 0) return;
    for (const op of pending) {
      try {
        const colName = fsCollectionName(op.col);
        if (op.type === 'put') {
          await setDoc(doc(db, colName, op.id), op.payload, { merge: true });
        } else if (op.type === 'remove') {
          await deleteDoc(doc(db, colName, op.id));
        }
        this.dequeueSync(op.col, op.id);
      } catch (e) {
        console.warn('Sync retry queued:', op.col, op.id);
      }
    }
    if (typeof this.onUpdate === 'function') this.onUpdate(true);
    this.replayAlerts();
  }

  put(col, id, data, skipRender = false) {
    const payload = col === 'tenants'
      ? { ...data, tenantId: this.tenantId }
      : { ...data, id, tenantId: this.tenantId };

    if (col === 'tenants') {
      this.profile.tenant = { ...(this.profile.tenant || {}), ...payload };
      localStorage.setItem(`school_prof_${this.profile.email}`, JSON.stringify(this.profile));
      this.save(skipRender);
    } else {
      const list = this.state[col] || [];
      const idx = list.findIndex((x) => x.id === id);
      if (idx >= 0) list[idx] = payload;
      else list.unshift(payload);
      this.state[col] = [...list];
      this.save(skipRender);
    }

    if (isFirebaseConfigured && db) {
      this.enqueueSync({ type: 'put', col, id, payload });
      if (navigator.onLine) {
        setDoc(doc(db, fsCollectionName(col), id), payload, { merge: true })
          .then(() => this.dequeueSync(col, id))
          .catch(() => {});
      }
    }
    return payload;
  }

  remove(col, id, skipRender = false) {
    this.state[col] = (this.state[col] || []).filter((x) => x.id !== id);
    this.save(skipRender);
    if (isFirebaseConfigured && db) {
      this.enqueueSync({ type: 'remove', col, id });
      if (navigator.onLine) {
        deleteDoc(doc(db, fsCollectionName(col), id))
          .then(() => this.dequeueSync(col, id))
          .catch(() => {});
      }
    }
  }

  updateTenantMeta(patch) {
    return this.put('tenants', this.tenantId, { ...(this.profile.tenant || {}), ...patch });
  }

  // ---------- Cascading Notification & Audit ----------
  notify(opts = {}) {
    const payload = buildNotificationPayload({
      tenantId: this.tenantId,
      senderEmail: this.profile.email,
      senderName: this.profile.displayName || this.profile.email,
      senderRole: this.profile.role,
      ...opts
    });
    const id = uid('noti');
    return this.put('notifications', id, payload, true);
  }

  markNotiRead(noti) {
    if (!noti || !noti.id) return;
    const me = sanitizeEmail(this.profile.email);
    const readBy = Array.isArray(noti.readBy) ? [...noti.readBy] : [];
    if (!readBy.some((e) => sanitizeEmail(e) === me)) {
      readBy.push(me);
      this.put('notifications', noti.id, { ...noti, readBy });
    }
  }

  markAllNotisRead() {
    const me = sanitizeEmail(this.profile.email);
    const mine = getUserNotifications(this.state.notifications, this.profile, this.state.students);
    let changed = false;
    mine.forEach((n) => {
      if (!isNotiRead(n, me)) {
        const readBy = Array.isArray(n.readBy) ? [...n.readBy, me] : [me];
        this.put('notifications', n.id, { ...n, readBy }, true);
        changed = true;
      }
    });
    if (changed) this.save();
  }

  replayAlerts() {
    flushPendingNotifications(this.state.notifications, this.profile, this.state.students, {
      onOpen: this.onNotiTap,
      maxBurst: 4
    });
  }

  logAudit(action, target = '') {
    this.put('audits', uid('aud'), {
      actorEmail: this.profile.email,
      actorRole: this.profile.role,
      action: String(action || ''),
      target: String(target || ''),
      ts: Date.now()
    }, true);
  }

  // ---------- Targeting Helpers ----------
  getClassById(classId) {
    return this.state.classes.find((c) => c.id === classId) || null;
  }

  getClassName(classId) {
    if (!classId || classId === 'school') return getLang() === 'en' ? 'Whole School' : 'ကျောင်းတစ်ခုလုံး';
    const c = this.getClassById(classId);
    return c ? c.name : classId;
  }

  getStudentById(studentId) {
    return this.state.students.find((s) => s.id === studentId) || null;
  }

  getMyChildren() {
    const me = sanitizeEmail(this.profile.email);
    const ids = new Set(Array.isArray(this.profile.studentIds) ? this.profile.studentIds : []);
    return this.state.students.filter((s) => (
      ids.has(s.id) ||
      (Array.isArray(s.parentEmails) && s.parentEmails.some((e) => sanitizeEmail(e) === me))
    ));
  }

  getMyClasses() {
    if (this.profile.role === 'owner' || this.profile.role === 'founder') return this.state.classes;
    const me = sanitizeEmail(this.profile.email);
    const assigned = new Set(Array.isArray(this.profile.classIds) ? this.profile.classIds : []);
    return this.state.classes.filter((c) => assigned.has(c.id) || sanitizeEmail(c.teacherEmail) === me);
  }

  getTeacherEmailsForClass(classId) {
    const set = new Set();
    const cls = this.getClassById(classId);
    if (cls?.teacherEmail) set.add(sanitizeEmail(cls.teacherEmail));
    this.state.members
      .filter((m) => m.role === 'teacher' && m.active !== false && Array.isArray(m.classIds) && m.classIds.includes(classId))
      .forEach((m) => set.add(sanitizeEmail(m.email)));
    return Array.from(set).filter(Boolean);
  }

  getParentEmailsForStudent(studentId) {
    const s = this.getStudentById(studentId);
    return s && Array.isArray(s.parentEmails) ? s.parentEmails.map(sanitizeEmail).filter(Boolean) : [];
  }

  getParentEmailsForClass(classId) {
    const set = new Set();
    this.state.students
      .filter((s) => s.classId === classId)
      .forEach((s) => (s.parentEmails || []).forEach((e) => set.add(sanitizeEmail(e))));
    return Array.from(set).filter(Boolean);
  }

  // ---------- Starter Sample Data (Only for Brand-New Empty School Owner) ----------
  seedDefaultsForOwner() {
    if (this.profile.role !== 'owner' && this.profile.role !== 'founder') return;
    const flag = `school_seeded_v1_${this.tenantId}`;
    if (localStorage.getItem(flag)) return;
    if (this.state.classes.length > 0 || this.state.students.length > 0) {
      localStorage.setItem(flag, '1');
      return;
    }

    const c1 = `${this.tenantId}_cls_kga`;
    const c2 = `${this.tenantId}_cls_y1b`;
    this.put('classes', c1, { name: 'KG-A', level: 'Kindergarten', room: 'Room 101', teacherEmail: '', officeHours: '08:00 AM - 04:00 PM' }, true);
    this.put('classes', c2, { name: 'Year 1-B', level: 'Primary', room: 'Room 204', teacherEmail: '', officeHours: '08:00 AM - 04:30 PM' }, true);

    const s1 = `${this.tenantId}_stu_1`;
    const s2 = `${this.tenantId}_stu_2`;
    this.put('students', s1, {
      studentCode: 'SIS-001',
      name: 'Su Myat Noe (Sample)',
      classId: c1,
      dob: '2021-04-12',
      parentEmails: [],
      allergies: 'Peanut (မြေပဲ)',
      bloodType: 'O+',
      emergencyPhone: '09-000000001',
      authorizedPickups: 'Daw Aye (Mother) • 09-000000001'
    }, true);
    this.put('students', s2, {
      studentCode: 'SIS-002',
      name: 'Kyaw Min Khant (Sample)',
      classId: c2,
      dob: '2019-09-20',
      parentEmails: [],
      allergies: '',
      bloodType: 'A+',
      emergencyPhone: '09-000000002',
      authorizedPickups: 'U Aung (Father) • 09-000000002'
    }, true);

    this.put('events', `${this.tenantId}_ev_hol1`, {
      scope: 'school',
      kind: 'holiday',
      title: 'Term Break / ကျောင်းပိတ်ရက် (Sample)',
      startDate: addDaysISO(todayISO(), 10),
      endDate: addDaysISO(todayISO(), 12),
      description: 'Sample school holiday announcement. Edit or delete anytime.',
      dressCode: '',
      rsvpRequired: false,
      rsvps: {},
      reads: {},
      postedBy: this.profile.email,
      postedRole: 'owner',
      createdAt: Date.now()
    }, true);

    this.put('events', `${this.tenantId}_ev_act1`, {
      scope: 'school',
      kind: 'activity',
      title: 'Annual Sports Day (Sample)',
      startDate: addDaysISO(todayISO(), 7),
      endDate: addDaysISO(todayISO(), 7),
      description: 'Morning sports & parent relay games at the school field. Please bring water bottles.',
      dressCode: 'School PE Uniform & Sneakers',
      rsvpRequired: true,
      rsvps: {},
      reads: {},
      postedBy: this.profile.email,
      postedRole: 'owner',
      createdAt: Date.now()
    }, true);

    localStorage.setItem(flag, '1');
    this.save(true);
  }

  // ---------- Realtime Cloud Sync ----------
  bindCloud() {
    if (!isFirebaseConfigured || !db) return;

    // 1. Live Cascade Subscription Watcher (Founder renews -> Owner/Teacher/Parent unlock live!)
    if (this.tenantId !== 'founder_master') {
      this.unsubs.push(onSnapshot(doc(db, 'tenants', this.tenantId), (snap) => {
        if (!snap.exists()) return;
        if (this.getPendingQueue().some((p) => p.col === 'tenants')) return;
        this.profile.tenant = snap.data();
        localStorage.setItem(`school_prof_${this.profile.email}`, JSON.stringify(this.profile));
        if (typeof this.onUpdate === 'function') this.onUpdate(true);
      }, (err) => console.warn('tenant sync:', err)));

      // Watch own user doc (deactivation / class reassignment takes effect live)
      this.unsubs.push(onSnapshot(doc(db, 'users', this.profile.email), (snap) => {
        if (!snap.exists()) return;
        const u = snap.data();
        this.profile.active = u.active !== false;
        this.profile.role = u.role || this.profile.role;
        this.profile.classIds = Array.isArray(u.classIds) ? u.classIds : [];
        this.profile.studentIds = Array.isArray(u.studentIds) ? u.studentIds : [];
        localStorage.setItem(`school_prof_${this.profile.email}`, JSON.stringify(this.profile));
        if (typeof this.onUpdate === 'function') this.onUpdate(true);
      }, (err) => console.warn('user sync:', err)));
    }

    // 2. Members list (users scoped to this school)
    if (this.profile.role === 'owner' || this.profile.role === 'teacher' || this.profile.role === 'founder') {
      const qMembers = query(collection(db, 'users'), where('tenantId', '==', this.tenantId));
      this.unsubs.push(onSnapshot(qMembers, (snap) => {
        if (this.getPendingQueue().some((p) => p.col === 'members')) return;
        this.state.members = snap.docs.map((d) => ({ id: d.id, email: d.id, ...d.data() }));
        this.save(true);
        if (typeof this.onUpdate === 'function') this.onUpdate(true);
      }, (err) => console.warn('members sync:', err)));
    }

    // 3. All school_* collections
    SCHOOL_COLLECTIONS.forEach((col) => {
      const qCol = query(collection(db, fsCollectionName(col)), where('tenantId', '==', this.tenantId));
      this.unsubs.push(onSnapshot(qCol, (snap) => {
        if (this.getPendingQueue().some((p) => p.col === col)) return;
        const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (col === 'notifications') docs.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        if (col === 'messages' || col === 'audits') docs.sort((a, b) => Number(b.ts || b.createdAt || 0) - Number(a.ts || a.createdAt || 0));
        this.state[col] = docs;
        this.save(true);
        if (col === 'notifications' || col === 'students') {
          this.replayAlerts();
        }
        if (typeof this.onUpdate === 'function') this.onUpdate(true);
      }, (err) => console.warn(`${col} sync:`, err)));
    });
  }

  destroy() {
    this.unsubs.forEach((u) => {
      try { u(); } catch (e) {}
    });
    this.unsubs = [];
  }
}

// ============================================================================
// Multi-Sheet Excel Export (.xlsx)
// ============================================================================
export async function exportSchoolExcel(store, startDate = monthStartISO(), endDate = todayISO()) {
  const wb = XLSX.utils.book_new();
  const sName = store.profile?.tenant?.schoolName || 'Simple Intl School';
  const inRange = (d) => (!startDate || d >= startDate) && (!endDate || d <= endDate);

  const classes = store.state.classes;
  const students = store.state.students;
  const members = store.state.members;
  const leaves = store.state.leaves.filter((l) => inRange(l.startDate));
  const att = store.state.attendance.filter((a) => inRange(a.date));
  const events = store.state.events;
  const fees = store.state.fees;
  const audits = store.state.audits;

  const totalFees = fees.reduce((a, f) => a + Number(f.amount || 0), 0);
  const totalPaid = fees.reduce((a, f) => a + Number(f.paid || 0), 0);

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    [`${sName} — School Report (${startDate} ~ ${endDate})`],
    [],
    ['Metric', 'Value'],
    ['Total Classes', classes.length],
    ['Total Students', students.length],
    ['Active Teachers', members.filter((m) => m.role === 'teacher' && m.active !== false).length],
    ['Active Parents', members.filter((m) => m.role === 'parent' && m.active !== false).length],
    ['Leave Requests (Period)', leaves.length],
    ['Pending Leaves', leaves.filter((l) => l.status === 'pending').length],
    ['Attendance Records (Period)', att.length],
    ['Total Fees Billed (Ks)', totalFees],
    ['Total Fees Paid (Ks)', totalPaid],
    ['Total Balance Due (Ks)', Math.max(0, totalFees - totalPaid)]
  ]), 'Summary');

  const stuRows = [['Code', 'Name', 'Class', 'DOB', 'Parent Emails', 'Allergies', 'Blood Type', 'Emergency Phone', 'Authorized Pickups']];
  students.forEach((s) => {
    stuRows.push([s.studentCode || '', s.name, store.getClassName(s.classId), s.dob || '', (s.parentEmails || []).join(', '), s.allergies || '', s.bloodType || '', s.emergencyPhone || '', s.authorizedPickups || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(stuRows), 'Students');

  const leaveRows = [['Start', 'End', 'Days', 'Student', 'Class', 'Type', 'Half Day', 'Reason', 'Status', 'Reviewed By', 'Review Note']];
  leaves.forEach((l) => {
    const stu = store.getStudentById(l.studentId);
    leaveRows.push([l.startDate, l.endDate, daysBetweenInclusive(l.startDate, l.endDate), stu?.name || l.studentId, store.getClassName(l.classId), l.type, l.halfDay || 'Full', l.reason || '', l.status, l.reviewedBy || '', l.reviewNote || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(leaveRows), 'Leaves');

  const attRows = [['Date', 'Class', 'Student', 'Status', 'Marked By', 'Note']];
  att.forEach((a) => {
    const stu = store.getStudentById(a.studentId);
    attRows.push([a.date, store.getClassName(a.classId), stu?.name || a.studentId, a.status, a.markedBy || '', a.note || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(attRows), 'Attendance');

  const evRows = [['Kind', 'Scope', 'Start Date', 'End Date', 'Title', 'Dress Code', 'Going', 'Not Going', 'Read Count']];
  events.forEach((e) => {
    const rsvps = Object.values(e.rsvps || {});
    evRows.push([e.kind, store.getClassName(e.scope), e.startDate, e.endDate || e.startDate, e.title, e.dressCode || '', rsvps.filter((v) => v === 'going').length, rsvps.filter((v) => v === 'no').length, Object.keys(e.reads || {}).length]);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(evRows), 'Events_Holidays');

  const feeRows = [['Term', 'Fee Type', 'Student', 'Class', 'Amount (Ks)', 'Paid (Ks)', 'Balance (Ks)', 'Due Date', 'Status', 'Note']];
  fees.forEach((f) => {
    const stu = store.getStudentById(f.studentId);
    const bal = Math.max(0, Number(f.amount || 0) - Number(f.paid || 0));
    feeRows.push([f.term || '', f.feeType || '', stu?.name || f.studentId, store.getClassName(stu?.classId || ''), Number(f.amount || 0), Number(f.paid || 0), bal, f.dueDate || '', bal === 0 ? 'Paid' : 'Due', f.note || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(feeRows), 'Fees');

  const audRows = [['Timestamp', 'Actor', 'Role', 'Action', 'Target']];
  audits.slice(0, 500).forEach((au) => {
    audRows.push([formatTimestamp(au.ts), au.actorEmail || '', au.actorRole || '', au.action || '', au.target || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(audRows), 'Audit_Log');

  const fileName = `SimpleIntlSchool_${todayISO()}.xlsx`;
  if (Capacitor.isNativePlatform()) {
    const b64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
    const saved = await Filesystem.writeFile({ path: fileName, data: b64, directory: Directory.Cache });
    await Share.share({ title: fileName, url: saved.uri, dialogTitle: 'Excel Report Export' });
  } else {
    XLSX.writeFile(wb, fileName);
  }
}

// ---------- Subscription Expired / Deactivated Screens ----------
export function renderExpiredScreen({ root, profile, onLogout, toast, lang = getLang() }) {
  const isOwner = profile?.role === 'owner';
  root.innerHTML = `
    <div class="login-wrap">
      <div class="login-card" style="text-align:left; max-width:480px;">
        <h1 style="text-align:center;">${escapeHtml(isOwner ? t('expiredOwnerTitle', lang) : t('expiredMemberTitle', lang))}</h1>
        <p style="text-align:center;">${escapeHtml(isOwner ? t('expiredOwnerMsg', lang) : t('expiredMemberMsg', lang))}</p>
        ${isOwner
          ? renderOwnerRenewalCardHTML(lang)
          : renderSchoolOfficeCardHTML({ schoolName: profile?.tenant?.schoolName || '', schoolPhone: profile?.tenant?.contactPhone || '', lang })}
        <button id="exp-logout" class="btn btn-primary btn-block">${escapeHtml(t('logout', lang))}</button>
      </div>
    </div>
  `;
  bindGuideEvents(root, toast, profile?.role || 'parent', lang);
  root.querySelector('#exp-logout').onclick = onLogout;
}

export function renderDeactivatedScreen({ root, profile, onLogout, toast, lang = getLang() }) {
  const isEn = lang === 'en';
  root.innerHTML = `
    <div class="login-wrap">
      <div class="login-card" style="text-align:left; max-width:460px;">
        <h1 style="text-align:center;">⛔ ${isEn ? 'Account Deactivated' : 'အကောင့် ခေတ္တပိတ်ထားပါသည်'}</h1>
        <p style="text-align:center;">${isEn ? 'Your school access has been paused by the school administrator.' : 'ဤအကောင့်ကို ကျောင်းပိုင်ရှင် / ရုံးခန်းမှ ယာယီပိတ်ထားပါသည်။'}</p>
        ${renderSchoolOfficeCardHTML({ schoolName: profile?.tenant?.schoolName || '', schoolPhone: profile?.tenant?.contactPhone || '', lang })}
        <button id="deact-logout" class="btn btn-primary btn-block">${escapeHtml(t('logout', lang))}</button>
      </div>
    </div>
  `;
  bindGuideEvents(root, toast, 'parent', lang);
  root.querySelector('#deact-logout').onclick = onLogout;
}

// END OF src/core.js
