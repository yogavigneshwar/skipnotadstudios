/**
 * Skip Not Ad Studios - Vercel Serverless Function: /api/bootcamp
 * Handles:
 *  - Live 20-seat availability & Queue detection
 *  - Step 1 Registration -> Student ID generation + Google Sheet & Supabase sync
 *  - Razorpay Order creation & HMAC signature verification
 *  - Post-booking Automatic Email (Resend / Apps Script) & WhatsApp Cloud API confirmation + Official Bill
 */

const crypto = require('crypto');

const CONFIG = {
  maxSeats: Number(process.env.BOOTCAMP_MAX_SEATS || 20),
  feeInr: Number(process.env.BOOTCAMP_FEE_INR || 1499),
  batchLabel: process.env.BOOTCAMP_BATCH_LABEL || 'Cohort 01 • Live Chennai Studio & Online Hybrid',
  batchDate: process.env.BOOTCAMP_DATE || 'Saturday, 19 December 2026',
  batchTime: process.env.BOOTCAMP_TIME || '10:00 AM – 04:00 PM IST',
  venue: process.env.BOOTCAMP_VENUE || 'Skip Not Ad Studios HQ, Chennai (Hybrid Access Included)',
  supabaseUrl: process.env.SUPABASE_URL || 'https://vdczaejdmdirogtzsbtc.supabase.co',
  supabaseKey:
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    'sb_publishable_R3sRpviUs267A28J1gQECg_vcXkg1V4',
  googleSheetWebhookUrl: process.env.GOOGLE_SHEET_WEBHOOK_URL || '',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  resendApiKey: process.env.RESEND_API_KEY || '',
  resendFromEmail: process.env.RESEND_FROM_EMAIL || 'Skip Not Ad Studios <onboarding@resend.dev>',
  whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  whatsappAdminPhone: process.env.WHATSAPP_ADMIN_PHONE || '916380404840'
};

// Warm-container fallback store in case snas_bootcamp SQL table isn't created yet
const MEMORY_STORE = {
  records: []
};

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function normalizeIndianPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return '91' + digits;
  if (digits.startsWith('0') && digits.length === 11) return '91' + digits.slice(1);
  return digits;
}

async function supabaseFetch(path, options = {}) {
  if (!CONFIG.supabaseUrl || !CONFIG.supabaseKey) return { ok: false, data: null };
  const url = `${CONFIG.supabaseUrl}/rest/v1/${path}`;
  const headers = {
    apikey: CONFIG.supabaseKey,
    Authorization: `Bearer ${CONFIG.supabaseKey}`,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  try {
    const resp = await fetch(url, { ...options, headers });
    const text = await resp.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      json = null;
    }
    return { ok: resp.ok, status: resp.status, data: json };
  } catch (err) {
    console.warn('Supabase REST error:', err.message);
    return { ok: false, data: null, error: err.message };
  }
}

async function getSeatStats() {
  let records = null;
  const res = await supabaseFetch('snas_bootcamp?select=id,student_id,status,seat_number,queue_position,created_at');
  if (res.ok && Array.isArray(res.data)) {
    records = res.data;
  } else {
    records = MEMORY_STORE.records;
  }

  const confirmedCount = records.filter(r => r.status === 'CONFIRMED').length;
  const waitlistCount = records.filter(r => r.status === 'WAITLISTED').length;
  const totalRegistrations = records.length;
  const remainingSeats = Math.max(0, CONFIG.maxSeats - confirmedCount);
  const isFull = confirmedCount >= CONFIG.maxSeats;

  return {
    confirmedCount,
    waitlistCount,
    totalRegistrations,
    maxSeats: CONFIG.maxSeats,
    remainingSeats,
    isFull,
    usingDatabase: Boolean(res.ok && Array.isArray(res.data))
  };
}

function generateStudentId(totalCount) {
  const num = String(totalCount + 1).padStart(3, '0');
  const suffix = Math.random().toString(36).substring(2, 4).toUpperCase();
  return `SNAS-BC-${num}${suffix}`;
}

