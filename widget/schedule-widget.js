// Виджет расписания и домашки для приложения Scriptable (iOS).
//
// Установка:
//   1. Поставить Scriptable из App Store.
//   2. Положить этот файл в iCloud Drive → Scriptable (или создать скрипт и вставить код).
//   3. Заполнить baseUrl ниже — адрес, по которому отдаются schedule.json и homework.json.
//   4. Главный экран → «+» → Scriptable → размер → «Изменить виджет» → выбрать скрипт.
//
// Данные берутся с сервера при каждом обновлении. Если сети нет, показываются
// последние сохранённые. Частоту обновлений задаёт iOS, тап по виджету запускает
// скрипт и открывает предпросмотр.
//
// Что показывает: ближайший день с парами (одинаковые пары подряд склеены в один
// блок), под ним ближайшие дедлайны, а если осталось место — следующие дни.
// Тап по паре, дню или дедлайну открывает подробности: пары этого дня и что сдать.
// Кнопки ‹ › листают недели в большом виджете и дни в среднем (нужна iOS 17 или новее).

// ───────────── Настройки ─────────────
const CONFIG = {
  // Адрес без слэша в конце, например "https://example.com". Рядом лежат
  // schedule.json и homework.json.
  baseUrl: "https://calendar.ferokuk.dev",

  // Подгруппа: часть значения поля group из schedule.json. null — показывать все пары.
  group: null,

  // Сколько строк показывать самое большее (меньше — если не хватает места).
  maxDeadlines: 4,
  maxNextDays: 6,

  // Через сколько минут просить iOS обновить виджет (iOS может обновить позже).
  refreshMinutes: 15,

  // Вечерние сумерки и свет лампы. В тонированном режиме iOS цвета пропадают,
  // поэтому главное от второстепенного отличается прозрачностью, а не оттенком.
  theme: {
    bgTop: "#2C3A4B",
    bgBottom: "#161E28",
    ink: "#F2F6FA",
    accent: "#F5BC6A",
  },

  // Шрифт цифр времени. null — системный скруглённый.
  timeFont: "DINAlternate-Bold",
};
// ───────────────────────────────────────

const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const WEEKDAYS_FULL = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const MONTHS_FULL = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];
const CACHE_FILE = "schedule-widget-cache.json";

// ───────────── Данные ─────────────
async function loadJson(name) {
  const request = new Request(`${CONFIG.baseUrl}/${name}`);
  request.timeoutInterval = 15;
  return await request.loadJSON();
}

// Сеть — самое медленное в перерисовке. Виджет обходится без неё, если нажата кнопка
// (cacheFirst) или данные скачаны меньше CACHE_MINUTES назад. В приложении качает всегда.
const CACHE_MINUTES = 10;

async function loadData(cacheFirst) {
  const fm = FileManager.local();
  const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
  let cached = null;
  try {
    cached = JSON.parse(fm.readString(cachePath));
    if (!Array.isArray(cached.schedule)) cached = null;
  } catch (e) {}
  const fresh = cached && cached.savedAt && Date.now() - cached.savedAt < CACHE_MINUTES * 60000;
  if (cached && (cacheFirst || (fresh && config.runsInWidget))) {
    return { schedule: cached.schedule, homework: cached.homework || [], stale: false };
  }
  try {
    const schedule = await loadJson("schedule.json");
    if (!Array.isArray(schedule)) throw new Error("unexpected response");
    // homework.json может ещё не существовать: расписание показываем и без него.
    let homework = [];
    try {
      const loaded = await loadJson("homework.json");
      if (Array.isArray(loaded)) homework = loaded;
    } catch (e) {}
    fm.writeString(cachePath, JSON.stringify({ schedule, homework, savedAt: Date.now() }));
    return { schedule, homework, stale: false };
  } catch (e) {
    if (!cached) return null;
    return { schedule: cached.schedule, homework: cached.homework || [], stale: true };
  }
}

// ───────────── Логика ─────────────
const pad = (n) => String(n).padStart(2, "0");
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const isEnded = (lesson, now) => lesson.date === isoDate(now) && (lesson.endLesson || "23:59") <= hhmm(now);
const parseIso = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const minutes = (hm) => {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
};
const normalize = (s) => (s || "").toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Название предмета у домашки может быть короче, чем в расписании
// («Иностранный язык» и «Иностранный язык в профессиональной сфере»).
function sameSubject(homeworkSubject, discipline) {
  const a = normalize(homeworkSubject);
  const b = normalize(discipline);
  return a === b || b.startsWith(a + " ");
}

function lessonsOn(schedule, iso) {
  return schedule
    .filter((l) => l.date === iso && l.beginLesson)
    .filter((l) => !CONFIG.group || !l.group || l.group.includes(CONFIG.group))
    .sort((a, b) => a.beginLesson.localeCompare(b.beginLesson));
}

// Сегодня, пока не кончились пары, иначе ближайший день с парами (до двух недель вперёд).
function pickDay(schedule, now) {
  for (let i = 0; i < 15; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const iso = isoDate(day);
    const lessons = lessonsOn(schedule, iso);
    if (lessons.some((l) => !isEnded(l, now))) return { day, iso, lessons, offset: i };
  }
  return null;
}

// Параллельные подгруппы одного занятия — это один слот с несколькими аудиториями.
// Слоты одного предмета в одной аудитории подряд склеиваются в блок «18:55 до 22:00»,
// даже если виды разные: семинар и следом «Семинар+зачет» — один блок с двумя метками.
function mergeLessons(lessons) {
  const slots = [];
  for (const lesson of lessons) {
    const end = lesson.endLesson || null;
    const same = slots.find((slot) => slot.begin === lesson.beginLesson && slot.end === end
      && slot.kindOfWork === lesson.kindOfWork
      && normalize(slot.discipline) === normalize(lesson.discipline));
    if (same) {
      if (lesson.auditorium && !same.rooms.includes(lesson.auditorium)) same.rooms.push(lesson.auditorium);
    } else {
      slots.push({
        discipline: lesson.discipline,
        date: lesson.date,
        kindOfWork: lesson.kindOfWork,
        rooms: lesson.auditorium ? [lesson.auditorium] : [],
        begin: lesson.beginLesson,
        end,
      });
    }
  }

  const blocks = [];
  for (const slot of slots) {
    const prev = blocks.find((block) => {
      if (!block.end || normalize(block.discipline) !== normalize(slot.discipline)) return false;
      if (block.rooms.join() !== slot.rooms.join()) return false;
      const gap = minutes(slot.begin) - minutes(block.end);
      return gap >= 0 && gap <= 20;
    });
    if (prev) {
      prev.end = slot.end;
      prev.count++;
      if (!prev.kinds.includes(slot.kindOfWork)) prev.kinds.push(slot.kindOfWork);
    } else {
      const { kindOfWork, ...rest } = slot;
      blocks.push({ ...rest, kinds: [kindOfWork], count: 1, state: "upcoming", items: [] });
    }
  }
  return blocks;
}

