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

// ───────────── Настройки ─────────────
const CONFIG = {
  // Адрес без слэша в конце, например "https://example.com". Рядом лежат
  // schedule.json и homework.json.
  baseUrl: "https://CHANGE-ME.example",

  // Подгруппа: часть значения поля group из schedule.json. null — показывать все пары.
  group: null,

  // Сколько пар показывать в виджетах.
  maxPairsMedium: 3,
  maxPairsLarge: 6,
  maxDeadlines: 4,

  // Через сколько минут просить iOS обновить виджет (iOS может обновить позже).
  refreshMinutes: 15,

  theme: {
    bg: "#1c1c1e",
    text: "#f2f2f7",
    muted: "#8e8e93",
    homework: "#f5c26b",
    chipBg: "#3a2e12",
    divider: "#38383a",
  },

  // Цвета полос у предметов: предмету достаётся один из них по названию.
  palette: ["#7F77DD", "#1D9E75", "#D85A30", "#378ADD", "#D4537E", "#BA7517"],

  fonts: { title: 14, subject: 13, small: 11, time: 12 },
};
// ───────────────────────────────────────

const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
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
const normalize = (s) => (s || "").toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();

// Название предмета у домашки может быть короче, чем в расписании
// («Иностранный язык» и «Иностранный язык в профессиональной сфере»).
function sameSubject(homeworkSubject, discipline) {
  const a = normalize(homeworkSubject);
  const b = normalize(discipline);
  return a === b || b.startsWith(a + " ");
}

