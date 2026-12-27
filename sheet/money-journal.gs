/**
 * Журнал денег для расширения «LSS → Owlbear».
 * Вставьте в Расширения → Apps Script своей таблицы и опубликуйте как веб-приложение.
 * SECRET защищает таблицу от чужих записей: тот же текст стоит в конце адреса в расширении (?key=...).
 */
const SECRET = 'замените-на-свой-секрет';
const SHEET = 'Журнал';
const HEAD = ['Дата', 'Комната', 'Персонаж', 'пм', 'зм', 'эм', 'см', 'мм', 'Итог, зм', 'Примечание'];

function doPost(e) {
  if (!e.parameter || e.parameter.key !== SECRET) return ContentService.createTextOutput('forbidden');
  const rows = JSON.parse(e.postData.contents).rows || [];
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName(SHEET) || book.insertSheet(SHEET);
  if (sheet.getLastRow() === 0) sheet.appendRow(HEAD).setFrozenRows(1);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const values = rows.map(r => [new Date(r.at), r.room, r.name, r.pp, r.gp, r.ep, r.sp, r.cp, r.total, r.note]);
    if (values.length) sheet.getRange(sheet.getLastRow() + 1, 1, values.length, HEAD.length).setValues(values);
  } finally { lock.releaseLock(); }
  return ContentService.createTextOutput('ok ' + rows.length);
}