function buildInvoiceHtml(record) {
  const isWaitlist = record.status === 'WAITLISTED';
  const badgeText = isWaitlist
    ? `PRIORITY QUEUE #${record.queue_position || 1}`
    : `CONFIRMED SEAT #${record.seat_number || 1} OF ${CONFIG.maxSeats}`;
  const scheduleText = isWaitlist
    ? 'Date and time will be sent to you soon.'
    : `${CONFIG.batchDate} • ${CONFIG.batchTime}`;

  return `
  <!DOCTYPE html>
  <html>
  <body style="margin:0;padding:24px;background:#07080b;font-family:Arial,Helvetica,sans-serif;color:#f8fafc;">
    <div style="max-width:620px;margin:0 auto;background:#121620;border:1px solid #262c3d;border-radius:14px;overflow:hidden;">
      <div style="background:#0d0f15;padding:24px 28px;border-bottom:2px solid #e50914;">
        <div style="font-size:12px;letter-spacing:2px;color:#e50914;font-weight:700;text-transform:uppercase;">Skip Not Ad Studios • Chennai</div>
        <h1 style="margin:8px 0 4px;font-size:22px;color:#ffffff;">Digital Marketing Bootcamp ${isWaitlist ? 'Waitlist Confirmation' : 'Booking Confirmation & Official Bill'}</h1>
        <p style="margin:0;font-size:13px;color:#94a3b8;">${CONFIG.batchLabel}</p>
      </div>

      <div style="padding:26px 28px;">
        <div style="display:inline-block;padding:6px 14px;border-radius:999px;background:${isWaitlist ? '#f59e0b22' : '#10b98122'};color:${isWaitlist ? '#fbbf24' : '#34d399'};font-size:12px;font-weight:700;border:1px solid ${isWaitlist ? '#f59e0b55' : '#10b98155'};">
          ${badgeText}
        </div>

        <table style="width:100%;border-collapse:collapse;margin-top:20px;font-size:14px;">
          <tr>
            <td style="padding:10px 0;color:#94a3b8;border-bottom:1px solid #1e2433;">Student ID</td>
            <td style="padding:10px 0;color:#ffffff;font-weight:700;text-align:right;border-bottom:1px solid #1e2433;font-family:monospace;">${record.student_id}</td>
          </tr>
          <tr>
            <td style="padding:10px 0;color:#94a3b8;border-bottom:1px solid #1e2433;">Student Name</td>
            <td style="padding:10px 0;color:#ffffff;font-weight:600;text-align:right;border-bottom:1px solid #1e2433;">${record.name}</td>
          </tr>
          <tr>
            <td style="padding:10px 0;color:#94a3b8;border-bottom:1px solid #1e2433;">Invoice / Ref No.</td>
            <td style="padding:10px 0;color:#ffffff;text-align:right;border-bottom:1px solid #1e2433;font-family:monospace;">${record.invoice_no}</td>
          </tr>
          <tr>
            <td style="padding:10px 0;color:#94a3b8;border-bottom:1px solid #1e2433;">Bootcamp Date &amp; Timing</td>
            <td style="padding:10px 0;color:${isWaitlist ? '#fbbf24' : '#ffffff'};font-weight:700;text-align:right;border-bottom:1px solid #1e2433;">${scheduleText}</td>
          </tr>
          <tr>
            <td style="padding:10px 0;color:#94a3b8;border-bottom:1px solid #1e2433;">Venue / Access</td>
            <td style="padding:10px 0;color:#ffffff;text-align:right;border-bottom:1px solid #1e2433;">${isWaitlist ? 'Will be shared upon seat allocation' : CONFIG.venue}</td>
          </tr>
          <tr>
            <td style="padding:10px 0;color:#94a3b8;border-bottom:1px solid #1e2433;">Payment Reference</td>
            <td style="padding:10px 0;color:#ffffff;text-align:right;border-bottom:1px solid #1e2433;font-family:monospace;">${record.payment_id || 'WAITLIST-QUEUE'}</td>
          </tr>
          <tr>
            <td style="padding:14px 0;color:#ffffff;font-weight:700;font-size:15px;">Total Amount Paid</td>
            <td style="padding:14px 0;color:#10b981;font-weight:700;font-size:18px;text-align:right;">INR ${Number(record.amount_inr || 0).toLocaleString('en-IN')}</td>
          </tr>
        </table>

        <div style="margin-top:22px;padding:14px 16px;background:#0d0f15;border-radius:8px;border:1px solid #262c3d;font-size:13px;color:#cbd5e1;line-height:1.5;">
          ${isWaitlist
            ? 'All 20 seats for the current batch are filled. You are placed in our Priority Queue. <strong>Your bootcamp date and time will be sent to you soon</strong> via Email &amp; WhatsApp.'
            : 'Please save your <strong>Student ID</strong> for studio check-in and live Q&amp;A materials. Need help? Reach us on WhatsApp at <strong>+91 6380404840</strong>.'}
        </div>
      </div>

      <div style="padding:16px 28px;background:#090b10;font-size:12px;color:#64748b;text-align:center;">
        Skip Not Ad Studios • Chennai, Tamil Nadu • https://skipnotadstudios.com/bootcamp
      </div>
    </div>
  </body>
  </html>`;
}

