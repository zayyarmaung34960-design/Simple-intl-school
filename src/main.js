import { t, getLang, setLang } from './i18n.js';
import {
  escapeHtml,
  unlockNotiAudio,
  initSchoolNotifications,
  getUnreadCount,
  openNotificationCenterModal
} from './notifications.js';
import {
  renderGuideBookHTML,
  bindGuideEvents,
  openQuickGuideModal
} from './guide.js';
import {
  SESSION_KEY,
  bindAuthListener,
  signInWithGoogleFlow,
  signInWithIdPassword,
  signOutSchoolUser,
  resolveProfile,
  fetchTenants,
  isTenantExpired,
  renderFounderPanelHTML,
  bindFounderPanelEvents,
  renderExpiredScreen,
  renderDeactivatedScreen,
  getSessionTimeoutMs,
  canOperatorDo,
  sanitizeEmail,
  todayISO,
  SchoolStore
} from './core.js';
import { renderOwnerTab } from './owner.js';
import { renderTeacherTab, renderParentTab } from './portal.js';

// ============================================================================
// Simple Intl School v2.0 — Root Application Shell (src/main.js)
//   - No-OTP Auth: Founder = Google-Only; Owner/Operator/Teacher/Parent =
//     Google + ID/Password (Unified `users` Profile + 5-Attempt 15-Min Lockout)
//   - Role-Based Session Timeout (45m Admin / 24h Teacher & Parent)
//   - Founder Panel with Confirm-Only Soft Delete & Trash Toggle
//   - Operator Co-Admin Shell (Dynamic Permission Matrix Tabs)
//   - Daily Attendance Cut-off Auto Reminder for Teachers
// ============================================================================

const root = document.getElementById('app');

let profile = null;
let store = null;
let tenants = [];
let founderShowTrash = false;
let previewOwner = false;
let loginErrMsg = '';
let tab = 'dash';
let activeClassId = '';
let selectedChildId = '';
let renderDeferred = false;
let notiInitDone = false;
let lastActivityTs = Date.now();

let lang = getLang();
let deviceLayoutMode = window.innerWidth >= 820 ? 'tablet' : 'phone';
let manualLayoutOverride = false;
let lastWidth = window.innerWidth;

const OWNER_TABS = ['dash', 'students', 'staff', 'leaves', 'att', 'cal', 'fees', 'payroll', 'ledger', 'report', 'settings', 'guide'];
const TEACHER_TABS = ['att', 'pickup', 'leaves', 'cal', 'diary', 'chat', 'guide'];
const PARENT_TABS = ['cal', 'pickup', 'leaves', 'att', 'diary', 'chat', 'fees', 'guide'];

function allowedTabsForRole(role) {
  if (role === 'owner' || role === 'founder') return OWNER_TABS;
  if (role === 'operator') {
    const permMap = {
      students: 'students', staff: 'staff', leaves: 'leaves', att: 'attendance',
      cal: 'calendar', fees: 'fees', payroll: 'expenses', ledger: 'reports', report: 'reports'
    };
    return OWNER_TABS.filter((id) => !permMap[id] || canOperatorDo(profile, permMap[id]));
  }
  if (role === 'teacher') return TEACHER_TABS;
  return PARENT_TABS;
}

function defaultTabForRole(role) {
  if (role === 'owner' || role === 'operator' || role === 'founder') return 'dash';
  if (role === 'teacher') return 'att';
  return 'cal';
}

function tabLabel(id) {
  const map = {
    dash: 'tabDash', students: 'tabStudents', staff: 'tabStaff', leaves: 'tabLeaves',
    att: 'tabAtt', cal: 'tabCal', diary: 'tabDiary', pickup: 'tabPickup',
    chat: 'tabChat', fees: 'tabFees', payroll: 'tabPayroll', ledger: 'tabLedger',
    report: 'tabReport', settings: 'tabSettings', guide: 'tabGuide'
  };
  return t(map[id] || id, lang);
}

function applyLayoutMode() {
  document.body.classList.remove('phone-mode', 'tablet-mode');
  document.body.classList.add(deviceLayoutMode === 'tablet' ? 'tablet-mode' : 'phone-mode');
}
applyLayoutMode();

