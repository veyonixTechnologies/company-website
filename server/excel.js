'use strict';
/*
 * Real .xlsx Excel report generator using ExcelJS.
 * Used both for admin dashboard downloads and 24-hour Telegram report attachments.
 */

const ExcelJS = require('exceljs');
const sheets = require('./sheets');

function styleHeaderRow(sheet) {
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF141C2E' } };
  row.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  row.height = 26;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

function autoFitColumns(sheet) {
  sheet.columns.forEach((col) => {
    let maxLen = 14;
    col.eachCell({ includeEmpty: false }, (cell) => {
      const len = String(cell.value || '').split('\n')[0].length;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(Math.max(maxLen + 4, 16), 48);
  });
}

function formatSyncStatus(m) {
  if (m.sheets === 'sent') return 'Synced';
  if (m.sheets === 'failed') return 'Failed';
  if (m.sheets === 'disconnected') return 'Not Connected';
  return 'Pending';
}

function appendInternshipSheet(wb, messages, siteUrl) {
  const ws = wb.addWorksheet('Internship Applications');
  const headers = [...sheets.HEADERS.internship, 'Google Sheets Sync'];
  ws.addRow(headers);
  styleHeaderRow(ws);

  const list = (messages || []).filter((m) => m.type === 'internship');
  list.forEach((m) => {
    const row = sheets.buildRow(m, siteUrl);
    row.push(formatSyncStatus(m));
    const added = ws.addRow(row);
    added.alignment = { vertical: 'top', wrapText: true };
  });

  if (list.length) {
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  }
  autoFitColumns(ws);
  return ws;
}

function appendServiceSheet(wb, messages, siteUrl) {
  const ws = wb.addWorksheet('Service Requests');
  const headers = [...sheets.HEADERS.booking, 'Google Sheets Sync'];
  ws.addRow(headers);
  styleHeaderRow(ws);

  const list = (messages || []).filter((m) => m.type === 'booking');
  list.forEach((m) => {
    const row = sheets.buildRow(m, siteUrl);
    row.push(formatSyncStatus(m));
    const added = ws.addRow(row);
    added.alignment = { vertical: 'top', wrapText: true };
  });

  if (list.length) {
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  }
  autoFitColumns(ws);
  return ws;
}

async function generateInternshipWorkbook(messages, siteUrl) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Veyonix Technologies';
  wb.created = new Date();
  appendInternshipSheet(wb, messages, siteUrl);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function generateServiceWorkbook(messages, siteUrl) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Veyonix Technologies';
  wb.created = new Date();
  appendServiceSheet(wb, messages, siteUrl);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function generateAllWorkbook(messages, siteUrl) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Veyonix Technologies';
  wb.created = new Date();
  appendInternshipSheet(wb, messages, siteUrl);
  appendServiceSheet(wb, messages, siteUrl);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = {
  generateInternshipWorkbook,
  generateServiceWorkbook,
  generateAllWorkbook,
};
