/**
 * Oxford International School — Laziz Adhamov uchrashuviga registratsiya boti
 * Google Apps Script + Google Sheet (bepul, server kerak emas)
 *
 * Script Properties (Project Settings → Script properties):
 *   BOT_TOKEN        — BotFather bergan token
 *   DIRECTOR_CHAT_ID — Botir Djurayevning Telegram chat ID si (savollar shunga boradi)
 *   ADMIN_IDS        — admin chat ID lari, vergul bilan (masalan: 12345,67890)
 *   WEBAPP_URL       — Deploy → Web app URL (…/exec)
 */

// ===================== SOZLAMALAR =====================
var EVENT_TITLE = "Laziz Adhamov bilan uchrashuv";
var EVENT_DATE  = "22-noyabr";
var CLASSES = [
  "5-A","5-B","5-V",
  "6-A","6-B","6-V",
  "7-A","7-B","7-V","7-G",
  "8-A","8-B","8-V","8-G","8-D",
  "9-A","9-B","9-V","9-G","9-D","9-Y",
  "10-A","10-B","10-V","10-G","10-D",
  "11-A","11-B","11-V"
];
var CAPACITY = 186; // zal sig'imi — faqat adminlar uchun hisob (ro'yxatdan o'tish cheklanmaydi)
var ORG_OXFORD = "Oxford International School";
var ORG_FAST   = "Fast Education";
var ORGS = [ORG_OXFORD, ORG_FAST];
var REG_SHEET = "Registratsiya";
var Q_SHEET   = "Savollar";

var BTN_ASK    = "❓ Savol berish";
var BTN_NO_Q   = "Savolim yo'q";
var BTN_MYINFO = "📋 Ma'lumotlarim";
var BTN_PHONE  = "📱 Raqamni yuborish";

// Eslatma tugmalari (tadbirdan oldin "kelasizmi?" so'rovi)
var REM_YES = "rem:yes";
var REM_NO  = "rem:no";
var REM_ALL = "rem:all";
var CANCEL_SHEET = "Bekor qilinganlar";
var ST_ASKED = "So'raldi";
var ST_YES   = "Tasdiqladi ✅";

// ===================== TELEGRAM =====================
var PROPS_ = null;
function prop_(k) {
  if (!PROPS_) PROPS_ = PropertiesService.getScriptProperties().getProperties();
  return PROPS_[k] || "";
}

function req_(method, payload) {
  return {
    url: "https://api.telegram.org/bot" + prop_("BOT_TOKEN") + "/" + method,
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };
}

// Tezlik uchun: shoshilinch bo'lmagan so'rovlar (tugma javobi, tugmani o'zgartirish) navbatga qo'yiladi
// va keyingi xabar bilan bir vaqtda (parallel) yuboriladi.
var PENDING_ = [];
function tgLater_(method, payload) { PENDING_.push(req_(method, payload)); }
function flush_() {
  if (!PENDING_.length) return;
  var reqs = PENDING_; PENDING_ = [];
  UrlFetchApp.fetchAll(reqs);
}

function tg_(method, payload) {
  var reqs = PENDING_.concat([req_(method, payload)]);
  PENDING_ = [];
  var res = UrlFetchApp.fetchAll(reqs);
  return JSON.parse(res[res.length - 1].getContentText());
}

function send_(chatId, text, keyboard) {
  var p = { chat_id: chatId, text: text, parse_mode: "HTML", disable_web_page_preview: true };
  if (keyboard) p.reply_markup = keyboard;
  return tg_("sendMessage", p);
}

