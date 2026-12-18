import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { t, getLang } from './i18n.js';

// ============================================================================
// Simple Intl School v1.0 — Cascading Notification Engine
//   1. Android Heads-Up Local Notifications (status bar + sound + vibrate)
//   2. Live Top Sliding Banner Stack (#noti-banner-stack) with Staggered Cascade
//   3. Role / Class / Student / Email Targeting (Owner -> Teachers -> Parents,
//      Teacher -> Class Parents -> Owner, Parent -> Homeroom Teacher -> Owner)
//   4. Offline -> Online Replay: newly arrived unread items pop sequentially
//      without repeating alerts already shown on this device.
// ============================================================================

const NOTI_PREFS_KEY = 'school_noti_prefs_v1';
const DEFAULT_NOTI_PREFS = {
  soundEnabled: true,
  vibrateEnabled: true,
  showBanners: true
};

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function loadNotiPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(NOTI_PREFS_KEY) || '{}');
    return { ...DEFAULT_NOTI_PREFS, ...saved };
  } catch (e) {
    return { ...DEFAULT_NOTI_PREFS };
  }
}

export function saveNotiPrefs(patch) {
  const next = { ...loadNotiPrefs(), ...patch };
  try {
    localStorage.setItem(NOTI_PREFS_KEY, JSON.stringify(next));
  } catch (e) {}
  return next;
}

function shownStorageKey(profile) {
  const tid = profile?.tenantId || 'default';
  const em = (profile?.email || 'anon').toLowerCase().replace(/[^a-z0-9]/g, '_');
  return `school_shown_noti_${tid}_${em}`;
}

export function getShownNotiIds(profile) {
  try {
    const arr = JSON.parse(localStorage.getItem(shownStorageKey(profile)) || '[]');
    return new Set(Array.isArray(arr) ? arr : []);
  } catch (e) {
    return new Set();
  }
}

export function markNotiIdShown(profile, id) {
  if (!id || !profile) return;
  try {
    const arr = Array.from(getShownNotiIds(profile));
    if (!arr.includes(id)) arr.push(id);
    const trimmed = arr.slice(-400);
    localStorage.setItem(shownStorageKey(profile), JSON.stringify(trimmed));
  } catch (e) {}
}

function hashToIntId(str) {
  const s = String(str || Date.now());
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h % 2000000000) + 10;
}

// ---------- Web Audio Chime (Distinct by Notification Priority) ----------
let audioCtx = null;

export function unlockNotiAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch (e) {}
}

function tone(freq, durMs, delayMs = 0, vol = 0.16, wave = 'sine') {
  try {
    if (!audioCtx) unlockNotiAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime + delayMs / 1000;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durMs / 1000);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + durMs / 1000);
  } catch (e) {}
}

export function playNotiSound(category = 'activity') {
  const prefs = loadNotiPrefs();
  if (prefs.soundEnabled) {
    if (category === 'urgent' || category === 'attendance') {
      tone(980, 95, 0, 0.2, 'triangle');
      tone(1320, 120, 120, 0.2, 'triangle');
    } else if (category === 'activity' || category === 'holiday' || category === 'exam') {
      tone(660, 100, 0, 0.16, 'sine');
      tone(880, 130, 105, 0.16, 'sine');
      tone(1175, 160, 220, 0.14, 'sine');
    } else {
      tone(740, 85, 0, 0.14, 'sine');
      tone(1046, 110, 95, 0.14, 'sine');
    }
  }
  if (prefs.vibrateEnabled && typeof navigator !== 'undefined' && navigator.vibrate) {
    try {
      if (category === 'urgent' || category === 'attendance') navigator.vibrate([120, 60, 120]);
      else navigator.vibrate([65, 45, 65]);
    } catch (e) {}
  }
}

// ---------- Native Android Notification Channels & Permission ----------
let channelsReady = false;
let tapListenerBound = false;

