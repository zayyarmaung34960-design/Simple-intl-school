import { t, getLang } from './i18n.js';
import {
  escapeHtml,
  getNotiPermissionStatus,
  initSchoolNotifications,
  loadNotiPrefs,
  saveNotiPrefs,
  triggerLocalTestNotification
} from './notifications.js';
import {
  renderOwnerRenewalCardHTML,
  bindGuideEvents
} from './guide.js';
import {
  formatKs,
  todayISO,
  addDaysISO,
  monthStartISO,
  uid,
  sanitizeEmail,
  parseEmails,
  daysBetweenInclusive,
  isTenantExpired,
  formatTimestamp,
  compressImageToDataUrl,
  exportSchoolExcel
} from './core.js';

// ============================================================================
// Simple Intl School v1.0 — School Owner Dashboard (src/owner.js)
//   - Executive KPI Dashboard, Chronic Absence Alerts & Today's Pickup Log
//   - Classes & Students CRUD (Allergies, Blood Type, Authorized Pickups)
//   - Teachers (Multi-class + Office Hours) & Parents Management + Deactivate
//   - Online Leave Queue (Approve/Reject + Auto-Excused Roll Call + Photo View)
//   - Attendance Supervision (Smart Roll Call + Urgent Unexcused Absent Alert)
//   - Calendar: Holidays / Exams / Activities / Urgent Notices + RSVP & Reads
//   - School Fees Ledger & Private Parent Payment Reminders
//   - Reports, Multi-Sheet Excel (.xlsx) Export & Audit Log
//   - School Profile Settings, Alert Preferences & Owner Renewal Card
// ============================================================================

const ui = {
  stuSearch: '',
  stuClass: 'ALL',
  staffSearch: '',
  leaveFilter: 'pending',   // 'pending' | 'escalated' | 'approved' | 'rejected' | 'all'
  leaveSearch: '',
  attClassId: '',
  attDate: todayISO(),
  evKindFilter: 'all',      // 'all' | 'activity' | 'holiday' | 'exam' | 'notice' | 'urgent'
  evDraftPhoto: '',
  feeFilter: 'all',         // 'all' | 'due' | 'paid'
  feeSearch: '',
  repStart: monthStartISO(),
  repEnd: todayISO()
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

function openImagePreviewModal(dataUrl, title = 'Attachment', lang = getLang()) {
  if (!dataUrl) return;
  const en = lang === 'en';
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-box wide" style="text-align:center;">
      <div class="card-title">
        <span>📎 ${escapeHtml(title)}</span>
        <button id="imgpv-close" class="btn btn-xs btn-outline">${escapeHtml(t('close', lang))}</button>
      </div>
      <img src="${escapeHtml(dataUrl)}" alt="${escapeHtml(title)}" style="max-width:100%; max-height:70dvh; border-radius:12px; border:1px solid #cbd5e1;" />
      <div style="margin-top:10px; font-size:11.5px; color:#64748b;">${en ? 'Compressed preview attachment' : 'ပူးတွဲပုံ အရည်အသွေးချုံ့ပြသမှု'}</div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#imgpv-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

function syncParentMemberDocs(store, studentId, nextEmails, prevEmails = []) {
  const cleanNext = new Set((nextEmails || []).map(sanitizeEmail).filter((e) => e.includes('@')));
  const cleanPrev = new Set((prevEmails || []).map(sanitizeEmail).filter((e) => e.includes('@')));

  // Add studentId to newly linked parent emails (never downgrade owner or teacher roles)
  cleanNext.forEach((em) => {
    const existing = store.state.members.find((m) => sanitizeEmail(m.email) === em);
    if (existing) {
      const ids = new Set(Array.isArray(existing.studentIds) ? existing.studentIds : []);
      if (!ids.has(studentId)) {
        ids.add(studentId);
        store.put('members', em, { ...existing, email: em, studentIds: Array.from(ids) }, true);
      }
    } else {
      store.put('members', em, {
        email: em,
        displayName: em.split('@')[0],
        role: 'parent',
        active: true,
        phone: '',
        classIds: [],
        studentIds: [studentId]
      }, true);
    }
  });

  // Remove studentId from unlinked parent emails
  cleanPrev.forEach((em) => {
    if (cleanNext.has(em)) return;
    const existing = store.state.members.find((m) => sanitizeEmail(m.email) === em);
    if (existing && Array.isArray(existing.studentIds) && existing.studentIds.includes(studentId)) {
      const nextIds = existing.studentIds.filter((id) => id !== studentId);
      store.put('members', em, { ...existing, studentIds: nextIds }, true);
    }
  });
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

// ============================================================================
// Main Entry Router for Owner Tabs
// ============================================================================
export function renderOwnerTab(el, ctx) {
  const { tab } = ctx;
  if (tab === 'dash') renderOwnerDashboard(el, ctx);
  else if (tab === 'students') renderOwnerStudents(el, ctx);
  else if (tab === 'staff') renderOwnerStaff(el, ctx);
  else if (tab === 'leaves') renderOwnerLeaves(el, ctx);
  else if (tab === 'att') renderOwnerAttendance(el, ctx);
  else if (tab === 'cal') renderOwnerCalendar(el, ctx);
  else if (tab === 'fees') renderOwnerFees(el, ctx);
  else if (tab === 'report') renderOwnerReports(el, ctx);
  else if (tab === 'settings') renderOwnerSettings(el, ctx);
  else renderOwnerDashboard(el, ctx);
}

// ============================================================================
// 1. Executive Dashboard (KPIs, Escalated Leaves, Chronic Absences, Pickups)
// ============================================================================
function renderOwnerDashboard(el, { store, lang, toast, navigate }) {
  const en = lang === 'en';
  const today = todayISO();
  const mStart = monthStartISO();

  const totalStudents = store.state.students.length;
  const totalClasses = store.state.classes.length;
  const todayAtt = store.state.attendance.filter((a) => a.date === today);
  const presentToday = todayAtt.filter((a) => a.status === 'present' || a.status === 'late').length;
  const excusedToday = todayAtt.filter((a) => a.status === 'excused').length;
  const absentToday = todayAtt.filter((a) => a.status === 'absent').length;
  const attRate = totalStudents > 0 && todayAtt.length > 0
    ? `${Math.round((presentToday / todayAtt.length) * 100)}%`
    : (en ? 'Pending' : 'မမှတ်ရသေး');

  const pendingLeaves = store.state.leaves.filter((l) => l.status === 'pending' || l.status === 'escalated');
  const escalatedLeaves = store.state.leaves.filter((l) => l.status === 'escalated');
  const todayPickups = store.state.pickups.filter((p) => p.date === today);
  const upcomingEvents = [...store.state.events]
    .filter((e) => (e.endDate || e.startDate) >= today)
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))
    .slice(0, 4);

  // Chronic absence alert: 3+ unexcused absences this month
  const absCountByStu = {};
  store.state.attendance
    .filter((a) => a.date >= mStart && a.date <= today && a.status === 'absent')
    .forEach((a) => { absCountByStu[a.studentId] = (absCountByStu[a.studentId] || 0) + 1; });
  const chronicAbsents = Object.entries(absCountByStu)
    .filter(([, cnt]) => cnt >= 3)
    .sort((a, b) => b[1] - a[1]);

  const totalFeeDue = store.state.fees.reduce((sum, f) => sum + Math.max(0, Number(f.amount || 0) - Number(f.paid || 0)), 0);
  const expDate = store.profile?.tenant?.expireDate || '-';
  const activeTeachers = store.state.members.filter((m) => m.role === 'teacher' && m.active !== false).length;

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">${en ? 'Today Attendance Rate' : 'ယနေ့ ကျောင်းတက်နှုန်း'}</div>
        <div class="kpi-val">${escapeHtml(attRate)}</div>
        <div style="font-size:10.5px; color:#64748b; margin-top:2px;">${en ? `P:${presentToday} · E:${excusedToday} · A:${absentToday}` : `တက် ${presentToday} · ခွင့် ${excusedToday} · ပျက် ${absentToday}`}</div>
      </div>
      <div class="kpi-card danger" style="cursor:pointer;" id="od-go-leaves">
        <div class="kpi-label">${en ? 'Pending / Escalated Leaves' : 'စစ်ဆေးရန်ကျန် ခွင့်စာ'}</div>
        <div class="kpi-val" style="color:${pendingLeaves.length > 0 ? '#dc2626' : '#0f2957'};">${pendingLeaves.length}</div>
        <div style="font-size:10.5px; color:#991b1b; margin-top:2px;">${escalatedLeaves.length > 0 ? (en ? `${escalatedLeaves.length} escalated` : `ပိုင်ရှင်ထံလွှဲ ${escalatedLeaves.length} စောင်`) : (en ? 'Tap to review' : 'နှိပ်၍ စစ်ဆေးရန်')}</div>
      </div>
      <div class="kpi-card teal" style="cursor:pointer;" id="od-go-stu">
        <div class="kpi-label">${en ? 'Students / Classes / Teachers' : 'ကျောင်းသား / အတန်း / ဆရာမ'}</div>
        <div class="kpi-val">${totalStudents}</div>
        <div style="font-size:10.5px; color:#64748b; margin-top:2px;">${totalClasses} ${en ? 'classes' : 'တန်း'} · ${activeTeachers} ${en ? 'teachers' : 'ဆရာမ'}</div>
      </div>
      <div class="kpi-card gold" style="cursor:pointer;" id="od-go-fees">
        <div class="kpi-label">${en ? 'Outstanding Fees' : 'ကျောင်းလခ ရရန်ကျန်'}</div>
        <div class="kpi-val" style="font-size:15px;">${formatKs(totalFeeDue)}</div>
        <div style="font-size:10.5px; color:#64748b; margin-top:2px;">${en ? 'Plan until' : 'သက်တမ်း'}: ${escapeHtml(expDate)}</div>
      </div>
    </div>

    <div class="grid-2">
      <div>
        <div class="card">
          <div class="card-title">
            <span>⚡ ${en ? 'Quick Actions' : 'အမြန်လုပ်ဆောင်ရန်'}</span>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            <button class="btn btn-sm btn-primary" id="od-act-new">🎉 ${en ? 'Post Activity / Notice' : 'Activity / ပွဲကြေညာ'}</button>
            <button class="btn btn-sm btn-purple" id="od-hol-new">🏖️ ${en ? 'Add Holiday' : 'ကျောင်းပိတ်ရက်ထည့်'}</button>
            <button class="btn btn-sm btn-teal" id="od-att-open">✅ ${en ? 'Check Attendance' : 'ကျောင်းတက်စစ်'}</button>
            <button class="btn btn-sm btn-gold" id="od-rep-open">📊 ${en ? 'Excel Report' : 'Report & Excel'}</button>
            <button class="btn btn-sm btn-outline" id="od-pickups-btn">🚗 ${en ? `Today Pickups (${todayPickups.length})` : `ယနေ့ လာကြိုသူ (${todayPickups.length})`}</button>
          </div>
        </div>

        <div class="card">
          <div class="card-title">
            <span>📝 ${en ? 'Leaves Needing Review' : 'စစ်ဆေးရန် ကျန်သော ခွင့်တိုင်စာများ'}</span>
            <button class="btn btn-xs btn-outline" id="od-all-leaves">${en ? 'View All' : 'အားလုံးကြည့်'}</button>
          </div>
          ${pendingLeaves.length === 0
            ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'All leave requests are reviewed!' : 'စစ်ဆေးရန်ကျန် ခွင့်စာ မရှိပါ ✅'}</p>`
            : pendingLeaves.slice(0, 5).map((l) => {
              const stu = store.getStudentById(l.studentId);
              return `
                <div class="roll-row">
                  <div style="min-width:0; flex:1;">
                    <strong>${escapeHtml(stu?.name || l.studentId)}</strong>
                    <span class="badge ${l.status === 'escalated' ? 'badge-expired' : 'badge-pending'}" style="margin-left:4px;">${l.status === 'escalated' ? (en ? 'ESCALATED' : 'ပိုင်ရှင်ထံလွှဲ') : escapeHtml(t('pending', lang))}</span>
                    <div style="font-size:11.5px; color:#64748b;">${escapeHtml(store.getClassName(l.classId))} · ${escapeHtml(l.startDate)}${l.endDate && l.endDate !== l.startDate ? ` ~ ${escapeHtml(l.endDate)}` : ''} · ${escapeHtml(labelLeaveType(l.type, en))}</div>
                  </div>
                  <div style="display:flex; gap:4px;">
                    <button class="btn btn-xs btn-teal" data-od-app="${escapeHtml(l.id)}">✓</button>
                    <button class="btn btn-xs btn-danger" data-od-rej="${escapeHtml(l.id)}">✕</button>
                  </div>
                </div>
              `;
            }).join('')}
        </div>

        ${chronicAbsents.length > 0 ? `
          <div class="card" style="border-left:5px solid #dc2626; background:#fff6f6;">
            <div class="card-title" style="color:#991b1b;">⚠️ ${en ? 'Chronic Absence Alert (3+ this month)' : 'ယခုလ ခွင့်မဲ့ပျက်ကွက် များသူများ (၃ ရက်+)'}</div>
            ${chronicAbsents.map(([sid, cnt]) => {
              const stu = store.getStudentById(sid);
              return `<div style="font-size:12.5px; padding:4px 0;"><strong>${escapeHtml(stu?.name || sid)}</strong> (${escapeHtml(store.getClassName(stu?.classId || ''))}) — <span class="badge badge-absent">${cnt} ${en ? 'days absent' : 'ရက်ပျက်'}</span></div>`;
            }).join('')}
          </div>
        ` : ''}
      </div>

      <div>
        <div class="card">
          <div class="card-title">
            <span>📅 ${en ? 'Upcoming Activities & Holidays' : 'လာမည့် Activity နှင့် ကျောင်းပိတ်ရက်များ'}</span>
            <button class="btn btn-xs btn-outline" id="od-all-cal">${en ? 'Calendar' : 'အားလုံး'}</button>
          </div>
          ${upcomingEvents.length === 0
            ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No upcoming events scheduled.' : 'လာမည့် ပွဲ/ပိတ်ရက် မရှိသေးပါ'}</p>`
            : upcomingEvents.map((ev) => {
              const rsvps = Object.values(ev.rsvps || {});
              const going = rsvps.filter((v) => v === 'going').length;
              const reads = Object.keys(ev.reads || {}).length;
              return `
                <div class="event-card ${escapeHtml(ev.kind)}">
                  <div class="event-head">
                    <div class="event-title">${escapeHtml(ev.title)}</div>
                    <span class="badge ${ev.kind === 'holiday' ? 'badge-holiday' : ev.kind === 'urgent' ? 'badge-absent' : ev.kind === 'exam' ? 'badge-exam' : 'badge-activity'}">${labelEventKind(ev.kind, en)}</span>
                  </div>
                  <div class="event-meta">📅 ${escapeHtml(ev.startDate)}${ev.endDate && ev.endDate !== ev.startDate ? ` ~ ${escapeHtml(ev.endDate)}` : ''} · 🏫 ${escapeHtml(store.getClassName(ev.scope))}</div>
                  <div style="font-size:11.5px; color:#475569;">${en ? `Read: ${reads}` : `ဖတ်ပြီး: ${reads} ဦး`}${ev.rsvpRequired ? ` · ${en ? `Going: ${going}` : `တက်မည်: ${going} ဦး`}` : ''}</div>
                </div>
              `;
            }).join('')}
        </div>

        <div class="card">
          <div class="card-title"><span>📒 ${en ? "Today's Class Diaries" : 'ယနေ့ အတန်းတွင်း Diary / အိမ်စာ'}</span></div>
          ${(() => {
            const td = store.state.diary.filter((d) => d.date === today).slice(0, 4);
            if (td.length === 0) return `<p style="font-size:12.5px; color:#64748b;">${en ? 'No diary posts yet today.' : 'ယနေ့ Diary/အိမ်စာ မတင်ရသေးပါ'}</p>`;
            return td.map((d) => `
              <div style="padding:6px 0; border-bottom:1px dashed #e2e8f0; font-size:12px;">
                <strong>${escapeHtml(store.getClassName(d.classId))}</strong> ${d.studentId ? `· ${escapeHtml(store.getStudentById(d.studentId)?.name || '')}` : ''}
                <span class="badge badge-activity" style="margin-left:4px;">${d.kind === 'homework' ? (en ? 'Homework' : 'အိမ်စာ') : 'Diary'}</span>
                <div style="color:#334155; margin-top:2px;">${escapeHtml(String(d.note || '').slice(0, 90))}</div>
              </div>
            `).join('');
          })()}
        </div>
      </div>
    </div>
  `;

  el.querySelector('#od-go-leaves').onclick = () => { ui.leaveFilter = 'pending'; navigate('leaves'); };
  el.querySelector('#od-all-leaves').onclick = () => { ui.leaveFilter = 'all'; navigate('leaves'); };
  el.querySelector('#od-go-stu').onclick = () => navigate('students');
  el.querySelector('#od-go-fees').onclick = () => navigate('fees');
  el.querySelector('#od-act-new').onclick = () => { ui.evKindFilter = 'all'; navigate('cal'); };
  el.querySelector('#od-hol-new').onclick = () => { ui.evKindFilter = 'holiday'; navigate('cal'); };
  el.querySelector('#od-att-open').onclick = () => navigate('att');
  el.querySelector('#od-rep-open').onclick = () => navigate('report');
  el.querySelector('#od-all-cal').onclick = () => navigate('cal');

  el.querySelector('#od-pickups-btn').onclick = () => {
    const modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.innerHTML = `
      <div class="modal-box wide">
        <div class="card-title">
          <span>🚗 ${en ? `Pickup Changes Today (${today})` : `ယနေ့ လာကြိုသူ အပြောင်းအလဲများ (${today})`}</span>
          <button id="pkv-close" class="btn btn-xs btn-outline">${escapeHtml(t('close', lang))}</button>
        </div>
        ${todayPickups.length === 0
          ? `<p style="font-size:13px; color:#64748b; padding:12px 0;">${en ? 'No pickup change alerts today.' : 'ယနေ့ အခြားလာကြိုသူ အသိပေးချက် မရှိပါ'}</p>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>${en ? 'Student' : 'ကျောင်းသား'}</th><th>${en ? 'Class' : 'အတန်း'}</th><th>${en ? 'Pickup Person' : 'လာကြိုမည့်သူ'}</th><th>${en ? 'Phone' : 'ဖုန်း'}</th><th>PIN</th><th>${en ? 'Status' : 'အခြေအနေ'}</th></tr></thead>
              <tbody>${todayPickups.map((p) => `
                <tr>
                  <td><strong>${escapeHtml(store.getStudentById(p.studentId)?.name || p.studentId)}</strong></td>
                  <td>${escapeHtml(store.getClassName(p.classId))}</td>
                  <td>${escapeHtml(p.pickupName)} (${escapeHtml(p.relation || '-')})</td>
                  <td>${escapeHtml(p.pickupPhone || '-')}</td>
                  <td><strong style="font-family:monospace;">${escapeHtml(p.pinCode || '-')}</strong></td>
                  <td><span class="badge ${p.status === 'handed_over' ? 'badge-ok' : 'badge-pending'}">${p.status === 'handed_over' ? (en ? 'Handed Over' : 'လွှဲပြီး') : (en ? 'Waiting' : 'စောင့်ဆိုင်း')}</span></td>
                </tr>`).join('')}
              </tbody>
            </table></div>`}
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#pkv-close').onclick = () => modal.remove();
    modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
  };

  el.querySelectorAll('[data-od-app]').forEach((btn) => {
    btn.onclick = () => quickDecision(store, btn.dataset.odApp, 'approved', lang, toast);
  });
  el.querySelectorAll('[data-od-rej]').forEach((btn) => {
    btn.onclick = () => quickDecision(store, btn.dataset.odRej, 'rejected', lang, toast);
  });
}