function esc_(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function kbRemove_() { return { remove_keyboard: true }; }

// Inline tugma: bosilganda tugma matni xuddi foydalanuvchi yozgandek qayta ishlanadi
function ib_(t) { return { text: t, callback_data: t }; }

function kbMain_() {
  return { inline_keyboard: [[ib_(BTN_ASK)], [ib_(BTN_MYINFO)]] };
}

function kbClasses_() {
  var rows = [], row = [], grade = null;
  CLASSES.forEach(function (c) {
    var g = c.split("-")[0];
    if (grade !== null && g !== grade) { rows.push(row); row = []; }
    grade = g;
    row.push(ib_(c));
  });
  if (row.length) rows.push(row);
  return { inline_keyboard: rows };
}

function kbFastClasses_() {
  var rows = [], row = [];
  for (var g = 1; g <= 11; g++) {
    row.push(ib_(g + "-sinf"));
    if (row.length === 4) { rows.push(row); row = []; }
  }
  if (row.length) rows.push(row);
  return { inline_keyboard: rows };
}

function kbOrg_() {
  return { inline_keyboard: ORGS.map(function (o) { return [ib_(o)]; }) };
}

function kbPhone_() {
  return { keyboard: [[{ text: BTN_PHONE, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };
}

function kbQuestion_() {
  return { inline_keyboard: [[ib_(BTN_ASK), ib_(BTN_NO_Q)]] };
}

// ===================== HOLAT (state) =====================
function getState_(chatId) {
  var s = CacheService.getScriptCache().get("st_" + chatId);
  return s ? JSON.parse(s) : {};
}
function setState_(chatId, st) {
  CacheService.getScriptCache().put("st_" + chatId, JSON.stringify(st), 21600);
}
function clearState_(chatId) { CacheService.getScriptCache().remove("st_" + chatId); }

// Ro'yxatdan o'tganlik ma'lumoti keshda saqlanadi — har xabarda jadvalni o'qimaslik uchun
function cacheReg_(chatId, r) {
  CacheService.getScriptCache().put("reg_" + chatId,
    JSON.stringify({ name: r.name, cls: r.cls, phone: r.phone, org: r.org }), 21600);
}
function uncacheReg_(chatId) { CacheService.getScriptCache().remove("reg_" + chatId); }
function getReg_(chatId) {
  var c = CacheService.getScriptCache().get("reg_" + chatId);
  if (c) return JSON.parse(c);
  var r = findReg_(chatId);
  if (r) cacheReg_(chatId, r);
  return r;
}

// Zal sig'imi faqat adminlar uchun hisob: ro'yxatdan o'tish cheklanmaydi
function capacity_() { return parseInt(prop_("CAPACITY"), 10) || CAPACITY; }
function regCount_() { return Math.max(regSheet_().getLastRow() - 1, 0); }

// Ro'yxatdagilar soni sig'imga yetganda adminlarga BIR MARTA ogohlantirish
function checkCapacityAlert_() {
  if (prop_("CAP_ALERTED") === "1") return;
  if (regCount_() < capacity_()) return;
  PropertiesService.getScriptProperties().setProperty("CAP_ALERTED", "1");
  notifyAdmins_("⚠️ Ro'yxatdan o'tganlar soni zal sig'imiga (" + capacity_() + ") yetdi.\nHozir: <b>" + regCount_() + "</b>. /stat");
}

function notifyAdmins_(text, exceptId) {
  prop_("ADMIN_IDS").split(",").map(function (s) { return s.trim(); }).filter(String).forEach(function (id) {
    if (exceptId && String(exceptId) === id) return;
    tgLater_("sendMessage", { chat_id: id, text: text, parse_mode: "HTML" });
  });
}

// ===================== JADVAL =====================
var SH_ = {};
function sheet_(name, headers) {
  if (SH_[name]) return SH_[name];
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.getRange(1, 1, 1, headers.length).setFontWeight("bold").setBackground("#0b2a5b").setFontColor("#ffffff");
    sh.setFrozenRows(1);
  }
  // eski varaqda yangi ustun sarlavhasi bo'lmasa, qo'shamiz
  if (sh.getLastColumn() < headers.length) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight("bold").setBackground("#0b2a5b").setFontColor("#ffffff");
  }
  SH_[name] = sh;
  return sh;
}
var REG_HEADERS = ["№", "Sana/vaqt", "Ism familiya", "Sinf", "Telefon", "Telegram ID", "Telegram username", "Maktab / markaz", "Kelishini tasdiqlash"];
function regSheet_() { return sheet_(REG_SHEET, REG_HEADERS); }
function cancelSheet_() { return sheet_(CANCEL_SHEET, REG_HEADERS.concat(["Bekor qilingan vaqt"])); }
function qSheet_() {
  return sheet_(Q_SHEET, ["№", "Sana/vaqt", "Ism familiya", "Sinf", "Savol", "Telegram ID", "Direktorga yuborildi", "Maktab / markaz"]);
}

function findReg_(chatId) {
  var sh = regSheet_();
  var last = sh.getLastRow();
  if (last < 2) return null;
  var ids = sh.getRange(2, 6, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(chatId)) {
      var r = sh.getRange(i + 2, 1, 1, 9).getValues()[0];
      return { row: i + 2, name: r[2], cls: r[3], phone: r[4], org: r[7] || ORG_OXFORD, status: r[8] };
    }
  }
  return null;
}

function now_() { return Utilities.formatDate(new Date(), "Asia/Tashkent", "dd.MM.yyyy HH:mm"); }

// ===================== ASOSIY =====================
function doPost(e) {
  try {
    var update = JSON.parse(e.postData.contents);
    // Telegram ba'zan bir xabarni qayta yuboradi — takrorlarni tashlab yuboramiz
    var cache = CacheService.getScriptCache();
    var key = "u_" + update.update_id;
    if (cache.get(key)) return;
    cache.put(key, "1", 21600);

    if (update.message) handleMessage_(update.message);
    else if (update.callback_query) handleCallback_(update.callback_query);
    flush_();
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
  }
  // Hech narsa qaytarmaymiz: Apps Script 302 qaytarmasligi uchun (Telegram 200 OK oladi)
}

function doGet() { return ContentService.createTextOutput("Bot ishlayapti ✅"); }
function ok_() { return ContentService.createTextOutput("ok"); }

function handleCallback_(cq) {
  tgLater_("answerCallbackQuery", { callback_query_id: cq.id });
  if (!cq.message) return;
  var label = cq.data === REM_YES ? "Ha, kelaman" : cq.data === REM_NO ? "Yo'q, kela olmayman" :
    cq.data === REM_ALL ? "Yuborish boshlandi" : cq.data;
  // bosilgan tugmalarni olib tashlaymiz va tanlovni xabar ostida ko'rsatamiz
  tgLater_("editMessageReplyMarkup", { chat_id: cq.message.chat.id, message_id: cq.message.message_id,
    reply_markup: { inline_keyboard: [[{ text: "✅ " + label, callback_data: "_" }]] } });
  if (cq.data === "_") return;
  if (cq.data === REM_YES || cq.data === REM_NO) { handleReminderAnswer_(cq.message.chat.id, cq.data === REM_YES); return; }
  if (cq.data === REM_ALL) {
    if (!isAdmin_(cq.message.chat.id)) return;
    send_(cq.message.chat.id, "⏳ Eslatma yuborilmoqda... (bir necha daqiqa olishi mumkin)");
    var r = sendReminders();
    send_(cq.message.chat.id, "✅ Eslatma yuborildi: <b>" + r.sent + "</b> kishiga.\nXato (botni bloklaganlar): <b>" + r.failed + "</b>" +
      (r.left ? "\n⚠️ Vaqt yetmadi, yana <b>" + r.left + "</b> kishi qoldi — /eslatma_yubor ni qayta bosing." : ""));
    return;
  }
  handleMessage_({ chat: cq.message.chat, from: cq.from, text: cq.data });
}

// Yangi bir martalik taklif kodi yaratadi (eskisi bekor bo'ladi) va havolani qaytaradi
function makeDirectorInvite_() {
  var code = Utilities.getUuid().replace(/-/g, "").slice(0, 24);
  PropertiesService.getScriptProperties().setProperty("DIRECTOR_INVITE", code);
  return "https://t.me/" + tg_("getMe", {}).result.username + "?start=dir_" + code;
}
// Muharrirdan Run qilish uchun: havolani log'ga chiqaradi
function directorLink() { console.log(makeDirectorInvite_()); }

// Taklif kodi to'g'ri bo'lsa: ADMIN_IDS ga qo'shadi, DIRECTOR_CHAT_ID qiladi, kodni bekor qiladi
function acceptDirectorInvite_(msg, code) {
  var chatId = String(msg.chat.id);
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var saved = props.getProperty("DIRECTOR_INVITE");
    if (!saved || saved !== code) return false;
    var admins = (props.getProperty("ADMIN_IDS") || "").split(",").map(function (s) { return s.trim(); }).filter(String);
    if (admins.indexOf(chatId) < 0) admins.push(chatId);
    props.setProperties({ ADMIN_IDS: admins.join(","), DIRECTOR_CHAT_ID: chatId });
    props.deleteProperty("DIRECTOR_INVITE");
    PROPS_ = null;
  } finally { lock.releaseLock(); }
  clearState_(chatId);
  var name = [msg.from && msg.from.first_name, msg.from && msg.from.last_name].filter(function (x) { return x; }).join(" ") || chatId;
  var uname = msg.from && msg.from.username ? " (@" + msg.from.username + ")" : "";
  send_(chatId, "Assalomu alaykum, Botir aka! 👋\n\nSiz bot administratorisiz ✅\n" +
    "O'quvchilarning Laziz Adhamovga savollari shu yerga keladi.\n\n" +
    "/admin — boshqaruv paneli\n/savollar_hammasi — barcha savollar");
  setAdminCommands();
  notifyAdmins_("✅ Direktor havola orqali ulandi: <b>" + esc_(name) + "</b>" + esc_(uname) + "\nSavollar endi unga boradi.", chatId);
  handleMessage_({ chat: msg.chat, from: msg.from, text: "/admin" });
  return true;
}

