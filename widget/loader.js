// Загрузчик виджета расписания: скачивает свежий скрипт из репозитория и выполняет его.
// Если сети нет, запускает последнюю скачанную версию.
//
// Скачивание — самое медленное, поэтому виджет берёт код из кэша, когда нажата кнопка,
// когда идёт листание (кнопку нажимали только что) или когда код скачан меньше
// FRESH_MINUTES назад. Запуск из приложения всегда качает заново: так можно обновиться сразу.
//
// Установка: создать скрипт в Scriptable, вставить этот код и выбрать его в настройках
// виджета. Сам schedule-widget.js на телефон копировать не нужно.
const SOURCE = "https://raw.githubusercontent.com/ferokuk/calendar/main/widget/schedule-widget.js";
const FRESH_MINUTES = 30;
const BROWSING_MINUTES = 15;

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "schedule-widget-code.js");
// Этот файл виджет переписывает при каждом нажатии кнопки.
const statePath = fm.joinPath(fm.documentsDirectory(), "schedule-widget-state.json");
const minutesSince = (path) =>
  (fm.fileExists(path) ? (Date.now() - fm.modificationDate(path).getTime()) / 60000 : Infinity);

const cached = fm.fileExists(cachePath);
const quick = args.widgetAction
  || minutesSince(statePath) < BROWSING_MINUTES
  || minutesSince(cachePath) < FRESH_MINUTES;

let code = null;
if (cached && config.runsInWidget && quick) {
  code = fm.readString(cachePath);
} else {
  try {
    const request = new Request(SOURCE);
    request.timeoutInterval = 15;
    const loaded = await request.loadString();
    if (request.response.statusCode !== 200 || !loaded.includes("ListWidget")) throw new Error("bad response");
    fm.writeString(cachePath, loaded);
    code = loaded;
  } catch (e) {
    if (cached) code = fm.readString(cachePath);
  }
}

if (code) {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction(code)();
} else {
  const widget = new ListWidget();
  widget.addText("Скрипт виджета не скачался. Проверьте сеть.");
  if (config.runsInWidget) Script.setWidget(widget);
  else await widget.presentMedium();
  Script.complete();
}
