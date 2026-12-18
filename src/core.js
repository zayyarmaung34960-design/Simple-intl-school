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
// Simple Intl School v2.0 — Core Engine (src/core.js)
//   - No-OTP Auth: Founder = Google-Only; Owner/Operator/Teacher/Parent =
//     Google + ID/Password with Unified `users` Profile Document (`authUid` + `loginId`)
//   - 5-Attempt 15-Min Account Lockout & Role-Based Session Timeout
//   - Founder Panel: Unlimited Owner Accounts, Strict Email Validation,
//     Confirm-Only Soft Delete (30-Day Trash & Restore, NO Password/OTP)
//   - Operator Permission Matrix & Owner-Only Guards
//   - Fee/Payroll Effective Date Versioning, Integer MMK Accuracy,
//     Duplicate Payment & KPay txRefId Guard, Master Financial Ledger
//   - Offline Draft Save, Pending Sync Queue, Immutable Audit Log & Excel/PDF
// ============================================================================

export const FOUNDER_EMAIL = 'zayyarmaung34960@gmail.com';
export const SESSION_KEY = 'school_session_v1';
export const TENANTS_KEY = 'school_tenants_v1';
export const LOCKOUT_MAX_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export const DEFAULT_OPERATOR_PERMS = {
  students: true,
  staff: true,
  leaves: true,
  attendance: true,
  calendar: true,
  fees: true,
  expenses: true,
  reports: true
};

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

// ---------- Strict Integer MMK & Date Utilities ----------
export function toIntMMK(val) {
  const n = Number(String(val ?? 0).replace(/,/g, '').trim());
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

export const formatKs = (n) => `${toIntMMK(n).toLocaleString('en-US')} Ks`;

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
  if (tenant.deleted === true) return true;
  if (tenant.planStatus === 'expired') return true;
  if (tenant.expireDate && /^\d{4}-\d{2}-\d{2}$/.test(tenant.expireDate)) {
    return tenant.expireDate < todayISO();
  }
  return false;
}