function isAdmin_(chatId) {
  return prop_("ADMIN_IDS").split(",").map(function (s) { return s.trim(); }).indexOf(String(chatId)) >= 0;
}

function handleMessage_(msg) {
  var chatId = msg.chat.id;
  if (msg.chat.type !== "private") return;
  var text = (msg.text || "").trim();
  var st = getState_(chatId);

  // --- buyruqlar ---
  if (text === "/id") {
    send_(chatId, "Sizning chat ID: <code>" + chatId + "</code>");
    return;
  }
  // Direktor taklif havolasi: t.me/<bot>?start=<kod> — bosilishi bilan admin + direktor bo'ladi (bir martalik)
  var startPayload = (text.match(/^\/start\s+(\S+)$/) || [])[1];
  if (startPayload) {
    var dm = startPayload.match(/^dir_(\w+)$/);
    if (dm && acceptDirectorInvite_(msg, dm[1])) return;
    text = "/start"; // noto'g'ri yoki ishlatilgan kod — oddiy /start
  }
  if ((text === "/direktor_havola" || text === "/direktor_link") && isAdmin_(chatId)) {
    var link = makeDirectorInvite_();
    send_(chatId, "🔗 <b>Direktor uchun taklif havolasi</b> (bir martalik):\n\n" + link +
      "\n\nShu havolani Botir Djurayevga yuboring. U bosib, botda «Start» ni bossa:\n" +
      "• admin bo'ladi (/admin, /stat, /savollar ...)\n• o'quvchilarning yangi savollari endi unga keladi.\n\n" +
      "Havola bir marta ishlaydi. Yangisi kerak bo'lsa, /direktor_havola ni qayta yuboring (eskisi bekor bo'ladi).");
    setAdminCommands();
    return;
  }
  if (text === "/admin") {
    if (!isAdmin_(chatId)) { send_(chatId, "Bu bo'lim faqat adminlar uchun."); return; }
    send_(chatId, "🛠 <b>Admin panel</b>\n🏛 Ro'yxatda: <b>" + regCount_() + " / " + capacity_() + "</b>\nKerakli amalni tanlang:", { inline_keyboard: [
      [ib_("/stat")],
      [{ text: "📋 Barcha savollar", callback_data: "/savollar_hammasi" }, { text: "❓ Oxirgi 30", callback_data: "/savollar" }],
      [{ text: "📣 Eslatmani hammaga yuborish", callback_data: "/eslatma_yubor" }],
      [{ text: "🧪 Eslatmani o'zimga sinash", callback_data: "/eslatma_test" }],
      [{ text: "📄 Jadvalni ochish", url: SpreadsheetApp.getActiveSpreadsheet().getUrl() }]
    ] });
    return;
  }
  if (text === "/stat" && isAdmin_(chatId)) { sendStat_(chatId); return; }
  var qModes = { "/savollar": "last", "/savollar_hammasi": "all", "/savollar_oxford": "oxford", "/savollar_fast": "fast" };
  if (qModes[text] && (isAdmin_(chatId) || String(chatId) === prop_("DIRECTOR_CHAT_ID"))) {
    sendQuestions_(chatId, qModes[text]);
    return;
  }
  if (text === "/eslatma_test" && isAdmin_(chatId)) {
    var r0 = getReg_(chatId);
    if (!r0) { send_(chatId, "Sinash uchun avval o'zingiz ro'yxatdan o'ting: /start"); return; }
    sendReminderTo_(chatId);
    return;
  }
  if (text === "/eslatma_yubor" && isAdmin_(chatId)) {
    var sh0 = regSheet_(), last0 = sh0.getLastRow(), waiting = 0;
    if (last0 >= 2) sh0.getRange(2, 6, last0 - 1, 4).getValues().forEach(function (r) { if (r[0] && !r[3]) waiting++; });
    send_(chatId, "📣 Eslatma («Ertaga uchrashuvga aniq kelasizmi? Ha / Yo'q») hali so'ralmagan <b>" + waiting +
      "</b> kishiga yuboriladi.\nTasdiqlaysizmi?", { inline_keyboard: [[{ text: "✅ Ha, hammaga yuborilsin", callback_data: REM_ALL }]] });
    return;
  }
  if (text === "/start" || text === "/restart") {
    var reg = getReg_(chatId);
    if (reg && text === "/start") {
      clearState_(chatId);
      send_(chatId, "Siz allaqachon ro'yxatdan o'tgansiz ✅\n\n" + regText_(reg) +
        "\n\nLaziz Adhamovga savolingiz bo'lsa, «" + BTN_ASK + "» tugmasini bosing.", kbMain_());
      return;
    }
    setState_(chatId, { step: "org" });
    send_(chatId,
      "Assalomu alaykum! 👋\n\n<b>Oxford International School</b>\n" +
      "<b>" + EVENT_TITLE + "</b> — " + EVENT_DATE + "\n\n" +
      "Uchrashuvda qatnashish uchun ro'yxatdan o'ting.\n\n" +
      "1/4. <b>Qayerda o'qiysiz?</b> Pastdagi tugmalardan tanlang 👇", kbOrg_());
    return;
  }

  if (st.step === "org") {
    if (ORGS.indexOf(text) < 0) {
      send_(chatId, "Iltimos, pastdagi tugmalardan birini tanlang 👇", kbOrg_());
      return;
    }
    st.org = text;
    st.step = "name";
    setState_(chatId, st);
    send_(chatId, "2/4. <b>Ism va familiyangizni</b> yozing:\n<i>Masalan: Aliyev Sardor</i>", kbRemove_());
    return;
  }

  // --- ro'yxatdan o'tish bosqichlari ---
  if (st.step === "name") {
    if (text.split(/\s+/).length < 2 || text.length < 5 || text.length > 60 || /^\//.test(text)) {
      send_(chatId, "Iltimos, ism va familiyangizni to'liq yozing.\n<i>Masalan: Aliyev Sardor</i>");
      return;
    }
    st.name = text.replace(/\s+/g, " ");
    st.step = "class";
    setState_(chatId, st);
    if (st.org === ORG_FAST) send_(chatId, "3/4. <b>Sinfingizni</b> tanlang:", kbFastClasses_());
    else send_(chatId, "3/4. <b>Sinfingizni</b> tanlang:", kbClasses_());
    return;
  }

  if (st.step === "class") {
    var cls;
    if (st.org === ORG_FAST) {
      cls = text.replace(/\s+/g, " ");
      if (!cls || cls.length > 30 || /^\//.test(cls)) {
        send_(chatId, "Iltimos, sinfingizni tugmalardan tanlang 👇", kbFastClasses_());
        return;
      }
    } else {
      cls = text.toUpperCase().replace(/\s+/g, "").replace(/^(\d+)([A-ZА-Я])$/, "$1-$2");
      if (CLASSES.indexOf(cls) < 0) {
        send_(chatId, "Iltimos, sinfingizni pastdagi tugmalardan tanlang 👇", kbClasses_());
        return;
      }
    }
    st.cls = cls;
    st.step = "phone";
    setState_(chatId, st);
    send_(chatId, "4/4. <b>Telefon raqamingizni</b> yuboring.\n«" + BTN_PHONE +
      "» tugmasini bosing yoki raqamni yozing (masalan: 90 123 45 67).", kbPhone_());
    return;
  }

  if (st.step === "phone") {
    var phone = "";
    if (msg.contact && msg.contact.phone_number) phone = msg.contact.phone_number;
    else phone = text;
    var digits = phone.replace(/\D/g, "");
    if (digits.length === 9) digits = "998" + digits;
    if (!/^998\d{9}$/.test(digits)) {
      send_(chatId, "Raqam noto'g'ri. Iltimos, tugmani bosing yoki 9 xonali raqam yozing (masalan: 90 123 45 67).", kbPhone_());
      return;
    }
    st.phone = "+" + digits;
    st.org = st.org || ORG_OXFORD;
    // Tezlik: avval keshga yozib, javobni yuboramiz; jadvalga keyin yozamiz
    cacheReg_(chatId, st);
    setState_(chatId, { step: "askq" });
    send_(chatId,
      "✅ <b>Ro'yxatdan o'tdingiz!</b>\n\n" + regText_(st) +
      "\n\n<b>Laziz Adhamovga savolingiz bormi?</b>\nSavollaringiz maktab direktoriga yetkaziladi.", kbQuestion_());
    saveReg_(msg, st);
    checkCapacityAlert_();
    return;
  }

  // --- savol ---
  if (text === BTN_ASK) {
    if (!getReg_(chatId)) { send_(chatId, "Avval ro'yxatdan o'ting: /start", kbRemove_()); return; }
    setState_(chatId, { step: "question" });
    send_(chatId, "Savolingizni yozing ✍️\n<i>Bitta xabarda bitta savol.</i>", kbRemove_());
    return;
  }
  if (text === BTN_NO_Q) {
    clearState_(chatId);
    send_(chatId, "Rahmat! " + EVENT_DATE + " kuni uchrashuvda ko'rishguncha 🤝\n" +
      "Keyinroq savol tug'ilsa, «" + BTN_ASK + "» tugmasini bosing.", kbMain_());
    return;
  }
  if (st.step === "question") {
    if (!text || text.length < 5) { send_(chatId, "Savolingizni matn ko'rinishida yozing."); return; }
    if (text.length > 1500) { send_(chatId, "Savol juda uzun. Iltimos, qisqaroq yozing (1500 belgigacha)."); return; }
    var reg2 = getReg_(chatId);
    if (!reg2) { send_(chatId, "Avval ro'yxatdan o'ting: /start", kbRemove_()); return; }
    clearState_(chatId);
    // Tezlik: avval o'quvchiga javob, keyin direktorga yuborish va jadvalga yozish
    send_(chatId, "✅ Savolingiz qabul qilindi va direktorga yuborildi. Rahmat!\n\nYana savol bo'lsa, «" +
      BTN_ASK + "» tugmasini bosing.", kbMain_());
    saveQuestion_(msg, reg2, text);
    return;
  }

  if (text === BTN_MYINFO) {
    var r = getReg_(chatId);
    if (r) send_(chatId, regText_(r) + "\n\nMa'lumotni o'zgartirish uchun: /restart", kbMain_());
    else send_(chatId, "Siz hali ro'yxatdan o'tmagansiz: /start", kbRemove_());
    return;
  }

  // --- tushunarsiz xabar ---
  if (getReg_(chatId)) send_(chatId, "Savol berish uchun «" + BTN_ASK + "» tugmasini bosing.", kbMain_());
  else send_(chatId, "Ro'yxatdan o'tish uchun /start ni bosing.", kbRemove_());
}