// Вид занятия: часть названия из РУЗ, подпись, короткая подпись, стиль метки.
// Порядок важен, как и в ruz_schedule.py: «Семинар+зачет» — это зачёт, «Консультации
// перед экзаменом» — консультация, «Повторная аттестация (экзамен)» — пересдача.
const KINDS = [
  ["консультац", "консультация", "конс", "prep"],
  ["пересдач", "пересдача", "пер", "graded"],
  ["повторн", "пересдача", "пер", "graded"],
  ["государствен", "госэкзамен", "гос", "graded"],
  ["экзамен", "экзамен", "экз", "graded"],
  ["зачет", "зачёт", "зач", "graded"],
  ["защит", "защита", "защ", "graded"],
  ["аттестац", "аттестация", "атт", "graded"],
  ["контрольн", "контрольная", "кр", "graded"],
  ["коллоквиум", "коллоквиум", "кол", "graded"],
  ["тест", "тест", "тест", "graded"],
  ["курсов", "курсовая", "курс", "plain"],
  ["лекци", "лекция", "лек", "listen"],
  ["лаборатор", "лабораторная", "лаб", "plain"],
  ["семинар", "семинар", "сем", "plain"],
  ["практич", "семинар", "сем", "plain"],
  ["практик", "практика", "прак", "plain"],
  ["факультатив", "факультатив", "фак", "plain"],
  ["мероприят", "мероприятие", "мер", "plain"],
  ["самостоятельн", "самост. работа", "сам", "plain"],
];
// Чем больше, тем важнее: в тесной строке помещается только одна метка.
const KIND_RANK = { graded: 3, prep: 2, listen: 1, plain: 0 };

// Незнакомый вид не теряется: показывается его название из РУЗ, сокращённое по длине.
function kindOf(kindOfWork) {
  const k = normalize(kindOfWork);
  const found = KINDS.find(([part]) => k.includes(part));
  if (found) return { full: found[1], short: found[2], style: found[3] };
  return k ? { full: k.slice(0, 14).trim(), short: k.slice(0, 3), style: "plain" } : null;
}

// Виды блока без повторов: «Практические занятия» и «Семинар» дают одну метку.
function kindsOf(kinds) {
  const seen = new Set();
  return kinds.map(kindOf).filter((kind) => kind && !seen.has(kind.full) && seen.add(kind.full));
}

const topKind = (kinds) => kindsOf(kinds).sort((a, b) => KIND_RANK[b.style] - KIND_RANK[a.style])[0] || null;

function pairsWord(n) {
  if (n % 10 === 1 && n % 100 !== 11) return "пара";
  if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return "пары";
  return "пар";
}

// «В4/ауд.3410(кк)» → «В4/3410»
const roomLabel = (auditorium) => (auditorium || "").replace(/ауд\.\s*/i, "").replace(/\s*\(кк\)/i, "").trim();

// Аудитории блока одной строкой: «В4/2428, 2430, 2417».
function roomsLabel(rooms) {
  const labels = rooms.map(roomLabel).filter(Boolean);
  if (labels.length < 2) return labels[0] || "";
  const prefix = `${labels[0].split("/")[0]}/`;
  if (!labels.every((label) => label.startsWith(prefix))) return labels.join(", ");
  return prefix + labels.map((label) => label.slice(prefix.length)).join(", ");
}

// Ссылки в виджете не нажимаются и съедают строку.
const cleanText = (s) => (s || "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();

function dayTitle(day, offset, short) {
  const weekday = (short ? WEEKDAYS : WEEKDAYS_FULL)[day.getDay()];
  if (offset === 0) return `Сегодня, ${weekday}`;
  if (offset === 1) return `Завтра, ${weekday}`;
  if (offset === -1) return `Вчера, ${weekday}`;
  return capitalize(short ? `${weekday}, ${day.getDate()} ${MONTHS[day.getMonth()]}` : weekday);
}

function deadlineLabel(item, now) {
  const due = parseIso(item.deadline);
  const diff = Math.round((due - parseIso(isoDate(now))) / 86400000);
  if (diff <= 0) return { text: "сегодня", urgent: true };
  if (diff === 1) return { text: "завтра", urgent: true };
  const date = `${pad(due.getDate())}.${pad(due.getMonth() + 1)}`;
  return { text: item.kind === "control" ? date : `до ${date}`, urgent: false };
}

// Подпись под парой, к которой привязана домашка или контрольная.
function itemNote(item) {
  const text = cleanText(item.description);
  if (item.kind === "control") return text ? `кр: ${text}` : "контрольная";
  return text ? `дз: ${text}` : "дз";
}

// То же в списке дедлайнов: предмет идёт следом отдельным текстом.
function itemLead(item) {
  const text = cleanText(item.description);
  if (item.kind === "control") return text ? `кр: ${text}` : item.start ? `кр в ${item.start}` : "кр";
  return text || "дз";
}

// Домашка, у которой дедлайн в выбранный день, привязывается к блоку этого предмета.
// Остальное уходит в список дедлайнов.
function buildModel(schedule, homework, now, dayIso) {
  let picked = pickDay(schedule, now);
  if (dayIso) {
    const day = parseIso(dayIso);
    const offset = Math.round((day - parseIso(isoDate(now))) / 86400000);
    picked = { day, iso: dayIso, lessons: lessonsOn(schedule, dayIso), offset };
  }
  const todayIso = isoDate(now);
  const nowHm = hhmm(now);
  const upcoming = homework
    .filter((h) => h.deadline >= todayIso)
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
  const used = new Set();
  const blocks = picked ? mergeLessons(picked.lessons) : [];
  for (const block of blocks) {
    if (picked.offset === 0) {
      if ((block.end || "23:59") <= nowHm) block.state = "ended";
      else if (block.begin <= nowHm) block.state = "now";
    }
    block.items = upcoming.filter(
      (h) => !used.has(h) && h.deadline === picked.iso && sameSubject(h.subject, block.discipline)
    );
    block.items.forEach((h) => used.add(h));
  }
  const deadlines = upcoming.filter((h) => !used.has(h));
  return { picked, blocks, deadlines };
}

function upcomingDays(schedule, now, afterOffset, limit) {
  const days = [];
  for (let i = afterOffset + 1; i < 15 && days.length < limit; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const lessons = lessonsOn(schedule, isoDate(day));
    if (lessons.length) days.push({ day, blocks: mergeLessons(lessons) });
  }
  return days;
}

// Обновиться к началу или концу ближайшей пары, если это раньше обычного интервала.
function nextRefresh(model, now) {
  let at = new Date(now.getTime() + CONFIG.refreshMinutes * 60000);
  if (!model.picked || model.picked.offset !== 0) return at;
  for (const lesson of model.picked.lessons) {
    for (const hm of [lesson.beginLesson, lesson.endLesson]) {
      if (!hm) continue;
      const edge = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, minutes(hm), 30);
      if (edge > now && edge < at) at = edge;
    }
  }
  return at;
}

