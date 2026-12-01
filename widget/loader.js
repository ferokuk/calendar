// Загрузчик виджета расписания: скачивает свежий скрипт из репозитория и выполняет его.
// Если сети нет, запускает последнюю скачанную версию.
//
// Установка: создать скрипт в Scriptable, вставить этот код и выбрать его в настройках
// виджета. Сам schedule-widget.js на телефон копировать не нужно.
const SOURCE = "https://raw.githubusercontent.com/ferokuk/calendar/main/widget/schedule-widget.js";

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "schedule-widget-code.js");

let code = null;
try {
  const request = new Request(SOURCE);
  request.timeoutInterval = 15;
  const loaded = await request.loadString();
  if (request.response.statusCode !== 200 || !loaded.includes("ListWidget")) throw new Error("bad response");
  fm.writeString(cachePath, loaded);
  code = loaded;
} catch (e) {
  if (fm.fileExists(cachePath)) code = fm.readString(cachePath);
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