function regText_(r) {
  return "👤 " + esc_(r.name) + "\n🏫 " + esc_(r.org || ORG_OXFORD) + ", " + esc_(r.cls) + "\n📞 " + esc_(r.phone);
}

function saveReg_(msg, st) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = regSheet_();
    var username = msg.from && msg.from.username ? "@" + msg.from.username : "";
    var existing = findReg_(msg.chat.id);
    if (existing) {
      sh.getRange(existing.row, 2, 1, 8).setValues([[now_(), st.name, st.cls, "'" + st.phone, String(msg.chat.id), username, st.org || ORG_OXFORD, ""]]);
    } else {
      sh.appendRow([nextSeq_("SEQ_REG", sh), now_(), st.name, st.cls, "'" + st.phone, String(msg.chat.id), username, st.org || ORG_OXFORD, ""]);
    }
  } finally { lock.releaseLock(); }
}

// № uchun alohida hisoblagich: qatorlar o'chirilsa ham raqamlar takrorlanmaydi (lock ichida chaqiriladi)
function nextSeq_(key, sh) {
  var props = PropertiesService.getScriptProperties();
  var n = parseInt(props.getProperty(key), 10);
  if (!n) {
    n = 0;
    var last = sh.getLastRow();
    if (last >= 2) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { n = Math.max(n, Number(r[0]) || 0); });
  }
  n++;
  props.setProperty(key, String(n));
  return n;
}