function isTypingInField() {
  const el = document.activeElement;
  if (!el || !root.contains(el)) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

function toast(msg) {
  const old = document.querySelector('.toast');
  if (old) old.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function navigate(nextTab) {
  const effectiveRole = (profile?.role === 'founder' && previewOwner) ? 'owner' : (profile?.role || 'parent');
  const allowed = allowedTabsForRole(effectiveRole);
  tab = allowed.includes(nextTab) ? nextTab : defaultTabForRole(effectiveRole);
  render();
}

function handleNotiTap(extraOrNoti) {
  navigate(extraOrNoti?.targetTab || 'cal');
}

function openNotiCenter() {
  if (!store || !profile) return;
  openNotificationCenterModal({
    allNotis: store.state.notifications,
    profile,
    students: store.getActiveList('students'),
    onMarkRead: (n) => store.markNotiRead(n),
    onMarkAllRead: () => store.markAllNotisRead(),
    onOpenTarget: (n) => handleNotiTap(n),
    toast
  });
}

function handleStoreUpdate(isFromCloud = false) {
  if (isFromCloud && (isTypingInField() || document.querySelector('.modal-backdrop'))) {
    renderDeferred = true;
    return;
  }
  render();
}

// Track activity for Role-Based Session Timeout
function touchActivity() {
  lastActivityTs = Date.now();
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (raw) {
      raw.lastActiveAt = lastActivityTs;
      localStorage.setItem(SESSION_KEY, JSON.stringify(raw));
    }
  } catch (e) {}
}
document.addEventListener('pointerdown', () => { unlockNotiAudio(); touchActivity(); });
document.addEventListener('keydown', touchActivity);

// Periodic Session Timeout & Daily Attendance Cut-off Auto Reminder (every 60s)
setInterval(() => {
  if (!profile) return;
  const timeoutMs = getSessionTimeoutMs(profile.role);
  if (Date.now() - lastActivityTs > timeoutMs) {
    toast(lang === 'en' ? '⏳ Session timed out for security. Please sign in again.' : '⏳ လုံခြုံရေးအရ Session သက်တမ်းကုန်သဖြင့် ပြန်လည်ဝင်ရောက်ပါ');
    doLogout();
    return;
  }
  // Auto Cut-off Reminder for Teachers
  if (profile.role === 'teacher' && store) {
    const cutoff = profile.tenant?.attendanceCutoffTime || '09:30';
    const [ch, cm] = cutoff.split(':').map(Number);
    const now = new Date();
    if (Number.isFinite(ch) && now.getHours() * 60 + now.getMinutes() >= ch * 60 + (Number.isFinite(cm) ? cm : 0)) {
      const today = todayISO();
      const remKey = `school_cutoff_rem_${today}_${profile.email}`;
      if (!localStorage.getItem(remKey)) {
        const myClasses = store.getMyClasses(today);
        const submittedClasses = new Set(store.getActiveList('attendance').filter((a) => a.date === today).map((a) => a.classId));
        const missing = myClasses.filter((c) => !submittedClasses.has(c.id));
        if (missing.length > 0) {
          localStorage.setItem(remKey, '1');
          toast(lang === 'en'
            ? `⏰ Cut-off (${cutoff}) reached! Please submit attendance for ${missing.map((c) => c.name).join(', ')}.`
            : `⏰ Cut-off အချိန် (${cutoff}) ရောက်ပါပြီ — ${missing.map((c) => c.name).join(', ')} ကျောင်းတက်စာရင်း အမြန်တင်ပြပါ။`);
        }
      }
    }
  }
}, 60000);

window.addEventListener('resize', () => {
  if (Math.abs(window.innerWidth - lastWidth) < 60) return;
  lastWidth = window.innerWidth;
  if (!manualLayoutOverride) {
    const next = window.innerWidth >= 820 ? 'tablet' : 'phone';
    if (next !== deviceLayoutMode) {
      deviceLayoutMode = next;
      applyLayoutMode();
      if (!isTypingInField() && !document.querySelector('.modal-backdrop')) render();
    }
  }
});

document.addEventListener('focusout', () => {
  setTimeout(() => {
    if (renderDeferred && !isTypingInField() && !document.querySelector('.modal-backdrop')) {
      renderDeferred = false;
      render();
    }
  }, 160);
});

window.addEventListener('online', () => {
  if (store) { store.flushOfflineQueue(); store.replayAlerts(); }
  toast(lang === 'en' ? '🟢 Online — syncing records & alerts' : '🟢 အင်တာနက်ပြန်ချိတ်ပြီး — စာရင်းနှင့် Noti များ Sync ဝင်နေပါသည်');
  if (!isTypingInField()) render();
});

window.addEventListener('offline', () => {
  toast(lang === 'en' ? '🟡 Offline Mode — drafts saved locally' : '🟡 Offline Mode — ဖုန်းထဲတွင် Draft သိမ်းဆည်းထားပေးပါမည်');
  if (!isTypingInField()) render();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && store && navigator.onLine) {
    store.flushOfflineQueue();
    store.replayAlerts();
  }
});

