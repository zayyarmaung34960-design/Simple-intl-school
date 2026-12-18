import { t, getLang } from './i18n.js';
import {
  escapeHtml,
  getNotiPermissionStatus,
  initSchoolNotifications,
  loadNotiPrefs,
  saveNotiPrefs,
  triggerLocalTestNotification
} from './notifications.js';
import { renderSchoolOfficeCardHTML, bindGuideEvents } from './guide.js';
import {
  toIntMMK,
  formatKs,
  todayISO,
  addDaysISO,
  uid,
  sanitizeEmail,
  daysBetweenInclusive,
  makePickupPin,
  formatTimestamp,
  validateMyanmarPhone,
  validatePositiveAmount,
  validateDateRange,
  getEffectiveRate,
  checkDuplicatePayment,
  saveFormDraft,
  loadFormDraft,
  clearFormDraft,
  openPrintableReceiptModal,
  compressImageToDataUrl
} from './core.js';

// ============================================================================
// Simple Intl School v2.0 — Teacher & Parent Portals (src/portal.js)
//   - Teacher Panel:
//       * Substitute / Acting Teacher Class Support (automatic date-scoped access)
//       * Smart Roll Call + Daily Cut-off Time Alert + Teacher Confirm & Sync
//         to Owner & Operator (with Edit Note & Immutable Audit Log)
//       * Drop-off & Pick-up Confirmation (Accept Child / Handover Child)
//       * Teacher's Own Leave Request (Offline Draft Save) + KPay Setup +
//         Printable PDF Salary Slips + Class Student Leave Review Queue
//       * Class Activity Publisher, Daily Diary/Homework (Draft Save), Chat
//   - Parent Panel:
//       * Sibling Child Switcher (Context Bar)
//       * Drop-off Flow (Confirm Dropped Off -> Teacher Accept)
//       * Pick-up Flow (On the way -> Arrived -> Picked up -> Teacher Handover)
//       * Online Leave Request (Date Validation + Offline Draft Save + Photo)
//       * School Fees: View School KPay/Bank Accounts, Upload KPay Slip &
//         Tx Ref ID (Duplicate Protected -> Pending -> Verified -> Paid + PDF)
// ============================================================================

const pui = {
  attDate: todayISO(),
  tLeaveFilter: 'pending',
  tEvDraftPhoto: '',
  tChatStudentId: '',
  tDiaryStudentId: '',
  pLeaveDraftPhoto: '',
  pFeeSlipPhoto: '',
  pEvFilter: 'all',
  pAttMonth: todayISO().slice(0, 7)
};

function labelLeaveType(type, en) {
  const map = {
    sick: en ? 'Sick / Medical' : 'နေမကောင်း / ဆေးခွင့်',
    family: en ? 'Family' : 'မိသားစုကိစ္စ',
    travel: en ? 'Travel' : 'ခရီးသွား',
    other: en ? 'Other' : 'အခြား'
  };
  return map[type] || type || (en ? 'Leave' : 'ခွင့်');
}

function labelEventKind(kind, en) {
  const map = {
    activity: en ? '🎉 Activity' : '🎉 Activity / ပွဲ',
    holiday: en ? '🏖️ Holiday' : '🏖️ ကျောင်းပိတ်ရက်',
    exam: en ? '📘 Exam' : '📘 စာမေးပွဲ',
    notice: en ? '📢 Notice' : '📢 အသိပေးစာ',
    urgent: en ? '🚨 Urgent' : '🚨 အရေးပေါ်'
  };
  return map[kind] || kind;
}

function labelDropStatus(st, en) {
  const map = {
    parent_confirmed: en ? 'Parent Dropped Off (Confirm!)' : 'မိဘ ပို့ပြီး (ဆရာမ Confirm ရန်)',
    teacher_confirmed: en ? 'Accepted by Teacher ✓' : 'ဆရာမ လက်ခံပြီး ✓',
    on_the_way: en ? 'Parent On the Way' : 'မိဘ လာနေပြီ',
    arrived: en ? 'Parent Arrived at Gate' : 'မိဘ ကျောင်းရောက်ပြီ',
    picked_up: en ? 'Parent Picked Up (Confirm!)' : 'မိဘ ကြိုပြီး (ဆရာမ Confirm ရန်)'
  };
  return map[st] || (en ? 'Not started' : 'မရှိသေး');
}

