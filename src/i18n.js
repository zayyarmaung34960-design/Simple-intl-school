// ============================================================================
// Simple Intl School v1.0 — Bilingual Dictionary (Myanmar & English)
// ============================================================================

const LANG_KEY = 'school_lang_v1';

export function getLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    return saved === 'en' ? 'en' : 'my';
  } catch (e) {
    return 'my';
  }
}

export function setLang(lang) {
  const next = lang === 'en' ? 'en' : 'my';
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch (e) {}
  return next;
}

const DICT = {
  my: {
    appName: 'Simple Intl School',
    loginSub: 'International School စီမံခန့်ခွဲမှုနှင့် မိဘ-ဆရာမ ဆက်သွယ်ရေးစနစ်',
    googleLogin: '🔐 Google Account ဖြင့် ဝင်ရောက်မည်',
    emailOr: '— သို့မဟုတ် Email ဖြင့် စမ်းသပ်/Offline ဝင်ရန် —',
    enterBtn: 'ဝင်မည်',
    logout: 'ထွက်မည်',
    guideBtn: '📖 လမ်းညွှန်စာအုပ်',
    phoneMode: '📱 Phone Mode',
    tabletMode: '📟 Tablet Mode',
    online: '● Online',
    offline: '● Offline',
    syncing: '● Syncing',
    notiBell: 'အသိပေးချက်',
    markAllRead: 'အားလုံးဖတ်ပြီးမှတ်မည်',
    noNoti: 'အသိပေးစာ အသစ်မရှိသေးပါ',
    testNoti: '🔔 Noti စမ်းသပ်မည်',
    enableNoti: '🔔 ဖုန်းအပေါ်ဘား Noti ဖွင့်မည်',
    notiReady: '✅ ဖုန်းအပေါ်ဘား Noti ဖွင့်ထားပြီးဖြစ်ပါသည်',
    notiDenied: '⚠️ Noti ခွင့်ပြုချက် ပိတ်ထားပါသည် — ဖုန်း Settings → Apps → Notifications တွင် Allow ဖွင့်ပါ',
    notiWebNote: 'App အတွင်း Top Banner ပြသပေးမည် (Android APK တွင် ဖုန်း Status Bar ပါ တက်ပါမည်)',
    filterAll: 'အားလုံး',
    filterUnread: 'မဖတ်ရသေး',
    filterActivity: 'Activity / ပွဲ',
    filterLeave: 'ခွင့်စာ',
    filterUrgent: 'အရေးကြီး',
    roleOwner: '🏫 ကျောင်းပိုင်ရှင်',
    roleTeacher: '👩‍🏫 ဆရာမ',
    roleParent: '👨‍👩‍👧 မိဘ',
    roleFounder: '👑 Founder',
    tabDash: '📊 ခြုံငုံကြည့်ရန်',
    tabStudents: '🎒 ကျောင်းသား & အတန်း',
    tabStaff: '👩‍🏫 ဆရာမ & မိဘအကောင့်',
    tabLeaves: '📝 ခွင့်တိုင်စာ',
    tabAtt: '✅ ကျောင်းတက်/ပျက်',
    tabCal: '📅 Activity & ပိတ်ရက်',
    tabDiary: '📒 Diary / အိမ်စာ',
    tabPickup: '🚗 လာကြိုသူ / Code',
    tabChat: '💬 မိဘ-ဆရာမ စာပို့',
    tabFees: '💳 ကျောင်းလခ မှတ်တမ်း',
    tabReport: '📈 Report & Excel',
    tabSettings: '⚙️ ကျောင်းဆက်တင်',
    tabGuide: '📖 လမ်းညွှန်',
    save: 'သိမ်းဆည်းမည်',
    cancel: 'ပိတ်မည်',
    approve: '✅ ခွင့်ပြုမည်',
    reject: '❌ ငြင်းပယ်မည်',
    escalate: '↗️ ပိုင်ရှင်ထံလွှဲ',
    pending: 'စောင့်ဆိုင်းဆဲ',
    approved: 'ခွင့်ပြုပြီး',
    rejected: 'ငြင်းပယ်ပြီး',
    present: 'တက်',
    late: 'နောက်ကျ',
    absent: 'ပျက်',
    excused: 'ခွင့်',
    ackRead: '✅ ဖတ်ပြီး / နားလည်ပါပြီ',
    ackDone: '✅ ဖတ်ပြီးဖြစ်ပါသည်',
    rsvpGoing: '🙋 တက်ရောက်မည်',
    rsvpNo: 'မတက်ရောက်ပါ',
    rsvpPending: 'မဖြေရသေး',
    expiredOwnerTitle: '⏳ ကျောင်းအကောင့် သက်တမ်းကုန်ဆုံးပါပြီ',
    expiredOwnerMsg: 'ဆက်လက်အသုံးပြုရန် အောက်ပါ ဖုန်း / Viber မှတစ်ဆင့် သက်တမ်းတိုးပေးပါရန်။',
    expiredMemberTitle: '⏳ ကျောင်းစနစ် ခေတ္တရပ်ဆိုင်းထားပါသည်',
    expiredMemberMsg: 'App ဆက်လက်အသုံးပြုနိုင်ရန် ကျောင်းရုံးခန်း (သို့မဟုတ်) ကျောင်းပိုင်ရှင်ထံ ဆက်သွယ်ပေးပါခင်ဗျာ။',
    soundOn: '🔊 Noti အသံဖွင့်မည်',
    vibOn: '📳 တုန်ခါမှု (Vibrate) ဖွင့်မည်',
    close: '✕ ပိတ်မည်',
    send: 'ပေးပို့မည်',
    search: 'ရှာဖွေရန်...',
    allergyAlert: 'ဓာတ်မတည့်မှု',
    officeHours: 'ဆက်သွယ်နိုင်ချိန်'
  },
  en: {
    appName: 'Simple Intl School',
    loginSub: 'International School Management & Parent-Teacher Communication App',
    googleLogin: '🔐 Sign in with Google',
    emailOr: '— or sign in with Email (Demo / Offline) —',
    enterBtn: 'Sign In',
    logout: 'Sign Out',
    guideBtn: '📖 User Guide',
    phoneMode: '📱 Phone Mode',
    tabletMode: '📟 Tablet Mode',
    online: '● Online',
    offline: '● Offline',
    syncing: '● Syncing',
    notiBell: 'Alerts',
    markAllRead: 'Mark all read',
    noNoti: 'No new notifications',
    testNoti: '🔔 Test Alert',
    enableNoti: '🔔 Enable Phone Notifications',
    notiReady: '✅ Phone status-bar alerts are enabled',
    notiDenied: '⚠️ Notifications blocked — go to Settings → Apps → Notifications → Allow',
    notiWebNote: 'In-app top banners are active (status-bar heads-up alerts run on Android APK)',
    filterAll: 'All',
    filterUnread: 'Unread',
    filterActivity: 'Activities',
    filterLeave: 'Leaves',
    filterUrgent: 'Urgent',
    roleOwner: '🏫 School Owner',
    roleTeacher: '👩‍🏫 Teacher',
    roleParent: '👨‍👩‍👧 Parent',
    roleFounder: '👑 Founder',
    tabDash: '📊 Dashboard',
    tabStudents: '🎒 Students & Classes',
    tabStaff: '👩‍🏫 Teachers & Parents',
    tabLeaves: '📝 Leave Requests',
    tabAtt: '✅ Attendance',
    tabCal: '📅 Activities & Holidays',
    tabDiary: '📒 Diary / Homework',
    tabPickup: '🚗 Pickup & PIN',
    tabChat: '💬 Messages',
    tabFees: '💳 School Fees',
    tabReport: '📈 Reports & Excel',
    tabSettings: '⚙️ School Settings',
    tabGuide: '📖 Guide Book',
    save: 'Save',
    cancel: 'Cancel',
    approve: '✅ Approve',
    reject: '❌ Reject',
    escalate: '↗️ Escalate to Owner',
    pending: 'Pending',
    approved: 'Approved',
    rejected: 'Rejected',
    present: 'Present',
    late: 'Late',
    absent: 'Absent',
    excused: 'Excused',
    ackRead: '✅ Acknowledge / Read',
    ackDone: '✅ Read',
    rsvpGoing: '🙋 Going',
    rsvpNo: 'Not Going',
    rsvpPending: 'Not Responded',
    expiredOwnerTitle: '⏳ School Subscription Expired',
    expiredOwnerMsg: 'Please contact support via Phone / Viber to renew your school subscription.',
    expiredMemberTitle: '⏳ School Access Temporarily Paused',
    expiredMemberMsg: 'Please contact the school administration office for assistance.',
    soundOn: '🔊 Notification sound',
    vibOn: '📳 Vibration alert',
    close: '✕ Close',
    send: 'Send',
    search: 'Search...',
    allergyAlert: 'Allergy',
    officeHours: 'Office Hours'
  }
};

export function t(key, lang = getLang()) {
  const table = DICT[lang] || DICT.my;
  return table[key] ?? DICT.my[key] ?? key;
}

// END OF src/i18n.js