function saveQuestion_(msg, reg, question) {
  var directorId = prop_("DIRECTOR_CHAT_ID");
  var sent = "yo'q";
  if (directorId) {
    var res = send_(directorId,
      "❓ <b>Laziz Adhamovga yangi savol</b>\n\n" +
      "👤 " + esc_(reg.name) + " (" + esc_(reg.org) + ", " + esc_(reg.cls) + ")\n\n" +
      "💬 " + esc_(question));
    if (res && res.ok) sent = "ha";
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = qSheet_();
    var n = Math.max(sh.getLastRow(), 1);
    sh.appendRow([n, now_(), reg.name, reg.cls, question, String(msg.chat.id), sent, reg.org]);
  } finally { lock.releaseLock(); }
}

function sendStat_(chatId) {
  var sh = regSheet_();
  var last = sh.getLastRow();
  var total = Math.max(last - 1, 0);
  var counts = {}, fast = 0, yes = 0, asked = 0;
  if (total) sh.getRange(2, 1, total, 9).getValues().forEach(function (r) {
    if (r[7] === ORG_FAST) fast++;
    else counts[r[3]] = (counts[r[3]] || 0) + 1;
    if (r[8] === ST_YES) yes++;
    else if (r[8] === ST_ASKED) asked++;
  });
  var cancelled = Math.max(cancelSheet_().getLastRow() - 1, 0);
  var lines = CLASSES.filter(function (c) { return counts[c]; }).map(function (c) { return c + ": " + counts[c]; });
  var qCount = Math.max(qSheet_().getLastRow() - 1, 0);
  var cap = capacity_();
  send_(chatId, "📊 <b>Statistika</b>\n\n" +
    "🏛 Ro'yxatda: <b>" + total + " / " + cap + "</b>" + (total > cap ? "  ⚠️ " + cap + " dan " + (total - cap) + " ta ko'p" : "") + "\n" +
    ORG_OXFORD + ": <b>" + (total - fast) + "</b>\n" + ORG_FAST + ": <b>" + fast + "</b>\nSavollar: <b>" + qCount + "</b>" +
    "\n\n<b>Eslatma natijasi</b>\n✅ Tasdiqlagan: <b>" + yes + " / " + cap + "</b>\n⏳ Javob kutilmoqda: <b>" + asked +
    "</b>\n❌ Bekor qilgan: <b>" + cancelled + "</b>" +
    "\n\n" + (lines.join("\n") || "—") + "\n\n📄 Jadval: " + SpreadsheetApp.getActiveSpreadsheet().getUrl());
}

