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
  formatKs,
  todayISO,
  addDaysISO,
  monthStartISO,
  uid,
  sanitizeEmail,
  daysBetweenInclusive,
  makePickupPin,
  formatTimestamp,
  compressImageToDataUrl
} from './core.js';

// ============================================================================
// Simple Intl School v1.0 — Teacher & Parent Portals (src/portal.js)
//   - Teacher Panel: Smart Roll Call, Leave Review (+ 3-day Escalation),
//     Class Activity / Homework Publisher (Teacher -> Class Parents -> Owner),
//     Daily Diary (Meal/Nap/Mood) & Homework, Pickup PIN Handover & Allergy
//     Directory, Private Parent Chat (with Office Hours)
//   - Parent Panel: Sibling Child Switcher (via context bar), Online Leave
//     Request (+ compressed Medical Cert photo), Attendance History, Calendar
//     (Holidays/Activities/Urgent + Digital RSVP & Read Receipts), Diary/HW
//     Acknowledge, One-Time Pickup PIN & Medical/Allergy Self-Update,
//     Private Teacher Chat & Private Fee View
// ============================================================================

const pui = {
  attDate: todayISO(),
  tLeaveFilter: 'pending',   // 'pending' | 'approved' | 'rejected' | 'all'
  tEvDraftPhoto: '',
  tChatStudentId: '',
  tDiaryStudentId: '',
  pLeaveDraftPhoto: '',
  pEvFilter: 'all',          // 'all' | 'activity' | 'holiday' | 'exam' | 'urgent'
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
      <div style="margin-top:8px; font-size:11.5px; color:#64748b;">${en ? 'Compressed attachment preview' : 'ပူးတွဲပုံ အရည်အသွေးချုံ့ပြသမှု'}</div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#pimg-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

function markApprovedLeaveAttendance(store, leaveObj) {
  const totalDays = Math.min(31, daysBetweenInclusive(leaveObj.startDate, leaveObj.endDate));
  for (let i = 0; i < totalDays; i++) {
    const dt = addDaysISO(leaveObj.startDate, i);
    const attId = `${store.tenantId}_${dt}_${leaveObj.studentId}`;
    store.put('attendance', attId, {
      date: dt,
      classId: leaveObj.classId,
      studentId: leaveObj.studentId,
      status: 'excused',
      markedBy: store.profile.email,
      note: `${leaveObj.type || 'leave'}: ${String(leaveObj.reason || '').slice(0, 60)}`
    }, true);
  }
}

function officeHoursForClass(store, classId) {
  const cls = store.getClassById(classId);
  if (cls?.officeHours) return cls.officeHours;
  return store.profile?.tenant?.defaultOfficeHours || '08:00 AM - 04:30 PM';
}

function noAssignmentCard(store, role, lang, toast) {
  const en = lang === 'en';
  const schoolName = store.profile?.tenant?.schoolName || 'International School';
  const schoolPhone = store.profile?.tenant?.contactPhone || '';
  const msg = role === 'teacher'
    ? (en
      ? `No class is assigned to ${store.profile.email} yet. Please share this Gmail with the School Office.`
      : `သင့်အကောင့် (${store.profile.email}) သို့ တာဝန်ကျအတန်း မချထားရသေးပါ။ ဤ Gmail ကို ကျောင်းရုံးခန်းသို့ ပေးပို့အကြောင်းကြားပေးပါ။`)
    : (en
      ? `No student profile is linked to ${store.profile.email} yet. Please share this Gmail with the School Office to link your child.`
      : `သင့်အကောင့် (${store.profile.email}) သို့ သား/သမီး ကျောင်းသားစာရင်း မချိတ်ဆက်ရသေးပါ။ ဤ Gmail ကို ကျောင်းရုံးခန်းသို့ ပေးပို့ချိတ်ဆက်ပေးပါ။`);
  return `
    <div class="card">
      <div class="card-title">⏳ ${en ? 'Waiting for School Setup' : 'ကျောင်းရုံးခန်း ချိတ်ဆက်မှု စောင့်ဆိုင်းဆဲ'}</div>
      <div class="note-box">${escapeHtml(msg)}</div>
      ${renderSchoolOfficeCardHTML({ schoolName, schoolPhone, lang })}
    </div>
  `;
}

function renderMemberNotiCard(store, lang, toast, navigate, openNotiCenter) {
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

function bindMemberNotiCard(el, store, lang, toast, navigate, openNotiCenter) {
  const permEl = el.querySelector('#mnoti-perm');
  const enBtn = el.querySelector('#mnoti-enable');
  if (!permEl) return;
  const refresh = async () => {
    const st = await getNotiPermissionStatus();
    if (st === 'granted') {
      permEl.textContent = t('notiReady', lang);
      enBtn.style.display = 'none';
    } else if (st === 'web') {
      permEl.textContent = t('notiWebNote', lang);
      enBtn.style.display = 'none';
    } else {
      permEl.textContent = t('notiDenied', lang);
      enBtn.style.display = 'inline-flex';
    }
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
  const myClasses = store.getMyClasses();
  if (myClasses.length === 0) {
    el.innerHTML = noAssignmentCard(store, 'teacher', lang, toast);
    bindGuideEvents(el, toast, 'teacher', lang);
    return;
  }
  const clsId = (activeClassId && myClasses.some((c) => c.id === activeClassId)) ? activeClassId : myClasses[0].id;
  const nextCtx = { ...ctx, clsId, clsObj: store.getClassById(clsId) };

  const { tab } = ctx;
  if (tab === 'att') renderTeacherAttendance(el, nextCtx);
  else if (tab === 'leaves') renderTeacherLeaves(el, nextCtx);
  else if (tab === 'cal') renderTeacherCalendar(el, nextCtx);
  else if (tab === 'diary') renderTeacherDiary(el, nextCtx);
  else if (tab === 'pickup') renderTeacherPickup(el, nextCtx);
  else if (tab === 'chat') renderTeacherChat(el, nextCtx);
  else renderTeacherAttendance(el, nextCtx);
}

// ---------- Teacher 1: Smart Roll Call ----------
function renderTeacherAttendance(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const students = store.state.students.filter((s) => s.classId === clsId);
  const existingMap = {};
  store.state.attendance
    .filter((a) => a.date === pui.attDate && a.classId === clsId)
    .forEach((a) => { existingMap[a.studentId] = a.status; });

  const excusedMap = {};
  store.state.leaves
    .filter((l) => l.status === 'approved' && l.classId === clsId && l.startDate <= pui.attDate && (l.endDate || l.startDate) >= pui.attDate)
    .forEach((l) => { excusedMap[l.studentId] = true; });

  const draft = {};
  students.forEach((s) => {
    draft[s.id] = existingMap[s.id] || (excusedMap[s.id] ? 'excused' : 'present');
  });

  const pendingLeaveCnt = store.state.leaves.filter((l) => l.classId === clsId && l.status === 'pending').length;
  const todayPickCnt = store.state.pickups.filter((p) => p.classId === clsId && p.date === todayISO() && p.status !== 'handed_over').length;

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">${en ? 'Class Students' : 'အတန်းကျောင်းသား'}</div><div class="kpi-val">${students.length}</div></div>
      <div class="kpi-card teal"><div class="kpi-label">${en ? 'Approved Leave Today' : 'ယနေ့ ခွင့်ပြုပြီး'}</div><div class="kpi-val">${Object.keys(excusedMap).length}</div></div>
      <div class="kpi-card danger"><div class="kpi-label">${en ? 'Pending Leaves' : 'စစ်ဆေးရန် ခွင့်စာ'}</div><div class="kpi-val" style="color:${pendingLeaveCnt > 0 ? '#dc2626' : '#0f2957'};">${pendingLeaveCnt}</div></div>
      <div class="kpi-card gold"><div class="kpi-label">${en ? 'Pickup Changes' : 'လာကြိုပြောင်းလဲ'}</div><div class="kpi-val">${todayPickCnt}</div></div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>✅ ${escapeHtml(clsObj?.name || '')} — ${en ? 'Quick Roll Call' : 'တစ်ချက်နှိပ် ကျောင်းတက်စာရင်း'}</span>
        <button id="ta-all-present" class="btn btn-xs btn-teal">${en ? 'Reset Present' : 'အားလုံး တက်'}</button>
      </div>
      <div class="field" style="margin-bottom:9px; max-width:220px;">
        <label>${en ? 'Date' : 'ရက်စွဲ'}</label>
        <input id="ta-date" type="date" value="${escapeHtml(pui.attDate)}" />
      </div>
      <div class="note-box">
        ℹ️ ${en
          ? 'All students default to Present (approved leaves auto-filled as Excused). Marking Absent without approved leave sends an immediate urgent alert to the parent.'
          : 'ကလေးအားလုံးကို မူလအားဖြင့် <strong>တက်</strong> ထားပေးထားပြီး ခွင့်ပြုပြီးသူများကို <strong>ခွင့်</strong> အော်တိုဖြည့်ထားပါသည်။ ခွင့်မတိုင်ဘဲ <strong>ပျက်</strong> မှတ်လိုက်ပါက မိဘထံ ချက်ချင်း Alert ပို့ပေးပါမည်။'}
      </div>
      ${students.length === 0
        ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No students in this class yet.' : 'ဤအတန်းတွင် ကျောင်းသား မရှိသေးပါ'}</p>`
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
      ${students.length > 0 ? `<button id="ta-save" class="btn btn-primary btn-block" style="margin-top:12px;">💾 ${en ? 'Save Attendance' : 'ကျောင်းတက်စာရင်း သိမ်းဆည်းမည်'}</button>` : ''}
    </div>
  `;

  el.querySelector('#ta-date').onchange = (e) => {
    pui.attDate = e.target.value || todayISO();
    renderTeacherAttendance(el, { store, clsId, clsObj, lang, toast });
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
      row.querySelectorAll('.roll-pill').forEach((p) => {
        const st = p.dataset.tpick.split('|')[1];
        p.classList.toggle('active', draft[sid] === st);
      });
    });
  };
  const saveBtn = el.querySelector('#ta-save');
  if (saveBtn) {
    saveBtn.onclick = () => {
      let alerts = 0;
      students.forEach((s) => {
        const status = draft[s.id] || 'present';
        const prev = existingMap[s.id];
        const attId = `${store.tenantId}_${pui.attDate}_${s.id}`;
        store.put('attendance', attId, {
          date: pui.attDate,
          classId: clsId,
          studentId: s.id,
          status,
          markedBy: store.profile.email,
          note: ''
        }, true);
        if (status === 'absent' && prev !== 'absent' && !excusedMap[s.id]) {
          const pEmails = store.getParentEmailsForStudent(s.id);
          store.notify({
            category: 'attendance',
            title: en ? `🚨 Unexcused Absence: ${s.name}` : `🚨 ခွင့်မတိုင်ဘဲ ပျက်ကွက်: ${s.name}`,
            body: en
              ? `${s.name} (${clsObj?.name || ''}) was marked Absent on ${pui.attDate}. Please contact the class teacher if unexpected.`
              : `${s.name} (${clsObj?.name || ''}) သည် ${pui.attDate} တွင် ခွင့်မတိုင်ဘဲ ကျောင်းပျက်နေပါသည်။`,
            targetRoles: ['parent', 'owner'],
            targetEmails: pEmails,
            targetClassIds: [clsId],
            targetStudentIds: [s.id],
            stepLabel: 'ဆရာမ → မိဘ → ကျောင်းပိုင်ရှင် (Urgent)',
            targetTab: 'att',
            refId: attId
          });
          alerts += 1;
        }
      });
      store.logAudit('teacher_attendance_saved', `${clsObj?.name || clsId} (${pui.attDate})`);
      store.save();
      toast(en ? `✅ Saved (${alerts} absent alert(s) sent)` : `✅ သိမ်းပြီးပါပြီ (ပျက် Alert ${alerts} ခုပို့ပြီး)`);
    };
  }
}

// ---------- Teacher 2: Class Leave Review Queue (+ Escalate 3+ days) ----------
function renderTeacherLeaves(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const escDays = Number(store.profile?.tenant?.escalationDays || 3);
  const clsLeaves = store.state.leaves
    .filter((l) => l.classId === clsId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>📝 ${escapeHtml(clsObj?.name || '')} — ${en ? 'Leave Requests' : 'ခွင့်တိုင်စာ စစ်ဆေးရန်'}</span>
        <span class="badge badge-pending">${clsLeaves.filter((l) => l.status === 'pending').length} ${en ? 'pending' : 'စောင်'}</span>
      </div>
      <div style="display:flex; gap:5px; overflow-x:auto; padding-bottom:6px; margin-bottom:8px;">
        <button class="ctx-chip ${pui.tLeaveFilter === 'pending' ? 'active' : ''}" data-tlf="pending">${escapeHtml(t('pending', lang))}</button>
        <button class="ctx-chip ${pui.tLeaveFilter === 'approved' ? 'active' : ''}" data-tlf="approved">${escapeHtml(t('approved', lang))}</button>
        <button class="ctx-chip ${pui.tLeaveFilter === 'rejected' ? 'active' : ''}" data-tlf="rejected">${escapeHtml(t('rejected', lang))}</button>
        <button class="ctx-chip ${pui.tLeaveFilter === 'all' ? 'active' : ''}" data-tlf="all">${escapeHtml(t('filterAll', lang))}</button>
      </div>
      <div id="tl-list"></div>
    </div>
  `;

  const draw = () => {
    const area = el.querySelector('#tl-list');
    const rows = clsLeaves.filter((l) => {
      if (pui.tLeaveFilter === 'pending') return l.status === 'pending' || l.status === 'escalated';
      if (pui.tLeaveFilter === 'approved') return l.status === 'approved';
      if (pui.tLeaveFilter === 'rejected') return l.status === 'rejected';
      return true;
    });
    if (rows.length === 0) {
      area.innerHTML = `<p style="font-size:12.5px; color:#64748b; text-align:center; padding:14px 0;">${en ? 'No leave requests here.' : 'ဤအမျိုးအစားတွင် ခွင့်တိုင်စာ မရှိပါ'}</p>`;
      return;
    }
    area.innerHTML = rows.map((l) => {
      const stu = store.getStudentById(l.studentId);
      const dCnt = daysBetweenInclusive(l.startDate, l.endDate);
      const badgeCls = l.status === 'approved' ? 'badge-approved' : l.status === 'rejected' ? 'badge-rejected' : l.status === 'escalated' ? 'badge-expired' : 'badge-pending';
      const statusTxt = l.status === 'approved' ? t('approved', lang) : l.status === 'rejected' ? t('rejected', lang) : l.status === 'escalated' ? (en ? 'Escalated to Owner' : 'ပိုင်ရှင်ထံလွှဲထား') : t('pending', lang);
      return `
        <div class="event-card ${l.status === 'escalated' ? 'urgent' : ''}">
          <div class="event-head">
            <div class="event-title">${escapeHtml(stu?.name || l.studentId)}</div>
            <span class="badge ${badgeCls}">${escapeHtml(statusTxt)}</span>
          </div>
          <div class="event-meta">📅 ${escapeHtml(l.startDate)}${l.endDate && l.endDate !== l.startDate ? ` ~ ${escapeHtml(l.endDate)}` : ''} (${dCnt} ${en ? 'day(s)' : 'ရက်'} · ${escapeHtml(l.halfDay || (en ? 'Full Day' : 'တစ်ရက်လုံး'))}) · ${escapeHtml(labelLeaveType(l.type, en))}</div>
          <div class="event-body">${escapeHtml(l.reason || '-')}</div>
          ${dCnt >= escDays && l.status === 'pending' ? `<div style="font-size:11px; color:#b45309; margin-top:4px; font-weight:700;">⚠️ ${en ? `${escDays}+ day leave — consider escalating to Principal/Owner.` : `${escDays} ရက်နှင့်အထက် ခွင့်ဖြစ်သဖြင့် ကျောင်းပိုင်ရှင်ထံ လွှဲပြောင်းအတည်ပြုနိုင်ပါသည်။`}</div>` : ''}
          ${l.reviewNote ? `<div style="font-size:11.5px; color:#0f766e; margin-top:4px;">💬 ${escapeHtml(l.reviewNote)}</div>` : ''}
          <div class="event-actions">
            ${l.attachment ? `<button class="btn btn-xs btn-outline" data-tl-img="${escapeHtml(l.id)}">📎 ${en ? 'Medical Cert / Photo' : 'ဆေးစာ/ပုံကြည့်'}</button>` : ''}
            ${l.status === 'pending' ? `
              <button class="btn btn-xs btn-teal" data-tl-act="${escapeHtml(l.id)}|approved">${escapeHtml(t('approve', lang))}</button>
              <button class="btn btn-xs btn-danger" data-tl-act="${escapeHtml(l.id)}|rejected">${escapeHtml(t('reject', lang))}</button>
              <button class="btn btn-xs btn-gold" data-tl-esc="${escapeHtml(l.id)}">${escapeHtml(t('escalate', lang))}</button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');

    area.querySelectorAll('[data-tl-img]').forEach((btn) => {
      btn.onclick = () => {
        const l = clsLeaves.find((x) => x.id === btn.dataset.tlImg);
        if (l?.attachment) openImageModal(l.attachment, `${store.getStudentById(l.studentId)?.name || 'Leave'} (${l.startDate})`, lang);
      };
    });
    area.querySelectorAll('[data-tl-act]').forEach((btn) => {
      btn.onclick = () => {
        const [lid, nextStatus] = btn.dataset.tlAct.split('|');
        const l = clsLeaves.find((x) => x.id === lid);
        if (!l) return;
        const note = prompt(en ? 'Short note to parent (optional):' : 'မိဘထံ မှတ်ချက်တို (မထည့်လည်းရပါ):', nextStatus === 'approved' ? (en ? 'Get well soon!' : 'အမြန်နေကောင်းပါစေ / ခွင့်ပြုပြီးပါပြီ') : '');
        if (note === null) return;
        const updated = { ...l, status: nextStatus, reviewedBy: store.profile.email, reviewedAt: Date.now(), reviewNote: String(note || '').trim() };
        store.put('leaves', l.id, updated, true);
        if (nextStatus === 'approved') markApprovedLeaveAttendance(store, updated);
        const stu = store.getStudentById(l.studentId);
        const pEmails = store.getParentEmailsForStudent(l.studentId);
        store.notify({
          category: 'leave',
          title: nextStatus === 'approved' ? (en ? `Leave Approved: ${stu?.name || ''}` : `ခွင့်ပြုပြီး: ${stu?.name || ''}`) : (en ? `Leave Rejected: ${stu?.name || ''}` : `ခွင့်ငြင်းပယ်: ${stu?.name || ''}`),
          body: `${l.startDate}${l.endDate && l.endDate !== l.startDate ? ` ~ ${l.endDate}` : ''}${updated.reviewNote ? ` • ${updated.reviewNote}` : ''}`,
          targetRoles: ['parent', 'owner'],
          targetEmails: pEmails,
          targetClassIds: [clsId],
          targetStudentIds: [l.studentId],
          stepLabel: 'ဆရာမ → မိဘ → ကျောင်းပိုင်ရှင်',
          targetTab: 'leaves',
          refId: l.id
        });
        store.logAudit(`teacher_leave_${nextStatus}`, `${stu?.name || l.studentId} (${l.startDate})`);
        store.save();
        toast(nextStatus === 'approved' ? (en ? '✅ Approved & parent notified' : '✅ ခွင့်ပြုပြီး မိဘထံ Noti ပို့ပြီးပါပြီ') : (en ? 'Rejected & parent notified' : 'ငြင်းပယ်ပြီး မိဘထံ အကြောင်းကြားပြီးပါပြီ'));
      };
    });
    area.querySelectorAll('[data-tl-esc]').forEach((btn) => {
      btn.onclick = () => {
        const l = clsLeaves.find((x) => x.id === btn.dataset.tlEsc);
        if (!l) return;
        const stu = store.getStudentById(l.studentId);
        const dCnt = daysBetweenInclusive(l.startDate, l.endDate);
        store.put('leaves', l.id, { ...l, status: 'escalated', escalatedBy: store.profile.email, escalatedAt: Date.now() }, true);
        store.notify({
          category: 'urgent',
          title: en ? `Escalated Leave (${dCnt}d): ${stu?.name || ''}` : `ပိုင်ရှင်ထံလွှဲ ခွင့်စာ (${dCnt} ရက်): ${stu?.name || ''}`,
          body: `${clsObj?.name || ''} · ${l.startDate} ~ ${l.endDate || l.startDate} · ${l.reason || ''}`,
          targetRoles: ['owner'],
          targetEmails: [],
          targetClassIds: [clsId],
          targetStudentIds: [l.studentId],
          stepLabel: 'ဆရာမ → ကျောင်းပိုင်ရှင် (Escalate)',
          targetTab: 'leaves',
          refId: l.id
        });
        store.logAudit('leave_escalated', `${stu?.name || l.studentId} (${dCnt}d)`);
        store.save();
        toast(en ? '↗️ Escalated to School Owner!' : '↗️ ကျောင်းပိုင်ရှင်ထံ လွှဲပြောင်းပြီးပါပြီ');
      };
    });
  };

  el.querySelectorAll('[data-tlf]').forEach((btn) => {
    btn.onclick = () => {
      pui.tLeaveFilter = btn.dataset.tlf;
      el.querySelectorAll('[data-tlf]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      draw();
    };
  });
  draw();
}

// ---------- Teacher 3: Class Activity / Notice Publisher (Cascading Noti!) ----------
function renderTeacherCalendar(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const visibleEvents = [...store.state.events]
    .filter((e) => e.scope === 'school' || e.scope === clsId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const clsParentCount = store.getParentEmailsForClass(clsId).length;

  el.innerHTML = `
    <div class="card">
      <div class="card-title">🎉 ${escapeHtml(clsObj?.name || '')} — ${en ? 'Post Class Activity / Notice' : 'အတန်းတွင်း Activity / သတိပေးစာ တင်ရန်'}</div>
      <div class="note-box">
        📣 ${en
          ? `Posts here notify <strong>${clsObj?.name || ''} Parents → School Owner</strong> automatically.`
          : `ဤနေရာမှ တင်လိုက်သည့် Activity/သတိပေးစာများသည် <strong>${escapeHtml(clsObj?.name || '')} မိဘများ → ကျောင်းပိုင်ရှင်</strong> ထံ အဆင့်ဆင့် Noti တန်းတက်ပါမည်။`}
      </div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field">
          <label>${en ? 'Type' : 'အမျိုးအစား'}</label>
          <select id="tev-kind">
            <option value="activity">${en ? '🎉 Class Activity / Show & Tell' : '🎉 အတန်းတွင်း Activity'}</option>
            <option value="exam">${en ? '📘 Quiz / Assessment' : '📘 စာမေးပွဲ / Test'}</option>
            <option value="notice">${en ? '📢 Class Notice / Reminder' : '📢 အတန်းသတိပေးစာ'}</option>
            <option value="urgent">${en ? '🚨 Urgent Class Alert' : '🚨 အရေးပေါ် အတန်းသတင်း'}</option>
          </select>
        </div>
        <div class="field"><label>${en ? 'Date *' : 'ရက်စွဲ *'}</label><input id="tev-start" type="date" value="${todayISO()}" /></div>
        <div class="field full"><label>${en ? 'Title *' : 'ခေါင်းစဉ် *'}</label><input id="tev-title" placeholder="${en ? 'e.g. Color Day (Wear Blue) / Art Competition' : 'ဥပမာ - Show & Tell / အပြာရောင်ဝတ်စုံနေ့'}" /></div>
        <div class="field full"><label>${en ? 'Dress Code / Bring Items' : 'ဝတ်စုံစည်းကမ်း / ယူလာရမည့်ပစ္စည်း'}</label><input id="tev-dress" placeholder="${en ? 'Blue T-shirt, Paint Brush' : 'အပြာရောင်အင်္ကျီ၊ ရေဘူး'}" /></div>
        <div class="field full"><label>${en ? 'Details' : 'အသေးစိတ်'}</label><textarea id="tev-desc" placeholder="${en ? 'Schedule, preparation notes for parents...' : 'အချိန်နှင့် ပြင်ဆင်လာရန် အချက်များ...'}"></textarea></div>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:10px; font-size:12.5px;">
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer;"><input id="tev-rsvp" type="checkbox" style="width:auto;" /> ${en ? 'Ask Parent RSVP' : 'မိဘ RSVP တောင်းခံမည်'}</label>
        <label class="btn btn-xs btn-outline" style="cursor:pointer;">
          🖼️ ${en ? 'Attach Photo' : 'ပုံတွဲတင်ရန်'}
          <input id="tev-photo" type="file" accept="image/*" style="display:none;" />
        </label>
        <span id="tev-pstat" style="font-size:11.5px; color:#0f766e;">${pui.tEvDraftPhoto ? (en ? 'Photo ready ✓' : 'ပုံအသင့်ရှိ ✓') : ''}</span>
      </div>
      <button id="tev-save" class="btn btn-primary">📣 ${en ? 'Post & Notify Class Parents → Owner' : 'တင်ပြီး မိဘများ → ပိုင်ရှင် Noti ပို့မည်'}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>📅 ${en ? 'School Holidays & Class Calendar' : 'ကျောင်းပိတ်ရက်နှင့် အတန်း Activity များ'}</span></div>
      ${visibleEvents.length === 0
        ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No posts yet.' : 'ကြေညာချက် မရှိသေးပါ'}</p>`
        : visibleEvents.map((ev) => {
          const isMine = ev.postedBy === store.profile.email;
          const reads = Object.keys(ev.reads || {}).length;
          const rsvps = Object.values(ev.rsvps || {});
          const going = rsvps.filter((v) => v === 'going').length;
          return `
            <div class="event-card ${escapeHtml(ev.kind)}">
              <div class="event-head">
                <div class="event-title">${escapeHtml(ev.title)}</div>
                <span class="badge ${ev.kind === 'holiday' ? 'badge-holiday' : ev.kind === 'urgent' ? 'badge-absent' : ev.kind === 'exam' ? 'badge-exam' : 'badge-activity'}">${labelEventKind(ev.kind, en)}</span>
              </div>
              <div class="event-meta">📅 ${escapeHtml(ev.startDate)}${ev.endDate && ev.endDate !== ev.startDate ? ` ~ ${escapeHtml(ev.endDate)}` : ''} · 🏫 ${escapeHtml(store.getClassName(ev.scope))}</div>
              ${ev.dressCode ? `<div style="font-size:12px; color:#92400e; font-weight:700;">👕 ${escapeHtml(ev.dressCode)}</div>` : ''}
              <div class="event-body">${escapeHtml(ev.description || '')}</div>
              <div class="event-actions">
                ${ev.photoData ? `<button class="btn btn-xs btn-outline" data-tev-img="${escapeHtml(ev.id)}">🖼️</button>` : ''}
                <span class="badge badge-ok">👁️ ${reads}${ev.scope === clsId && clsParentCount ? `/${clsParentCount}` : ''}</span>
                ${ev.rsvpRequired ? `<span class="badge badge-activity">🙋 ${going}</span>` : ''}
                ${isMine ? `<button class="btn btn-xs btn-danger" data-tev-del="${escapeHtml(ev.id)}" style="margin-left:auto;">🗑️</button>` : ''}
              </div>
            </div>
          `;
        }).join('')}
    </div>
  `;

  el.querySelector('#tev-photo').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      pui.tEvDraftPhoto = await compressImageToDataUrl(file);
      el.querySelector('#tev-pstat').textContent = en ? 'Photo compressed ✓' : 'ပုံချုံ့ပြီး အသင့်ရှိ ✓';
    } catch (err) {
      toast(en ? 'Could not load image' : 'ပုံဖတ်မရပါ');
    }
    e.target.value = '';
  };

  el.querySelector('#tev-save').onclick = () => {
    const kind = el.querySelector('#tev-kind').value;
    const title = el.querySelector('#tev-title').value.trim();
    const startDate = el.querySelector('#tev-start').value || todayISO();
    const dressCode = el.querySelector('#tev-dress').value.trim();
    const description = el.querySelector('#tev-desc').value.trim();
    const rsvpRequired = el.querySelector('#tev-rsvp').checked;
    if (!title) return toast(en ? 'Enter title' : 'ခေါင်းစဉ် ထည့်ပါ');
    const evId = uid('ev');
    const photoData = pui.tEvDraftPhoto || '';
    pui.tEvDraftPhoto = '';
    store.put('events', evId, {
      scope: clsId, kind, title, startDate, endDate: startDate, dressCode, description, rsvpRequired,
      photoData, rsvps: {}, reads: {},
      postedBy: store.profile.email, postedRole: 'teacher', createdAt: Date.now()
    }, true);
    store.notify({
      category: kind === 'urgent' ? 'urgent' : kind === 'exam' ? 'exam' : 'activity',
      title: `[${clsObj?.name || ''}] ${title}`,
      body: `${startDate}${dressCode ? ` · ${dressCode}` : ''}${description ? ` — ${description.slice(0, 120)}` : ''}`,
      targetRoles: ['parent', 'owner'],
      targetClassIds: [clsId],
      stepLabel: `ဆရာမ → ${clsObj?.name || ''} မိဘ → ကျောင်းပိုင်ရှင်`,
      targetTab: 'cal',
      refId: evId
    });
    store.logAudit('teacher_activity_posted', `${clsObj?.name || ''}: ${title}`);
    store.save();
    toast(en ? '📣 Posted & cascading alert sent!' : '📣 တင်ပြီး အတန်းမိဘ → ပိုင်ရှင် Noti ပို့ပြီးပါပြီ');
  };

  el.querySelectorAll('[data-tev-img]').forEach((btn) => {
    btn.onclick = () => {
      const ev = visibleEvents.find((x) => x.id === btn.dataset.tevImg);
      if (ev?.photoData) openImageModal(ev.photoData, ev.title, lang);
    };
  });
  el.querySelectorAll('[data-tev-del]').forEach((btn) => {
    btn.onclick = () => {
      if (!confirm(en ? 'Delete this post?' : 'ဖျက်မည်လား?')) return;
      store.remove('events', btn.dataset.tevDel);
      toast(en ? 'Deleted' : 'ဖျက်ပြီးပါပြီ');
    };
  });
}

// ---------- Teacher 4: Daily Diary (Meal/Nap/Mood) & Homework ----------
function renderTeacherDiary(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const students = store.state.students.filter((s) => s.classId === clsId);
  const list = store.state.diary
    .filter((d) => d.classId === clsId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-title">📒 ${escapeHtml(clsObj?.name || '')} — ${en ? 'Daily Diary & Homework' : 'နေ့စဉ် Diary / အိမ်စာ တင်ရန်'}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field">
          <label>${en ? 'Type' : 'အမျိုးအစား'}</label>
          <select id="td-kind">
            <option value="diary">${en ? '📒 Daily Diary (Nursery / KG)' : '📒 Daily Diary (မူကြို/KG)'}</option>
            <option value="homework">${en ? '📚 Homework' : '📚 အိမ်စာ (Homework)'}</option>
          </select>
        </div>
        <div class="field">
          <label>${en ? 'Target' : 'ကျောင်းသားရွေးပါ'}</label>
          <select id="td-stu">
            <option value="">${en ? '🏫 Whole Class' : '🏫 တစ်တန်းလုံး'}</option>
            ${students.map((s) => `<option value="${escapeHtml(s.id)}" ${pui.tDiaryStudentId === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>${en ? 'Meal (optional)' : 'နေ့လယ်စာ'}</label><input id="td-meal" placeholder="${en ? 'Finished well / Half' : 'ကောင်းကောင်းစား / တစ်ဝက်'}" /></div>
        <div class="field"><label>${en ? 'Nap (optional)' : 'အအိပ်'}</label><input id="td-nap" placeholder="${en ? '1 hr 30 min' : '၁ နာရီခွဲ'}" /></div>
        <div class="field"><label>${en ? 'Mood (optional)' : 'စိတ်အခြေအနေ'}</label><input id="td-mood" placeholder="${en ? 'Happy / Active' : 'ပျော်ရွှင် / တက်ကြွ'}" /></div>
        <div class="field"><label>${en ? 'Date' : 'ရက်စွဲ'}</label><input id="td-date" type="date" value="${todayISO()}" /></div>
        <div class="field full"><label>${en ? 'Diary / Homework Note *' : 'အသေးစိတ် မှတ်ချက် *'}</label><textarea id="td-note" placeholder="${en ? 'Today we practiced phonics letter B...' : 'ယနေ့ သင်ကြားခဲ့သည်များ သို့မဟုတ် အိမ်စာများ ရေးပါ...'}"></textarea></div>
      </div>
      <button id="td-save" class="btn btn-primary">📤 ${en ? 'Post & Notify Parents' : 'တင်ပြီး မိဘများထံ Noti ပို့မည်'}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>📋 ${en ? 'Recent Posts' : 'တင်ပြီး Diary / အိမ်စာများ'}</span></div>
      ${list.length === 0
        ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No diary entries yet.' : 'Diary မရှိသေးပါ'}</p>`
        : list.slice(0, 20).map((d) => {
          const stu = d.studentId ? store.getStudentById(d.studentId) : null;
          return `
            <div class="event-card">
              <div class="event-head">
                <div class="event-title">${d.kind === 'homework' ? '📚' : '📒'} ${escapeHtml(d.date)} · ${stu ? escapeHtml(stu.name) : (en ? 'Whole Class' : 'တစ်တန်းလုံး')}</div>
                <span class="badge badge-activity">${d.kind === 'homework' ? (en ? 'Homework' : 'အိမ်စာ') : 'Diary'}</span>
              </div>
              ${(d.meal || d.nap || d.mood) ? `<div class="event-meta">${d.meal ? `🍚 ${escapeHtml(d.meal)} · ` : ''}${d.nap ? `😴 ${escapeHtml(d.nap)} · ` : ''}${d.mood ? `😊 ${escapeHtml(d.mood)}` : ''}</div>` : ''}
              <div class="event-body">${escapeHtml(d.note || '')}</div>
              <div class="event-actions">
                <span class="badge badge-ok">👁️ ${Object.keys(d.reads || {}).length}</span>
                ${d.postedBy === store.profile.email ? `<button class="btn btn-xs btn-danger" data-td-del="${escapeHtml(d.id)}" style="margin-left:auto;">🗑️</button>` : ''}
              </div>
            </div>
          `;
        }).join('')}
    </div>
  `;

  el.querySelector('#td-stu').onchange = (e) => { pui.tDiaryStudentId = e.target.value; };
  el.querySelector('#td-save').onclick = () => {
    const kind = el.querySelector('#td-kind').value;
    const studentId = el.querySelector('#td-stu').value;
    const note = el.querySelector('#td-note').value.trim();
    if (!note) return toast(en ? 'Enter diary/homework note' : 'မှတ်ချက် ရေးထည့်ပါ');
    const id = uid('dry');
    store.put('diary', id, {
      classId: clsId,
      studentId,
      date: el.querySelector('#td-date').value || todayISO(),
      kind,
      meal: el.querySelector('#td-meal').value.trim(),
      nap: el.querySelector('#td-nap').value.trim(),
      mood: el.querySelector('#td-mood').value.trim(),
      note,
      reads: {},
      postedBy: store.profile.email,
      createdAt: Date.now()
    }, true);
    const pEmails = studentId ? store.getParentEmailsForStudent(studentId) : [];
    const stuName = studentId ? store.getStudentById(studentId)?.name || '' : clsObj?.name || '';
    store.notify({
      category: 'diary',
      title: `${kind === 'homework' ? '📚 Homework' : '📒 Diary'}: ${stuName}`,
      body: note.slice(0, 130),
      targetRoles: studentId ? ['parent'] : ['parent', 'owner'],
      targetEmails: pEmails,
      targetClassIds: [clsId],
      targetStudentIds: studentId ? [studentId] : [],
      stepLabel: studentId ? 'ဆရာမ → မိဘ' : `ဆရာမ → ${clsObj?.name || ''} မိဘ → ပိုင်ရှင်`,
      targetTab: 'diary',
      refId: id
    });
    store.save();
    toast(en ? '✅ Posted & parents notified' : '✅ တင်ပြီး မိဘများထံ Noti ပို့ပြီးပါပြီ');
  };
  el.querySelectorAll('[data-td-del]').forEach((btn) => {
    btn.onclick = () => {
      if (!confirm(en ? 'Delete this entry?' : 'ဖျက်မည်လား?')) return;
      store.remove('diary', btn.dataset.tdDel);
      toast(en ? 'Deleted' : 'ဖျက်ပြီးပါပြီ');
    };
  });
}

// ---------- Teacher 5: Pickup PIN Verification & Allergy/Safety Roster ----------
function renderTeacherPickup(el, { store, clsId, clsObj, lang, toast }) {
  const en = lang === 'en';
  const today = todayISO();
  const pickups = store.state.pickups
    .filter((p) => p.classId === clsId && p.date >= today)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const students = store.state.students.filter((s) => s.classId === clsId);

  el.innerHTML = `
    <div class="card">
      <div class="card-title">🚗 ${escapeHtml(clsObj?.name || '')} — ${en ? 'Pickup Changes & PIN Check' : 'ယနေ့ လာကြိုသူ အပြောင်းအလဲ & PIN စစ်ဆေးရန်'}</div>
      ${pickups.length === 0
        ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No pickup change alerts today.' : 'ယနေ့ အခြားလာကြိုသူ အသိပေးချက် မရှိပါ'}</p>`
        : pickups.map((p) => {
          const stu = store.getStudentById(p.studentId);
          return `
            <div class="event-card ${p.status === 'handed_over' ? '' : 'activity'}">
              <div class="event-head">
                <div class="event-title">${escapeHtml(stu?.name || p.studentId)} · ${escapeHtml(p.date)}</div>
                <span class="badge ${p.status === 'handed_over' ? 'badge-ok' : 'badge-pending'}">${p.status === 'handed_over' ? (en ? 'Handed Over' : 'လွှဲပြီး') : (en ? 'Waiting' : 'စောင့်ဆိုင်း')}</span>
              </div>
              <div class="event-body">👤 <strong>${escapeHtml(p.pickupName)}</strong> (${escapeHtml(p.relation || '-')}) · ☎️ ${escapeHtml(p.pickupPhone || '-')}</div>
              ${p.note ? `<div class="event-meta">📝 ${escapeHtml(p.note)}</div>` : ''}
              <div class="event-actions">
                ${p.status !== 'handed_over'
                  ? `<button class="btn btn-xs btn-teal" data-tpk-verify="${escapeHtml(p.id)}">🔐 ${en ? 'Verify PIN & Hand Over' : 'PIN စစ် & ကလေးလွှဲမည်'}</button>`
                  : `<span style="font-size:11.5px; color:#166534; font-weight:700;">✅ ${escapeHtml(formatTimestamp(p.handedOverAt))}</span>`}
              </div>
            </div>
          `;
        }).join('')}
    </div>

    <div class="card">
      <div class="card-title">🩺 ${en ? 'Student Allergy & Authorized Pickup Roster' : 'ကျောင်းသား Allergy / အရေးပေါ်ဖုန်း & ပုံမှန်ကြိုသူစာရင်း'}</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Student' : 'ကျောင်းသား'}</th><th>${en ? 'Allergy / Blood' : 'Allergy / သွေး'}</th><th>${en ? 'Regular Pickup' : 'ပုံမှန်ကြိုသူ'}</th><th>${en ? 'Emergency' : 'အရေးပေါ်ဖုန်း'}</th></tr></thead>
          <tbody>
            ${students.map((s) => `
              <tr>
                <td><strong>${escapeHtml(s.name)}</strong></td>
                <td>${s.allergies ? `<span class="badge badge-allergy">⚠️ ${escapeHtml(s.allergies)}</span> ` : ''}${s.bloodType ? `<span class="badge badge-activity">${escapeHtml(s.bloodType)}</span>` : (!s.allergies ? '-' : '')}</td>
                <td style="font-size:11.5px;">${escapeHtml(s.authorizedPickups || '-')}</td>
                <td>${s.emergencyPhone ? `<a href="tel:${escapeHtml(String(s.emergencyPhone).replace(/[^0-9+]/g, ''))}" class="btn btn-xs btn-outline">📞 ${escapeHtml(s.emergencyPhone)}</a>` : '-'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelectorAll('[data-tpk-verify]').forEach((btn) => {
    btn.onclick = () => {
      const p = pickups.find((x) => x.id === btn.dataset.tpkVerify);
      if (!p) return;
      const entered = prompt(en ? `Ask ${p.pickupName} for the 4-digit Pickup PIN:` : `${p.pickupName} ထံမှ ဂဏန်း ၄ လုံး Pickup PIN ကို မေးမြန်းရိုက်ထည့်ပါ:`);
      if (entered === null) return;
      if (String(entered).trim() !== String(p.pinCode).trim()) {
        return toast(en ? '❌ PIN does not match! Do NOT release child.' : '❌ PIN မကိုက်ညီပါ — မိဘထံ ဖုန်းဆက်အတည်ပြုပါ');
      }
      store.put('pickups', p.id, { ...p, status: 'handed_over', handedOverAt: Date.now(), handedOverBy: store.profile.email }, true);
      const stu = store.getStudentById(p.studentId);
      const pEmails = store.getParentEmailsForStudent(p.studentId);
      store.notify({
        category: 'pickup',
        title: en ? `✅ Safe Handover: ${stu?.name || ''}` : `✅ ကလေးလွှဲပြောင်းပြီး: ${stu?.name || ''}`,
        body: en ? `${stu?.name || ''} was safely handed over to ${p.pickupName}.` : `${stu?.name || ''} ကို ${p.pickupName} ထံ ဘေးကင်းစွာ လွှဲပြောင်းပေးပြီးပါပြီ။`,
        targetRoles: ['parent'],
        targetEmails: pEmails,
        targetClassIds: [clsId],
        targetStudentIds: [p.studentId],
        stepLabel: 'ဆရာမ → မိဘ (Safe Handover)',
        targetTab: 'pickup',
        refId: p.id
      });
      store.logAudit('pickup_verified', `${stu?.name || p.studentId} -> ${p.pickupName}`);
      store.save();
      toast(en ? '✅ Handover confirmed & parent notified!' : '✅ PIN မှန်ကန်ပြီး မိဘထံ အကြောင်းကြားပြီးပါပြီ');
    };
  });
}

// ---------- Teacher 6: Private Parent Chat (with Office Hours) ----------
function renderTeacherChat(el, { store, clsId, clsObj, lang, toast, navigate, openNotiCenter }) {
  const en = lang === 'en';
  const students = store.state.students.filter((s) => s.classId === clsId);
  if (!pui.tChatStudentId || !students.some((s) => s.id === pui.tChatStudentId)) {
    pui.tChatStudentId = students[0]?.id || '';
  }
  const activeStu = store.getStudentById(pui.tChatStudentId);
  const thread = store.state.messages
    .filter((m) => m.studentId === pui.tChatStudentId)
    .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
  const hours = officeHoursForClass(store, clsId);

  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>💬 ${en ? 'Private Parent Messages' : 'မိဘနှင့် သီးသန့် စကားပြောခန်း'}</span>
        <span class="badge badge-ok">⏰ ${escapeHtml(hours)}</span>
      </div>
      <div class="field" style="margin-bottom:9px;">
        <label>${en ? 'Select Student' : 'ကျောင်းသား ရွေးပါ'}</label>
        <select id="tchat-stu">${students.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === pui.tChatStudentId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}</select>
      </div>
      <div class="chat-thread" id="tchat-box">
        ${thread.length === 0
          ? `<p style="font-size:12px; color:#64748b; text-align:center; padding:18px 0;">${en ? 'No messages yet for this student.' : 'စကားပြောမှတ်တမ်း မရှိသေးပါ'}</p>`
          : thread.map((m) => {
            const isMe = sanitizeEmail(m.senderEmail) === sanitizeEmail(store.profile.email);
            return `
              <div class="chat-msg ${isMe ? 'me' : 'them'}">
                <div>${escapeHtml(m.text)}</div>
                <div class="chat-meta">${escapeHtml(m.senderName || m.senderRole)} · ${escapeHtml(formatTimestamp(m.ts))}</div>
              </div>
            `;
          }).join('')}
      </div>
      <div style="display:flex; gap:6px;">
        <input id="tchat-inp" type="text" placeholder="${en ? 'Write message to parent...' : 'မိဘထံ စာရေးပို့ပါ...'}" style="flex:1; min-width:0; padding:9px 10px; border:1.5px solid #cbd5e1; border-radius:10px; font-family:inherit; font-size:13px;" />
        <button id="tchat-send" class="btn btn-primary">${escapeHtml(t('send', lang))}</button>
      </div>
    </div>
    ${renderMemberNotiCard(store, lang, toast, navigate, openNotiCenter)}
  `;

  const box = el.querySelector('#tchat-box');
  if (box) box.scrollTop = box.scrollHeight;
  bindMemberNotiCard(el, store, lang, toast, navigate, openNotiCenter);

  el.querySelector('#tchat-stu').onchange = (e) => {
    pui.tChatStudentId = e.target.value;
    renderTeacherChat(el, { store, clsId, clsObj, lang, toast, navigate, openNotiCenter });
  };

  const sendMsg = () => {
    const inp = el.querySelector('#tchat-inp');
    const text = inp.value.trim();
    if (!text || !activeStu) return;
    inp.value = '';
    const pEmails = store.getParentEmailsForStudent(activeStu.id);
    store.put('messages', uid('msg'), {
      studentId: activeStu.id,
      classId: clsId,
      senderEmail: store.profile.email,
      senderName: store.profile.displayName || 'Teacher',
      senderRole: 'teacher',
      text,
      ts: Date.now()
    }, true);
    store.notify({
      category: 'chat',
      title: `💬 ${store.profile.displayName || 'Teacher'} (${activeStu.name})`,
      body: text.slice(0, 120),
      targetRoles: ['parent'],
      targetEmails: pEmails,
      targetClassIds: [clsId],
      targetStudentIds: [activeStu.id],
      stepLabel: 'ဆရာမ → မိဘ',
      targetTab: 'chat',
      refId: activeStu.id
    });
    store.save();
  };
  el.querySelector('#tchat-send').onclick = sendMsg;
  el.querySelector('#tchat-inp').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendMsg(); } });
}

// ============================================================================
// PARENT PANEL ROUTER
// ============================================================================
export function renderParentTab(el, ctx) {
  const { store, lang, toast, selectedChildId } = ctx;
  const children = store.getMyChildren();
  if (children.length === 0) {
    el.innerHTML = noAssignmentCard(store, 'parent', lang, toast);
    bindGuideEvents(el, toast, 'parent', lang);
    return;
  }
  const child = children.find((s) => s.id === selectedChildId) || children[0];
  const nextCtx = { ...ctx, child, clsObj: store.getClassById(child.classId) };

  const { tab } = ctx;
  if (tab === 'cal') renderParentCalendar(el, nextCtx);
  else if (tab === 'leaves') renderParentLeaves(el, nextCtx);
  else if (tab === 'att') renderParentAttendance(el, nextCtx);
  else if (tab === 'diary') renderParentDiary(el, nextCtx);
  else if (tab === 'pickup') renderParentPickup(el, nextCtx);
  else if (tab === 'chat') renderParentChat(el, nextCtx);
  else if (tab === 'fees') renderParentFees(el, nextCtx);
  else renderParentCalendar(el, nextCtx);
}

// ---------- Parent 1: Holidays, Activities, Digital RSVP & Read Receipts ----------
function renderParentCalendar(el, { store, child, clsObj, lang, toast }) {
  const en = lang === 'en';
  const me = sanitizeEmail(store.profile.email);
  const events = [...store.state.events]
    .filter((e) => e.scope === 'school' || e.scope === child.classId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const today = todayISO();
  const nextHoliday = [...events].filter((e) => e.kind === 'holiday' && (e.endDate || e.startDate) >= today).sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  const unreadCnt = events.filter((e) => !(e.reads && e.reads[me])).length;
  const myAtt = store.state.attendance.filter((a) => a.studentId === child.id && a.date.startsWith(today.slice(0, 7)));
  const absentCnt = myAtt.filter((a) => a.status === 'absent').length;

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">${en ? 'Child / Class' : 'ကျောင်းသား / အတန်း'}</div><div class="kpi-val" style="font-size:14px;">${escapeHtml(child.name)}</div><div style="font-size:10.5px; color:#64748b;">${escapeHtml(clsObj?.name || '')}</div></div>
      <div class="kpi-card danger"><div class="kpi-label">${en ? 'Unread Notices' : 'မဖတ်ရသေး သတင်း'}</div><div class="kpi-val" style="color:${unreadCnt > 0 ? '#dc2626' : '#0f2957'};">${unreadCnt}</div></div>
      <div class="kpi-card gold"><div class="kpi-label">${en ? 'Next Holiday' : 'လာမည့် ပိတ်ရက်'}</div><div class="kpi-val" style="font-size:13px;">${escapeHtml(nextHoliday ? nextHoliday.startDate : '-')}</div></div>
      <div class="kpi-card teal"><div class="kpi-label">${en ? 'Unexcused Absences (mo)' : 'ယခုလ ခွင့်မဲ့ပျက်'}</div><div class="kpi-val" style="color:${absentCnt > 0 ? '#dc2626' : '#0f766e'};">${absentCnt}</div></div>
    </div>

    <div class="card">
      <div class="card-title"><span>📅 ${en ? 'School Holidays, Activities & Notices' : 'ကျောင်းပိတ်ရက်၊ Activity နှင့် အသိပေးစာများ'}</span></div>
      <div style="display:flex; gap:5px; overflow-x:auto; padding-bottom:6px; margin-bottom:8px;">
        ${['all', 'activity', 'holiday', 'exam', 'urgent'].map((k) => `
          <button class="ctx-chip ${pui.pEvFilter === k ? 'active' : ''}" data-pevf="${k}">${k === 'all' ? escapeHtml(t('filterAll', lang)) : labelEventKind(k, en)}</button>
        `).join('')}
      </div>
      <div id="pev-list"></div>
    </div>
  `;

  const draw = () => {
    const area = el.querySelector('#pev-list');
    const rows = events.filter((e) => pui.pEvFilter === 'all' || e.kind === pui.pEvFilter);
    if (rows.length === 0) {
      area.innerHTML = `<p style="font-size:12.5px; color:#64748b; text-align:center; padding:14px 0;">${en ? 'No posts yet.' : 'ကြေညာချက် မရှိသေးပါ'}</p>`;
      return;
    }
    area.innerHTML = rows.map((ev) => {
      const readAt = ev.reads && ev.reads[me];
      const myRsvp = ev.rsvps && ev.rsvps[me];
      return `
        <div class="event-card ${escapeHtml(ev.kind)}">
          <div class="event-head">
            <div class="event-title">${escapeHtml(ev.title)}</div>
            <span class="badge ${ev.kind === 'holiday' ? 'badge-holiday' : ev.kind === 'urgent' ? 'badge-absent' : ev.kind === 'exam' ? 'badge-exam' : 'badge-activity'}">${labelEventKind(ev.kind, en)}</span>
          </div>
          <div class="event-meta">📅 ${escapeHtml(ev.startDate)}${ev.endDate && ev.endDate !== ev.startDate ? ` ~ ${escapeHtml(ev.endDate)}` : ''} · 🏫 ${escapeHtml(store.getClassName(ev.scope))}</div>
          ${ev.dressCode ? `<div style="font-size:12px; color:#92400e; font-weight:700; margin-bottom:4px;">👕 ${escapeHtml(ev.dressCode)}</div>` : ''}
          <div class="event-body">${escapeHtml(ev.description || '')}</div>
          <div class="event-actions">
            ${ev.photoData ? `<button class="btn btn-xs btn-outline" data-pev-img="${escapeHtml(ev.id)}">🖼️ ${en ? 'Poster' : 'ပုံကြည့်'}</button>` : ''}
            <button class="btn btn-xs ${readAt ? 'btn-outline' : 'btn-primary'}" data-pev-ack="${escapeHtml(ev.id)}" ${readAt ? 'disabled' : ''}>${readAt ? escapeHtml(t('ackDone', lang)) : escapeHtml(t('ackRead', lang))}</button>
            ${ev.rsvpRequired ? `
              <button class="btn btn-xs ${myRsvp === 'going' ? 'btn-teal' : 'btn-outline'}" data-pev-rsvp="${escapeHtml(ev.id)}|going">${escapeHtml(t('rsvpGoing', lang))}</button>
              <button class="btn btn-xs ${myRsvp === 'no' ? 'btn-danger' : 'btn-outline'}" data-pev-rsvp="${escapeHtml(ev.id)}|no">${escapeHtml(t('rsvpNo', lang))}</button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');

    area.querySelectorAll('[data-pev-img]').forEach((btn) => {
      btn.onclick = () => {
        const ev = events.find((x) => x.id === btn.dataset.pevImg);
        if (ev?.photoData) openImageModal(ev.photoData, ev.title, lang);
      };
    });
    area.querySelectorAll('[data-pev-ack]').forEach((btn) => {
      btn.onclick = () => {
        const ev = events.find((x) => x.id === btn.dataset.pevAck);
        if (!ev) return;
        const reads = { ...(ev.reads || {}), [me]: Date.now() };
        store.put('events', ev.id, { ...ev, reads });
        toast(en ? '✅ Acknowledged!' : '✅ ဖတ်ပြီးကြောင်း မှတ်သားပြီးပါပြီ');
      };
    });
    area.querySelectorAll('[data-pev-rsvp]').forEach((btn) => {
      btn.onclick = () => {
        const [evId, choice] = btn.dataset.pevRsvp.split('|');
        const ev = events.find((x) => x.id === evId);
        if (!ev) return;
        const rsvps = { ...(ev.rsvps || {}), [me]: choice };
        const reads = { ...(ev.reads || {}), [me]: Date.now() };
        store.put('events', ev.id, { ...ev, rsvps, reads });
        toast(choice === 'going' ? (en ? '🙋 Marked Going!' : '🙋 တက်ရောက်မည်ဟု အတည်ပြုပြီးပါပြီ') : (en ? 'Response saved' : 'မတက်ရောက်ပါဟု မှတ်သားပြီးပါပြီ'));
      };
    });
  };

  el.querySelectorAll('[data-pevf]').forEach((btn) => {
    btn.onclick = () => {
      pui.pEvFilter = btn.dataset.pevf;
      el.querySelectorAll('[data-pevf]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      draw();
    };
  });
  draw();
}

// ---------- Parent 2: Online Leave Request ----------
function renderParentLeaves(el, { store, child, clsObj, lang, toast }) {
  const en = lang === 'en';
  const escDays = Number(store.profile?.tenant?.escalationDays || 3);
  const myLeaves = store.state.leaves
    .filter((l) => l.studentId === child.id)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-title">📝 ${en ? `Submit Online Leave — ${child.name}` : `အွန်လိုင်း ခွင့်တိုင်စာ တင်ရန် (${child.name})`}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field">
          <label>${en ? 'Leave Type' : 'ခွင့်အမျိုးအစား'}</label>
          <select id="pl-type">
            <option value="sick">${en ? 'Sick / Medical' : 'နေမကောင်း / ဆေးခွင့်'}</option>
            <option value="family">${en ? 'Family Matter' : 'မိသားစုကိစ္စ'}</option>
            <option value="travel">${en ? 'Travel' : 'ခရီးသွား'}</option>
            <option value="other">${en ? 'Other' : 'အခြား'}</option>
          </select>
        </div>
        <div class="field">
          <label>${en ? 'Duration' : 'အချိန်ပိုင်း'}</label>
          <select id="pl-half">
            <option value="Full Day">${en ? 'Full Day' : 'တစ်ရက်လုံး'}</option>
            <option value="Morning Half">${en ? 'Morning Half' : 'မနက်ပိုင်းတစ်ဝက်'}</option>
            <option value="Afternoon Half">${en ? 'Afternoon Half' : 'နေ့လယ်ပိုင်းတစ်ဝက်'}</option>
          </select>
        </div>
        <div class="field"><label>${en ? 'Start Date *' : 'စတင်ရက် *'}</label><input id="pl-start" type="date" value="${todayISO()}" /></div>
        <div class="field"><label>${en ? 'End Date *' : 'ပြီးဆုံးရက် *'}</label><input id="pl-end" type="date" value="${todayISO()}" /></div>
        <div class="field full"><label>${en ? 'Reason *' : 'အကြောင်းရင်း *'}</label><textarea id="pl-reason" placeholder="${en ? 'e.g. Fever & doctor visit...' : 'ဥပမာ - ဖျားနေသဖြင့် ဆေးခန်းပြရန်...'}"></textarea></div>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:10px;">
        <label class="btn btn-xs btn-outline" style="cursor:pointer;">
          📎 ${en ? 'Attach Medical Note / Photo' : 'ဆေးစာ / ပုံ ပူးတွဲတင်ရန်'}
          <input id="pl-photo" type="file" accept="image/*" style="display:none;" />
        </label>
        <span id="pl-pstat" style="font-size:11.5px; color:#0f766e;">${pui.pLeaveDraftPhoto ? (en ? 'Attachment ready ✓' : 'ပုံအသင့်ရှိ ✓') : ''}</span>
      </div>
      <button id="pl-submit" class="btn btn-primary btn-block">📤 ${en ? 'Submit Leave Request' : 'ခွင့်တိုင်စာ ပေးပို့မည်'}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>📋 ${en ? 'Leave History' : 'တင်ပြီး ခွင့်တိုင်စာ မှတ်တမ်းများ'} (${myLeaves.length})</span></div>
      ${myLeaves.length === 0
        ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No leave requests submitted yet.' : 'ခွင့်တိုင်စာ မရှိသေးပါ'}</p>`
        : myLeaves.map((l) => {
          const badgeCls = l.status === 'approved' ? 'badge-approved' : l.status === 'rejected' ? 'badge-rejected' : l.status === 'escalated' ? 'badge-expired' : 'badge-pending';
          const statusTxt = l.status === 'approved' ? t('approved', lang) : l.status === 'rejected' ? t('rejected', lang) : l.status === 'escalated' ? (en ? 'Reviewing by Principal' : 'ကျောင်းပိုင်ရှင် စစ်ဆေးနေဆဲ') : t('pending', lang);
          return `
            <div class="event-card">
              <div class="event-head">
                <div class="event-title">${escapeHtml(l.startDate)}${l.endDate && l.endDate !== l.startDate ? ` ~ ${escapeHtml(l.endDate)}` : ''}</div>
                <span class="badge ${badgeCls}">${escapeHtml(statusTxt)}</span>
              </div>
              <div class="event-meta">${escapeHtml(labelLeaveType(l.type, en))} · ${escapeHtml(l.halfDay || 'Full Day')}</div>
              <div class="event-body">${escapeHtml(l.reason || '-')}</div>
              ${l.reviewNote ? `<div style="font-size:12px; color:#0f766e; margin-top:5px;">💬 <strong>${escapeHtml(en ? 'School Reply' : 'ပြန်ကြားချက်')}:</strong> ${escapeHtml(l.reviewNote)}</div>` : ''}
              ${l.attachment ? `<div class="event-actions"><button class="btn btn-xs btn-outline" data-pl-img="${escapeHtml(l.id)}">📎 ${en ? 'View Attachment' : 'ပူးတွဲပုံကြည့်'}</button></div>` : ''}
            </div>
          `;
        }).join('')}
    </div>
  `;

  el.querySelector('#pl-photo').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      pui.pLeaveDraftPhoto = await compressImageToDataUrl(file);
      el.querySelector('#pl-pstat').textContent = en ? 'Attachment compressed ✓' : 'ပုံချုံ့ပြီး အသင့်ရှိ ✓';
    } catch (err) {
      toast(en ? 'Could not load image' : 'ပုံဖတ်မရပါ');
    }
    e.target.value = '';
  };

  el.querySelector('#pl-submit').onclick = () => {
    const type = el.querySelector('#pl-type').value;
    const halfDay = el.querySelector('#pl-half').value;
    const startDate = el.querySelector('#pl-start').value || todayISO();
    const endDate = el.querySelector('#pl-end').value || startDate;
    const reason = el.querySelector('#pl-reason').value.trim();
    if (!reason) return toast(en ? 'Enter leave reason' : 'အကြောင်းရင်း ရေးထည့်ပါ');
    if (endDate < startDate) return toast(en ? 'End date cannot be before start date' : 'ပြီးဆုံးရက် မှန်ကန်စွာ ရွေးပါ');

    const dCnt = daysBetweenInclusive(startDate, endDate);
    const lvId = uid('lv');
    const attachment = pui.pLeaveDraftPhoto || '';
    pui.pLeaveDraftPhoto = '';
    store.put('leaves', lvId, {
      studentId: child.id,
      classId: child.classId,
      parentEmail: store.profile.email,
      type, halfDay, startDate, endDate, reason, attachment,
      status: 'pending',
      createdAt: Date.now()
    }, true);

    const tEmails = store.getTeacherEmailsForClass(child.classId);
    const sendToOwner = dCnt >= escDays || tEmails.length === 0;
    store.notify({
      category: 'leave',
      title: en ? `📝 Leave Request: ${child.name} (${dCnt}d)` : `📝 ခွင့်တိုင်စာအသစ်: ${child.name} (${dCnt} ရက်)`,
      body: `${clsObj?.name || ''} · ${startDate}${endDate !== startDate ? ` ~ ${endDate}` : ''} · ${reason.slice(0, 110)}`,
      targetRoles: sendToOwner ? ['teacher', 'owner'] : ['teacher'],
      targetEmails: tEmails,
      targetClassIds: [child.classId],
      targetStudentIds: [child.id],
      stepLabel: sendToOwner ? 'မိဘ → ဆရာမ → ကျောင်းပိုင်ရှင်' : 'မိဘ → အတန်းပိုင်ဆရာမ',
      targetTab: 'leaves',
      refId: lvId
    });
    store.logAudit('leave_submitted', `${child.name} (${startDate} ~ ${endDate})`);
    store.save();
    toast(en ? '✅ Leave submitted & teacher notified!' : '✅ ခွင့်တိုင်စာ ပို့ပြီးပါပြီ (ဆရာမထံ Noti ရောက်ပါမည်)');
  };

  el.querySelectorAll('[data-pl-img]').forEach((btn) => {
    btn.onclick = () => {
      const l = myLeaves.find((x) => x.id === btn.dataset.plImg);
      if (l?.attachment) openImageModal(l.attachment, `${child.name} (${l.startDate})`, lang);
    };
  });
}

// ---------- Parent 3: Child Attendance History ----------
function renderParentAttendance(el, { store, child, lang }) {
  const en = lang === 'en';
  const rows = store.state.attendance
    .filter((a) => a.studentId === child.id && (!pui.pAttMonth || String(a.date || '').startsWith(pui.pAttMonth)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const cnt = (st) => rows.filter((a) => a.status === st).length;

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card teal"><div class="kpi-label">${escapeHtml(t('present', lang))}</div><div class="kpi-val" style="color:#166534;">${cnt('present')}</div></div>
      <div class="kpi-card gold"><div class="kpi-label">${escapeHtml(t('late', lang))}</div><div class="kpi-val" style="color:#92400e;">${cnt('late')}</div></div>
      <div class="kpi-card"><div class="kpi-label">${escapeHtml(t('excused', lang))}</div><div class="kpi-val" style="color:#5b21b6;">${cnt('excused')}</div></div>
      <div class="kpi-card danger"><div class="kpi-label">${escapeHtml(t('absent', lang))}</div><div class="kpi-val" style="color:#dc2626;">${cnt('absent')}</div></div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>✅ ${escapeHtml(child.name)} — ${en ? 'Attendance Record' : 'ကျောင်းတက်/ပျက် မှတ်တမ်း'}</span>
        <input id="patt-mo" type="month" value="${escapeHtml(pui.pAttMonth)}" style="padding:5px 8px; border-radius:8px; border:1.5px solid #cbd5e1; font-size:12px;" />
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Date' : 'ရက်စွဲ'}</th><th>${en ? 'Status' : 'အခြေအနေ'}</th><th>${en ? 'Note' : 'မှတ်ချက်'}</th></tr></thead>
          <tbody>
            ${rows.length === 0 ? `<tr><td colspan="3" style="text-align:center; color:#64748b;">${en ? 'No records this month.' : 'ဤလအတွက် မှတ်တမ်း မရှိသေးပါ'}</td></tr>` : ''}
            ${rows.map((a) => `
              <tr>
                <td><strong>${escapeHtml(a.date)}</strong></td>
                <td><span class="badge badge-${escapeHtml(a.status)}">${escapeHtml(t(a.status, lang))}</span></td>
                <td style="font-size:11.5px; color:#475569;">${escapeHtml(a.note || '-')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#patt-mo').onchange = (e) => {
    pui.pAttMonth = e.target.value || todayISO().slice(0, 7);
    renderParentAttendance(el, { store, child, lang });
  };
}

// ---------- Parent 4: Child Diary & Homework ----------
function renderParentDiary(el, { store, child, lang, toast }) {
  const en = lang === 'en';
  const me = sanitizeEmail(store.profile.email);
  const rows = store.state.diary
    .filter((d) => d.classId === child.classId && (!d.studentId || d.studentId === child.id))
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-title"><span>📒 ${escapeHtml(child.name)} — ${en ? 'Daily Diary & Homework' : 'နေ့စဉ် Diary နှင့် အိမ်စာများ'}</span></div>
      ${rows.length === 0
        ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No diary or homework posts yet.' : 'Diary / အိမ်စာ မရှိသေးပါ'}</p>`
        : rows.map((d) => {
          const readAt = d.reads && d.reads[me];
          return `
            <div class="event-card">
              <div class="event-head">
                <div class="event-title">${d.kind === 'homework' ? '📚' : '📒'} ${escapeHtml(d.date)} · ${d.studentId ? escapeHtml(child.name) : (en ? 'Whole Class' : 'တစ်တန်းလုံး')}</div>
                <span class="badge badge-activity">${d.kind === 'homework' ? (en ? 'Homework' : 'အိမ်စာ') : 'Diary'}</span>
              </div>
              ${(d.meal || d.nap || d.mood) ? `<div class="event-meta">${d.meal ? `🍚 ${escapeHtml(d.meal)} · ` : ''}${d.nap ? `😴 ${escapeHtml(d.nap)} · ` : ''}${d.mood ? `😊 ${escapeHtml(d.mood)}` : ''}</div>` : ''}
              <div class="event-body">${escapeHtml(d.note || '')}</div>
              <div class="event-actions">
                <button class="btn btn-xs ${readAt ? 'btn-outline' : 'btn-primary'}" data-pdry-ack="${escapeHtml(d.id)}" ${readAt ? 'disabled' : ''}>${readAt ? escapeHtml(t('ackDone', lang)) : escapeHtml(t('ackRead', lang))}</button>
              </div>
            </div>
          `;
        }).join('')}
    </div>
  `;

  el.querySelectorAll('[data-pdry-ack]').forEach((btn) => {
    btn.onclick = () => {
      const d = rows.find((x) => x.id === btn.dataset.pdryAck);
      if (!d) return;
      const reads = { ...(d.reads || {}), [me]: Date.now() };
      store.put('diary', d.id, { ...d, reads });
      toast(en ? '✅ Acknowledged!' : '✅ ဖတ်ပြီးကြောင်း မှတ်သားပြီးပါပြီ');
    };
  });
}

// ---------- Parent 5: Pickup PIN Generator & Medical / Allergy Profile ----------
function renderParentPickup(el, { store, child, clsObj, lang, toast }) {
  const en = lang === 'en';
  const myPickups = store.state.pickups
    .filter((p) => p.studentId === child.id)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-title">🚗 ${en ? 'Temporary Pickup & One-Time PIN' : 'အခြားသူလာကြိုရန် အကြောင်းကြား & PIN ထုတ်ရန်'}</div>
        <div class="form-grid" style="margin-bottom:9px;">
          <div class="field"><label>${en ? 'Date' : 'ရက်စွဲ'}</label><input id="ppk-date" type="date" value="${todayISO()}" /></div>
          <div class="field"><label>${en ? 'Pickup Person Name *' : 'လာကြိုမည့်သူ အမည် *'}</label><input id="ppk-name" placeholder="${en ? 'e.g. Uncle Kyaw' : 'ဥပမာ - ဦးလေးကျော်'}" /></div>
          <div class="field"><label>${en ? 'Relation' : 'တော်စပ်ပုံ'}</label><input id="ppk-rel" placeholder="${en ? 'Uncle / Driver / Aunt' : 'ဦးလေး / ဒေါ်လေး / ကားဆရာ'}" /></div>
          <div class="field"><label>${en ? 'Phone *' : 'ဖုန်းနံပါတ် *'}</label><input id="ppk-phone" placeholder="09-xxxxxxxxx" /></div>
          <div class="field full"><label>${en ? 'Note (optional)' : 'မှတ်ချက်'}</label><input id="ppk-note" placeholder="${en ? 'White Toyota, arrives 3:15 PM' : 'ကားအဖြူ ၃:၁၅ နာရီလာကြိုမည်'}" /></div>
        </div>
        <button id="ppk-gen" class="btn btn-gold btn-block">🔐 ${en ? 'Generate 4-Digit PIN & Alert Teacher' : 'PIN ထုတ်ပြီး ဆရာမထံ အကြောင်းကြားမည်'}</button>

        ${myPickups.slice(0, 3).map((p) => `
          <div class="pin-card">
            <div style="font-size:11.5px; color:#78350f; font-weight:700;">${escapeHtml(p.date)} · ${escapeHtml(p.pickupName)} (${escapeHtml(p.relation || '-')})</div>
            <div class="pin-code">${escapeHtml(p.pinCode)}</div>
            <span class="badge ${p.status === 'handed_over' ? 'badge-ok' : 'badge-pending'}">${p.status === 'handed_over' ? (en ? 'Handed Over Safely ✓' : 'ဘေးကင်းစွာ လွှဲပြီး ✓') : (en ? 'Share this PIN with pickup person' : 'ဤ PIN ကို လာကြိုသူအား ပေးထားပါ')}</span>
          </div>
        `).join('')}
      </div>

      <div class="card">
        <div class="card-title">🩺 ${en ? 'Child Medical, Allergy & Pickup Profile' : 'ကလေး ကျန်းမာရေး၊ Allergy နှင့် အရေးပေါ်အချက်အလက်'}</div>
        <div class="form-grid" style="margin-bottom:9px;">
          <div class="field full"><label>${en ? 'Allergies / Medical Alert' : 'ဓာတ်မတည့်မှု / ဆေးမှတ်ချက်'}</label><input id="pm-allergy" value="${escapeHtml(child.allergies || '')}" placeholder="Peanut / Egg / Asthma" /></div>
          <div class="field"><label>${en ? 'Blood Type' : 'သွေးအမျိုးအစား'}</label><input id="pm-blood" value="${escapeHtml(child.bloodType || '')}" placeholder="O+ / A+" /></div>
          <div class="field"><label>${en ? 'Emergency Phone' : 'အရေးပေါ်ဖုန်း'}</label><input id="pm-phone" value="${escapeHtml(child.emergencyPhone || '')}" /></div>
          <div class="field full"><label>${en ? 'Regular Authorized Pickups' : 'ပုံမှန်ကြိုခွင့်ရှိသူများ'}</label><textarea id="pm-auth" placeholder="${en ? 'Mother (09-xxx), Father (09-xxx)' : 'မေမေ (09-xxx), ဖေဖေ (09-xxx)'}">${escapeHtml(child.authorizedPickups || '')}</textarea></div>
        </div>
        <button id="pm-save" class="btn btn-teal btn-block">💾 ${en ? 'Update Safety Profile' : 'သိမ်းဆည်း & ဆရာမထံ အသိပေးမည်'}</button>
      </div>
    </div>
  `;

  el.querySelector('#ppk-gen').onclick = () => {
    const pickupName = el.querySelector('#ppk-name').value.trim();
    const pickupPhone = el.querySelector('#ppk-phone').value.trim();
    if (!pickupName || !pickupPhone) return toast(en ? 'Enter pickup person name and phone' : 'လာကြိုမည့်သူ အမည်နှင့် ဖုန်း ထည့်ပါ');
    const pinCode = makePickupPin();
    const date = el.querySelector('#ppk-date').value || todayISO();
    const relation = el.querySelector('#ppk-rel').value.trim();
    const note = el.querySelector('#ppk-note').value.trim();
    const pkId = uid('pk');
    store.put('pickups', pkId, {
      studentId: child.id,
      classId: child.classId,
      date, pickupName, relation, pickupPhone, note, pinCode,
      status: 'waiting',
      requestedBy: store.profile.email,
      createdAt: Date.now()
    }, true);
    const tEmails = store.getTeacherEmailsForClass(child.classId);
    store.notify({
      category: 'pickup',
      title: en ? `🚗 Pickup Change: ${child.name}` : `🚗 လာကြိုသူ အပြောင်းအလဲ: ${child.name}`,
      body: `${date} · ${pickupName} (${relation || '-'}) • ${pickupPhone}${note ? ` · ${note}` : ''}`,
      targetRoles: ['teacher', 'owner'],
      targetEmails: tEmails,
      targetClassIds: [child.classId],
      targetStudentIds: [child.id],
      stepLabel: 'မိဘ → ဆရာမ → ကျောင်းပိုင်ရှင် (PIN)',
      targetTab: 'pickup',
      refId: pkId
    });
    store.logAudit('pickup_pin_created', `${child.name} -> ${pickupName}`);
    store.save();
    toast(en ? `🔐 PIN ${pinCode} created & teacher alerted!` : `🔐 PIN ${pinCode} ထုတ်ပြီး ဆရာမထံ ပို့ပြီးပါပြီ`);
  };

  el.querySelector('#pm-save').onclick = () => {
    const allergies = el.querySelector('#pm-allergy').value.trim();
    const bloodType = el.querySelector('#pm-blood').value.trim();
    const emergencyPhone = el.querySelector('#pm-phone').value.trim();
    const authorizedPickups = el.querySelector('#pm-auth').value.trim();
    store.put('students', child.id, { ...child, allergies, bloodType, emergencyPhone, authorizedPickups }, true);
    const tEmails = store.getTeacherEmailsForClass(child.classId);
    store.notify({
      category: 'urgent',
      title: en ? `🩺 Medical/Safety Update: ${child.name}` : `🩺 ကျန်းမာရေး/Allergy Update: ${child.name}`,
      body: `${clsObj?.name || ''} · Allergy: ${allergies || 'None'} · Blood: ${bloodType || '-'} · Tel: ${emergencyPhone || '-'}`,
      targetRoles: ['teacher', 'owner'],
      targetEmails: tEmails,
      targetClassIds: [child.classId],
      targetStudentIds: [child.id],
      stepLabel: 'မိဘ → ဆရာမ → ကျောင်းပိုင်ရှင်',
      targetTab: 'pickup',
      refId: child.id
    });
    store.logAudit('parent_medical_update', child.name);
    store.save();
    toast(en ? '✅ Safety profile updated!' : '✅ ကျန်းမာရေးအချက်အလက် သိမ်းဆည်းပြီးပါပြီ');
  };
}

// ---------- Parent 6: Private Chat with Homeroom Teacher ----------
function renderParentChat(el, { store, child, clsObj, lang, toast, navigate, openNotiCenter }) {
  const en = lang === 'en';
  const thread = store.state.messages
    .filter((m) => m.studentId === child.id)
    .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
  const hours = officeHoursForClass(store, child.classId);

  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>💬 ${escapeHtml(clsObj?.name || '')} — ${en ? 'Message Homeroom Teacher' : 'အတန်းပိုင်ဆရာမနှင့် သီးသန့်စာပို့'}</span>
        <span class="badge badge-ok">⏰ ${escapeHtml(hours)}</span>
      </div>
      <div class="note-box">
        ⏰ ${en
          ? `Teacher Office Hours: <strong>${escapeHtml(hours)}</strong>. Messages sent after hours will be answered the next school day.`
          : `ဆရာမ ဆက်သွယ်နိုင်ချိန်: <strong>${escapeHtml(hours)}</strong>။ ကျောင်းချိန်ပြင်ပ ပို့စာများကို နောက်တစ်နေ့ ကျောင်းဖွင့်ချိန်တွင် ပြန်ကြားပေးပါမည်။`}
      </div>
      <div class="chat-thread" id="pchat-box">
        ${thread.length === 0
          ? `<p style="font-size:12px; color:#64748b; text-align:center; padding:18px 0;">${en ? 'Start a private conversation with your child’s teacher.' : 'အတန်းပိုင်ဆရာမထံ သီးသန့်စာပို့နိုင်ပါသည်'}</p>`
          : thread.map((m) => {
            const isMe = sanitizeEmail(m.senderEmail) === sanitizeEmail(store.profile.email);
            return `
              <div class="chat-msg ${isMe ? 'me' : 'them'}">
                <div>${escapeHtml(m.text)}</div>
                <div class="chat-meta">${escapeHtml(m.senderName || m.senderRole)} · ${escapeHtml(formatTimestamp(m.ts))}</div>
              </div>
            `;
          }).join('')}
      </div>
      <div style="display:flex; gap:6px;">
        <input id="pchat-inp" type="text" placeholder="${en ? 'Write message to teacher...' : 'ဆရာမထံ စာရေးပို့ပါ...'}" style="flex:1; min-width:0; padding:9px 10px; border:1.5px solid #cbd5e1; border-radius:10px; font-family:inherit; font-size:13px;" />
        <button id="pchat-send" class="btn btn-primary">${escapeHtml(t('send', lang))}</button>
      </div>
    </div>
    ${renderMemberNotiCard(store, lang, toast, navigate, openNotiCenter)}
  `;

  const box = el.querySelector('#pchat-box');
  if (box) box.scrollTop = box.scrollHeight;
  bindMemberNotiCard(el, store, lang, toast, navigate, openNotiCenter);

  const sendMsg = () => {
    const inp = el.querySelector('#pchat-inp');
    const text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    const tEmails = store.getTeacherEmailsForClass(child.classId);
    store.put('messages', uid('msg'), {
      studentId: child.id,
      classId: child.classId,
      senderEmail: store.profile.email,
      senderName: store.profile.displayName || 'Parent',
      senderRole: 'parent',
      text,
      ts: Date.now()
    }, true);
    store.notify({
      category: 'chat',
      title: `💬 ${child.name} (${en ? 'Parent' : 'မိဘ'})`,
      body: text.slice(0, 120),
      targetRoles: tEmails.length ? ['teacher'] : ['teacher', 'owner'],
      targetEmails: tEmails,
      targetClassIds: [child.classId],
      targetStudentIds: [child.id],
      stepLabel: tEmails.length ? 'မိဘ → ဆရာမ' : 'မိဘ → ကျောင်းရုံးခန်း',
      targetTab: 'chat',
      refId: child.id
    });
    store.save();
  };
  el.querySelector('#pchat-send').onclick = sendMsg;
  el.querySelector('#pchat-inp').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendMsg(); } });
}

// ---------- Parent 7: Private School Fee View (Child Only!) ----------
function renderParentFees(el, { store, child, lang, toast }) {
  const en = lang === 'en';
  const myFees = store.state.fees.filter((f) => f.studentId === child.id);
  const totalDue = myFees.reduce((a, f) => a + Math.max(0, Number(f.amount || 0) - Number(f.paid || 0)), 0);

  el.innerHTML = `
    <div class="kpi-grid" style="margin-bottom:10px;">
      <div class="kpi-card"><div class="kpi-label">${en ? 'Child' : 'ကျောင်းသား'}</div><div class="kpi-val" style="font-size:15px;">${escapeHtml(child.name)}</div></div>
      <div class="kpi-card ${totalDue > 0 ? 'danger' : 'teal'}"><div class="kpi-label">${en ? 'Balance Due' : 'ပေးရန်ကျန်'}</div><div class="kpi-val" style="font-size:16px; color:${totalDue > 0 ? '#dc2626' : '#166534'};">${formatKs(totalDue)}</div></div>
    </div>

    <div class="card">
      <div class="card-title">💳 ${en ? 'School Fee History (Private)' : 'ကျောင်းလခ မှတ်တမ်း (မိသားစုသီးသန့်)'}</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Term</th><th>${en ? 'Type' : 'အမျိုးအစား'}</th><th class="num">${en ? 'Amount' : 'ကျသင့်'}</th><th class="num">${en ? 'Paid' : 'ပေးပြီး'}</th><th class="num">${en ? 'Balance' : 'ကျန်ငွေ'}</th><th>${en ? 'Due Date' : 'နောက်ဆုံးရက်'}</th></tr></thead>
          <tbody>
            ${myFees.length === 0 ? `<tr><td colspan="6" style="text-align:center; color:#64748b;">${en ? 'No fee records yet.' : 'ကျောင်းလခ မှတ်တမ်း မရှိသေးပါ'}</td></tr>` : ''}
            ${myFees.map((f) => {
              const bal = Math.max(0, Number(f.amount || 0) - Number(f.paid || 0));
              return `
                <tr>
                  <td><strong>${escapeHtml(f.term || '-')}</strong></td>
                  <td>${escapeHtml(f.feeType || '-')}</td>
                  <td class="num">${formatKs(f.amount)}</td>
                  <td class="num" style="color:#0f766e;">${formatKs(f.paid)}</td>
                  <td class="num" style="color:${bal > 0 ? '#dc2626' : '#166534'};"><strong>${formatKs(bal)}</strong></td>
                  <td>${escapeHtml(f.dueDate || '-')}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
    ${renderSchoolOfficeCardHTML({ schoolName: store.profile?.tenant?.schoolName || '', schoolPhone: store.profile?.tenant?.contactPhone || '', lang })}
  `;
  bindGuideEvents(el, toast, 'parent', lang);
}

// END OF src/portal.js