function colorFor(subject) {
  let hash = 0;
  for (const ch of normalize(subject)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return CONFIG.palette[hash % CONFIG.palette.length];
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

function dayTitle(day, offset) {
  const prefix = offset === 0 ? "Сегодня" : offset === 1 ? "Завтра" : "";
  const date = `${WEEKDAYS[day.getDay()]} ${day.getDate()} ${MONTHS[day.getMonth()]}`;
  return prefix ? `${prefix} · ${date}` : date;
}

function deadlineLabel(item, now) {
  const todayIso = isoDate(now);
  const diff = Math.round((parseIso(item.deadline) - parseIso(todayIso)) / 86400000);
  let label;
  if (diff === 0) label = "сегодня";
  else if (diff === 1) label = "завтра";
  else if (diff < 7) label = WEEKDAYS[parseIso(item.deadline).getDay()];
  else label = `${pad(parseIso(item.deadline).getDate())}.${pad(parseIso(item.deadline).getMonth() + 1)}`;
  return item.start ? `${label}, ${item.start}` : label;
}

function itemTitle(item) {
  return item.kind === "control" ? `КР · ${item.subject}` : item.subject;
}

// Домашка, у которой дедлайн в выбранный день, привязывается к паре этого предмета.
// Остальное уходит в список дедлайнов.
function buildModel(schedule, homework, now) {
  const picked = pickDay(schedule, now);
  const todayIso = isoDate(now);
  const upcoming = homework.filter((h) => h.deadline >= todayIso);
  const used = new Set();
  const pairs = [];
  if (picked) {
    for (const lesson of picked.lessons) {
      const item = upcoming.find(
        (h) => !used.has(h) && h.deadline === picked.iso && sameSubject(h.subject, lesson.discipline)
      );
      if (item) used.add(item);
      pairs.push({ lesson, item });
    }
  }
  const deadlines = upcoming.filter((h) => !used.has(h));
  return { picked, pairs, deadlines };
}

// ───────────── Отрисовка ─────────────
function addText(parent, text, size, color, bold) {
  const t = parent.addText(text);
  t.font = bold ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = new Color(color);
  t.lineLimit = 1;
  return t;
}

function itemNote(item) {
  const text = (item.description || "").replace(/\n/g, " ");
  return item.kind === "control" ? (text ? `кр: ${text}` : "контрольная") : `дз: ${text || "без описания"}`;
}

function addPair(parent, pair, now, withHomeworkLine) {
  const { theme, fonts } = CONFIG;
  const { lesson, item } = pair;
  const textColor = isEnded(lesson, now) ? theme.muted : theme.text;

  const row = parent.addStack();
  row.centerAlignContent();
  row.spacing = 8;

  const bar = row.addStack();
  bar.size = new Size(3, withHomeworkLine && item ? 32 : 28);
  bar.cornerRadius = 2;
  bar.backgroundColor = new Color(colorFor(lesson.discipline));

  const time = row.addStack();
  time.size = new Size(38, 0);
  addText(time, lesson.beginLesson, fonts.time, theme.muted);

  const info = row.addStack();
  info.layoutVertically();
  addText(info, lesson.discipline, fonts.subject, textColor, true);
  if (withHomeworkLine && item) {
    addText(info, itemNote(item), fonts.small, theme.homework);
  } else if (lesson.auditorium) {
    addText(info, lesson.auditorium, fonts.small, theme.muted);
  }

  if (!withHomeworkLine && item) {
    row.addSpacer();
    const chip = row.addStack();
    chip.backgroundColor = new Color(theme.chipBg);
    chip.cornerRadius = 8;
    chip.setPadding(2, 7, 2, 7);
    addText(chip, item.kind === "control" ? "кр" : "дз", fonts.small, theme.homework);
  }
}

function addHeader(widget, model, stale) {
  const { theme, fonts } = CONFIG;
  const header = widget.addStack();
  header.centerAlignContent();
  addText(header, dayTitle(model.picked.day, model.picked.offset), fonts.title, theme.text, true);
  header.addSpacer();
  const count = model.pairs.length;
  addText(header, `${count} ${pairsWord(count)}${stale ? " · из кэша" : ""}`, fonts.small, theme.muted);
}

function pairsWord(n) {
  if (n % 10 === 1 && n % 100 !== 11) return "пара";
  if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return "пары";
  return "пар";
}

function addDeadlines(widget, deadlines, now) {
  const { theme, fonts } = CONFIG;
  if (!deadlines.length) return;
  widget.addSpacer(8);
  const line = widget.addStack();
  line.size = new Size(0, 1);
  line.addSpacer();
  line.backgroundColor = new Color(theme.divider);
  widget.addSpacer(6);
  addText(widget, "Ближайшие дедлайны", fonts.small, theme.muted);
  widget.addSpacer(4);
  for (const item of deadlines.slice(0, CONFIG.maxDeadlines)) {
    const row = widget.addStack();
    const title = item.description && item.kind !== "control"
      ? `${item.subject} · ${item.description}`.replace(/\n/g, " ")
      : itemTitle(item);
    addText(row, title, fonts.small + 1, theme.text);
    row.addSpacer();
    addText(row, deadlineLabel(item, now), fonts.small + 1, theme.muted);
  }
}

function buildWidget(data, family) {
  const { theme, fonts } = CONFIG;
  const now = new Date();
  const widget = new ListWidget();
  widget.backgroundColor = new Color(theme.bg);
  widget.setPadding(14, 16, 14, 16);
  widget.refreshAfterDate = new Date(now.getTime() + CONFIG.refreshMinutes * 60000);

  if (!data) {
    addText(widget, "Нет данных", fonts.title, theme.text, true);
    addText(widget, "Проверьте baseUrl в скрипте и сеть", fonts.small, theme.muted);
    return widget;
  }

  const model = buildModel(data.schedule, data.homework, now);
  if (!model.picked) {
    addText(widget, "Пар нет", fonts.title, theme.text, true);
    addDeadlines(widget, model.deadlines, now);
    return widget;
  }

  if (family === "small") {
    const next = model.pairs.find((p) => !isEnded(p.lesson, now)) || model.pairs[0];
    addText(widget, dayTitle(model.picked.day, model.picked.offset), fonts.small, theme.muted);
    widget.addSpacer(6);
    addText(widget, next.lesson.beginLesson, fonts.title, theme.text, true);
    const subject = widget.addText(next.lesson.discipline);
    subject.font = Font.mediumSystemFont(fonts.subject);
    subject.textColor = new Color(theme.text);
    subject.lineLimit = 3;
    if (next.lesson.auditorium) addText(widget, next.lesson.auditorium, fonts.small, theme.muted);
    return widget;
  }

  const large = family === "large" || family === "extraLarge";
  addHeader(widget, model, data.stale);
  widget.addSpacer(8);
  const limit = large ? CONFIG.maxPairsLarge : CONFIG.maxPairsMedium;
  model.pairs.slice(0, limit).forEach((pair, i) => {
    if (i) widget.addSpacer(7);
    addPair(widget, pair, now, large);
  });
  if (large) {
    addDeadlines(widget, model.deadlines, now);
  }
  widget.addSpacer();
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