function quickDecision(store, leaveId, nextStatus, lang, toast) {
  const en = lang === 'en';
  const l = store.state.leaves.find((x) => x.id === leaveId);
  if (!l) return;
  const note = prompt(en ? 'Short note to parent (optional):' : 'မိဘထံ မှတ်ချက်တို (မထည့်လည်းရပါ):', nextStatus === 'approved' ? (en ? 'Approved by Principal' : 'ကျောင်းပိုင်ရှင် ခွင့်ပြုပြီးပါပြီ') : '');
  if (note === null) return;
  const updated = { ...l, status: nextStatus, reviewedBy: store.profile.email, reviewedAt: Date.now(), reviewNote: String(note || '').trim() };
  store.put('leaves', l.id, updated, true);
  if (nextStatus === 'approved') markApprovedLeaveAttendance(store, updated);
  const stu = store.getStudentById(l.studentId);
  const pEmails = store.getParentEmailsForStudent(l.studentId);
  const tEmails = store.getTeacherEmailsForClass(l.classId);
  store.notify({
    category: 'leave',
    title: nextStatus === 'approved'
      ? (en ? `Leave Approved: ${stu?.name || ''}` : `ခွင့်ပြုပြီး: ${stu?.name || ''}`)
      : (en ? `Leave Rejected: ${stu?.name || ''}` : `ခွင့်ငြင်းပယ်: ${stu?.name || ''}`),
    body: `${l.startDate}${l.endDate && l.endDate !== l.startDate ? ` ~ ${l.endDate}` : ''}${updated.reviewNote ? ` • ${updated.reviewNote}` : ''}`,
    targetRoles: ['parent', 'teacher'],
    targetEmails: Array.from(new Set([...pEmails, ...tEmails])),
    targetClassIds: [l.classId],
    targetStudentIds: [l.studentId],
    stepLabel: 'Owner → ဆရာမ → မိဘ',
    targetTab: 'leaves',
    refId: l.id
  });
  store.logAudit(`leave_${nextStatus}`, `${stu?.name || l.studentId} (${l.startDate})`);
  store.save();
  toast(nextStatus === 'approved' ? (en ? '✅ Approved & attendance marked excused' : '✅ ခွင့်ပြုပြီး Attendance တွင် Excused မှတ်ပြီးပါပြီ') : (en ? 'Rejected & parent notified' : 'ငြင်းပယ်ပြီး မိဘထံ အကြောင်းကြားပြီးပါပြီ'));
}