// ───────────── Навигация ─────────────
// Кнопки виджета запускают скрипт с args.widgetAction. Выбранный день (средний виджет)
// или неделя (большой) хранятся в файле и через STATE_MINUTES сбрасываются сами.
const STATE_FILE = "schedule-widget-state.json";
const STATE_MINUTES = 15;

const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
const weekStart = (date) => addDays(date, -((date.getDay() + 6) % 7));
const isLarge = (family) => family === "large" || family === "extraLarge";

function lessonDays(schedule) {
  const days = schedule
    .filter((l) => l.beginLesson && (!CONFIG.group || !l.group || l.group.includes(CONFIG.group)))
    .map((l) => l.date);
  return [...new Set(days)].sort();
}

function readStates() {
  const fm = FileManager.local();
  const path = fm.joinPath(fm.documentsDirectory(), STATE_FILE);
  try {
    return JSON.parse(fm.readString(path)) || {};
  } catch (e) {
    return {};
  }
}

function readState(family, now) {
  const saved = readStates()[family];
  return saved && now.getTime() - saved.at < STATE_MINUTES * 60000 ? saved : null;
}

function writeState(family, anchor, now) {
  const fm = FileManager.local();
  const states = readStates();
  if (anchor) states[family] = { anchor, at: now.getTime() };
  else delete states[family];
  fm.writeString(fm.joinPath(fm.documentsDirectory(), STATE_FILE), JSON.stringify(states));
}

function applyAction(id, family, schedule, now) {
  if (id === "reset") return writeState(family, null, now);
  const step = id === "next" ? 1 : id === "prev" ? -1 : 0;
  if (!step) return;
  const auto = pickDay(schedule, now);
  const autoDay = auto ? auto.day : now;
  const saved = readState(family, now);
  const days = lessonDays(schedule);
  let target = null;
  let home = null;
  if (isLarge(family)) {
    home = isoDate(weekStart(autoDay));
    const monday = addDays(parseIso(saved ? saved.anchor : home), 7 * step);
    const sunday = isoDate(addDays(monday, 6));
    const reachable = step > 0 ? days.some((d) => d >= isoDate(monday)) : days.some((d) => d <= sunday);
    if (reachable) target = isoDate(monday);
  } else {
    home = isoDate(autoDay);
    const base = saved ? saved.anchor : home;
    target = step > 0 ? days.find((d) => d > base) : [...days].reverse().find((d) => d < base);
  }
  // Вернулись туда, где виджет стоит сам, — навигация выключается.
  if (target) writeState(family, target === home ? null : target, now);
}

// ───────────── Отрисовка ─────────────
const PAD = { v: 14, h: 16 };
const GAP = 10;
const SMALL = 12;
const ROW = 14.4;
const ROW_GAP = 3;
// Гибкий отступ не сжимается меньше этого; лишнее место делится между ними поровну,
// поэтому содержимое растягивается на всю высоту виджета.
const FLEX = 8;
const SECTION = FLEX + 7;
const BADGE = 15.2;
const NAV = 22;
const DIM = 0.62;
const FAINT = 0.36;

// Слева колонка «когда», справа «что». Ширина колонки общая для пар, дедлайнов и дней.
const DENSITY = {
  roomy: { when: 92, time: 30, subject: 15, lines: 2 },
  regular: { when: 60, time: 16, subject: 14, lines: 1 },
  tight: { when: 60, time: 15, subject: 13, lines: 1 },
};

const lineHeight = (size) => size * 1.2;
const ink = (alpha) => new Color(CONFIG.theme.ink, alpha === undefined ? 1 : alpha);
const accent = (alpha) => new Color(CONFIG.theme.accent, alpha === undefined ? 1 : alpha);
const timeFont = (size) => (CONFIG.timeFont ? new Font(CONFIG.timeFont, size) : Font.boldRoundedSystemFont(size));

// Scriptable не сообщает размер виджета, поэтому он берётся по ширине экрана из
// известных размеров. Для незнакомых экранов подходит ближайший меньший: остаток
// разойдётся по гибким отступам.
const WIDGET_SIZES = [
  // ширина экрана от, сторона малого, ширина остальных, высота среднего, высота большого
  [428, 170, 364, 170, 382],
  [414, 157, 348, 157, 351],
  [390, 158, 338, 158, 354],
  [375, 155, 329, 155, 345],
  [0, 141, 292, 141, 311],
];

function contentSize(family) {
  const screen = Device.screenSize();
  const side = Device.isPad() ? 375 : Math.min(screen.width, screen.height);
  const [, small, wide, medium, large] = WIDGET_SIZES.find(([from]) => side >= from);
  const width = family === "small" ? small : wide;
  const height = family === "large" || family === "extraLarge" ? large : family === "small" ? small : medium;
  return { width: width - 2 * PAD.h, height: height - 2 * PAD.v };
}

function addText(parent, text, font, color) {
  const t = parent.addText(text);
  t.font = font;
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}

// Перенос по словам своими силами: автоматический в стеках не срабатывает.
// Последняя строка забирает остаток, система её ужмёт или обрежет.
function wrapLines(text, width, fontSize, maxLines) {
  const perLine = Math.max(8, Math.floor(width / (fontSize * 0.55)));
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && candidate.length > perLine && lines.length < maxLines - 1) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  lines.push(line);
  return lines;
}

function addWrapped(parent, text, font, size, color, width, maxLines, scale) {
  for (const line of wrapLines(text, width, size, maxLines)) {
    addText(parent, line, font, color).minimumScaleFactor = scale || 0.8;
  }
}