// /savollar — oxirgi 30 ta savol; /savollar_hammasi — barcha savollar (adminlar va direktor uchun)
// Har bir savol: kim, qachon, qaysi maktab/markaz, qaysi sinf
// mode: "last" (oxirgi 30), "all" (hammasi), "oxford" / "fast" (faqat shu tashkilot)
function sendQuestions_(chatId, mode) {
  var sh = qSheet_();
  var last = sh.getLastRow();
  if (last < 2) { send_(chatId, "Hozircha savollar yo'q."); return; }
  var rows = sh.getRange(2, 1, last - 1, 8).getValues();
  var total = rows.length, title;
  if (mode === "oxford" || mode === "fast") {
    var org = mode === "fast" ? ORG_FAST : ORG_OXFORD;
    rows = rows.filter(function (r) { return (r[7] || ORG_OXFORD) === org; });
    title = "📋 <b>Savollar — " + org + "</b>\nJami: <b>" + rows.length + "</b> (umumiy " + total + ")\n";
  } else if (mode === "all") {
    title = "📋 <b>Barcha savollar</b>\nJami savollar: <b>" + total + "</b>\n";
  } else {
    rows = rows.slice(-30);
    title = "❓ <b>Oxirgi savollar</b>\nJami savollar: <b>" + total + "</b> (bu yerda oxirgi " + rows.length + " tasi)\n";
  }
  if (!rows.length) { send_(chatId, title + "\nSavollar yo'q."); return; }
  var chunks = [], cur = title;
  rows.forEach(function (r) {
    var when = r[1] instanceof Date ? Utilities.formatDate(r[1], "Asia/Tashkent", "dd.MM.yyyy HH:mm") : String(r[1]);
    var q = String(r[4]); if (q.length > 600) q = q.slice(0, 600) + "…";
    var item = "\n<b>#" + r[0] + "</b> · " + esc_(when) +
      "\n👤 " + esc_(r[2]) + " — " + esc_(r[7] || ORG_OXFORD) + ", " + esc_(r[3]) +
      "\n💬 " + esc_(q) + "\n";
    if ((cur + item).length > 3800) { chunks.push(cur); cur = ""; }
    cur += item;
  });
  chunks.push(cur);
  if (chunks.length > 25) {
    chunks = chunks.slice(0, 25);
    chunks.push("⚠️ Savollar juda ko'p — qolganini jadvalning «Savollar» varag'ida ko'ring:\n" + SpreadsheetApp.getActiveSpreadsheet().getUrl());
  }
  chunks.forEach(function (c, i) { if (i) Utilities.sleep(300); send_(chatId, c); });
  // Oxirida filtr tugmalari
  send_(chatId, "Boshqa ko'rinish:", { inline_keyboard: [
    [{ text: "📋 Hammasi", callback_data: "/savollar_hammasi" }, { text: "❓ Oxirgi 30", callback_data: "/savollar" }],
    [{ text: "Oxford", callback_data: "/savollar_oxford" }, { text: "Fast Education", callback_data: "/savollar_fast" }]
  ] });
}