// ============================================================================
// Session Lifecycle
// ============================================================================
async function startSession(p) {
  loginErrMsg = '';
  profile = p;
  previewOwner = false;
  founderShowTrash = false;
  tab = defaultTabForRole(p.role);
  activeClassId = '';
  selectedChildId = '';
  lastActivityTs = Date.now();

  if (p.role === 'founder') {
    tenants = await fetchTenants();
  }
  if (store) store.destroy();
  store = new SchoolStore(p, {
    onUpdate: handleStoreUpdate,
    onNotiTap: handleNotiTap
  });

  if (!notiInitDone && p.role !== 'founder') {
    notiInitDone = true;
    initSchoolNotifications({ onTap: handleNotiTap }).catch(() => {});
  }
  render();
  if (navigator.onLine && p.role !== 'founder') {
    setTimeout(() => { if (store) store.replayAlerts(); }, 450);
  }
}

async function doLogout() {
  if (store) { store.destroy(); store = null; }
  await signOutSchoolUser();
  profile = null;
  previewOwner = false;
  notiInitDone = false;
  render();
}

// ============================================================================
// Root Renderer
// ============================================================================
function render() {
  renderDeferred = false;
  applyLayoutMode();
  lang = getLang();

  // 1. Login Screen (No-OTP: Founder Google-Only; Others Google + ID/Password)
  if (!profile) {
    root.innerHTML = `
      <div class="login-wrap">
        <div class="login-card">
          <div style="display:flex; justify-content:flex-end; gap:5px; margin-bottom:6px;">
            <button id="lg-lang" class="btn btn-xs btn-outline">${lang === 'en' ? 'MY' : 'EN'}</button>
          </div>
          <div class="crest-badge">🎓</div>
          <h1>${escapeHtml(t('appName', lang))}</h1>
          <p>${escapeHtml(t('loginSub', lang))}</p>
          ${loginErrMsg ? `<div style="background:#fee2e2; color:#991b1b; padding:10px; border-radius:10px; font-size:12px; margin-bottom:12px; text-align:left;"><strong>Login:</strong> ${escapeHtml(loginErrMsg)}</div>` : ''}
          <button id="btn-google" class="btn btn-primary btn-block" style="padding:13px;">${escapeHtml(t('googleLogin', lang))}</button>
          <div style="margin:13px 0 8px; font-size:11.5px; color:#64748b;">${escapeHtml(t('emailOr', lang))}</div>
          <div style="display:flex; flex-direction:column; gap:7px; margin-bottom:12px; text-align:left;">
            <input id="inp-login-id" type="text" placeholder="${lang === 'en' ? 'Staff/Parent ID or Gmail (e.g. T-001)' : 'ID (ဥပမာ T-001) သို့မဟုတ် Gmail'}" style="width:100%; padding:10px; border:1.5px solid #cbd5e1; border-radius:10px;" />
            <input id="inp-login-pwd" type="password" placeholder="${lang === 'en' ? 'Password (No OTP)' : 'Password ရိုက်ထည့်ပါ (OTP မလို)'}" style="width:100%; padding:10px; border:1.5px solid #cbd5e1; border-radius:10px;" />
            <button id="btn-id-login" class="btn btn-teal btn-block">${escapeHtml(t('enterBtn', lang))}</button>
          </div>
          <button id="btn-lg-guide" class="btn btn-sm btn-outline btn-block">${escapeHtml(t('guideBtn', lang))}</button>
        </div>
      </div>
    `;
    root.querySelector('#lg-lang').onclick = () => { lang = setLang(lang === 'en' ? 'my' : 'en'); render(); };
    root.querySelector('#btn-lg-guide').onclick = () => openQuickGuideModal({ role: 'owner', toast, lang });
    root.querySelector('#btn-google').onclick = async () => {
      try {
        const u = await signInWithGoogleFlow();
        await startSession(await resolveProfile(u));
      } catch (e) {
        loginErrMsg = (e && (e.message || e.error || JSON.stringify(e))) || 'Google sign-in error';
        render();
      }
    };
    root.querySelector('#btn-id-login').onclick = async () => {
      try {
        const loginId = root.querySelector('#inp-login-id').value;
        const password = root.querySelector('#inp-login-pwd').value;
        const u = await signInWithIdPassword({ loginId, password, lang });
        await startSession(await resolveProfile(u));
      } catch (e) {
        loginErrMsg = (e && e.message) || 'Login error';
        render();
      }
    };
    return;
  }

  // 2. Founder Master SaaS Panel (Google-Only, Unlimited Owners, Confirm-Only Soft Delete)
  if (profile.role === 'founder' && !previewOwner) {
    root.innerHTML = renderFounderPanelHTML(tenants, founderShowTrash);
    bindFounderPanelEvents({
      root,
      tenantsRef: tenants,
      onUpdateTenants: (next) => { tenants = next; render(); },
      onToggleTrash: (v) => { founderShowTrash = v; render(); },
      onPreviewOwner: () => { previewOwner = true; tab = 'dash'; render(); },
      onLogout: doLogout,
      toast
    });
    return;
  }

  // 3. Deactivated or Cascade-Expired Gates
  if (profile.role !== 'founder' && profile.active === false) {
    renderDeactivatedScreen({ root, profile, onLogout: doLogout, toast, lang });
    return;
  }
  if (profile.role !== 'founder' && isTenantExpired(profile.tenant)) {
    renderExpiredScreen({ root, profile, onLogout: doLogout, toast, lang });
    return;
  }

  if (!store) return;

  // 4. Role Shell (Owner / Operator / Teacher / Parent)
  const effectiveRole = (profile.role === 'founder' && previewOwner) ? 'owner' : profile.role;
  const tabs = allowedTabsForRole(effectiveRole);
  if (!tabs.includes(tab)) tab = defaultTabForRole(effectiveRole);

  const pendingSync = store.getPendingQueue().length;
  const unreadNotis = getUnreadCount(store.state.notifications, profile, store.getActiveList('students'));
  const schoolName = profile.tenant?.schoolName || t('appName', lang);
  const schoolPhone = profile.tenant?.contactPhone || '';
  const roleLabel = effectiveRole === 'owner'
    ? t('roleOwner', lang)
    : effectiveRole === 'operator'
      ? t('roleOperator', lang)
      : effectiveRole === 'teacher'
        ? t('roleTeacher', lang)
        : t('roleParent', lang);

  // Context bar for Teacher (Regular + Substitute Classes) or Parent (Sibling Switcher)
  let contextBarHTML = '';
  if (effectiveRole === 'teacher') {
    const today = todayISO();
    const myClasses = store.getMyClasses(today);
    const activeSubSet = new Set(
      store.getActiveSubstitutes(today)
        .filter((s) => sanitizeEmail(s.substituteTeacherEmail) === sanitizeEmail(profile.email))
        .map((s) => s.classId)
    );
    if (myClasses.length > 0 && (!activeClassId || !myClasses.some((c) => c.id === activeClassId))) {
      activeClassId = myClasses[0].id;
    }
    if (myClasses.length > 0) {
      contextBarHTML = `
        <div class="context-bar">
          ${myClasses.map((c) => `<button class="ctx-chip ${activeClassId === c.id ? 'active' : ''}" data-ctx-cls="${escapeHtml(c.id)}">${activeSubSet.has(c.id) ? '🔄 ' : '🎓 '}${escapeHtml(c.name)}</button>`).join('')}
        </div>
      `;
    }
  } else if (effectiveRole === 'parent') {
    const myKids = store.getMyChildren();
    if (myKids.length > 0 && (!selectedChildId || !myKids.some((k) => k.id === selectedChildId))) {
      selectedChildId = myKids[0].id;
    }
    if (myKids.length > 0) {
      contextBarHTML = `
        <div class="context-bar">
          ${myKids.map((k) => `<button class="ctx-chip ${selectedChildId === k.id ? 'active' : ''}" data-ctx-kid="${escapeHtml(k.id)}">🧒 ${escapeHtml(k.name)} (${escapeHtml(store.getClassName(k.classId))})</button>`).join('')}
        </div>
      `;
    }
  }

  root.innerHTML = `
    <div class="topbar">
      <div class="topbar-title">
        <h2>🎓 ${escapeHtml(schoolName)}</h2>
        <span class="role-pill">${escapeHtml(roleLabel)}</span>
        <span class="sync-pill ${navigator.onLine ? '' : 'offline'}">${navigator.onLine ? (pendingSync > 0 ? `${t('syncing', lang)} (${pendingSync})` : t('online', lang)) : `${t('offline', lang)}${pendingSync > 0 ? ` (${pendingSync})` : ''}`}</span>
      </div>
      <div class="topbar-actions">
        <button id="btn-bell" class="bell-btn" title="${escapeHtml(t('notiBell', lang))}">
          🔔${unreadNotis > 0 ? `<span class="bell-badge">${unreadNotis > 99 ? '99+' : unreadNotis}</span>` : ''}
        </button>
        <button id="btn-lang" class="btn btn-xs btn-ghost">${lang === 'en' ? 'MY' : 'EN'}</button>
        <button id="btn-devmode" class="btn btn-xs btn-ghost">${deviceLayoutMode === 'tablet' ? t('tabletMode', lang) : t('phoneMode', lang)}</button>
        ${profile.role === 'founder' ? `<button id="btn-back-founder" class="btn btn-xs btn-gold">${escapeHtml(t('roleFounder', lang))}</button>` : ''}
        <button id="btn-logout" class="btn btn-xs btn-ghost">${escapeHtml(t('logout', lang))}</button>
      </div>
    </div>

    ${contextBarHTML}

    <div class="nav-tabs">
      ${tabs.map((id) => `<button class="nav-tab ${tab === id ? 'active' : ''}" data-tab="${id}">${escapeHtml(tabLabel(id))}</button>`).join('')}
    </div>

    <div class="container">
      <div id="school-body"></div>
    </div>
  `;

  root.querySelector('#btn-bell').onclick = openNotiCenter;
  root.querySelector('#btn-lang').onclick = () => { lang = setLang(lang === 'en' ? 'my' : 'en'); render(); };
  root.querySelector('#btn-devmode').onclick = () => {
    manualLayoutOverride = true;
    deviceLayoutMode = deviceLayoutMode === 'tablet' ? 'phone' : 'tablet';
    applyLayoutMode();
    toast(deviceLayoutMode === 'tablet' ? t('tabletMode', lang) : t('phoneMode', lang));
    render();
  };
  if (root.querySelector('#btn-back-founder')) {
    root.querySelector('#btn-back-founder').onclick = () => { previewOwner = false; render(); };
  }
  root.querySelector('#btn-logout').onclick = doLogout;

  root.querySelectorAll('[data-ctx-cls]').forEach((b) => { b.onclick = () => { activeClassId = b.dataset.ctxCls; render(); }; });
  root.querySelectorAll('[data-ctx-kid]').forEach((b) => { b.onclick = () => { selectedChildId = b.dataset.ctxKid; render(); }; });
  root.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => navigate(b.dataset.tab); });

  const bodyEl = root.querySelector('#school-body');
  const ctx = { store, lang, tab, toast, navigate, openNotiCenter, activeClassId, selectedChildId };

  if (tab === 'guide') {
    bodyEl.innerHTML = renderGuideBookHTML({
      searchQuery: '', role: effectiveRole === 'operator' ? 'owner' : effectiveRole, schoolName, schoolPhone, lang
    });
    bindGuideEvents(bodyEl, toast, effectiveRole === 'operator' ? 'owner' : effectiveRole, lang);
  } else if (effectiveRole === 'owner' || effectiveRole === 'operator') {
    renderOwnerTab(bodyEl, ctx);
  } else if (effectiveRole === 'teacher') {
    renderTeacherTab(bodyEl, ctx);
  } else {
    renderParentTab(bodyEl, ctx);
  }
}

// ============================================================================
// Bootstrap (with Session Timeout Check on Startup)
// ============================================================================
(async () => {
  const saved = localStorage.getItem(SESSION_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      const prof = await resolveProfile(parsed);
      const timeoutMs = getSessionTimeoutMs(prof.role);
      if (parsed.lastActiveAt && Date.now() - Number(parsed.lastActiveAt) > timeoutMs) {
        localStorage.removeItem(SESSION_KEY);
        render();
        return;
      }
      await startSession(prof);
      return;
    } catch (e) {
      console.warn('session restore failed:', e);
    }
  }
  bindAuthListener(async (u) => {
    if (u && !profile) {
      await startSession(await resolveProfile(u));
    } else if (!u) {
      render();
    }
  });
  render();
})();

// END OF src/main.js