function openImageModal(dataUrl, title = 'Attachment', lang = getLang()) {
  if (!dataUrl) return;
  const en = lang === 'en';
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-box wide" style="text-align:center;">
      <div class="card-title">
        <span>📎 ${escapeHtml(title)}</span>
        <button id="pimg-close" class="btn btn-xs btn-outline">${escapeHtml(t('close', lang))}</button>
      </div>
      <img src="${escapeHtml(dataUrl)}" alt="${escapeHtml(title)}" style="max-width:100%; max-height:70dvh; border-radius:12px; border:1px solid #cbd5e1;" />
      <div style="margin-top:8px; font-size:11.5px; color:#64748b;">${en ? 'Compressed attachment preview' : 'ပူးတွဲပုံ ပြသမှု'}</div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#pimg-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

function markApprovedLeaveAttendance(store, leaveObj) {
  if (leaveObj.isTeacherLeave) return;
  const totalDays = Math.min(31, daysBetweenInclusive(leaveObj.startDate, leaveObj.endDate));
  for (let i = 0; i < totalDays; i++) {
    const dt = addDaysISO(leaveObj.startDate, i);
    const attId = `${store.tenantId}_${dt}_${leaveObj.studentId}`;
    store.put('attendance', attId, {
      date: dt, classId: leaveObj.classId, studentId: leaveObj.studentId,
      status: 'excused', markedBy: store.profile.email,
      note: `${leaveObj.type || 'leave'}: ${String(leaveObj.reason || '').slice(0, 60)}`
    }, true);
  }
}

function officeHoursForClass(store, classId) {
  const cls = store.getClassById(classId);
  if (cls?.officeHours) return cls.officeHours;
  return store.profile?.tenant?.defaultOfficeHours || '08:00 AM - 04:30 PM';
}

function isPastTimeHHMM(hhmm = '09:30') {
  const [h, m] = String(hhmm || '09:30').split(':').map(Number);
  if (!Number.isFinite(h)) return false;
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + (Number.isFinite(m) ? m : 0);
}

function noAssignmentCard(store, role, lang) {
  const en = lang === 'en';
  const schoolName = store.profile?.tenant?.schoolName || 'International School';
  const schoolPhone = store.profile?.tenant?.contactPhone || '';
  const msg = role === 'teacher'
    ? (en
      ? `No class is assigned to ${store.profile.email} yet. Please share this Gmail with the School Office.`
      : `သင့်အကောင့် (${store.profile.email}) သို့ တာဝန်ကျအတန်း မချထားရသေးပါ။ ဤ Gmail ကို ကျောင်းရုံးခန်းသို့ ပေးပို့အကြောင်းကြားပေးပါ။`)
    : (en
      ? `No student profile is linked to ${store.profile.email} yet. Please share this Gmail with the School Office.`
      : `သင့်အကောင့် (${store.profile.email}) သို့ သား/သမီး ကျောင်းသားစာရင်း မချိတ်ဆက်ရသေးပါ။ ဤ Gmail ကို ကျောင်းရုံးခန်းသို့ ပေးပို့ချိတ်ဆက်ပေးပါ။`);
  return `
    <div class="card">
      <div class="card-title">⏳ ${en ? 'Waiting for School Setup' : 'ကျောင်းရုံးခန်း ချိတ်ဆက်မှု စောင့်ဆိုင်းဆဲ'}</div>
      <div class="note-box">${escapeHtml(msg)}</div>
      ${renderSchoolOfficeCardHTML({ schoolName, schoolPhone, lang })}
    </div>
  `;
}

function renderMemberNotiCard(lang) {
  const en = lang === 'en';
  const prefs = loadNotiPrefs();
  return `
    <div class="card">
      <div class="card-title"><span>🔔 ${en ? 'Alert Settings' : 'Notification အသိပေးချက် ဆက်တင်'}</span></div>
      <div id="mnoti-perm" class="note-box">...</div>
      <div style="display:flex; gap:12px; flex-wrap:wrap; font-size:12.5px; margin-bottom:9px;">
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer;"><input id="mnoti-snd" type="checkbox" ${prefs.soundEnabled ? 'checked' : ''} style="width:auto;" /> ${escapeHtml(t('soundOn', lang))}</label>
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer;"><input id="mnoti-vib" type="checkbox" ${prefs.vibrateEnabled ? 'checked' : ''} style="width:auto;" /> ${escapeHtml(t('vibOn', lang))}</label>
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <button id="mnoti-enable" class="btn btn-xs btn-teal" style="display:none;">${escapeHtml(t('enableNoti', lang))}</button>
        <button id="mnoti-test" class="btn btn-xs btn-gold">${escapeHtml(t('testNoti', lang))}</button>
        <button id="mnoti-open" class="btn btn-xs btn-outline">🔔 ${escapeHtml(t('notiBell', lang))}</button>
      </div>
    </div>
  `;
}

function bindMemberNotiCard(el, store, lang, navigate, openNotiCenter) {
  const permEl = el.querySelector('#mnoti-perm');
  const enBtn = el.querySelector('#mnoti-enable');
  if (!permEl) return;
  const refresh = async () => {
    const st = await getNotiPermissionStatus();
    if (st === 'granted') { permEl.textContent = t('notiReady', lang); enBtn.style.display = 'none'; }
    else if (st === 'web') { permEl.textContent = t('notiWebNote', lang); enBtn.style.display = 'none'; }
    else { permEl.textContent = t('notiDenied', lang); enBtn.style.display = 'inline-flex'; }
  };
  refresh();
  enBtn.onclick = async () => {
    await initSchoolNotifications({ onTap: (ex) => navigate(ex?.targetTab || 'cal') });
    await refresh();
  };
  el.querySelector('#mnoti-snd').onchange = (e) => saveNotiPrefs({ soundEnabled: e.target.checked });
  el.querySelector('#mnoti-vib').onchange = (e) => saveNotiPrefs({ vibrateEnabled: e.target.checked });
  el.querySelector('#mnoti-test').onclick = () => triggerLocalTestNotification(store.profile, () => navigate('cal'));
  el.querySelector('#mnoti-open').onclick = () => openNotiCenter();
}

// ============================================================================
// TEACHER PANEL ROUTER
// ============================================================================
export function renderTeacherTab(el, ctx) {
  const { store, lang, toast, activeClassId } = ctx;
  const myClasses = store.getMyClasses(todayISO());
  if (myClasses.length === 0) {
    el.innerHTML = noAssignmentCard(store, 'teacher', lang);
    bindGuideEvents(el, toast, 'teacher', lang);
    return;
  }
  const clsId = (activeClassId && myClasses.some((c) => c.id === activeClassId)) ? activeClassId : myClasses[0].id;
  const clsObj = store.getClassById(clsId);
  const me = sanitizeEmail(store.profile.email);
  const isSubstitute = store.getActiveSubstitutes(todayISO()).some(
    (sub) => sub.classId === clsId && sanitizeEmail(sub.substituteTeacherEmail) === me
  ) && !(Array.isArray(store.profile.classIds) && store.profile.classIds.includes(clsId)) && sanitizeEmail(clsObj?.teacherEmail) !== me;

  const nextCtx = { ...ctx, clsId, clsObj, isSubstitute };
  const { tab } = ctx;
  if (tab === 'att') renderTeacherAttendance(el, nextCtx);
  else if (tab === 'pickup') renderTeacherPickup(el, nextCtx);
  else if (tab === 'leaves') renderTeacherLeaves(el, nextCtx);
  else if (tab === 'cal') renderTeacherCalendar(el, nextCtx);
  else if (tab === 'diary') renderTeacherDiary(el, nextCtx);
  else if (tab === 'chat') renderTeacherChat(el, nextCtx);
  else renderTeacherAttendance(el, nextCtx);
}

// ---------- Teacher 1: Smart Roll Call + Cut-off Sync to Owner & Operator ----------
function renderTeacherAttendance(el, { store, clsId, clsObj, isSubstitute, lang, toast }) {
  const en = lang === 'en';
  const students = store.getActiveList('students').filter((s) => s.classId === clsId);
  const cutoff = store.profile?.tenant?.attendanceCutoffTime || '09:30';
  const pkCutoff = store.profile?.tenant?.pickupCutoffTime || '16:00';

  const existingMap = {};
  store.getActiveList('attendance')
    .filter((a) => a.date === pui.attDate && a.classId === clsId)
    .forEach((a) => { existingMap[a.studentId] = a.status; });

  const excusedMap = {};
  store.getActiveList('leaves')
    .filter((l) => !l.isTeacherLeave && l.status === 'approved' && l.classId === clsId && l.startDate <= pui.attDate && (l.endDate || l.startDate) >= pui.attDate)
    .forEach((l) => { excusedMap[l.studentId] = true; });

  const draft = {};
  students.forEach((s) => { draft[s.id] = existingMap[s.id] || (excusedMap[s.id] ? 'excused' : 'present'); });

  const todayDrops = store.getActiveList('dropoffs').filter((d) => d.date === pui.attDate && d.classId === clsId);
  const alreadySubmitted = Object.keys(existingMap).length > 0;
  const overdue = pui.attDate === todayISO() && !alreadySubmitted && isPastTimeHHMM(cutoff);

  el.innerHTML = `
    ${isSubstitute ? `<div class="note-box" style="border-left-color:#d97706; background:#fffbeb; color:#92400e;">🔄 <strong>${en ? 'Substitute / Acting Teacher Mode' : 'ယာယီတာဝန် (Substitute Teacher)'}</strong> — ${escapeHtml(clsObj?.name || '')}</div>` : ''}
    ${overdue ? `<div class="card" style="border-left:5px solid #dc2626; background:#fff5f5; margin-bottom:9px;"><strong style="color:#991b1b;">⏰ ${en ? `Past Cut-off Time (${cutoff})! Please submit today's attendance now.` : `သတ်မှတ်ချိန် (${cutoff}) ကျော်လွန်နေပါပြီ — ယနေ့ ကျောင်းတက်စာရင်း အမြန်တင်ပြပါ။`}</strong></div>` : ''}

    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">${en ? 'Class Students' : 'အတန်းကျောင်းသား'}</div><div class="kpi-val">${students.length}</div></div>
      <div class="kpi-card teal"><div class="kpi-label">${en ? 'Drop-off Accepted' : 'ကျောင်းပို့ လက်ခံပြီး'}</div><div class="kpi-val">${todayDrops.filter((d) => d.dropoffStatus === 'teacher_confirmed').length}</div></div>
      <div class="kpi-card gold"><div class="kpi-label">${en ? 'Cut-off Times' : 'Cut-off အချိန်'}</div><div class="kpi-val" style="font-size:13px;">${escapeHtml(cutoff)} / ${escapeHtml(pkCutoff)}</div></div>
      <div class="kpi-card"><div class="kpi-label">${en ? 'Sync Status' : 'Admin Sync'}</div><div class="kpi-val" style="font-size:13px;">${todayDrops.some((d) => d.syncedToAdmin) ? '✅ Synced' : (en ? 'Draft' : 'မပို့ရသေး')}</div></div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>✅ ${escapeHtml(clsObj?.name || '')} — ${en ? 'Daily Roll Call' : 'နေ့စဉ် ကျောင်းတက်စာရင်း'}</span>
        <button id="ta-all-present" class="btn btn-xs btn-teal">${en ? 'Reset Present' : 'အားလုံး တက်'}</button>
      </div>
      <div class="field" style="margin-bottom:9px; max-width:220px;">
        <label>${en ? 'Date' : 'ရက်စွဲ'}</label>
        <input id="ta-date" type="date" value="${escapeHtml(pui.attDate)}" />
      </div>
      ${students.length === 0
        ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No students in this class.' : 'ဤအတန်းတွင် ကျောင်းသား မရှိသေးပါ'}</p>`
        : students.map((s) => `
          <div class="roll-row" data-t-row="${escapeHtml(s.id)}">
            <div style="min-width:0; flex:1;">
              <strong>${escapeHtml(s.name)}</strong>
              ${s.allergies ? `<span class="badge badge-allergy" style="margin-left:4px;">⚠️ ${escapeHtml(s.allergies)}</span>` : ''}
              ${excusedMap[s.id] ? `<div style="font-size:10.5px; color:#6d28d9; font-weight:700;">📝 ${en ? 'Approved Leave' : 'ခွင့်ပြုပြီး'}</div>` : ''}
            </div>
            <div class="roll-btns">
              ${['present', 'late', 'absent', 'excused'].map((st) => `
                <button type="button" class="roll-pill ${st} ${draft[s.id] === st ? 'active' : ''}" data-tpick="${escapeHtml(s.id)}|${st}">${escapeHtml(t(st, lang))}</button>
              `).join('')}
            </div>
          </div>
        `).join('')}

      ${students.length > 0 ? `
        <div class="field" style="margin-top:10px;">
          <label>${en ? 'Teacher Edit / Review Note (optional — sent with Cut-off Sync)' : 'ဆရာမ ပြင်ဆင်ချက် / မှတ်ချက် (Owner & Operator ထံ ပူးတွဲပို့မည်)'}</label>
          <input id="ta-sync-note" placeholder="${en ? 'e.g. All drop-offs verified, 1 late arrival' : 'ဥပမာ - ကြို/ပို့စာရင်း စစ်ဆေးအတည်ပြုပြီးပါပြီ'}" />
        </div>
        <div style="display:flex; gap:7px; flex-wrap:wrap; margin-top:10px;">
          <button id="ta-save" class="btn btn-primary" style="flex:1;">💾 ${en ? 'Save Attendance' : 'ကျောင်းတက်စာရင်း သိမ်းမည်'}</button>
          <button id="ta-sync-admin" class="btn btn-gold" style="flex:1;">📤 ${en ? 'Confirm & Sync to Owner/Operator' : 'Owner & Operator ထံ Sync ပို့မည်'}</button>
        </div>
      ` : ''}
    </div>
  `;

  el.querySelector('#ta-date').onchange = (e) => {
    pui.attDate = e.target.value || todayISO();
    renderTeacherAttendance(el, { store, clsId, clsObj, isSubstitute, lang, toast });
  };
  el.querySelectorAll('[data-tpick]').forEach((btn) => {
    btn.onclick = () => {
      const [sid, st] = btn.dataset.tpick.split('|');
      draft[sid] = st;
      const row = el.querySelector(`[data-t-row="${sid}"]`);
      if (row) {
        row.querySelectorAll('.roll-pill').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
      }
    };
  });
  el.querySelector('#ta-all-present').onclick = () => {
    students.forEach((s) => { draft[s.id] = excusedMap[s.id] ? 'excused' : 'present'; });
    el.querySelectorAll('.roll-row').forEach((row) => {
      const sid = row.dataset.tRow;
      row.querySelectorAll('.roll-pill').forEach((p) => p.classList.toggle('active', draft[sid] === p.dataset.tpick.split('|')[1]));
    });
  };

  const saveRoll = (alsoSyncAdmin = false) => {
    const editNote = el.querySelector('#ta-sync-note')?.value.trim() || '';
    let alerts = 0;
    students.forEach((s) => {
      const status = draft[s.id] || 'present';
      const prev = existingMap[s.id];
      const attId = `${store.tenantId}_${pui.attDate}_${s.id}`;
      store.put('attendance', attId, {
        date: pui.attDate, classId: clsId, studentId: s.id, status,
        markedBy: store.profile.email, note: editNote, deleted: false
      }, true);

      if (alsoSyncAdmin) {
        const dropId = `${store.tenantId}_${pui.attDate}_${s.id}`;
        const curDrop = store.getActiveList('dropoffs').find((x) => x.id === dropId) || {
          date: pui.attDate, classId: clsId, studentId: s.id,
          dropoffStatus: status === 'present' || status === 'late' ? 'teacher_confirmed' : 'absent',
          pickupStatus: ''
        };
        store.put('dropoffs', dropId, {
          ...curDrop,
          syncedToAdmin: true,
          syncedAt: Date.now(),
          syncedBy: store.profile.email,
          editNote: editNote || curDrop.editNote || '',
          deleted: false
        }, true);
      }

      if (status === 'absent' && prev !== 'absent' && !excusedMap[s.id]) {
        const pEmails = store.getParentEmailsForStudent(s.id);
        store.notify({
          category: 'attendance',
          title: en ? `🚨 Unexcused Absence: ${s.name}` : `🚨 ခွင့်မတိုင်ဘဲ ပျက်ကွက်: ${s.name}`,
          body: `${s.name} (${clsObj?.name || ''}) — ${pui.attDate}`,
          targetRoles: ['parent', 'owner', 'operator'],
          targetEmails: pEmails,
          targetClassIds: [clsId],
          targetStudentIds: [s.id],
          stepLabel: 'ဆရာမ → မိဘ → Owner/Operator',
          targetTab: 'att',
          refId: attId
        });
        alerts += 1;
      }
    });

    if (alsoSyncAdmin) {
      store.notify({
        category: 'activity',
        title: en ? `📤 Daily Sync Submitted: ${clsObj?.name || ''}` : `📤 တစ်နေ့တာ ကျောင်းတက်/ကြိုပို့ Sync တင်ပြီး (${clsObj?.name || ''})`,
        body: `${pui.attDate} · ${students.length} ${en ? 'students' : 'ဦး'}${editNote ? ` · ${editNote}` : ''}`,
        targetRoles: ['owner', 'operator'],
        targetClassIds: [clsId],
        stepLabel: 'ဆရာမ (Confirm) → Owner & Operator',
        targetTab: 'att'
      });
      store.logAudit('teacher_daily_sync', `${clsObj?.name || clsId} (${pui.attDate})`, editNote);
    } else {
      store.logAudit('teacher_attendance_saved', `${clsObj?.name || clsId} (${pui.attDate})`);
    }
    store.save();
    toast(alsoSyncAdmin
      ? (en ? '✅ Confirmed & synced to Owner & Operator!' : '✅ Owner နှင့် Operator ထံ Sync ပို့ပြီးပါပြီ')
      : (en ? `✅ Saved (${alerts} absent alert)` : `✅ သိမ်းပြီးပါပြီ (ပျက် Alert ${alerts} ခု)`));
  };

  if (el.querySelector('#ta-save')) el.querySelector('#ta-save').onclick = () => saveRoll(false);
  if (el.querySelector('#ta-sync-admin')) el.querySelector('#ta-sync-admin').onclick = () => saveRoll(true);
}

// ---------- Teacher 2: Drop-off / Pick-up Confirmation + PIN + Allergy Roster ----------
function renderTeacherPickup(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const today = todayISO();
  const students = store.getActiveList('students').filter((s) => s.classId === clsId);
  const drops = store.getActiveList('dropoffs').filter((d) => d.date === today && d.classId === clsId);
  const pinList = store.getActiveList('pickups').filter((p) => p.classId === clsId && p.date >= today);

  el.innerHTML = `
    <div class="card" style="border-left:5px solid #0f766e;">
      <div class="card-title">
        <span>🏫 ${escapeHtml(clsObj?.name || '')} — ${en ? `Drop-off & Pick-up Confirmation (${today})` : `ကျောင်းပို့ / လာကြို အတည်ပြုစနစ် (${today})`}</span>
        <button id="tp-sync-all" class="btn btn-xs btn-gold">📤 ${en ? 'Sync to Owner/Op' : 'Admin ထံ Sync'}</button>
      </div>
      <div class="note-box">
        ℹ️ ${en
          ? 'Confirm parent Drop-off requests to officially accept the child, and confirm Pick-up requests before handing over.'
          : 'မိဘမှ ကျောင်းပို့ပြီး/လာကြိုနေကြောင်း နှိပ်လိုက်လျှင် ဤနေရာတွင် ချက်ချင်းပေါ်မည်ဖြစ်ပြီး <strong>ဆရာမ Confirm ပေးမှသာ</strong> လက်ခံ/အပ်နှံ မှတ်တမ်းဝင်ပါမည်။'}
      </div>
      ${students.length === 0 ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No students' : 'ကျောင်းသား မရှိပါ'}</p>` : students.map((s) => {
        const d = drops.find((x) => x.studentId === s.id);
        const dropSt = d?.dropoffStatus || '';
        const pickSt = d?.pickupStatus || '';
        return `
          <div class="event-card ${dropSt === 'parent_confirmed' || pickSt === 'arrived' || pickSt === 'picked_up' ? 'activity' : ''}">
            <div class="event-head">
              <div class="event-title">🧒 ${escapeHtml(s.name)} ${s.allergies ? `<span class="badge badge-allergy">⚠️ ${escapeHtml(s.allergies)}</span>` : ''}</div>
              ${d?.syncedToAdmin ? `<span class="badge badge-ok">Synced ✓</span>` : ''}
            </div>
            <div class="event-meta">
              🏫 ${en ? 'Drop-off' : 'ကျောင်းပို့'}: <strong>${escapeHtml(labelDropStatus(dropSt, en))}</strong>
              &nbsp;|&nbsp;
              🚗 ${en ? 'Pick-up' : 'လာကြို'}: <strong>${escapeHtml(labelDropStatus(pickSt, en))}</strong>
            </div>
            <div class="event-actions">
              <button class="btn btn-xs ${dropSt === 'teacher_confirmed' ? 'btn-outline' : 'btn-teal'}" data-tdrop-ok="${escapeHtml(s.id)}">${escapeHtml(t('teacherAccept', lang))}</button>
              <button class="btn btn-xs ${pickSt === 'teacher_confirmed' ? 'btn-outline' : 'btn-primary'}" data-tpick-ok="${escapeHtml(s.id)}">${escapeHtml(t('teacherHandover', lang))}</button>
              <button class="btn btn-xs btn-outline" data-tedit-drop="${escapeHtml(s.id)}">✏️ ${en ? 'Edit Note' : 'ပြင်ဆင်ချက်'}</button>
            </div>
          </div>
        `;
      }).join('')}
    </div>

    ${pinList.length > 0 ? `
      <div class="card">
        <div class="card-title">🔐 ${en ? 'Temporary Pickup PIN Requests' : 'အခြားလာကြိုသူ PIN စစ်ဆေးရန်'}</div>
        ${pinList.map((p) => `
          <div class="roll-row">
            <div><strong>${escapeHtml(store.getStudentById(p.studentId)?.name || p.studentId)}</strong> · ${escapeHtml(p.pickupName)} (${escapeHtml(p.pickupPhone || '-')})</div>
            ${p.status !== 'handed_over'
              ? `<button class="btn btn-xs btn-teal" data-tpk-verify="${escapeHtml(p.id)}">🔐 Verify PIN</button>`
              : `<span class="badge badge-ok">Handed Over ✓</span>`}
          </div>
        `).join('')}
      </div>
    ` : ''}

    <div class="card">
      <div class="card-title">🩺 ${en ? 'Allergy & Emergency Roster' : 'Allergy နှင့် အရေးပေါ်ဖုန်းစာရင်း'}</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Student' : 'ကျောင်းသား'}</th><th>Allergy</th><th>${en ? 'Regular Pickup' : 'ပုံမှန်ကြိုသူ'}</th><th>${en ? 'Emergency' : 'ဖုန်း'}</th></tr></thead>
          <tbody>
            ${students.map((s) => `
              <tr>
                <td><strong>${escapeHtml(s.name)}</strong></td>
                <td>${s.allergies ? `<span class="badge badge-allergy">${escapeHtml(s.allergies)}</span>` : '-'}</td>
                <td style="font-size:11px;">${escapeHtml(s.authorizedPickups || '-')}</td>
                <td>${s.emergencyPhone ? `<a href="tel:${escapeHtml(String(s.emergencyPhone).replace(/[^0-9+]/g, ''))}" class="btn btn-xs btn-outline">📞 ${escapeHtml(s.emergencyPhone)}</a>` : '-'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelectorAll('[data-tdrop-ok]').forEach((b) => {
    b.onclick = () => {
      const sid = b.dataset.tdropOk;
      const stu = store.getStudentById(sid);
      const dropId = `${store.tenantId}_${today}_${sid}`;
      const cur = drops.find((x) => x.id === dropId) || { date: today, classId: clsId, studentId: sid };
      store.put('dropoffs', dropId, {
        ...cur, dropoffStatus: 'teacher_confirmed', dropoffConfirmedBy: store.profile.email,
        dropoffConfirmedAt: Date.now(), deleted: false
      }, true);
      // Auto mark Present in attendance
      store.put('attendance', `${store.tenantId}_${today}_${sid}`, {
        date: today, classId: clsId, studentId: sid, status: 'present',
        markedBy: store.profile.email, note: 'Drop-off confirmed', deleted: false
      }, true);
      store.notify({
        category: 'pickup',
        title: en ? `✅ Child Accepted: ${stu?.name || ''}` : `✅ ကျောင်းသို့ လက်ခံပြီး: ${stu?.name || ''}`,
        body: en ? `${stu?.name || ''} safely checked in by teacher.` : `${stu?.name || ''} ကို ဆရာမမှ စနစ်တကျ လက်ခံပြီးပါပြီ။`,
        targetRoles: ['parent'],
        targetEmails: store.getParentEmailsForStudent(sid),
        targetStudentIds: [sid],
        stepLabel: 'ဆရာမ (Confirm) → မိဘ',
        targetTab: 'pickup',
        refId: dropId
      });
      store.logAudit('dropoff_teacher_confirmed', stu?.name || sid);
      store.save();
      toast(en ? '✅ Drop-off confirmed & parent notified' : '✅ လက်ခံအတည်ပြုပြီး မိဘထံ အကြောင်းကြားပြီးပါပြီ');
    };
  });

  el.querySelectorAll('[data-tpick-ok]').forEach((b) => {
    b.onclick = () => {
      const sid = b.dataset.tpickOk;
      const stu = store.getStudentById(sid);
      const dropId = `${store.tenantId}_${today}_${sid}`;
      const cur = drops.find((x) => x.id === dropId) || { date: today, classId: clsId, studentId: sid };
      store.put('dropoffs', dropId, {
        ...cur, pickupStatus: 'teacher_confirmed', pickupConfirmedBy: store.profile.email,
        pickupConfirmedAt: Date.now(), deleted: false
      }, true);
      store.notify({
        category: 'pickup',
        title: en ? `🤝 Safe Pick-up Confirmed: ${stu?.name || ''}` : `🤝 မိဘလက်ထဲ အပ်နှံပြီး: ${stu?.name || ''}`,
        body: en ? `${stu?.name || ''} handed over safely.` : `${stu?.name || ''} ကို မိဘလက်ထဲသို့ စနစ်တကျ အပ်နှံပြီးပါပြီ။`,
        targetRoles: ['parent'],
        targetEmails: store.getParentEmailsForStudent(sid),
        targetStudentIds: [sid],
        stepLabel: 'ဆရာမ (Confirm) → မိဘ',
        targetTab: 'pickup',
        refId: dropId
      });
      store.logAudit('pickup_teacher_confirmed', stu?.name || sid);
      store.save();
      toast(en ? '✅ Pick-up handover confirmed!' : '✅ အပ်နှံပြီးကြောင်း အတည်ပြုပြီးပါပြီ');
    };
  });

  el.querySelectorAll('[data-tedit-drop]').forEach((b) => {
    b.onclick = () => {
      const sid = b.dataset.teditDrop;
      const stu = store.getStudentById(sid);
      const dropId = `${store.tenantId}_${today}_${sid}`;
      const cur = drops.find((x) => x.id === dropId) || { date: today, classId: clsId, studentId: sid };
      const note = prompt(en ? `Edit note for ${stu?.name || ''}:` : `${stu?.name || ''} အတွက် ပြင်ဆင်ချက်မှတ်ချက်:`, cur.editNote || '');
      if (note === null) return;
      store.put('dropoffs', dropId, { ...cur, editNote: note.trim(), editedBy: store.profile.email, editedAt: Date.now(), deleted: false }, true);
      store.logAudit('dropoff_teacher_edited', stu?.name || sid, note.trim());
      store.save();
      toast(en ? 'Edit note saved' : 'ပြင်ဆင်ချက် သိမ်းပြီးပါပြီ');
    };
  });

  el.querySelector('#tp-sync-all').onclick = () => {
    const note = prompt(en ? 'Final sync note for Owner & Operator (optional):' : 'Owner & Operator ထံ ပို့မည့် မှတ်ချက်တို (မထည့်လည်းရ):', '');
    if (note === null) return;
    students.forEach((s) => {
      const dropId = `${store.tenantId}_${today}_${s.id}`;
      const cur = drops.find((x) => x.id === dropId) || { date: today, classId: clsId, studentId: s.id };
      store.put('dropoffs', dropId, { ...cur, syncedToAdmin: true, syncedAt: Date.now(), syncedBy: store.profile.email, editNote: note.trim() || cur.editNote || '', deleted: false }, true);
    });
    store.notify({
      category: 'activity',
      title: en ? `📤 Drop-off/Pick-up Synced: ${clsObj?.name || ''}` : `📤 ကြို/ပို့ စာရင်း Sync ပို့ပြီး (${clsObj?.name || ''})`,
      body: `${today}${note.trim() ? ` · ${note.trim()}` : ''}`,
      targetRoles: ['owner', 'operator'],
      targetClassIds: [clsId],
      stepLabel: 'ဆရာမ → Owner & Operator',
      targetTab: 'att'
    });
    store.logAudit('dropoff_synced_admin', `${clsObj?.name || clsId} (${today})`, note.trim());
    store.save();
    toast(en ? '✅ Synced to Owner & Operator!' : '✅ Owner နှင့် Operator ထံ Sync ပို့ပြီးပါပြီ');
  };

  el.querySelectorAll('[data-tpk-verify]').forEach((b) => {
    b.onclick = () => {
      const p = pinList.find((x) => x.id === b.dataset.tpkVerify);
      if (!p) return;
      const entered = prompt(en ? `Enter 4-digit PIN from ${p.pickupName}:` : `${p.pickupName} ထံမှ PIN ၄ လုံး ရိုက်ပါ:`);
      if (entered === null) return;
      if (String(entered).trim() !== String(p.pinCode).trim()) return toast(en ? '❌ PIN mismatch!' : '❌ PIN မကိုက်ညီပါ');
      store.put('pickups', p.id, { ...p, status: 'handed_over', handedOverAt: Date.now(), handedOverBy: store.profile.email }, true);
      store.logAudit('pickup_pin_verified', p.studentId);
      store.save();
      toast(en ? '✅ PIN verified!' : '✅ PIN မှန်ကန်ပြီး လွှဲပြီးပါပြီ');
    };
  });
}

// ---------- Teacher 3: Self Leave + Teacher KPay/Salary Slips + Student Leaves ----------
function renderTeacherLeaves(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const me = sanitizeEmail(store.profile.email);
  const mySlips = store.getActiveList('payroll').filter((p) => sanitizeEmail(p.teacherEmail) === me && p.status === 'paid');
  const myOwnLeaves = store.getActiveList('leaves').filter((l) => l.isTeacherLeave && sanitizeEmail(l.teacherEmail) === me);
  const clsLeaves = store.getActiveList('leaves')
    .filter((l) => !l.isTeacherLeave && l.classId === clsId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const draftKey = `t_leave_${me}`;
  const draftData = loadFormDraft(draftKey) || {};

  el.innerHTML = `
    <div class="grid-2">
      <div class="card" style="border-left:5px solid #0f2957;">
        <div class="card-title">📝 ${en ? 'Submit My Teacher Leave (to Owner / Operator)' : 'ဆရာမ ကိုယ်တိုင် ခွင့်တိုင်ရန် (Owner / Operator ထံ)'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Type' : 'အမျိုးအစား'}</label><select id="tl-self-type"><option value="sick">${en ? 'Sick' : 'နေမကောင်း'}</option><option value="family">${en ? 'Family' : 'မိသားစု'}</option><option value="other">${en ? 'Other' : 'အခြား'}</option></select></div>
          <div class="field"><label>${en ? 'Start Date *' : 'စတင်ရက် *'}</label><input id="tl-self-start" type="date" value="${escapeHtml(draftData.startDate || todayISO())}" /></div>
          <div class="field"><label>${en ? 'End Date *' : 'ပြီးဆုံးရက် *'}</label><input id="tl-self-end" type="date" value="${escapeHtml(draftData.endDate || todayISO())}" /></div>
          <div class="field full"><label>${en ? 'Reason * (Auto-saved Draft)' : 'အကြောင်းရင်း * (Offline Draft အော်တိုသိမ်း)'}</label><textarea id="tl-self-reason">${escapeHtml(draftData.reason || '')}</textarea></div>
        </div>
        <button id="tl-self-submit" class="btn btn-primary btn-sm">📤 ${en ? 'Submit Teacher Leave' : 'ခွင့်တိုင်စာ ပေးပို့မည်'}</button>
        ${myOwnLeaves.length > 0 ? `<div style="margin-top:8px; font-size:11.5px; color:#475569;">${myOwnLeaves.slice(0, 3).map((l) => `<div>• ${escapeHtml(l.startDate)} ~ ${escapeHtml(l.endDate)} — <strong>${escapeHtml(l.status)}</strong></div>`).join('')}</div>` : ''}
      </div>

      <div class="card" style="border-left:5px solid #d97706;">
        <div class="card-title">💳 ${en ? 'My KPay Account & Salary Slips' : 'မိမိ KPay အကောင့် & လစာပြေစာများ'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'KPay Phone (09...)' : 'KPay ဖုန်းနံပါတ်'}</label><input id="tk-phone" value="${escapeHtml(store.profile.kpayPhone || '')}" placeholder="09xxxxxxxxx" /></div>
          <div class="field"><label>${en ? 'KPay Account Name' : 'KPay အကောင့်အမည်'}</label><input id="tk-name" value="${escapeHtml(store.profile.kpayName || store.profile.displayName || '')}" /></div>
        </div>
        <button id="tk-save" class="btn btn-gold btn-xs">✅ ${en ? 'Save & Verify My KPay' : 'KPay သိမ်းပြီး မှန်ကန်ကြောင်း အတည်ပြုမည်'}</button>
        <div style="margin-top:9px;">
          ${mySlips.length === 0
            ? `<p style="font-size:12px; color:#64748b;">${en ? 'No paid salary slips yet.' : 'လစာပြေစာ မရှိသေးပါ'}</p>`
            : mySlips.slice(0, 5).map((p) => `
              <div style="display:flex; justify-content:space-between; align-items:center; padding:5px 0; border-bottom:1px dashed #e2e8f0; font-size:12px;">
                <span><strong>${escapeHtml(p.periodKey)}</strong> · ${formatKs(p.netPay)}</span>
                <button class="btn btn-xs btn-outline" data-tslip="${escapeHtml(p.id)}">🖨️ Slip</button>
              </div>
            `).join('')}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>🎒 ${escapeHtml(clsObj?.name || '')} — ${en ? 'Student Leave Queue' : 'ကျောင်းသား ခွင့်တိုင်စာများ'}</span></div>
      ${clsLeaves.length === 0 ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No student leaves.' : 'ကျောင်းသား ခွင့်တိုင်စာ မရှိပါ'}</p>` : clsLeaves.slice(0, 15).map((l) => {
        const stu = store.getStudentById(l.studentId);
        return `
          <div class="event-card">
            <div class="event-head">
              <div class="event-title">${escapeHtml(stu?.name || l.studentId)}</div>
              <span class="badge ${l.status === 'approved' ? 'badge-approved' : l.status === 'rejected' ? 'badge-rejected' : 'badge-pending'}">${escapeHtml(l.status)}</span>
            </div>
            <div class="event-meta">📅 ${escapeHtml(l.startDate)} ~ ${escapeHtml(l.endDate || l.startDate)} · ${escapeHtml(labelLeaveType(l.type, en))}</div>
            <div class="event-body">${escapeHtml(l.reason || '-')}</div>
            <div class="event-actions">
              ${l.attachment ? `<button class="btn btn-xs btn-outline" data-tl-img="${escapeHtml(l.id)}">📎</button>` : ''}
              ${l.status === 'pending' ? `
                <button class="btn btn-xs btn-teal" data-tl-act="${escapeHtml(l.id)}|approved">${escapeHtml(t('approve', lang))}</button>
                <button class="btn btn-xs btn-danger" data-tl-act="${escapeHtml(l.id)}|rejected">${escapeHtml(t('reject', lang))}</button>
                <button class="btn btn-xs btn-gold" data-tl-esc="${escapeHtml(l.id)}">${escapeHtml(t('escalate', lang))}</button>
              ` : ''}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  // Auto-save teacher leave draft on input
  const saveDraftNow = () => saveFormDraft(draftKey, {
    startDate: el.querySelector('#tl-self-start').value,
    endDate: el.querySelector('#tl-self-end').value,
    reason: el.querySelector('#tl-self-reason').value
  });
  el.querySelector('#tl-self-reason').addEventListener('input', saveDraftNow);

  el.querySelector('#tl-self-submit').onclick = () => {
    const startDate = el.querySelector('#tl-self-start').value;
    const endDate = el.querySelector('#tl-self-end').value || startDate;
    const reason = el.querySelector('#tl-self-reason').value.trim();
    const dErr = validateDateRange(startDate, endDate, lang);
    if (dErr) return toast(`⚠️ ${dErr}`);
    if (!reason) return toast(en ? 'Enter leave reason' : 'အကြောင်းရင်း ရေးပါ');
    const id = uid('tlv');
    store.put('leaves', id, {
      isTeacherLeave: true, teacherEmail: me, teacherName: store.profile.displayName || me,
      classId: clsId, type: el.querySelector('#tl-self-type').value, startDate, endDate, reason,
      status: 'pending', deleted: false, createdAt: Date.now()
    }, true);
    clearFormDraft(draftKey);
    store.notify({
      category: 'leave',
      title: en ? `👩‍🏫 Teacher Leave: ${store.profile.displayName || me}` : `👩‍🏫 ဆရာမ ခွင့်တိုင်စာ: ${store.profile.displayName || me}`,
      body: `${startDate} ~ ${endDate} · ${reason.slice(0, 100)}`,
      targetRoles: ['owner', 'operator'],
      stepLabel: 'ဆရာမ → Owner & Operator',
      targetTab: 'leaves',
      refId: id
    });
    store.logAudit('teacher_leave_submitted', `${me} (${startDate} ~ ${endDate})`);
    store.save();
    toast(en ? '✅ Teacher leave submitted' : '✅ ခွင့်တိုင်စာ ပို့ပြီးပါပြီ');
  };

  el.querySelector('#tk-save').onclick = () => {
    const kpayPhone = el.querySelector('#tk-phone').value.trim();
    const kpayName = el.querySelector('#tk-name').value.trim();
    const pErr = validateMyanmarPhone(kpayPhone, lang);
    if (pErr) return toast(`⚠️ ${pErr}`);
    if (!kpayPhone || !kpayName) return toast(en ? 'Enter KPay phone & name' : 'KPay ဖုန်းနှင့် အမည် ထည့်ပါ');
    const existing = store.state.members.find((m) => sanitizeEmail(m.email) === me) || { email: me, role: 'teacher' };
    store.put('members', me, { ...existing, kpayPhone, kpayName, kpayVerified: true }, true);
    store.profile.kpayPhone = kpayPhone;
    store.profile.kpayName = kpayName;
    store.profile.kpayVerified = true;
    store.logAudit('teacher_kpay_verified', `${kpayName} (${kpayPhone})`);
    store.save();
    toast(en ? '✅ KPay saved & verified!' : '✅ KPay သိမ်းပြီး အတည်ပြုပြီးပါပြီ');
  };

  el.querySelectorAll('[data-tslip]').forEach((b) => {
    b.onclick = () => {
      const p = mySlips.find((x) => x.id === b.dataset.tslip);
      if (!p) return;
      openPrintableReceiptModal({
        title: en ? 'Salary Slip' : 'လစာပြေစာ (Salary Slip)',
        schoolName: store.profile?.tenant?.schoolName,
        receiptNo: p.id,
        lines: [
          [en ? 'Period' : 'လ', p.periodKey],
          ['KPay', p.kpayPhone || '-'],
          [en ? 'Base Salary' : 'ပုံသေလစာ', formatKs(p.baseSalary)],
          [en ? 'Bonus' : 'အပိုဆောင်း', formatKs(p.bonus)],
          [en ? 'Deduction' : 'ဖြတ်တောက်ငွေ', `-${formatKs(p.deduction)}`],
          ['Tx Ref ID', p.txRefId || '-']
        ],
        totalLabel: en ? 'Net Salary' : 'အသားတင်လစာ',
        totalValue: formatKs(p.netPay),
        footer: `${en ? 'Paid Date' : 'လွှဲရက်'}: ${p.paidDate || '-'}`,
        lang
      });
    };
  });

  el.querySelectorAll('[data-tl-img]').forEach((b) => {
    b.onclick = () => {
      const l = clsLeaves.find((x) => x.id === b.dataset.tlImg);
      if (l?.attachment) openImageModal(l.attachment, 'Attachment', lang);
    };
  });
  el.querySelectorAll('[data-tl-act]').forEach((b) => {
    b.onclick = () => {
      const [lid, nextSt] = b.dataset.tlAct.split('|');
      const l = clsLeaves.find((x) => x.id === lid);
      if (!l) return;
      const updated = { ...l, status: nextSt, reviewedBy: store.profile.email, reviewedAt: Date.now() };
      store.put('leaves', l.id, updated, true);
      if (nextSt === 'approved') markApprovedLeaveAttendance(store, updated);
      store.logAudit(`student_leave_${nextSt}`, l.studentId);
      store.save();
      toast(`✅ ${nextSt}`);
    };
  });
  el.querySelectorAll('[data-tl-esc]').forEach((b) => {
    b.onclick = () => {
      const l = clsLeaves.find((x) => x.id === b.dataset.tlEsc);
      if (!l) return;
      store.put('leaves', l.id, { ...l, status: 'escalated', escalatedBy: store.profile.email }, true);
      store.notify({ category: 'urgent', title: en ? 'Escalated Leave' : 'ပိုင်ရှင်ထံလွှဲ ခွင့်စာ', body: l.reason || '', targetRoles: ['owner', 'operator'], targetTab: 'leaves', refId: l.id });
      store.save();
      toast('↗️ Escalated');
    };
  });
}

// ---------- Teacher 4, 5, 6: Calendar, Diary & Chat ----------
function renderTeacherCalendar(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const events = store.getActiveList('events')
    .filter((e) => e.scope === 'school' || e.scope === clsId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-title">🎉 ${escapeHtml(clsObj?.name || '')} — ${en ? 'Post Class Activity' : 'အတန်းတွင်း Activity တင်ရန်'}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field"><label>${en ? 'Type' : 'အမျိုးအစား'}</label><select id="tev-kind"><option value="activity">🎉 Activity</option><option value="exam">📘 Exam</option><option value="notice">📢 Notice</option><option value="urgent">🚨 Urgent</option></select></div>
        <div class="field"><label>${en ? 'Date' : 'ရက်စွဲ'}</label><input id="tev-start" type="date" value="${todayISO()}" /></div>
        <div class="field full"><label>${en ? 'Title *' : 'ခေါင်းစဉ် *'}</label><input id="tev-title" /></div>
        <div class="field full"><label>${en ? 'Details' : 'အသေးစိတ်'}</label><textarea id="tev-desc"></textarea></div>
      </div>
      <button id="tev-save" class="btn btn-primary btn-sm">📣 ${en ? 'Post & Notify Parents' : 'တင်ပြီး မိဘများထံ Noti ပို့မည်'}</button>
    </div>
    <div class="card">
      <div class="card-title">📅 ${en ? 'Calendar' : 'ကျောင်းပိတ်ရက်နှင့် Activity များ'}</div>
      ${events.map((ev) => `
        <div class="event-card ${escapeHtml(ev.kind)}">
          <div class="event-head"><div class="event-title">${escapeHtml(ev.title)}</div><span class="badge badge-activity">${labelEventKind(ev.kind, en)}</span></div>
          <div class="event-meta">📅 ${escapeHtml(ev.startDate)} · 🏫 ${escapeHtml(store.getClassName(ev.scope))}</div>
          <div class="event-body">${escapeHtml(ev.description || '')}</div>
        </div>
      `).join('')}
    </div>
  `;

  el.querySelector('#tev-save').onclick = () => {
    const title = el.querySelector('#tev-title').value.trim();
    if (!title) return toast(en ? 'Enter title' : 'ခေါင်းစဉ် ထည့်ပါ');
    const kind = el.querySelector('#tev-kind').value;
    const startDate = el.querySelector('#tev-start').value || todayISO();
    const id = uid('ev');
    store.put('events', id, {
      scope: clsId, kind, title, startDate, endDate: startDate, description: el.querySelector('#tev-desc').value.trim(),
      rsvpRequired: false, rsvps: {}, reads: {}, postedBy: store.profile.email, deleted: false, createdAt: Date.now()
    }, true);
    store.notify({ category: kind === 'urgent' ? 'urgent' : 'activity', title: `[${clsObj?.name || ''}] ${title}`, body: startDate, targetRoles: ['parent', 'owner', 'operator'], targetClassIds: [clsId], stepLabel: 'ဆရာမ → မိဘ → Admin', targetTab: 'cal', refId: id });
    store.save();
    toast('📣 Posted!');
  };
}

function renderTeacherDiary(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const students = store.getActiveList('students').filter((s) => s.classId === clsId);
  const list = store.getActiveList('diary').filter((d) => d.classId === clsId).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const dk = `t_diary_${clsId}`;
  const dd = loadFormDraft(dk) || {};

  el.innerHTML = `
    <div class="card">
      <div class="card-title">📒 ${escapeHtml(clsObj?.name || '')} — ${en ? 'Diary & Homework (Draft Auto-Save)' : 'Diary / အိမ်စာ (Offline Draft ပါ)'}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field"><label>${en ? 'Type' : 'အမျိုးအစား'}</label><select id="td-kind"><option value="diary">📒 Diary</option><option value="homework">📚 Homework</option></select></div>
        <div class="field"><label>${en ? 'Target' : 'ကျောင်းသား'}</label><select id="td-stu"><option value="">${en ? 'Whole Class' : 'တစ်တန်းလုံး'}</option>${students.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('')}</select></div>
        <div class="field full"><label>${en ? 'Note *' : 'မှတ်ချက် *'}</label><textarea id="td-note">${escapeHtml(dd.note || '')}</textarea></div>
      </div>
      <button id="td-save" class="btn btn-primary btn-sm">📤 ${en ? 'Post' : 'တင်မည်'}</button>
    </div>
    <div class="card">
      ${list.slice(0, 15).map((d) => `
        <div class="event-card">
          <div class="event-title">${d.kind === 'homework' ? '📚' : '📒'} ${escapeHtml(d.date)}</div>
          <div class="event-body">${escapeHtml(d.note || '')}</div>
        </div>
      `).join('')}
    </div>
  `;

  el.querySelector('#td-note').addEventListener('input', (e) => saveFormDraft(dk, { note: e.target.value }));
  el.querySelector('#td-save').onclick = () => {
    const note = el.querySelector('#td-note').value.trim();
    if (!note) return toast(en ? 'Enter note' : 'မှတ်ချက် ရေးပါ');
    store.put('diary', uid('dry'), {
      classId: clsId, studentId: el.querySelector('#td-stu').value, date: todayISO(),
      kind: el.querySelector('#td-kind').value, note, reads: {}, postedBy: store.profile.email, deleted: false, createdAt: Date.now()
    }, true);
    clearFormDraft(dk);
    store.save();
    toast('✅ Posted!');
  };
}

function renderTeacherChat(el, { store, clsId, lang, navigate, openNotiCenter }) {
  const en = lang === 'en';
  const students = store.getActiveList('students').filter((s) => s.classId === clsId);
  if (!pui.tChatStudentId || !students.some((s) => s.id === pui.tChatStudentId)) pui.tChatStudentId = students[0]?.id || '';
  const activeStu = store.getStudentById(pui.tChatStudentId);
  const thread = store.getActiveList('messages').filter((m) => m.studentId === pui.tChatStudentId).sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-title"><span>💬 ${en ? 'Parent Messages' : 'မိဘ စကားပြောခန်း'}</span><span class="badge badge-ok">⏰ ${escapeHtml(officeHoursForClass(store, clsId))}</span></div>
      <div class="field" style="margin-bottom:8px;"><select id="tchat-stu">${students.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === pui.tChatStudentId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}</select></div>
      <div class="chat-thread" id="tchat-box">${thread.map((m) => `<div class="chat-msg ${sanitizeEmail(m.senderEmail) === sanitizeEmail(store.profile.email) ? 'me' : 'them'}"><div>${escapeHtml(m.text)}</div><div class="chat-meta">${escapeHtml(formatTimestamp(m.ts))}</div></div>`).join('')}</div>
      <div style="display:flex; gap:6px;"><input id="tchat-inp" type="text" style="flex:1; padding:8px; border:1.5px solid #cbd5e1; border-radius:9px;" /><button id="tchat-send" class="btn btn-primary">${escapeHtml(t('send', lang))}</button></div>
    </div>
    ${renderMemberNotiCard(lang)}
  `;
  bindMemberNotiCard(el, store, lang, navigate, openNotiCenter);
  el.querySelector('#tchat-stu').onchange = (e) => { pui.tChatStudentId = e.target.value; renderTeacherChat(el, { store, clsId, lang, navigate, openNotiCenter }); };
  el.querySelector('#tchat-send').onclick = () => {
    const text = el.querySelector('#tchat-inp').value.trim();
    if (!text || !activeStu) return;
    store.put('messages', uid('msg'), { studentId: activeStu.id, classId: clsId, senderEmail: store.profile.email, senderName: store.profile.displayName || 'Teacher', senderRole: 'teacher', text, ts: Date.now(), deleted: false }, true);
    store.notify({ category: 'chat', title: `💬 ${activeStu.name}`, body: text.slice(0, 120), targetRoles: ['parent'], targetEmails: store.getParentEmailsForStudent(activeStu.id), targetTab: 'chat' });
    store.save();
  };
}

// ============================================================================
// PARENT PANEL ROUTER
// ============================================================================
export function renderParentTab(el, ctx) {
  const { store, lang, toast, selectedChildId } = ctx;
  const children = store.getMyChildren();
  if (children.length === 0) {
    el.innerHTML = noAssignmentCard(store, 'parent', lang);
    bindGuideEvents(el, toast, 'parent', lang);
    return;
  }
  const child = children.find((s) => s.id === selectedChildId) || children[0];
  const nextCtx = { ...ctx, child, clsObj: store.getClassById(child.classId) };

  const { tab } = ctx;
  if (tab === 'cal') renderParentCalendar(el, nextCtx);
  else if (tab === 'pickup') renderParentPickup(el, nextCtx);
  else if (tab === 'leaves') renderParentLeaves(el, nextCtx);
  else if (tab === 'att') renderParentAttendance(el, nextCtx);
  else if (tab === 'diary') renderParentDiary(el, nextCtx);
  else if (tab === 'chat') renderParentChat(el, nextCtx);
  else if (tab === 'fees') renderParentFees(el, nextCtx);
  else renderParentCalendar(el, nextCtx);
}

// ---------- Parent 1: Calendar & RSVP ----------
function renderParentCalendar(el, { store, child, clsObj, lang, toast }) {
  const en = lang === 'en';
  const me = sanitizeEmail(store.profile.email);
  const events = store.getActiveList('events')
    .filter((e) => e.scope === 'school' || e.scope === child.classId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-title"><span>📅 ${escapeHtml(child.name)} (${escapeHtml(clsObj?.name || '')}) — ${en ? 'Activities & Holidays' : 'ကျောင်းပိတ်ရက် & Activity များ'}</span></div>
      ${events.length === 0 ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No posts yet.' : 'ကြေညာချက် မရှိသေးပါ'}</p>` : events.map((ev) => {
        const readAt = ev.reads && ev.reads[me];
        const myRsvp = ev.rsvps && ev.rsvps[me];
        return `
          <div class="event-card ${escapeHtml(ev.kind)}">
            <div class="event-head"><div class="event-title">${escapeHtml(ev.title)}</div><span class="badge badge-activity">${labelEventKind(ev.kind, en)}</span></div>
            <div class="event-meta">📅 ${escapeHtml(ev.startDate)} ~ ${escapeHtml(ev.endDate || ev.startDate)}</div>
            <div class="event-body">${escapeHtml(ev.description || '')}</div>
            <div class="event-actions">
              <button class="btn btn-xs ${readAt ? 'btn-outline' : 'btn-primary'}" data-pev-ack="${escapeHtml(ev.id)}" ${readAt ? 'disabled' : ''}>${readAt ? escapeHtml(t('ackDone', lang)) : escapeHtml(t('ackRead', lang))}</button>
              ${ev.rsvpRequired ? `
                <button class="btn btn-xs ${myRsvp === 'going' ? 'btn-teal' : 'btn-outline'}" data-pev-rsvp="${escapeHtml(ev.id)}|going">${escapeHtml(t('rsvpGoing', lang))}</button>
                <button class="btn btn-xs ${myRsvp === 'no' ? 'btn-danger' : 'btn-outline'}" data-pev-rsvp="${escapeHtml(ev.id)}|no">${escapeHtml(t('rsvpNo', lang))}</button>
              ` : ''}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  el.querySelectorAll('[data-pev-ack]').forEach((b) => {
    b.onclick = () => {
      const ev = events.find((x) => x.id === b.dataset.pevAck);
      if (!ev) return;
      store.put('events', ev.id, { ...ev, reads: { ...(ev.reads || {}), [me]: Date.now() } });
      toast('✅ Read');
    };
  });
  el.querySelectorAll('[data-pev-rsvp]').forEach((b) => {
    b.onclick = () => {
      const [id, choice] = b.dataset.pevRsvp.split('|');
      const ev = events.find((x) => x.id === id);
      if (!ev) return;
      store.put('events', ev.id, { ...ev, rsvps: { ...(ev.rsvps || {}), [me]: choice }, reads: { ...(ev.reads || {}), [me]: Date.now() } });
      toast('✅ Saved');
    };
  });
}

// ---------- Parent 2: Drop-off & Pick-up Confirmation Flow + PIN + Allergy ----------
function renderParentPickup(el, { store, child, clsObj, lang, toast }) {
  const en = lang === 'en';
  const today = todayISO();
  const dropId = `${store.tenantId}_${today}_${child.id}`;
  const todayDrop = store.getActiveList('dropoffs').find((d) => d.id === dropId) || null;
  const dropSt = todayDrop?.dropoffStatus || '';
  const pickSt = todayDrop?.pickupStatus || '';
  const mode = store.profile?.tenant?.dropoffMode || 'daily';

  el.innerHTML = `
    <div class="grid-2">
      <div class="card" style="border-left:5px solid #0f766e;">
        <div class="card-title">
          <span>🏫 ${en ? `Drop-off Flow (${today})` : `ကျောင်းလာပို့ခြင်း (${today})`}</span>
          <span class="badge badge-activity">${mode === 'daily' ? (en ? 'Daily' : 'နေ့စဉ်') : (en ? 'Important Days' : 'အရေးကြီးနေ့')}</span>
        </div>
        <div class="note-box">
          ${en ? 'Status' : 'အခြေအနေ'}: <strong>${escapeHtml(labelDropStatus(dropSt, en))}</strong>
          ${todayDrop?.dropoffConfirmedAt ? `<div style="font-size:11px;">✅ ${escapeHtml(formatTimestamp(todayDrop.dropoffConfirmedAt))}</div>` : ''}
        </div>
        <button id="p-dropoff-btn" class="btn btn-teal btn-block" ${dropSt === 'teacher_confirmed' ? 'disabled' : ''}>${escapeHtml(t('dropoffConfirm', lang))}</button>
      </div>

      <div class="card" style="border-left:5px solid #0f2957;">
        <div class="card-title"><span>🚗 ${en ? `Pick-up Flow (${today})` : `ကျောင်းလာကြိုခြင်း (${today})`}</span></div>
        <div class="note-box">
          ${en ? 'Status' : 'အခြေအနေ'}: <strong>${escapeHtml(labelDropStatus(pickSt, en))}</strong>
          ${todayDrop?.pickupConfirmedAt ? `<div style="font-size:11px;">✅ ${escapeHtml(formatTimestamp(todayDrop.pickupConfirmedAt))}</div>` : ''}
        </div>
        <div style="display:flex; flex-direction:column; gap:6px;">
          <button class="btn btn-sm ${pickSt === 'on_the_way' ? 'btn-gold' : 'btn-outline'}" data-ppk-step="on_the_way" ${pickSt === 'teacher_confirmed' ? 'disabled' : ''}>${escapeHtml(t('pickupOnWay', lang))}</button>
          <button class="btn btn-sm ${pickSt === 'arrived' ? 'btn-gold' : 'btn-outline'}" data-ppk-step="arrived" ${pickSt === 'teacher_confirmed' ? 'disabled' : ''}>${escapeHtml(t('pickupArrived', lang))}</button>
          <button class="btn btn-sm ${pickSt === 'picked_up' ? 'btn-primary' : 'btn-outline'}" data-ppk-step="picked_up" ${pickSt === 'teacher_confirmed' ? 'disabled' : ''}>${escapeHtml(t('pickupDone', lang))}</button>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title">🔐 ${en ? 'Temporary Pickup 4-Digit PIN' : 'အခြားသူလာကြိုရန် PIN ထုတ်ရန်'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Name *' : 'အမည် *'}</label><input id="ppk-name" placeholder="Uncle Kyaw" /></div>
          <div class="field"><label>${en ? 'Phone *' : 'ဖုန်း *'}</label><input id="ppk-phone" placeholder="09xxxxxxxxx" /></div>
        </div>
        <button id="ppk-gen" class="btn btn-gold btn-sm">🔐 ${en ? 'Generate PIN' : 'PIN ထုတ်မည်'}</button>
        ${store.getActiveList('pickups').filter((p) => p.studentId === child.id).slice(0, 2).map((p) => `
          <div class="pin-card"><div style="font-size:11px;">${escapeHtml(p.date)} · ${escapeHtml(p.pickupName)}</div><div class="pin-code">${escapeHtml(p.pinCode)}</div></div>
        `).join('')}
      </div>

      <div class="card">
        <div class="card-title">🩺 ${en ? 'Allergy & Emergency Phone' : 'Allergy နှင့် အရေးပေါ်ဖုန်း'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field full"><label>Allergies</label><input id="pm-allergy" value="${escapeHtml(child.allergies || '')}" /></div>
          <div class="field full"><label>${en ? 'Emergency Phone' : 'အရေးပေါ်ဖုန်း'}</label><input id="pm-phone" value="${escapeHtml(child.emergencyPhone || '')}" /></div>
        </div>
        <button id="pm-save" class="btn btn-teal btn-sm">💾 ${escapeHtml(t('save', lang))}</button>
      </div>
    </div>
  `;

  el.querySelector('#p-dropoff-btn').onclick = () => {
    const tEmails = store.getTeacherEmailsForClass(child.classId, today);
    store.put('dropoffs', dropId, {
      ...(todayDrop || { date: today, classId: child.classId, studentId: child.id }),
      dropoffStatus: 'parent_confirmed', dropoffBy: store.profile.email, dropoffAt: Date.now(), deleted: false
    }, true);
    store.notify({
      category: 'pickup',
      title: en ? `🏫 Drop-off Request: ${child.name}` : `🏫 ကျောင်းပို့ပြီး: ${child.name}`,
      body: `${clsObj?.name || ''} — ${en ? 'Please confirm child check-in.' : 'ကလေးကို လက်ခံကြောင်း App တွင် Confirm ပေးပါ။'}`,
      targetRoles: ['teacher'],
      targetEmails: tEmails,
      targetClassIds: [child.classId],
      targetStudentIds: [child.id],
      stepLabel: 'မိဘ → ဆရာမ (Drop-off Confirm)',
      targetTab: 'pickup',
      refId: dropId
    });
    store.save();
    toast(en ? '✅ Drop-off request sent to teacher!' : '✅ ကျောင်းပို့ပြီးကြောင်း ဆရာမထံ ပို့ပြီးပါပြီ');
  };

  el.querySelectorAll('[data-ppk-step]').forEach((b) => {
    b.onclick = () => {
      const step = b.dataset.ppkStep;
      const tEmails = store.getTeacherEmailsForClass(child.classId, today);
      store.put('dropoffs', dropId, {
        ...(todayDrop || { date: today, classId: child.classId, studentId: child.id }),
        pickupStatus: step, pickupBy: store.profile.email, pickupAt: Date.now(), deleted: false
      }, true);
      store.notify({
        category: 'pickup',
        title: `🚗 ${child.name}: ${labelDropStatus(step, en)}`,
        body: `${clsObj?.name || ''} · ${today}`,
        targetRoles: ['teacher'],
        targetEmails: tEmails,
        targetClassIds: [child.classId],
        targetStudentIds: [child.id],
        stepLabel: 'မိဘ → ဆရာမ (Pick-up)',
        targetTab: 'pickup',
        refId: dropId
      });
      store.save();
      toast(`✅ ${labelDropStatus(step, en)}`);
    };
  });

  el.querySelector('#ppk-gen').onclick = () => {
    const pickupName = el.querySelector('#ppk-name').value.trim();
    const pickupPhone = el.querySelector('#ppk-phone').value.trim();
    const pErr = validateMyanmarPhone(pickupPhone, lang);
    if (pErr) return toast(`⚠️ ${pErr}`);
    if (!pickupName || !pickupPhone) return toast(en ? 'Enter name & phone' : 'အမည်နှင့် ဖုန်း ထည့်ပါ');
    const pinCode = makePickupPin();
    store.put('pickups', uid('pk'), { studentId: child.id, classId: child.classId, date: today, pickupName, pickupPhone, pinCode, status: 'waiting', deleted: false, createdAt: Date.now() }, true);
    store.notify({ category: 'pickup', title: `🔐 PIN: ${child.name}`, body: `${pickupName} (${pickupPhone})`, targetRoles: ['teacher', 'owner'], targetEmails: store.getTeacherEmailsForClass(child.classId, today), targetTab: 'pickup' });
    store.save();
    toast(`🔐 PIN: ${pinCode}`);
  };

  el.querySelector('#pm-save').onclick = () => {
    const emergencyPhone = el.querySelector('#pm-phone').value.trim();
    const pErr = validateMyanmarPhone(emergencyPhone, lang);
    if (pErr) return toast(`⚠️ ${pErr}`);
    store.put('students', child.id, { ...child, allergies: el.querySelector('#pm-allergy').value.trim(), emergencyPhone });
    toast('✅ Saved');
  };
}

// ---------- Parent 3: Online Leave Request (Validation + Offline Draft Save) ----------
function renderParentLeaves(el, { store, child, clsObj, lang, toast }) {
  const en = lang === 'en';
  const myLeaves = store.getActiveList('leaves').filter((l) => !l.isTeacherLeave && l.studentId === child.id).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const dk = `p_leave_${child.id}`;
  const dd = loadFormDraft(dk) || {};

  el.innerHTML = `
    <div class="card">
      <div class="card-title">📝 ${en ? `Submit Leave — ${child.name}` : `ခွင့်တိုင်စာ တင်ရန် (${child.name})`}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field"><label>${en ? 'Type' : 'အမျိုးအစား'}</label><select id="pl-type"><option value="sick">${en ? 'Sick' : 'နေမကောင်း'}</option><option value="family">${en ? 'Family' : 'မိသားစု'}</option><option value="travel">${en ? 'Travel' : 'ခရီးသွား'}</option></select></div>
        <div class="field"><label>${en ? 'Start *' : 'စတင်ရက် *'}</label><input id="pl-start" type="date" value="${escapeHtml(dd.startDate || todayISO())}" /></div>
        <div class="field"><label>${en ? 'End *' : 'ပြီးဆုံးရက် *'}</label><input id="pl-end" type="date" value="${escapeHtml(dd.endDate || todayISO())}" /></div>
        <div class="field full"><label>${en ? 'Reason * (Offline Draft Auto-Saved)' : 'အကြောင်းရင်း * (Offline Draft အော်တိုသိမ်း)'}</label><textarea id="pl-reason">${escapeHtml(dd.reason || '')}</textarea></div>
      </div>
      <label class="btn btn-xs btn-outline" style="cursor:pointer; margin-bottom:9px;">📎 ${en ? 'Attach Medical Photo' : 'ဆေးစာပုံတွဲရန်'}<input id="pl-photo" type="file" accept="image/*" style="display:none;" /></label>
      <button id="pl-submit" class="btn btn-primary btn-block">📤 ${en ? 'Submit Leave' : 'ခွင့်တိုင်စာ ပို့မည်'}</button>
    </div>
    <div class="card">
      <div class="card-title">📋 ${en ? `History (${myLeaves.length})` : `မှတ်တမ်း (${myLeaves.length})`}</div>
      ${myLeaves.map((l) => `<div class="event-card"><div class="event-head"><strong>${escapeHtml(l.startDate)} ~ ${escapeHtml(l.endDate || l.startDate)}</strong><span class="badge badge-${escapeHtml(l.status)}">${escapeHtml(l.status)}</span></div><div class="event-body">${escapeHtml(l.reason || '')}</div></div>`).join('')}
    </div>
  `;

  el.querySelector('#pl-reason').addEventListener('input', () => saveFormDraft(dk, {
    startDate: el.querySelector('#pl-start').value, endDate: el.querySelector('#pl-end').value, reason: el.querySelector('#pl-reason').value
  }));
  el.querySelector('#pl-photo').onchange = async (e) => {
    const f = e.target.files?.[0];
    if (f) { try { pui.pLeaveDraftPhoto = await compressImageToDataUrl(f); toast('📎 Photo ready'); } catch (err) {} }
  };
  el.querySelector('#pl-submit').onclick = () => {
    const startDate = el.querySelector('#pl-start').value;
    const endDate = el.querySelector('#pl-end').value || startDate;
    const reason = el.querySelector('#pl-reason').value.trim();
    const dErr = validateDateRange(startDate, endDate, lang);
    if (dErr) return toast(`⚠️ ${dErr}`);
    if (!reason) return toast(en ? 'Enter reason' : 'အကြောင်းရင်း ရေးပါ');
    const id = uid('lv');
    store.put('leaves', id, {
      isTeacherLeave: false, studentId: child.id, classId: child.classId, parentEmail: store.profile.email,
      type: el.querySelector('#pl-type').value, startDate, endDate, reason, attachment: pui.pLeaveDraftPhoto || '',
      status: 'pending', deleted: false, createdAt: Date.now()
    }, true);
    pui.pLeaveDraftPhoto = '';
    clearFormDraft(dk);
    store.notify({ category: 'leave', title: `📝 ${child.name}`, body: `${startDate} ~ ${endDate}`, targetRoles: ['teacher', 'owner', 'operator'], targetEmails: store.getTeacherEmailsForClass(child.classId), targetClassIds: [child.classId], targetTab: 'leaves', refId: id });
    store.save();
    toast(en ? '✅ Submitted!' : '✅ ခွင့်တိုင်စာ ပို့ပြီးပါပြီ');
  };
}

// ---------- Parent 4, 5, 6: Attendance, Diary & Chat ----------
function renderParentAttendance(el, { store, child, lang }) {
  const en = lang === 'en';
  const rows = store.getActiveList('attendance').filter((a) => a.studentId === child.id && String(a.date || '').startsWith(pui.pAttMonth)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  el.innerHTML = `
    <div class="card">
      <div class="card-title"><span>✅ ${escapeHtml(child.name)}</span><input id="patt-mo" type="month" value="${escapeHtml(pui.pAttMonth)}" style="padding:4px 8px; border-radius:8px; border:1px solid #cbd5e1;" /></div>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Status</th><th>Note</th></tr></thead><tbody>
        ${rows.length === 0 ? `<tr><td colspan="3" style="text-align:center; color:#64748b;">${en ? 'No records' : 'မှတ်တမ်း မရှိပါ'}</td></tr>` : rows.map((a) => `<tr><td>${escapeHtml(a.date)}</td><td><span class="badge badge-${escapeHtml(a.status)}">${escapeHtml(t(a.status, lang))}</span></td><td>${escapeHtml(a.note || '-')}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
  `;
  el.querySelector('#patt-mo').onchange = (e) => { pui.pAttMonth = e.target.value || todayISO().slice(0, 7); renderParentAttendance(el, { store, child, lang }); };
}

function renderParentDiary(el, { store, child, lang, toast }) {
  const en = lang === 'en';
  const me = sanitizeEmail(store.profile.email);
  const rows = store.getActiveList('diary').filter((d) => d.classId === child.classId && (!d.studentId || d.studentId === child.id)).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  el.innerHTML = `
    <div class="card">
      <div class="card-title">📒 ${en ? 'Diary & Homework' : 'Diary နှင့် အိမ်စာများ'}</div>
      ${rows.length === 0 ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No entries' : 'မရှိသေးပါ'}</p>` : rows.map((d) => {
        const ack = d.reads && d.reads[me];
        return `<div class="event-card"><div class="event-title">${escapeHtml(d.date)}</div><div class="event-body">${escapeHtml(d.note || '')}</div><div class="event-actions"><button class="btn btn-xs ${ack ? 'btn-outline' : 'btn-primary'}" data-pdry="${escapeHtml(d.id)}" ${ack ? 'disabled' : ''}>${ack ? escapeHtml(t('ackDone', lang)) : escapeHtml(t('ackRead', lang))}</button></div></div>`;
      }).join('')}
    </div>
  `;
  el.querySelectorAll('[data-pdry]').forEach((b) => {
    b.onclick = () => {
      const d = rows.find((x) => x.id === b.dataset.pdry);
      if (d) { store.put('diary', d.id, { ...d, reads: { ...(d.reads || {}), [me]: Date.now() } }); toast('✅ Read'); }
    };
  });
}

function renderParentChat(el, { store, child, clsObj, lang, navigate, openNotiCenter }) {
  const en = lang === 'en';
  const thread = store.getActiveList('messages').filter((m) => m.studentId === child.id).sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
  el.innerHTML = `
    <div class="card">
      <div class="card-title"><span>💬 ${escapeHtml(clsObj?.name || '')}</span><span class="badge badge-ok">⏰ ${escapeHtml(officeHoursForClass(store, child.classId))}</span></div>
      <div class="chat-thread">${thread.map((m) => `<div class="chat-msg ${sanitizeEmail(m.senderEmail) === sanitizeEmail(store.profile.email) ? 'me' : 'them'}"><div>${escapeHtml(m.text)}</div><div class="chat-meta">${escapeHtml(formatTimestamp(m.ts))}</div></div>`).join('')}</div>
      <div style="display:flex; gap:6px;"><input id="pchat-inp" type="text" style="flex:1; padding:8px; border:1.5px solid #cbd5e1; border-radius:9px;" /><button id="pchat-send" class="btn btn-primary">${escapeHtml(t('send', lang))}</button></div>
    </div>
    ${renderMemberNotiCard(lang)}
  `;
  bindMemberNotiCard(el, store, lang, navigate, openNotiCenter);
  el.querySelector('#pchat-send').onclick = () => {
    const text = el.querySelector('#pchat-inp').value.trim();
    if (!text) return;
    store.put('messages', uid('msg'), { studentId: child.id, classId: child.classId, senderEmail: store.profile.email, senderName: store.profile.displayName || 'Parent', senderRole: 'parent', text, ts: Date.now(), deleted: false }, true);
    store.notify({ category: 'chat', title: `💬 ${child.name}`, body: text.slice(0, 120), targetRoles: ['teacher'], targetEmails: store.getTeacherEmailsForClass(child.classId), targetTab: 'chat' });
    store.save();
  };
}

// ---------- Parent 7: School KPay Accounts, Slip Submission (Duplicate Guard) & PDF Receipts ----------
function renderParentFees(el, { store, child, lang, toast }) {
  const en = lang === 'en';
  const banks = store.getActiveList('bank_accounts');
  const myFees = store.getActiveList('fees').filter((f) => f.studentId === child.id);
  const feeRates = store.getActiveList('rate_versions').filter((r) => r.targetType === 'class_fee');
  const effRate = getEffectiveRate(feeRates, { targetType: 'class_fee', targetId: child.classId, asOfDate: todayISO() });
  const suggestedAmt = Math.max(0, toIntMMK(effRate?.amount) - toIntMMK(child.discountAmount));

  el.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-title">🏦 ${en ? 'School KPay / Bank Accounts' : 'ကျောင်းလခ လွှဲရန် KPay / Bank အကောင့်များ'}</div>
        ${banks.length === 0
          ? `<p style="font-size:12px; color:#64748b;">${en ? 'Pay at school office (Cash) or ask office for KPay number.' : 'ကျောင်းရုံးခန်းတွင် ငွေသားပေးသွင်းနိုင်သည် (သို့) KPay နံပါတ် မေးမြန်းပါ'}</p>`
          : banks.map((b) => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-bottom:1px dashed #e2e8f0; font-size:12.5px;">
              <span><strong>${escapeHtml(b.provider)}</strong> · ${escapeHtml(b.accountName)}<br><code>${escapeHtml(b.accountNo)}</code></span>
              <button class="btn btn-xs btn-outline" data-copy-phone="${escapeHtml(b.accountNo)}">📋 Copy</button>
            </div>
          `).join('')}
      </div>

      <div class="card">
        <div class="card-title">📤 ${en ? 'Submit KPay / Bank Slip' : 'KPay / ဘဏ်လွှဲ Slip တင်ရန်'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Month / Period *' : 'လ / Term *'}</label><input id="pf-period" value="${todayISO().slice(0, 7)}" /></div>
          <div class="field"><label>${en ? 'Amount (Ks) *' : 'ငွေပမာဏ (Ks) *'}</label><input id="pf-amt" type="number" value="${suggestedAmt || ''}" placeholder="350000" /></div>
          <div class="field full"><label>Transaction Reference ID *</label><input id="pf-ref" placeholder="KPAY-12345678" /></div>
        </div>
        <label class="btn btn-xs btn-outline" style="cursor:pointer; margin-bottom:9px;">📎 ${en ? 'Attach Payment Slip' : 'Slip ဓာတ်ပုံတွဲတင်ရန်'}<input id="pf-slip" type="file" accept="image/*" style="display:none;" /></label>
        <button id="pf-submit" class="btn btn-primary btn-block">📤 ${en ? 'Submit for Verification (Pending)' : 'စစ်ဆေးရန် ပေးပို့မည် (Pending)'}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">💳 ${en ? `Fee History — ${child.name}` : `ကျောင်းလခ မှတ်တမ်း (${child.name})`}</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Period</th><th>Method / Ref</th><th class="num">${en ? 'Paid / Amt' : 'ပေးပြီး / ကျသင့်'}</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${myFees.length === 0 ? `<tr><td colspan="5" style="text-align:center; color:#64748b;">${en ? 'No records' : 'မှတ်တမ်း မရှိပါ'}</td></tr>` : myFees.map((f) => `
              <tr>
                <td><strong>${escapeHtml(f.periodKey || f.term || '-')}</strong></td>
                <td style="font-size:11px;">${escapeHtml(f.paymentMethod || 'cash')}${f.txRefId ? ` · <code>${escapeHtml(f.txRefId)}</code>` : ''}</td>
                <td class="num">${formatKs(f.paid)} / ${formatKs(f.amount)}</td>
                <td><span class="badge ${f.status === 'paid' ? 'badge-ok' : f.status === 'verified' ? 'badge-activity' : 'badge-pending'}">${escapeHtml((f.status || 'pending').toUpperCase())}</span></td>
                <td>${f.status === 'paid' || f.status === 'verified' ? `<button class="btn btn-xs btn-outline" data-pf-pdf="${escapeHtml(f.id)}">🖨️</button>` : ''}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  bindGuideEvents(el, toast, 'parent', lang);
  el.querySelector('#pf-slip').onchange = async (e) => {
    const f = e.target.files?.[0];
    if (f) { try { pui.pFeeSlipPhoto = await compressImageToDataUrl(f); toast('📎 Slip attached'); } catch (err) {} }
  };

  el.querySelector('#pf-submit').onclick = () => {
    const periodKey = el.querySelector('#pf-period').value.trim();
    const amount = toIntMMK(el.querySelector('#pf-amt').value);
    const txRefId = el.querySelector('#pf-ref').value.trim();
    const aErr = validatePositiveAmount(amount, lang);
    if (aErr) return toast(`⚠️ ${aErr}`);
    if (!periodKey || !txRefId) return toast(en ? 'Enter period and Transaction Ref ID' : 'လ နှင့် Transaction Reference ID ထည့်ပါ');

    const dup = checkDuplicatePayment(store.getActiveList('fees'), { studentId: child.id, periodKey, txRefId });
    if (dup.duplicate) {
      return toast(dup.reason === 'txRefId'
        ? (en ? '❌ This Transaction Ref ID was already submitted!' : '❌ ဤ Transaction Reference ID ကို တင်ပြီးသား ဖြစ်နေပါသည်')
        : (en ? '❌ Fee for this period is already Paid/Verified!' : '❌ ဤလအတွက် ကျောင်းလခ ပေးပြီးသား ဖြစ်နေပါသည်'));
    }

    const id = uid('fee');
    store.put('fees', id, {
      studentId: child.id, periodKey, term: periodKey, feeType: 'Tuition Fee',
      amount, paid: 0, paymentMethod: 'kpay', txRefId, slipPhoto: pui.pFeeSlipPhoto || '',
      status: 'pending', dueDate: todayISO(), deleted: false, createdAt: Date.now()
    }, true);
    pui.pFeeSlipPhoto = '';
    store.notify({
      category: 'fee',
      title: en ? `💳 KPay Slip Pending: ${child.name}` : `💳 ကျောင်းလခ KPay Slip တင်ပြီး (${child.name})`,
      body: `${periodKey} · ${formatKs(amount)} · Ref: ${txRefId}`,
      targetRoles: ['owner', 'operator'],
      stepLabel: 'မိဘ → Owner & Operator (Verify)',
      targetTab: 'fees',
      refId: id
    });
    store.save();
    toast(en ? '✅ Slip submitted (Pending verification)' : '✅ Slip တင်ပြီးပါပြီ (စစ်ဆေးအတည်ပြုရန် စောင့်ဆိုင်းဆဲ)');
  };

  el.querySelectorAll('[data-pf-pdf]').forEach((b) => {
    b.onclick = () => {
      const f = myFees.find((x) => x.id === b.dataset.pfPdf);
      if (!f) return;
      openPrintableReceiptModal({
        title: en ? 'School Fee Receipt' : 'ကျောင်းလခ ပြေစာ',
        schoolName: store.profile?.tenant?.schoolName,
        receiptNo: f.id,
        lines: [
          [en ? 'Student' : 'ကျောင်းသား', child.name],
          [en ? 'Period' : 'ကာလ', f.periodKey || f.term || '-'],
          ['Method / Ref', `${f.paymentMethod || 'kpay'} (${f.txRefId || '-'})`],
          ['Status', String(f.status || 'paid').toUpperCase()]
        ],
        totalLabel: en ? 'Paid' : 'ပေးချေပြီးငွေ',
        totalValue: formatKs(f.paid || f.amount),
        footer: formatTimestamp(Date.now()),
        lang
      });
    };
  });
}

// END OF src/portal.js