function tapUrl(date, begin) {
  const query = `date=${encodeURIComponent(date)}` + (begin ? `&begin=${encodeURIComponent(begin)}` : "");
  return `${URLScheme.forRunningScript()}?${query}`;
}

// Колонка фиксированной ширины с текстом, прижатым влево.
function addWhen(row, width) {
  const when = row.addStack();
  when.layoutVertically();
  when.size = new Size(width, 0);
  return (text, font, color) => {
    const line = when.addStack();
    addText(line, text, font, color).minimumScaleFactor = 0.7;
    line.addSpacer();
  };
}

// Строка в одну линию: колонка «когда» и содержимое, которое занимает остаток ширины.
function addRow(parent, whenWidth, text, font, color, url) {
  const row = parent.addStack();
  row.centerAlignContent();
  row.spacing = GAP;
  if (url) row.url = url;
  addWhen(row, whenWidth)(text, font, color);
  const rest = row.addStack();
  rest.centerAlignContent();
  return rest;
}

// Метка вида занятия: контур у лекции, заливка у семинара, акцентная заливка у зачёта,
// экзамена и прочего на оценку, акцентный контур у консультации.
// В тонированном режиме цвета нет, поэтому отличия ещё и в форме, и в яркости.
function addPill(parent, kind, short, faded) {
  const fade = faded ? 0.5 : 1;
  const pill = parent.addStack();
  pill.cornerRadius = 5;
  pill.setPadding(1, short ? 0 : 5, 1, short ? 0 : 5);
  if (short) pill.size = new Size(30, 0);
  let color = ink(0.8 * fade);
  if (kind.style === "graded") {
    pill.backgroundColor = accent(0.26 * fade);
    color = accent(fade);
  } else if (kind.style === "prep") {
    pill.borderWidth = 1;
    pill.borderColor = accent(0.6 * fade);
    color = accent(fade);
  } else if (kind.style === "listen") {
    pill.borderWidth = 1;
    pill.borderColor = ink(0.36 * fade);
  } else {
    pill.backgroundColor = ink(0.13 * fade);
  }
  addText(pill, short ? kind.short : kind.full, Font.mediumSystemFont(11), color);
}

// Метки всех видов блока. В тесной строке (short) — одна, самая важная.
function addKinds(parent, kinds, short, faded) {
  const list = short ? [topKind(kinds)].filter(Boolean) : kindsOf(kinds);
  list.forEach((kind, i) => {
    if (i) parent.addSpacer(4);
    addPill(parent, kind, short, faded);
  });
  return list.length > 0;
}

function blockHeight(block, density, withNotes, width) {
  const d = DENSITY[density];
  if (density === "tight") return Math.max(lineHeight(d.time), BADGE);
  const lines = wrapLines(block.discipline, width - d.when - GAP, d.subject, d.lines).length;
  const notes = withNotes ? block.items.length * lineHeight(SMALL) : 0;
  const what = lines * lineHeight(d.subject) + BADGE + notes;
  return Math.max(what, lineHeight(d.time) + lineHeight(SMALL));
}

function addBlock(parent, block, density, withNotes, width) {
  const d = DENSITY[density];
  const ended = block.state === "ended";
  const running = block.state === "now";
  const main = ink(ended ? FAINT : 1);
  const soft = ink(ended ? FAINT : DIM);
  const mark = accent(ended ? FAINT : 1);
  const room = roomsLabel(block.rooms);
  const url = tapUrl(block.date, block.begin);

  if (density === "tight") {
    const rest = addRow(parent, d.when, block.begin, timeFont(d.time), running ? soft : main, url);
    if (addKinds(rest, block.kinds, true, ended)) rest.addSpacer(6);
    addText(rest, block.discipline, Font.semiboldSystemFont(d.subject), main).minimumScaleFactor = 0.8;
    rest.addSpacer();
    if (block.items.length) {
      addText(rest, block.items[0].kind === "control" ? "кр" : "дз", Font.mediumSystemFont(SMALL), mark);
      rest.addSpacer(6);
    }
    if (room) addText(rest, room, Font.mediumSystemFont(SMALL), soft);
    return;
  }

  const row = parent.addStack();
  row.topAlignContent();
  row.spacing = GAP;
  row.url = url;
  const addWhenLine = addWhen(row, d.when);
  // Когда пара уже идёт, важнее не начало, а конец.
  addWhenLine(block.begin, timeFont(d.time), running ? soft : main);
  if (block.end) {
    addWhenLine(`до ${block.end}`, Font.mediumSystemFont(SMALL), running ? accent() : soft);
  }

  const what = row.addStack();
  what.layoutVertically();
  addWrapped(what, block.discipline, Font.semiboldSystemFont(d.subject), d.subject, main, width - d.when - GAP, d.lines);

  const meta = what.addStack();
  meta.centerAlignContent();
  if (addKinds(meta, block.kinds, false, ended)) meta.addSpacer(6);
  if (block.items.length && !withNotes) {
    const more = block.items.length > 1 ? `, ещё ${block.items.length - 1}` : "";
    addText(meta, itemNote(block.items[0]) + more, Font.mediumSystemFont(SMALL), mark);
  } else if (block.count > 1 && block.rooms.length < 2) {
    addText(meta, `${block.count} ${pairsWord(block.count)}`, Font.regularSystemFont(SMALL), soft);
  }
  meta.addSpacer();
  if (room) addText(meta, room, Font.mediumSystemFont(SMALL), main);

  if (withNotes) {
    for (const item of block.items) {
      addText(what, itemNote(item), Font.mediumSystemFont(SMALL), mark);
    }
  }
}

function addNavButton(bar, label, id, title, enabled) {
  // id кнопки — «семейство:действие», его разбирает запуск внизу файла.
  const wide = label.length > 1;
  const button = bar.addStack();
  button.centerAlignContent();
  button.cornerRadius = 8;
  button.backgroundColor = ink(enabled ? 0.13 : 0.05);
  button.size = new Size(wide ? 0 : 30, NAV);
  button.setPadding(0, wide ? 9 : 0, wide ? 0 : 2, wide ? 9 : 0);
  const font = wide ? Font.mediumSystemFont(SMALL) : Font.semiboldSystemFont(17);
  addText(button, label, font, ink(enabled ? 1 : FAINT));
  // В старых версиях Scriptable кнопок нет: виджет должен рисоваться и без них.
  if (enabled && typeof button.setAction === "function") button.setAction(title, { id });
}