export async function initSchoolNotifications({ onTap } = {}) {
  if (!Capacitor.isNativePlatform()) {
    return { supported: false, permission: 'web' };
  }
  try {
    let status = await LocalNotifications.checkPermissions();
    if (status.display !== 'granted') {
      status = await LocalNotifications.requestPermissions();
    }
    if (!channelsReady && Capacitor.getPlatform() === 'android') {
      const channels = [
        { id: 'school_urgent', name: 'Urgent School Alerts', description: 'Emergency notices & unexcused absences', importance: 5, visibility: 1, vibration: true, lights: true },
        { id: 'school_activity', name: 'Activities & Holidays', description: 'School/class activities, holidays & exams', importance: 4, visibility: 1, vibration: true, lights: true },
        { id: 'school_leave', name: 'Leave & Pickup Updates', description: 'Leave requests, approvals & pickup PIN alerts', importance: 4, visibility: 1, vibration: true, lights: true },
        { id: 'school_general', name: 'Daily Diary & Messages', description: 'Homework, diary updates & chat messages', importance: 3, visibility: 1, vibration: true }
      ];
      for (const ch of channels) {
        try {
          await LocalNotifications.createChannel(ch);
        } catch (e) {}
      }
      channelsReady = true;
    }
    if (!tapListenerBound && typeof onTap === 'function') {
      tapListenerBound = true;
      await LocalNotifications.addListener('localNotificationActionPerformed', (ev) => {
        const extra = ev?.notification?.extra || {};
        onTap(extra);
      });
    }
    return { supported: true, permission: status.display };
  } catch (err) {
    console.warn('initSchoolNotifications:', err);
    return { supported: false, permission: 'error' };
  }
}

export async function getNotiPermissionStatus() {
  if (!Capacitor.isNativePlatform()) return 'web';
  try {
    const st = await LocalNotifications.checkPermissions();
    return st.display || 'prompt';
  } catch (e) {
    return 'error';
  }
}

function channelForCategory(category) {
  if (category === 'urgent' || category === 'attendance') return 'school_urgent';
  if (category === 'activity' || category === 'holiday' || category === 'exam') return 'school_activity';
  if (category === 'leave' || category === 'pickup') return 'school_leave';
  return 'school_general';
}

function iconForCategory(category) {
  const map = {
    urgent: '🚨',
    activity: '🎉',
    holiday: '🏖️',
    exam: '📘',
    leave: '📝',
    attendance: '⚠️',
    pickup: '🚗',
    diary: '📒',
    chat: '💬',
    fee: '💳'
  };
  return map[category] || '🔔';
}

function bannerClassForCategory(category) {
  if (category === 'urgent' || category === 'attendance') return 'urgent';
  if (category === 'activity' || category === 'holiday' || category === 'exam' || category === 'fee') return 'activity';
  if (category === 'leave' || category === 'pickup') return 'leave';
  return '';
}

// ---------- Cascading Recipient Matching ----------
export function buildNotificationPayload({
  tenantId,
  category = 'activity',
  title,
  body,
  senderEmail = '',
  senderName = '',
  senderRole = 'owner',
  targetRoles = ['all'],        // e.g. ['teacher','parent'] | ['parent','owner'] | ['owner'] | ['all']
  targetEmails = [],            // explicit email list if targeted
  targetClassIds = [],          // class scope filter
  targetStudentIds = [],        // student scope filter
  stepLabel = '',               // visible cascade trail e.g. 'Owner → ဆရာမ → မိဘ'
  targetTab = 'cal',
  refId = '',
  includeSender = false
}) {
  const cleanEmails = (Array.isArray(targetEmails) ? targetEmails : [])
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
  return {
    tenantId,
    category,
    title: String(title || '').trim(),
    body: String(body || '').trim(),
    senderEmail: String(senderEmail || '').trim().toLowerCase(),
    senderName: String(senderName || senderEmail || '').trim(),
    senderRole,
    targetRoles: Array.isArray(targetRoles) && targetRoles.length ? targetRoles : ['all'],
    targetEmails: cleanEmails,
    targetClassIds: Array.isArray(targetClassIds) ? targetClassIds.filter(Boolean) : [],
    targetStudentIds: Array.isArray(targetStudentIds) ? targetStudentIds.filter(Boolean) : [],
    stepLabel: String(stepLabel || '').trim(),
    targetTab,
    refId,
    includeSender: Boolean(includeSender),
    readBy: [],
    createdAt: Date.now()
  };
}

