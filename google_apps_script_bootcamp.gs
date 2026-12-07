/**
 * ============================================================================
 * SKIP NOT AD STUDIOS — BOOTCAMP GOOGLE SHEET + FREE EMAIL CONFIRMATION SCRIPT
 * ============================================================================
 * Setup (2 Minutes):
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Delete any default code and paste this entire file.
 * 3. Click Deploy -> New deployment -> Select type: Web app.
 * 4. Execute as: Me | Who has access: Anyone.
 * 5. Click Deploy, authorize Mail + Sheets access, and copy the Web App URL.
 * 6. Paste that URL into GOOGLE_SHEET_WEBHOOK_URL (Vercel Env or js/bootcamp.js).
 * ============================================================================
 */

var SHEET_NAME = 'Bootcamp Registrations';

var HEADERS = [
  'Timestamp',
  'Student ID',
  'Stage',
  'Status',
  'Seat / Queue #',
  'Full Name',
  'Email',
  'WhatsApp Phone',
  'City',
  'Role / Background',
  'Organization / College',
  'Learning Goal',
  'Batch Date & Timing',
  'Amount Paid (INR)',
  'Invoice No',
  'Payment ID',
  'Payment Method',
  'UTM Source',
  'UTM Campaign',
  'FBCLID'
];

function getOrCreateSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    var headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
    headerRange.setBackground('#0d0f15');
    headerRange.setFontColor('#ffffff');
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function findRowByStudentId(sheet, studentId) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var values = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]).trim() === String(studentId).trim()) {
      return i + 2;
    }
  }
  return -1;
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var data = JSON.parse(raw);
    var sheet = getOrCreateSheet();

    var seatOrQueue = data.seat_number
      ? 'Seat #' + data.seat_number + ' of 20'
      : (data.queue_position ? 'Queue #' + data.queue_position : 'Pending');

    var rowValues = [
      new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      data.student_id || '',
      data.stage || '',
      data.status || '',
      seatOrQueue,
      data.name || '',
      data.email || '',
      data.phone || '',
      data.city || '',
      data.role || '',
      data.organization || '',
      data.goal || '',
      data.batch_datetime || '',
      Number(data.amount_inr || 0),
      data.invoice_no || '',
      data.payment_id || '',
      data.payment_method || '',
      data.utm_source || '',
      data.utm_campaign || '',
      data.fbclid || ''
    ];

    var existingRow = data.student_id ? findRowByStudentId(sheet, data.student_id) : -1;
    if (existingRow !== -1) {
      sheet.getRange(existingRow, 1, 1, rowValues.length).setValues([rowValues]);
    } else {
      sheet.appendRow(rowValues);
    }

    // Automatic Free Email Confirmation & Official Bill via Gmail/Workspace
    var emailSent = false;
    if (data.sendEmail && data.email && data.emailHtml) {
      MailApp.sendEmail({
        to: data.email,
        subject: data.emailSubject || ('Bootcamp Confirmation (' + data.student_id + ') — Skip Not Ad Studios'),
        htmlBody: data.emailHtml,
        name: 'Skip Not Ad Studios Bootcamp'
      });
      emailSent = true;
    }

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, student_id: data.student_id, emailSent: emailSent }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