function buildWhatsappText(record) {
  const isWaitlist = record.status === 'WAITLISTED';
  const schedule = isWaitlist
    ? 'Date & time will be sent to you soon (Priority Queue)'
    : `${CONFIG.batchDate} | ${CONFIG.batchTime}`;

  return [
    `*SKIP NOT AD STUDIOS — BOOTCAMP ${isWaitlist ? 'QUEUE CONFIRMATION' : 'BOOKING & BILL'}*`,
    `--------------------------------`,
    `*Student ID:* ${record.student_id}`,
    `*Name:* ${record.name}`,
    `*Status:* ${isWaitlist ? `WAITLISTED (Queue #${record.queue_position})` : `CONFIRMED (Seat #${record.seat_number} of ${CONFIG.maxSeats})`}`,
    `*Bootcamp Schedule:* ${schedule}`,
    `*Invoice No:* ${record.invoice_no}`,
    `*Amount Paid:* Rs. ${Number(record.amount_inr || 0).toLocaleString('en-IN')}`,
    `*Payment Ref:* ${record.payment_id || 'Queue Reservation (Free)'}`,
    `--------------------------------`,
    isWaitlist
      ? `All 20 seats are filled for the current cohort. Date and time for your seat/next batch will be sent to you soon!`
      : `Show this Student ID at check-in. Venue/Joining link details will be shared 24h prior. Support: +91 6380404840`
  ].join('\n');
}

async function syncToGoogleSheet(webhookUrl, payload) {
  const targetUrl = (webhookUrl || CONFIG.googleSheetWebhookUrl || '').trim();
  if (!targetUrl) return { synced: false, reason: 'no_webhook_url' };
  try {
    const resp = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return { synced: resp.ok, status: resp.status };
  } catch (err) {
    console.warn('Google Sheet sync error:', err.message);
    return { synced: false, reason: err.message };
  }
}

async function sendEmailViaResend(record, htmlBody) {
  if (!CONFIG.resendApiKey || !record.email) {
    return { sent: false, channel: 'none' };
  }
  const isWaitlist = record.status === 'WAITLISTED';
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${CONFIG.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: CONFIG.resendFromEmail,
        to: [record.email],
        subject: isWaitlist
          ? `Waitlist Confirmed (${record.student_id}) — Skip Not Ad Studios Bootcamp`
          : `Seat Confirmed & Bill (${record.student_id}) — Skip Not Ad Studios Bootcamp`,
        html: htmlBody
      })
    });
    return { sent: resp.ok, channel: 'resend', status: resp.status };
  } catch (err) {
    console.warn('Resend email error:', err.message);
    return { sent: false, channel: 'resend', error: err.message };
  }
}

