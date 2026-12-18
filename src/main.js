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
  FOUNDER_EMAIL,
  SESSION_KEY,
  bindAuthListener,
  signInWithGoogleFlow,
  signOutSchoolUser,
  resolveProfile,
  fetchTenants,
  isTenantExpired,
  renderFounderPanelHTML,
  bindFounderPanelEvents,
  renderExpiredScreen,
  renderDeactivatedScreen,
  sanitizeEmail,
  SchoolStore
} from './core.js';
import { renderOwnerTab } from './owner.js';
import { renderTeacherTab, renderParentTab } from './portal.js';

// ============================================================================
// Simple Intl School v1.0 — Root Application Shell (src/main.js)
//   - Google Sign-In & Offline Email Fallback
//   - Founder Console (renews ONLY School Owner) + Demo Preview Mode
//   - Role Router: Owner / Teacher / Parent
//   - Strict Phone Mode & Tablet Mode (width-only resize guard)
//   - Typing-Safe Deferred Cloud Rendering (Zero Keyboard Drop)
//   - Cascading Top Notification Bell + Online/Resume Replay
// ============================================================================

const root = document.getElementById('app');

let profile = null;
let store = null;
let tenants = [];
let previewOwner = false;
let loginErrMsg = '';
let tab = 'dash';
let activeClassId = '';
let selectedChildId = '';
let renderDeferred = false;
let notiInitDone = false;

let lang = getLang();
let deviceLayoutMode = window.innerWidth >= 820 ? 'tablet' : 'phone';
let manualLayoutOverride = false;
let lastWidth = window.innerWidth;

const OWNER_TABS = ['dash', 'students', 'staff', 'leaves', 'att', 'cal', 'fees', 'report', 'settings', 'guide'];
const TEACHER_TABS = ['att', 'leaves', 'cal', 'diary', 'pickup', 'chat', 'guide'];
const PARENT_TABS = ['cal', 'leaves', 'att', 'diary', 'pickup', 'chat', 'fees', 'guide'];

function allowedTabsForRole(role) {
  if (role === 'owner' || role === 'founder') return OWNER_TABS;
  if (role === 'teacher') return TEACHER_TABS;
  return PARENT_TABS;
}

function defaultTabForRole(role) {
  if (role === 'owner' || role === 'founder') return 'dash';
  if (role === 'teacher') return 'att';
  return 'cal';
}