// Шапка: заголовок, подпись и кнопки. nav = { family, navigated, prev, next }.
function addNav(widget, title, aside, size, nav) {
  const bar = widget.addStack();
  bar.centerAlignContent();
  addText(bar, title, Font.semiboldSystemFont(size), ink());
  if (aside) {
    bar.addSpacer(8);
    addText(bar, aside, Font.regularSystemFont(SMALL), ink(DIM));
  }
  bar.addSpacer();
  if (nav.navigated) {
    addNavButton(bar, "сегодня", `${nav.family}:reset`, "К ближайшим парам", true);
    bar.addSpacer(6);
  }
  addNavButton(bar, "‹", `${nav.family}:prev`, "Назад", nav.prev);
  bar.addSpacer(6);
  addNavButton(bar, "›", `${nav.family}:next`, "Вперёд", nav.next);
}

// Линия перед секцией. Отступ над ней гибкий, если не задан gap.
function addDivider(widget, gap) {
  if (gap) widget.addSpacer(gap);
  else widget.addSpacer();
  const line = widget.addStack();
  line.size = new Size(0, 1);
  line.backgroundColor = ink(0.16);
  line.addSpacer();
  widget.addSpacer(6);
}

function addDeadline(widget, item, now, whenWidth, hiddenCount) {
  const label = deadlineLabel(item, now);
  const color = label.urgent ? accent() : ink(DIM);
  const rest = addRow(widget, whenWidth, label.text, Font.mediumSystemFont(SMALL), color, tapUrl(item.deadline));
  addText(rest, itemLead(item), Font.mediumSystemFont(SMALL), ink());
  rest.addSpacer(7);
  addText(rest, item.subject, Font.regularSystemFont(SMALL), ink(DIM));
  rest.addSpacer();
  if (hiddenCount) addText(rest, `ещё ${hiddenCount}`, Font.regularSystemFont(SMALL), ink(FAINT));
}

const dayLabel = (day, withMonth) =>
  `${WEEKDAYS[day.getDay()]} ${day.getDate()}${withMonth ? ` ${MONTHS[day.getMonth()]}` : ""}`;
const dueMark = (block) => (block.items[0].kind === "control" ? "кр" : "дз");
const LINE = Math.max(ROW, BADGE);

// Высота дня в списке недели. level = { rich, lines }: первая пара подробно
// (название в одну или две строки) либо всё строками.
function dayEntryHeight(entry, whatWidth, level) {
  const extra = (entry.blocks.length - 1) * (LINE + ROW_GAP);
  if (!level.rich) return LINE + extra;
  const lines = wrapLines(entry.blocks[0].discipline, whatWidth, 13, level.lines).length;
  return Math.max(lineHeight(SMALL) + lineHeight(13), lines * lineHeight(13) + BADGE) + extra;
}

// Пара одной строкой. В сжатом виде (compact) слева дата, время уходит в строку;
// иначе слева время, а справа остаётся место под аудиторию.
function addLessonLine(widget, block, whenWidth, whenText, compact) {
  const whenFont = compact ? Font.mediumSystemFont(SMALL) : timeFont(13);
  const rest = addRow(widget, whenWidth, whenText, whenFont, ink(DIM), tapUrl(block.date, block.begin));
  if (compact) {
    addText(rest, block.begin, timeFont(SMALL), ink());
    rest.addSpacer(6);
  }
  if (addKinds(rest, block.kinds, true)) rest.addSpacer(6);
  addText(rest, block.discipline, Font.regularSystemFont(SMALL), ink()).minimumScaleFactor = 0.85;
  rest.addSpacer();
  if (block.items.length) addText(rest, dueMark(block), Font.mediumSystemFont(SMALL), accent());
  const room = compact ? "" : roomsLabel(block.rooms);
  if (room) {
    if (block.items.length) rest.addSpacer(6);
    addText(rest, room, Font.mediumSystemFont(SMALL), ink(DIM));
  }
}

// День в списке недели: показываются все его пары, ни одна не прячется за «и ещё».
function addDayEntry(widget, entry, whenWidth, whatWidth, level) {
  const { day, blocks } = entry;
  const date = dayLabel(day, whenWidth > 70);
  if (!level.rich) {
    blocks.forEach((block, i) => {
      if (i) widget.addSpacer(ROW_GAP);
      addLessonLine(widget, block, whenWidth, i ? " " : date, true);
    });
    return;
  }

  const first = blocks[0];
  const row = widget.addStack();
  row.topAlignContent();
  row.spacing = GAP;
  row.url = tapUrl(first.date, first.begin);
  const addWhenLine = addWhen(row, whenWidth);
  addWhenLine(date, Font.mediumSystemFont(SMALL), ink());
  addWhenLine(first.begin, timeFont(13), ink(DIM));

  const what = row.addStack();
  what.layoutVertically();
  // В одну строку названия не ужимаются: иначе соседние дни выходят разного размера.
  const scale = level.lines === 1 ? 1 : 0.9;
  addWrapped(what, first.discipline, Font.semiboldSystemFont(13), 13, ink(), whatWidth, level.lines, scale);
  const meta = what.addStack();
  meta.centerAlignContent();
  if (addKinds(meta, first.kinds, false)) meta.addSpacer(6);
  if (first.count > 1 && first.rooms.length < 2) {
    addText(meta, `${first.count} ${pairsWord(first.count)}`, Font.regularSystemFont(SMALL), ink(DIM));
  }
  meta.addSpacer();
  if (first.items.length) {
    addText(meta, dueMark(first), Font.mediumSystemFont(SMALL), accent());
    meta.addSpacer(6);
  }
  const room = roomsLabel(first.rooms);
  if (room) addText(meta, room, Font.mediumSystemFont(SMALL), ink(DIM));

  for (const block of blocks.slice(1)) {
    widget.addSpacer(ROW_GAP);
    addLessonLine(widget, block, whenWidth, block.begin, false);
  }
}