export function isNotificationForUser(noti, profile, students = []) {
  if (!noti || !profile) return false;
  if (noti.tenantId && profile.tenantId && noti.tenantId !== profile.tenantId) return false;

  const myEmail = String(profile.email || '').trim().toLowerCase();
  const myRole = String(profile.role || '').toLowerCase();
  if (myRole === 'founder') return false;

  if (!noti.includeSender && noti.senderEmail && noti.senderEmail.toLowerCase() === myEmail) {
    return false;
  }

  // Direct email target takes priority
  if (Array.isArray(noti.targetEmails) && noti.targetEmails.length > 0) {
    const emailHit = noti.targetEmails.some((e) => String(e || '').toLowerCase() === myEmail);
    if (emailHit) return true;
    // Allow Owner to still see items explicitly flagged for role 'owner'
    if (!(myRole === 'owner' && Array.isArray(noti.targetRoles) && noti.targetRoles.includes('owner'))) {
      return false;
    }
  }

  // Role check
  const roles = Array.isArray(noti.targetRoles) ? noti.targetRoles : ['all'];
  const roleOk = roles.includes('all') || roles.includes(myRole);
  if (!roleOk) return false;

  // Owner oversees all classes/students inside their own school
  if (myRole === 'owner') return true;

  // Class scope check for teacher & parent
  const targetClasses = Array.isArray(noti.targetClassIds) ? noti.targetClassIds.filter(Boolean) : [];
  const targetStudents = Array.isArray(noti.targetStudentIds) ? noti.targetStudentIds.filter(Boolean) : [];

  if (myRole === 'teacher') {
    const myClasses = new Set(Array.isArray(profile.classIds) ? profile.classIds : []);
    if (targetClasses.length > 0) {
      return targetClasses.some((cid) => myClasses.has(cid));
    }
    if (targetStudents.length > 0) {
      return (students || []).some((s) => targetStudents.includes(s.id) && myClasses.has(s.classId));
    }
    return true;
  }

  if (myRole === 'parent') {
    const myChildIds = new Set(
      Array.isArray(profile.studentIds) && profile.studentIds.length
        ? profile.studentIds
        : (students || [])
            .filter((s) => Array.isArray(s.parentEmails) && s.parentEmails.some((pe) => String(pe).toLowerCase() === myEmail))
            .map((s) => s.id)
    );
    if (targetStudents.length > 0) {
      return targetStudents.some((sid) => myChildIds.has(sid));
    }
    if (targetClasses.length > 0) {
      const myChildClasses = new Set(
        (students || []).filter((s) => myChildIds.has(s.id)).map((s) => s.classId)
      );
      return targetClasses.some((cid) => myChildClasses.has(cid));
    }
    return true;
  }

  return false;
}

export function isNotiRead(noti, email) {
  const me = String(email || '').trim().toLowerCase();
  if (!me || !noti) return true;
  return Array.isArray(noti.readBy) && noti.readBy.some((e) => String(e).toLowerCase() === me);
}

export function getUserNotifications(allNotis, profile, students = []) {
  return (Array.isArray(allNotis) ? allNotis : [])
    .filter((n) => isNotificationForUser(n, profile, students))
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

export function getUnreadCount(allNotis, profile, students = []) {
  return getUserNotifications(allNotis, profile, students)
    .filter((n) => !isNotiRead(n, profile?.email))
    .length;
}

// ---------- In-App Top Sliding Banner & Native Heads-Up Queue ----------
let bannerQueue = [];
let bannerTimer = null;
const MAX_VISIBLE_BANNERS = 3;

function formatTimeAgo(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - Number(ts || Date.now())) / 1000));
  if (diff < 60) return getLang() === 'en' ? 'Just now' : 'ယခုလေးတင်';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return new Date(Number(ts)).toISOString().slice(0, 10);
}