function tabLabel(id) {
  const map = {
    dash: 'tabDash',
    students: 'tabStudents',
    staff: 'tabStaff',
    leaves: 'tabLeaves',
    att: 'tabAtt',
    cal: 'tabCal',
    diary: 'tabDiary',
    pickup: 'tabPickup',
    chat: 'tabChat',
    fees: 'tabFees',
    report: 'tabReport',
    settings: 'tabSettings',
    guide: 'tabGuide'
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
  setTimeout(() => el.remove(), 3200);
}

function navigate(nextTab) {
  const effectiveRole = (profile?.role === 'founder' && previewOwner) ? 'owner' : (profile?.role || 'parent');
  const allowed = allowedTabsForRole(effectiveRole);
  tab = allowed.includes(nextTab) ? nextTab : defaultTabForRole(effectiveRole);
  render();
}

function handleNotiTap(extraOrNoti) {
  const dest = extraOrNoti?.targetTab || 'cal';
  navigate(dest);
}

function openNotiCenter() {
  if (!store || !profile) return;
  openNotificationCenterModal({
    allNotis: store.state.notifications,
    profile,
    students: store.state.students,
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

// React only to real width/orientation changes — ignore soft keyboard height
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

document.addEventListener('pointerdown', unlockNotiAudio, { once: true });

window.addEventListener('online', () => {
  if (store) {
    store.flushOfflineQueue();
    store.replayAlerts();
  }
  toast(lang === 'en' ? '🟢 Online — syncing alerts & records' : '🟢 အင်တာနက်ပြန်ချိတ်ပြီး — စာရင်းနှင့် Noti များ Sync ဝင်နေပါသည်');
  if (!isTypingInField()) render();
});

window.addEventListener('offline', () => {
  toast(lang === 'en' ? '🟡 Offline Mode — changes saved locally' : '🟡 Offline Mode — ဖုန်းထဲတွင် သိမ်းဆည်းထားပေးပါမည်');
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
  tab = defaultTabForRole(p.role);
  activeClassId = '';
  selectedChildId = '';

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

  // 1. Login Screen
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
          <div style="margin:13px 0; font-size:12px; color:#94a3b8;">${escapeHtml(t('emailOr', lang))}</div>
          <div style="display:flex; gap:7px; margin-bottom:13px;">
            <input id="inp-email" type="email" value="${FOUNDER_EMAIL}" placeholder="example@gmail.com" style="flex:1; min-width:0; padding:10px; border:1.5px solid #cbd5e1; border-radius:10px;" />
            <button id="btn-email" class="btn btn-outline">${escapeHtml(t('enterBtn', lang))}</button>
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
    root.querySelector('#btn-email').onclick = async () => {
      const email = sanitizeEmail(root.querySelector('#inp-email').value);
      if (!email || !email.includes('@')) return toast(lang === 'en' ? 'Enter a valid Gmail' : 'မှန်ကန်သော Email ထည့်ပါ');
      const u = { email, displayName: email.split('@')[0] };
      localStorage.setItem(SESSION_KEY, JSON.stringify(u));
      await startSession(await resolveProfile(u));
    };
    return;
  }

  // 2. Founder Master SaaS Panel (only School Owner accounts managed here)
  if (profile.role === 'founder' && !previewOwner) {
    root.innerHTML = renderFounderPanelHTML(tenants);
    bindFounderPanelEvents({
      root,
      tenantsRef: tenants,
      onUpdateTenants: (next) => { tenants = next; render(); },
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

  // 4. Role Shell (Owner / Teacher / Parent)
  const effectiveRole = (profile.role === 'founder' && previewOwner) ? 'owner' : profile.role;
  const tabs = allowedTabsForRole(effectiveRole);
  if (!tabs.includes(tab)) tab = defaultTabForRole(effectiveRole);

  const pendingSync = store.getPendingQueue().length;
  const unreadNotis = getUnreadCount(store.state.notifications, profile, store.state.students);
  const schoolName = profile.tenant?.schoolName || t('appName', lang);
  const schoolPhone = profile.tenant?.contactPhone || '';
  const roleLabel = effectiveRole === 'owner' ? t('roleOwner', lang) : effectiveRole === 'teacher' ? t('roleTeacher', lang) : t('roleParent', lang);

  // Context bar for Teacher (Class Switcher) or Parent (Sibling Child Switcher)
  let contextBarHTML = '';
  if (effectiveRole === 'teacher') {
    const myClasses = store.getMyClasses();
    if (myClasses.length > 0 && (!activeClassId || !myClasses.some((c) => c.id === activeClassId))) {
      activeClassId = myClasses[0].id;
    }
    if (myClasses.length > 0) {
      contextBarHTML = `
        <div class="context-bar">
          ${myClasses.map((c) => `<button class="ctx-chip ${activeClassId === c.id ? 'active' : ''}" data-ctx-cls="${escapeHtml(c.id)}">🎓 ${escapeHtml(c.name)}</button>`).join('')}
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

  root.querySelectorAll('[data-ctx-cls]').forEach((b) => {
    b.onclick = () => { activeClassId = b.dataset.ctxCls; render(); };
  });
  root.querySelectorAll('[data-ctx-kid]').forEach((b) => {
    b.onclick = () => { selectedChildId = b.dataset.ctxKid; render(); };
  });
  root.querySelectorAll('[data-tab]').forEach((b) => {
    b.onclick = () => navigate(b.dataset.tab);
  });

  const bodyEl = root.querySelector('#school-body');
  const ctx = {
    store,
    lang,
    tab,
    toast,
    navigate,
    openNotiCenter,
    activeClassId,
    selectedChildId
  };

  if (tab === 'guide') {
    bodyEl.innerHTML = renderGuideBookHTML({
      searchQuery: '',
      role: effectiveRole,
      schoolName,
      schoolPhone,
      lang
    });
    bindGuideEvents(bodyEl, toast, effectiveRole, lang);
  } else if (effectiveRole === 'owner') {
    renderOwnerTab(bodyEl, ctx);
  } else if (effectiveRole === 'teacher') {
    renderTeacherTab(bodyEl, ctx);
  } else {
    renderParentTab(bodyEl, ctx);
  }
}

// ============================================================================
// Bootstrap
// ============================================================================
(async () => {
  const saved = localStorage.getItem(SESSION_KEY);
  if (saved) {
    try {
      await startSession(await resolveProfile(JSON.parse(saved)));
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