// ===================== ESLATMA (tadbirdan oldin "kelasizmi?") =====================
function kbReminder_() {
  return { inline_keyboard: [[
    { text: "✅ Ha, kelaman", callback_data: REM_YES },
    { text: "❌ Yo'q, kela olmayman", callback_data: REM_NO }
  ]] };
}

function reminderText_(name) {
  return "Assalomu alaykum, <b>" + esc_(name) + "</b>! 👋\n\n" +
    "Ertaga — <b>" + EVENT_DATE + "</b> kuni <b>" + EVENT_TITLE + "</b>.\n\n" +
    "<b>Uchrashuvga aniq kelasizmi?</b>\n<i>«Yo'q» desangiz, ro'yxatdan o'chirilasiz.</i>";
}

// /eslatma_test — faqat adminning o'ziga
function sendReminderTo_(chatId) {
  var r = getReg_(chatId);
  if (r) send_(chatId, reminderText_(r.name), kbReminder_());
}

// Vaqtli trigger shu funksiyani ishga tushiradi (Triggers → Add trigger → sendReminders → Time-driven → Specific date and time).
// Qayta ishga tushirilsa, faqat hali so'ralmaganlarga yuboradi.
function sendReminders() {
  var started = Date.now();
  var sh = regSheet_();
  var last = sh.getLastRow();
  if (last < 2) return { sent: 0, failed: 0, left: 0 };
  var todo = [];
  sh.getRange(2, 1, last - 1, 9).getValues().forEach(function (r) {
    if (r[5] && !r[8]) todo.push({ chat: String(r[5]), name: r[2] });
  });
  var sent = 0, failed = 0;
  for (var i = 0; i < todo.length; i += 25) {
    if (Date.now() - started > 5 * 60 * 1000) { console.warn("Vaqt tugadi — sendReminders ni qayta ishga tushiring (qolganlarga yuboradi)."); break; }
    var batch = todo.slice(i, i + 25);
    var res = UrlFetchApp.fetchAll(batch.map(function (t) {
      return req_("sendMessage", { chat_id: t.chat, text: reminderText_(t.name), parse_mode: "HTML", reply_markup: kbReminder_() });
    }));
    var marks = {};
    batch.forEach(function (t, j) {
      var ok = false;
      try { ok = JSON.parse(res[j].getContentText()).ok; } catch (e) {}
      marks[t.chat] = ok ? ST_ASKED : "xato (bot bloklangan?)";
      if (ok) sent++; else failed++;
    });
    markByChat_(marks);
    Utilities.sleep(1100); // Telegram limiti: ~30 xabar/soniya
  }
  console.log("Eslatma: yuborildi " + sent + ", xato " + failed + ", jami navbatda " + todo.length);
  return { sent: sent, failed: failed, left: todo.length - sent - failed };
}

