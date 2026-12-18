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
  renderSchoolOfficeCardHTML,
  bindGuideEvents
} from './guide.js';
import {
  DEFAULT_OPERATOR_PERMS,
  toIntMMK,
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
  validateEmailStrict,
  validateMyanmarPhone,
  validatePositiveAmount,
  validateDateRange,
  hashPassword,
  isOwnerOnly,
  canOperatorDo,
  getEffectiveRate,
  checkDuplicatePayment,
  computeMasterLedger,
  openPrintableReceiptModal,
  compressImageToDataUrl,
  exportSchoolExcel
} from './core.js';

// ============================================================================
// Simple Intl School v2.0 — Owner & Operator Dashboard (src/owner.js)
//   - Role-Aware Admin Shell: Owner (full) & Operator (Permission Matrix)
//   - Owner-Only Guards: Operator Management, School KPay/Bank Accounts,
//     Final Payroll Payout, Policy/Cut-off Settings
//   - Substitute Teacher Assignment & Drop-off/Pick-up Admin Sync Log
//   - Fee & Payroll Effective Date Versioning, Integer MMK, Duplicate Guard,
//     Pending -> Verified -> Paid Workflow, Printable PDF Receipts/Slips
//   - Master Financial Ledger, Soft-Delete Trash & Restore, Immutable Audit Log
// ============================================================================

const ui = {
  stuSearch: '',
  stuClass: 'ALL',
  staffSearch: '',
  leaveFilter: 'pending',   // 'pending' | 'escalated' | 'teacher' | 'approved' | 'rejected' | 'all'
  leaveSearch: '',
  attClassId: '',
  attDate: todayISO(),
  evKindFilter: 'all',
  evDraftPhoto: '',
  feeFilter: 'all',         // 'all' | 'pending' | 'verified' | 'paid'
  feeSearch: '',
  payPeriod: todayISO().slice(0, 7),
  ledgerStart: monthStartISO(),
  ledgerEnd: todayISO(),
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

function renderNoPermissionCard(permLabel, lang) {
  const en = lang === 'en';
  return `
    <div class="card" style="border-left:5px solid #dc2626; background:#fff5f5;">
      <div class="card-title" style="color:#991b1b;">🔒 ${en ? 'Access Restricted' : 'လုပ်ပိုင်ခွင့် ကန့်သတ်ထားပါသည်'}</div>
      <p style="font-size:13px; color:#334155;">
        ${en
          ? `Your Operator account does not have permission for "${permLabel}". Please ask the School Owner to enable it in the Permission Matrix.`
          : `သင့် Operator အကောင့်တွင် "${permLabel}" အတွက် လုပ်ပိုင်ခွင့် ပိတ်ထားပါသည်။ ကျောင်းပိုင်ရှင်ထံ Permission Matrix တွင် ဖွင့်ပေးရန် တောင်းဆိုပါ။`}
      </p>
    </div>
  `;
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
      <div style="margin-top:8px; font-size:11.5px; color:#64748b;">${en ? 'Compressed preview' : 'ပူးတွဲပုံ ပြသမှု'}</div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#imgpv-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

function syncParentMemberDocs(store, studentId, nextEmails, prevEmails = []) {
  const cleanNext = new Set((nextEmails || []).map(sanitizeEmail).filter((e) => e.includes('@')));
  const cleanPrev = new Set((prevEmails || []).map(sanitizeEmail).filter((e) => e.includes('@')));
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
        email: em, loginId: em, displayName: em.split('@')[0],
        role: 'parent', active: true, deleted: false, phone: '', classIds: [], studentIds: [studentId]
      }, true);
    }
  });
  cleanPrev.forEach((em) => {
    if (cleanNext.has(em)) return;
    const existing = store.state.members.find((m) => sanitizeEmail(m.email) === em);
    if (existing && Array.isArray(existing.studentIds) && existing.studentIds.includes(studentId)) {
      store.put('members', em, { ...existing, studentIds: existing.studentIds.filter((id) => id !== studentId) }, true);
    }
  });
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

// ============================================================================
// Main Entry Router for Owner & Operator Tabs
// ============================================================================
export function renderOwnerTab(el, ctx) {
  const { tab, store, lang } = ctx;
  const prof = store.profile;

  if (tab === 'dash') return renderOwnerDashboard(el, ctx);
  if (tab === 'students') {
    if (!canOperatorDo(prof, 'students')) { el.innerHTML = renderNoPermissionCard(t('tabStudents', lang), lang); return; }
    return renderOwnerStudents(el, ctx);
  }
  if (tab === 'staff') {
    if (!canOperatorDo(prof, 'staff')) { el.innerHTML = renderNoPermissionCard(t('tabStaff', lang), lang); return; }
    return renderOwnerStaff(el, ctx);
  }
  if (tab === 'leaves') {
    if (!canOperatorDo(prof, 'leaves')) { el.innerHTML = renderNoPermissionCard(t('tabLeaves', lang), lang); return; }
    return renderOwnerLeaves(el, ctx);
  }
  if (tab === 'att') {
    if (!canOperatorDo(prof, 'attendance')) { el.innerHTML = renderNoPermissionCard(t('tabAtt', lang), lang); return; }
    return renderOwnerAttendance(el, ctx);
  }
  if (tab === 'cal') {
    if (!canOperatorDo(prof, 'calendar')) { el.innerHTML = renderNoPermissionCard(t('tabCal', lang), lang); return; }
    return renderOwnerCalendar(el, ctx);
  }
  if (tab === 'fees') {
    if (!canOperatorDo(prof, 'fees')) { el.innerHTML = renderNoPermissionCard(t('tabFees', lang), lang); return; }
    return renderOwnerFees(el, ctx);
  }
  if (tab === 'payroll') {
    if (!canOperatorDo(prof, 'expenses')) { el.innerHTML = renderNoPermissionCard(t('tabPayroll', lang), lang); return; }
    return renderOwnerPayrollExpenses(el, ctx);
  }
  if (tab === 'ledger') {
    if (!canOperatorDo(prof, 'reports')) { el.innerHTML = renderNoPermissionCard(t('tabLedger', lang), lang); return; }
    return renderOwnerMasterLedger(el, ctx);
  }
  if (tab === 'report') {
    if (!canOperatorDo(prof, 'reports')) { el.innerHTML = renderNoPermissionCard(t('tabReport', lang), lang); return; }
    return renderOwnerReports(el, ctx);
  }
  if (tab === 'settings') return renderOwnerSettings(el, ctx);
  return renderOwnerDashboard(el, ctx);
}

// ============================================================================
// 1. Executive Dashboard (KPIs, Drop-off Sync, Pending Leaves, Master Balance)
// ============================================================================
function renderOwnerDashboard(el, { store, lang, toast, navigate }) {
  const en = lang === 'en';
  const today = todayISO();
  const students = store.getActiveList('students');
  const classes = store.getActiveList('classes');
  const todayAtt = store.getActiveList('attendance').filter((a) => a.date === today);
  const presentToday = todayAtt.filter((a) => a.status === 'present' || a.status === 'late').length;
  const attRate = students.length > 0 && todayAtt.length > 0
    ? `${Math.round((presentToday / todayAtt.length) * 100)}%`
    : (en ? 'Pending' : 'မမှတ်ရသေး');

  const pendingLeaves = store.getActiveList('leaves').filter((l) => l.status === 'pending' || l.status === 'escalated');
  const todayDropoffs = store.getActiveList('dropoffs').filter((d) => d.date === today);
  const syncedDrops = todayDropoffs.filter((d) => d.syncedToAdmin).length;
  const ledger = computeMasterLedger(store, monthStartISO(), today);
  const activeSubs = store.getActiveSubstitutes(today);

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card" style="cursor:pointer;" id="od-go-att">
        <div class="kpi-label">${en ? 'Today Attendance' : 'ယနေ့ ကျောင်းတက်နှုန်း'}</div>
        <div class="kpi-val">${escapeHtml(attRate)}</div>
        <div style="font-size:10.5px; color:#64748b;">${en ? `Drop-off Sync: ${syncedDrops}/${todayDropoffs.length}` : `ကြို/ပို့ Sync: ${syncedDrops}/${todayDropoffs.length}`}</div>
      </div>
      <div class="kpi-card danger" style="cursor:pointer;" id="od-go-leaves">
        <div class="kpi-label">${en ? 'Pending Leaves' : 'စစ်ဆေးရန် ခွင့်စာ'}</div>
        <div class="kpi-val" style="color:${pendingLeaves.length > 0 ? '#dc2626' : '#0f2957'};">${pendingLeaves.length}</div>
        <div style="font-size:10.5px; color:#64748b;">${en ? `Active Substitutes: ${activeSubs.length}` : `ယာယီဆရာမ: ${activeSubs.length} ဦး`}</div>
      </div>
      <div class="kpi-card teal" style="cursor:pointer;" id="od-go-stu">
        <div class="kpi-label">${en ? 'Students / Classes' : 'ကျောင်းသား / အတန်း'}</div>
        <div class="kpi-val">${students.length}</div>
        <div style="font-size:10.5px; color:#64748b;">${classes.length} ${en ? 'classes' : 'တန်း'} · ${en ? 'Cutoff' : 'Cut-off'} ${escapeHtml(store.profile?.tenant?.attendanceCutoffTime || '09:30')}</div>
      </div>
      <div class="kpi-card gold" style="cursor:pointer;" id="od-go-ledger">
        <div class="kpi-label">${en ? 'Month Net Balance' : 'ယခုလ အသားတင်လက်ကျန်'}</div>
        <div class="kpi-val" style="font-size:14.5px; color:${ledger.netBalance >= 0 ? '#0f766e' : '#dc2626'};">${formatKs(ledger.netBalance)}</div>
        <div style="font-size:10.5px; color:#64748b;">${en ? 'In' : 'ဝင်'}: ${formatKs(ledger.totalIncome)}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><span>⚡ ${en ? 'Quick Actions' : 'အမြန်လုပ်ဆောင်ရန်'}</span></div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">
          <button class="btn btn-sm btn-primary" id="od-q-att">✅ ${en ? 'Attendance & Drop-off' : 'ကျောင်းတက် & ကြို/ပို့'}</button>
          <button class="btn btn-sm btn-teal" id="od-q-fees">💳 ${en ? 'Verify KPay / Cash' : 'ကျောင်းလခ စစ်ဆေး'}</button>
          <button class="btn btn-sm btn-gold" id="od-q-pay">💵 ${en ? 'Payroll & Expenses' : 'လစာ & အသုံးစရိတ်'}</button>
          <button class="btn btn-sm btn-purple" id="od-q-cal">🎉 ${en ? 'Activity / Holiday' : 'Activity / ပိတ်ရက်'}</button>
          <button class="btn btn-sm btn-outline" id="od-q-rep">📥 ${en ? 'Excel & Trash' : 'Excel & Trash'}</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>📝 ${en ? 'Pending Leaves (Student & Teacher)' : 'စစ်ဆေးရန် ခွင့်တိုင်စာများ'}</span>
          <button class="btn btn-xs btn-outline" id="od-all-leaves">${en ? 'View All' : 'အားလုံး'}</button>
        </div>
        ${pendingLeaves.length === 0
          ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'No pending leave requests ✅' : 'စစ်ဆေးရန်ကျန် ခွင့်စာ မရှိပါ ✅'}</p>`
          : pendingLeaves.slice(0, 5).map((l) => {
            const label = l.isTeacherLeave ? `👩‍🏫 ${l.teacherName || l.teacherEmail}` : `🎒 ${store.getStudentById(l.studentId)?.name || l.studentId}`;
            return `
              <div class="roll-row">
                <div style="min-width:0; flex:1;">
                  <strong>${escapeHtml(label)}</strong>
                  <span class="badge ${l.status === 'escalated' ? 'badge-expired' : 'badge-pending'}" style="margin-left:4px;">${l.status === 'escalated' ? (en ? 'ESCALATED' : 'ပိုင်ရှင်ထံလွှဲ') : escapeHtml(t('pending', lang))}</span>
                  <div style="font-size:11.5px; color:#64748b;">${escapeHtml(l.startDate)}${l.endDate && l.endDate !== l.startDate ? ` ~ ${escapeHtml(l.endDate)}` : ''} · ${escapeHtml(labelLeaveType(l.type, en))}</div>
                </div>
                <div style="display:flex; gap:4px;">
                  <button class="btn btn-xs btn-teal" data-od-app="${escapeHtml(l.id)}">✓</button>
                  <button class="btn btn-xs btn-danger" data-od-rej="${escapeHtml(l.id)}">✕</button>
                </div>
              </div>
            `;
          }).join('')}
      </div>
    </div>
  `;

  el.querySelector('#od-go-att').onclick = () => navigate('att');
  el.querySelector('#od-go-leaves').onclick = () => navigate('leaves');
  el.querySelector('#od-go-stu').onclick = () => navigate('students');
  el.querySelector('#od-go-ledger').onclick = () => navigate('ledger');
  el.querySelector('#od-q-att').onclick = () => navigate('att');
  el.querySelector('#od-q-fees').onclick = () => navigate('fees');
  el.querySelector('#od-q-pay').onclick = () => navigate('payroll');
  el.querySelector('#od-q-cal').onclick = () => navigate('cal');
  el.querySelector('#od-q-rep').onclick = () => navigate('report');
  el.querySelector('#od-all-leaves').onclick = () => navigate('leaves');

  el.querySelectorAll('[data-od-app]').forEach((b) => { b.onclick = () => decideLeave(store, b.dataset.odApp, 'approved', lang, toast); });
  el.querySelectorAll('[data-od-rej]').forEach((b) => { b.onclick = () => decideLeave(store, b.dataset.odRej, 'rejected', lang, toast); });
}