async function sendWhatsappCloudMessage(phoneDigits, messageText) {
  if (!CONFIG.whatsappAccessToken || !CONFIG.whatsappPhoneNumberId || !phoneDigits) {
    return { sent: false, channel: 'none' };
  }
  try {
    const resp = await fetch(
      `https://graph.facebook.com/v19.0/${CONFIG.whatsappPhoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CONFIG.whatsappAccessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phoneDigits,
          type: 'text',
          text: { body: messageText }
        })
      }
    );
    return { sent: resp.ok, channel: 'whatsapp_cloud_api', status: resp.status };
  } catch (err) {
    console.warn('WhatsApp API error:', err.message);
    return { sent: false, channel: 'whatsapp_cloud_api', error: err.message };
  }
}

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'GET') {
    const queryAction = req.query?.action || 'stats';

    if (queryAction === 'lookup') {
      const q = String(req.query?.query || '').trim().toLowerCase();
      if (!q) return res.status(400).json({ error: 'Search query required.' });

      let match = null;
      const resDb = await supabaseFetch('snas_bootcamp?select=*&order=created_at.desc');
      const pool = (resDb.ok && Array.isArray(resDb.data)) ? resDb.data : MEMORY_STORE.records;

      match = pool.find(
        r =>
          String(r.student_id || '').toLowerCase() === q ||
          String(r.email || '').toLowerCase() === q ||
          String(r.phone || '').replace(/\D/g, '').endsWith(q.replace(/\D/g, '') || '__nomatch__')
      );

      if (!match) return res.status(404).json({ success: false, error: 'Registration not found.' });
      return res.status(200).json({
        success: true,
        booking: match,
        whatsappText: buildWhatsappText(match),
        whatsappLink: `https://wa.me/${CONFIG.whatsappAdminPhone}?text=${encodeURIComponent(buildWhatsappText(match))}`
      });
    }

    const stats = await getSeatStats();
    return res.status(200).json({
      success: true,
      ...stats,
      batchLabel: CONFIG.batchLabel,
      batchDate: CONFIG.batchDate,
      batchTime: CONFIG.batchTime,
      venue: CONFIG.venue,
      feeInr: CONFIG.feeInr,
      integrations: {
        razorpay: Boolean(CONFIG.razorpayKeyId && CONFIG.razorpayKeySecret),
        googleSheet: Boolean(CONFIG.googleSheetWebhookUrl),
        email: Boolean(CONFIG.resendApiKey),
        whatsapp: Boolean(CONFIG.whatsappAccessToken && CONFIG.whatsappPhoneNumberId)
      }
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const action = body.action || '';

  // -----------------------------------------------------------------------
  // ACTION 1: Register Step 1 (Form + Google Sheet sync + Student ID)
  // -----------------------------------------------------------------------
  if (action === 'register_step1') {
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim();
    const phone = String(body.phone || '').trim();

    if (!name || !email || !phone) {
      return res.status(400).json({ error: 'Name, email, and WhatsApp number are required.' });
    }

    const stats = await getSeatStats();
    const studentId = generateStudentId(stats.totalRegistrations);
    const isWaitlist = stats.isFull;
    const status = isWaitlist ? 'WAITLISTED' : 'PENDING_PAYMENT';
    const queuePosition = isWaitlist ? stats.waitlistCount + 1 : null;

    const record = {
      id: `BC-${Date.now()}`,
      student_id: studentId,
      name,
      email,
      phone: normalizeIndianPhone(phone),
      city: String(body.city || '').trim(),
      role: String(body.role || '').trim(),
      organization: String(body.organization || '').trim(),
      goal: String(body.goal || '').trim(),
      status,
      seat_number: null,
      queue_position: queuePosition,
      batch_label: CONFIG.batchLabel,
      batch_datetime: isWaitlist
        ? 'Date and time will be sent to you soon'
        : `${CONFIG.batchDate} • ${CONFIG.batchTime}`,
      amount_inr: 0,
      invoice_no: null,
      payment_id: null,
      order_id: null,
      payment_method: null,
      utm_source: String(body.utmSource || 'direct').trim(),
      utm_medium: String(body.utmMedium || '').trim(),
      utm_campaign: String(body.utmCampaign || '').trim(),
      utm_content: String(body.utmContent || '').trim(),
      fbclid: String(body.fbclid || '').trim(),
      sheet_synced: false,
      email_sent: false,
      whatsapp_sent: false
    };

    const sheetResult = await syncToGoogleSheet(body.sheetWebhookUrl, {
      stage: 'STEP1_REGISTERED',
      sendEmail: false,
      ...record
    });
    record.sheet_synced = Boolean(sheetResult.synced);

    const dbRes = await supabaseFetch('snas_bootcamp', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(record)
    });
    if (!dbRes.ok) {
      MEMORY_STORE.records.push(record);
    }

    return res.status(200).json({
      success: true,
      studentId,
      status,
      isFull: stats.isFull,
      isWaitlist,
      queuePosition,
      confirmedCount: stats.confirmedCount,
      remainingSeats: stats.remainingSeats,
      maxSeats: CONFIG.maxSeats,
      batchLabel: CONFIG.batchLabel,
      batchDate: CONFIG.batchDate,
      batchTime: CONFIG.batchTime,
      feeInr: CONFIG.feeInr,
      sheetSynced: record.sheet_synced
    });
  }

  // -----------------------------------------------------------------------
  // ACTION 2: Create Razorpay Order (if live/test Razorpay keys configured)
  // -----------------------------------------------------------------------
  if (action === 'create_order') {
    const studentId = String(body.studentId || '').trim();
    if (!studentId) return res.status(400).json({ error: 'studentId is required.' });

    const amountPaise = CONFIG.feeInr * 100;

    if (!CONFIG.razorpayKeyId || !CONFIG.razorpayKeySecret) {
      return res.status(200).json({
        success: true,
        mode: 'sandbox',
        amount: amountPaise,
        currency: 'INR',
        studentId
      });
    }

    try {
      const auth = Buffer.from(`${CONFIG.razorpayKeyId}:${CONFIG.razorpayKeySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: studentId,
          notes: {
            student_id: studentId,
            program: 'Skip Not Ad Studios Digital Marketing Bootcamp'
          }
        })
      });

      const order = await rzpRes.json();
      if (!rzpRes.ok) {
        return res.status(502).json({ error: order.error?.description || 'Failed to create Razorpay order' });
      }

      return res.status(200).json({
        success: true,
        mode: 'razorpay',
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: CONFIG.razorpayKeyId,
        studentId
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Payment gateway order error' });
    }
  }

  // -----------------------------------------------------------------------
  // ACTION 3: Confirm Booking / Waitlist + Generate Bill + Email & WhatsApp
  // -----------------------------------------------------------------------
  if (action === 'confirm_booking') {
    const applicant = body.applicant || {};
    const studentId = String(body.studentId || applicant.studentId || '').trim();
    if (!studentId || !applicant.name || !applicant.email || !applicant.phone) {
      return res.status(400).json({ error: 'Incomplete booking confirmation payload.' });
    }

    // Verify Razorpay signature if live gateway was used
    if (body.razorpay_payment_id && body.razorpay_order_id && body.razorpay_signature && CONFIG.razorpayKeySecret) {
      const expectedSig = crypto
        .createHmac('sha256', CONFIG.razorpayKeySecret)
        .update(`${body.razorpay_order_id}|${body.razorpay_payment_id}`)
        .digest('hex');

      if (expectedSig !== body.razorpay_signature) {
        return res.status(400).json({ error: 'Payment signature verification failed.' });
      }
    }

    const stats = await getSeatStats();
    const forceWaitlist = Boolean(body.isWaitlist) || stats.isFull;
    const status = forceWaitlist ? 'WAITLISTED' : 'CONFIRMED';
    const seatNumber = forceWaitlist ? null : stats.confirmedCount + 1;
    const queuePosition = forceWaitlist ? stats.waitlistCount + 1 : null;
    const amountPaid = forceWaitlist ? 0 : CONFIG.feeInr;
    const invoiceNo = `${forceWaitlist ? 'WQ' : 'INV'}-${studentId}`;
    const paymentId = forceWaitlist
      ? 'WAITLIST-QUEUE'
      : body.razorpay_payment_id || body.paymentId || `SNAS-TXN-${Date.now().toString().slice(-6)}`;

    const confirmedRecord = {
      id: `BC-${Date.now()}`,
      student_id: studentId,
      name: String(applicant.name).trim(),
      email: String(applicant.email).trim(),
      phone: normalizeIndianPhone(applicant.phone),
      city: String(applicant.city || '').trim(),
      role: String(applicant.role || '').trim(),
      organization: String(applicant.organization || '').trim(),
      goal: String(applicant.goal || '').trim(),
      status,
      seat_number: seatNumber,
      queue_position: queuePosition,
      batch_label: CONFIG.batchLabel,
      batch_datetime: forceWaitlist
        ? 'Date and time will be sent to you soon'
        : `${CONFIG.batchDate} • ${CONFIG.batchTime}`,
      amount_inr: amountPaid,
      invoice_no: invoiceNo,
      payment_id: paymentId,
      order_id: body.razorpay_order_id || body.orderId || null,
      payment_method: forceWaitlist ? 'Priority Queue' : body.paymentMethod || 'Online Checkout',
      utm_source: String(applicant.utmSource || 'direct').trim(),
      utm_medium: String(applicant.utmMedium || '').trim(),
      utm_campaign: String(applicant.utmCampaign || '').trim(),
      utm_content: String(applicant.utmContent || '').trim(),
      fbclid: String(applicant.fbclid || '').trim(),
      updated_at: new Date().toISOString()
    };

    const invoiceHtml = buildInvoiceHtml(confirmedRecord);
    const whatsappText = buildWhatsappText(confirmedRecord);

    const [emailResult, waStudentResult, waAdminResult] = await Promise.all([
      sendEmailViaResend(confirmedRecord, invoiceHtml),
      sendWhatsappCloudMessage(confirmedRecord.phone, whatsappText),
      sendWhatsappCloudMessage(CONFIG.whatsappAdminPhone, whatsappText)
    ]);

    // Sync final status + tell Google Apps Script to also dispatch confirmation email if Resend isn't configured
    const sheetResult = await syncToGoogleSheet(body.sheetWebhookUrl, {
      stage: forceWaitlist ? 'STEP2_WAITLISTED' : 'STEP2_PAID_CONFIRMED',
      sendEmail: !emailResult.sent,
      emailSubject: forceWaitlist
        ? `Waitlist Confirmed (${studentId}) — Skip Not Ad Studios Bootcamp`
        : `Seat Confirmed & Bill (${studentId}) — Skip Not Ad Studios Bootcamp`,
      emailHtml: invoiceHtml,
      ...confirmedRecord
    });

    confirmedRecord.sheet_synced = Boolean(sheetResult.synced);
    confirmedRecord.email_sent = Boolean(emailResult.sent || sheetResult.synced);
    confirmedRecord.whatsapp_sent = Boolean(waStudentResult.sent);

    // Upsert into Supabase by student_id
    const updateRes = await supabaseFetch(`snas_bootcamp?student_id=eq.${encodeURIComponent(studentId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(confirmedRecord)
    });

    if (!updateRes.ok) {
      const idx = MEMORY_STORE.records.findIndex(r => r.student_id === studentId);
      if (idx !== -1) MEMORY_STORE.records[idx] = confirmedRecord;
      else MEMORY_STORE.records.push(confirmedRecord);
    }

    const updatedStats = await getSeatStats();

    return res.status(200).json({
      success: true,
      booking: confirmedRecord,
      whatsappText,
      whatsappLink: `https://wa.me/${CONFIG.whatsappAdminPhone}?text=${encodeURIComponent(whatsappText)}`,
      studentWhatsappLink: `https://wa.me/${confirmedRecord.phone}?text=${encodeURIComponent(whatsappText)}`,
      notifications: {
        emailSent: confirmedRecord.email_sent,
        emailChannel: emailResult.sent ? 'resend' : sheetResult.synced ? 'google_apps_script' : 'client_fallback',
        whatsappAutoSent: Boolean(waStudentResult.sent),
        whatsappAdminAlerted: Boolean(waAdminResult.sent),
        sheetSynced: confirmedRecord.sheet_synced
      },
      stats: updatedStats
    });
  }

  return res.status(400).json({ error: 'Unknown action.' });
};
