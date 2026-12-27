/**
 * Журнал денег для расширения «LSS → Owlbear».
 * Вставьте в Расширения → Apps Script своей таблицы и опубликуйте как веб-приложение.
 * SECRET защищает таблицу от чужих: тот же текст стоит в конце адреса в расширении (?key=...).
 */
const SECRET = 'замените-на-свой-секрет';
const SHEET = 'Журнал';
const PURSES = 'Кошельки';
const HEAD = ['Дата', 'Время', 'Комната', 'Персонаж', 'пм', 'зм', 'эм', 'см', 'мм', 'Итог, зм', 'Примечание', 'id персонажа'];

function sheet_(name, head) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName(name) || book.insertSheet(name);
  if (sheet.getLastRow() === 0) { sheet.appendRow(head); sheet.setFrozenRows(1); }
  if (name === SHEET) layout_(sheet);
  return sheet;
}

/** Дата и время в разных колонках, служебный id персонажа скрыт. Старый журнал переделывается сам. */
function layout_(sheet) {
  if (sheet.getRange(1, 2).getValue() !== 'Время') {
    sheet.insertColumnAfter(1);
    const n = sheet.getLastRow();
    if (n > 1) sheet.getRange(2, 2, n - 1, 1).setValues(sheet.getRange(2, 1, n - 1, 1).getValues());
    sheet.getRange(1, 1, 1, HEAD.length).setValues([HEAD]);
  }
  const n = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 1, n, 1).setNumberFormat('dd.MM.yyyy');
  sheet.getRange(2, 2, n, 1).setNumberFormat('HH:mm');
  sheet.hideColumns(HEAD.length);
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
    const values = rows.map(r => [new Date(r.at), new Date(r.at), r.room, r.name, r.pp, r.gp, r.ep, r.sp, r.cp, r.total, r.note, r.characterId || '']);
    if (values.length) {
      const start = log.getLastRow() + 1;
      log.getRange(start, 1, values.length, HEAD.length).setValues(values);
      // Часовой пояс берётся из настроек таблицы (Файл → Настройки).
      log.getRange(start, 1, values.length, 1).setNumberFormat('dd.MM.yyyy');
      log.getRange(start, 2, values.length, 1).setNumberFormat('HH:mm');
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
    .filter(r => !room || r[2] === room)
    .map(r => ({ at: new Date(r[0]).getTime(), room: r[2], name: r[3], pp: r[4], gp: r[5], ep: r[6], sp: r[7], cp: r[8], total: r[9], note: r[10], characterId: r[11] }));
  const row = sheet_(PURSES, ['Комната', 'Кошельки (JSON)']).getDataRange().getValues().find(r => r[0] === room);
  return json_({ rows: log.slice(-2000), purses: row ? JSON.parse(row[1] || '{}') : {} });
}