function renderOneTopBanner(noti, onOpen) {
  const stack = document.getElementById('noti-banner-stack');
  if (!stack) return;
  while (stack.children.length >= MAX_VISIBLE_BANNERS) {
    stack.removeChild(stack.lastElementChild);
  }
  const el = document.createElement('div');
  el.className = `noti-banner ${bannerClassForCategory(noti.category)}`;
  el.innerHTML = `
    <div class="noti-banner-icon">${iconForCategory(noti.category)}</div>
    <div class="noti-banner-body">
      <div class="noti-banner-title">${escapeHtml(noti.title)}</div>
      <div class="noti-banner-text">${escapeHtml(noti.body.slice(0, 140))}${noti.body.length > 140 ? '…' : ''}</div>
      <div class="noti-banner-meta">${noti.stepLabel ? `${escapeHtml(noti.stepLabel)} • ` : ''}${formatTimeAgo(noti.createdAt)}</div>
    </div>
    <button type="button" class="btn btn-xs btn-outline" data-dismiss="1" style="padding:2px 6px; font-size:10px;">✕</button>
  `;
  const removeBanner = () => {
    if (el.parentNode) el.remove();
  };
  el.querySelector('[data-dismiss="1"]').onclick = (e) => {
    e.stopPropagation();
    removeBanner();
  };
  el.onclick = () => {
    removeBanner();
    if (typeof onOpen === 'function') onOpen(noti);
  };
  stack.insertBefore(el, stack.firstChild);
  setTimeout(removeBanner, noti.category === 'urgent' ? 8500 : 5800);
}

async function fireNativeNotification(noti, delayMs = 0) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const st = await LocalNotifications.checkPermissions();
    if (st.display !== 'granted') return;
    const at = new Date(Date.now() + Math.max(250, delayMs));
    await LocalNotifications.schedule({
      notifications: [
        {
          id: hashToIntId(noti.id || `${noti.title}_${Date.now()}`),
          title: `${iconForCategory(noti.category)} ${noti.title}`,
          body: noti.stepLabel ? `${noti.body}\n[${noti.stepLabel}]` : noti.body,
          channelId: channelForCategory(noti.category),
          smallIcon: 'ic_stat_school',
          iconColor: '#0F766E',
          schedule: { at },
          extra: {
            notiId: noti.id || '',
            targetTab: noti.targetTab || 'cal',
            refId: noti.refId || ''
          }
        }
      ]
    });
  } catch (e) {
    console.warn('fireNativeNotification:', e);
  }
}

function drainBannerQueue(onOpen) {
  if (bannerTimer || bannerQueue.length === 0) return;
  const item = bannerQueue.shift();
  const prefs = loadNotiPrefs();
  if (prefs.showBanners) {
    renderOneTopBanner(item, onOpen);
  }
  playNotiSound(item.category);
  bannerTimer = setTimeout(() => {
    bannerTimer = null;
    drainBannerQueue(onOpen);
  }, 750);
}

// Call whenever notifications sync from Firestore, when returning online, or on foreground resume
export function flushPendingNotifications(allNotis, profile, students = [], { onOpen, maxBurst = 4 } = {}) {
  if (!profile || profile.role === 'founder') return 0;
  const shown = getShownNotiIds(profile);
  const unreadMine = getUserNotifications(allNotis, profile, students)
    .filter((n) => !isNotiRead(n, profile.email) && !shown.has(n.id));

  if (unreadMine.length === 0) return 0;

  // Show newest first up to maxBurst, staggered cleanly (older ones remain inside Bell Center)
  const toAnnounce = unreadMine.slice(0, maxBurst).reverse();
  unreadMine.forEach((n) => markNotiIdShown(profile, n.id));

  toAnnounce.forEach((n, idx) => {
    bannerQueue.push(n);
    fireNativeNotification(n, 300 + idx * 800);
  });
  drainBannerQueue(onOpen);
  return unreadMine.length;
}

