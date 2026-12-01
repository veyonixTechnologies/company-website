/**
 * Veyonix website -> Google Sheets
 *
 * Paste this into your Google Sheet: Extensions > Apps Script (replace everything),
 * change SECRET below, then Deploy > New deployment > Web app
 * (Execute as: Me, Who has access: Anyone). Full steps are in README.md.
 *
 * Every internship application, service booking and contact message is added as a
 * new row. Each kind gets its own tab, created automatically with a header row.
 * If the website later sends a new kind of detail, a new column is added by itself.
 */
const SECRET = 'replace-with-a-long-random-text';

// Stop text such as "=..." being run as a spreadsheet formula.
function clean(v) {
  v = v == null ? '' : String(v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return reply({ ok: false, error: 'bad request' }); }
  if (!d || d.secret !== SECRET) return reply({ ok: false, error: 'forbidden' });
  if (!Array.isArray(d.row) || !d.sheet) return reply({ ok: false, error: 'bad request' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000); // two forms sent at the same moment never overwrite each other
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const name = String(d.sheet).slice(0, 90);
    let sheet = book.getSheetByName(name);
    if (!sheet) {
      sheet = book.insertSheet(name);
      sheet.setFrozenRows(1);
    }

    // Header row: keep existing columns, add any new ones at the end.
    const width = Math.max(sheet.getLastColumn(), 1);
    let headers = sheet.getLastRow() ? sheet.getRange(1, 1, 1, width).getValues()[0].map(String).filter(Boolean) : [];
    const before = headers.length;
    d.row.forEach(function (pair) { if (headers.indexOf(String(pair[0])) === -1) headers.push(String(pair[0])); });
    if (headers.length !== before) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#f1f3f4');
    }

    const values = headers.map(function (h) {
      const pair = d.row.find(function (p) { return String(p[0]) === h; });
      return clean(pair ? pair[1] : '');
    });
    sheet.appendRow(values);
    return reply({ ok: true });
  } finally {
    lock.releaseLock();
  }
}
