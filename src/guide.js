import { getLang } from './i18n.js';

// ============================================================================
// Simple Intl School v1.0 — School Owner, Teacher & Parent User Guide Book
// (Customer-facing guide only; renewal card shown strictly to School Owner)
// ============================================================================

export const SUPPORT_INFO = {
  brand: 'Simple Intl School',
  phoneDisplay: '09 453735198',
  phoneRaw: '09453735198',
  telUrl: 'tel:09453735198',
  viberUrl: 'viber://chat?number=%2B959453735198',
  telegramUrl: 'https://t.me/simolepos',
  telegramLabel: 'https://t.me/simolepos',
  renewalNoteMy: 'ကျောင်းအကောင့် သက်တမ်းတိုးလိုပါက (သို့မဟုတ်) နည်းပညာအကူအညီ လိုအပ်ပါက ကျောင်းအမည်နှင့် ကျောင်းပိုင်ရှင် Gmail ကို ဖုန်း / Viber မှတစ်ဆင့် ပို့ပေးပါခင်ဗျာ။',
  renewalNoteEn: 'To renew your school subscription or request technical support, please send your school name and owner Gmail via Phone / Viber.'
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderOwnerRenewalCardHTML(lang = getLang()) {
  const isEn = lang === 'en';
  return `
    <div class="contact-card">
      <div style="font-size:14.5px; font-weight:800; color:#0f2957; margin-bottom:6px;">
        ${isEn ? '📞 School Subscription Renewal & Support' : '📞 ကျောင်းအကောင့် သက်တမ်းတိုးရန်နှင့် အကူအညီ ဆက်သွယ်ရန်'}
      </div>
      <div class="contact-row">
        <span>${isEn ? '☎️ Phone / Viber' : '☎️ ဖုန်း / Viber'}</span>
        <strong style="font-size:14.5px; color:#0f172a;">${esc(SUPPORT_INFO.phoneDisplay)}</strong>
      </div>
      <div class="contact-row">
        <span>✈️ Telegram</span>
        <strong style="font-size:12.5px; color:#0f766e; word-break:break-all;">${esc(SUPPORT_INFO.telegramLabel)}</strong>
      </div>
      <div style="font-size:12px; color:#475569; margin-top:8px; line-height:1.6;">
        ${esc(isEn ? SUPPORT_INFO.renewalNoteEn : SUPPORT_INFO.renewalNoteMy)}
      </div>
      <div style="display:flex; gap:5px; flex-wrap:wrap; margin-top:9px;">
        <a href="${SUPPORT_INFO.telUrl}" class="btn btn-sm btn-primary">${isEn ? '📞 Call' : '📞 ဖုန်းခေါ်မည်'}</a>
        <a href="${SUPPORT_INFO.viberUrl}" class="btn btn-sm btn-teal">💬 Viber</a>
        <a href="${SUPPORT_INFO.telegramUrl}" target="_blank" rel="noopener" class="btn btn-sm btn-gold">✈️ Telegram</a>
        <button type="button" class="btn btn-sm btn-outline" data-copy-phone="${esc(SUPPORT_INFO.phoneRaw)}">${isEn ? '📋 Copy Number' : '📋 နံပါတ် Copy ကူး'}</button>
      </div>
    </div>
  `;
}

export function renderSchoolOfficeCardHTML({ schoolName = '', schoolPhone = '', lang = getLang() } = {}) {
  const isEn = lang === 'en';
  const cleanPhone = String(schoolPhone || '').replace(/[^0-9+]/g, '');
  return `
    <div class="contact-card">
      <div style="font-size:14.5px; font-weight:800; color:#0f2957; margin-bottom:6px;">
        ${isEn ? '🏫 Contact School Administration' : '🏫 ကျောင်းရုံးခန်းသို့ ဆက်သွယ်ရန်'}
      </div>
      <div class="contact-row">
        <span>${isEn ? 'School' : 'ကျောင်းအမည်'}</span>
        <strong>${esc(schoolName || 'International School')}</strong>
      </div>
      ${schoolPhone ? `
        <div class="contact-row">
          <span>${isEn ? '☎️ Office Phone' : '☎️ ရုံးခန်းဖုန်း'}</span>
          <strong>${esc(schoolPhone)}</strong>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:8px;">
          <a href="tel:${esc(cleanPhone)}" class="btn btn-sm btn-primary">${isEn ? '📞 Call Office' : '📞 ရုံးခန်းခေါ်မည်'}</a>
          <button type="button" class="btn btn-sm btn-outline" data-copy-phone="${esc(cleanPhone)}">${isEn ? '📋 Copy Phone' : '📋 ဖုန်း Copy ကူး'}</button>
        </div>
      ` : `<div style="font-size:12px; color:#475569; margin-top:6px;">${isEn ? 'Please reach your homeroom teacher or school office for account help.' : 'အကောင့်နှင့် အတန်းအပြောင်းအလဲ ကိစ္စများအတွက် အတန်းပိုင်ဆရာမ (သို့) ကျောင်းရုံးခန်းသို့ ဆက်သွယ်ပေးပါ။'}</div>`}
    </div>
  `;
}

const GUIDE_CHAPTERS_MY = [
  {
    title: '၁။ စတင်ဝင်ရောက်ခြင်း &amp; ဘာသာစကား/မျက်နှာပြင် ပြောင်းခြင်း',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'login google language myanmar english phone tablet mode notification',
    steps: [
      'ကျောင်းရုံးခန်းမှ ထည့်သွင်းပေးထားသော <b>Gmail Account</b> ဖြင့် <b>Google Account ဖြင့် ဝင်ရောက်မည်</b> ကို နှိပ်ပါ။',
      'သင့် Gmail အလိုက် <b>ကျောင်းပိုင်ရှင် / ဆရာမ / မိဘ</b> စာမျက်နှာသို့ အလိုအလျောက် ပို့ဆောင်ပေးပါမည်။',
      'ပထမဆုံးဝင်ချိန် <b>Notification Permission</b> တောင်းလာပါက <b>Allow</b> နှိပ်ပေးပါ။',
      'အပေါ်ဘားမှ <b>MY / EN</b> ဘာသာစကား နှင့် <b>Phone Mode / Tablet Mode</b> တို့ကို စိတ်ကြိုက် ပြောင်းသုံးနိုင်ပါသည်။'
    ],
    tip: 'Android ဖုန်းများတွင် Noti မတက်ပါက <b>Settings → Apps → Simple Intl School → Notifications → Allow</b> ကို စစ်ဆေးပါ။'
  },
  {
    title: '၂။ ကျောင်းပိုင်ရှင် — အတန်း၊ ဆရာမ၊ ကျောင်းသား &amp; မိဘအကောင့် စီမံနည်း',
    roles: ['owner'],
    keywords: 'owner class teacher parent student gmail manage deactivate',
    steps: [
      '<b>🎒 ကျောင်းသား &amp; အတန်း</b> Tab တွင် Grade/Room (ဥပမာ - Nursery, KG-A, Year 1-B) များကို အရင်ဖန်တီးပါ။',
      '<b>👩‍🏫 ဆရာမ &amp; မိဘအကောင့်</b> Tab တွင် အတန်းပိုင်ဆရာမ Gmail + တာဝန်ကျအတန်း + ဆက်သွယ်နိုင်ချိန် (Office Hours) ထည့်သွင်းပါ။',
      'ကျောင်းသားထည့်ချိန် <b>မိဘ Gmail</b> (ဖေဖေ/မေမေ ၂ ဦးအထိ ကော်မာခံထည့်နိုင်)၊ <b>Allergy / သွေးအမျိုးအစား</b> နှင့် ခွင့်ပြုထားသူ လာကြိုစာရင်း ထည့်ပါ။',
      'ဆရာမ/မိဘ ကျောင်းထွက်ပါက <b>Deactivate</b> နှိပ်၍ ဝင်ရောက်ခွင့် ပိတ်ထားနိုင်ပါသည်။'
    ],
    tip: 'ကျောင်းပိုင်ရှင် သက်တမ်းတစ်ခုတည်း တိုးလိုက်ရုံဖြင့် လက်အောက်ရှိ ဆရာမနှင့် မိဘအကောင့်အားလုံး အလိုအလျောက် ဆက်သုံးနိုင်ပါသည်။'
  },
  {
    title: '၃။ အဆင့်ဆင့် Notification (Cascading Alert) စနစ်',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'notification alert online bell banner sound vibrate urgent activity',
    steps: [
      '<b>ကျောင်းပိုင်ရှင်</b> က ကျောင်းတစ်ခုလုံး Activity / ကျောင်းပိတ်ရက် / Urgent Notice တင်လိုက်ပါက <b>ဆရာမအားလုံး → မိဘအားလုံး</b> ထံ တစ်ဆင့်ချင်း Noti တက်ပါသည်။',
      '<b>ဆရာမ</b> က မိမိအတန်းတွင်း Activity / အိမ်စာ တင်လိုက်ပါက ထိုအတန်းရှိ <b>မိဘများ → ကျောင်းပိုင်ရှင်</b> ထံ Noti တက်ပါသည်။',
      '<b>မိဘ</b> က ခွင့်တိုင်စာ သို့မဟုတ် လာကြိုသူအပြောင်းအလဲ တင်လိုက်ပါက <b>အတန်းပိုင်ဆရာမ → (ရက်ရှည်ခွင့်ဆို) ကျောင်းပိုင်ရှင်</b> ထံ Noti တက်ပါသည်။',
      'လိုင်းပြတ်နေရာမှ <b>အင်တာနက်ပြန်ဖွင့်</b> ပြီး App ဝင်လိုက်သည်နှင့် မဖတ်ရသေးသော Noti အသစ်များ အပေါ်ဘားတွင် ဆင့်ကဲတက်လာပါမည်။'
    ],
    tip: 'ထိပ်ဆုံး <b>🔔</b> ခလုတ်ကို နှိပ်ပြီး <b>Noti စမ်းသပ်မည်</b> ဖြင့် အသံနှင့် Banner ကို ချက်ချင်းစမ်းနိုင်ပါသည်။'
  },
  {
    title: '၄။ အွန်လိုင်း ခွင့်တိုင်စာ တင်ခြင်းနှင့် အတည်ပြုခြင်း',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'leave request absent medical approve reject escalate',
    steps: [
      '<b>မိဘ:</b> <b>📝 ခွင့်တိုင်စာ</b> Tab တွင် ကလေးရွေး → နေမကောင်း / မိသားစု / ခရီးသွား အမျိုးအစား → ရက်စွဲ → အကြောင်းရင်း ရေး၍ ပေးပို့ပါ။',
      '<b>ဆရာမ:</b> မိမိအတန်းခွင့်စာများကို <b>✅ ခွင့်ပြုမည် / ❌ ငြင်းပယ်မည်</b> နှိပ်နိုင်ပြီး ၃ ရက်အထက် ရက်ရှည်ခွင့်ကို <b>↗️ ပိုင်ရှင်ထံလွှဲ</b> နိုင်ပါသည်။',
      'ခွင့်ပြုလိုက်သည်နှင့် ကျောင်းတက်/ပျက် Roll Call တွင် <b>ခွင့် (Excused)</b> အဖြစ် အလိုအလျောက် ပြောင်းပေးပြီး မိဘထံ Noti ပြန်တက်ပါမည်။'
    ],
    tip: 'ဆရာမ ခွင့်အတည်ပြု/ငြင်းပယ်သည့်အခါ မှတ်ချက်တို (ဥပမာ - <i>အမြန်နေကောင်းပါစေ</i>) ရေးထည့်ပေးနိုင်ပါသည်။'
  },
  {
    title: '၅။ နေ့စဉ် ကျောင်းတက်/ပျက် (Roll Call) &amp; Unexcused Absent Alert',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'attendance roll call present late absent excused alert',
    steps: [
      'ဆရာမသည် <b>✅ ကျောင်းတက်/ပျက်</b> Tab ဖွင့်လိုက်ပါက ကလေးအားလုံးကို မူလအားဖြင့် <b>တက် (Present)</b> ထားပေးထားပါသည်။',
      'ခွင့်ပြုပြီးသူများသည် <b>ခွင့် (Excused)</b> အဖြစ် အော်တိုပြထားမည်ဖြစ်ရာ နောက်ကျ/ပျက်သူကိုသာ ပြောင်းနှိပ်ပြီး <b>သိမ်းဆည်းမည်</b> နှိပ်ပါ။',
      'ခွင့်မတိုင်ဘဲ <b>ပျက် (Absent)</b> မှတ်လိုက်ပါက မိဘဖုန်းဆီ ချက်ချင်း <b>🚨 Urgent Absent Alert</b> တက်သွားပါမည်။'
    ],
    tip: 'ကလေး ၂ ဦးအထက်ရှိသော မိဘများသည် အပေါ်ဘားမှ <b>ကလေးအမည်</b> ကို ပြောင်းနှိပ်၍ စစ်ဆေးနိုင်ပါသည်။'
  },
  {
    title: '၆။ ကျောင်းပိတ်ရက် ပြက္ခဒိန်၊ Activities &amp; Digital RSVP',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'activity holiday exam rsvp consent uniform read receipt',
    steps: [
      '<b>ကျောင်းပိတ်ရက် / စာမေးပွဲ / Sports Day / Field Trip</b> များကို <b>📅 Activity &amp; ပိတ်ရက်</b> Tab တွင် တစ်နေရာတည်း ကြည့်ရှုနိုင်ပါသည်။',
      'မိဘများသည် Activity အတွက် <b>🙋 တက်ရောက်မည် / မတက်ရောက်ပါ</b> နှင့် အရေးကြီးသတင်းအတွက် <b>✅ ဖတ်ပြီး / နားလည်ပါပြီ</b> ခလုတ်ကို တစ်ချက်နှိပ် အတည်ပြုပေးပါ။',
      'ကျောင်းပိုင်ရှင်နှင့် ဆရာမများသည် <b>မည်သည့်မိဘ ဖတ်ပြီး / RSVP လုပ်ပြီး</b> ကို အတိအကျ စစ်ဆေးနိုင်ပါသည်။'
    ],
    tip: 'ဝတ်စုံစည်းကမ်းနှင့် ယူလာရမည့်ပစ္စည်းများကို Activity ဖော်ပြချက်တွင် ရှင်းလင်းစွာ ရေးပေးပါ။'
  },
  {
    title: '၇။ Daily Diary / အိမ်စာ၊ လာကြိုသူ Pickup Code &amp; ကျောင်းလခ',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'diary homework pickup pin code allergy fee chat office hours excel',
    steps: [
      '<b>📒 Diary / အိမ်စာ:</b> Nursery/KG အစား/အအိပ်/စိတ်အခြေအနေ နှင့် အိမ်စာများကို နေ့စဉ်တင်နိုင်ပြီး မိဘများ ဖတ်ပြီးကြောင်း နှိပ်နိုင်ပါသည်။',
      '<b>🚗 လာကြိုသူ / Code:</b> ပုံမှန်ကြိုသူ မဟုတ်ဘဲ အခြားသူလာကြိုပါက မိဘမှ ဂဏန်း ၄ လုံး <b>Pickup Code</b> ထုတ်ပြီး ဆရာမအား ကြိုတင်အကြောင်းကြားနိုင်ပါသည်။',
      '<b>💬 မိဘ-ဆရာမ စာပို့:</b> ကျောင်းသားတစ်ဦးချင်းအလိုက် သီးသန့်စကားပြောခန်းဖြစ်ပြီး ဆရာမ၏ <b>ဆက်သွယ်နိုင်ချိန် (Office Hours)</b> ကို လေးစားပေးပါ။',
      '<b>💳 ကျောင်းလခ &amp; Excel:</b> ကျောင်းပိုင်ရှင်သည် Term လိုက် လခပေးပြီး/ကျန် မှတ်တမ်းထိန်းသိမ်းပြီး လစဉ် Excel (<code>.xlsx</code>) ထုတ်သိမ်းနိုင်ပါသည်။'
    ],
    tip: 'Offline အချိန်တွင် မှတ်တမ်းတင်ထားသမျှကို အင်တာနက်ပြန်ရသည်နှင့် Cloud သို့ အလိုအလျောက် Sync တင်ပေးပါသည်။'
  }
];

const GUIDE_CHAPTERS_EN = [
  {
    title: '1. Signing In, Language &amp; Phone/Tablet Mode',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'login google language english myanmar phone tablet notification',
    steps: [
      'Sign in with the <b>Gmail account</b> registered by your school office using <b>Sign in with Google</b>.',
      'The app automatically opens your assigned <b>School Owner, Teacher, or Parent</b> dashboard.',
      'Tap <b>Allow</b> when prompted for Notification Permission so school alerts appear at the top of your screen.',
      'Use <b>MY / EN</b> and <b>Phone Mode / Tablet Mode</b> in the top bar anytime.'
    ],
    tip: 'If alerts do not show on Android, check <b>Settings → Apps → Simple Intl School → Notifications → Allow</b>.'
  },
  {
    title: '2. School Owner — Classes, Teachers, Students &amp; Parents',
    roles: ['owner'],
    keywords: 'owner class teacher parent student gmail manage deactivate',
    steps: [
      'Open <b>Students &amp; Classes</b> to create Grades/Rooms (e.g., Nursery, KG-A, Year 1-B).',
      'Open <b>Teachers &amp; Parents</b> to assign homeroom teacher Gmail addresses, classes, and Office Hours.',
      'When adding a student, include parent Gmail(s), allergy/medical alerts, blood type, and authorized pickups.',
      'Use <b>Deactivate</b> to revoke access immediately when a teacher or student leaves.'
    ],
    tip: 'Renewing the single School Owner subscription automatically keeps all teachers and parents under that school active.'
  },
  {
    title: '3. Cascading Notification Alerts',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'notification alert online bell banner sound vibrate urgent activity',
    steps: [
      '<b>Owner → All Teachers → All Parents:</b> School-wide activities, holidays, and urgent notices.',
      '<b>Teacher → Class Parents → Owner:</b> Class activities, homework, and daily diary updates.',
      '<b>Parent → Homeroom Teacher → Owner:</b> Leave requests (3+ day escalation) and pickup changes.',
      'Unread alerts replay sequentially at the top of the screen as soon as your device reconnects online.'
    ],
    tip: 'Tap the <b>🔔</b> bell button and press <b>Test Alert</b> to confirm sound and banner alerts.'
  },
  {
    title: '4. Online Leave Requests &amp; Approvals',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'leave request absent medical approve reject escalate',
    steps: [
      'Parents submit Sick / Family / Travel leave dates and reason under <b>Leave Requests</b>.',
      'Teachers can <b>Approve</b>, <b>Reject</b>, or <b>Escalate to Owner</b> for extended leaves (3+ days).',
      'Approved leaves automatically mark attendance as <b>Excused</b> and notify parents.'
    ],
    tip: 'Include a brief review note so parents receive clear confirmation.'
  },
  {
    title: '5. Daily Roll Call &amp; Unexcused Absent Alerts',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'attendance roll call present late absent excused alert',
    steps: [
      'All students default to <b>Present</b> (with approved leaves pre-filled as <b>Excused</b>).',
      'Teachers only tap exceptions (Late / Absent) and save.',
      'Marking a child <b>Absent</b> without approved leave sends an immediate urgent alert to the parent.'
    ],
    tip: 'Parents with multiple children can switch profiles from the top child switcher bar.'
  },
  {
    title: '6. School Calendar, Activities &amp; Digital RSVP',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'activity holiday exam rsvp consent uniform read receipt',
    steps: [
      'View holidays, exam dates, and school/class activities under <b>Activities &amp; Holidays</b>.',
      'Parents tap <b>Going / Not Going</b> for RSVPs and <b>Acknowledge / Read</b> for important notices.',
      'Owners and teachers can inspect exactly who has responded or read each post.'
    ],
    tip: 'Include dress codes and required items inside activity descriptions.'
  },
  {
    title: '7. Daily Diary, Pickup PIN, Private Chat &amp; Fees',
    roles: ['owner', 'teacher', 'parent'],
    keywords: 'diary homework pickup pin code allergy fee chat office hours excel',
    steps: [
      'Teachers post Nursery/KG meal, nap, and mood diaries plus homework updates.',
      'Parents generate a 4-digit <b>Pickup PIN</b> when a non-regular guardian picks up a child.',
      'Private Parent–Teacher messages display the teacher’s <b>Office Hours</b>.',
      'School Owners track term fees privately and export <b>.xlsx</b> reports anytime.'
    ],
    tip: 'Changes saved offline sync automatically to the cloud when connectivity returns.'
  }
];

function buildGuideMarkup(searchQuery = '', role = 'parent', lang = getLang()) {
  const source = lang === 'en' ? GUIDE_CHAPTERS_EN : GUIDE_CHAPTERS_MY;
  const q = String(searchQuery || '').trim().toLowerCase();
  const visible = source.filter((ch) => {
    const roleMatch = role === 'owner' || ch.roles.includes(role);
    if (!roleMatch) return false;
    if (!q) return true;
    return `${ch.title} ${ch.keywords} ${ch.steps.join(' ')} ${ch.tip}`.toLowerCase().includes(q);
  });

  if (visible.length === 0) {
    return `<p style="font-size:12.5px; color:#64748b;">${lang === 'en' ? 'No matching guide topic found.' : 'ရှာဖွေသော လမ်းညွှန်ခေါင်းစဉ် မတွေ့ပါ'}</p>`;
  }

  return visible.map((ch, idx) => `
    <details class="guide-card" ${idx === 0 || q ? 'open' : ''}>
      <summary><span>${ch.title}</span><span>▾</span></summary>
      <div class="guide-body">
        ${ch.steps.map((st, sIdx) => `<div style="margin:5px 0;"><b>${sIdx + 1}.</b> ${st}</div>`).join('')}
        ${ch.tip ? `<div class="guide-tip">💡 <b>${lang === 'en' ? 'Tip' : 'အကြံပြုချက်'}:</b> ${ch.tip}</div>` : ''}
      </div>
    </details>
  `).join('');
}

export function renderGuideBookHTML({ searchQuery = '', role = 'parent', schoolName = '', schoolPhone = '', lang = getLang() } = {}) {
  const isEn = lang === 'en';
  const contactCard = role === 'owner'
    ? renderOwnerRenewalCardHTML(lang)
    : renderSchoolOfficeCardHTML({ schoolName, schoolPhone, lang });
  const badgeText = role === 'owner'
    ? (isEn ? 'School Owner Guide' : 'ကျောင်းပိုင်ရှင် လမ်းညွှန်')
    : role === 'teacher'
      ? (isEn ? 'Teacher Guide' : 'ဆရာမ လမ်းညွှန်')
      : (isEn ? 'Parent Guide' : 'မိဘ လမ်းညွှန်');

  return `
    ${contactCard}
    <div class="card">
      <div class="card-title">
        <span>📖 ${isEn ? 'Simple Intl School User Guide' : 'Simple Intl School အသုံးပြုနည်း လမ်းညွှန်'}</span>
        <span class="badge badge-ok">${esc(badgeText)}</span>
      </div>
      <div class="field" style="margin-bottom:10px;">
        <input id="guide-search-inp" type="text" placeholder="🔍 ${isEn ? 'Search guide (Leave, Activity, Noti, Pickup)...' : 'လမ်းညွှန် ရှာဖွေရန် (ခွင့်စာ, Activity, Noti, Pickup)...'}" value="${esc(searchQuery)}" />
      </div>
      <div id="guide-list-area">${buildGuideMarkup(searchQuery, role, lang)}</div>
    </div>
  `;
}

export function bindGuideEvents(container, toastFn, role = 'parent', lang = getLang()) {
  if (!container) return;
  container.querySelectorAll('[data-copy-phone]').forEach((btn) => {
    btn.onclick = async () => {
      const phone = btn.dataset.copyPhone;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(phone);
          if (toastFn) toast(lang === 'en' ? `📋 Copied: ${phone}` : `📋 ဖုန်းနံပါတ် (${phone}) Copy ကူးပြီးပါပြီ`);
          return;
        }
      } catch (e) {}
      if (toastFn) toast(`☎️ ${phone}`);
    };
  });
  const inp = container.querySelector('#guide-search-inp');
  if (inp) {
    inp.addEventListener('input', (e) => {
      const area = container.querySelector('#guide-list-area');
      if (area) area.innerHTML = buildGuideMarkup(e.target.value, role, lang);
    });
  }
}

export function openQuickGuideModal({ role = 'owner', schoolName = '', schoolPhone = '', toast, lang = getLang() } = {}) {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-box wide">
      <div class="card-title">
        <span>📖 ${lang === 'en' ? 'User Guide & Contact' : 'အသုံးပြုနည်း လမ်းညွှန် & ဆက်သွယ်ရန်'}</span>
        <button id="qg-close" class="btn btn-xs btn-outline">✕ ${lang === 'en' ? 'Close' : 'ပိတ်မည်'}</button>
      </div>
      <div id="qg-body">${renderGuideBookHTML({ searchQuery: '', role, schoolName, schoolPhone, lang })}</div>
    </div>
  `;
  document.body.appendChild(modal);
  bindGuideEvents(modal.querySelector('#qg-body'), toast, role, lang);
  modal.querySelector('#qg-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

// END OF src/guide.js