// Следующий день одной строкой (средний виджет): места хватает только на первую пару.
// Зачёт, экзамен или консультация среди остальных пар выносятся меткой вправо.
function addNextDay(widget, next, whenWidth) {
  const { day, blocks } = next;
  const first = blocks[0];
  const date = dayLabel(day, whenWidth > 70);
  const rest = addRow(widget, whenWidth, date, Font.mediumSystemFont(SMALL), ink(DIM), tapUrl(isoDate(day)));
  addText(rest, first.begin, timeFont(SMALL), ink());
  rest.addSpacer(6);
  if (addKinds(rest, first.kinds, true)) rest.addSpacer(6);
  addText(rest, first.discipline, Font.regularSystemFont(SMALL), ink()).minimumScaleFactor = 0.85;
  rest.addSpacer();
  const shown = topKind(first.kinds);
  const hidden = topKind(blocks.slice(1).flatMap((block) => block.kinds));
  if (hidden && KIND_RANK[hidden.style] >= KIND_RANK.prep && (!shown || shown.full !== hidden.full)) {
    addPill(rest, hidden, true);
  } else if (blocks.length > 1) {
    addText(rest, `и ещё ${blocks.length - 1}`, Font.regularSystemFont(SMALL), ink(FAINT));
  }
}

// Сколько строк высотой rowHeight с отступом gap поместится в секцию.
const rowsThatFit = (free, count, rowHeight, gap) =>
  Math.max(0, Math.min(count, Math.floor((free - SECTION + gap) / (rowHeight + gap))));

// Дедлайны и следующие дни занимают то место, что осталось после пар.
// Возвращает true, если хоть одна секция нарисована.
function addSections(widget, data, model, now, free, whenWidth) {
  const deadlineRows = rowsThatFit(free, Math.min(model.deadlines.length, CONFIG.maxDeadlines), ROW, ROW_GAP);
  if (deadlineRows) {
    free -= SECTION + deadlineRows * ROW + (deadlineRows - 1) * ROW_GAP;
    addDivider(widget);
    model.deadlines.slice(0, deadlineRows).forEach((item, i) => {
      if (i) widget.addSpacer(ROW_GAP);
      const last = i === deadlineRows - 1;
      addDeadline(widget, item, now, whenWidth, last ? model.deadlines.length - deadlineRows : 0);
    });
  }

  const afterOffset = model.picked ? model.picked.offset : -1;
  const days = upcomingDays(data.schedule, now, afterOffset, CONFIG.maxNextDays);
  const dayRows = rowsThatFit(free, days.length, Math.max(ROW, BADGE), ROW_GAP);
  if (dayRows) {
    addDivider(widget);
    days.slice(0, dayRows).forEach((next, i) => {
      if (i) widget.addSpacer(ROW_GAP);
      addNextDay(widget, next, whenWidth);
    });
  }
  return deadlineRows + dayRows > 0;
}

function buildSmall(widget, model, width) {
  const block = model.blocks.find((b) => b.state !== "ended") || model.blocks[0];
  const running = block.state === "now";
  const title = running
    ? block.end ? `Идёт до ${block.end}` : "Идёт сейчас"
    : dayTitle(model.picked.day, model.picked.offset, true);
  widget.url = tapUrl(block.date, block.begin);
  addText(widget, title, Font.mediumSystemFont(SMALL), running ? accent() : ink(DIM));
  widget.addSpacer(2);
  addText(widget, block.begin, timeFont(32), ink(running ? DIM : 1)).minimumScaleFactor = 0.7;
  widget.addSpacer(2);
  addWrapped(widget, block.discipline, Font.semiboldSystemFont(13), 13, ink(), width, 3);
  widget.addSpacer();
  const footer = widget.addStack();
  footer.centerAlignContent();
  if (addKinds(footer, block.kinds, true)) footer.addSpacer(6);
  addText(footer, roomsLabel(block.rooms), Font.mediumSystemFont(SMALL), ink(DIM)).minimumScaleFactor = 0.8;
  footer.addSpacer();
  if (block.items.length) {
    addText(footer, block.items[0].kind === "control" ? "кр" : "дз", Font.mediumSystemFont(SMALL), accent());
  }
}

// Подбирает, сколько блоков и в каком виде помещается по высоте.
function planBlocks(blocks, density, size, headerHeight) {
  let free = size.height - headerHeight;
  const shown = [];
  for (const block of blocks) {
    const height = blockHeight(block, density, false, size.width) + (shown.length ? FLEX : 0);
    if (shown.length && height > free) break;
    shown.push(block);
    free -= height;
  }
  return { density, shown, free };
}

function weekTitle(monday) {
  const sunday = addDays(monday, 6);
  if (monday.getMonth() === sunday.getMonth()) {
    return `${monday.getDate()}–${sunday.getDate()} ${MONTHS_FULL[sunday.getMonth()]}`;
  }
  return `${monday.getDate()} ${MONTHS[monday.getMonth()]} – ${sunday.getDate()} ${MONTHS[sunday.getMonth()]}`;
}

function weekAside(monday, now) {
  const diff = Math.round((monday - weekStart(now)) / (7 * 86400000));
  if (diff === 0) return "эта неделя";
  if (diff === 1) return "следующая";
  if (diff === -1) return "прошлая";
  return diff > 0 ? `через ${diff} нед.` : `${-diff} нед. назад`;
}