// ============================================================================
// 2. Classes & Students Management (Allergy, Blood Type, Parent Link, Pickups)
// ============================================================================
function renderOwnerStudents(el, { store, lang, toast }) {
  const en = lang === 'en';
  const classes = store.state.classes;
  const students = store.state.students;
  const teachers = store.state.members.filter((m) => m.role === 'teacher' && m.active !== false);

  el.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-title">🏫 ${en ? `Classes / Rooms (${classes.length})` : `အတန်းခွဲများ (${classes.length})`}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Class Name *' : 'အတန်းအမည် *'}</label><input id="oc-name" placeholder="Nursery / KG-B / Year 2-A" /></div>
          <div class="field"><label>${en ? 'Level' : 'အဆင့်'}</label><input id="oc-level" placeholder="Kindergarten / Primary" /></div>
          <div class="field"><label>${en ? 'Room No.' : 'အခန်းနံပါတ်'}</label><input id="oc-room" placeholder="Room 102" /></div>
          <div class="field"><label>${en ? 'Office Hours' : 'ဆရာမ ဆက်သွယ်ချိန်'}</label><input id="oc-hours" value="08:00 AM - 04:00 PM" /></div>
          <div class="field full">
            <label>${en ? 'Homeroom Teacher Gmail (optional)' : 'အတန်းပိုင်ဆရာမ Gmail (ရှိလျှင်)'}</label>
            <input id="oc-teacher" list="oc-tlist" type="email" placeholder="teacher@gmail.com" />
            <datalist id="oc-tlist">${teachers.map((tr) => `<option value="${escapeHtml(tr.email)}">${escapeHtml(tr.displayName || '')}</option>`).join('')}</datalist>
          </div>
        </div>
        <button id="oc-add" class="btn btn-primary btn-sm">➕ ${en ? 'Add Class' : 'အတန်းအသစ်ထည့်မည်'}</button>

        <div class="table-wrap" style="margin-top:11px;">
          <table>
            <thead><tr><th>${en ? 'Class' : 'အတန်း'}</th><th>${en ? 'Teacher' : 'ဆရာမ'}</th><th>${en ? 'Students' : 'ဦးရေ'}</th><th>${en ? 'Actions' : 'စီမံရန်'}</th></tr></thead>
            <tbody>
              ${classes.length === 0 ? `<tr><td colspan="4" style="text-align:center; color:#64748b;">${en ? 'No classes yet' : 'အတန်း မရှိသေးပါ'}</td></tr>` : ''}
              ${classes.map((c) => {
                const cnt = students.filter((s) => s.classId === c.id).length;
                return `
                  <tr>
                    <td><strong>${escapeHtml(c.name)}</strong><div style="font-size:10.5px; color:#64748b;">${escapeHtml(c.level || '')} ${c.room ? `· ${escapeHtml(c.room)}` : ''}</div></td>
                    <td style="font-size:11px;">${escapeHtml(c.teacherEmail || '-')}</td>
                    <td><strong>${cnt}</strong></td>
                    <td style="display:flex; gap:4px;">
                      <button class="btn btn-xs btn-outline" data-cls-edit="${escapeHtml(c.id)}">✏️</button>
                      <button class="btn btn-xs btn-danger" data-cls-del="${escapeHtml(c.id)}">🗑️</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-title">🎒 ${en ? 'Add New Student' : 'ကျောင်းသားအသစ် ထည့်သွင်းရန်'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Student Name *' : 'ကျောင်းသားအမည် *'}</label><input id="os-name" placeholder="Mg Htet Aung" /></div>
          <div class="field"><label>${en ? 'Student ID / Code' : 'ကျောင်းသားကုဒ်'}</label><input id="os-code" placeholder="SIS-003" /></div>
          <div class="field">
            <label>${en ? 'Class *' : 'အတန်း *'}</label>
            <select id="os-class">${classes.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}</select>
          </div>
          <div class="field"><label>${en ? 'Date of Birth' : 'မွေးနေ့'}</label><input id="os-dob" type="date" /></div>
          <div class="field full"><label>${en ? 'Parent Gmail(s) — comma separated' : 'မိဘ Gmail များ (ဖေဖေ/မေမေ ကော်မာခံထည့်ပါ)'}</label><input id="os-parents" placeholder="mother@gmail.com, father@gmail.com" /></div>
          <div class="field"><label>${en ? 'Allergies / Medical Alert' : 'ဓာတ်မတည့်မှု / ဆေးမှတ်ချက်'}</label><input id="os-allergy" placeholder="Peanut / Egg / Asthma" /></div>
          <div class="field"><label>${en ? 'Blood Type' : 'သွေးအမျိုးအစား'}</label><input id="os-blood" placeholder="O+ / A+ / B+ / AB+" /></div>
          <div class="field"><label>${en ? 'Emergency Phone' : 'အရေးပေါ်ဖုန်းနံပါတ်'}</label><input id="os-phone" placeholder="09-xxxxxxxxx" /></div>
          <div class="field"><label>${en ? 'Authorized Pickups' : 'ပုံမှန်လာကြိုခွင့်ရှိသူ'}</label><input id="os-pickup" placeholder="U Ba (Father) • 09-xxxx" /></div>
        </div>
        <button id="os-add" class="btn btn-teal btn-sm">➕ ${en ? 'Save Student & Link Parent' : 'ကျောင်းသားသိမ်း & မိဘGmailချိတ်မည်'}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>📋 ${en ? `All Students (${students.length})` : `ကျောင်းသားစာရင်း (${students.length} ဦး)`}</span>
        <select id="stu-cls-filter" style="padding:5px 8px; border-radius:8px; border:1.5px solid #cbd5e1; font-size:12px;">
          <option value="ALL">${en ? 'All Classes' : 'အတန်းအားလုံး'}</option>
          ${classes.map((c) => `<option value="${escapeHtml(c.id)}" ${ui.stuClass === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="field" style="margin-bottom:8px;">
        <input id="stu-search-inp" type="text" placeholder="🔍 ${escapeHtml(t('search', lang))} (Name / Code / Parent Gmail / Allergy)..." value="${escapeHtml(ui.stuSearch)}" />
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Code' : 'ကုဒ်'}</th><th>${en ? 'Name' : 'အမည်'}</th><th>${en ? 'Class' : 'အတန်း'}</th><th>${en ? 'Parent Gmail(s)' : 'မိဘ Gmail'}</th><th>${en ? 'Medical / Allergy' : 'Allergy / သွေး'}</th><th>${en ? 'Emergency' : 'အရေးပေါ်ဖုန်း'}</th><th>${en ? 'Actions' : 'စီမံရန်'}</th></tr></thead>
          <tbody id="owner-stu-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  function drawStudentRows() {
    const tb = el.querySelector('#owner-stu-tbody');
    if (!tb) return;
    const q = ui.stuSearch.trim().toLowerCase();
    const list = store.state.students.filter((s) => {
      if (ui.stuClass !== 'ALL' && s.classId !== ui.stuClass) return false;
      if (!q) return true;
      return `${s.studentCode || ''} ${s.name} ${(s.parentEmails || []).join(' ')} ${s.allergies || ''} ${s.emergencyPhone || ''}`.toLowerCase().includes(q);
    });
    tb.innerHTML = list.length === 0
      ? `<tr><td colspan="7" style="text-align:center; color:#64748b;">${en ? 'No students found' : 'ကျောင်းသား မတွေ့ပါ'}</td></tr>`
      : list.map((s) => `
        <tr>
          <td><code>${escapeHtml(s.studentCode || '-')}</code></td>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td>${escapeHtml(store.getClassName(s.classId))}</td>
          <td style="font-size:11px;">${escapeHtml((s.parentEmails || []).join(', ') || '-')}</td>
          <td>${s.allergies ? `<span class="badge badge-allergy">⚠️ ${escapeHtml(s.allergies)}</span> ` : ''}${s.bloodType ? `<span class="badge badge-activity">${escapeHtml(s.bloodType)}</span>` : (!s.allergies ? '-' : '')}</td>
          <td style="font-size:11px;">${escapeHtml(s.emergencyPhone || '-')}</td>
          <td style="display:flex; gap:4px;">
            <button class="btn btn-xs btn-outline" data-stu-edit="${escapeHtml(s.id)}">✏️</button>
            <button class="btn btn-xs btn-danger" data-stu-del="${escapeHtml(s.id)}">🗑️</button>
          </td>
        </tr>
      `).join('');

    tb.querySelectorAll('[data-stu-edit]').forEach((btn) => {
      btn.onclick = () => {
        const s = store.getStudentById(btn.dataset.stuEdit);
        if (s) openEditStudentModal(s, store, lang, toast);
      };
    });
    tb.querySelectorAll('[data-stu-del]').forEach((btn) => {
      btn.onclick = () => {
        const s = store.getStudentById(btn.dataset.stuDel);
        if (!s) return;
        if (!confirm(en ? `Delete student "${s.name}"?` : `"${s.name}" ကျောင်းသားစာရင်းကို ဖျက်မည်လား?`)) return;
        syncParentMemberDocs(store, s.id, [], s.parentEmails || []);
        store.remove('students', s.id, true);
        store.logAudit('student_deleted', s.name);
        store.save();
        toast(en ? 'Student removed' : 'ကျောင်းသားစာရင်း ဖျက်ပြီးပါပြီ');
      };
    });
  }

  el.querySelector('#oc-add').onclick = () => {
    const name = el.querySelector('#oc-name').value.trim();
    if (!name) return toast(en ? 'Enter class name' : 'အတန်းအမည် ထည့်ပါ');
    const teacherEmail = sanitizeEmail(el.querySelector('#oc-teacher').value);
    const id = uid('cls');
    store.put('classes', id, {
      name,
      level: el.querySelector('#oc-level').value.trim(),
      room: el.querySelector('#oc-room').value.trim(),
      officeHours: el.querySelector('#oc-hours').value.trim() || '08:00 AM - 04:00 PM',
      teacherEmail
    }, true);
    if (teacherEmail && teacherEmail.includes('@')) {
      const existing = store.state.members.find((m) => sanitizeEmail(m.email) === teacherEmail);
      const clsSet = new Set(Array.isArray(existing?.classIds) ? existing.classIds : []);
      clsSet.add(id);
      store.put('members', teacherEmail, {
        ...(existing || {}),
        email: teacherEmail,
        displayName: existing?.displayName || teacherEmail.split('@')[0],
        role: existing?.role === 'owner' ? 'owner' : 'teacher',
        active: true,
        officeHours: el.querySelector('#oc-hours').value.trim() || '08:00 AM - 04:00 PM',
        classIds: Array.from(clsSet),
        studentIds: existing?.studentIds || []
      }, true);
    }
    store.logAudit('class_created', name);
    store.save();
    toast(en ? `✅ Class "${name}" added` : `✅ အတန်း "${name}" ထည့်ပြီးပါပြီ`);
  };

  el.querySelectorAll('[data-cls-edit]').forEach((btn) => {
    btn.onclick = () => {
      const c = store.getClassById(btn.dataset.clsEdit);
      if (c) openEditClassModal(c, store, lang, toast);
    };
  });
  el.querySelectorAll('[data-cls-del]').forEach((btn) => {
    btn.onclick = () => {
      const c = store.getClassById(btn.dataset.clsDel);
      if (!c) return;
      if (!confirm(en ? `Delete class "${c.name}"?` : `"${c.name}" အတန်းကို ဖျက်မည်လား?`)) return;
      store.remove('classes', c.id, true);
      store.logAudit('class_deleted', c.name);
      store.save();
      toast(en ? 'Class deleted' : 'အတန်း ဖျက်ပြီးပါပြီ');
    };
  });

  el.querySelector('#os-add').onclick = () => {
    const name = el.querySelector('#os-name').value.trim();
    const classId = el.querySelector('#os-class').value;
    if (!name || !classId) return toast(en ? 'Enter student name and class' : 'ကျောင်းသားအမည်နှင့် အတန်း ရွေးပါ');
    const id = uid('stu');
    const parentEmails = parseEmails(el.querySelector('#os-parents').value);
    store.put('students', id, {
      studentCode: el.querySelector('#os-code').value.trim() || `SIS-${String(store.state.students.length + 1).padStart(3, '0')}`,
      name,
      classId,
      dob: el.querySelector('#os-dob').value || '',
      parentEmails,
      allergies: el.querySelector('#os-allergy').value.trim(),
      bloodType: el.querySelector('#os-blood').value.trim(),
      emergencyPhone: el.querySelector('#os-phone').value.trim(),
      authorizedPickups: el.querySelector('#os-pickup').value.trim()
    }, true);
    if (parentEmails.length > 0) syncParentMemberDocs(store, id, parentEmails, []);
    store.logAudit('student_created', `${name} (${store.getClassName(classId)})`);
    store.save();
    toast(en ? `✅ Student "${name}" saved` : `✅ "${name}" သိမ်းပြီး မိဘGmailချိတ်ပြီးပါပြီ`);
  };

  el.querySelector('#stu-cls-filter').onchange = (e) => { ui.stuClass = e.target.value; drawStudentRows(); };
  el.querySelector('#stu-search-inp').addEventListener('input', (e) => { ui.stuSearch = e.target.value; drawStudentRows(); });
  drawStudentRows();
}

function openEditClassModal(c, store, lang, toast) {
  const en = lang === 'en';
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-box">
      <div class="card-title"><span>✏️ ${en ? 'Edit Class' : 'အတန်း ပြင်ဆင်ရန်'}</span><button id="ec-close" class="btn btn-xs btn-outline">${escapeHtml(t('close', lang))}</button></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>${en ? 'Class Name' : 'အတန်းအမည်'}</label><input id="ec-name" value="${escapeHtml(c.name)}" /></div>
        <div class="field"><label>${en ? 'Level' : 'အဆင့်'}</label><input id="ec-level" value="${escapeHtml(c.level || '')}" /></div>
        <div class="field"><label>${en ? 'Room' : 'အခန်း'}</label><input id="ec-room" value="${escapeHtml(c.room || '')}" /></div>
        <div class="field"><label>${en ? 'Office Hours' : 'ဆက်သွယ်ချိန်'}</label><input id="ec-hours" value="${escapeHtml(c.officeHours || '')}" /></div>
        <div class="field full"><label>${en ? 'Homeroom Teacher Gmail' : 'အတန်းပိုင်ဆရာမ Gmail'}</label><input id="ec-teacher" type="email" value="${escapeHtml(c.teacherEmail || '')}" /></div>
      </div>
      <button id="ec-save" class="btn btn-primary btn-block">${escapeHtml(t('save', lang))}</button>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#ec-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
  modal.querySelector('#ec-save').onclick = () => {
    const teacherEmail = sanitizeEmail(modal.querySelector('#ec-teacher').value);
    store.put('classes', c.id, {
      ...c,
      name: modal.querySelector('#ec-name').value.trim() || c.name,
      level: modal.querySelector('#ec-level').value.trim(),
      room: modal.querySelector('#ec-room').value.trim(),
      officeHours: modal.querySelector('#ec-hours').value.trim(),
      teacherEmail
    }, true);
    if (teacherEmail && teacherEmail.includes('@')) {
      const existing = store.state.members.find((m) => sanitizeEmail(m.email) === teacherEmail);
      const clsSet = new Set(Array.isArray(existing?.classIds) ? existing.classIds : []);
      clsSet.add(c.id);
      store.put('members', teacherEmail, {
        ...(existing || {}),
        email: teacherEmail,
        displayName: existing?.displayName || teacherEmail.split('@')[0],
        role: existing?.role === 'owner' ? 'owner' : 'teacher',
        active: true,
        officeHours: modal.querySelector('#ec-hours').value.trim(),
        classIds: Array.from(clsSet),
        studentIds: existing?.studentIds || []
      }, true);
    }
    store.logAudit('class_updated', modal.querySelector('#ec-name').value.trim() || c.name);
    store.save();
    modal.remove();
    toast(en ? 'Class updated' : 'အတန်း ပြင်ဆင်ပြီးပါပြီ');
  };
}

function openEditStudentModal(s, store, lang, toast) {
  const en = lang === 'en';
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-box">
      <div class="card-title"><span>✏️ ${en ? 'Edit Student' : 'ကျောင်းသား ပြင်ဆင်ရန်'}</span><button id="es-close" class="btn btn-xs btn-outline">${escapeHtml(t('close', lang))}</button></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>${en ? 'Name' : 'အမည်'}</label><input id="es-name" value="${escapeHtml(s.name)}" /></div>
        <div class="field"><label>${en ? 'Student Code' : 'ကုဒ်'}</label><input id="es-code" value="${escapeHtml(s.studentCode || '')}" /></div>
        <div class="field"><label>${en ? 'Class' : 'အတန်း'}</label><select id="es-class">${store.state.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === s.classId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label>${en ? 'DOB' : 'မွေးနေ့'}</label><input id="es-dob" type="date" value="${escapeHtml(s.dob || '')}" /></div>
        <div class="field full"><label>${en ? 'Parent Gmail(s)' : 'မိဘ Gmail များ'}</label><input id="es-parents" value="${escapeHtml((s.parentEmails || []).join(', '))}" /></div>
        <div class="field"><label>${en ? 'Allergies' : 'Allergy'}</label><input id="es-allergy" value="${escapeHtml(s.allergies || '')}" /></div>
        <div class="field"><label>${en ? 'Blood Type' : 'သွေးအမျိုးအစား'}</label><input id="es-blood" value="${escapeHtml(s.bloodType || '')}" /></div>
        <div class="field"><label>${en ? 'Emergency Phone' : 'အရေးပေါ်ဖုန်း'}</label><input id="es-phone" value="${escapeHtml(s.emergencyPhone || '')}" /></div>
        <div class="field"><label>${en ? 'Authorized Pickups' : 'လာကြိုခွင့်ရှိသူ'}</label><input id="es-pickup" value="${escapeHtml(s.authorizedPickups || '')}" /></div>
      </div>
      <button id="es-save" class="btn btn-primary btn-block">${escapeHtml(t('save', lang))}</button>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#es-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
  modal.querySelector('#es-save').onclick = () => {
    const parentEmails = parseEmails(modal.querySelector('#es-parents').value);
    store.put('students', s.id, {
      ...s,
      name: modal.querySelector('#es-name').value.trim() || s.name,
      studentCode: modal.querySelector('#es-code').value.trim(),
      classId: modal.querySelector('#es-class').value,
      dob: modal.querySelector('#es-dob').value || '',
      parentEmails,
      allergies: modal.querySelector('#es-allergy').value.trim(),
      bloodType: modal.querySelector('#es-blood').value.trim(),
      emergencyPhone: modal.querySelector('#es-phone').value.trim(),
      authorizedPickups: modal.querySelector('#es-pickup').value.trim()
    }, true);
    syncParentMemberDocs(store, s.id, parentEmails, s.parentEmails || []);
    store.logAudit('student_updated', modal.querySelector('#es-name').value.trim() || s.name);
    store.save();
    modal.remove();
    toast(en ? 'Student updated' : 'ကျောင်းသားအချက်အလက် ပြင်ဆင်ပြီးပါပြီ');
  };
}

// ============================================================================
// 3. Teachers & Parents Account Management (Owner manages EVERYTHING under school)
// ============================================================================
function renderOwnerStaff(el, { store, lang, toast }) {
  const en = lang === 'en';
  const classes = store.state.classes;
  const students = store.state.students;
  const members = store.state.members.filter((m) => m.role !== 'owner' && m.role !== 'founder');

  el.innerHTML = `
    <div class="note-box">
      ℹ️ ${en
        ? 'Add Teacher & Parent Gmail accounts here. Once added, they simply sign in with Google and immediately enter their assigned dashboard — no Founder approval needed!'
        : 'Founder သည် ကျောင်းပိုင်ရှင်အကောင့် တစ်ခုတည်းကိုသာ သက်တမ်းတိုးပေးရန် လိုအပ်ပါသည်။ ဤနေရာမှ ဆရာမနှင့် မိဘ Gmail များကို ကျောင်းပိုင်ရှင်ကိုယ်တိုင် အလွယ်တကူ တိုး/ပြင်/ယာယီပိတ် (Deactivate) လုပ်ပေးနိုင်ပါသည်။'}
    </div>
    <div class="grid-2">
      <div class="card">
        <div class="card-title">👩‍🏫 ${en ? 'Add / Update Teacher Account' : 'ဆရာမအကောင့် ထည့်သွင်း / တာဝန်ချရန်'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Teacher Gmail *' : 'ဆရာမ Gmail *'}</label><input id="st-t-email" type="email" placeholder="ms.thida@gmail.com" /></div>
          <div class="field"><label>${en ? 'Full Name *' : 'အမည် *'}</label><input id="st-t-name" placeholder="Ms. Thida" /></div>
          <div class="field"><label>${en ? 'Phone' : 'ဖုန်းနံပါတ်'}</label><input id="st-t-phone" placeholder="09-xxxxxxxxx" /></div>
          <div class="field"><label>${en ? 'Office Hours' : 'ဆက်သွယ်နိုင်ချိန်'}</label><input id="st-t-hours" value="08:00 AM - 04:30 PM" /></div>
        </div>
        <div class="field" style="margin-bottom:9px;">
          <label>${en ? 'Assign Class(es)' : 'တာဝန်ကျ အတန်း(များ) ရွေးပါ'}</label>
          <div style="display:flex; flex-wrap:wrap; gap:6px; padding:6px 0;">
            ${classes.length === 0 ? `<span style="font-size:12px; color:#64748b;">${en ? 'Create classes first' : 'အတန်းများ အရင်ဖန်တီးပါ'}</span>` : classes.map((c) => `
              <label style="display:inline-flex; align-items:center; gap:5px; padding:4px 9px; border-radius:8px; border:1px solid #cbd5e1; background:#f8fafc; font-size:12px; cursor:pointer;">
                <input type="checkbox" class="st-t-cls" value="${escapeHtml(c.id)}" style="width:auto;" /> ${escapeHtml(c.name)}
              </label>
            `).join('')}
          </div>
        </div>
        <button id="st-t-save" class="btn btn-primary btn-sm">✅ ${en ? 'Save Teacher Account' : 'ဆရာမအကောင့် သိမ်းမည်'}</button>
      </div>

      <div class="card">
        <div class="card-title">👨‍👩‍👧 ${en ? 'Add / Link Parent Account' : 'မိဘအကောင့် ထည့်သွင်း / ကလေးချိတ်ရန်'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Parent Gmail *' : 'မိဘ Gmail *'}</label><input id="st-p-email" type="email" placeholder="parent@gmail.com" /></div>
          <div class="field"><label>${en ? 'Parent Name' : 'မိဘအမည်'}</label><input id="st-p-name" placeholder="Daw Aye Aye" /></div>
          <div class="field full"><label>${en ? 'Phone' : 'ဖုန်းနံပါတ်'}</label><input id="st-p-phone" placeholder="09-xxxxxxxxx" /></div>
        </div>
        <div class="field" style="margin-bottom:9px;">
          <label>${en ? 'Link Child(ren) — supports siblings!' : 'သက်ဆိုင်ရာ ကလေး(များ) ရွေးပါ (ညီအစ်ကိုမောင်နှမ အများကြီး ချိတ်နိုင်)'}</label>
          <div style="display:flex; flex-wrap:wrap; gap:6px; max-height:110px; overflow-y:auto; padding:4px 0;">
            ${students.length === 0 ? `<span style="font-size:12px; color:#64748b;">${en ? 'Add students first' : 'ကျောင်းသားများ အရင်ထည့်ပါ'}</span>` : students.map((s) => `
              <label style="display:inline-flex; align-items:center; gap:5px; padding:4px 9px; border-radius:8px; border:1px solid #cbd5e1; background:#f8fafc; font-size:12px; cursor:pointer;">
                <input type="checkbox" class="st-p-stu" value="${escapeHtml(s.id)}" style="width:auto;" /> ${escapeHtml(s.name)} (${escapeHtml(store.getClassName(s.classId))})
              </label>
            `).join('')}
          </div>
        </div>
        <button id="st-p-save" class="btn btn-teal btn-sm">✅ ${en ? 'Save Parent Account' : 'မိဘအကောင့် သိမ်း & ချိတ်မည်'}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>📋 ${en ? `Teachers & Parents Directory (${members.length})` : `ဆရာမနှင့် မိဘအကောင့်များ (${members.length} ဦး)`}</span></div>
      <div class="field" style="margin-bottom:8px;">
        <input id="staff-search-inp" type="text" placeholder="🔍 ${escapeHtml(t('search', lang))} (Gmail / Name / Role)..." value="${escapeHtml(ui.staffSearch)}" />
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Role' : 'ရာထူး'}</th><th>${en ? 'Name' : 'အမည်'}</th><th>Gmail</th><th>${en ? 'Classes / Children' : 'အတန်း / ကလေး'}</th><th>${en ? 'Status' : 'အခြေအနေ'}</th><th>${en ? 'Actions' : 'စီမံရန်'}</th></tr></thead>
          <tbody id="owner-staff-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  function drawMemberRows() {
    const tb = el.querySelector('#owner-staff-tbody');
    if (!tb) return;
    const q = ui.staffSearch.trim().toLowerCase();
    const list = members.filter((m) => !q || `${m.email} ${m.displayName || ''} ${m.role}`.toLowerCase().includes(q));
    tb.innerHTML = list.length === 0
      ? `<tr><td colspan="6" style="text-align:center; color:#64748b;">${en ? 'No teacher or parent accounts yet.' : 'ဆရာမ / မိဘအကောင့် မထည့်ရသေးပါ'}</td></tr>`
      : list.map((m) => {
        const active = m.active !== false;
        const scopeText = m.role === 'teacher'
          ? (Array.isArray(m.classIds) && m.classIds.length ? m.classIds.map((cid) => store.getClassName(cid)).join(', ') : '-')
          : (Array.isArray(m.studentIds) && m.studentIds.length ? m.studentIds.map((sid) => store.getStudentById(sid)?.name || sid).join(', ') : '-');
        return `
          <tr>
            <td><span class="badge ${m.role === 'teacher' ? 'badge-activity' : 'badge-holiday'}">${m.role === 'teacher' ? (en ? 'Teacher' : 'ဆရာမ') : (en ? 'Parent' : 'မိဘ')}</span></td>
            <td><strong>${escapeHtml(m.displayName || '-')}</strong>${m.phone ? `<div style="font-size:10.5px; color:#64748b;">${escapeHtml(m.phone)}</div>` : ''}</td>
            <td style="font-size:11.5px;">${escapeHtml(m.email)}</td>
            <td style="font-size:11.5px;">${escapeHtml(scopeText)}</td>
            <td><span class="badge ${active ? 'badge-ok' : 'badge-expired'}">${active ? (en ? 'Active' : 'ဖွင့်ထား') : (en ? 'Paused' : 'ပိတ်ထား')}</span></td>
            <td style="display:flex; gap:4px;">
              <button class="btn btn-xs btn-outline" data-mem-tog="${escapeHtml(m.email)}" data-cur="${active ? '1' : '0'}">${active ? (en ? 'Deactivate' : 'ပိတ်မည်') : (en ? 'Activate' : 'ပြန်ဖွင့်')}</button>
              <button class="btn btn-xs btn-danger" data-mem-del="${escapeHtml(m.email)}">🗑️</button>
            </td>
          </tr>
        `;
      }).join('');

    tb.querySelectorAll('[data-mem-tog]').forEach((btn) => {
      btn.onclick = () => {
        const em = sanitizeEmail(btn.dataset.memTog);
        const m = store.state.members.find((x) => sanitizeEmail(x.email) === em);
        if (!m) return;
        const nextActive = btn.dataset.cur !== '1';
        store.put('members', em, { ...m, active: nextActive }, true);
        store.logAudit(nextActive ? 'member_activated' : 'member_deactivated', em);
        store.save();
        toast(nextActive ? (en ? 'Account activated' : 'အကောင့် ပြန်ဖွင့်ပြီးပါပြီ') : (en ? 'Account deactivated' : 'အကောင့် ခေတ္တပိတ်ပြီးပါပြီ'));
      };
    });
    tb.querySelectorAll('[data-mem-del]').forEach((btn) => {
      btn.onclick = () => {
        const em = sanitizeEmail(btn.dataset.memDel);
        if (!confirm(en ? `Remove account ${em}?` : `"${em}" အကောင့်ကို ဖျက်မည်လား?`)) return;
        store.remove('members', em, true);
        store.logAudit('member_removed', em);
        store.save();
        toast(en ? 'Account removed' : 'အကောင့် ဖျက်ပြီးပါပြီ');
      };
    });
  }

  el.querySelector('#st-t-save').onclick = () => {
    const em = sanitizeEmail(el.querySelector('#st-t-email').value);
    const name = el.querySelector('#st-t-name').value.trim();
    const phone = el.querySelector('#st-t-phone').value.trim();
    const officeHours = el.querySelector('#st-t-hours').value.trim() || '08:00 AM - 04:30 PM';
    const classIds = Array.from(el.querySelectorAll('.st-t-cls:checked')).map((cb) => cb.value);
    if (!em.includes('@') || !name) return toast(en ? 'Enter teacher Gmail and name' : 'ဆရာမ Gmail နှင့် အမည် ထည့်ပါ');
    const prevT = store.state.members.find((m) => sanitizeEmail(m.email) === em);
    store.put('members', em, {
      ...(prevT || {}),
      email: em, displayName: name, role: prevT?.role === 'owner' ? 'owner' : 'teacher', active: true,
      phone, officeHours, classIds, studentIds: prevT?.studentIds || []
    }, true);
    classIds.forEach((cid) => {
      const c = store.getClassById(cid);
      if (c) store.put('classes', cid, { ...c, teacherEmail: em, officeHours }, true);
    });
    store.logAudit('teacher_saved', `${name} (${em})`);
    store.save();
    toast(en ? `✅ Teacher "${name}" saved` : `✅ ဆရာမ "${name}" သိမ်းပြီးပါပြီ`);
  };

  el.querySelector('#st-p-save').onclick = () => {
    const em = sanitizeEmail(el.querySelector('#st-p-email').value);
    const name = el.querySelector('#st-p-name').value.trim() || em.split('@')[0];
    const phone = el.querySelector('#st-p-phone').value.trim();
    const studentIds = Array.from(el.querySelectorAll('.st-p-stu:checked')).map((cb) => cb.value);
    if (!em.includes('@')) return toast(en ? 'Enter valid parent Gmail' : 'မှန်ကန်သော မိဘ Gmail ထည့်ပါ');
    const existing = store.state.members.find((m) => sanitizeEmail(m.email) === em);
    store.put('members', em, {
      ...(existing || {}),
      email: em, displayName: name, role: (existing?.role === 'owner' || existing?.role === 'teacher') ? existing.role : 'parent',
      active: true, phone, classIds: existing?.classIds || [],
      studentIds: Array.from(new Set([...(existing?.studentIds || []), ...studentIds]))
    }, true);
    studentIds.forEach((sid) => {
      const s = store.getStudentById(sid);
      if (s) {
        const pList = new Set(Array.isArray(s.parentEmails) ? s.parentEmails.map(sanitizeEmail) : []);
        pList.add(em);
        store.put('students', sid, { ...s, parentEmails: Array.from(pList) }, true);
      }
    });
    store.logAudit('parent_saved', `${name} (${em})`);
    store.save();
    toast(en ? `✅ Parent "${name}" linked` : `✅ မိဘ "${name}" သိမ်းပြီး ကလေးချိတ်ပြီးပါပြီ`);
  };

  el.querySelector('#staff-search-inp').addEventListener('input', (e) => { ui.staffSearch = e.target.value; drawMemberRows(); });
  drawMemberRows();
}

// ============================================================================
// 4. Online Leave Requests Queue (Approve/Reject + Auto-Excused + Photo View)
// ============================================================================
function renderOwnerLeaves(el, { store, lang, toast }) {
  const en = lang === 'en';
  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>📝 ${en ? 'Leave Requests Management' : 'အွန်လိုင်း ခွင့်တိုင်စာများ စီမံရန်'}</span>
        <span class="badge badge-pending">${store.state.leaves.filter((l) => l.status === 'pending' || l.status === 'escalated').length} ${en ? 'open' : 'စောင်'}</span>
      </div>
      <div style="display:flex; gap:5px; overflow-x:auto; padding-bottom:6px; margin-bottom:8px;">
        <button class="ctx-chip ${ui.leaveFilter === 'pending' ? 'active' : ''}" data-lf="pending">${en ? 'Pending & Escalated' : 'စောင့်ဆိုင်း/ပိုင်ရှင်ထံလွှဲ'}</button>
        <button class="ctx-chip ${ui.leaveFilter === 'escalated' ? 'active' : ''}" data-lf="escalated">${en ? 'Escalated (3+ days)' : 'ပိုင်ရှင်ထံလွှဲ'}</button>
        <button class="ctx-chip ${ui.leaveFilter === 'approved' ? 'active' : ''}" data-lf="approved">${escapeHtml(t('approved', lang))}</button>
        <button class="ctx-chip ${ui.leaveFilter === 'rejected' ? 'active' : ''}" data-lf="rejected">${escapeHtml(t('rejected', lang))}</button>
        <button class="ctx-chip ${ui.leaveFilter === 'all' ? 'active' : ''}" data-lf="all">${escapeHtml(t('filterAll', lang))}</button>
      </div>
      <div class="field" style="margin-bottom:9px;">
        <input id="lv-search-inp" type="text" placeholder="🔍 ${escapeHtml(t('search', lang))} (Student / Class / Reason)..." value="${escapeHtml(ui.leaveSearch)}" />
      </div>
      <div id="owner-leave-list"></div>
    </div>
  `;

  function drawLeaveList() {
    const listEl = el.querySelector('#owner-leave-list');
    if (!listEl) return;
    const q = ui.leaveSearch.trim().toLowerCase();
    const rows = [...store.state.leaves]
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
      .filter((l) => {
        if (ui.leaveFilter === 'pending' && !(l.status === 'pending' || l.status === 'escalated')) return false;
        if (ui.leaveFilter === 'escalated' && l.status !== 'escalated') return false;
        if (ui.leaveFilter === 'approved' && l.status !== 'approved') return false;
        if (ui.leaveFilter === 'rejected' && l.status !== 'rejected') return false;
        if (!q) return true;
        const stu = store.getStudentById(l.studentId);
        return `${stu?.name || ''} ${store.getClassName(l.classId)} ${l.reason || ''} ${l.type || ''}`.toLowerCase().includes(q);
      });

    if (rows.length === 0) {
      listEl.innerHTML = `<p style="font-size:12.5px; color:#64748b; text-align:center; padding:16px 0;">${en ? 'No leave requests in this view.' : 'ဤအမျိုးအစားတွင် ခွင့်တိုင်စာ မရှိပါ'}</p>`;
      return;
    }

    listEl.innerHTML = rows.map((l) => {
      const stu = store.getStudentById(l.studentId);
      const dCnt = daysBetweenInclusive(l.startDate, l.endDate);
      const badgeCls = l.status === 'approved' ? 'badge-approved' : l.status === 'rejected' ? 'badge-rejected' : l.status === 'escalated' ? 'badge-expired' : 'badge-pending';
      const statusTxt = l.status === 'approved' ? t('approved', lang) : l.status === 'rejected' ? t('rejected', lang) : l.status === 'escalated' ? (en ? 'Escalated to Owner' : 'ပိုင်ရှင်ထံလွှဲထား') : t('pending', lang);
      return `
        <div class="event-card ${l.status === 'escalated' ? 'urgent' : ''}">
          <div class="event-head">
            <div class="event-title">${escapeHtml(stu?.name || l.studentId)} · <span style="font-weight:600; color:#475569; font-size:12.5px;">${escapeHtml(store.getClassName(l.classId))}</span></div>
            <span class="badge ${badgeCls}">${escapeHtml(statusTxt)}</span>
          </div>
          <div class="event-meta">📅 ${escapeHtml(l.startDate)}${l.endDate && l.endDate !== l.startDate ? ` ~ ${escapeHtml(l.endDate)}` : ''} (${dCnt} ${en ? 'day(s)' : 'ရက်'} · ${escapeHtml(l.halfDay || (en ? 'Full Day' : 'တစ်ရက်လုံး'))}) · ${escapeHtml(labelLeaveType(l.type, en))}</div>
          <div class="event-body">${escapeHtml(l.reason || '-')}</div>
          ${l.reviewNote ? `<div style="font-size:11.5px; color:#0f766e; margin-top:5px;">💬 <strong>${escapeHtml(l.reviewedBy || '')}:</strong> ${escapeHtml(l.reviewNote)}</div>` : ''}
          <div class="event-actions">
            ${l.attachment ? `<button class="btn btn-xs btn-outline" data-lv-img="${escapeHtml(l.id)}">📎 ${en ? 'View Attachment' : 'ဆေးစာ/ပုံကြည့်'}</button>` : ''}
            ${(l.status === 'pending' || l.status === 'escalated') ? `
              <button class="btn btn-xs btn-teal" data-lv-app="${escapeHtml(l.id)}">${escapeHtml(t('approve', lang))}</button>
              <button class="btn btn-xs btn-danger" data-lv-rej="${escapeHtml(l.id)}">${escapeHtml(t('reject', lang))}</button>
            ` : ''}
            <button class="btn btn-xs btn-outline" data-lv-del="${escapeHtml(l.id)}" style="margin-left:auto;">🗑️</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-lv-img]').forEach((btn) => {
      btn.onclick = () => {
        const l = store.state.leaves.find((x) => x.id === btn.dataset.lvImg);
        if (l?.attachment) openImagePreviewModal(l.attachment, `${store.getStudentById(l.studentId)?.name || 'Leave'} (${l.startDate})`, lang);
      };
    });
    listEl.querySelectorAll('[data-lv-app]').forEach((btn) => btn.onclick = () => quickDecision(store, btn.dataset.lvApp, 'approved', lang, toast));
    listEl.querySelectorAll('[data-lv-rej]').forEach((btn) => btn.onclick = () => quickDecision(store, btn.dataset.lvRej, 'rejected', lang, toast));
    listEl.querySelectorAll('[data-lv-del]').forEach((btn) => {
      btn.onclick = () => {
        if (!confirm(en ? 'Delete this leave record?' : 'ဤခွင့်မှတ်တမ်းကို ဖျက်မည်လား?')) return;
        store.remove('leaves', btn.dataset.lvDel);
        toast(en ? 'Deleted' : 'ဖျက်ပြီးပါပြီ');
      };
    });
  }

  el.querySelectorAll('[data-lf]').forEach((btn) => {
    btn.onclick = () => {
      ui.leaveFilter = btn.dataset.lf;
      el.querySelectorAll('[data-lf]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      drawLeaveList();
    };
  });
  el.querySelector('#lv-search-inp').addEventListener('input', (e) => { ui.leaveSearch = e.target.value; drawLeaveList(); });
  drawLeaveList();
}

// ============================================================================
// 5. Attendance Supervision (Smart Roll Call + Urgent Absent Notification)
// ============================================================================
function renderOwnerAttendance(el, { store, lang, toast }) {
  const en = lang === 'en';
  const classes = store.state.classes;
  if (!ui.attClassId || !classes.some((c) => c.id === ui.attClassId)) {
    ui.attClassId = classes[0]?.id || '';
  }
  const classStudents = store.state.students.filter((s) => s.classId === ui.attClassId);
  const existingMap = {};
  store.state.attendance
    .filter((a) => a.date === ui.attDate && a.classId === ui.attClassId)
    .forEach((a) => { existingMap[a.studentId] = a.status; });

  // Pre-fill approved leaves as excused
  const excusedMap = {};
  store.state.leaves
    .filter((l) => l.status === 'approved' && l.classId === ui.attClassId && l.startDate <= ui.attDate && (l.endDate || l.startDate) >= ui.attDate)
    .forEach((l) => { excusedMap[l.studentId] = true; });

  const draft = {};
  classStudents.forEach((s) => {
    draft[s.id] = existingMap[s.id] || (excusedMap[s.id] ? 'excused' : 'present');
  });

  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>✅ ${en ? 'Attendance Roll Call (Supervision)' : 'နေ့စဉ် ကျောင်းတက်/ပျက် ကြီးကြပ် & ပြင်ဆင်ရန်'}</span>
        <button id="oa-all-present" class="btn btn-xs btn-teal">${en ? 'Mark All Present' : 'အားလုံး တက်ထားမည်'}</button>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field">
          <label>${en ? 'Class' : 'အတန်း'}</label>
          <select id="oa-class">${classes.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === ui.attClassId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select>
        </div>
        <div class="field">
          <label>${en ? 'Date' : 'ရက်စွဲ'}</label>
          <input id="oa-date" type="date" value="${escapeHtml(ui.attDate)}" />
        </div>
      </div>
      <div id="oa-roll-list">
        ${classStudents.length === 0
          ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No students in this class.' : 'ဤအတန်းတွင် ကျောင်းသား မရှိသေးပါ'}</p>`
          : classStudents.map((s) => `
            <div class="roll-row" data-stu-row="${escapeHtml(s.id)}">
              <div style="min-width:0; flex:1;">
                <strong>${escapeHtml(s.name)}</strong>
                ${s.allergies ? `<span class="badge badge-allergy" style="margin-left:4px;">⚠️ ${escapeHtml(s.allergies)}</span>` : ''}
                ${excusedMap[s.id] ? `<div style="font-size:10.5px; color:#6d28d9; font-weight:700;">📝 ${en ? 'Approved Leave' : 'ခွင့်ပြုပြီး'}</div>` : ''}
              </div>
              <div class="roll-btns">
                ${['present', 'late', 'absent', 'excused'].map((st) => `
                  <button type="button" class="roll-pill ${st} ${draft[s.id] === st ? 'active' : ''}" data-pick="${escapeHtml(s.id)}|${st}">${escapeHtml(t(st, lang))}</button>
                `).join('')}
              </div>
            </div>
          `).join('')}
      </div>
      ${classStudents.length > 0 ? `<button id="oa-save" class="btn btn-primary btn-block" style="margin-top:12px;">💾 ${en ? 'Save Attendance & Send Absent Alerts' : 'သိမ်းဆည်းမည် (ခွင့်မဲ့ပျက်သူ မိဘထံ Noti ပို့မည်)'}</button>` : ''}
    </div>
  `;

  el.querySelector('#oa-class').onchange = (e) => { ui.attClassId = e.target.value; renderOwnerAttendance(el, { store, lang, toast }); };
  el.querySelector('#oa-date').onchange = (e) => { ui.attDate = e.target.value || todayISO(); renderOwnerAttendance(el, { store, lang, toast }); };

  el.querySelectorAll('[data-pick]').forEach((btn) => {
    btn.onclick = () => {
      const [sid, st] = btn.dataset.pick.split('|');
      draft[sid] = st;
      const row = el.querySelector(`[data-stu-row="${sid}"]`);
      if (row) {
        row.querySelectorAll('.roll-pill').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
      }
    };
  });

  el.querySelector('#oa-all-present').onclick = () => {
    classStudents.forEach((s) => { draft[s.id] = excusedMap[s.id] ? 'excused' : 'present'; });
    el.querySelectorAll('.roll-row').forEach((row) => {
      const sid = row.dataset.stuRow;
      row.querySelectorAll('.roll-pill').forEach((p) => {
        const st = p.dataset.pick.split('|')[1];
        p.classList.toggle('active', draft[sid] === st);
      });
    });
  };

  const saveBtn = el.querySelector('#oa-save');
  if (saveBtn) {
    saveBtn.onclick = () => {
      let alertCount = 0;
      classStudents.forEach((s) => {
        const status = draft[s.id] || 'present';
        const prev = existingMap[s.id];
        const attId = `${store.tenantId}_${ui.attDate}_${s.id}`;
        store.put('attendance', attId, {
          date: ui.attDate,
          classId: ui.attClassId,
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
            body: en ? `${s.name} (${store.getClassName(ui.attClassId)}) was marked Absent on ${ui.attDate}.` : `${s.name} (${store.getClassName(ui.attClassId)}) သည် ${ui.attDate} တွင် ခွင့်မတိုင်ဘဲ ကျောင်းပျက်နေပါသည်။`,
            targetRoles: ['parent'],
            targetEmails: pEmails,
            targetClassIds: [ui.attClassId],
            targetStudentIds: [s.id],
            stepLabel: 'Owner → မိဘ (Urgent)',
            targetTab: 'att',
            refId: attId
          });
          alertCount += 1;
        }
      });
      store.logAudit('attendance_saved', `${store.getClassName(ui.attClassId)} (${ui.attDate})`);
      store.save();
      toast(en ? `✅ Attendance saved (${alertCount} absent alert(s) sent)` : `✅ ကျောင်းတက်စာရင်း သိမ်းပြီးပါပြီ (ပျက် Alert ${alertCount} ခုပို့ပြီး)`);
    };
  }
}

// ============================================================================
// 6. Activities, School Holidays, Exams & Urgent Notices (+ RSVP + Read Receipts)
// ============================================================================
function renderOwnerCalendar(el, { store, lang, toast }) {
  const en = lang === 'en';
  const classes = store.state.classes;
  const students = store.state.students;
  const totalParents = new Set(students.flatMap((s) => (s.parentEmails || []).map(sanitizeEmail))).size;

  el.innerHTML = `
    <div class="card">
      <div class="card-title">📅 ${en ? 'Publish Activity / Holiday / Exam / Urgent Notice' : 'Activity၊ ကျောင်းပိတ်ရက်၊ စာမေးပွဲနှင့် အသိပေးစာ တင်ရန်'}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field">
          <label>${en ? 'Type *' : 'အမျိုးအစား *'}</label>
          <select id="ev-kind">
            <option value="activity" ${ui.evKindFilter === 'activity' ? 'selected' : ''}>${en ? '🎉 School / Class Activity' : '🎉 Activity / ပွဲလမ်းသဘင်'}</option>
            <option value="holiday" ${ui.evKindFilter === 'holiday' ? 'selected' : ''}>${en ? '🏖️ School Holiday / Break' : '🏖️ ကျောင်းပိတ်ရက်'}</option>
            <option value="exam">${en ? '📘 Exam / Assessment' : '📘 စာမေးပွဲရက်'}</option>
            <option value="notice">${en ? '📢 Announcement' : '📢 အသိပေးကြေညာချက်'}</option>
            <option value="urgent">${en ? '🚨 Urgent Alert (Weather / Early Close)' : '🚨 အရေးပေါ်သတိပေး (မိုးကြီး/ကျောင်းစောဆင်း)'}</option>
          </select>
        </div>
        <div class="field">
          <label>${en ? 'Target Audience *' : 'ပို့ဆောင်မည့် အတန်း/အတိုင်းအတာ *'}</label>
          <select id="ev-scope">
            <option value="school">${en ? '🏫 Whole School (Teachers → Parents)' : '🏫 ကျောင်းတစ်ခုလုံး (ဆရာမ → မိဘ)'}</option>
            ${classes.map((c) => `<option value="${escapeHtml(c.id)}">🎓 ${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field full"><label>${en ? 'Title *' : 'ခေါင်းစဉ် *'}</label><input id="ev-title" placeholder="${en ? 'e.g. Water Festival Break / Field Trip to Zoo' : 'ဥပမာ - သင်္ကြန်ကျောင်းပိတ်ရက် / Sports Day ပွဲ'}" /></div>
        <div class="field"><label>${en ? 'Start Date *' : 'စတင်ရက် *'}</label><input id="ev-start" type="date" value="${todayISO()}" /></div>
        <div class="field"><label>${en ? 'End Date' : 'ပြီးဆုံးရက်'}</label><input id="ev-end" type="date" value="${todayISO()}" /></div>
        <div class="field full"><label>${en ? 'Dress Code / Items to Bring' : 'ဝတ်စုံစည်းကမ်း / ယူလာရမည့်ပစ္စည်း'}</label><input id="ev-dress" placeholder="${en ? 'PE Uniform, Hat & Water Bottle' : 'အားကစားဝတ်စုံ၊ ရေဘူး၊ ဦးထုပ်'}" /></div>
        <div class="field full"><label>${en ? 'Details / Instructions' : 'အသေးစိတ် အကြောင်းအရာ'}</label><textarea id="ev-desc" placeholder="${en ? 'Write schedule, meeting point, pickup time...' : 'အချိန်၊ နေရာ၊ မိဘများလိုက်နာရန် အချက်များ ရေးပါ...'}"></textarea></div>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:10px; font-size:12.5px;">
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer;"><input id="ev-rsvp" type="checkbox" style="width:auto;" /> ${en ? 'Require Parent RSVP (Digital Consent)' : 'မိဘ RSVP (တက်/မတက် Consent) တောင်းခံမည်'}</label>
        <label class="btn btn-xs btn-outline" style="cursor:pointer;">
          🖼️ ${en ? 'Attach Poster/Photo' : 'ပုံတွဲတင်ရန်'}
          <input id="ev-photo" type="file" accept="image/*" style="display:none;" />
        </label>
        <span id="ev-photo-status" style="font-size:11.5px; color:#0f766e;">${ui.evDraftPhoto ? (en ? 'Photo ready ✓' : 'ပုံအသင့်ရှိ ✓') : ''}</span>
      </div>
      <button id="ev-save" class="btn btn-primary">📣 ${en ? 'Publish & Send Cascading Alert' : 'တင်ပြီး ဆရာမ → မိဘ အဆင့်ဆင့် Noti ပို့မည်'}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>📋 ${en ? 'Published Calendar & Feed' : 'ကြေညာပြီး Activity၊ ပိတ်ရက်နှင့် အသိပေးစာများ'}</span></div>
      <div style="display:flex; gap:5px; overflow-x:auto; padding-bottom:6px; margin-bottom:8px;">
        ${['all', 'activity', 'holiday', 'exam', 'notice', 'urgent'].map((k) => `
          <button class="ctx-chip ${ui.evKindFilter === k ? 'active' : ''}" data-evf="${k}">${k === 'all' ? escapeHtml(t('filterAll', lang)) : labelEventKind(k, en)}</button>
        `).join('')}
      </div>
      <div id="owner-ev-list"></div>
    </div>
  `;

  el.querySelector('#ev-photo').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      ui.evDraftPhoto = await compressImageToDataUrl(file);
      el.querySelector('#ev-photo-status').textContent = en ? 'Photo compressed ✓' : 'ပုံချုံ့ပြီး အသင့်ရှိ ✓';
    } catch (err) {
      toast(en ? 'Could not load image' : 'ပုံဖတ်မရပါ');
    }
    e.target.value = '';
  };

  el.querySelector('#ev-save').onclick = () => {
    const kind = el.querySelector('#ev-kind').value;
    const scope = el.querySelector('#ev-scope').value;
    const title = el.querySelector('#ev-title').value.trim();
    const startDate = el.querySelector('#ev-start').value || todayISO();
    const endDate = el.querySelector('#ev-end').value || startDate;
    const dressCode = el.querySelector('#ev-dress').value.trim();
    const description = el.querySelector('#ev-desc').value.trim();
    const rsvpRequired = el.querySelector('#ev-rsvp').checked;
    if (!title) return toast(en ? 'Enter title' : 'ခေါင်းစဉ် ထည့်ပါ');

    const evId = uid('ev');
    const photoData = ui.evDraftPhoto || '';
    ui.evDraftPhoto = '';
    store.put('events', evId, {
      scope, kind, title, startDate, endDate, dressCode, description, rsvpRequired,
      photoData, rsvps: {}, reads: {},
      postedBy: store.profile.email, postedRole: 'owner', createdAt: Date.now()
    }, true);

    const isSchool = scope === 'school';
    store.notify({
      category: kind === 'urgent' ? 'urgent' : kind === 'holiday' ? 'holiday' : kind === 'exam' ? 'exam' : 'activity',
      title: `${labelEventKind(kind, en)}: ${title}`,
      body: `${startDate}${endDate !== startDate ? ` ~ ${endDate}` : ''}${dressCode ? ` · ${dressCode}` : ''}${description ? ` — ${description.slice(0, 120)}` : ''}`,
      targetRoles: ['teacher', 'parent'],
      targetClassIds: isSchool ? [] : [scope],
      stepLabel: isSchool ? 'Owner → ဆရာမအားလုံး → မိဘအားလုံး' : `Owner → ဆရာမ → ${store.getClassName(scope)} မိဘ`,
      targetTab: 'cal',
      refId: evId
    });
    store.logAudit('event_published', `${kind}: ${title}`);
    store.save();
    toast(en ? '📣 Published & cascading alert sent!' : '📣 တင်ပြီး ဆရာမ → မိဘ အဆင့်ဆင့် Noti ပို့ပြီးပါပြီ');
  };

  function drawEvents() {
    const listEl = el.querySelector('#owner-ev-list');
    if (!listEl) return;
    const list = [...store.state.events]
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
      .filter((e) => ui.evKindFilter === 'all' || e.kind === ui.evKindFilter);

    if (list.length === 0) {
      listEl.innerHTML = `<p style="font-size:12.5px; color:#64748b; text-align:center; padding:14px 0;">${en ? 'No posts yet.' : 'ကြေညာချက် မရှိသေးပါ'}</p>`;
      return;
    }

    listEl.innerHTML = list.map((ev) => {
      const rsvpMap = ev.rsvps || {};
      const rsvpVals = Object.values(rsvpMap);
      const going = rsvpVals.filter((v) => v === 'going').length;
      const no = rsvpVals.filter((v) => v === 'no').length;
      const reads = Object.keys(ev.reads || {}).length;
      const scopeCount = ev.scope === 'school' ? totalParents : store.getParentEmailsForClass(ev.scope).length;
      return `
        <div class="event-card ${escapeHtml(ev.kind)}">
          <div class="event-head">
            <div class="event-title">${escapeHtml(ev.title)}</div>
            <span class="badge ${ev.kind === 'holiday' ? 'badge-holiday' : ev.kind === 'urgent' ? 'badge-absent' : ev.kind === 'exam' ? 'badge-exam' : 'badge-activity'}">${labelEventKind(ev.kind, en)}</span>
          </div>
          <div class="event-meta">📅 ${escapeHtml(ev.startDate)}${ev.endDate && ev.endDate !== ev.startDate ? ` ~ ${escapeHtml(ev.endDate)}` : ''} · 🏫 ${escapeHtml(store.getClassName(ev.scope))} · 👤 ${escapeHtml(ev.postedBy || '')}</div>
          ${ev.dressCode ? `<div style="font-size:12px; color:#92400e; font-weight:700; margin-bottom:4px;">👕 ${escapeHtml(ev.dressCode)}</div>` : ''}
          <div class="event-body">${escapeHtml(ev.description || '')}</div>
          ${ev.photoData ? `<div style="margin-top:6px;"><button class="btn btn-xs btn-outline" data-ev-img="${escapeHtml(ev.id)}">🖼️ ${en ? 'View Poster' : 'ပုံကြည့်ရန်'}</button></div>` : ''}
          <div class="event-actions">
            <span class="badge badge-ok">👁️ ${en ? `Read: ${reads}/${scopeCount || reads}` : `ဖတ်ပြီး: ${reads}/${scopeCount || reads}`}</span>
            ${ev.rsvpRequired ? `<span class="badge badge-activity">🙋 ${going} · ✕ ${no}</span>` : ''}
            <button class="btn btn-xs btn-outline" data-ev-inspect="${escapeHtml(ev.id)}">📋 ${en ? 'Receipts / Remind' : 'ဖတ်ပြီးစာရင်း'}</button>
            <button class="btn btn-xs btn-danger" data-ev-del="${escapeHtml(ev.id)}" style="margin-left:auto;">🗑️</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-ev-img]').forEach((btn) => {
      btn.onclick = () => {
        const ev = store.state.events.find((x) => x.id === btn.dataset.evImg);
        if (ev?.photoData) openImagePreviewModal(ev.photoData, ev.title, lang);
      };
    });
    listEl.querySelectorAll('[data-ev-inspect]').forEach((btn) => {
      btn.onclick = () => {
        const ev = store.state.events.find((x) => x.id === btn.dataset.evInspect);
        if (ev) openReceiptsModal(ev, store, lang, toast);
      };
    });
    listEl.querySelectorAll('[data-ev-del]').forEach((btn) => {
      btn.onclick = () => {
        if (!confirm(en ? 'Delete this announcement?' : 'ဤကြေညာချက်ကို ဖျက်မည်လား?')) return;
        store.remove('events', btn.dataset.evDel);
        toast(en ? 'Deleted' : 'ဖျက်ပြီးပါပြီ');
      };
    });
  }

  el.querySelectorAll('[data-evf]').forEach((btn) => {
    btn.onclick = () => {
      ui.evKindFilter = btn.dataset.evf;
      el.querySelectorAll('[data-evf]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      drawEvents();
    };
  });
  drawEvents();
}

function openReceiptsModal(ev, store, lang, toast) {
  const en = lang === 'en';
  const targetParents = ev.scope === 'school'
    ? Array.from(new Set(store.state.students.flatMap((s) => (s.parentEmails || []).map(sanitizeEmail))))
    : store.getParentEmailsForClass(ev.scope);
  const reads = ev.reads || {};
  const rsvps = ev.rsvps || {};
  const unreadParents = targetParents.filter((em) => !reads[em]);

  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-box wide">
      <div class="card-title">
        <span>📋 ${escapeHtml(ev.title)} — ${en ? 'Read & RSVP Receipts' : 'ဖတ်ပြီး & RSVP စာရင်း'}</span>
        <button id="rcp-close" class="btn btn-xs btn-outline">${escapeHtml(t('close', lang))}</button>
      </div>
      ${unreadParents.length > 0 ? `<button id="rcp-remind" class="btn btn-sm btn-gold btn-block" style="margin-bottom:10px;">🔔 ${en ? `Send Reminder to ${unreadParents.length} Unread Parent(s)` : `မဖတ်ရသေးသူ မိဘ ${unreadParents.length} ဦးထံ သတိပေး Noti ထပ်ပို့မည်`}</button>` : ''}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Parent Gmail</th><th>${en ? 'Read' : 'ဖတ်ပြီး/မဖတ်'}</th>${ev.rsvpRequired ? `<th>RSVP</th>` : ''}</tr></thead>
          <tbody>
            ${targetParents.length === 0 ? `<tr><td colspan="${ev.rsvpRequired ? 3 : 2}" style="text-align:center; color:#64748b;">${en ? 'No parent emails linked yet.' : 'ချိတ်ဆက်ထားသော မိဘ Gmail မရှိသေးပါ'}</td></tr>` : ''}
            ${targetParents.map((em) => {
              const r = reads[em];
              const rv = rsvps[em];
              return `
                <tr>
                  <td style="font-size:12px;">${escapeHtml(em)}</td>
                  <td>${r ? `<span class="badge badge-ok">✓ ${escapeHtml(formatTimestamp(r))}</span>` : `<span class="badge badge-pending">${en ? 'Unread' : 'မဖတ်ရသေး'}</span>`}</td>
                  ${ev.rsvpRequired ? `<td><span class="badge ${rv === 'going' ? 'badge-ok' : rv === 'no' ? 'badge-rejected' : 'badge-pending'}">${rv === 'going' ? t('rsvpGoing', lang) : rv === 'no' ? t('rsvpNo', lang) : t('rsvpPending', lang)}</span></td>` : ''}
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#rcp-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
  const remBtn = modal.querySelector('#rcp-remind');
  if (remBtn) {
    remBtn.onclick = () => {
      store.notify({
        category: 'urgent',
        title: en ? `Reminder: ${ev.title}` : `သတိပေးချက်: ${ev.title}`,
        body: en ? `Please review & confirm (${ev.startDate}).` : `ဤအသိပေးစာ (${ev.startDate}) ကို ဖတ်ရှု/အတည်ပြုပေးပါရန်။`,
        targetRoles: ['parent'],
        targetEmails: unreadParents,
        stepLabel: 'Owner → မဖတ်ရသေးသော မိဘများ',
        targetTab: 'cal',
        refId: ev.id
      });
      toast(en ? 'Reminder sent!' : 'သတိပေး Noti ပို့ပြီးပါပြီ');
      modal.remove();
    };
  }
}

// ============================================================================
// 7. School Fees Ledger & Private Payment Reminders (No Public Shaming)
// ============================================================================
function renderOwnerFees(el, { store, lang, toast }) {
  const en = lang === 'en';
  const students = store.state.students;
  const billed = store.state.fees.reduce((a, f) => a + Number(f.amount || 0), 0);
  const collected = store.state.fees.reduce((a, f) => a + Number(f.paid || 0), 0);
  const balance = Math.max(0, billed - collected);

  el.innerHTML = `
    <div class="kpi-grid" style="margin-bottom:10px;">
      <div class="kpi-card"><div class="kpi-label">${en ? 'Total Billed' : 'စုစုပေါင်း ကျသင့်လခ'}</div><div class="kpi-val" style="font-size:15px;">${formatKs(billed)}</div></div>
      <div class="kpi-card teal"><div class="kpi-label">${en ? 'Collected' : 'ကောက်ခံပြီး'}</div><div class="kpi-val" style="font-size:15px; color:#0f766e;">${formatKs(collected)}</div></div>
      <div class="kpi-card danger"><div class="kpi-label">${en ? 'Balance Due' : 'ရရန်ကျန်'}</div><div class="kpi-val" style="font-size:15px; color:#dc2626;">${formatKs(balance)}</div></div>
      <div class="kpi-card gold"><div class="kpi-label">${en ? 'Invoices' : 'မှတ်တမ်း'}</div><div class="kpi-val" style="font-size:15px;">${store.state.fees.length}</div></div>
    </div>

    <div class="card">
      <div class="card-title">💳 ${en ? 'Add Fee Record' : 'ကျောင်းလခ / ကားခ / Uniform မှတ်တမ်းထည့်ရန်'}</div>
      <div class="form-grid" style="margin-bottom:9px;">
        <div class="field"><label>${en ? 'Student *' : 'ကျောင်းသား *'}</label><select id="fe-stu">${students.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(store.getClassName(s.classId))})</option>`).join('')}</select></div>
        <div class="field"><label>${en ? 'Term' : 'Term / လ'}</label><input id="fe-term" value="Term 2 (2026-27)" /></div>
        <div class="field">
          <label>${en ? 'Fee Type' : 'အမျိုးအစား'}</label>
          <select id="fe-type">
            <option value="Tuition Fee">${en ? 'Tuition Fee' : 'ကျောင်းလခ (Tuition)'}</option>
            <option value="School Bus">${en ? 'School Bus' : 'ကျောင်းကားခ'}</option>
            <option value="Uniform / Books">${en ? 'Uniform / Books' : 'ယူနီဖောင်း / စာအုပ်'}</option>
            <option value="Activity / Trip">${en ? 'Activity / Trip' : 'လေ့လာရေး / ပွဲကြေး'}</option>
          </select>
        </div>
        <div class="field"><label>${en ? 'Amount (Ks) *' : 'ကျသင့်ငွေ (Ks) *'}</label><input id="fe-amt" type="number" placeholder="450000" /></div>
        <div class="field"><label>${en ? 'Paid (Ks)' : 'ပေးပြီးငွေ (Ks)'}</label><input id="fe-paid" type="number" value="0" /></div>
        <div class="field"><label>${en ? 'Due Date' : 'နောက်ဆုံးပေးရက်'}</label><input id="fe-due" type="date" value="${addDaysISO(todayISO(), 14)}" /></div>
        <div class="field full"><label>${en ? 'Note' : 'မှတ်ချက်'}</label><input id="fe-note" placeholder="${en ? 'Optional note' : 'KPay / ဘဏ်လွှဲ / ခွဲသွင်းမှတ်ချက်'}" /></div>
      </div>
      <button id="fe-add" class="btn btn-primary btn-sm">➕ ${en ? 'Save Fee Record' : 'သိမ်းဆည်းမည်'}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>📋 ${en ? 'Fee Ledger' : 'ကျောင်းလခ စာရင်း'}</span></div>
      <div style="display:flex; gap:5px; margin-bottom:8px; flex-wrap:wrap;">
        <button class="ctx-chip ${ui.feeFilter === 'all' ? 'active' : ''}" data-ff="all">${escapeHtml(t('filterAll', lang))}</button>
        <button class="ctx-chip ${ui.feeFilter === 'due' ? 'active' : ''}" data-ff="due">${en ? 'Due / Partial' : 'ကျန်ရှိ'}</button>
        <button class="ctx-chip ${ui.feeFilter === 'paid' ? 'active' : ''}" data-ff="paid">${en ? 'Paid' : 'ပေးပြီး'}</button>
      </div>
      <div class="field" style="margin-bottom:8px;">
        <input id="fee-search-inp" type="text" placeholder="🔍 ${escapeHtml(t('search', lang))} (Student / Term / Type)..." value="${escapeHtml(ui.feeSearch)}" />
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Student' : 'ကျောင်းသား'}</th><th>Term</th><th>${en ? 'Type' : 'အမျိုးအစား'}</th><th class="num">${en ? 'Amount' : 'ကျသင့်'}</th><th class="num">${en ? 'Paid' : 'ပေးပြီး'}</th><th class="num">${en ? 'Balance' : 'ကျန်ငွေ'}</th><th>${en ? 'Actions' : 'စီမံရန်'}</th></tr></thead>
          <tbody id="owner-fee-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  function drawFees() {
    const tb = el.querySelector('#owner-fee-tbody');
    if (!tb) return;
    const q = ui.feeSearch.trim().toLowerCase();
    const list = store.state.fees.filter((f) => {
      const bal = Math.max(0, Number(f.amount || 0) - Number(f.paid || 0));
      if (ui.feeFilter === 'due' && bal === 0) return false;
      if (ui.feeFilter === 'paid' && bal > 0) return false;
      if (!q) return true;
      const stu = store.getStudentById(f.studentId);
      return `${stu?.name || ''} ${f.term || ''} ${f.feeType || ''}`.toLowerCase().includes(q);
    });
    tb.innerHTML = list.length === 0
      ? `<tr><td colspan="7" style="text-align:center; color:#64748b;">${en ? 'No fee records.' : 'ကျောင်းလခ မှတ်တမ်း မရှိသေးပါ'}</td></tr>`
      : list.map((f) => {
        const stu = store.getStudentById(f.studentId);
        const bal = Math.max(0, Number(f.amount || 0) - Number(f.paid || 0));
        return `
          <tr>
            <td><strong>${escapeHtml(stu?.name || f.studentId)}</strong><div style="font-size:10.5px; color:#64748b;">${escapeHtml(store.getClassName(stu?.classId || ''))}</div></td>
            <td>${escapeHtml(f.term || '-')}</td>
            <td>${escapeHtml(f.feeType || '-')}</td>
            <td class="num">${formatKs(f.amount)}</td>
            <td class="num" style="color:#0f766e;">${formatKs(f.paid)}</td>
            <td class="num" style="color:${bal > 0 ? '#dc2626' : '#166534'};"><strong>${formatKs(bal)}</strong></td>
            <td style="display:flex; gap:4px;">
              ${bal > 0 ? `<button class="btn btn-xs btn-teal" data-fee-pay="${escapeHtml(f.id)}">${en ? 'Pay' : 'ငွေသွင်း'}</button>` : `<span class="badge badge-ok">Paid</span>`}
              ${bal > 0 ? `<button class="btn btn-xs btn-gold" data-fee-rem="${escapeHtml(f.id)}">🔔</button>` : ''}
              <button class="btn btn-xs btn-danger" data-fee-del="${escapeHtml(f.id)}">🗑️</button>
            </td>
          </tr>
        `;
      }).join('');

    tb.querySelectorAll('[data-fee-pay]').forEach((btn) => {
      btn.onclick = () => {
        const f = store.state.fees.find((x) => x.id === btn.dataset.feePay);
        if (!f) return;
        const bal = Math.max(0, Number(f.amount || 0) - Number(f.paid || 0));
        const val = prompt(en ? `Payment amount received (Balance ${bal} Ks):` : `ယခုလက်ခံသည့် ငွေပမာဏ (ကျန် ${bal} Ks):`, String(bal));
        if (val === null) return;
        const add = Number(val || 0);
        if (add <= 0) return;
        const nextPaid = Math.min(Number(f.amount || 0), Number(f.paid || 0) + add);
        store.put('fees', f.id, { ...f, paid: nextPaid, status: nextPaid >= Number(f.amount || 0) ? 'paid' : 'partial' }, true);
        store.logAudit('fee_payment', `${store.getStudentById(f.studentId)?.name || f.studentId} +${add}`);
        store.save();
        toast(en ? 'Payment recorded' : 'ငွေသွင်းမှတ်တမ်း သိမ်းပြီးပါပြီ');
      };
    });
    tb.querySelectorAll('[data-fee-rem]').forEach((btn) => {
      btn.onclick = () => {
        const f = store.state.fees.find((x) => x.id === btn.dataset.feeRem);
        if (!f) return;
        const stu = store.getStudentById(f.studentId);
        const bal = Math.max(0, Number(f.amount || 0) - Number(f.paid || 0));
        const pEmails = store.getParentEmailsForStudent(f.studentId);
        if (pEmails.length === 0) return toast(en ? 'No parent email linked to this student' : 'ဤကျောင်းသားတွင် မိဘ Gmail မချိတ်ထားသေးပါ');
        store.notify({
          category: 'fee',
          title: en ? `Private Fee Reminder (${f.term})` : `ကျောင်းလခ သီးသန့်သတိပေးချက် (${f.term})`,
          body: en ? `${stu?.name || ''} — ${f.feeType}: balance ${formatKs(bal)} (Due: ${f.dueDate || '-'}).` : `${stu?.name || ''} (${f.feeType}) — ကျန်ငွေ ${formatKs(bal)} (နောက်ဆုံးရက် ${f.dueDate || '-'})။`,
          targetRoles: ['parent'],
          targetEmails: pEmails,
          targetStudentIds: [f.studentId],
          stepLabel: 'Owner → မိဘ (Private)',
          targetTab: 'fees',
          refId: f.id
        });
        toast(en ? 'Private reminder sent!' : 'မိဘထံ သီးသန့်သတိပေး Noti ပို့ပြီးပါပြီ');
      };
    });
    tb.querySelectorAll('[data-fee-del]').forEach((btn) => {
      btn.onclick = () => {
        if (!confirm(en ? 'Delete this fee record?' : 'ဤကျောင်းလခမှတ်တမ်းကို ဖျက်မည်လား?')) return;
        store.remove('fees', btn.dataset.feeDel);
        toast(en ? 'Deleted' : 'ဖျက်ပြီးပါပြီ');
      };
    });
  }

  el.querySelector('#fe-add').onclick = () => {
    const studentId = el.querySelector('#fe-stu').value;
    const amount = Number(el.querySelector('#fe-amt').value || 0);
    const paid = Number(el.querySelector('#fe-paid').value || 0);
    if (!studentId || amount <= 0) return toast(en ? 'Select student and enter amount' : 'ကျောင်းသားနှင့် ကျသင့်ငွေ ထည့်ပါ');
    store.put('fees', uid('fee'), {
      studentId,
      term: el.querySelector('#fe-term').value.trim(),
      feeType: el.querySelector('#fe-type').value,
      amount,
      paid,
      dueDate: el.querySelector('#fe-due').value || '',
      status: paid >= amount ? 'paid' : paid > 0 ? 'partial' : 'due',
      note: el.querySelector('#fe-note').value.trim()
    }, true);
    store.logAudit('fee_created', `${store.getStudentById(studentId)?.name || studentId} ${amount}`);
    store.save();
    toast(en ? 'Fee record saved' : 'ကျောင်းလခမှတ်တမ်း သိမ်းပြီးပါပြီ');
  };

  el.querySelectorAll('[data-ff]').forEach((btn) => {
    btn.onclick = () => {
      ui.feeFilter = btn.dataset.ff;
      el.querySelectorAll('[data-ff]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      drawFees();
    };
  });
  el.querySelector('#fee-search-inp').addEventListener('input', (e) => { ui.feeSearch = e.target.value; drawFees(); });
  drawFees();
}

// ============================================================================
// 8. Reports, Multi-Sheet Excel Export (.xlsx) & Audit Log
// ============================================================================
function renderOwnerReports(el, { store, lang, toast }) {
  const en = lang === 'en';
  const inRange = (d) => (!ui.repStart || d >= ui.repStart) && (!ui.repEnd || d <= ui.repEnd);
  const attRange = store.state.attendance.filter((a) => inRange(a.date));
  const leaveRange = store.state.leaves.filter((l) => inRange(l.startDate));
  const classes = store.state.classes;

  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>📈 ${en ? 'School Reports & Excel Export' : 'ကျောင်းအစီရင်ခံစာ & Excel ထုတ်ယူရန်'}</span>
        <button id="or-excel" class="btn btn-gold btn-sm">📥 ${en ? 'Download Excel (.xlsx)' : 'Excel (.xlsx) ထုတ်မည်'}</button>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>${en ? 'Start Date' : 'စတင်ရက်'}</label><input id="or-start" type="date" value="${escapeHtml(ui.repStart)}" /></div>
        <div class="field"><label>${en ? 'End Date' : 'ပြီးဆုံးရက်'}</label><input id="or-end" type="date" value="${escapeHtml(ui.repEnd)}" /></div>
        <div class="field" style="display:flex; align-items:flex-end;"><button id="or-filter" class="btn btn-primary btn-block">${en ? 'Apply Range' : 'စာရင်းစစ်မည်'}</button></div>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Class' : 'အတန်း'}</th><th class="num">${en ? 'Students' : 'ဦးရေ'}</th><th class="num">${escapeHtml(t('present', lang))}</th><th class="num">${escapeHtml(t('late', lang))}</th><th class="num">${escapeHtml(t('excused', lang))}</th><th class="num">${escapeHtml(t('absent', lang))}</th><th class="num">${en ? 'Leaves' : 'ခွင့်စာ'}</th></tr></thead>
          <tbody>
            ${classes.map((c) => {
              const ca = attRange.filter((a) => a.classId === c.id);
              const cl = leaveRange.filter((l) => l.classId === c.id);
              return `
                <tr>
                  <td><strong>${escapeHtml(c.name)}</strong></td>
                  <td class="num">${store.state.students.filter((s) => s.classId === c.id).length}</td>
                  <td class="num" style="color:#166534;">${ca.filter((a) => a.status === 'present').length}</td>
                  <td class="num" style="color:#92400e;">${ca.filter((a) => a.status === 'late').length}</td>
                  <td class="num" style="color:#5b21b6;">${ca.filter((a) => a.status === 'excused').length}</td>
                  <td class="num" style="color:#dc2626;"><strong>${ca.filter((a) => a.status === 'absent').length}</strong></td>
                  <td class="num">${cl.length}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>🕒 ${en ? 'Audit Log (Recent Actions)' : 'လုပ်ဆောင်ချက် မှတ်တမ်း (Audit Log)'}</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Time' : 'အချိန်'}</th><th>${en ? 'Actor' : 'လုပ်ဆောင်သူ'}</th><th>${en ? 'Action' : 'လုပ်ဆောင်ချက်'}</th><th>${en ? 'Target' : 'အကြောင်းအရာ'}</th></tr></thead>
          <tbody>
            ${store.state.audits.length === 0 ? `<tr><td colspan="4" style="text-align:center; color:#64748b;">${en ? 'No audit entries yet.' : 'မှတ်တမ်း မရှိသေးပါ'}</td></tr>` : ''}
            ${store.state.audits.slice(0, 30).map((au) => `
              <tr>
                <td style="font-size:11px;">${escapeHtml(formatTimestamp(au.ts))}</td>
                <td style="font-size:11px;">${escapeHtml(au.actorEmail || '')} (${escapeHtml(au.actorRole || '')})</td>
                <td><code>${escapeHtml(au.action || '')}</code></td>
                <td style="font-size:11.5px;">${escapeHtml(au.target || '')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#or-filter').onclick = () => {
    ui.repStart = el.querySelector('#or-start').value || monthStartISO();
    ui.repEnd = el.querySelector('#or-end').value || todayISO();
    renderOwnerReports(el, { store, lang, toast });
  };
  el.querySelector('#or-excel').onclick = async () => {
    try {
      await exportSchoolExcel(store, ui.repStart, ui.repEnd);
      toast(en ? 'Excel report exported!' : 'Excel ဖိုင် ထုတ်ပြီးပါပြီ');
    } catch (e) {
      toast(`Error: ${e.message || e}`);
    }
  };
}

// ============================================================================
// 9. School Profile Settings, Alert Preferences & Owner-Only Renewal Card
// ============================================================================
function renderOwnerSettings(el, { store, lang, toast, navigate, openNotiCenter }) {
  const en = lang === 'en';
  const tn = store.profile?.tenant || {};
  const expired = isTenantExpired(tn);
  const prefs = loadNotiPrefs();

  el.innerHTML = `
    ${renderOwnerRenewalCardHTML(lang)}

    <div class="grid-2">
      <div class="card">
        <div class="card-title">
          <span>🏫 ${en ? 'School Profile & Policy' : 'ကျောင်းအချက်အလက်နှင့် ဆက်တင်'}</span>
          <span class="badge ${expired ? 'badge-expired' : 'badge-ok'}">${en ? 'Valid until' : 'သက်တမ်း'}: ${escapeHtml(tn.expireDate || '-')}</span>
        </div>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="field full"><label>${en ? 'School Name' : 'ကျောင်းအမည်'}</label><input id="oset-name" value="${escapeHtml(tn.schoolName || '')}" /></div>
          <div class="field"><label>${en ? 'Office Phone' : 'ရုံးခန်းဖုန်း'}</label><input id="oset-phone" value="${escapeHtml(tn.contactPhone || '')}" /></div>
          <div class="field"><label>${en ? 'Academic Year' : 'ပညာသင်နှစ်'}</label><input id="oset-year" value="${escapeHtml(tn.academicYear || '2026-2027')}" /></div>
          <div class="field"><label>${en ? 'Default Office Hours' : 'မူလ ဆက်သွယ်နိုင်ချိန်'}</label><input id="oset-hours" value="${escapeHtml(tn.defaultOfficeHours || '08:00 AM - 04:30 PM')}" /></div>
          <div class="field"><label>${en ? 'Escalate Leave After (days)' : 'ရက်ရှည်ခွင့် ပိုင်ရှင်လွှဲရက်'}</label><input id="oset-esc" type="number" min="1" max="30" value="${Number(tn.escalationDays || 3)}" /></div>
          <div class="field full"><label>${en ? 'School Address' : 'ကျောင်းလိပ်စာ'}</label><input id="oset-addr" value="${escapeHtml(tn.address || '')}" /></div>
        </div>
        <button id="oset-save" class="btn btn-primary btn-block">💾 ${escapeHtml(t('save', lang))}</button>
      </div>

      <div class="card">
        <div class="card-title"><span>🔔 ${en ? 'Notifications & Help' : 'Notification ဆက်တင်နှင့် လမ်းညွှန်'}</span></div>
        <div id="oset-perm-status" class="note-box">...</div>
        <div style="display:flex; flex-direction:column; gap:8px; font-size:12.5px; margin-bottom:11px;">
          <label style="display:flex; align-items:center; gap:7px; cursor:pointer;"><input id="oset-snd" type="checkbox" ${prefs.soundEnabled ? 'checked' : ''} style="width:auto;" /> ${escapeHtml(t('soundOn', lang))}</label>
          <label style="display:flex; align-items:center; gap:7px; cursor:pointer;"><input id="oset-vib" type="checkbox" ${prefs.vibrateEnabled ? 'checked' : ''} style="width:auto;" /> ${escapeHtml(t('vibOn', lang))}</label>
        </div>
        <div style="display:flex; flex-direction:column; gap:7px;">
          <button id="oset-enable-noti" class="btn btn-teal btn-sm" style="display:none;">${escapeHtml(t('enableNoti', lang))}</button>
          <button id="oset-test-noti" class="btn btn-gold btn-sm">${escapeHtml(t('testNoti', lang))}</button>
          <button id="oset-open-nc" class="btn btn-outline btn-sm">🔔 ${escapeHtml(t('notiBell', lang))}</button>
          <button id="oset-open-guide" class="btn btn-outline btn-sm">📖 ${escapeHtml(t('guideBtn', lang))}</button>
        </div>
      </div>
    </div>
  `;

  bindGuideEvents(el, toast, 'owner', lang);

  const permBox = el.querySelector('#oset-perm-status');
  const enBtn = el.querySelector('#oset-enable-noti');
  const refreshPerm = async () => {
    const st = await getNotiPermissionStatus();
    if (st === 'granted') {
      permBox.textContent = t('notiReady', lang);
      enBtn.style.display = 'none';
    } else if (st === 'web') {
      permBox.textContent = t('notiWebNote', lang);
      enBtn.style.display = 'none';
    } else {
      permBox.textContent = t('notiDenied', lang);
      enBtn.style.display = 'inline-flex';
    }
  };
  refreshPerm();

  enBtn.onclick = async () => {
    await initSchoolNotifications({ onTap: (ex) => navigate(ex?.targetTab || 'dash') });
    await refreshPerm();
  };
  el.querySelector('#oset-snd').onchange = (e) => saveNotiPrefs({ soundEnabled: e.target.checked });
  el.querySelector('#oset-vib').onchange = (e) => saveNotiPrefs({ vibrateEnabled: e.target.checked });
  el.querySelector('#oset-test-noti').onclick = () => triggerLocalTestNotification(store.profile, () => navigate('cal'));
  el.querySelector('#oset-open-nc').onclick = () => openNotiCenter();
  el.querySelector('#oset-open-guide').onclick = () => navigate('guide');

  el.querySelector('#oset-save').onclick = () => {
    const schoolName = el.querySelector('#oset-name').value.trim();
    if (!schoolName) return toast(en ? 'Enter school name' : 'ကျောင်းအမည် ထည့်ပါ');
    store.updateTenantMeta({
      schoolName,
      contactPhone: el.querySelector('#oset-phone').value.trim(),
      academicYear: el.querySelector('#oset-year').value.trim() || '2026-2027',
      defaultOfficeHours: el.querySelector('#oset-hours').value.trim() || '08:00 AM - 04:30 PM',
      escalationDays: Math.max(1, Number(el.querySelector('#oset-esc').value || 3)),
      address: el.querySelector('#oset-addr').value.trim()
    });
    store.logAudit('settings_updated', schoolName);
    toast(en ? '✅ School settings saved' : '✅ ကျောင်းဆက်တင်များ သိမ်းဆည်းပြီးပါပြီ');
  };
}

// END OF src/owner.js