export async function triggerLocalTestNotification(profile, onOpen) {
  const sample = {
    id: `test_${Date.now()}`,
    category: 'activity',
    title: getLang() === 'en' ? 'Sample Activity Alert' : 'Activity အသိပေးချက် စမ်းသပ်မှု',
    body: getLang() === 'en'
      ? 'Cascading alert ready! Sports Day / Class notices will pop here when online.'
      : 'အဆင့်ဆင့် Notification စနစ် အလုပ်လုပ်နေပါသည် — လိုင်းဖွင့်ချိန် Activity နှင့် ခွင့်သတင်းများ ဤနေရာတွင် တန်းတက်ပါမည်။',
    stepLabel: 'Owner → ဆရာမ → မိဘ',
    targetTab: 'cal',
    createdAt: Date.now()
  };
  renderOneTopBanner(sample, onOpen);
  playNotiSound('activity');
  await fireNativeNotification(sample, 400);
}

// ---------- Notification Center Modal ----------
export function openNotificationCenterModal({
  allNotis = [],
  profile,
  students = [],
  onMarkRead,
  onMarkAllRead,
  onOpenTarget,
  toast
} = {}) {
  const lang = getLang();
  const prefs = loadNotiPrefs();
  let filter = 'all';

  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-box wide">
      <div class="card-title">
        <span>🔔 ${escapeHtml(t('notiBell', lang))}</span>
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <button id="nc-mark-all" class="btn btn-xs btn-teal">✓ ${escapeHtml(t('markAllRead', lang))}</button>
          <button id="nc-close" class="btn btn-xs btn-outline">${escapeHtml(t('close', lang))}</button>
        </div>
      </div>

      <div id="nc-perm-box" class="note-box" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
        <span id="nc-perm-text">...</span>
        <button id="nc-enable-btn" class="btn btn-xs btn-primary" style="display:none;">${escapeHtml(t('enableNoti', lang))}</button>
      </div>

      <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center; font-size:12px; margin-bottom:9px; background:#f8fafc; padding:8px 10px; border-radius:10px; border:1px solid #e2e8f0;">
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer;"><input id="nc-snd" type="checkbox" ${prefs.soundEnabled ? 'checked' : ''} /> ${escapeHtml(t('soundOn', lang))}</label>
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer;"><input id="nc-vib" type="checkbox" ${prefs.vibrateEnabled ? 'checked' : ''} /> ${escapeHtml(t('vibOn', lang))}</label>
        <button id="nc-test" class="btn btn-xs btn-gold" style="margin-left:auto;">${escapeHtml(t('testNoti', lang))}</button>
      </div>

      <div style="display:flex; gap:5px; overflow-x:auto; padding-bottom:6px; margin-bottom:8px;">
        <button class="ctx-chip active" data-nf="all">${escapeHtml(t('filterAll', lang))}</button>
        <button class="ctx-chip" data-nf="unread">${escapeHtml(t('filterUnread', lang))}</button>
        <button class="ctx-chip" data-nf="activity">${escapeHtml(t('filterActivity', lang))}</button>
        <button class="ctx-chip" data-nf="leave">${escapeHtml(t('filterLeave', lang))}</button>
        <button class="ctx-chip" data-nf="urgent">${escapeHtml(t('filterUrgent', lang))}</button>
      </div>

      <div id="nc-list" style="max-height:52dvh; overflow-y:auto;"></div>
    </div>
  `;
  document.body.appendChild(modal);

  const permText = modal.querySelector('#nc-perm-text');
  const enableBtn = modal.querySelector('#nc-enable-btn');

  const refreshPerm = async () => {
    const st = await getNotiPermissionStatus();
    if (st === 'granted') {
      permText.textContent = t('notiReady', lang);
      enableBtn.style.display = 'none';
    } else if (st === 'web') {
      permText.textContent = t('notiWebNote', lang);
      enableBtn.style.display = 'none';
    } else {
      permText.textContent = t('notiDenied', lang);
      enableBtn.style.display = 'inline-flex';
    }
  };
  refreshPerm();

  enableBtn.onclick = async () => {
    const res = await initSchoolNotifications({ onTap: onOpenTarget });
    await refreshPerm();
    if (toast) toast(res.permission === 'granted' ? t('notiReady', lang) : t('notiDenied', lang));
  };

  modal.querySelector('#nc-snd').onchange = (e) => saveNotiPrefs({ soundEnabled: e.target.checked });
  modal.querySelector('#nc-vib').onchange = (e) => saveNotiPrefs({ vibrateEnabled: e.target.checked });
  modal.querySelector('#nc-test').onclick = async () => {
    await triggerLocalTestNotification(profile, onOpenTarget);
    if (toast) toast(lang === 'en' ? 'Test alert sent' : 'Noti စမ်းသပ်ချက် ပို့ပြီးပါပြီ');
  };

  const drawList = () => {
    const listEl = modal.querySelector('#nc-list');
    const mine = getUserNotifications(allNotis, profile, students).filter((n) => {
      if (filter === 'unread') return !isNotiRead(n, profile.email);
      if (filter === 'activity') return ['activity', 'holiday', 'exam', 'diary'].includes(n.category);
      if (filter === 'leave') return ['leave', 'pickup', 'attendance'].includes(n.category);
      if (filter === 'urgent') return n.category === 'urgent' || n.category === 'attendance';
      return true;
    });
    if (mine.length === 0) {
      listEl.innerHTML = `<p style="color:#64748b; font-size:13px; text-align:center; padding:18px 0;">${escapeHtml(t('noNoti', lang))}</p>`;
      return;
    }
    listEl.innerHTML = mine.map((n) => {
      const unread = !isNotiRead(n, profile.email);
      return `
        <div class="noti-item ${unread ? 'unread' : ''}" data-open-noti="${escapeHtml(n.id)}" style="cursor:pointer;">
          <div style="font-size:21px; flex-shrink:0;">${iconForCategory(n.category)}</div>
          <div style="flex:1; min-width:0;">
            <div style="display:flex; justify-content:space-between; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:13px; color:#0f2957;">${escapeHtml(n.title)}</strong>
              <span style="font-size:10.5px; color:#64748b;">${formatTimeAgo(n.createdAt)}</span>
            </div>
            <div style="font-size:12px; color:#334155; margin-top:2px; word-break:break-word;">${escapeHtml(n.body)}</div>
            <div style="display:flex; gap:5px; flex-wrap:wrap; margin-top:5px; align-items:center;">
              ${n.stepLabel ? `<span class="badge badge-activity" style="font-size:9.5px;">${escapeHtml(n.stepLabel)}</span>` : ''}
              ${unread ? `<span class="badge badge-rejected" style="font-size:9.5px;">NEW</span>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-open-noti]').forEach((row) => {
      row.onclick = () => {
        const noti = mine.find((x) => x.id === row.dataset.openNoti);
        if (!noti) return;
        if (typeof onMarkRead === 'function') onMarkRead(noti);
        modal.remove();
        if (typeof onOpenTarget === 'function') onOpenTarget(noti);
      };
    });
  };

  drawList();

  modal.querySelectorAll('[data-nf]').forEach((btn) => {
    btn.onclick = () => {
      filter = btn.dataset.nf;
      modal.querySelectorAll('[data-nf]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      drawList();
    };
  });

  modal.querySelector('#nc-mark-all').onclick = () => {
    if (typeof onMarkAllRead === 'function') onMarkAllRead();
    drawList();
    if (toast) toast(lang === 'en' ? 'All marked as read' : 'အားလုံး ဖတ်ပြီးအဖြစ် မှတ်သားပြီးပါပြီ');
  };

  modal.querySelector('#nc-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

// END OF src/notifications.js