// Большой виджет показывает неделю: ближайший день крупно, остальные дни списком,
// внизу дедлайны. Кнопки листают недели.
function buildWeek(widget, data, now, size, anchor) {
  const auto = pickDay(data.schedule, now);
  const todayIso = isoDate(now);
  const monday = anchor ? parseIso(anchor) : weekStart(auto ? auto.day : now);
  const mondayIso = isoDate(monday);
  const sundayIso = isoDate(addDays(monday, 6));
  const days = lessonDays(data.schedule);
  const nav = {
    family: "large",
    navigated: !!anchor,
    prev: days.some((d) => d < mondayIso),
    next: days.some((d) => d > sundayIso),
  };

  let hero = null;
  const entries = [];
  const attached = new Set();
  for (let i = 0; i < 7; i++) {
    const iso = isoDate(addDays(monday, i));
    // На текущей неделе прошедшие дни не занимают место.
    if (!anchor && auto && iso < auto.iso) continue;
    const model = buildModel(data.schedule, data.homework, now, iso);
    if (!model.blocks.length) continue;
    if (!anchor && auto && iso === auto.iso) {
      hero = model;
      model.blocks.forEach((b) => b.items.forEach((h) => attached.add(h)));
    } else {
      entries.push({ day: model.picked.day, blocks: model.blocks });
    }
  }

  const sorted = data.homework
    .filter((h) => h.deadline)
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
  const from = mondayIso > todayIso ? mondayIso : todayIso;
  const deadlines = sundayIso < todayIso
    ? sorted.filter((h) => h.deadline >= mondayIso && h.deadline <= sundayIso)
    : sorted.filter((h) => h.deadline >= from && !attached.has(h));

  const heroDensity = hero && hero.blocks.length > 2 ? "regular" : "roomy";
  const whenWidth = DENSITY[heroDensity].when;
  const whatWidth = size.width - whenWidth - GAP;
  let free = size.height - NAV - 10;
  if (hero) {
    free -= lineHeight(SMALL) + 4;
    hero.blocks.forEach((block, i) => {
      free -= blockHeight(block, heroDensity, true, size.width) + (i ? FLEX : 0);
    });
  }

  // Дни недели рисуются настолько подробно, насколько хватает высоты,
  // и так, чтобы осталось место хотя бы на один дедлайн.
  const reserve = deadlines.length ? SECTION + ROW : 0;
  const levels = [
    { rich: true, lines: 2, gap: FLEX },
    { rich: true, lines: 1, gap: FLEX },
    { rich: false, lines: 1, gap: ROW_GAP },
  ];
  const heightOf = (entry, level) => dayEntryHeight(entry, whatWidth, level) + level.gap;
  const level = levels.find((l) => entries.reduce((sum, e) => sum + heightOf(e, l), 0) <= free - reserve)
    || levels[2];
  const shown = [];
  for (const entry of entries) {
    const height = heightOf(entry, level);
    if (height > free - reserve) break;
    free -= height;
    shown.push(entry);
  }

  const rows = rowsThatFit(free, Math.min(deadlines.length, CONFIG.maxDeadlines), ROW, ROW_GAP);
  if (rows) free -= SECTION + rows * ROW + (rows - 1) * ROW_GAP;
  // Гибкие отступы растягивают содержимое на всю высоту. Когда его мало, между блоками
  // получились бы дыры, поэтому тогда отступы обычные, а пустое место остаётся внизу.
  const gaps = (hero ? hero.blocks.length - 1 : 0)
    + shown.filter((entry, i) => (level.rich || !i) && (hero || i)).length
    + (rows ? 1 : 0);
  const stretch = gaps > 0 && free / gaps <= 52;
  const flex = () => (stretch ? widget.addSpacer() : widget.addSpacer(14));

  const aside = data.stale ? "нет сети" : weekAside(monday, now);
  addNav(widget, weekTitle(monday), aside, 15, nav);
  widget.addSpacer(10);
  if (hero) {
    addText(widget, dayTitle(hero.picked.day, hero.picked.offset), Font.mediumSystemFont(SMALL), accent());
    widget.addSpacer(4);
    hero.blocks.forEach((block, i) => {
      if (i) flex();
      addBlock(widget, block, heroDensity, true, size.width);
    });
  }
  if (!hero && !entries.length) {
    addText(widget, "На этой неделе пар нет", Font.regularSystemFont(13), ink(DIM));
  }
  shown.forEach((entry, i) => {
    if (level.rich || !i) {
      if (hero || i) flex();
    } else {
      widget.addSpacer(ROW_GAP);
    }
    addDayEntry(widget, entry, whenWidth, whatWidth, level);
  });

  if (rows) {
    addDivider(widget, stretch ? 0 : 14);
    deadlines.slice(0, rows).forEach((item, i) => {
      if (i) widget.addSpacer(ROW_GAP);
      addDeadline(widget, item, now, whenWidth, i === rows - 1 ? deadlines.length - rows : 0);
    });
  }
  if (!stretch) widget.addSpacer();
}

function buildWidget(data, family) {
  const { theme } = CONFIG;
  const now = new Date();
  const size = contentSize(family);
  const widget = new ListWidget();
  const gradient = new LinearGradient();
  gradient.colors = [new Color(theme.bgTop), new Color(theme.bgBottom)];
  gradient.locations = [0, 1];
  gradient.startPoint = new Point(0, 0);
  gradient.endPoint = new Point(1, 1);
  widget.backgroundGradient = gradient;
  widget.setPadding(PAD.v, PAD.h, PAD.v, PAD.h);
  widget.refreshAfterDate = new Date(now.getTime() + CONFIG.refreshMinutes * 60000);

  if (!data) {
    addWrapped(widget, "Расписание не загрузилось", Font.semiboldSystemFont(15), 15, ink(), size.width, 2);
    widget.addSpacer(4);
    const hint = "Проверьте сеть и baseUrl в настройках скрипта.";
    addWrapped(widget, hint, Font.regularSystemFont(SMALL), SMALL, ink(DIM), size.width, 3);
    widget.addSpacer();
    return widget;
  }

  const large = isLarge(family);
  const state = family === "small" ? null : readState(family, now);
  const model = buildModel(data.schedule, data.homework, now, state && !large ? state.anchor : null);
  widget.refreshAfterDate = nextRefresh(model, now);
  if (state) {
    // Когда выбор устареет, виджет должен сам вернуться к ближайшим парам.
    const expires = new Date(state.at + STATE_MINUTES * 60000 + 5000);
    if (expires < widget.refreshAfterDate) widget.refreshAfterDate = expires;
  }

  if (!model.picked) {
    addText(widget, "Пар нет", Font.semiboldSystemFont(15), ink());
    const hint = "В ближайшие две недели занятий не найдено.";
    const lines = wrapLines(hint, size.width, SMALL, 2).length;
    addWrapped(widget, hint, Font.regularSystemFont(SMALL), SMALL, ink(DIM), size.width, 2);
    const free = size.height - lineHeight(15) - lines * lineHeight(SMALL);
    const filled = family !== "small" && addSections(widget, data, model, now, free, DENSITY.regular.when);
    if (!filled) widget.addSpacer();
    return widget;
  }

  if (family === "small") {
    buildSmall(widget, model, size.width);
    return widget;
  }

  if (large) {
    buildWeek(widget, data, now, size, state ? state.anchor : null);
    return widget;
  }

  // Прошедшие пары не занимают место, пока день не выбран кнопками.
  const blocks = state ? model.blocks : model.blocks.filter((b) => b.state !== "ended");
  const headerSize = 13;
  const headerGapFor = (density) => (density === "roomy" ? 8 : 6);
  const start = blocks.length <= 1 ? 0 : blocks.length <= 2 ? 1 : 2;
  // Если из-за крупных блоков не остаётся места хотя бы на один дедлайн, блоки ужимаются.
  let plan = null;
  for (const density of ["roomy", "regular", "tight"].slice(start)) {
    plan = planBlocks(blocks, density, size, NAV + headerGapFor(density));
    const fits = plan.shown.length === blocks.length;
    if (fits && (!model.deadlines.length || rowsThatFit(plan.free, 1, ROW, ROW_GAP))) break;
  }
  const d = DENSITY[plan.density];
  const hidden = blocks.length - plan.shown.length;
  const day = model.picked.day;
  const date = `${day.getDate()} ${MONTHS_FULL[day.getMonth()]}`;
  const near = Math.abs(model.picked.offset) <= 1;
  // При листании дата переезжает в заголовок: справа место занимает кнопка «сегодня».
  const title = state && !near ? `${capitalize(WEEKDAYS[day.getDay()])}, ${date}` : dayTitle(day, model.picked.offset);
  const aside = [
    hidden ? `ещё ${hidden} ${pairsWord(hidden)}` : "",
    data.stale ? "нет сети" : state ? "" : date,
  ].filter(Boolean).join(", ");
  const days = lessonDays(data.schedule);
  const nav = {
    family: "medium",
    navigated: !!state,
    prev: days.some((d) => d < model.picked.iso),
    next: days.some((d) => d > model.picked.iso),
  };

  addNav(widget, title, aside, headerSize, nav);
  widget.addSpacer(headerGapFor(plan.density));
  plan.shown.forEach((block, i) => {
    if (i) widget.addSpacer();
    addBlock(widget, block, plan.density, false, size.width);
  });
  const filled = addSections(widget, data, model, now, plan.free, d.when);
  if (!filled && plan.shown.length < 2) widget.addSpacer();
  return widget;
}

