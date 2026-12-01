// Загрузчик виджета расписания: скачивает свежий скрипт из репозитория и выполняет его.
// Если сети нет, запускает последнюю скачанную версию.
//
// Виджет берёт код из кэша, если тот скачан меньше FRESH_MINUTES назад или нажата
// кнопка в виджете: так он отвечает сразу. Запуск из приложения всегда качает заново.
//
// Установка: создать скрипт в Scriptable, вставить этот код и выбрать его в настройках
// виджета. Сам schedule-widget.js на телефон копировать не нужно.
const SOURCE = "https://raw.githubusercontent.com/ferokuk/calendar/main/widget/schedule-widget.js";
const FRESH_MINUTES = 5;

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "schedule-widget-code.js");
const cached = fm.fileExists(cachePath);
const age = cached ? (Date.now() - fm.modificationDate(cachePath).getTime()) / 60000 : Infinity;

let code = null;
if (cached && config.runsInWidget && (args.widgetAction || age < FRESH_MINUTES)) {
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
