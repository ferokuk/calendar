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

async function loadData() {
  const fm = FileManager.local();
  const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
  try {
    const schedule = await loadJson("schedule.json");
    if (!Array.isArray(schedule)) throw new Error("unexpected response");
    // homework.json может ещё не существовать: расписание показываем и без него.
    let homework = [];
    try {
      const loaded = await loadJson("homework.json");
      if (Array.isArray(loaded)) homework = loaded;
    } catch (e) {}
    fm.writeString(cachePath, JSON.stringify({ schedule, homework }));
    return { schedule, homework, stale: false };
  } catch (e) {
    try {
      const cached = JSON.parse(fm.readString(cachePath));
      return { schedule: cached.schedule, homework: cached.homework, stale: true };
    } catch (e2) {
      return null;
    }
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

// Один предмет в одной аудитории двумя парами подряд — это один блок «18:55 до 22:00».
function mergeLessons(lessons) {
  const blocks = [];
  for (const lesson of lessons) {
    const prev = blocks.find((b) => {
      if (!b.end || normalize(b.discipline) !== normalize(lesson.discipline)) return false;
      if (b.kindOfWork !== lesson.kindOfWork || b.auditorium !== lesson.auditorium) return false;
      const gap = minutes(lesson.beginLesson) - minutes(b.end);
      return gap >= 0 && gap <= 20;
    });
    if (prev) {
      prev.end = lesson.endLesson || null;
      prev.count++;
    } else {
      blocks.push({
        discipline: lesson.discipline,
        kindOfWork: lesson.kindOfWork,
        auditorium: lesson.auditorium,
        begin: lesson.beginLesson,
        end: lesson.endLesson || null,
        count: 1,
        state: "upcoming",
        items: [],
      });
    }
  }
  return blocks;
}

function kindLabel(kind) {
  const k = normalize(kind);
  if (k.includes("консультац")) return "консультация";
  if (k.includes("экзамен")) return "экзамен";
  if (k.includes("зачет")) return "зачёт";
  if (k.includes("лекци")) return "лекция";
  if (k.includes("лаборатор")) return "лабораторная";
  if (k.includes("семинар") || k.includes("практич")) return "семинар";
  return k;
}

function pairsWord(n) {
  if (n % 10 === 1 && n % 100 !== 11) return "пара";
  if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return "пары";
  return "пар";
}

function kindText(block) {
  const count = block.count > 1 ? `${block.count} ${pairsWord(block.count)}` : "";
  return [kindLabel(block.kindOfWork), count].filter(Boolean).join(", ");
}

// «В4/ауд.3410(кк)» → «В4/3410»
const roomLabel = (auditorium) => (auditorium || "").replace(/ауд\.\s*/i, "").replace(/\s*\(кк\)/i, "").trim();

// Ссылки в виджете не нажимаются и съедают строку.
const cleanText = (s) => (s || "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();

function dayTitle(day, offset, short) {
  const weekday = (short ? WEEKDAYS : WEEKDAYS_FULL)[day.getDay()];
  if (offset === 0) return `Сегодня, ${weekday}`;
  if (offset === 1) return `Завтра, ${weekday}`;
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
function buildModel(schedule, homework, now) {
  const picked = pickDay(schedule, now);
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

// ───────────── Отрисовка ─────────────
// Размеры самых маленьких виджетов современных айфонов: вёрстка считается под них,
// на экранах крупнее остаётся запас.
const HEIGHT = { medium: 155, large: 345 };
const PAD = { v: 14, h: 16 };
const GAP = 10;
const SMALL = 12;
const ROW = 14.4;
const ROW_GAP = 3;
const SECTION = 13;
const INNER_GAP = 7;
const DIM = 0.62;
const FAINT = 0.36;

// Слева колонка «когда», справа «что». Ширина колонки общая для пар, дедлайнов и дней.
const DENSITY = {
  roomy: { when: 86, time: 32, subject: 15, lines: 2, gap: 10 },
  regular: { when: 56, time: 16, subject: 14, lines: 1, gap: 6 },
  tight: { when: 56, time: 15, subject: 13, lines: 1, gap: 5 },
};

const lineHeight = (size) => size * 1.2;
const ink = (alpha) => new Color(CONFIG.theme.ink, alpha === undefined ? 1 : alpha);
const accent = (alpha) => new Color(CONFIG.theme.accent, alpha === undefined ? 1 : alpha);
const timeFont = (size) => (CONFIG.timeFont ? new Font(CONFIG.timeFont, size) : Font.boldRoundedSystemFont(size));

function addText(parent, text, font, color, lines) {
  const t = parent.addText(text);
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines || 1;
  return t;
}

// Строка в одну линию: колонка «когда» и содержимое, которое занимает остаток ширины.
function addRow(parent, whenWidth, text, font, color) {
  const row = parent.addStack();
  row.centerAlignContent();
  row.spacing = GAP;
  addWhen(row, whenWidth)(text, font, color);
  const rest = row.addStack();
  rest.centerAlignContent();
  rest.spacing = INNER_GAP;
  return rest;
}

// Колонка фиксированной ширины с текстом, прижатым влево.
function addWhen(row, width) {
  const when = row.addStack();
  when.layoutVertically();
  when.size = new Size(width, 0);
  return (text, font, color) => {
    const line = when.addStack();
    addText(line, text, font, color);
    line.addSpacer();
  };
}

function blockHeight(block, density, withNotes) {
  const d = DENSITY[density];
  if (density === "tight") return lineHeight(d.time);
  const subjectLines = d.lines > 1 && block.discipline.length > 24 ? 2 : 1;
  const notes = withNotes ? block.items.length * lineHeight(SMALL) : 0;
  const what = subjectLines * lineHeight(d.subject) + lineHeight(SMALL) + notes;
  return Math.max(what, lineHeight(d.time) + lineHeight(SMALL));
}

function addBlock(parent, block, density, withNotes) {
  const d = DENSITY[density];
  const ended = block.state === "ended";
  const running = block.state === "now";
  const main = ink(ended ? FAINT : 1);
  const soft = ink(ended ? FAINT : DIM);
  const mark = accent(ended ? FAINT : 1);
  const room = roomLabel(block.auditorium);

  if (density === "tight") {
    const rest = addRow(parent, d.when, block.begin, timeFont(d.time), running ? soft : main);
    addText(rest, block.discipline, Font.semiboldSystemFont(d.subject), main).minimumScaleFactor = 0.8;
    rest.addSpacer();
    if (block.items.length) {
      addText(rest, block.items[0].kind === "control" ? "кр" : "дз", Font.mediumSystemFont(SMALL), mark);
    }
    if (room) addText(rest, room, Font.mediumSystemFont(SMALL), soft);
    return;
  }

  const row = parent.addStack();
  row.topAlignContent();
  row.spacing = GAP;
  const addWhenLine = addWhen(row, d.when);
  // Когда пара уже идёт, важнее не начало, а конец.
  addWhenLine(block.begin, timeFont(d.time), running ? soft : main);
  if (block.end) {
    addWhenLine(`до ${block.end}`, Font.mediumSystemFont(SMALL), running ? accent() : soft);
  }

  const what = row.addStack();
  what.layoutVertically();
  const subject = addText(what, block.discipline, Font.semiboldSystemFont(d.subject), main, d.lines);
  subject.minimumScaleFactor = 0.8;

  const meta = what.addStack();
  meta.spacing = INNER_GAP;
  if (block.items.length && !withNotes) {
    const more = block.items.length > 1 ? `, ещё ${block.items.length - 1}` : "";
    addText(meta, itemNote(block.items[0]) + more, Font.mediumSystemFont(SMALL), mark);
  } else {
    const kind = kindLabel(block.kindOfWork);
    const graded = kind === "экзамен" || kind === "зачёт";
    const text = kindText(block);
    if (text) addText(meta, text, Font.regularSystemFont(SMALL), graded ? mark : soft);
  }
  meta.addSpacer();
  if (room) addText(meta, room, Font.mediumSystemFont(SMALL), main);

  if (withNotes) {
    for (const item of block.items) {
      addText(what, itemNote(item), Font.mediumSystemFont(SMALL), mark);
    }
  }
}

function addHeader(widget, title, aside, size) {
  const header = widget.addStack();
  header.bottomAlignContent();
  addText(header, title, Font.semiboldSystemFont(size), ink());
  header.addSpacer();
  if (aside) addText(header, aside, Font.regularSystemFont(SMALL), ink(DIM));
}

function addDivider(widget) {
  widget.addSpacer(6);
  const line = widget.addStack();
  line.size = new Size(0, 1);
  line.backgroundColor = ink(0.16);
  line.addSpacer();
  widget.addSpacer(6);
}

function addDeadline(widget, item, now, whenWidth, hiddenCount) {
  const label = deadlineLabel(item, now);
  const color = label.urgent ? accent() : ink(DIM);
  const rest = addRow(widget, whenWidth, label.text, Font.mediumSystemFont(SMALL), color);
  addText(rest, itemLead(item), Font.mediumSystemFont(SMALL), ink());
  addText(rest, item.subject, Font.regularSystemFont(SMALL), ink(DIM));
  rest.addSpacer();
  if (hiddenCount) addText(rest, `ещё ${hiddenCount}`, Font.regularSystemFont(SMALL), ink(FAINT));
}

function addNextDay(widget, next, whenWidth) {
  const { day, blocks } = next;
  const month = whenWidth > 70 ? ` ${MONTHS[day.getMonth()]}` : "";
  const date = `${WEEKDAYS[day.getDay()]} ${day.getDate()}${month}`;
  const rest = addRow(widget, whenWidth, date, Font.mediumSystemFont(SMALL), ink(DIM));
  addText(rest, blocks[0].begin, timeFont(SMALL), ink());
  addText(rest, blocks[0].discipline, Font.regularSystemFont(SMALL), ink());
  rest.addSpacer();
  const aside = blocks.length > 1 ? `и ещё ${blocks.length - 1}` : roomLabel(blocks[0].auditorium);
  if (aside) addText(rest, aside, Font.regularSystemFont(SMALL), ink(blocks.length > 1 ? FAINT : DIM));
}

// Дедлайны и следующие дни занимают то место, что осталось после пар.
function addSections(widget, data, model, now, free, whenWidth) {
  const fit = (count) => {
    const rows = Math.min(count, Math.floor((free - SECTION + ROW_GAP) / (ROW + ROW_GAP)));
    if (rows <= 0) return 0;
    free -= SECTION + rows * ROW + (rows - 1) * ROW_GAP;
    return rows;
  };

  const deadlineRows = fit(Math.min(model.deadlines.length, CONFIG.maxDeadlines));
  if (deadlineRows) {
    addDivider(widget);
    model.deadlines.slice(0, deadlineRows).forEach((item, i) => {
      if (i) widget.addSpacer(ROW_GAP);
      const last = i === deadlineRows - 1;
      addDeadline(widget, item, now, whenWidth, last ? model.deadlines.length - deadlineRows : 0);
    });
  }

  const afterOffset = model.picked ? model.picked.offset : -1;
  const days = upcomingDays(data.schedule, now, afterOffset, CONFIG.maxNextDays);
  const dayRows = fit(days.length);
  if (dayRows) {
    addDivider(widget);
    days.slice(0, dayRows).forEach((next, i) => {
      if (i) widget.addSpacer(ROW_GAP);
      addNextDay(widget, next, whenWidth);
    });
  }
}

function buildSmall(widget, model) {
  const block = model.blocks.find((b) => b.state !== "ended") || model.blocks[0];
  const running = block.state === "now";
  const title = running
    ? block.end ? `Идёт до ${block.end}` : "Идёт сейчас"
    : dayTitle(model.picked.day, model.picked.offset, true);
  addText(widget, title, Font.mediumSystemFont(SMALL), running ? accent() : ink(DIM));
  widget.addSpacer(2);
  addText(widget, block.begin, timeFont(34), ink(running ? DIM : 1));
  widget.addSpacer(2);
  addText(widget, block.discipline, Font.semiboldSystemFont(13), ink(), 3).minimumScaleFactor = 0.85;
  widget.addSpacer();
  const footer = widget.addStack();
  addText(footer, roomLabel(block.auditorium), Font.mediumSystemFont(SMALL), ink(DIM));
  footer.addSpacer();
  if (block.items.length) {
    addText(footer, block.items[0].kind === "control" ? "кр" : "дз", Font.mediumSystemFont(SMALL), accent());
  }
}

function buildWidget(data, family) {
  const { theme } = CONFIG;
  const now = new Date();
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
    addText(widget, "Расписание не загрузилось", Font.semiboldSystemFont(15), ink(), 2);
    widget.addSpacer(4);
    addText(widget, "Проверьте сеть и baseUrl в настройках скрипта.", Font.regularSystemFont(SMALL), ink(DIM), 3);
    widget.addSpacer();
    return widget;
  }

  const model = buildModel(data.schedule, data.homework, now);
  widget.refreshAfterDate = nextRefresh(model, now);
  const large = family === "large" || family === "extraLarge";
  let free = HEIGHT[large ? "large" : "medium"] - 2 * PAD.v;

  if (!model.picked) {
    addText(widget, "Пар нет", Font.semiboldSystemFont(15), ink());
    addText(widget, "В ближайшие две недели занятий не найдено.", Font.regularSystemFont(SMALL), ink(DIM), 2);
    if (family !== "small") {
      free -= lineHeight(15) + 2 * lineHeight(SMALL);
      addSections(widget, data, model, now, free, DENSITY.regular.when);
    }
    widget.addSpacer();
    return widget;
  }

  if (family === "small") {
    buildSmall(widget, model);
    return widget;
  }

  // В среднем виджете прошедшие пары не занимают место, в большом остаются приглушёнными.
  const blocks = large ? model.blocks : model.blocks.filter((b) => b.state !== "ended");
  const roomyLimit = large ? 3 : 1;
  const regularLimit = large ? 6 : 2;
  const density = blocks.length <= roomyLimit ? "roomy" : blocks.length <= regularLimit ? "regular" : "tight";
  const d = DENSITY[density];
  const headerSize = large ? 15 : 13;
  const headerGap = large ? 10 : 8;
  free -= lineHeight(headerSize) + headerGap;

  const shown = [];
  for (const block of blocks) {
    const height = blockHeight(block, density, large) + (shown.length ? d.gap : 0);
    if (shown.length && height > free) break;
    shown.push(block);
    free -= height;
  }
  const hidden = blocks.length - shown.length;
  const aside = [
    hidden ? `ещё ${hidden} ${pairsWord(hidden)}` : "",
    data.stale ? "нет сети" : `${model.picked.day.getDate()} ${MONTHS_FULL[model.picked.day.getMonth()]}`,
  ].filter(Boolean).join(", ");

  addHeader(widget, dayTitle(model.picked.day, model.picked.offset), aside, headerSize);
  widget.addSpacer(headerGap);
  shown.forEach((block, i) => {
    if (i) widget.addSpacer(d.gap);
    addBlock(widget, block, density, large);
  });
  // В среднем нижние строки прижаты к краю, в большом идут сразу за парами.
  if (!large) widget.addSpacer();
  addSections(widget, data, model, now, free, d.when);
  if (large) widget.addSpacer();
  return widget;
}

// ───────────── Запуск ─────────────
const data = await loadData();
const family = config.widgetFamily || "large";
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
Script.complete();