// Belgilarni qator raqami bo'yicha emas, Telegram ID bo'yicha qo'yamiz (oraliqda qatorlar o'chirilishi mumkin)
function markByChat_(marks) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = regSheet_();
    var last = sh.getLastRow();
    if (last < 2) return;
    var ids = sh.getRange(2, 6, last - 1, 1).getValues();
    var col = sh.getRange(2, 9, last - 1, 1).getValues();
    ids.forEach(function (r, i) { var m = marks[String(r[0])]; if (m && !col[i][0]) col[i][0] = m; });
    sh.getRange(2, 9, last - 1, 1).setValues(col);
  } finally { lock.releaseLock(); }
}

function handleReminderAnswer_(chatId, yes) {
  var reply;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var reg = findReg_(chatId);
    if (!reg) {
      reply = "Siz ro'yxatda topilmadingiz. Ro'yxatdan o'tish uchun: /start";
    } else if (yes) {
      regSheet_().getRange(reg.row, 9).setValue(ST_YES);
      reply = "Rahmat! ✅ Ro'yxatda qolasiz. " + EVENT_DATE + " kuni uchrashuvda kutamiz 🤝";
    } else {
      var sh = regSheet_();
      var row = sh.getRange(reg.row, 1, 1, 9).getValues()[0];
      row[4] = "'" + String(row[4]).replace(/^'/, "");
      cancelSheet_().appendRow(row.concat([now_()]));
      sh.deleteRow(reg.row);
      uncacheReg_(chatId);
      clearState_(chatId);
      reply = "Tushunarli. Siz ro'yxatdan o'chirildingiz.\nFikringiz o'zgarsa, /start ni bosib qayta ro'yxatdan o'tishingiz mumkin.";
    }
  } finally { lock.releaseLock(); }
  send_(chatId, reply, kbRemove_());
}

// ===================== O'RNATISH (muharrirdan bir marta ishga tushiriladi) =====================
function setup() {
  regSheet_();
  qSheet_();
  var url = prop_("WEBAPP_URL");
  if (!url) throw new Error("Script properties ga WEBAPP_URL ni kiriting (Deploy → Web app URL).");
  var res = tg_("setWebhook", { url: url, drop_pending_updates: true, allowed_updates: ["message", "callback_query"] });
  console.log(JSON.stringify(res));
  tg_("setMyCommands", { commands: [
    { command: "start", description: "Ro'yxatdan o'tish" },
    { command: "restart", description: "Ma'lumotni qayta kiritish" }
  ]});
  console.log(JSON.stringify(tg_("getWebhookInfo", {})));
}

// Adminlarning Telegram "Menu" ro'yxatiga admin buyruqlarini qo'shadi (muharrirdan bir marta Run qilinadi;
// ADMIN_IDS o'zgarsa qayta Run qiling)
function setAdminCommands() {
  var cmds = [
    { command: "admin", description: "🛠 Admin panel" },
    { command: "stat", description: "📊 Statistika" },
    { command: "savollar", description: "❓ Oxirgi 30 savol" },
    { command: "savollar_hammasi", description: "📋 Barcha savollar" },
    { command: "eslatma_yubor", description: "📣 Eslatmani hammaga yuborish" },
    { command: "eslatma_test", description: "🧪 Eslatmani o'zimga sinash" },
    { command: "direktor_havola", description: "🔗 Direktor uchun taklif havolasi" },
    { command: "start", description: "Ro'yxatdan o'tish" },
    { command: "restart", description: "Ma'lumotni qayta kiritish" }
  ];
  prop_("ADMIN_IDS").split(",").map(function (s) { return s.trim(); }).filter(String).forEach(function (id) {
    console.log(id + ": " + JSON.stringify(tg_("setMyCommands", { commands: cmds, scope: { type: "chat", chat_id: id } })));
  });
}

function webhookInfo() { console.log(JSON.stringify(tg_("getWebhookInfo", {}))); }