function decideLeave(store, leaveId, nextStatus, lang, toast) {
  const en = lang === 'en';
  const l = store.getActiveList('leaves').find((x) => x.id === leaveId);
  if (!l) return;
  const note = prompt(en ? 'Review note (optional):' : 'မှတ်ချက်တို (မထည့်လည်းရပါ):', nextStatus === 'approved' ? (en ? 'Approved' : 'ခွင့်ပြုပြီးပါပြီ') : '');
  if (note === null) return;
  const updated = { ...l, status: nextStatus, reviewedBy: store.profile.email, reviewedRole: store.profile.role, reviewedAt: Date.now(), reviewNote: String(note || '').trim() };
  store.put('leaves', l.id, updated, true);
  if (nextStatus === 'approved') markApprovedLeaveAttendance(store, updated);

  if (l.isTeacherLeave) {
    store.notify({
      category: 'leave',
      title: nextStatus === 'approved' ? (en ? 'Teacher Leave Approved' : 'ဆရာမ ခွင့်ပြုပြီး') : (en ? 'Teacher Leave Rejected' : 'ဆရာမ ခွင့်ငြင်းပယ်'),
      body: `${l.startDate} ~ ${l.endDate || l.startDate}${updated.reviewNote ? ` • ${updated.reviewNote}` : ''}`,
      targetRoles: ['teacher'],
      targetEmails: [sanitizeEmail(l.teacherEmail)],
      stepLabel: `${store.profile.role} → ဆရာမ`,
      targetTab: 'leaves',
      refId: l.id
    });
  } else {
    const stu = store.getStudentById(l.studentId);
    store.notify({
      category: 'leave',
      title: nextStatus === 'approved' ? (en ? `Leave Approved: ${stu?.name || ''}` : `ခွင့်ပြုပြီး: ${stu?.name || ''}`) : (en ? `Leave Rejected: ${stu?.name || ''}` : `ခွင့်ငြင်းပယ်: ${stu?.name || ''}`),
      body: `${l.startDate} ~ ${l.endDate || l.startDate}${updated.reviewNote ? ` • ${updated.reviewNote}` : ''}`,
      targetRoles: ['parent', 'teacher'],
      targetEmails: Array.from(new Set([...store.getParentEmailsForStudent(l.studentId), ...store.getTeacherEmailsForClass(l.classId)])),
      targetClassIds: [l.classId],
      targetStudentIds: [l.studentId],
      stepLabel: 'Admin → ဆရာမ → မိဘ',
      targetTab: 'leaves',
      refId: l.id
    });
  }
  store.logAudit(`leave_${nextStatus}`, l.isTeacherLeave ? (l.teacherEmail || l.id) : (store.getStudentById(l.studentId)?.name || l.studentId), updated.reviewNote);
  store.save();
  toast(nextStatus === 'approved' ? (en ? '✅ Approved' : '✅ ခွင့်ပြုပြီးပါပြီ') : (en ? 'Rejected' : 'ငြင်းပယ်ပြီးပါပြီ'));
}