// ───────────── Подробности по тапу ─────────────
// Тап по паре, дню или дедлайну открывает Scriptable с параметрами date и begin.
function addTableRow(table, title, subtitle, options) {
  const o = options || {};
  const row = new UITableRow();
  row.isHeader = !!o.header;
  const cell = row.addText(title, subtitle || undefined);
  if (o.dim) cell.titleColor = Color.gray();
  cell.subtitleColor = Color.gray();
  const chars = (s) => Math.ceil((s || "").length / 36);
  row.height = 24 + 22 * Math.max(1, chars(title)) + (subtitle ? 18 * chars(subtitle) : 0);
  if (o.link) {
    row.dismissOnSelect = false;
    row.onSelect = () => Safari.open(o.link);
  }
  table.addRow(row);
}

function addItemRow(table, item, now, withSubject) {
  const link = ((item.description || "").match(/https?:\/\/\S+/) || [])[0];
  const text = cleanText(item.description);
  const title = item.kind === "control" ? `Контрольная${text ? `: ${text}` : ""}` : `ДЗ: ${text || "без описания"}`;
  const parts = [
    withSubject ? item.subject : "",
    deadlineLabel(item, now).text,
    item.start ? `в ${item.start}` : "",
    link ? "нажмите, чтобы открыть ссылку" : "",
  ];
  addTableRow(table, title, parts.filter(Boolean).join(" · "), { link });
}

function addPairRow(table, block, building) {
  const time = block.end ? `${block.begin}–${block.end}` : block.begin;
  const kinds = kindsOf(block.kinds).map((kind) => kind.full).join(" + ");
  const count = block.count > 1 ? `${block.count} ${pairsWord(block.count)}` : "";
  const place = [roomsLabel(block.rooms), building].filter(Boolean).join(", ");
  const parts = [time, kinds, count, place];
  addTableRow(table, block.discipline, parts.filter(Boolean).join(" · "));
}

async function presentDay(data, iso, begin) {
  const now = new Date();
  const day = parseIso(iso);
  const lessons = lessonsOn(data.schedule, iso);
  const blocks = mergeLessons(lessons);
  const due = data.homework.filter((h) => h.deadline === iso);
  const focused = blocks.find((b) => b.begin === begin);
  const others = blocks.filter((b) => b !== focused);
  // Выбранная пара первой забирает всё, что задано по её предмету на этот день.
  const used = new Set();
  for (const block of focused ? [focused, ...others] : others) {
    block.items = due.filter((h) => !used.has(h) && sameSubject(h.subject, block.discipline));
    block.items.forEach((h) => used.add(h));
  }
  const buildingOf = (block) => (lessons.find((l) => l.beginLesson === block.begin) || {}).building;

  const table = new UITable();
  table.showSeparators = true;
  const title = capitalize(`${WEEKDAYS_FULL[day.getDay()]}, ${day.getDate()} ${MONTHS_FULL[day.getMonth()]}`);
  addTableRow(table, title, "", { header: true });

  if (focused) {
    addPairRow(table, focused, buildingOf(focused));
    focused.items.forEach((item) => addItemRow(table, item, now));
    if (!focused.items.length) addTableRow(table, "К этой паре ничего не задано", "", { dim: true });
    const later = data.homework
      .filter((h) => h.deadline > iso && sameSubject(h.subject, focused.discipline))
      .sort((a, b) => a.deadline.localeCompare(b.deadline));
    if (later.length) addTableRow(table, "Дальше по этому предмету", "", { header: true });
    later.forEach((item) => addItemRow(table, item, now));
  }

  if (others.length) {
    if (focused) addTableRow(table, "Ещё в этот день", "", { header: true });
    for (const block of others) {
      addPairRow(table, block, buildingOf(block));
      block.items.forEach((item) => addItemRow(table, item, now));
    }
  }

  const loose = due.filter((h) => !used.has(h));
  if (loose.length) addTableRow(table, "Сдать в этот день", "", { header: true });
  loose.forEach((item) => addItemRow(table, item, now, true));
  if (!blocks.length && !due.length) addTableRow(table, "На этот день ничего нет", "", { dim: true });

  await table.present(false);
}

// ───────────── Запуск ─────────────
const action = args.widgetAction;
const [actionFamily, actionId] = action && action.id ? String(action.id).split(":") : [];
const family = config.widgetFamily || actionFamily || "large";
// После нажатия кнопки и пока выбор не сброшен, данные берутся из кэша: виджет отвечает сразу.
const data = await loadData(!!action || !!readState(family, new Date()));
const query = args.queryParameters || {};

if (!config.runsInWidget && data && query.date) {
  await presentDay(data, query.date, query.begin);
} else {
  if (actionId && data) applyAction(actionId, actionFamily, data.schedule, new Date());
  const widget = buildWidget(data, family);
  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else if (family === "large") {
    await widget.presentLarge();
  } else if (family === "small") {
    await widget.presentSmall();
  } else {
    await widget.presentMedium();
  }
}
Script.complete();