export function formatTimestamp(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts));
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hh = d.getHours();
  const ap = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${String(hh).padStart(2, '0')}:${mi} ${ap}`;
}

// ---------- Strict Input Validation (Email / Phone / Amount / Date) ----------
export function validateEmailStrict(raw, lang = getLang()) {
  const en = lang === 'en';
  const email = sanitizeEmail(raw);
  if (!email) return en ? 'Please enter an email address' : 'Gmail လိပ်စာ ဖြည့်သွင်းပါ';
  if (/\s/.test(email)) return en ? 'Email cannot contain spaces' : 'Gmail ထဲတွင် Space မပါရပါ';
  if (email.endsWith('@gmail.co') || email.endsWith('@gmai.com') || email.endsWith('@gamil.com') || email.endsWith('@gmial.com')) {
    return en
      ? 'Possible Gmail typo detected — please type the full @gmail.com address'
      : 'Gmail စာလုံးပေါင်း မှားနေပါသည် (@gmail.com ဟု အပြည့်အစုံ ရိုက်ထည့်ပါ)';
  }
  const parts = email.split('@');
  if (parts.length !== 2 || parts[0].length < 3) {
    return en
      ? 'Email username is too short (at least 3 characters before @)'
      : 'Gmail ရှေ့စာလုံး မပြည့်စုံပါ (အနည်းဆုံး ၃ လုံး ရှိရပါမည်)';
  }
  const regex = /^[a-z0-9._%+-]{3,}@[a-z0-9.-]+\.[a-z]{2,}$/;
  if (!regex.test(email)) {
    return en
      ? 'Invalid email format (e.g. principal@gmail.com)'
      : 'Gmail ပုံစံ မမှန်ကန်ပါ — ဥပမာ principal@gmail.com ဟု ရိုက်ထည့်ပါ';
  }
  return '';
}

export function validateMyanmarPhone(raw, lang = getLang()) {
  const en = lang === 'en';
  const digits = String(raw || '').replace(/[\s\-+]/g, '');
  if (!digits) return '';
  if (!/^(09|959)\d{7,9}$/.test(digits)) {
    return en
      ? 'Invalid phone format — use 09xxxxxxxxx (9-11 digits)'
      : 'ဖုန်းနံပါတ် မှားယွင်းနေပါသည် — 09 ဖြင့်စသော ဂဏန်း ၉ မှ ၁၁ လုံး ရိုက်ထည့်ပါ';
  }
  return '';
}

export function validatePositiveAmount(val, lang = getLang()) {
  const en = lang === 'en';
  const num = toIntMMK(val);
  if (num <= 0) return en ? 'Amount must be greater than 0' : 'ငွေပမာဏသည် 0 ထက် ကြီးရပါမည်';
  return '';
}

export function validateDateRange(startISO, endISO, lang = getLang()) {
  const en = lang === 'en';
  if (!startISO) return en ? 'Please select start date' : 'စတင်ရက် ရွေးချယ်ပါ';
  if (endISO && endISO < startISO) {
    return en ? 'End date cannot be earlier than start date' : 'ပြီးဆုံးရက်သည် စတင်ရက်ထက် စော၍ မရပါ';
  }
  return '';
}

// ---------- Password Hashing & No-OTP Account Lockout / Session Timeout ----------
export async function hashPassword(raw) {
  const text = `SIS_V2::${String(raw || '')}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) {}
  // Deterministic fallback hash when WebCrypto unavailable
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fb_${(h >>> 0).toString(16)}`;
}

function lockoutKey(id) {
  return `school_lockout_${sanitizeEmail(id).replace(/[^a-z0-9]/g, '_')}`;
}

export function getLockoutState(loginId) {
  try {
    const data = JSON.parse(localStorage.getItem(lockoutKey(loginId)) || '{}');
    if (data.until && Date.now() < data.until) {
      return { locked: true, attempts: data.attempts || LOCKOUT_MAX_ATTEMPTS, remainingMs: data.until - Date.now() };
    }
    if (data.until && Date.now() >= data.until) {
      localStorage.removeItem(lockoutKey(loginId));
      return { locked: false, attempts: 0, remainingMs: 0 };
    }
    return { locked: false, attempts: Number(data.attempts || 0), remainingMs: 0 };
  } catch (e) {
    return { locked: false, attempts: 0, remainingMs: 0 };
  }
}

export function recordFailedPasswordAttempt(loginId) {
  const cur = getLockoutState(loginId);
  const attempts = cur.attempts + 1;
  const payload = attempts >= LOCKOUT_MAX_ATTEMPTS
    ? { attempts, until: Date.now() + LOCKOUT_DURATION_MS }
    : { attempts, until: 0 };
  try { localStorage.setItem(lockoutKey(loginId), JSON.stringify(payload)); } catch (e) {}
  return getLockoutState(loginId);
}

export function clearLockout(loginId) {
  try { localStorage.removeItem(lockoutKey(loginId)); } catch (e) {}
}

export function getSessionTimeoutMs(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'founder' || r === 'owner' || r === 'operator') return 45 * 60 * 1000;
  return 24 * 60 * 60 * 1000;
}

// ---------- Operator Permission Matrix & Owner-Only Guards ----------
export function isOwnerOnly(profile) {
  const r = String(profile?.role || '').toLowerCase();
  return r === 'owner' || r === 'founder';
}

export function canOperatorDo(profile, permKey) {
  const r = String(profile?.role || '').toLowerCase();
  if (r === 'owner' || r === 'founder') return true;
  if (r !== 'operator') return false;
  const perms = profile?.operatorPermissions || DEFAULT_OPERATOR_PERMS;
  return perms[permKey] !== false;
}

// ---------- Effective Date Versioning & Duplicate Payment Protection ----------
export function getEffectiveRate(rateVersions = [], { targetType, targetId, asOfDate = todayISO() } = {}) {
  const list = (Array.isArray(rateVersions) ? rateVersions : [])
    .filter((r) => !r.deleted && r.targetType === targetType && r.targetId === targetId && String(r.effectiveDate || '') <= String(asOfDate))
    .sort((a, b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate)) || Number(b.createdAt || 0) - Number(a.createdAt || 0));
  return list[0] || null;
}

export function checkDuplicatePayment(existingList = [], { studentId = '', teacherEmail = '', periodKey = '', txRefId = '', excludeId = '' } = {}) {
  const cleanRef = String(txRefId || '').trim().toUpperCase();
  const cleanTeacher = sanitizeEmail(teacherEmail);
  for (const item of existingList) {
    if (!item || item.deleted || item.id === excludeId) continue;
    if (cleanRef && item.txRefId && String(item.txRefId).trim().toUpperCase() === cleanRef) {
      return { duplicate: true, reason: 'txRefId', existing: item };
    }
    if (studentId && periodKey && item.studentId === studentId && item.periodKey === periodKey && (item.status === 'paid' || item.status === 'verified')) {
      return { duplicate: true, reason: 'student_period', existing: item };
    }
    if (cleanTeacher && periodKey && sanitizeEmail(item.teacherEmail) === cleanTeacher && item.periodKey === periodKey && (item.status === 'paid' || item.status === 'verified')) {
      return { duplicate: true, reason: 'teacher_period', existing: item };
    }
  }
  return { duplicate: false, reason: '', existing: null };
}

export function computeMasterLedger(store, startDate = monthStartISO(), endDate = todayISO()) {
  const inRange = (d) => (!startDate || String(d || '') >= startDate) && (!endDate || String(d || '') <= endDate);
  const fees = store.getActiveList('fees').filter((f) => inRange(f.paidDate || f.dueDate || todayISO()));
  const payroll = store.getActiveList('payroll').filter((p) => inRange(p.paidDate || p.createdDate || todayISO()));
  const expenses = store.getActiveList('expenses').filter((e) => inRange(e.date || todayISO()));

  let incomeKPay = 0;
  let incomeBank = 0;
  let incomeCash = 0;
  fees.forEach((f) => {
    const paidAmt = toIntMMK(f.paid);
    if (paidAmt <= 0) return;
    const method = String(f.paymentMethod || 'cash').toLowerCase();
    if (method === 'kpay') incomeKPay += paidAmt;
    else if (method === 'bank') incomeBank += paidAmt;
    else incomeCash += paidAmt;
  });

  const totalIncome = incomeKPay + incomeBank + incomeCash;
  const totalPayroll = payroll
    .filter((p) => p.status === 'paid')
    .reduce((sum, p) => sum + toIntMMK(p.netPay), 0);
  const totalGeneralExpenses = expenses.reduce((sum, e) => sum + toIntMMK(e.amount), 0);
  const totalExpense = totalPayroll + totalGeneralExpenses;
  const netBalance = totalIncome - totalExpense;

  return {
    incomeKPay,
    incomeBank,
    incomeCash,
    totalIncome,
    totalPayroll,
    totalGeneralExpenses,
    totalExpense,
    netBalance
  };
}

// ---------- Offline Form Draft Auto-Save ----------
export function saveFormDraft(key, data) {
  try {
    localStorage.setItem(`school_draft_${key}`, JSON.stringify({ data, savedAt: Date.now() }));
  } catch (e) {}
}

export function loadFormDraft(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(`school_draft_${key}`) || 'null');
    return raw ? raw.data : null;
  } catch (e) {
    return null;
  }
}

export function clearFormDraft(key) {
  try { localStorage.removeItem(`school_draft_${key}`); } catch (e) {}
}

// ---------- Printable PDF Receipt / Salary Slip Modal ----------
export function openPrintableReceiptModal({ title = 'Receipt', schoolName = '', receiptNo = '', lines = [], totalLabel = '', totalValue = '', footer = '', lang = getLang() } = {}) {
  const en = lang === 'en';
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-box" id="print-receipt-box">
      <div class="card-title">
        <span>🧾 ${escapeHtml(title)}</span>
        <button id="pr-close" class="btn btn-xs btn-outline">${escapeHtml(t('close', lang))}</button>
      </div>
      <div style="border:1.5px solid #cbd5e1; border-radius:12px; padding:14px; background:#fff;">
        <div style="text-align:center; border-bottom:1.5px dashed #cbd5e1; padding-bottom:8px; margin-bottom:10px;">
          <div style="font-size:15px; font-weight:800; color:#0f2957;">🎓 ${escapeHtml(schoolName || 'Simple Intl School')}</div>
          <div style="font-size:12px; color:#475569; font-weight:700;">${escapeHtml(title)}</div>
          ${receiptNo ? `<div style="font-size:11px; color:#64748b;">No: ${escapeHtml(receiptNo)}</div>` : ''}
        </div>
        ${lines.map(([k, v]) => `
          <div style="display:flex; justify-content:space-between; gap:8px; padding:5px 0; border-bottom:1px dotted #e2e8f0; font-size:12.5px;">
            <span style="color:#64748b;">${escapeHtml(k)}</span>
            <strong style="text-align:right; color:#0f172a;">${escapeHtml(v)}</strong>
          </div>
        `).join('')}
        ${totalLabel ? `
          <div style="display:flex; justify-content:space-between; gap:8px; padding:9px 0 4px; font-size:14.5px; color:#0f2957;">
            <strong>${escapeHtml(totalLabel)}</strong>
            <strong>${escapeHtml(totalValue)}</strong>
          </div>
        ` : ''}
        ${footer ? `<div style="margin-top:8px; font-size:11px; color:#64748b; text-align:center;">${escapeHtml(footer)}</div>` : ''}
      </div>
      <div style="display:flex; gap:7px; margin-top:11px;">
        <button id="pr-print" class="btn btn-primary btn-sm" style="flex:1;">🖨️ ${en ? 'Print / Save PDF' : 'PDF ထုတ် / Print'}</button>
        <button id="pr-copy" class="btn btn-outline btn-sm">${en ? '📋 Copy Text' : '📋 Copy ကူး'}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#pr-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
  modal.querySelector('#pr-print').onclick = () => {
    const html = modal.querySelector('#print-receipt-box').innerHTML;
    const w = window.open('', '_blank', 'width=520,height=700');
    if (w) {
      w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:'Pyidaungsu','Noto Sans Myanmar',sans-serif;padding:18px;}button{display:none!important;}</style></head><body>${html}</body></html>`);
      w.document.close();
      w.focus();
      setTimeout(() => w.print(), 250);
    } else {
      window.print();
    }
  };
  modal.querySelector('#pr-copy').onclick = async () => {
    const txt = [
      `${schoolName || 'Simple Intl School'} — ${title}`,
      receiptNo ? `No: ${receiptNo}` : '',
      ...lines.map(([k, v]) => `${k}: ${v}`),
      totalLabel ? `${totalLabel}: ${totalValue}` : '',
      footer || ''
    ].filter(Boolean).join('\n');
    try { await navigator.clipboard.writeText(txt); } catch (e) {}
  };
}