// ============================================================================
// 2. Classes & Students Management (Soft Delete + Discount/Scholarship)
// ============================================================================
function renderOwnerStudents(el, { store, lang, toast }) {
  const en = lang === 'en';
  const classes = store.getActiveList('classes');
  const students = store.getActiveList('students');
  const teachers = store.getActiveList('members').filter((m) => m.role === 'teacher' && m.active !== false);

  el.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-title">🏫 ${en ? `Classes (${classes.length})` : `အတန်းခွဲများ (${classes.length})`}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Class Name *' : 'အတန်းအမည် *'}</label><input id="oc-name" placeholder="KG-B / Year 2-A" /></div>
          <div class="field"><label>${en ? 'Level' : 'အဆင့်'}</label><input id="oc-level" placeholder="Kindergarten / Primary" /></div>
          <div class="field"><label>${en ? 'Room' : 'အခန်း'}</label><input id="oc-room" placeholder="Room 102" /></div>
          <div class="field"><label>${en ? 'Office Hours' : 'ဆက်သွယ်ချိန်'}</label><input id="oc-hours" value="08:00 AM - 04:00 PM" /></div>
          <div class="field full">
            <label>${en ? 'Homeroom Teacher Gmail' : 'အတန်းပိုင်ဆရာမ Gmail'}</label>
            <input id="oc-teacher" list="oc-tlist" type="email" placeholder="teacher@gmail.com" />
            <datalist id="oc-tlist">${teachers.map((tr) => `<option value="${escapeHtml(tr.email)}">${escapeHtml(tr.displayName || '')}</option>`).join('')}</datalist>
          </div>
        </div>
        <button id="oc-add" class="btn btn-primary btn-sm">➕ ${en ? 'Add Class' : 'အတန်းအသစ်ထည့်မည်'}</button>
        <div class="table-wrap" style="margin-top:10px;">
          <table>
            <thead><tr><th>${en ? 'Class' : 'အတန်း'}</th><th>${en ? 'Teacher' : 'ဆရာမ'}</th><th>${en ? 'Students' : 'ဦးရေ'}</th><th></th></tr></thead>
            <tbody>
              ${classes.map((c) => `
                <tr>
                  <td><strong>${escapeHtml(c.name)}</strong></td>
                  <td style="font-size:11px;">${escapeHtml(c.teacherEmail || '-')}</td>
                  <td>${students.filter((s) => s.classId === c.id).length}</td>
                  <td><button class="btn btn-xs btn-danger" data-cls-del="${escapeHtml(c.id)}">🗑️</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-title">🎒 ${en ? 'Add Student' : 'ကျောင်းသားအသစ် ထည့်သွင်းရန်'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Name *' : 'အမည် *'}</label><input id="os-name" placeholder="Mg Htet Aung" /></div>
          <div class="field"><label>${en ? 'Roll / Code' : 'Roll No. / ကုဒ်'}</label><input id="os-code" placeholder="SIS-003" /></div>
          <div class="field"><label>${en ? 'Class *' : 'အတန်း *'}</label><select id="os-class">${classes.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}</select></div>
          <div class="field"><label>${en ? 'Discount / Scholarship (Ks)' : 'လျှော့ငွေ / Scholarship (Ks)'}</label><input id="os-disc" type="number" value="0" /></div>
          <div class="field full"><label>${en ? 'Parent Gmail(s) — comma separated' : 'မိဘ Gmail များ (ကော်မာခံထည့်ပါ)'}</label><input id="os-parents" placeholder="mother@gmail.com, father@gmail.com" /></div>
          <div class="field"><label>${en ? 'Allergies' : 'Allergy'}</label><input id="os-allergy" placeholder="Peanut / None" /></div>
          <div class="field"><label>${en ? 'Emergency Phone' : 'အရေးပေါ်ဖုန်း'}</label><input id="os-phone" placeholder="09xxxxxxxxx" /></div>
        </div>
        <button id="os-add" class="btn btn-teal btn-sm">➕ ${en ? 'Save Student' : 'ကျောင်းသားသိမ်းမည်'}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>📋 ${en ? `Students (${students.length})` : `ကျောင်းသားစာရင်း (${students.length} ဦး)`}</span>
        <select id="stu-cls-filter" style="padding:5px 8px; border-radius:8px; border:1.5px solid #cbd5e1; font-size:12px;">
          <option value="ALL">${en ? 'All Classes' : 'အတန်းအားလုံး'}</option>
          ${classes.map((c) => `<option value="${escapeHtml(c.id)}" ${ui.stuClass === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="field" style="margin-bottom:8px;"><input id="stu-search-inp" type="text" placeholder="🔍 ${escapeHtml(t('search', lang))}" value="${escapeHtml(ui.stuSearch)}" /></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Code</th><th>${en ? 'Name' : 'အမည်'}</th><th>${en ? 'Class' : 'အတန်း'}</th><th>${en ? 'Parent Gmail' : 'မိဘ Gmail'}</th><th class="num">${en ? 'Discount' : 'လျှော့ငွေ'}</th><th></th></tr></thead>
          <tbody id="owner-stu-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  function drawStudents() {
    const tb = el.querySelector('#owner-stu-tbody');
    if (!tb) return;
    const q = ui.stuSearch.trim().toLowerCase();
    const list = students.filter((s) => {
      if (ui.stuClass !== 'ALL' && s.classId !== ui.stuClass) return false;
      if (!q) return true;
      return `${s.studentCode || ''} ${s.name} ${(s.parentEmails || []).join(' ')}`.toLowerCase().includes(q);
    });
    tb.innerHTML = list.length === 0
      ? `<tr><td colspan="6" style="text-align:center; color:#64748b;">${en ? 'No students' : 'ကျောင်းသား မတွေ့ပါ'}</td></tr>`
      : list.map((s) => `
        <tr>
          <td><code>${escapeHtml(s.studentCode || '-')}</code></td>
          <td><strong>${escapeHtml(s.name)}</strong>${s.allergies ? ` <span class="badge badge-allergy">⚠️</span>` : ''}</td>
          <td>${escapeHtml(store.getClassName(s.classId))}</td>
          <td style="font-size:11px;">${escapeHtml((s.parentEmails || []).join(', ') || '-')}</td>
          <td class="num">${toIntMMK(s.discountAmount) > 0 ? formatKs(s.discountAmount) : '-'}</td>
          <td><button class="btn btn-xs btn-danger" data-stu-del="${escapeHtml(s.id)}">🗑️</button></td>
        </tr>
      `).join('');

    tb.querySelectorAll('[data-stu-del]').forEach((b) => {
      b.onclick = () => {
        const s = store.getStudentById(b.dataset.stuDel);
        if (!s || !confirm(en ? `Move "${s.name}" to Trash?` : `"${s.name}" ကို အမှိုက်ပုံးထဲ ရွှေ့မည်လား?`)) return;
        store.softDelete('students', s.id, s.name);
        toast(en ? 'Moved to Trash (recoverable)' : 'အမှိုက်ပုံးထဲ ရွှေ့ပြီးပါပြီ (ပြန်ယူနိုင်)');
      };
    });
  }

  el.querySelector('#oc-add').onclick = () => {
    const name = el.querySelector('#oc-name').value.trim();
    if (!name) return toast(en ? 'Enter class name' : 'အတန်းအမည် ထည့်ပါ');
    const teacherEmail = sanitizeEmail(el.querySelector('#oc-teacher').value);
    if (teacherEmail) {
      const err = validateEmailStrict(teacherEmail, lang);
      if (err) return toast(`⚠️ ${err}`);
    }
    const id = uid('cls');
    store.put('classes', id, {
      name, level: el.querySelector('#oc-level').value.trim(),
      room: el.querySelector('#oc-room').value.trim(),
      officeHours: el.querySelector('#oc-hours').value.trim() || '08:00 AM - 04:00 PM',
      teacherEmail, deleted: false
    }, true);
    store.logAudit('class_created', name);
    store.save();
    toast(en ? '✅ Class added' : '✅ အတန်း ထည့်ပြီးပါပြီ');
  };

  el.querySelectorAll('[data-cls-del]').forEach((b) => {
    b.onclick = () => {
      const c = store.getClassById(b.dataset.clsDel);
      if (!c || !confirm(en ? `Move "${c.name}" to Trash?` : `"${c.name}" ကို အမှိုက်ပုံးထဲ ရွှေ့မည်လား?`)) return;
      store.softDelete('classes', c.id, c.name);
      toast(en ? 'Moved to Trash' : 'အမှိုက်ပုံးထဲ ရွှေ့ပြီးပါပြီ');
    };
  });

  el.querySelector('#os-add').onclick = () => {
    const name = el.querySelector('#os-name').value.trim();
    const classId = el.querySelector('#os-class').value;
    const phone = el.querySelector('#os-phone').value.trim();
    const phoneErr = validateMyanmarPhone(phone, lang);
    if (phoneErr) return toast(`⚠️ ${phoneErr}`);
    if (!name || !classId) return toast(en ? 'Enter student name and class' : 'ကျောင်းသားအမည်နှင့် အတန်း ရွေးပါ');
    const parentEmails = parseEmails(el.querySelector('#os-parents').value);
    for (const em of parentEmails) {
      const eErr = validateEmailStrict(em, lang);
      if (eErr) return toast(`⚠️ ${em}: ${eErr}`);
    }
    const id = uid('stu');
    store.put('students', id, {
      studentCode: el.querySelector('#os-code').value.trim() || `SIS-${String(students.length + 1).padStart(3, '0')}`,
      name, classId, parentEmails,
      discountAmount: Math.max(0, toIntMMK(el.querySelector('#os-disc').value)),
      allergies: el.querySelector('#os-allergy').value.trim(),
      emergencyPhone: phone, deleted: false
    }, true);
    if (parentEmails.length) syncParentMemberDocs(store, id, parentEmails, []);
    store.logAudit('student_created', `${name} (${store.getClassName(classId)})`);
    store.save();
    toast(en ? '✅ Student saved' : '✅ ကျောင်းသား သိမ်းပြီးပါပြီ');
  };

  el.querySelector('#stu-cls-filter').onchange = (e) => { ui.stuClass = e.target.value; drawStudents(); };
  el.querySelector('#stu-search-inp').addEventListener('input', (e) => { ui.stuSearch = e.target.value; drawStudents(); });
  drawStudents();
}

// ============================================================================
// 3. Staff, Operator (Co-Admin Permission Matrix) & Parents (Unified ID+Pwd)
// ============================================================================
function renderOwnerStaff(el, { store, lang, toast }) {
  const en = lang === 'en';
  const isOwner = isOwnerOnly(store.profile);
  const classes = store.getActiveList('classes');
  const students = store.getActiveList('students');
  const members = store.getActiveList('members').filter((m) => m.role !== 'owner' && m.role !== 'founder');

  const permLabels = [
    ['students', en ? 'Students & Classes' : 'ကျောင်းသား & အတန်း'],
    ['staff', en ? 'Teachers & Parents' : 'ဆရာမ & မိဘ'],
    ['leaves', en ? 'Leaves & Substitute' : 'ခွင့် & Substitute'],
    ['attendance', en ? 'Attendance & Drop-off' : 'ကျောင်းတက် & ကြို/ပို့'],
    ['calendar', en ? 'Activities & Holidays' : 'Activity & ပိတ်ရက်'],
    ['fees', en ? 'Fees & KPay Verify' : 'ကျောင်းလခ စိစစ်'],
    ['expenses', en ? 'Payroll Draft & Expenses' : 'လစာပြင် & အသုံးစရိတ်'],
    ['reports', en ? 'Ledger & Reports' : 'Ledger & Report']
  ];

  el.innerHTML = `
    ${isOwner ? `
      <div class="card" style="border-left:5px solid #0f2957;">
        <div class="card-title">
          <span>🧑‍💼 ${en ? 'Appoint Operator / Co-Admin (Permission Matrix)' : 'App ကိုင်ဝန်ထမ်း (Operator) ခန့်အပ် & လုပ်ပိုင်ခွင့် သတ်မှတ်ရန်'}</span>
          <span class="badge badge-pending">${escapeHtml(t('ownerOnlyBadge', lang))}</span>
        </div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Operator Gmail *' : 'Operator Gmail *'}</label><input id="op-email" type="email" placeholder="operator@gmail.com" /></div>
          <div class="field"><label>${en ? 'Name *' : 'အမည် *'}</label><input id="op-name" placeholder="Daw Su Su" /></div>
          <div class="field"><label>${en ? 'Staff ID (optional)' : 'Login ID (ဥပမာ OP-01)'}</label><input id="op-id" placeholder="OP-01" /></div>
          <div class="field"><label>${en ? 'Password (ID+Pwd Login)' : 'Password (အနည်းဆုံး ၄ လုံး)'}</label><input id="op-pwd" type="password" placeholder="••••••" /></div>
        </div>
        <div style="font-size:11.5px; font-weight:700; color:#475569; margin-bottom:4px;">${en ? 'Permission Matrix (Owner-Only actions remain locked):' : 'Operator လုပ်ပိုင်ခွင့်ဘောင် (KPay ဘဏ်ပြင်ခြင်း/Final Payroll/Policy များကို ပိုင်ရှင်သာ လုပ်နိုင်):'}</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:10px;">
          ${permLabels.map(([k, lbl]) => `
            <label style="display:inline-flex; align-items:center; gap:5px; padding:4px 9px; border-radius:8px; border:1px solid #cbd5e1; background:#f8fafc; font-size:12px; cursor:pointer;">
              <input type="checkbox" class="op-perm-cb" value="${k}" checked style="width:auto;" /> ${escapeHtml(lbl)}
            </label>
          `).join('')}
        </div>
        <button id="op-save" class="btn btn-primary btn-sm">✅ ${en ? 'Save Operator Account' : 'Operator ခန့်အပ် သိမ်းဆည်းမည်'}</button>
      </div>
    ` : ''}

    <div class="grid-2">
      <div class="card">
        <div class="card-title">👩‍🏫 ${en ? 'Add Teacher (Google + ID/Password)' : 'ဆရာမအကောင့် ထည့်ရန် (Google + ID/Password)'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>Gmail *</label><input id="st-t-email" type="email" placeholder="teacher@gmail.com" /></div>
          <div class="field"><label>${en ? 'Name *' : 'အမည် *'}</label><input id="st-t-name" placeholder="Ms. Thida" /></div>
          <div class="field"><label>Staff ID</label><input id="st-t-id" placeholder="T-001" /></div>
          <div class="field"><label>Password</label><input id="st-t-pwd" type="password" placeholder="••••••" /></div>
          <div class="field"><label>${en ? 'Base Salary (Ks)' : 'ပုံသေလစာ (Ks)'}</label><input id="st-t-sal" type="number" placeholder="450000" /></div>
          <div class="field"><label>${en ? 'Office Hours' : 'ဆက်သွယ်ချိန်'}</label><input id="st-t-hours" value="08:00 AM - 04:30 PM" /></div>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:9px;">
          ${classes.map((c) => `<label style="display:inline-flex; align-items:center; gap:5px; padding:4px 8px; border:1px solid #cbd5e1; border-radius:8px; font-size:12px;"><input type="checkbox" class="st-t-cls" value="${escapeHtml(c.id)}" style="width:auto;" /> ${escapeHtml(c.name)}</label>`).join('')}
        </div>
        <button id="st-t-save" class="btn btn-primary btn-sm">✅ ${en ? 'Save Teacher' : 'ဆရာမ သိမ်းမည်'}</button>
      </div>

      <div class="card">
        <div class="card-title">👨‍👩‍👧 ${en ? 'Add Parent (Google + ID/Password)' : 'မိဘအကောင့် ထည့်ရန် (Google + ID/Password)'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>Gmail *</label><input id="st-p-email" type="email" placeholder="parent@gmail.com" /></div>
          <div class="field"><label>${en ? 'Name' : 'အမည်'}</label><input id="st-p-name" placeholder="Daw Aye" /></div>
          <div class="field"><label>Parent ID</label><input id="st-p-id" placeholder="P-001" /></div>
          <div class="field"><label>Password</label><input id="st-p-pwd" type="password" placeholder="••••••" /></div>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px; max-height:95px; overflow-y:auto; margin-bottom:9px;">
          ${students.map((s) => `<label style="display:inline-flex; align-items:center; gap:5px; padding:4px 8px; border:1px solid #cbd5e1; border-radius:8px; font-size:12px;"><input type="checkbox" class="st-p-stu" value="${escapeHtml(s.id)}" style="width:auto;" /> ${escapeHtml(s.name)}</label>`).join('')}
        </div>
        <button id="st-p-save" class="btn btn-teal btn-sm">✅ ${en ? 'Save Parent' : 'မိဘ သိမ်းမည်'}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>📋 ${en ? `Directory (${members.length})` : `ဝန်ထမ်းနှင့် မိဘစာရင်း (${members.length} ဦး)`}</span></div>
      <div class="field" style="margin-bottom:8px;"><input id="staff-search-inp" type="text" placeholder="🔍 ${escapeHtml(t('search', lang))}" value="${escapeHtml(ui.staffSearch)}" /></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Role</th><th>${en ? 'Name / ID' : 'အမည် / ID'}</th><th>Gmail</th><th>${en ? 'KPay / Salary' : 'KPay / လစာ'}</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody id="owner-staff-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  function drawMembers() {
    const tb = el.querySelector('#owner-staff-tbody');
    if (!tb) return;
    const q = ui.staffSearch.trim().toLowerCase();
    const list = members.filter((m) => !q || `${m.email} ${m.loginId || ''} ${m.displayName || ''} ${m.role}`.toLowerCase().includes(q));
    tb.innerHTML = list.length === 0
      ? `<tr><td colspan="6" style="text-align:center; color:#64748b;">${en ? 'No accounts yet' : 'အကောင့် မရှိသေးပါ'}</td></tr>`
      : list.map((m) => {
        const active = m.active !== false;
        const canEditThis = m.role !== 'operator' || isOwner;
        return `
          <tr>
            <td><span class="badge ${m.role === 'operator' ? 'badge-exam' : m.role === 'teacher' ? 'badge-activity' : 'badge-holiday'}">${escapeHtml(m.role)}</span></td>
            <td><strong>${escapeHtml(m.displayName || '-')}</strong><div style="font-size:10.5px; color:#64748b;">ID: ${escapeHtml(m.loginId || '-')}</div></td>
            <td style="font-size:11px;">${escapeHtml(m.email)}</td>
            <td style="font-size:11px;">${m.role === 'teacher' ? `${formatKs(m.baseSalary || 0)}${m.kpayPhone ? ` · KPay: ${escapeHtml(m.kpayPhone)}` : ''}` : '-'}</td>
            <td><span class="badge ${active ? 'badge-ok' : 'badge-expired'}">${active ? 'Active' : 'Paused'}</span></td>
            <td style="display:flex; gap:4px;">
              ${canEditThis ? `<button class="btn btn-xs btn-outline" data-mem-tog="${escapeHtml(m.email)}" data-cur="${active ? '1' : '0'}">${active ? (en ? 'Pause' : 'ပိတ်') : (en ? 'Activate' : 'ဖွင့်')}</button>` : `<span style="font-size:10.5px; color:#94a3b8;">🔒</span>`}
              ${canEditThis ? `<button class="btn btn-xs btn-danger" data-mem-del="${escapeHtml(m.email)}">🗑️</button>` : ''}
            </td>
          </tr>
        `;
      }).join('');

    tb.querySelectorAll('[data-mem-tog]').forEach((b) => {
      b.onclick = () => {
        const em = sanitizeEmail(b.dataset.memTog);
        const m = store.state.members.find((x) => sanitizeEmail(x.email) === em);
        if (!m) return;
        const nextActive = b.dataset.cur !== '1';
        store.put('members', em, { ...m, active: nextActive }, true);
        store.logAudit(nextActive ? 'member_activated' : 'member_paused', em);
        store.save();
        toast(nextActive ? '✅ Activated' : '⛔ Paused');
      };
    });
    tb.querySelectorAll('[data-mem-del]').forEach((b) => {
      b.onclick = () => {
        const em = sanitizeEmail(b.dataset.memDel);
        if (!confirm(en ? `Deactivate & move ${em} to Trash?` : `"${em}" ကို ဖျက်၍ အမှိုက်ပုံးထဲ ရွှေ့မည်လား?`)) return;
        store.softDelete('members', em, em);
        toast(en ? 'Moved to Trash' : 'အမှိုက်ပုံးထဲ ရွှေ့ပြီးပါပြီ');
      };
    });
  }

  if (isOwner && el.querySelector('#op-save')) {
    el.querySelector('#op-save').onclick = async () => {
      const em = sanitizeEmail(el.querySelector('#op-email').value);
      const name = el.querySelector('#op-name').value.trim();
      const loginId = sanitizeEmail(el.querySelector('#op-id').value) || em;
      const pwd = el.querySelector('#op-pwd').value.trim();
      const emailErr = validateEmailStrict(em, lang);
      if (emailErr) return toast(`⚠️ ${emailErr}`);
      if (!name) return toast(en ? 'Enter operator name' : 'Operator အမည် ထည့်ပါ');
      const perms = {};
      el.querySelectorAll('.op-perm-cb').forEach((cb) => { perms[cb.value] = cb.checked; });
      const prev = store.state.members.find((m) => sanitizeEmail(m.email) === em) || {};
      const payload = {
        ...prev, email: em, loginId, displayName: name, role: 'operator',
        active: true, deleted: false, operatorPermissions: perms, classIds: [], studentIds: []
      };
      if (pwd.length >= 4) payload.passwordHash = await hashPassword(pwd);
      store.put('members', em, payload, true);
      store.logAudit('operator_saved', `${name} (${em})`, JSON.stringify(perms));
      store.save();
      toast(en ? '✅ Operator saved with Permission Matrix' : '✅ Operator ခန့်အပ်ပြီး လုပ်ပိုင်ခွင့်ဘောင် သိမ်းပြီးပါပြီ');
    };
  }

  el.querySelector('#st-t-save').onclick = async () => {
    const em = sanitizeEmail(el.querySelector('#st-t-email').value);
    const name = el.querySelector('#st-t-name').value.trim();
    const loginId = sanitizeEmail(el.querySelector('#st-t-id').value) || em;
    const pwd = el.querySelector('#st-t-pwd').value.trim();
    const baseSalary = Math.max(0, toIntMMK(el.querySelector('#st-t-sal').value));
    const officeHours = el.querySelector('#st-t-hours').value.trim() || '08:00 AM - 04:30 PM';
    const classIds = Array.from(el.querySelectorAll('.st-t-cls:checked')).map((cb) => cb.value);
    const emailErr = validateEmailStrict(em, lang);
    if (emailErr) return toast(`⚠️ ${emailErr}`);
    if (!name) return toast(en ? 'Enter teacher name' : 'ဆရာမ အမည် ထည့်ပါ');
    const prev = store.state.members.find((m) => sanitizeEmail(m.email) === em) || {};
    const payload = {
      ...prev, email: em, loginId, displayName: name,
      role: prev.role === 'owner' ? 'owner' : 'teacher',
      active: true, deleted: false, officeHours, baseSalary, classIds, studentIds: prev.studentIds || []
    };
    if (pwd.length >= 4) payload.passwordHash = await hashPassword(pwd);
    store.put('members', em, payload, true);
    classIds.forEach((cid) => {
      const c = store.getClassById(cid);
      if (c) store.put('classes', cid, { ...c, teacherEmail: em, officeHours }, true);
    });
    store.logAudit('teacher_saved', `${name} (${em})`);
    store.save();
    toast(en ? '✅ Teacher saved' : '✅ ဆရာမအကောင့် သိမ်းပြီးပါပြီ');
  };

  el.querySelector('#st-p-save').onclick = async () => {
    const em = sanitizeEmail(el.querySelector('#st-p-email').value);
    const name = el.querySelector('#st-p-name').value.trim() || em.split('@')[0];
    const loginId = sanitizeEmail(el.querySelector('#st-p-id').value) || em;
    const pwd = el.querySelector('#st-p-pwd').value.trim();
    const studentIds = Array.from(el.querySelectorAll('.st-p-stu:checked')).map((cb) => cb.value);
    const emailErr = validateEmailStrict(em, lang);
    if (emailErr) return toast(`⚠️ ${emailErr}`);
    const prev = store.state.members.find((m) => sanitizeEmail(m.email) === em) || {};
    const payload = {
      ...prev, email: em, loginId, displayName: name,
      role: (prev.role === 'owner' || prev.role === 'operator' || prev.role === 'teacher') ? prev.role : 'parent',
      active: true, deleted: false, classIds: prev.classIds || [],
      studentIds: Array.from(new Set([...(prev.studentIds || []), ...studentIds]))
    };
    if (pwd.length >= 4) payload.passwordHash = await hashPassword(pwd);
    store.put('members', em, payload, true);
    studentIds.forEach((sid) => {
      const s = store.getStudentById(sid);
      if (s) {
        const pList = new Set([...(s.parentEmails || []).map(sanitizeEmail), em]);
        store.put('students', sid, { ...s, parentEmails: Array.from(pList) }, true);
      }
    });
    store.logAudit('parent_saved', `${name} (${em})`);
    store.save();
    toast(en ? '✅ Parent saved' : '✅ မိဘအကောင့် သိမ်းပြီးပါပြီ');
  };

  el.querySelector('#staff-search-inp').addEventListener('input', (e) => { ui.staffSearch = e.target.value; drawMembers(); });
  drawMembers();
}

// ============================================================================
// 4. Leaves & Substitute / Acting Teacher Assignment
// ============================================================================
function renderOwnerLeaves(el, { store, lang, toast }) {
  const en = lang === 'en';
  const classes = store.getActiveList('classes');
  const teachers = store.getActiveList('members').filter((m) => m.role === 'teacher' && m.active !== false);
  const subs = store.getActiveList('substitutes').sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="card" style="border-left:5px solid #0f766e;">
      <div class="card-title">🔄 ${en ? 'Assign Substitute / Acting Teacher' : 'ခွင့်ယူသော ဆရာမအစား ယာယီဆရာမ (Substitute) ခန့်အပ်ရန်'}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field"><label>${en ? 'Class *' : 'တာဝန်လွှဲမည့် အတန်း *'}</label><select id="sub-cls">${classes.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label>${en ? 'Absent Teacher' : 'ခွင့်ယူသူ ဆရာမ'}</label><select id="sub-orig">${teachers.map((tr) => `<option value="${escapeHtml(tr.email)}">${escapeHtml(tr.displayName || tr.email)}</option>`).join('')}</select></div>
        <div class="field"><label>${en ? 'Substitute Teacher *' : 'အစားထိုး ဆရာမ *'}</label><select id="sub-rep">${teachers.map((tr) => `<option value="${escapeHtml(tr.email)}">${escapeHtml(tr.displayName || tr.email)}</option>`).join('')}</select></div>
        <div class="field"><label>${en ? 'Start Date *' : 'စတင်ရက် *'}</label><input id="sub-start" type="date" value="${todayISO()}" /></div>
        <div class="field"><label>${en ? 'End Date *' : 'ပြီးဆုံးရက် *'}</label><input id="sub-end" type="date" value="${todayISO()}" /></div>
      </div>
      <button id="sub-save" class="btn btn-teal btn-sm">✅ ${en ? 'Assign Substitute' : 'ယာယီတာဝန် ခန့်အပ်မည်'}</button>

      ${subs.length > 0 ? `
        <div class="table-wrap" style="margin-top:10px;">
          <table>
            <thead><tr><th>${en ? 'Class' : 'အတန်း'}</th><th>${en ? 'Substitute' : 'အစားထိုးဆရာမ'}</th><th>${en ? 'Dates' : 'ရက်စွဲ'}</th><th></th></tr></thead>
            <tbody>
              ${subs.slice(0, 10).map((sb) => `
                <tr>
                  <td><strong>${escapeHtml(store.getClassName(sb.classId))}</strong></td>
                  <td style="font-size:11.5px;">${escapeHtml(sb.substituteTeacherEmail)}</td>
                  <td style="font-size:11.5px;">${escapeHtml(sb.startDate)} ~ ${escapeHtml(sb.endDate)}</td>
                  <td><button class="btn btn-xs btn-danger" data-sub-del="${escapeHtml(sb.id)}">✕</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}
    </div>

    <div class="card">
      <div class="card-title"><span>📝 ${en ? 'Leave Requests (Teacher & Student)' : 'ခွင့်တိုင်စာများ (ဆရာမ & ကျောင်းသား)'}</span></div>
      <div style="display:flex; gap:5px; overflow-x:auto; padding-bottom:6px; margin-bottom:8px;">
        <button class="ctx-chip ${ui.leaveFilter === 'pending' ? 'active' : ''}" data-lf="pending">${en ? 'Pending / Escalated' : 'စောင့်ဆိုင်း'}</button>
        <button class="ctx-chip ${ui.leaveFilter === 'teacher' ? 'active' : ''}" data-lf="teacher">${en ? 'Teacher Leaves' : 'ဆရာမ ခွင့်စာ'}</button>
        <button class="ctx-chip ${ui.leaveFilter === 'approved' ? 'active' : ''}" data-lf="approved">${escapeHtml(t('approved', lang))}</button>
        <button class="ctx-chip ${ui.leaveFilter === 'rejected' ? 'active' : ''}" data-lf="rejected">${escapeHtml(t('rejected', lang))}</button>
        <button class="ctx-chip ${ui.leaveFilter === 'all' ? 'active' : ''}" data-lf="all">${escapeHtml(t('filterAll', lang))}</button>
      </div>
      <div id="owner-leave-list"></div>
    </div>
  `;

  el.querySelector('#sub-save').onclick = () => {
    const classId = el.querySelector('#sub-cls').value;
    const originalTeacherEmail = sanitizeEmail(el.querySelector('#sub-orig').value);
    const substituteTeacherEmail = sanitizeEmail(el.querySelector('#sub-rep').value);
    const startDate = el.querySelector('#sub-start').value;
    const endDate = el.querySelector('#sub-end').value;
    const dErr = validateDateRange(startDate, endDate, lang);
    if (dErr) return toast(`⚠️ ${dErr}`);
    if (!classId || !substituteTeacherEmail) return toast(en ? 'Select class and substitute teacher' : 'အတန်းနှင့် အစားထိုးဆရာမ ရွေးပါ');
    const id = uid('sub');
    store.put('substitutes', id, {
      classId, originalTeacherEmail, substituteTeacherEmail, startDate, endDate,
      active: true, deleted: false, assignedBy: store.profile.email, createdAt: Date.now()
    }, true);
    store.notify({
      category: 'activity',
      title: en ? `Substitute Duty: ${store.getClassName(classId)}` : `ယာယီအတန်းတာဝန်: ${store.getClassName(classId)}`,
      body: `${startDate} ~ ${endDate}`,
      targetRoles: ['teacher'],
      targetEmails: [substituteTeacherEmail],
      stepLabel: 'Admin → Substitute Teacher',
      targetTab: 'att',
      refId: id
    });
    store.logAudit('substitute_assigned', `${store.getClassName(classId)} -> ${substituteTeacherEmail}`, `${startDate} ~ ${endDate}`);
    store.save();
    toast(en ? '✅ Substitute teacher assigned' : '✅ ယာယီဆရာမ ခန့်အပ်ပြီးပါပြီ');
  };

  el.querySelectorAll('[data-sub-del]').forEach((b) => {
    b.onclick = () => {
      store.softDelete('substitutes', b.dataset.subDel, 'substitute');
      toast(en ? 'Removed' : 'ဖယ်ရှားပြီးပါပြီ');
    };
  });

  function drawLeaves() {
    const listEl = el.querySelector('#owner-leave-list');
    if (!listEl) return;
    const rows = store.getActiveList('leaves')
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
      .filter((l) => {
        if (ui.leaveFilter === 'pending') return l.status === 'pending' || l.status === 'escalated';
        if (ui.leaveFilter === 'teacher') return l.isTeacherLeave === true;
        if (ui.leaveFilter === 'approved') return l.status === 'approved';
        if (ui.leaveFilter === 'rejected') return l.status === 'rejected';
        return true;
      });
    if (rows.length === 0) {
      listEl.innerHTML = `<p style="font-size:12.5px; color:#64748b; text-align:center; padding:14px 0;">${en ? 'No leave requests.' : 'ခွင့်တိုင်စာ မရှိပါ'}</p>`;
      return;
    }
    listEl.innerHTML = rows.map((l) => {
      const title = l.isTeacherLeave ? `👩‍🏫 ${l.teacherName || l.teacherEmail}` : `🎒 ${store.getStudentById(l.studentId)?.name || l.studentId} (${store.getClassName(l.classId)})`;
      const dCnt = daysBetweenInclusive(l.startDate, l.endDate);
      return `
        <div class="event-card ${l.status === 'escalated' ? 'urgent' : ''}">
          <div class="event-head">
            <div class="event-title">${escapeHtml(title)}</div>
            <span class="badge ${l.status === 'approved' ? 'badge-approved' : l.status === 'rejected' ? 'badge-rejected' : 'badge-pending'}">${escapeHtml(l.status)}</span>
          </div>
          <div class="event-meta">📅 ${escapeHtml(l.startDate)} ~ ${escapeHtml(l.endDate || l.startDate)} (${dCnt}d) · ${escapeHtml(labelLeaveType(l.type, en))}</div>
          <div class="event-body">${escapeHtml(l.reason || '-')}</div>
          <div class="event-actions">
            ${l.attachment ? `<button class="btn btn-xs btn-outline" data-lv-img="${escapeHtml(l.id)}">📎</button>` : ''}
            ${(l.status === 'pending' || l.status === 'escalated') ? `
              <button class="btn btn-xs btn-teal" data-lv-app="${escapeHtml(l.id)}">${escapeHtml(t('approve', lang))}</button>
              <button class="btn btn-xs btn-danger" data-lv-rej="${escapeHtml(l.id)}">${escapeHtml(t('reject', lang))}</button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
    listEl.querySelectorAll('[data-lv-img]').forEach((b) => {
      b.onclick = () => {
        const l = rows.find((x) => x.id === b.dataset.lvImg);
        if (l?.attachment) openImagePreviewModal(l.attachment, 'Attachment', lang);
      };
    });
    listEl.querySelectorAll('[data-lv-app]').forEach((b) => { b.onclick = () => decideLeave(store, b.dataset.lvApp, 'approved', lang, toast); });
    listEl.querySelectorAll('[data-lv-rej]').forEach((b) => { b.onclick = () => decideLeave(store, b.dataset.lvRej, 'rejected', lang, toast); });
  }

  el.querySelectorAll('[data-lf]').forEach((b) => {
    b.onclick = () => {
      ui.leaveFilter = b.dataset.lf;
      el.querySelectorAll('[data-lf]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      drawLeaves();
    };
  });
  drawLeaves();
}

// ============================================================================
// 5. Attendance Supervision & Daily Drop-off / Pick-up Sync Log
// ============================================================================
function renderOwnerAttendance(el, { store, lang, toast }) {
  const en = lang === 'en';
  const classes = store.getActiveList('classes');
  if (!ui.attClassId || !classes.some((c) => c.id === ui.attClassId)) ui.attClassId = classes[0]?.id || '';
  const classStudents = store.getActiveList('students').filter((s) => s.classId === ui.attClassId);
  const todayDrops = store.getActiveList('dropoffs').filter((d) => d.date === ui.attDate && (!ui.attClassId || d.classId === ui.attClassId));
  const cutoff = store.profile?.tenant?.attendanceCutoffTime || '09:30';

  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>🚗 ${en ? `Daily Drop-off & Pick-up Sync (${ui.attDate})` : `တစ်နေ့တာ ကျောင်းပို့ / လာကြို Sync စာရင်း (${ui.attDate})`}</span>
        <button id="oa-remind-cutoff" class="btn btn-xs btn-gold">🔔 ${en ? `Send Cut-off Reminder (${cutoff})` : `Cut-off Reminder ပို့ (${cutoff})`}</button>
      </div>
      <div class="form-grid" style="margin-bottom:9px;">
        <div class="field"><label>${en ? 'Class' : 'အတန်း'}</label><select id="oa-class">${classes.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === ui.attClassId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label>${en ? 'Date' : 'ရက်စွဲ'}</label><input id="oa-date" type="date" value="${escapeHtml(ui.attDate)}" /></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Student' : 'ကျောင်းသား'}</th><th>${en ? 'Drop-off' : 'ကျောင်းပို့'}</th><th>${en ? 'Pick-up' : 'လာကြို'}</th><th>${en ? 'Teacher Edit / Sync' : 'ဆရာမ Sync'}</th></tr></thead>
          <tbody>
            ${classStudents.length === 0 ? `<tr><td colspan="4" style="text-align:center; color:#64748b;">${en ? 'No students' : 'ကျောင်းသား မရှိပါ'}</td></tr>` : ''}
            ${classStudents.map((s) => {
              const d = todayDrops.find((x) => x.studentId === s.id);
              return `
                <tr>
                  <td><strong>${escapeHtml(s.name)}</strong></td>
                  <td><span class="badge ${d?.dropoffStatus === 'teacher_confirmed' ? 'badge-ok' : d?.dropoffStatus ? 'badge-pending' : 'badge-absent'}">${escapeHtml(d?.dropoffStatus || '-')}</span></td>
                  <td><span class="badge ${d?.pickupStatus === 'teacher_confirmed' ? 'badge-ok' : d?.pickupStatus ? 'badge-pending' : 'badge-absent'}">${escapeHtml(d?.pickupStatus || '-')}</span></td>
                  <td style="font-size:11px;">${d?.syncedToAdmin ? `✅ ${escapeHtml(formatTimestamp(d.syncedAt))}` : (en ? 'Waiting cut-off' : 'စောင့်ဆိုင်းဆဲ')}${d?.editNote ? ` · 📝 ${escapeHtml(d.editNote)}` : ''}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#oa-class').onchange = (e) => { ui.attClassId = e.target.value; renderOwnerAttendance(el, { store, lang, toast }); };
  el.querySelector('#oa-date').onchange = (e) => { ui.attDate = e.target.value || todayISO(); renderOwnerAttendance(el, { store, lang, toast }); };
  el.querySelector('#oa-remind-cutoff').onclick = () => {
    store.notify({
      category: 'urgent',
      title: en ? `⏰ Attendance Cut-off Reminder (${cutoff})` : `⏰ ကျောင်းတက်/ကြိုပို့ စာရင်းတင်ရန် သတိပေး (${cutoff})`,
      body: en ? 'Please review, confirm and submit today’s attendance & drop-off/pick-up list.' : 'ယနေ့ ကျောင်းတက်/ပျက်နှင့် ကြို/ပို့စာရင်းကို စစ်ဆေးအတည်ပြု၍ အမြန်တင်ပြပေးပါ။',
      targetRoles: ['teacher'],
      stepLabel: 'Admin → ဆရာမအားလုံး (Cut-off)',
      targetTab: 'att'
    });
    toast(en ? '🔔 Cut-off reminder sent to teachers' : '🔔 ဆရာမများထံ Cut-off Reminder ပို့ပြီးပါပြီ');
  };
}

// ============================================================================
// 6. Calendar: Activities, Holidays, Exams & Urgent Notices
// ============================================================================
function renderOwnerCalendar(el, { store, lang, toast }) {
  const en = lang === 'en';
  const classes = store.getActiveList('classes');
  const events = store.getActiveList('events').sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-title">📅 ${en ? 'Publish Activity / Holiday / Notice' : 'Activity၊ ကျောင်းပိတ်ရက်နှင့် အသိပေးစာ တင်ရန်'}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field"><label>${en ? 'Type' : 'အမျိုးအစား'}</label><select id="ev-kind"><option value="activity">🎉 Activity</option><option value="holiday">🏖️ Holiday</option><option value="exam">📘 Exam</option><option value="notice">📢 Notice</option><option value="urgent">🚨 Urgent</option></select></div>
        <div class="field"><label>${en ? 'Target' : 'အတန်း'}</label><select id="ev-scope"><option value="school">${en ? 'Whole School' : 'ကျောင်းတစ်ခုလုံး'}</option>${classes.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}</select></div>
        <div class="field full"><label>${en ? 'Title *' : 'ခေါင်းစဉ် *'}</label><input id="ev-title" placeholder="Sports Day / Term Break" /></div>
        <div class="field"><label>${en ? 'Start *' : 'စတင်ရက် *'}</label><input id="ev-start" type="date" value="${todayISO()}" /></div>
        <div class="field"><label>${en ? 'End' : 'ပြီးဆုံးရက်'}</label><input id="ev-end" type="date" value="${todayISO()}" /></div>
        <div class="field full"><label>${en ? 'Details' : 'အသေးစိတ်'}</label><textarea id="ev-desc"></textarea></div>
      </div>
      <label style="display:inline-flex; align-items:center; gap:5px; font-size:12px; margin-bottom:9px;"><input id="ev-rsvp" type="checkbox" style="width:auto;" /> ${en ? 'Require RSVP' : 'RSVP တောင်းခံမည်'}</label>
      <button id="ev-save" class="btn btn-primary btn-block">📣 ${en ? 'Publish & Notify' : 'တင်ပြီး Noti ပို့မည်'}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>📋 ${en ? `Published (${events.length})` : `ကြေညာပြီး (${events.length})`}</span></div>
      ${events.map((ev) => `
        <div class="event-card ${escapeHtml(ev.kind)}">
          <div class="event-head">
            <div class="event-title">${escapeHtml(ev.title)}</div>
            <span class="badge badge-activity">${labelEventKind(ev.kind, en)}</span>
          </div>
          <div class="event-meta">📅 ${escapeHtml(ev.startDate)} ~ ${escapeHtml(ev.endDate || ev.startDate)} · 🏫 ${escapeHtml(store.getClassName(ev.scope))}</div>
          <div class="event-body">${escapeHtml(ev.description || '')}</div>
          <div class="event-actions">
            <span class="badge badge-ok">👁️ ${Object.keys(ev.reads || {}).length}</span>
            <button class="btn btn-xs btn-danger" data-ev-del="${escapeHtml(ev.id)}" style="margin-left:auto;">🗑️</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;

  el.querySelector('#ev-save').onclick = () => {
    const title = el.querySelector('#ev-title').value.trim();
    const startDate = el.querySelector('#ev-start').value;
    const endDate = el.querySelector('#ev-end').value || startDate;
    const dErr = validateDateRange(startDate, endDate, lang);
    if (dErr) return toast(`⚠️ ${dErr}`);
    if (!title) return toast(en ? 'Enter title' : 'ခေါင်းစဉ် ထည့်ပါ');
    const kind = el.querySelector('#ev-kind').value;
    const scope = el.querySelector('#ev-scope').value;
    const id = uid('ev');
    store.put('events', id, {
      scope, kind, title, startDate, endDate, description: el.querySelector('#ev-desc').value.trim(),
      rsvpRequired: el.querySelector('#ev-rsvp').checked, rsvps: {}, reads: {},
      postedBy: store.profile.email, deleted: false, createdAt: Date.now()
    }, true);
    store.notify({
      category: kind === 'urgent' ? 'urgent' : kind === 'holiday' ? 'holiday' : 'activity',
      title: `${labelEventKind(kind, en)}: ${title}`,
      body: `${startDate} ~ ${endDate}`,
      targetRoles: ['teacher', 'parent'],
      targetClassIds: scope === 'school' ? [] : [scope],
      stepLabel: 'Admin → ဆရာမ → မိဘ',
      targetTab: 'cal',
      refId: id
    });
    store.logAudit('event_published', title);
    store.save();
    toast(en ? '📣 Published!' : '📣 တင်ပြီး Noti ပို့ပြီးပါပြီ');
  };

  el.querySelectorAll('[data-ev-del]').forEach((b) => {
    b.onclick = () => {
      store.softDelete('events', b.dataset.evDel, 'event');
      toast(en ? 'Moved to Trash' : 'အမှိုက်ပုံးထဲ ရွှေ့ပြီးပါပြီ');
    };
  });
}

// ============================================================================
// 7. School Fees, Effective Date Fee Rates, School KPay/Bank (Owner-Only) & Pending->Verified->Paid
// ============================================================================
function renderOwnerFees(el, { store, lang, toast }) {
  const en = lang === 'en';
  const isOwner = isOwnerOnly(store.profile);
  const classes = store.getActiveList('classes');
  const students = store.getActiveList('students');
  const banks = store.getActiveList('bank_accounts');
  const feeRates = store.getActiveList('rate_versions').filter((r) => r.targetType === 'class_fee');
  const fees = store.getActiveList('fees');

  el.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-title">
          <span>🏦 ${en ? 'School KPay / Bank Accounts' : 'ကျောင်း၏ KPay / Bank အကောင့်များ'}</span>
          <span class="badge badge-pending">${escapeHtml(t('ownerOnlyBadge', lang))}</span>
        </div>
        ${isOwner ? `
          <div class="form-grid" style="margin-bottom:8px;">
            <div class="field"><label>${en ? 'Provider' : 'အမျိုးအစား'}</label><select id="bk-prov"><option value="KPay">KBZPay (KPay)</option><option value="WavePay">WavePay</option><option value="CB Bank">CB Bank</option><option value="AYA Bank">AYA Bank</option><option value="KBZ Bank">KBZ Bank</option></select></div>
            <div class="field"><label>${en ? 'Account Name *' : 'အကောင့်အမည် *'}</label><input id="bk-name" placeholder="Apex School" /></div>
            <div class="field full"><label>${en ? 'Phone / Account No. *' : 'ဖုန်း / အကောင့်နံပါတ် *'}</label><input id="bk-no" placeholder="09xxxxxxxxx" /></div>
          </div>
          <button id="bk-add" class="btn btn-primary btn-xs">➕ ${en ? 'Add Account' : 'အကောင့်ထည့်မည်'}</button>
        ` : `<p style="font-size:11.5px; color:#64748b;">${en ? 'Only School Owner can add or remove school payment accounts.' : 'ကျောင်းပိုင်ရှင်သာ KPay/Bank အကောင့် ထည့်/ဖျက်နိုင်ပါသည်။'}</p>`}
        <div style="margin-top:8px;">
          ${banks.length === 0 ? `<p style="font-size:12px; color:#64748b;">${en ? 'No accounts added' : 'မထည့်ရသေးပါ'}</p>` : banks.map((b) => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:5px 0; border-bottom:1px dashed #e2e8f0; font-size:12px;">
              <span><strong>${escapeHtml(b.provider)}</strong> · ${escapeHtml(b.accountName)} (<code>${escapeHtml(b.accountNo)}</code>)</span>
              ${isOwner ? `<button class="btn btn-xs btn-danger" data-bk-del="${escapeHtml(b.id)}">✕</button>` : ''}
            </div>
          `).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-title">📅 ${en ? 'Fee Rate Versioning (Effective Date)' : 'ကျောင်းလခနှုန်းထား သတ်မှတ်ခြင်း (Effective Date)'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Class' : 'အတန်း'}</label><select id="fr-cls">${classes.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}</select></div>
          <div class="field"><label>${en ? 'Amount (Ks) *' : 'နှုန်းထား (Ks) *'}</label><input id="fr-amt" type="number" placeholder="350000" /></div>
          <div class="field full"><label>${en ? 'Effective Date *' : 'စတင်သက်ရောက်မည့်ရက် *'}</label><input id="fr-eff" type="date" value="${todayISO()}" /></div>
        </div>
        <button id="fr-save" class="btn btn-teal btn-xs">💾 ${en ? 'Save New Rate Version' : 'နှုန်းထားဗားရှင်းအသစ် သိမ်းမည်'}</button>
        <div style="margin-top:8px; font-size:11.5px; color:#475569;">
          ${feeRates.slice(0, 5).map((r) => `<div>• <strong>${escapeHtml(store.getClassName(r.targetId))}</strong>: ${formatKs(r.amount)} (${en ? 'from' : 'မှစ'} ${escapeHtml(r.effectiveDate)})</div>`).join('')}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">💳 ${en ? 'Record Fee / Cash Receipt (Duplicate Protected)' : 'ကျောင်းလခ မှတ်တမ်းတင်ရန် (KPay / Bank / Cash)'}</div>
      <div class="form-grid" style="margin-bottom:8px;">
        <div class="field"><label>${en ? 'Student *' : 'ကျောင်းသား *'}</label><select id="fe-stu">${students.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(store.getClassName(s.classId))})</option>`).join('')}</select></div>
        <div class="field"><label>${en ? 'Month / Period *' : 'လ / Term *'}</label><input id="fe-period" value="${todayISO().slice(0, 7)}" /></div>
        <div class="field"><label>${en ? 'Method' : 'ပေးချေမှု'}</label><select id="fe-method"><option value="cash">Cash (ငွေသား)</option><option value="kpay">KPay</option><option value="bank">Bank Transfer</option></select></div>
        <div class="field"><label>${en ? 'Amount (Ks) *' : 'ကျသင့်ငွေ (Ks) *'}</label><input id="fe-amt" type="number" placeholder="Auto from Rate or type" /></div>
        <div class="field"><label>${en ? 'Paid Now (Ks)' : 'ယခုပေးငွေ (Ks)'}</label><input id="fe-paid" type="number" placeholder="0" /></div>
        <div class="field"><label>Tx Ref ID (KPay/Bank)</label><input id="fe-ref" placeholder="KPAY-123456" /></div>
      </div>
      <button id="fe-add" class="btn btn-primary btn-sm">➕ ${en ? 'Save Fee Record' : 'ကျောင်းလခ သိမ်းဆည်းမည်'}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>📋 ${en ? `Fee Workflow (${fees.length})` : `ကျောင်းလခ စာရင်း (${fees.length})`}</span></div>
      <div style="display:flex; gap:5px; margin-bottom:8px; flex-wrap:wrap;">
        ${['all', 'pending', 'verified', 'paid'].map((st) => `<button class="ctx-chip ${ui.feeFilter === st ? 'active' : ''}" data-ff="${st}">${escapeHtml(st.toUpperCase())}</button>`).join('')}
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Student' : 'ကျောင်းသား'}</th><th>Period</th><th>Method / Ref</th><th class="num">${en ? 'Paid / Amt' : 'ပေးပြီး / ကျသင့်'}</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody id="owner-fee-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  if (isOwner && el.querySelector('#bk-add')) {
    el.querySelector('#bk-add').onclick = () => {
      const accountName = el.querySelector('#bk-name').value.trim();
      const accountNo = el.querySelector('#bk-no').value.trim();
      if (!accountName || !accountNo) return toast(en ? 'Enter account name & number' : 'အကောင့်အမည်နှင့် နံပါတ် ထည့်ပါ');
      store.put('bank_accounts', uid('bk'), {
        provider: el.querySelector('#bk-prov').value, accountName, accountNo, deleted: false, createdAt: Date.now()
      }, true);
      store.logAudit('school_bank_added', `${accountName} (${accountNo})`);
      store.save();
      toast(en ? '✅ Account added' : '✅ အကောင့် ထည့်ပြီးပါပြီ');
    };
  }
  el.querySelectorAll('[data-bk-del]').forEach((b) => {
    b.onclick = () => {
      store.softDelete('bank_accounts', b.dataset.bkDel, 'bank_account');
      toast(en ? 'Removed' : 'ဖျက်ပြီးပါပြီ');
    };
  });

  el.querySelector('#fr-save').onclick = () => {
    const targetId = el.querySelector('#fr-cls').value;
    const amount = toIntMMK(el.querySelector('#fr-amt').value);
    const effectiveDate = el.querySelector('#fr-eff').value || todayISO();
    const aErr = validatePositiveAmount(amount, lang);
    if (aErr) return toast(`⚠️ ${aErr}`);
    store.put('rate_versions', uid('rv'), {
      targetType: 'class_fee', targetId, amount, effectiveDate, deleted: false, createdBy: store.profile.email, createdAt: Date.now()
    }, true);
    store.logAudit('fee_rate_version', `${store.getClassName(targetId)} = ${amount}`, `Effective: ${effectiveDate}`);
    store.save();
    toast(en ? '✅ New fee rate version saved (old records untouched)' : '✅ နှုန်းထားအသစ် သိမ်းပြီးပါပြီ (မှတ်တမ်းဟောင်းများ မထိခိုက်ပါ)');
  };

  el.querySelector('#fe-add').onclick = () => {
    const studentId = el.querySelector('#fe-stu').value;
    const periodKey = el.querySelector('#fe-period').value.trim() || todayISO().slice(0, 7);
    const paymentMethod = el.querySelector('#fe-method').value;
    const txRefId = el.querySelector('#fe-ref').value.trim();
    const stu = store.getStudentById(studentId);
    const eff = stu ? getEffectiveRate(feeRates, { targetType: 'class_fee', targetId: stu.classId, asOfDate: todayISO() }) : null;
    const rawAmt = toIntMMK(el.querySelector('#fe-amt').value) || Math.max(0, toIntMMK(eff?.amount) - toIntMMK(stu?.discountAmount));
    const paid = toIntMMK(el.querySelector('#fe-paid').value);
    const aErr = validatePositiveAmount(rawAmt, lang);
    if (aErr) return toast(`⚠️ ${aErr}`);

    const dup = checkDuplicatePayment(fees, { studentId, periodKey, txRefId });
    if (dup.duplicate) {
      return toast(dup.reason === 'txRefId'
        ? (en ? '❌ Duplicate Transaction Reference ID detected!' : '❌ ဤ Transaction Reference ID ကို အသုံးပြုပြီးသား ဖြစ်နေပါသည်')
        : (en ? '❌ Fee for this student & period is already Paid/Verified!' : '❌ ဤကျောင်းသား၏ ယခုလ ကျောင်းလခ ပေးပြီးသား ဖြစ်နေပါသည်'));
    }

    const status = paid >= rawAmt ? 'paid' : paid > 0 ? 'verified' : 'pending';
    store.put('fees', uid('fee'), {
      studentId, periodKey, term: periodKey, feeType: 'Tuition Fee',
      amount: rawAmt, paid, paymentMethod, txRefId, status,
      paidDate: paid > 0 ? todayISO() : '', dueDate: addDaysISO(todayISO(), 10),
      deleted: false, createdAt: Date.now()
    }, true);
    store.logAudit('fee_recorded', `${stu?.name || studentId} (${periodKey})`, `${paid}/${rawAmt} Ks (${paymentMethod})`);
    store.save();
    toast(en ? '✅ Fee saved' : '✅ ကျောင်းလခ သိမ်းဆည်းပြီးပါပြီ');
  };

  function drawFees() {
    const tb = el.querySelector('#owner-fee-tbody');
    if (!tb) return;
    const list = fees.filter((f) => ui.feeFilter === 'all' || (f.status || 'pending') === ui.feeFilter);
    tb.innerHTML = list.length === 0
      ? `<tr><td colspan="6" style="text-align:center; color:#64748b;">${en ? 'No records' : 'မှတ်တမ်း မရှိပါ'}</td></tr>`
      : list.map((f) => {
        const stu = store.getStudentById(f.studentId);
        const st = f.status || 'pending';
        return `
          <tr>
            <td><strong>${escapeHtml(stu?.name || f.studentId)}</strong></td>
            <td>${escapeHtml(f.periodKey || f.term || '-')}</td>
            <td style="font-size:11px;">${escapeHtml(f.paymentMethod || 'cash')}${f.txRefId ? ` · <code>${escapeHtml(f.txRefId)}</code>` : ''}</td>
            <td class="num">${formatKs(f.paid)} / ${formatKs(f.amount)}</td>
            <td><span class="badge ${st === 'paid' ? 'badge-ok' : st === 'verified' ? 'badge-activity' : 'badge-pending'}">${escapeHtml(st.toUpperCase())}</span></td>
            <td style="display:flex; gap:4px;">
              ${f.slipPhoto ? `<button class="btn btn-xs btn-outline" data-fee-img="${escapeHtml(f.id)}">📎</button>` : ''}
              ${st === 'pending' ? `<button class="btn btn-xs btn-gold" data-fee-st="${escapeHtml(f.id)}|verified">Verify</button>` : ''}
              ${st !== 'paid' ? `<button class="btn btn-xs btn-teal" data-fee-st="${escapeHtml(f.id)}|paid">Paid</button>` : ''}
              <button class="btn btn-xs btn-outline" data-fee-pdf="${escapeHtml(f.id)}">🖨️</button>
              <button class="btn btn-xs btn-danger" data-fee-del="${escapeHtml(f.id)}">🗑️</button>
            </td>
          </tr>
        `;
      }).join('');

    tb.querySelectorAll('[data-fee-img]').forEach((b) => {
      b.onclick = () => {
        const f = fees.find((x) => x.id === b.dataset.feeImg);
        if (f?.slipPhoto) openImagePreviewModal(f.slipPhoto, `KPay Slip (${f.txRefId || ''})`, lang);
      };
    });
    tb.querySelectorAll('[data-fee-st]').forEach((b) => {
      b.onclick = () => {
        const [fid, nextSt] = b.dataset.feeSt.split('|');
        const f = fees.find((x) => x.id === fid);
        if (!f) return;
        const nextPaid = nextSt === 'paid' ? toIntMMK(f.amount) : toIntMMK(f.paid);
        store.put('fees', f.id, { ...f, status: nextSt, paid: nextPaid, paidDate: nextSt === 'paid' ? todayISO() : (f.paidDate || ''), verifiedBy: store.profile.email }, true);
        store.logAudit(`fee_${nextSt}`, `${store.getStudentById(f.studentId)?.name || f.studentId} (${f.periodKey || ''})`);
        store.save();
        toast(`✅ Marked ${nextSt.toUpperCase()}`);
      };
    });
    tb.querySelectorAll('[data-fee-pdf]').forEach((b) => {
      b.onclick = () => {
        const f = fees.find((x) => x.id === b.dataset.feePdf);
        if (!f) return;
        const stu = store.getStudentById(f.studentId);
        openPrintableReceiptModal({
          title: en ? 'School Fee Receipt' : 'ကျောင်းလခ ငွေလက်ခံပြေစာ',
          schoolName: store.profile?.tenant?.schoolName,
          receiptNo: f.id,
          lines: [
            [en ? 'Student' : 'ကျောင်းသား', stu?.name || f.studentId],
            [en ? 'Class' : 'အတန်း', store.getClassName(stu?.classId || '')],
            [en ? 'Period' : 'ကာလ', f.periodKey || f.term || '-'],
            [en ? 'Method / Ref' : 'ပေးချေမှု', `${f.paymentMethod || 'cash'} ${f.txRefId ? `(${f.txRefId})` : ''}`],
            [en ? 'Status' : 'အခြေအနေ', String(f.status || 'pending').toUpperCase()]
          ],
          totalLabel: en ? 'Amount Paid' : 'ပေးချေပြီးငွေ',
          totalValue: formatKs(f.paid),
          footer: `${en ? 'Issued' : 'ထုတ်ပေးချိန်'}: ${formatTimestamp(Date.now())}`,
          lang
        });
      };
    });
    tb.querySelectorAll('[data-fee-del]').forEach((b) => {
      b.onclick = () => {
        store.softDelete('fees', b.dataset.feeDel, 'fee');
        toast(en ? 'Moved to Trash' : 'အမှိုက်ပုံးထဲ ရွှေ့ပြီးပါပြီ');
      };
    });
  }

  el.querySelectorAll('[data-ff]').forEach((b) => {
    b.onclick = () => {
      ui.feeFilter = b.dataset.ff;
      el.querySelectorAll('[data-ff]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      drawFees();
    };
  });
  drawFees();
}

// ============================================================================
// 8. Teacher Payroll (Pending -> Verified -> Owner-Only Paid) & General Expenses
// ============================================================================
function renderOwnerPayrollExpenses(el, { store, lang, toast }) {
  const en = lang === 'en';
  const isOwner = isOwnerOnly(store.profile);
  const teachers = store.getActiveList('members').filter((m) => m.role === 'teacher' && m.active !== false);
  const payroll = store.getActiveList('payroll').sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const expenses = store.getActiveList('expenses').sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  el.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-title">💵 ${en ? 'Prepare Teacher Payroll (KPay)' : 'ဆရာ/ဆရာမ လစာတွက်ချက်ရန် (KPay)'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Teacher *' : 'ဆရာ/မ *'}</label><select id="py-t">${teachers.map((tr) => `<option value="${escapeHtml(tr.email)}">${escapeHtml(tr.displayName || tr.email)} (${formatKs(tr.baseSalary || 0)})</option>`).join('')}</select></div>
          <div class="field"><label>${en ? 'Month *' : 'လ *'}</label><input id="py-mo" type="month" value="${escapeHtml(ui.payPeriod)}" /></div>
          <div class="field"><label>${en ? 'Base Salary (Ks)' : 'ပုံသေလစာ (Ks)'}</label><input id="py-base" type="number" placeholder="Auto or type" /></div>
          <div class="field"><label>${en ? 'Bonus (Ks)' : 'အပိုဆောင်း (Ks)'}</label><input id="py-bonus" type="number" value="0" /></div>
          <div class="field"><label>${en ? 'Leave Deduction (Ks)' : 'ခွင့်ဖြတ်တောက်ငွေ (Ks)'}</label><input id="py-ded" type="number" value="0" /></div>
          <div class="field"><label>KPay Tx Ref ID</label><input id="py-ref" placeholder="KPAY-PAY-001" /></div>
        </div>
        <button id="py-add" class="btn btn-primary btn-sm">➕ ${en ? 'Create Payroll (Pending)' : 'လစာစာရင်း ထည့်မည် (Pending)'}</button>
      </div>

      <div class="card">
        <div class="card-title">🧾 ${en ? 'Record General School Expense' : 'အထွေထွေ အသုံးစရိတ် ထည့်သွင်းရန်'}</div>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="field"><label>${en ? 'Category' : 'အမျိုးအစား'}</label><select id="ex-cat"><option value="Electricity">${en ? 'Electricity' : 'လျှပ်စစ်မီတာ'}</option><option value="Water">${en ? 'Water' : 'ရေဖိုး'}</option><option value="Internet">${en ? 'Internet' : 'အင်တာနက်'}</option><option value="Supplies">${en ? 'Office Supplies' : 'ရုံးသုံးပစ္စည်း'}</option><option value="Maintenance">${en ? 'Maintenance' : 'ပြုပြင်ထိန်းသိမ်းမှု'}</option><option value="Other">${en ? 'Other' : 'အခြား'}</option></select></div>
          <div class="field"><label>${en ? 'Date' : 'ရက်စွဲ'}</label><input id="ex-date" type="date" value="${todayISO()}" /></div>
          <div class="field"><label>${en ? 'Title *' : 'အကြောင်းအရာ *'}</label><input id="ex-title" placeholder="Monthly Fiber Bill" /></div>
          <div class="field"><label>${en ? 'Amount (Ks) *' : 'ငွေပမာဏ (Ks) *'}</label><input id="ex-amt" type="number" placeholder="65000" /></div>
        </div>
        <button id="ex-add" class="btn btn-gold btn-sm">➕ ${en ? 'Save Expense' : 'အသုံးစရိတ် သိမ်းမည်'}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>💵 ${en ? `Payroll Queue (${payroll.length})` : `လစာပေးချေမှု စာရင်း (${payroll.length})`}</span>
        <span class="badge badge-pending">${en ? 'Final Payout = Owner-Only' : 'Final Payout = ပိုင်ရှင်သီးသန့်'}</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Period</th><th>${en ? 'Teacher' : 'ဆရာ/မ'}</th><th>KPay</th><th class="num">${en ? 'Net Pay' : 'အသားတင်လစာ'}</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            ${payroll.length === 0 ? `<tr><td colspan="6" style="text-align:center; color:#64748b;">${en ? 'No payroll records' : 'လစာမှတ်တမ်း မရှိသေးပါ'}</td></tr>` : ''}
            ${payroll.map((p) => `
              <tr>
                <td>${escapeHtml(p.periodKey)}</td>
                <td><strong>${escapeHtml(p.teacherName || p.teacherEmail)}</strong></td>
                <td style="font-size:11px;">${escapeHtml(p.kpayPhone || '-')}</td>
                <td class="num"><strong>${formatKs(p.netPay)}</strong></td>
                <td><span class="badge ${p.status === 'paid' ? 'badge-ok' : p.status === 'verified' ? 'badge-activity' : 'badge-pending'}">${escapeHtml((p.status || 'pending').toUpperCase())}</span></td>
                <td style="display:flex; gap:4px;">
                  ${p.status === 'pending' ? `<button class="btn btn-xs btn-gold" data-py-ver="${escapeHtml(p.id)}">Verify</button>` : ''}
                  ${p.status !== 'paid' && isOwner ? `<button class="btn btn-xs btn-teal" data-py-paid="${escapeHtml(p.id)}">✅ Pay & Slip</button>` : ''}
                  ${p.status !== 'paid' && !isOwner ? `<span style="font-size:10.5px; color:#94a3b8;">🔒 Owner</span>` : ''}
                  ${p.status === 'paid' ? `<button class="btn btn-xs btn-outline" data-py-pdf="${escapeHtml(p.id)}">🖨️</button>` : ''}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>🧾 ${en ? `General Expenses (${expenses.length})` : `အထွေထွေ အသုံးစရိတ်များ (${expenses.length})`}</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>${en ? 'Date' : 'ရက်စွဲ'}</th><th>${en ? 'Category' : 'အမျိုးအစား'}</th><th>${en ? 'Title' : 'အကြောင်းအရာ'}</th><th class="num">${en ? 'Amount' : 'ပမာဏ'}</th><th></th></tr></thead>
          <tbody>
            ${expenses.slice(0, 20).map((e) => `
              <tr>
                <td>${escapeHtml(e.date)}</td>
                <td>${escapeHtml(e.category)}</td>
                <td><strong>${escapeHtml(e.title)}</strong></td>
                <td class="num">${formatKs(e.amount)}</td>
                <td><button class="btn btn-xs btn-danger" data-ex-del="${escapeHtml(e.id)}">🗑️</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#py-add').onclick = () => {
    const teacherEmail = sanitizeEmail(el.querySelector('#py-t').value);
    const periodKey = el.querySelector('#py-mo').value || todayISO().slice(0, 7);
    const tr = teachers.find((m) => sanitizeEmail(m.email) === teacherEmail);
    const baseSalary = toIntMMK(el.querySelector('#py-base').value) || toIntMMK(tr?.baseSalary);
    const bonus = Math.max(0, toIntMMK(el.querySelector('#py-bonus').value));
    const deduction = Math.max(0, toIntMMK(el.querySelector('#py-ded').value));
    const txRefId = el.querySelector('#py-ref').value.trim();
    const netPay = Math.max(0, baseSalary + bonus - deduction);
    if (!teacherEmail || netPay <= 0) return toast(en ? 'Select teacher and valid salary' : 'ဆရာ/မ နှင့် မှန်ကန်သော လစာထည့်ပါ');

    const dup = checkDuplicatePayment(payroll, { teacherEmail, periodKey, txRefId });
    if (dup.duplicate) return toast(en ? '❌ Duplicate payroll or Tx Ref ID detected!' : '❌ ဤလအတွက် လစာပေးပြီးသား သို့မဟုတ် Tx Ref ID ထပ်နေပါသည်');

    store.put('payroll', uid('pay'), {
      teacherEmail, teacherName: tr?.displayName || teacherEmail,
      kpayPhone: tr?.kpayPhone || '', periodKey, baseSalary, bonus, deduction, netPay,
      txRefId, status: 'pending', createdDate: todayISO(), deleted: false, createdAt: Date.now()
    }, true);
    store.logAudit('payroll_created', `${tr?.displayName || teacherEmail} (${periodKey})`, `${netPay} Ks`);
    store.save();
    toast(en ? '✅ Payroll added (Pending)' : '✅ လစာစာရင်း ထည့်ပြီးပါပြီ (Pending)');
  };

  el.querySelector('#ex-add').onclick = () => {
    const title = el.querySelector('#ex-title').value.trim();
    const amount = toIntMMK(el.querySelector('#ex-amt').value);
    const aErr = validatePositiveAmount(amount, lang);
    if (aErr) return toast(`⚠️ ${aErr}`);
    if (!title) return toast(en ? 'Enter expense title' : 'အကြောင်းအရာ ထည့်ပါ');
    store.put('expenses', uid('exp'), {
      category: el.querySelector('#ex-cat').value,
      date: el.querySelector('#ex-date').value || todayISO(),
      title, amount, method: 'cash', recordedBy: store.profile.email, deleted: false, createdAt: Date.now()
    }, true);
    store.logAudit('expense_added', `${title} (${amount} Ks)`);
    store.save();
    toast(en ? '✅ Expense saved' : '✅ အသုံးစရိတ် သိမ်းပြီးပါပြီ');
  };

  el.querySelectorAll('[data-py-ver]').forEach((b) => {
    b.onclick = () => {
      const p = payroll.find((x) => x.id === b.dataset.pyVer);
      if (!p) return;
      store.put('payroll', p.id, { ...p, status: 'verified', verifiedBy: store.profile.email }, true);
      store.logAudit('payroll_verified', `${p.teacherName} (${p.periodKey})`);
      store.save();
      toast('✅ Verified');
    };
  });

  el.querySelectorAll('[data-py-paid]').forEach((b) => {
    b.onclick = () => {
      if (!isOwner) return toast(en ? 'Owner-Only action' : 'ကျောင်းပိုင်ရှင်သာ အတည်ပြုနိုင်ပါသည်');
      const p = payroll.find((x) => x.id === b.dataset.pyPaid);
      if (!p) return;
      const ref = prompt(en ? 'Enter KPay Transaction ID (optional):' : 'KPay ငွေလွှဲနံပါတ် (Tx Ref ID) ထည့်ပါ:', p.txRefId || '');
      if (ref === null) return;
      store.put('payroll', p.id, { ...p, status: 'paid', txRefId: ref.trim(), paidDate: todayISO(), paidBy: store.profile.email }, true);
      store.notify({
        category: 'fee',
        title: en ? `💵 Salary Paid (${p.periodKey})` : `💵 လစာလွှဲပြီးပါပြီ (${p.periodKey})`,
        body: `${formatKs(p.netPay)} → KPay ${p.kpayPhone || '-'}${ref.trim() ? ` · Ref: ${ref.trim()}` : ''}`,
        targetRoles: ['teacher'],
        targetEmails: [sanitizeEmail(p.teacherEmail)],
        stepLabel: 'Owner → ဆရာ/မ (Salary Slip)',
        targetTab: 'leaves',
        refId: p.id
      });
      store.logAudit('payroll_final_paid', `${p.teacherName} (${p.periodKey})`, `${p.netPay} Ks`);
      store.save();
      toast(en ? '✅ Final Payroll Paid & Slip sent to teacher!' : '✅ လစာလွှဲပြီး ဆရာ/မထံ Slip ပို့ပြီးပါပြီ');
    };
  });

  el.querySelectorAll('[data-py-pdf]').forEach((b) => {
    b.onclick = () => {
      const p = payroll.find((x) => x.id === b.dataset.pyPdf);
      if (!p) return;
      openPrintableReceiptModal({
        title: en ? 'Teacher Salary Slip' : 'ဆရာ/ဆရာမ လစာပြေစာ (Salary Slip)',
        schoolName: store.profile?.tenant?.schoolName,
        receiptNo: p.id,
        lines: [
          [en ? 'Teacher' : 'ဆရာ/မ', p.teacherName || p.teacherEmail],
          [en ? 'Period' : 'လ', p.periodKey],
          ['KPay', p.kpayPhone || '-'],
          [en ? 'Base Salary' : 'ပုံသေလစာ', formatKs(p.baseSalary)],
          [en ? 'Bonus' : 'အပိုဆောင်း', formatKs(p.bonus)],
          [en ? 'Deduction' : 'ခွင့်ဖြတ်တောက်', `-${formatKs(p.deduction)}`],
          ['Tx Ref ID', p.txRefId || '-']
        ],
        totalLabel: en ? 'Net Salary Paid' : 'အသားတင် လွှဲပြီးငွေ',
        totalValue: formatKs(p.netPay),
        footer: `${en ? 'Paid Date' : 'လွှဲရက်'}: ${p.paidDate || todayISO()}`,
        lang
      });
    };
  });

  el.querySelectorAll('[data-ex-del]').forEach((b) => {
    b.onclick = () => {
      store.softDelete('expenses', b.dataset.exDel, 'expense');
      toast(en ? 'Moved to Trash' : 'အမှိုက်ပုံးထဲ ရွှေ့ပြီးပါပြီ');
    };
  });
}

// ============================================================================
// 9. Master Financial Ledger (Income vs Expense vs Net Balance)
// ============================================================================
function renderOwnerMasterLedger(el, { store, lang, toast }) {
  const en = lang === 'en';
  const L = computeMasterLedger(store, ui.ledgerStart, ui.ledgerEnd);

  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>📒 ${en ? 'Master Financial Ledger' : 'ပေါင်းချုပ် ငွေစာရင်း (Master Financial Ledger)'}</span>
        <button id="ml-excel" class="btn btn-gold btn-xs">📥 Excel (.xlsx)</button>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>${en ? 'From' : 'မှ'}</label><input id="ml-start" type="date" value="${escapeHtml(ui.ledgerStart)}" /></div>
        <div class="field"><label>${en ? 'To' : 'အထိ'}</label><input id="ml-end" type="date" value="${escapeHtml(ui.ledgerEnd)}" /></div>
        <div class="field" style="display:flex; align-items:flex-end;"><button id="ml-apply" class="btn btn-primary btn-block">${en ? 'Filter' : 'စစ်မည်'}</button></div>
      </div>
      <div class="kpi-grid">
        <div class="kpi-card teal"><div class="kpi-label">${en ? 'Total Income' : 'စုစုပေါင်း ဝင်ငွေ'}</div><div class="kpi-val" style="font-size:15px; color:#0f766e;">${formatKs(L.totalIncome)}</div></div>
        <div class="kpi-card danger"><div class="kpi-label">${en ? 'Total Expense' : 'စုစုပေါင်း ထွက်ငွေ'}</div><div class="kpi-val" style="font-size:15px; color:#dc2626;">${formatKs(L.totalExpense)}</div></div>
        <div class="kpi-card gold"><div class="kpi-label">${en ? 'Net Balance' : 'အသားတင် လက်ကျန်'}</div><div class="kpi-val" style="font-size:15px; color:${L.netBalance >= 0 ? '#0f2957' : '#dc2626'};">${formatKs(L.netBalance)}</div></div>
        <div class="kpi-card"><div class="kpi-label">${en ? 'Payroll Paid' : 'လစာပေးပြီး'}</div><div class="kpi-val" style="font-size:15px;">${formatKs(L.totalPayroll)}</div></div>
      </div>
      <div class="table-wrap" style="margin-top:10px;">
        <table>
          <thead><tr><th>${en ? 'Account Line' : 'စာရင်းခေါင်းစဉ်'}</th><th class="num">${en ? 'Amount (Ks)' : 'ငွေပမာဏ (Ks)'}</th></tr></thead>
          <tbody>
            <tr><td>💳 ${en ? 'Fee Income — KPay' : 'ကျောင်းလခဝင်ငွေ (KPay)'}</td><td class="num">${formatKs(L.incomeKPay)}</td></tr>
            <tr><td>🏦 ${en ? 'Fee Income — Bank' : 'ကျောင်းလခဝင်ငွေ (Bank)'}</td><td class="num">${formatKs(L.incomeBank)}</td></tr>
            <tr><td>💵 ${en ? 'Fee Income — Cash' : 'ကျောင်းလခဝင်ငွေ (Cash)'}</td><td class="num">${formatKs(L.incomeCash)}</td></tr>
            <tr><td>👩‍🏫 ${en ? 'Teacher Payroll (Paid)' : 'ဆရာ/ဆရာမ လစာ (ပေးပြီး)'}</td><td class="num" style="color:#dc2626;">-${formatKs(L.totalPayroll)}</td></tr>
            <tr><td>🧾 ${en ? 'General School Expenses' : 'အထွေထွေ အသုံးစရိတ်'}</td><td class="num" style="color:#dc2626;">-${formatKs(L.totalGeneralExpenses)}</td></tr>
            <tr><td><strong>📊 ${en ? 'NET BALANCE' : 'အသားတင် လက်ကျန်'}</strong></td><td class="num"><strong>${formatKs(L.netBalance)}</strong></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#ml-apply').onclick = () => {
    ui.ledgerStart = el.querySelector('#ml-start').value || monthStartISO();
    ui.ledgerEnd = el.querySelector('#ml-end').value || todayISO();
    renderOwnerMasterLedger(el, { store, lang, toast });
  };
  el.querySelector('#ml-excel').onclick = async () => {
    try { await exportSchoolExcel(store, ui.ledgerStart, ui.ledgerEnd); toast('✅ Excel exported'); }
    catch (e) { toast(`Error: ${e.message || e}`); }
  };
}

// ============================================================================
// 10. Reports, Excel Backup, Soft-Delete Trash Recovery & Immutable Audit Log
// ============================================================================
function renderOwnerReports(el, { store, lang, toast }) {
  const en = lang === 'en';
  const trashCols = ['students', 'classes', 'fees', 'expenses', 'events', 'members'];
  const trashItems = trashCols.flatMap((col) => store.getTrashList(col).map((item) => ({ col, item })));

  el.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>📥 ${en ? 'One-Click Full Backup (Excel .xlsx)' : 'ကျောင်းစာရင်း Backup & Excel Export'}</span>
        <button id="or-excel" class="btn btn-gold btn-sm">📥 ${en ? 'Download Backup (.xlsx)' : 'Excel Backup ထုတ်မည်'}</button>
      </div>
      <div class="form-grid">
        <div class="field"><label>${en ? 'Start Date' : 'စတင်ရက်'}</label><input id="or-start" type="date" value="${escapeHtml(ui.repStart)}" /></div>
        <div class="field"><label>${en ? 'End Date' : 'ပြီးဆုံးရက်'}</label><input id="or-end" type="date" value="${escapeHtml(ui.repEnd)}" /></div>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>🗑️ ${en ? `Trash / Soft-Delete Recovery (${trashItems.length})` : `အမှိုက်ပုံး — ပြန်လည်ရယူရန် (${trashItems.length})`}</span></div>
      ${trashItems.length === 0
        ? `<p style="font-size:12.5px; color:#64748b;">${en ? 'Trash is empty.' : 'အမှိုက်ပုံးထဲတွင် ဖျက်ထားသော စာရင်းမရှိပါ'}</p>`
        : `<div class="table-wrap"><table>
            <thead><tr><th>Type</th><th>Name / ID</th><th>Deleted At</th><th></th></tr></thead>
            <tbody>
              ${trashItems.slice(0, 25).map(({ col, item }) => `
                <tr>
                  <td><code>${escapeHtml(col)}</code></td>
                  <td><strong>${escapeHtml(item.name || item.title || item.displayName || item.email || item.id)}</strong></td>
                  <td style="font-size:11px;">${escapeHtml(formatTimestamp(item.deletedAt))}</td>
                  <td><button class="btn btn-xs btn-teal" data-tr-res="${escapeHtml(col)}|${escapeHtml(item.id)}">${escapeHtml(t('trashRestore', lang))}</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table></div>`}
    </div>

    <div class="card">
      <div class="card-title"><span>🔒 ${en ? 'Immutable Audit Log (Read-Only)' : 'ဖျက်၍မရသော လုပ်ဆောင်ချက်မှတ်တမ်း (Audit Log)'}</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead>
          <tbody>
            ${(store.state.audits || []).slice(0, 35).map((au) => `
              <tr>
                <td style="font-size:11px;">${escapeHtml(formatTimestamp(au.ts))}</td>
                <td style="font-size:11px;">${escapeHtml(au.actorEmail || '')} (${escapeHtml(au.actorRole || '')})</td>
                <td><code>${escapeHtml(au.action || '')}</code></td>
                <td style="font-size:11.5px;">${escapeHtml(au.target || '')}${au.detail ? ` — ${escapeHtml(au.detail)}` : ''}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#or-excel').onclick = async () => {
    ui.repStart = el.querySelector('#or-start').value || monthStartISO();
    ui.repEnd = el.querySelector('#or-end').value || todayISO();
    try { await exportSchoolExcel(store, ui.repStart, ui.repEnd); toast('✅ Backup Excel exported'); }
    catch (e) { toast(`Error: ${e.message || e}`); }
  };
  el.querySelectorAll('[data-tr-res]').forEach((b) => {
    b.onclick = () => {
      const [col, id] = b.dataset.trRes.split('|');
      store.restoreItem(col, id, id);
      toast(en ? '♻️ Restored!' : '♻️ ပြန်လည်ရယူပြီးပါပြီ');
    };
  });
}

// ============================================================================
// 11. School Settings (Owner-Only Policy, Cut-off Time, Drop-off Mode & Renewal)
// ============================================================================
function renderOwnerSettings(el, { store, lang, toast, navigate, openNotiCenter }) {
  const en = lang === 'en';
  const isOwner = isOwnerOnly(store.profile);
  const tn = store.profile?.tenant || {};
  const prefs = loadNotiPrefs();

  el.innerHTML = `
    ${isOwner ? renderOwnerRenewalCardHTML(lang) : renderSchoolOfficeCardHTML({ schoolName: tn.schoolName, schoolPhone: tn.contactPhone, lang })}
    <div class="grid-2">
      <div class="card">
        <div class="card-title">
          <span>⚙️ ${en ? 'School Policy & Cut-off Times' : 'ကျောင်းဆက်တင်နှင့် Cut-off အချိန်များ'}</span>
          ${!isOwner ? `<span class="badge badge-pending">${escapeHtml(t('ownerOnlyBadge', lang))}</span>` : `<span class="badge ${isTenantExpired(tn) ? 'badge-expired' : 'badge-ok'}">${escapeHtml(tn.expireDate || '-')}</span>`}
        </div>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="field full"><label>${en ? 'School Name' : 'ကျောင်းအမည်'}</label><input id="oset-name" value="${escapeHtml(tn.schoolName || '')}" ${!isOwner ? 'disabled' : ''} /></div>
          <div class="field"><label>${en ? 'Office Phone' : 'ရုံးခန်းဖုန်း'}</label><input id="oset-phone" value="${escapeHtml(tn.contactPhone || '')}" ${!isOwner ? 'disabled' : ''} /></div>
          <div class="field"><label>${en ? 'Academic Year' : 'ပညာသင်နှစ်'}</label><input id="oset-year" value="${escapeHtml(tn.academicYear || '2026-2027')}" ${!isOwner ? 'disabled' : ''} /></div>
          <div class="field"><label>${en ? 'Morning Attendance Cut-off' : 'မနက် Attendance Cut-off'}</label><input id="oset-att-cut" type="time" value="${escapeHtml(tn.attendanceCutoffTime || '09:30')}" ${!isOwner ? 'disabled' : ''} /></div>
          <div class="field"><label>${en ? 'Afternoon Pick-up Cut-off' : 'ညနေ Pick-up Cut-off'}</label><input id="oset-pk-cut" type="time" value="${escapeHtml(tn.pickupCutoffTime || '16:00')}" ${!isOwner ? 'disabled' : ''} /></div>
          <div class="field full">
            <label>${en ? 'Drop-off / Pick-up Mode' : 'ကျောင်းပို့/လာကြို စနစ်အသုံးပြုပုံ'}</label>
            <select id="oset-dropmode" ${!isOwner ? 'disabled' : ''}>
              <option value="daily" ${(tn.dropoffMode || 'daily') === 'daily' ? 'selected' : ''}>${en ? 'Daily (Every school day)' : 'နေ့စဉ်ပုံမှန် (နေ့တိုင်းသုံးမည်)'}</option>
              <option value="important_days" ${tn.dropoffMode === 'important_days' ? 'selected' : ''}>${en ? 'Important Days Only' : 'အရေးကြီးနေ့ရက်များသာ'}</option>
            </select>
          </div>
        </div>
        ${isOwner ? `<button id="oset-save" class="btn btn-primary btn-block">💾 ${escapeHtml(t('save', lang))}</button>` : ''}
      </div>

      <div class="card">
        <div class="card-title"><span>🔔 ${en ? 'Notifications' : 'Notification ဆက်တင်'}</span></div>
        <div id="oset-perm-status" class="note-box">...</div>
        <div style="display:flex; flex-direction:column; gap:8px; font-size:12.5px; margin-bottom:10px;">
          <label style="display:flex; align-items:center; gap:7px;"><input id="oset-snd" type="checkbox" ${prefs.soundEnabled ? 'checked' : ''} style="width:auto;" /> ${escapeHtml(t('soundOn', lang))}</label>
          <label style="display:flex; align-items:center; gap:7px;"><input id="oset-vib" type="checkbox" ${prefs.vibrateEnabled ? 'checked' : ''} style="width:auto;" /> ${escapeHtml(t('vibOn', lang))}</label>
        </div>
        <div style="display:flex; flex-direction:column; gap:6px;">
          <button id="oset-enable-noti" class="btn btn-teal btn-sm" style="display:none;">${escapeHtml(t('enableNoti', lang))}</button>
          <button id="oset-test-noti" class="btn btn-gold btn-sm">${escapeHtml(t('testNoti', lang))}</button>
          <button id="oset-open-nc" class="btn btn-outline btn-sm">🔔 ${escapeHtml(t('notiBell', lang))}</button>
        </div>
      </div>
    </div>
  `;

  bindGuideEvents(el, toast, isOwner ? 'owner' : 'parent', lang);

  const permBox = el.querySelector('#oset-perm-status');
  const enBtn = el.querySelector('#oset-enable-noti');
  const refreshPerm = async () => {
    const st = await getNotiPermissionStatus();
    if (st === 'granted') { permBox.textContent = t('notiReady', lang); enBtn.style.display = 'none'; }
    else if (st === 'web') { permBox.textContent = t('notiWebNote', lang); enBtn.style.display = 'none'; }
    else { permBox.textContent = t('notiDenied', lang); enBtn.style.display = 'inline-flex'; }
  };
  refreshPerm();

  enBtn.onclick = async () => { await initSchoolNotifications({ onTap: (ex) => navigate(ex?.targetTab || 'dash') }); await refreshPerm(); };
  el.querySelector('#oset-snd').onchange = (e) => saveNotiPrefs({ soundEnabled: e.target.checked });
  el.querySelector('#oset-vib').onchange = (e) => saveNotiPrefs({ vibrateEnabled: e.target.checked });
  el.querySelector('#oset-test-noti').onclick = () => triggerLocalTestNotification(store.profile, () => navigate('cal'));
  el.querySelector('#oset-open-nc').onclick = () => openNotiCenter();

  if (isOwner && el.querySelector('#oset-save')) {
    el.querySelector('#oset-save').onclick = () => {
      const schoolName = el.querySelector('#oset-name').value.trim();
      const contactPhone = el.querySelector('#oset-phone').value.trim();
      const pErr = validateMyanmarPhone(contactPhone, lang);
      if (pErr) return toast(`⚠️ ${pErr}`);
      if (!schoolName) return toast(en ? 'Enter school name' : 'ကျောင်းအမည် ထည့်ပါ');
      store.updateTenantMeta({
        schoolName, contactPhone,
        academicYear: el.querySelector('#oset-year').value.trim() || '2026-2027',
        attendanceCutoffTime: el.querySelector('#oset-att-cut').value || '09:30',
        pickupCutoffTime: el.querySelector('#oset-pk-cut').value || '16:00',
        dropoffMode: el.querySelector('#oset-dropmode').value || 'daily'
      });
      store.logAudit('settings_updated', schoolName);
      toast(en ? '✅ Settings saved' : '✅ ဆက်တင်များ သိမ်းပြီးပါပြီ');
    };
  }
}

// END OF src/owner.js
