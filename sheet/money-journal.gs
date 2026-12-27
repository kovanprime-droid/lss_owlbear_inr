/**
 * Журнал денег для расширения «LSS → Owlbear».
 * Вставьте в Расширения → Apps Script своей таблицы и опубликуйте как веб-приложение.
 * SECRET защищает таблицу от чужих: тот же текст стоит в конце адреса в расширении (?key=...).
 */
const SECRET = 'замените-на-свой-секрет';
const SHEET = 'Журнал';
const PURSES = 'Кошельки';
const HEAD = ['Дата', 'Комната', 'Персонаж', 'пм', 'зм', 'эм', 'см', 'мм', 'Итог, зм', 'Примечание', 'id персонажа'];

function sheet_(name, head) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName(name) || book.insertSheet(name);
  if (sheet.getLastRow() === 0) { sheet.appendRow(head); sheet.setFrozenRows(1); }
  return sheet;
}
const json_ = value => ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);

/** Расширение дописывает записи и запоминает последние кошельки. */
function doPost(e) {
  if (!e.parameter || e.parameter.key !== SECRET) return json_({ error: 'forbidden' });
  const body = JSON.parse(e.postData.contents);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const rows = body.rows || [];
    const log = sheet_(SHEET, HEAD);
    const values = rows.map(r => [new Date(r.at), r.room, r.name, r.pp, r.gp, r.ep, r.sp, r.cp, r.total, r.note, r.characterId || '']);
    if (values.length) {
      const start = log.getLastRow() + 1;
      log.getRange(start, 1, values.length, HEAD.length).setValues(values);
      // Дата вместе со временем, в часовом поясе таблицы (Файл → Настройки).
      log.getRange(start, 1, values.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
    }
    if (body.purses) {
      const purses = sheet_(PURSES, ['Комната', 'Кошельки (JSON)']);
      const data = purses.getDataRange().getValues();
      const i = data.findIndex(row => row[0] === body.room);
      if (i > 0) purses.getRange(i + 1, 2).setValue(JSON.stringify(body.purses));
      else purses.appendRow([body.room, JSON.stringify(body.purses)]);
    }
    return json_({ ok: rows.length });
  } finally { lock.releaseLock(); }
}

/** Расширение читает журнал и кошельки обратно, чтобы работать с любого компьютера. */
function doGet(e) {
  if (!e.parameter || e.parameter.key !== SECRET) return json_({ error: 'forbidden' });
  const room = e.parameter.room;
  const log = sheet_(SHEET, HEAD).getDataRange().getValues().slice(1)
    .filter(r => !room || r[1] === room)
    .map(r => ({ at: new Date(r[0]).getTime(), room: r[1], name: r[2], pp: r[3], gp: r[4], ep: r[5], sp: r[6], cp: r[7], total: r[8], note: r[9], characterId: r[10] }));
  const row = sheet_(PURSES, ['Комната', 'Кошельки (JSON)']).getDataRange().getValues().find(r => r[0] === room);
  return json_({ rows: log.slice(-2000), purses: row ? JSON.parse(row[1] || '{}') : {} });
}