// Client-side photo resize/compression for medical certs, KPay slips & posters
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

// ---------- Auth Wrappers (No-OTP: Founder Google-Only; Others Google + ID/Password) ----------
export function bindAuthListener(cb) {
  if (!auth) return () => {};
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogleFlow() {
  if (!isFirebaseConfigured) {
    const u = { uid: 'local_founder', email: FOUNDER_EMAIL, displayName: 'App Founder (Local Mode)', authMethod: 'google' };
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ...u, loginAt: Date.now(), lastActiveAt: Date.now() }));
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
    uid: fbUser.uid || '',
    email: sanitizeEmail(fbUser.email),
    displayName: fbUser.displayName || sanitizeEmail(fbUser.email).split('@')[0],
    authMethod: 'google',
    loginAt: Date.now(),
    lastActiveAt: Date.now()
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(userObj));
  return userObj;
}

export async function signInWithIdPassword({ loginId, password, lang = getLang() }) {
  const en = lang === 'en';
  const cleanId = sanitizeEmail(loginId);
  const rawPwd = String(password || '');
  if (!cleanId || !rawPwd) {
    throw new Error(en ? 'Enter both ID/Email and Password' : 'ID (သို့ Gmail) နှင့် Password နှစ်ခုလုံး ရိုက်ထည့်ပါ');
  }
  if (cleanId === FOUNDER_EMAIL.toLowerCase()) {
    throw new Error(en ? 'App Founder must sign in with Google Account only.' : 'App Founder သည် Google Account တစ်မျိုးတည်းဖြင့်သာ ဝင်ရောက်နိုင်ပါသည်။');
  }

  const lock = getLockoutState(cleanId);
  if (lock.locked) {
    const mins = Math.max(1, Math.ceil(lock.remainingMs / 60000));
    throw new Error(en
      ? `Account temporarily locked due to failed attempts. Try again in ${mins} min.`
      : `Password ၅ ကြိမ် မှားယွင်းသဖြင့် ယာယီပိတ်ထားပါသည် — ${mins} မိနစ်အကြာ ပြန်ကြိုးစားပါ`);
  }

  let matchedUser = null;
  if (isFirebaseConfigured && db && navigator.onLine) {
    try {
      const byDoc = await getDoc(doc(db, 'users', cleanId));
      if (byDoc.exists()) {
        matchedUser = { id: byDoc.id, ...byDoc.data() };
      } else {
        const qByLogin = query(collection(db, 'users'), where('loginId', '==', cleanId));
        const snap = await getDocs(qByLogin);
        if (!snap.empty) {
          const d = snap.docs[0];
          matchedUser = { id: d.id, ...d.data() };
        }
      }
    } catch (err) {
      console.warn('ID+Password cloud lookup fallback:', err);
    }
  }

  if (!matchedUser) {
    try {
      const cached = localStorage.getItem(`school_prof_${cleanId}`);
      if (cached) matchedUser = JSON.parse(cached);
    } catch (e) {}
  }

  if (!matchedUser) {
    recordFailedPasswordAttempt(cleanId);
    throw new Error(en ? 'Account ID not found. Contact your school office.' : 'ဤ ID / Gmail ကို မတွေ့ပါ — ကျောင်းရုံးခန်းသို့ ဆက်သွယ်ပါ');
  }
  if (matchedUser.role === 'founder') {
    throw new Error(en ? 'App Founder must sign in with Google Account only.' : 'App Founder သည် Google Account တစ်မျိုးတည်းဖြင့်သာ ဝင်ရောက်နိုင်ပါသည်။');
  }
  if (!matchedUser.passwordHash) {
    throw new Error(en ? 'Password login is not enabled for this account yet. Sign in with Google or ask Owner to set a password.' : 'ဤအကောင့်တွင် Password မသတ်မှတ်ရသေးပါ — Google ဖြင့်ဝင်ပါ သို့မဟုတ် ကျောင်းပိုင်ရှင်ထံ Password သတ်မှတ်ခိုင်းပါ');
  }

  const inputHash = await hashPassword(rawPwd);
  if (inputHash !== matchedUser.passwordHash) {
    const nextLock = recordFailedPasswordAttempt(cleanId);
    const left = Math.max(0, LOCKOUT_MAX_ATTEMPTS - nextLock.attempts);
    throw new Error(nextLock.locked
      ? (en ? 'Too many wrong passwords. Account locked for 15 minutes.' : 'Password ၅ ကြိမ်မှားသဖြင့် ၁၅ မိနစ် ယာယီ Lock ချလိုက်ပါပြီ')
      : (en ? `Incorrect password (${left} attempt(s) left).` : `Password မှားနေပါသည် (ကျန် ${left} ကြိမ်)`));
  }

  clearLockout(cleanId);
  const email = sanitizeEmail(matchedUser.email || matchedUser.id || cleanId);
  const userObj = {
    uid: matchedUser.authUid || '',
    email,
    loginId: matchedUser.loginId || email,
    displayName: matchedUser.displayName || email.split('@')[0],
    authMethod: 'password',
    loginAt: Date.now(),
    lastActiveAt: Date.now()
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

// ---------- Unified `users` Profile Resolver (authUid + loginId linked in 1 doc) ----------
export async function resolveProfile(user) {
  const email = sanitizeEmail(user?.email);
  const authUid = String(user?.uid || '').trim();
  const displayName = String(user?.displayName || email.split('@')[0] || 'User').trim();

  if (email === FOUNDER_EMAIL.toLowerCase()) {
    const founderProf = {
      email,
      authUid,
      loginId: email,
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
    // Ensure Founder unified profile exists in Firestore for Rules verification
    if (isFirebaseConfigured && db && navigator.onLine && authUid) {
      setDoc(doc(db, 'users', email), {
        email,
        authUid,
        loginId: email,
        displayName: founderProf.displayName,
        role: 'founder',
        active: true,
        tenantId: 'founder_master',
        updatedAt: Date.now()
      }, { merge: true }).catch(() => {});
    }
    return founderProf;
  }

  const cacheKey = `school_prof_${email}`;
  const cached = localStorage.getItem(cacheKey);

  if (isFirebaseConfigured && db && navigator.onLine) {
    try {
      const result = await Promise.race([
        (async () => {
          const uRef = doc(db, 'users', email);
          let uSnap = await getDoc(uRef);
          let docId = email;

          // Unified lookup fallback: if created by loginId first, merge under same doc
          if (!uSnap.exists() && user?.loginId && sanitizeEmail(user.loginId) !== email) {
            const altId = sanitizeEmail(user.loginId);
            const altSnap = await getDoc(doc(db, 'users', altId));
            if (altSnap.exists()) {
              uSnap = altSnap;
              docId = altId;
            }
          }

          if (uSnap.exists()) {
            const uData = uSnap.data();
            // Auto-link Google authUid into the single unified profile document
            if (authUid && uData.authUid !== authUid) {
              setDoc(doc(db, 'users', docId), { authUid, email, updatedAt: Date.now() }, { merge: true }).catch(() => {});
            }
            const tSnap = await getDoc(doc(db, 'tenants', uData.tenantId));
            const tenant = tSnap.exists() ? tSnap.data() : null;
            const prof = {
              id: docId,
              email,
              authUid: authUid || uData.authUid || '',
              loginId: uData.loginId || email,
              displayName: uData.displayName || displayName,
              role: uData.role || 'parent',
              active: uData.active !== false && uData.deleted !== true,
              tenantId: uData.tenantId,
              phone: uData.phone || '',
              officeHours: uData.officeHours || '',
              kpayPhone: uData.kpayPhone || '',
              kpayName: uData.kpayName || '',
              kpayVerified: Boolean(uData.kpayVerified),
              baseSalary: toIntMMK(uData.baseSalary),
              operatorPermissions: uData.operatorPermissions || (uData.role === 'operator' ? { ...DEFAULT_OPERATOR_PERMS } : null),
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
            academicYear: '2026-2027',
            attendanceCutoffTime: '09:30',
            pickupCutoffTime: '16:00',
            dropoffMode: 'daily',
            deleted: false
          };
          const newUser = {
            email,
            authUid,
            loginId: email,
            displayName,
            role: 'owner',
            active: true,
            deleted: false,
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
        new Promise((_, reject) => setTimeout(() => reject(new Error('profile_timeout')), 4500))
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

  const localTid = `school_${email.replace(/[^a-z0-9]/g, '_')}`;
  return {
    email,
    authUid,
    loginId: email,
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
      academicYear: '2026-2027',
      attendanceCutoffTime: '09:30',
      pickupCutoffTime: '16:00',
      dropoffMode: 'daily',
      deleted: false
    }
  };
}

// ---------- Master Multi-App Founder Helpers (Controls ALL Connected Apps!) ----------
export const APP_CATALOG = [
  { id: 'school', label: '🎓 Simple Intl School', short: 'School', badge: 'badge-activity', prefix: 'school' },
  { id: 'rice_pos', label: '🌾 Rice Shop POS', short: 'Rice POS', badge: 'badge-ok', prefix: 'tenant' },
  { id: 'kids_pos', label: '👕 Kids Clothing POS', short: 'Kids POS', badge: 'badge-holiday', prefix: 'tenant' },
  { id: 'bag_pos', label: '👜 Bag Shop POS', short: 'Bag POS', badge: 'badge-exam', prefix: 'tenant' },
  { id: 'fish_pos', label: '🐟 Fish / General POS', short: 'Other POS', badge: 'badge-pending', prefix: 'tenant' }
];

const founderUi = {
  appFilter: 'all',
  search: ''
};

export function detectTenantAppType(tn) {
  if (!tn) return 'fish_pos';
  if (tn.appType && APP_CATALOG.some((a) => a.id === tn.appType)) return tn.appType;
  const tid = String(tn.tenantId || '').toLowerCase();
  const nm = String(tn.schoolName || tn.businessName || tn.shopName || '').toLowerCase();
  if (tid.startsWith('school_') || tn.schoolName || nm.includes('school')) return 'school';
  if (tid.includes('rice') || nm.includes('rice') || nm.includes('ဆန်')) return 'rice_pos';
  if (tid.includes('kids') || nm.includes('kids') || nm.includes('ကလေး')) return 'kids_pos';
  if (tid.includes('bag') || nm.includes('bag') || nm.includes('အိတ်')) return 'bag_pos';
  return 'fish_pos';
}

function appMeta(appType) {
  return APP_CATALOG.find((a) => a.id === appType) || APP_CATALOG[APP_CATALOG.length - 1];
}

export async function fetchTenants() {
  if (isFirebaseConfigured && db && navigator.onLine) {
    try {
      const snap = await Promise.race([
        getDocs(collection(db, 'tenants')),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4500))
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

export async function createOrUpdateSchoolOwner({
  schoolName,
  ownerEmail,
  appType = 'school',
  days = 30,
  contactPhone = '',
  academicYear = '2026-2027',
  initialPassword = ''
}) {
  const emailErr = validateEmailStrict(ownerEmail);
  if (emailErr) throw new Error(emailErr);
  const phoneErr = validateMyanmarPhone(contactPhone);
  if (phoneErr) throw new Error(phoneErr);

  const email = sanitizeEmail(ownerEmail);
  const meta = appMeta(appType);
  const cleanName = String(schoolName || '').trim();
  const slug = email.replace(/[^a-z0-9]/g, '_');
  const tid = `${meta.prefix}_${slug}`;
  const exp = addDaysISO(todayISO(), Number(days || 30));

  const tenantObj = {
    tenantId: tid,
    appType: meta.id,
    schoolName: cleanName,
    businessName: cleanName,
    ownerEmail: email,
    planStatus: 'active',
    expireDate: exp,
    contactPhone: String(contactPhone || '').trim(),
    deleted: false,
    deletedAt: null,
    updatedAt: Date.now()
  };
  if (meta.id === 'school') {
    tenantObj.academicYear = String(academicYear || '2026-2027').trim();
    tenantObj.attendanceCutoffTime = '09:30';
    tenantObj.pickupCutoffTime = '16:00';
    tenantObj.dropoffMode = 'daily';
  }

  const ownerUser = {
    email,
    loginId: email,
    displayName: cleanName,
    role: 'owner',
    appType: meta.id,
    active: true,
    deleted: false,
    tenantId: tid,
    classIds: [],
    studentIds: [],
    updatedAt: Date.now()
  };
  if (String(initialPassword || '').trim().length >= 4) {
    ownerUser.passwordHash = await hashPassword(String(initialPassword).trim());
  }

  if (isFirebaseConfigured && db && navigator.onLine) {
    try {
      await setDoc(doc(db, 'tenants', tid), tenantObj, { merge: true });
    } catch (err) {
      throw new Error(`tenants write ငြင်းပယ်ခံရသည် (${err.message || err}) — Multi-App Firestore Rules ကို Publish လုပ်ပြီးကြောင်း စစ်ပါ။`);
    }
    try {
      await setDoc(doc(db, 'users', email), ownerUser, { merge: true });
    } catch (err) {
      throw new Error(`users write ငြင်းပယ်ခံရသည် (${err.message || err}) — Multi-App Firestore Rules ကို Publish လုပ်ပြီးကြောင်း စစ်ပါ။`);
    }
    setDoc(doc(db, 'school_audits', uid('aud')), {
      tenantId: tid,
      actorEmail: FOUNDER_EMAIL,
      actorRole: 'founder',
      action: `founder_create_${meta.id}_owner`,
      target: `${cleanName} (${email})`,
      ts: Date.now()
    }, { merge: true }).catch(() => {});
  }
  return tenantObj;
}

export function renderFounderPanelHTML(tenants = [], showTrash = false) {
  const activeList = tenants.filter((x) => !x.deleted);
  const trashList = tenants.filter((x) => x.deleted === true);
  const baseRows = showTrash ? trashList : activeList;
  const q = founderUi.search.trim().toLowerCase();

  const countsByApp = {};
  APP_CATALOG.forEach((a) => { countsByApp[a.id] = 0; });
  activeList.forEach((tn) => {
    const at = detectTenantAppType(tn);
    countsByApp[at] = (countsByApp[at] || 0) + 1;
  });

  const rows = baseRows.filter((tn) => {
    const at = detectTenantAppType(tn);
    if (!showTrash && founderUi.appFilter !== 'all' && at !== founderUi.appFilter) return false;
    if (!q) return true;
    const hay = `${tn.schoolName || ''} ${tn.businessName || ''} ${tn.shopName || ''} ${tn.ownerEmail || ''} ${tn.tenantId || ''} ${at}`.toLowerCase();
    return hay.includes(q);
  });

  return `
    <div class="topbar">
      <div class="topbar-title">
        <h2>👑 Master Founder Panel — All Connected Apps</h2>
        <span class="role-pill">Google-Only Master</span>
      </div>
      <div class="topbar-actions">
        <button id="f-go-demo" class="btn btn-gold btn-sm">🏫 School Owner View</button>
        <button id="f-logout" class="btn btn-ghost btn-sm">ထွက်မည်</button>
      </div>
    </div>
    <div class="container">
      <div class="note-box">
        🌐 <strong>Master Multi-App Control:</strong> ဤ Founder Panel တစ်ခုတည်းမှ <strong>Simple Intl School</strong> အပြင် တူညီသော Firebase Project (<code>simple-pos-saas-2d575</code>) နှင့် ချိတ်ဆက်ထားသော <strong>POS App အားလုံး</strong> ၏ Owner Account များကို ဖွင့်/ပိတ်/သက်တမ်းတိုး/ဖျက် စီမံနိုင်ပါသည်။
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">စုစုပေါင်း Active</div><div class="kpi-val">${activeList.length}</div></div>
        <div class="kpi-card teal"><div class="kpi-label">🎓 Intl School</div><div class="kpi-val">${countsByApp.school || 0}</div></div>
        <div class="kpi-card gold"><div class="kpi-label">🛒 Connected POS Apps</div><div class="kpi-val">${activeList.length - (countsByApp.school || 0)}</div></div>
        <div class="kpi-card danger"><div class="kpi-label">⏳ သက်တမ်းကုန်</div><div class="kpi-val">${activeList.filter((x) => isTenantExpired(x)).length}</div></div>
      </div>

      <div class="card">
        <div class="card-title">➕ App အသစ် / ကျောင်း / ဆိုင် Owner Account ဖွင့်ပေးရန်</div>
        <div class="form-grid">
          <div class="field">
            <label>App အမျိုးအစား *</label>
            <select id="f-app-type">
              ${APP_CATALOG.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>ကျောင်း / ဆိုင်အမည် *</label><input id="f-school" placeholder="Apex School (သို့) ရွှေဆန်ဆိုင်" /></div>
          <div class="field"><label>Owner Gmail *</label><input id="f-email" type="email" placeholder="owner@gmail.com" /></div>
          <div class="field"><label>ဖုန်းနံပါတ် (09...)</label><input id="f-phone" placeholder="09xxxxxxxxx" /></div>
          <div class="field"><label>ID+Password (မထည့်လည်းရ)</label><input id="f-pwd" type="password" placeholder="အနည်းဆုံး ၄ လုံး" /></div>
          <div class="field">
            <label>သက်တမ်းကာလ</label>
            <select id="f-days">
              <option value="30">၃၀ ရက် (၁ လ)</option>
              <option value="90">၉၀ ရက် (၃ လ)</option>
              <option value="180">၁၈၀ ရက် (၆ လ)</option>
              <option value="365">၃၆၅ ရက် (၁ နှစ်)</option>
            </select>
          </div>
        </div>
        <button id="f-create" class="btn btn-primary" style="margin-top:10px;">✅ Owner Account ဖွင့်ပေးမည်</button>
      </div>

      <div class="card">
        <div class="card-title">
          <span>📋 ${showTrash ? `အမှိုက်ပုံး (Trash: ${trashList.length})` : `ချိတ်ဆက်ထားသော App အားလုံး (${rows.length}/${activeList.length})`}</span>
          <div style="display:flex; gap:5px; flex-wrap:wrap;">
            <button id="f-tab-active" class="btn btn-xs ${!showTrash ? 'btn-primary' : 'btn-outline'}">Active (${activeList.length})</button>
            <button id="f-tab-trash" class="btn btn-xs ${showTrash ? 'btn-danger' : 'btn-outline'}">🗑️ Trash (${trashList.length})</button>
            <button id="f-refresh" class="btn btn-xs btn-outline">🔄 Refresh</button>
          </div>
        </div>

        ${!showTrash ? `
          <div style="display:flex; gap:5px; overflow-x:auto; padding-bottom:6px; margin-bottom:8px;">
            <button class="ctx-chip ${founderUi.appFilter === 'all' ? 'active' : ''}" data-f-appf="all">🌐 အားလုံး (${activeList.length})</button>
            ${APP_CATALOG.map((a) => `<button class="ctx-chip ${founderUi.appFilter === a.id ? 'active' : ''}" data-f-appf="${escapeHtml(a.id)}">${escapeHtml(a.short)} (${countsByApp[a.id] || 0})</button>`).join('')}
          </div>
        ` : ''}

        <div class="field" style="margin-bottom:8px;">
          <input id="f-search" type="text" placeholder="🔍 ကျောင်း/ဆိုင်အမည် သို့မဟုတ် Owner Gmail ရှာရန်..." value="${escapeHtml(founderUi.search)}" />
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>App</th><th>ကျောင်း / ဆိုင်အမည်</th><th>Owner Gmail</th><th>အခြေအနေ</th><th>သက်တမ်းကုန်ရက်</th><th>စီမံရန်</th></tr>
            </thead>
            <tbody id="f-tenant-tbody">
              ${rows.length === 0 ? `<tr><td colspan="6" style="text-align:center; color:#64748b;">${showTrash ? 'အမှိုက်ပုံးထဲတွင် စာရင်းမရှိပါ' : 'ကိုက်ညီသော Account မတွေ့ပါ'}</td></tr>` : ''}
              ${rows.map((tn) => {
                const expired = isTenantExpired(tn);
                const at = detectTenantAppType(tn);
                const meta = appMeta(at);
                const displayLabel = tn.schoolName || tn.businessName || tn.shopName || tn.tenantId;
                return `
                  <tr>
                    <td><span class="badge ${meta.badge}">${escapeHtml(meta.short)}</span></td>
                    <td><strong>${escapeHtml(displayLabel)}</strong><div style="font-size:10px; color:#64748b;">${escapeHtml(tn.tenantId)}</div></td>
                    <td style="font-size:11.5px;">${escapeHtml(tn.ownerEmail || '-')}</td>
                    <td><span class="badge ${tn.deleted ? 'badge-expired' : expired ? 'badge-expired' : 'badge-ok'}">${tn.deleted ? 'DELETED' : expired ? 'EXPIRED' : 'ACTIVE'}</span></td>
                    <td>${escapeHtml(tn.expireDate || '-')}</td>
                    <td style="display:flex; gap:4px; flex-wrap:wrap;">
                      ${!showTrash ? `
                        <button class="btn btn-xs btn-outline" data-f-toggle="${escapeHtml(tn.tenantId)}" data-st="${expired ? 'expired' : 'active'}">${expired ? 'ဖွင့်မည်' : 'ပိတ်မည်'}</button>
                        <button class="btn btn-xs btn-teal" data-f-ext="${escapeHtml(tn.tenantId)}" data-days="30" data-ex="${escapeHtml(tn.expireDate || todayISO())}">+30d</button>
                        <button class="btn btn-xs btn-primary" data-f-ext="${escapeHtml(tn.tenantId)}" data-days="90" data-ex="${escapeHtml(tn.expireDate || todayISO())}">+90d</button>
                        <button class="btn btn-xs btn-gold" data-f-ext="${escapeHtml(tn.tenantId)}" data-days="365" data-ex="${escapeHtml(tn.expireDate || todayISO())}">+1Yr</button>
                        <button class="btn btn-xs btn-danger" data-f-del="${escapeHtml(tn.tenantId)}" data-f-name="${escapeHtml(displayLabel)}" data-f-em="${escapeHtml(tn.ownerEmail || '')}">🗑️</button>
                      ` : `
                        <button class="btn btn-xs btn-teal" data-f-restore="${escapeHtml(tn.tenantId)}" data-f-em="${escapeHtml(tn.ownerEmail || '')}">♻️ ပြန်ယူမည်</button>
                      `}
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

export function bindFounderPanelEvents({ root, tenantsRef, onUpdateTenants, onToggleTrash, onPreviewOwner, onLogout, toast }) {
  const goDemo = root.querySelector('#f-go-demo');
  if (goDemo) goDemo.onclick = onPreviewOwner;
  const logoutBtn = root.querySelector('#f-logout');
  if (logoutBtn) logoutBtn.onclick = onLogout;

  const tabActive = root.querySelector('#f-tab-active');
  if (tabActive && onToggleTrash) tabActive.onclick = () => onToggleTrash(false);
  const tabTrash = root.querySelector('#f-tab-trash');
  if (tabTrash && onToggleTrash) tabTrash.onclick = () => onToggleTrash(true);

  root.querySelectorAll('[data-f-appf]').forEach((btn) => {
    btn.onclick = () => {
      founderUi.appFilter = btn.dataset.fAppf;
      onUpdateTenants(tenantsRef);
    };
  });

  const searchInp = root.querySelector('#f-search');
  if (searchInp) {
    searchInp.addEventListener('input', (e) => {
      founderUi.search = e.target.value;
      const q = founderUi.search.trim().toLowerCase();
      root.querySelectorAll('#f-tenant-tbody tr').forEach((tr) => {
        if (!q) { tr.style.display = ''; return; }
        tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    });
  }

  const refBtn = root.querySelector('#f-refresh');
  if (refBtn) {
    refBtn.onclick = async () => {
      const next = await fetchTenants();
      onUpdateTenants(next);
      toast('🔄 ချိတ်ဆက်ထားသော App စာရင်းအားလုံး ပြန်ဆွဲပြီးပါပြီ');
    };
  }

  const createBtn = root.querySelector('#f-create');
  if (createBtn) {
    createBtn.onclick = async () => {
      const appType = root.querySelector('#f-app-type') ? root.querySelector('#f-app-type').value : 'school';
      const schoolName = root.querySelector('#f-school').value.trim();
      const ownerEmail = root.querySelector('#f-email').value;
      const contactPhone = root.querySelector('#f-phone').value.trim();
      const initialPassword = root.querySelector('#f-pwd') ? root.querySelector('#f-pwd').value : '';
      const days = Number(root.querySelector('#f-days').value || 30);
      if (!schoolName) return toast('ကျောင်း သို့မဟုတ် ဆိုင်အမည် ထည့်ပါ');
      const emailErr = validateEmailStrict(ownerEmail);
      if (emailErr) return toast(`⚠️ ${emailErr}`);
      const phoneErr = validateMyanmarPhone(contactPhone);
      if (phoneErr) return toast(`⚠️ ${phoneErr}`);
      try {
        const obj = await createOrUpdateSchoolOwner({ schoolName, ownerEmail, appType, days, contactPhone, initialPassword });
        const next = [obj, ...tenantsRef.filter((x) => x.tenantId !== obj.tenantId)];
        saveTenantsCache(next);
        onUpdateTenants(next);
        toast(`✅ [${appMeta(appType).short}] "${schoolName}" ဖွင့်ပြီး သက်တမ်း ${obj.expireDate} ထိ ပေးပြီးပါပြီ`);
      } catch (e) {
        toast(`❌ ${e.message || e}`);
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
        setDoc(doc(db, 'tenants', tid), { planStatus: nextStatus, updatedAt: Date.now() }, { merge: true }).catch(() => {});
      }
      onUpdateTenants(next);
      toast(nextStatus === 'active' ? '✅ အကောင့် ပြန်ဖွင့်ပြီးပါပြီ' : '⛔ အကောင့် ခေတ္တပိတ်ပြီးပါပြီ');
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
        setDoc(doc(db, 'tenants', tid), { planStatus: 'active', expireDate: newExp, updatedAt: Date.now() }, { merge: true }).catch(() => {});
      }
      onUpdateTenants(next);
      toast(`✅ သက်တမ်းကို ${newExp} အထိ တိုးပေးပြီးပါပြီ`);
    };
  });

  // Confirm-Only Soft Delete (NO Password / NO OTP)
  root.querySelectorAll('[data-f-del]').forEach((btn) => {
    btn.onclick = () => {
      const tid = btn.dataset.fDel;
      const sName = btn.dataset.fName || tid;
      const ownerEm = sanitizeEmail(btn.dataset.fEm);
      if (!confirm(`"${sName}" Owner Account ကို ဖျက်မလား?\n(အမှိုက်ပုံးထဲတွင် ရက် ၃၀ သိမ်းထားပေးပါမည်)`)) return;
      const now = Date.now();
      const next = tenantsRef.map((tn) => (tn.tenantId === tid ? { ...tn, deleted: true, deletedAt: now, planStatus: 'expired' } : tn));
      saveTenantsCache(next);
      if (isFirebaseConfigured && db && navigator.onLine) {
        setDoc(doc(db, 'tenants', tid), { deleted: true, deletedAt: now, planStatus: 'expired' }, { merge: true }).catch(() => {});
        if (ownerEm) setDoc(doc(db, 'users', ownerEm), { active: false, deleted: true, deletedAt: now }, { merge: true }).catch(() => {});
        setDoc(doc(db, 'school_audits', uid('aud')), {
          tenantId: tid, actorEmail: FOUNDER_EMAIL, actorRole: 'founder',
          action: 'founder_delete_owner', target: `${sName} (${ownerEm})`, ts: now
        }, { merge: true }).catch(() => {});
      }
      onUpdateTenants(next);
      toast(`🗑️ "${sName}" ကို အမှိုက်ပုံးထဲ ရွှေ့ပြီးပါပြီ`);
    };
  });

  root.querySelectorAll('[data-f-restore]').forEach((btn) => {
    btn.onclick = () => {
      const tid = btn.dataset.fRestore;
      const ownerEm = sanitizeEmail(btn.dataset.fEm);
      const next = tenantsRef.map((tn) => (tn.tenantId === tid ? { ...tn, deleted: false, deletedAt: null, planStatus: 'active' } : tn));
      saveTenantsCache(next);
      if (isFirebaseConfigured && db && navigator.onLine) {
        setDoc(doc(db, 'tenants', tid), { deleted: false, deletedAt: null, planStatus: 'active' }, { merge: true }).catch(() => {});
        if (ownerEm) setDoc(doc(db, 'users', ownerEm), { active: true, deleted: false, deletedAt: null }, { merge: true }).catch(() => {});
        setDoc(doc(db, 'school_audits', uid('aud')), {
          tenantId: tid, actorEmail: FOUNDER_EMAIL, actorRole: 'founder',
          action: 'founder_restore_owner', target: tid, ts: Date.now()
        }, { merge: true }).catch(() => {});
      }
      onUpdateTenants(next);
      toast('♻️ အကောင့်ကို ပြန်လည်ရယူပြီးပါပြီ');
    };
  });
}

// ============================================================================
// Multi-Tenant SchoolStore v2.0 (Offline Queue + Soft Delete + New Modules)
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
  'notifications',
  // v2.0 collections
  'substitutes',
  'dropoffs',
  'rate_versions',
  'expenses',
  'payroll',
  'bank_accounts'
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
      members: [],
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
      notifications: [],
      substitutes: [],
      dropoffs: [],
      rate_versions: [],
      expenses: [],
      payroll: [],
      bank_accounts: []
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

  // Soft Delete & 30-Day Recovery
  softDelete(col, id, label = '') {
    const item = (this.state[col] || []).find((x) => x.id === id);
    if (!item) return;
    this.put(col, id, { ...item, deleted: true, deletedAt: Date.now(), deletedBy: this.profile.email }, true);
    this.logAudit(`soft_delete_${col}`, label || id);
    this.save();
  }

  restoreItem(col, id, label = '') {
    const item = (this.state[col] || []).find((x) => x.id === id);
    if (!item) return;
    this.put(col, id, { ...item, deleted: false, deletedAt: null, restoredBy: this.profile.email }, true);
    this.logAudit(`restore_${col}`, label || id);
    this.save();
  }

  getActiveList(col) {
    return (this.state[col] || []).filter((x) => x && x.deleted !== true);
  }

  getTrashList(col) {
    return (this.state[col] || []).filter((x) => x && x.deleted === true);
  }

  updateTenantMeta(patch) {
    return this.put('tenants', this.tenantId, { ...(this.profile.tenant || {}), ...patch });
  }

  // ---------- Cascading Notification & Immutable Audit ----------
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
    const mine = getUserNotifications(this.state.notifications, this.profile, this.getActiveList('students'));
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
    flushPendingNotifications(this.state.notifications, this.profile, this.getActiveList('students'), {
      onOpen: this.onNotiTap,
      maxBurst: 4
    });
  }

  logAudit(action, target = '', detail = '') {
    this.put('audits', uid('aud'), {
      actorEmail: this.profile.email,
      actorRole: this.profile.role,
      action: String(action || ''),
      target: String(target || ''),
      detail: String(detail || ''),
      ts: Date.now()
    }, true);
  }

  // ---------- Targeting & Substitute-Aware Helpers ----------
  getClassById(classId) {
    return this.getActiveList('classes').find((c) => c.id === classId) || null;
  }

  getClassName(classId) {
    if (!classId || classId === 'school') return getLang() === 'en' ? 'Whole School' : 'ကျောင်းတစ်ခုလုံး';
    const c = this.getClassById(classId);
    return c ? c.name : classId;
  }

  getStudentById(studentId) {
    return this.getActiveList('students').find((s) => s.id === studentId) || null;
  }

  getMyChildren() {
    const me = sanitizeEmail(this.profile.email);
    const ids = new Set(Array.isArray(this.profile.studentIds) ? this.profile.studentIds : []);
    return this.getActiveList('students').filter((s) => (
      ids.has(s.id) ||
      (Array.isArray(s.parentEmails) && s.parentEmails.some((e) => sanitizeEmail(e) === me))
    ));
  }

  getActiveSubstitutes(dateISO = todayISO()) {
    return this.getActiveList('substitutes').filter(
      (sub) => sub.active !== false && String(sub.startDate || '') <= dateISO && String(sub.endDate || sub.startDate || '') >= dateISO
    );
  }

  getMyClasses(dateISO = todayISO()) {
    const activeClasses = this.getActiveList('classes');
    if (['owner', 'operator', 'founder'].includes(this.profile.role)) return activeClasses;
    const me = sanitizeEmail(this.profile.email);
    const assigned = new Set(Array.isArray(this.profile.classIds) ? this.profile.classIds : []);
    // Include temporary Substitute classes for this date
    this.getActiveSubstitutes(dateISO)
      .filter((sub) => sanitizeEmail(sub.substituteTeacherEmail) === me)
      .forEach((sub) => { if (sub.classId) assigned.add(sub.classId); });
    return activeClasses.filter((c) => assigned.has(c.id) || sanitizeEmail(c.teacherEmail) === me);
  }

  getTeacherEmailsForClass(classId, dateISO = todayISO()) {
    const set = new Set();
    const cls = this.getClassById(classId);
    if (cls?.teacherEmail) set.add(sanitizeEmail(cls.teacherEmail));
    this.getActiveList('members')
      .filter((m) => m.role === 'teacher' && m.active !== false && Array.isArray(m.classIds) && m.classIds.includes(classId))
      .forEach((m) => set.add(sanitizeEmail(m.email)));
    this.getActiveSubstitutes(dateISO)
      .filter((sub) => sub.classId === classId && sub.substituteTeacherEmail)
      .forEach((sub) => set.add(sanitizeEmail(sub.substituteTeacherEmail)));
    return Array.from(set).filter(Boolean);
  }

  getParentEmailsForStudent(studentId) {
    const s = this.getStudentById(studentId);
    return s && Array.isArray(s.parentEmails) ? s.parentEmails.map(sanitizeEmail).filter(Boolean) : [];
  }

  getParentEmailsForClass(classId) {
    const set = new Set();
    this.getActiveList('students')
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

    if (this.tenantId !== 'founder_master') {
      this.unsubs.push(onSnapshot(doc(db, 'tenants', this.tenantId), (snap) => {
        if (!snap.exists()) return;
        if (this.getPendingQueue().some((p) => p.col === 'tenants')) return;
        this.profile.tenant = snap.data();
        localStorage.setItem(`school_prof_${this.profile.email}`, JSON.stringify(this.profile));
        if (typeof this.onUpdate === 'function') this.onUpdate(true);
      }, (err) => console.warn('tenant sync:', err)));

      this.unsubs.push(onSnapshot(doc(db, 'users', this.profile.email), (snap) => {
        if (!snap.exists()) return;
        const u = snap.data();
        this.profile.active = u.active !== false && u.deleted !== true;
        this.profile.role = u.role || this.profile.role;
        this.profile.operatorPermissions = u.operatorPermissions || (u.role === 'operator' ? { ...DEFAULT_OPERATOR_PERMS } : null);
        this.profile.classIds = Array.isArray(u.classIds) ? u.classIds : [];
        this.profile.studentIds = Array.isArray(u.studentIds) ? u.studentIds : [];
        this.profile.kpayPhone = u.kpayPhone || '';
        this.profile.kpayName = u.kpayName || '';
        this.profile.kpayVerified = Boolean(u.kpayVerified);
        localStorage.setItem(`school_prof_${this.profile.email}`, JSON.stringify(this.profile));
        if (typeof this.onUpdate === 'function') this.onUpdate(true);
      }, (err) => console.warn('user sync:', err)));
    }

    if (['owner', 'operator', 'teacher', 'founder'].includes(this.profile.role)) {
      const qMembers = query(collection(db, 'users'), where('tenantId', '==', this.tenantId));
      this.unsubs.push(onSnapshot(qMembers, (snap) => {
        if (this.getPendingQueue().some((p) => p.col === 'members')) return;
        this.state.members = snap.docs.map((d) => ({ id: d.id, email: d.id, ...d.data() }));
        this.save(true);
        if (typeof this.onUpdate === 'function') this.onUpdate(true);
      }, (err) => console.warn('members sync:', err)));
    }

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
// Multi-Sheet Excel Export (.xlsx) — includes Master Ledger, Payroll & Drop-offs
// ============================================================================
export async function exportSchoolExcel(store, startDate = monthStartISO(), endDate = todayISO()) {
  const wb = XLSX.utils.book_new();
  const sName = store.profile?.tenant?.schoolName || 'Simple Intl School';
  const inRange = (d) => (!startDate || d >= startDate) && (!endDate || d <= endDate);

  const classes = store.getActiveList('classes');
  const students = store.getActiveList('students');
  const members = store.getActiveList('members');
  const leaves = store.getActiveList('leaves').filter((l) => inRange(l.startDate));
  const att = store.getActiveList('attendance').filter((a) => inRange(a.date));
  const dropoffs = store.getActiveList('dropoffs').filter((d) => inRange(d.date));
  const fees = store.getActiveList('fees');
  const payroll = store.getActiveList('payroll');
  const expenses = store.getActiveList('expenses').filter((e) => inRange(e.date));
  const audits = store.state.audits || [];
  const ledger = computeMasterLedger(store, startDate, endDate);

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    [`${sName} — Master Financial Ledger & Summary (${startDate} ~ ${endDate})`],
    [],
    ['Metric', 'Amount / Count'],
    ['Total Classes', classes.length],
    ['Total Students', students.length],
    ['Active Teachers', members.filter((m) => m.role === 'teacher' && m.active !== false).length],
    ['Active Operators', members.filter((m) => m.role === 'operator' && m.active !== false).length],
    [],
    ['Fee Income — KPay (Ks)', ledger.incomeKPay],
    ['Fee Income — Bank (Ks)', ledger.incomeBank],
    ['Fee Income — Cash (Ks)', ledger.incomeCash],
    ['TOTAL INCOME (Ks)', ledger.totalIncome],
    ['Teacher Payroll Paid (Ks)', ledger.totalPayroll],
    ['General Expenses (Ks)', ledger.totalGeneralExpenses],
    ['TOTAL EXPENSE (Ks)', ledger.totalExpense],
    ['NET BALANCE (Ks)', ledger.netBalance]
  ]), 'Master_Ledger');

  const stuRows = [['Code', 'Name', 'Class', 'DOB', 'Parent Emails', 'Allergies', 'Blood Type', 'Emergency Phone', 'Authorized Pickups']];
  students.forEach((s) => {
    stuRows.push([s.studentCode || '', s.name, store.getClassName(s.classId), s.dob || '', (s.parentEmails || []).join(', '), s.allergies || '', s.bloodType || '', s.emergencyPhone || '', s.authorizedPickups || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(stuRows), 'Students');

  const feeRows = [['Term / Period', 'Fee Type', 'Student', 'Method', 'Tx Ref ID', 'Status', 'Amount (Ks)', 'Paid (Ks)', 'Balance (Ks)', 'Due Date']];
  fees.forEach((f) => {
    const stu = store.getStudentById(f.studentId);
    const bal = Math.max(0, toIntMMK(f.amount) - toIntMMK(f.paid));
    feeRows.push([f.periodKey || f.term || '', f.feeType || '', stu?.name || f.studentId, f.paymentMethod || 'cash', f.txRefId || '', f.status || (bal === 0 ? 'paid' : 'pending'), toIntMMK(f.amount), toIntMMK(f.paid), bal, f.dueDate || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(feeRows), 'Fees');

  const payRows = [['Period', 'Teacher', 'KPay Phone', 'Base Salary', 'Bonus', 'Leave Deduction', 'Net Pay (Ks)', 'Status', 'Tx Ref ID', 'Paid Date']];
  payroll.forEach((p) => {
    payRows.push([p.periodKey || '', p.teacherName || p.teacherEmail || '', p.kpayPhone || '', toIntMMK(p.baseSalary), toIntMMK(p.bonus), toIntMMK(p.deduction), toIntMMK(p.netPay), p.status || 'pending', p.txRefId || '', p.paidDate || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(payRows), 'Payroll');

  const expRows = [['Date', 'Category', 'Title', 'Amount (Ks)', 'Method', 'Recorded By', 'Note']];
  expenses.forEach((e) => {
    expRows.push([e.date || '', e.category || '', e.title || '', toIntMMK(e.amount), e.method || 'cash', e.recordedBy || '', e.note || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(expRows), 'Expenses');

  const attRows = [['Date', 'Class', 'Student', 'Status', 'Marked By', 'Note']];
  att.forEach((a) => {
    const stu = store.getStudentById(a.studentId);
    attRows.push([a.date, store.getClassName(a.classId), stu?.name || a.studentId, a.status, a.markedBy || '', a.note || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(attRows), 'Attendance');

  const dropRows = [['Date', 'Class', 'Student', 'Drop-off Status', 'Drop-off Confirmed By', 'Pick-up Status', 'Pick-up Confirmed By', 'Synced to Owner']];
  dropoffs.forEach((d) => {
    const stu = store.getStudentById(d.studentId);
    dropRows.push([d.date, store.getClassName(d.classId), stu?.name || d.studentId, d.dropoffStatus || '-', d.dropoffConfirmedBy || '-', d.pickupStatus || '-', d.pickupConfirmedBy || '-', d.syncedToAdmin ? 'YES' : 'NO']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(dropRows), 'Dropoff_Pickup');

  const leaveRows = [['Start', 'End', 'Days', 'Person / Student', 'Category', 'Type', 'Reason', 'Status', 'Reviewed By']];
  leaves.forEach((l) => {
    const name = l.isTeacherLeave ? (l.teacherName || l.teacherEmail) : (store.getStudentById(l.studentId)?.name || l.studentId);
    leaveRows.push([l.startDate, l.endDate, daysBetweenInclusive(l.startDate, l.endDate), name || '', l.isTeacherLeave ? 'Teacher' : 'Student', l.type || '', l.reason || '', l.status || '', l.reviewedBy || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(leaveRows), 'Leaves');

  const audRows = [['Timestamp', 'Actor', 'Role', 'Action', 'Target', 'Detail']];
  audits.slice(0, 500).forEach((au) => {
    audRows.push([formatTimestamp(au.ts), au.actorEmail || '', au.actorRole || '', au.action || '', au.target || '', au.detail || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(audRows), 'Audit_Log');

  const fileName = `SimpleIntlSchool_v2_${todayISO()}.xlsx`;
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
