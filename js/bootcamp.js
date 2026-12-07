/**
 * Skip Not Ad Studios — Digital Marketing Bootcamp Engine
 * Handles:
 *  - Meta Ad UTM & Pixel Attribution
 *  - Real-time 20-Seat Monitor + Automatic Priority Queue Overflow
 *  - Step 1: Student Registration + Google Sheet Sync + Student ID Generation
 *  - Step 2: Booking & Razorpay Payment Gateway (with Sandbox fallback until keys are added)
 *  - Step 3: Confirmation Pass, Printable Tax Bill, Email & WhatsApp Dispatch
 */

const BOOTCAMP_CONFIG = {
  maxSeats: 20,
  feeInr: 1499,
  batchLabel: 'Cohort 01 • Live Chennai Studio & Online Hybrid',
  batchDate: 'Saturday, 19 December 2026',
  batchTime: '10:00 AM – 04:00 PM IST',
  venue: 'Skip Not Ad Studios HQ, Chennai (Hybrid Access Included)',
  whatsappAdminPhone: '916380404840',

  // Optional direct frontend overrides (or set via Vercel Environment Variables)
  metaPixelId: '', // e.g. '123456789012345'
  googleSheetWebhookUrl: '', // Paste Apps Script Web App URL here or in Vercel env GOOGLE_SHEET_WEBHOOK_URL
  razorpayKeyId: '', // Optional fallback if not set in Vercel env RAZORPAY_KEY_ID

  // Supabase Fallback (same project as main portal)
  supabaseUrl: 'https://vdczaejdmdirogtzsbtc.supabase.co',
  supabaseKey: 'sb_publishable_R3sRpviUs267A28J1gQECg_vcXkg1V4',
  localStorageKey: 'SNAS_BOOTCAMP_RECORDS_V1'
};

class BootcampEngine {
  constructor() {
    this.stats = {
      confirmedCount: 0,
      waitlistCount: 0,
      totalRegistrations: 0,
      maxSeats: BOOTCAMP_CONFIG.maxSeats,
      remainingSeats: BOOTCAMP_CONFIG.maxSeats,
      isFull: false
    };
    this.attribution = this.captureMetaAttribution();
    this.currentApplicant = null;
    this.currentStudentId = null;
    this.currentIsWaitlist = false;
    this.currentQueuePos = null;
    this.supabaseClient = null;
    this.integrations = { razorpay: false, googleSheet: false, email: false, whatsapp: false };

    this.initMetaPixel();
    this.initSupabase();
    this.bindEvents();
    this.refreshStats();
    this.restoreActiveSession();
  }

  initSupabase() {
    if (window.supabase && BOOTCAMP_CONFIG.supabaseUrl && BOOTCAMP_CONFIG.supabaseKey) {
      try {
        this.supabaseClient = window.supabase.createClient(
          BOOTCAMP_CONFIG.supabaseUrl,
          BOOTCAMP_CONFIG.supabaseKey
        );
      } catch (e) {
        console.warn('Supabase client init skipped:', e);
      }
    }
  }

  captureMetaAttribution() {
    const params = new URLSearchParams(window.location.search);
    const data = {
      utmSource: params.get('utm_source') || 'direct',
      utmMedium: params.get('utm_medium') || '',
      utmCampaign: params.get('utm_campaign') || '',
      utmContent: params.get('utm_content') || '',
      fbclid: params.get('fbclid') || ''
    };
    const tagEl = document.getElementById('form-utm-tag');
    if (tagEl) {
      if (data.utmCampaign) {
        tagEl.textContent = `Meta Ad: ${data.utmCampaign}`;
      } else if (data.utmSource !== 'direct') {
        tagEl.textContent = `Source: ${data.utmSource}`;
      } else if (data.fbclid) {
        tagEl.textContent = 'Source: Meta Ad Click';
      } else {
        tagEl.textContent = 'Source: Direct';
      }
    }
    return data;
  }

  initMetaPixel() {
    if (!BOOTCAMP_CONFIG.metaPixelId) return;
    !(function (f, b, e, v, n, t, s) {
      if (f.fbq) return;
      n = f.fbq = function () {
        n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
      };
      if (!f._fbq) f._fbq = n;
      n.push = n;
      n.loaded = !0;
      n.version = '2.0';
      n.queue = [];
      t = b.createElement(e);
      t.async = !0;
      t.src = v;
      s = b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t, s);
    })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', BOOTCAMP_CONFIG.metaPixelId);
    window.fbq('track', 'PageView');
  }

  trackPixel(eventName, payload = {}) {
    if (typeof window.fbq === 'function' && BOOTCAMP_CONFIG.metaPixelId) {
      window.fbq('track', eventName, payload);
    }
  }

  getLocalRecords() {
    try {
      const raw = localStorage.getItem(BOOTCAMP_CONFIG.localStorageKey);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  saveLocalRecord(record) {
    const list = this.getLocalRecords();
    const idx = list.findIndex(r => r.student_id === record.student_id);
    if (idx !== -1) list[idx] = record;
    else list.push(record);
    localStorage.setItem(BOOTCAMP_CONFIG.localStorageKey, JSON.stringify(list));
  }

  showError(msg) {
    const box = document.getElementById('bc-error-banner');
    if (!box) return;
    if (!msg) {
      box.style.display = 'none';
      box.textContent = '';
      return;
    }
    box.textContent = msg;
    box.style.display = 'block';
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async refreshStats() {
    let loaded = false;
    try {
      const resp = await fetch('/api/bootcamp?action=stats');
      if (resp.ok) {
        const data = await resp.json();
        if (data.success) {
          this.stats = {
            confirmedCount: data.confirmedCount,
            waitlistCount: data.waitlistCount,
            totalRegistrations: data.totalRegistrations,
            maxSeats: data.maxSeats,
            remainingSeats: data.remainingSeats,
            isFull: data.isFull
          };
          BOOTCAMP_CONFIG.batchDate = data.batchDate || BOOTCAMP_CONFIG.batchDate;
          BOOTCAMP_CONFIG.batchTime = data.batchTime || BOOTCAMP_CONFIG.batchTime;
          BOOTCAMP_CONFIG.batchLabel = data.batchLabel || BOOTCAMP_CONFIG.batchLabel;
          BOOTCAMP_CONFIG.venue = data.venue || BOOTCAMP_CONFIG.venue;
          BOOTCAMP_CONFIG.feeInr = data.feeInr || BOOTCAMP_CONFIG.feeInr;
          this.integrations = data.integrations || this.integrations;
          loaded = true;
        }
      }
    } catch (_) {
      // Local static server fallback
    }

    if (!loaded) {
      let records = this.getLocalRecords();
      if (this.supabaseClient) {
        try {
          const { data, error } = await this.supabaseClient.from('snas_bootcamp').select('status');
          if (!error && Array.isArray(data)) records = data;
        } catch (_) {}
      }
      const confirmed = records.filter(r => r.status === 'CONFIRMED').length;
      const waitlist = records.filter(r => r.status === 'WAITLISTED').length;
      this.stats = {
        confirmedCount: confirmed,
        waitlistCount: waitlist,
        totalRegistrations: records.length,
        maxSeats: BOOTCAMP_CONFIG.maxSeats,
        remainingSeats: Math.max(0, BOOTCAMP_CONFIG.maxSeats - confirmed),
        isFull: confirmed >= BOOTCAMP_CONFIG.maxSeats
      };
    }

    this.renderSeatUI();
  }

  renderSeatUI() {
    const { confirmedCount, maxSeats, remainingSeats, isFull, waitlistCount } = this.stats;
    const pct = Math.min(100, Math.round((confirmedCount / maxSeats) * 100));

    const badge = document.getElementById('hero-seat-badge');
    const bigCount = document.getElementById('hero-seats-remaining');
    const subtext = document.getElementById('hero-seat-subtext');
    const progress = document.getElementById('hero-seat-progress');
    const heroDate = document.getElementById('hero-batch-date');
    const heroTime = document.getElementById('hero-batch-time');
    const heroVenue = document.getElementById('hero-batch-venue');
    const heroFee = document.getElementById('hero-fee-display');
    const formSeatText = document.getElementById('form-seat-status-text');
    const navCta = document.getElementById('nav-cta-btn');
    const heroCta = document.getElementById('hero-register-cta');
    const cardCta = document.getElementById('card-register-cta');

    if (progress) progress.style.width = `${pct}%`;
    if (heroVenue) heroVenue.textContent = BOOTCAMP_CONFIG.venue;
    if (heroFee) heroFee.textContent = `₹${BOOTCAMP_CONFIG.feeInr.toLocaleString('en-IN')}`;

    if (isFull) {
      if (badge) {
        badge.classList.add('waitlist');
        badge.innerHTML = `<span class="badge-dot" style="background: currentColor;"></span> Batch Full • Queue Mode`;
      }
      if (bigCount) bigCount.textContent = `0 / ${maxSeats} Left`;
      if (subtext) subtext.textContent = `20/20 seats filled • ${waitlistCount} in Priority Queue`;
      if (heroDate) {
        heroDate.textContent = 'Date & time will be sent to you soon';
        heroDate.classList.add('waitlist-text');
      }
      if (heroTime) {
        heroTime.textContent = 'Priority Queue Notification';
        heroTime.classList.add('waitlist-text');
      }
      if (formSeatText) {
        formSeatText.innerHTML = `<span style="color: #f59e0b; font-weight: 700;">Batch 01 Full (20/20)</span> — You will be placed in Priority Queue (Date & time sent soon).`;
      }
      if (navCta) navCta.textContent = 'Join Priority Queue';
      if (heroCta) heroCta.textContent = 'Join Priority Queue (20/20 Filled)';
      if (cardCta) cardCta.textContent = 'Register & Enter Priority Queue';
    } else {
      if (badge) {
        badge.classList.remove('waitlist');
        badge.innerHTML = `<span class="badge-dot" style="background: currentColor;"></span> Batch 01 Open`;
      }
      if (bigCount) bigCount.textContent = `${remainingSeats} / ${maxSeats} Left`;
      if (subtext) subtext.textContent = `${confirmedCount} confirmed • ${remainingSeats} seats remaining`;
      if (heroDate) {
        heroDate.textContent = BOOTCAMP_CONFIG.batchDate;
        heroDate.classList.remove('waitlist-text');
      }
      if (heroTime) {
        heroTime.textContent = BOOTCAMP_CONFIG.batchTime;
        heroTime.classList.remove('waitlist-text');
      }
      if (formSeatText) {
        formSeatText.innerHTML = `<span style="color: #10b981; font-weight: 700;">${remainingSeats} of ${maxSeats} Seats Remaining</span> — Complete Step 1 to proceed to booking.`;
      }
      if (navCta) navCta.textContent = 'Register Now';
      if (heroCta) {
        heroCta.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"></path><path d="M12 5l7 7-7 7"></path></svg> Apply for Seat (${remainingSeats} Left)`;
      }
      if (cardCta) cardCta.textContent = 'Start Registration & Claim Student ID';
    }
  }

  setStep(stepNumber) {
    [1, 2, 3].forEach(n => {
      const view = document.getElementById(`bc-step-${n}-view`);
      const pill = document.getElementById(`stepper-${n}`);
      if (view) view.style.display = n === stepNumber ? 'block' : 'none';
      if (pill) {
        pill.classList.remove('active', 'completed');
        if (n < stepNumber) pill.classList.add('completed');
        if (n === stepNumber) pill.classList.add('active');
      }
    });
  }

  bindEvents() {
    const step1Form = document.getElementById('bc-step1-form');
    if (step1Form) {
      step1Form.addEventListener('submit', e => {
        e.preventDefault();
        this.handleStep1Submit();
      });
    }

    const backBtn = document.getElementById('btn-back-step1');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        this.showError('');
        this.setStep(1);
      });
    }

    const payBtn = document.getElementById('btn-pay-now');
    if (payBtn) {
      payBtn.addEventListener('click', () => this.handlePaymentGateway());
    }

    const waitlistBtn = document.getElementById('btn-confirm-waitlist');
    if (waitlistBtn) {
      waitlistBtn.addEventListener('click', () => this.finalizeBooking({ isWaitlist: true }));
    }

    const newRegBtn = document.getElementById('btn-new-registration');
    if (newRegBtn) {
      newRegBtn.addEventListener('click', () => {
        sessionStorage.removeItem('SNAS_ACTIVE_BOOTCAMP_BOOKING');
        this.currentApplicant = null;
        this.currentStudentId = null;
        document.getElementById('bc-step1-form')?.reset();
        this.showError('');
        this.setStep(1);
        this.refreshStats();
      });
    }

    // Lookup Modal Controls
    const openLookup = document.getElementById('btn-open-lookup');
    const closeLookup = document.getElementById('btn-close-lookup');
    const lookupModal = document.getElementById('bc-lookup-modal');
    const lookupForm = document.getElementById('bc-lookup-form');

    if (openLookup && lookupModal) {
      openLookup.addEventListener('click', () => lookupModal.classList.add('open'));
    }
    if (closeLookup && lookupModal) {
      closeLookup.addEventListener('click', () => lookupModal.classList.remove('open'));
    }
    if (lookupModal) {
      lookupModal.addEventListener('click', e => {
        if (e.target === lookupModal) lookupModal.classList.remove('open');
      });
    }
    if (lookupForm) {
      lookupForm.addEventListener('submit', e => {
        e.preventDefault();
        this.handleLookup();
      });
    }
  }

  async handleStep1Submit() {
    this.showError('');
    const submitBtn = document.getElementById('btn-step1-submit');
    const name = document.getElementById('bc-name').value.trim();
    const email = document.getElementById('bc-email').value.trim();
    const phone = document.getElementById('bc-phone').value.trim();
    const city = document.getElementById('bc-city').value.trim();
    const role = document.getElementById('bc-role').value;
    const organization = document.getElementById('bc-org').value.trim();
    const goal = document.getElementById('bc-goal').value.trim();

    if (!name || !email || !phone) {
      this.showError('Please fill your Full Name, Email Address, and WhatsApp Number.');
      return;
    }

    const phoneDigits = phone.replace(/\D/g, '');
    if (phoneDigits.length < 10) {
      this.showError('Please enter a valid 10-digit WhatsApp mobile number.');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Syncing Sheet & Generating Student ID...';
    }

    const applicant = {
      name,
      email,
      phone,
      city,
      role,
      organization,
      goal,
      ...this.attribution
    };

    let result = null;
    try {
      const resp = await fetch('/api/bootcamp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register_step1',
          sheetWebhookUrl: BOOTCAMP_CONFIG.googleSheetWebhookUrl,
          ...applicant
        })
      });
      if (resp.ok) {
        result = await resp.json();
      }
    } catch (_) {
      // Local static server fallback
    }

    if (!result || !result.success) {
      await this.refreshStats();
      const seq = String(this.stats.totalRegistrations + 1).padStart(3, '0');
      const suffix = Math.random().toString(36).substring(2, 4).toUpperCase();
      const studentId = `SNAS-BC-${seq}${suffix}`;
      const isFull = this.stats.isFull;
      const queuePosition = isFull ? this.stats.waitlistCount + 1 : null;

      const localRec = {
        id: `BC-${Date.now()}`,
        student_id: studentId,
        name,
        email,
        phone: phoneDigits.length === 10 ? `91${phoneDigits}` : phoneDigits,
        city,
        role,
        organization,
        goal,
        status: isFull ? 'WAITLISTED' : 'PENDING_PAYMENT',
        queue_position: queuePosition,
        batch_label: BOOTCAMP_CONFIG.batchLabel,
        batch_datetime: isFull
          ? 'Date and time will be sent to you soon'
          : `${BOOTCAMP_CONFIG.batchDate} • ${BOOTCAMP_CONFIG.batchTime}`,
        utm_source: this.attribution.utmSource,
        utm_campaign: this.attribution.utmCampaign,
        fbclid: this.attribution.fbclid
      };

      if (BOOTCAMP_CONFIG.googleSheetWebhookUrl) {
        fetch(BOOTCAMP_CONFIG.googleSheetWebhookUrl, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stage: 'STEP1_REGISTERED', ...localRec })
        }).catch(() => {});
      }

      if (this.supabaseClient) {
        this.supabaseClient.from('snas_bootcamp').insert(localRec).then(() => {}).catch(() => {});
      }
      this.saveLocalRecord(localRec);

      result = {
        success: true,
        studentId,
        isFull,
        isWaitlist: isFull,
        queuePosition
      };
    }

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `Submit &amp; Proceed to Booking Page <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"></path><path d="M12 5l7 7-7 7"></path></svg>`;
    }

    this.currentApplicant = applicant;
    this.currentStudentId = result.studentId;
    this.currentIsWaitlist = Boolean(result.isFull || result.isWaitlist);
    this.currentQueuePos = result.queuePosition;

    this.trackPixel('Lead', { content_name: 'Digital Marketing Bootcamp', value: BOOTCAMP_CONFIG.feeInr, currency: 'INR' });
    this.renderStep2BookingPage();
    this.setStep(2);
    document.getElementById('register')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  renderStep2BookingPage() {
    const a = this.currentApplicant;
    const isWaitlist = this.currentIsWaitlist;

    document.getElementById('booking-student-id').textContent = this.currentStudentId;
    document.getElementById('booking-name').textContent = a.name;
    document.getElementById('booking-email').textContent = a.email;
    document.getElementById('booking-phone').textContent = a.phone;

    const waitlistAlert = document.getElementById('booking-waitlist-alert');
    const activeBreakdown = document.getElementById('payment-active-breakdown');
    const waitlistPanel = document.getElementById('payment-waitlist-panel');
    const payPill = document.getElementById('payment-seat-pill');
    const heading = document.getElementById('payment-card-heading');
    const stepper2Title = document.getElementById('stepper-2-title');

    if (isWaitlist) {
      waitlistAlert.style.display = 'block';
      document.getElementById('booking-queue-pos').textContent = `Queue #${this.currentQueuePos || 1}`;
      document.getElementById('booking-date').textContent = 'Date & time will be sent soon';
      document.getElementById('booking-time').textContent = 'Priority Queue Notification';
      activeBreakdown.style.display = 'none';
      waitlistPanel.style.display = 'block';
      payPill.classList.add('waitlist');
      payPill.innerHTML = `<span class="badge-dot" style="background: currentColor;"></span> Queue #${this.currentQueuePos || 1}`;
      heading.textContent = 'Priority Queue Reservation';
      if (stepper2Title) stepper2Title.textContent = 'Queue Confirmation';
    } else {
      waitlistAlert.style.display = 'none';
      document.getElementById('booking-date').textContent = BOOTCAMP_CONFIG.batchDate;
      document.getElementById('booking-time').textContent = BOOTCAMP_CONFIG.batchTime;
      document.getElementById('pay-base-fee').textContent = `₹${BOOTCAMP_CONFIG.feeInr.toLocaleString('en-IN')}`;
      document.getElementById('pay-total-fee').textContent = `₹${BOOTCAMP_CONFIG.feeInr.toLocaleString('en-IN')}`;
      activeBreakdown.style.display = 'block';
      waitlistPanel.style.display = 'none';
      payPill.classList.remove('waitlist');
      payPill.innerHTML = `<span class="badge-dot" style="background: currentColor;"></span> Seat Available`;
      heading.textContent = 'Complete Seat Booking';
      if (stepper2Title) stepper2Title.textContent = 'Booking & Payment';

      const noteEl = document.getElementById('gateway-mode-note');
      if (noteEl && !this.integrations.razorpay && !BOOTCAMP_CONFIG.razorpayKeyId) {
        noteEl.textContent = 'Gateway Sandbox Mode Active (plug Razorpay Keys in Vercel env / config for live UPI & Card collection).';
      }
    }
  }

  async handlePaymentGateway() {
    this.showError('');
    this.trackPixel('InitiateCheckout', {
      value: BOOTCAMP_CONFIG.feeInr,
      currency: 'INR',
      content_name: 'Bootcamp Seat'
    });

    const payBtn = document.getElementById('btn-pay-now');
    if (payBtn) {
      payBtn.disabled = true;
      payBtn.textContent = 'Initializing Secure Checkout...';
    }

    let orderData = null;
    try {
      const resp = await fetch('/api/bootcamp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_order',
          studentId: this.currentStudentId
        })
      });
      if (resp.ok) orderData = await resp.json();
    } catch (_) {}

    const activeRazorpayKey = orderData?.keyId || BOOTCAMP_CONFIG.razorpayKeyId;

    if (activeRazorpayKey && window.Razorpay) {
      const options = {
        key: activeRazorpayKey,
        amount: orderData?.amount || BOOTCAMP_CONFIG.feeInr * 100,
        currency: orderData?.currency || 'INR',
        name: 'Skip Not Ad Studios',
        description: `Digital Marketing Bootcamp (${this.currentStudentId})`,
        image: 'assets/logo.jpg?v=2',
        order_id: orderData?.orderId || undefined,
        prefill: {
          name: this.currentApplicant.name,
          email: this.currentApplicant.email,
          contact: this.currentApplicant.phone
        },
        notes: {
          student_id: this.currentStudentId
        },
        theme: {
          color: '#e50914'
        },
        handler: response => {
          this.finalizeBooking({
            isWaitlist: false,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_order_id: response.razorpay_order_id,
            razorpay_signature: response.razorpay_signature,
            paymentMethod: 'Razorpay Online'
          });
        },
        modal: {
          ondismiss: () => {
            if (payBtn) {
              payBtn.disabled = false;
              payBtn.textContent = 'Pay & Confirm Seat Now';
            }
          }
        }
      };

      const rzp = new window.Razorpay(options);
      rzp.open();
      return;
    }

    // Sandbox Mode until live Razorpay keys are configured
    await this.finalizeBooking({
      isWaitlist: false,
      paymentId: `SNAS-TEST-${Date.now().toString().slice(-6)}`,
      paymentMethod: 'Sandbox Checkout (Gateway Ready)'
    });
  }

  async finalizeBooking(paymentMeta = {}) {
    this.showError('');
    const btn = paymentMeta.isWaitlist
      ? document.getElementById('btn-confirm-waitlist')
      : document.getElementById('btn-pay-now');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Confirming Seat & Generating Official Bill...';
    }

    let apiResult = null;
    try {
      const resp = await fetch('/api/bootcamp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm_booking',
          studentId: this.currentStudentId,
          applicant: this.currentApplicant,
          sheetWebhookUrl: BOOTCAMP_CONFIG.googleSheetWebhookUrl,
          ...paymentMeta
        })
      });
      if (resp.ok) apiResult = await resp.json();
    } catch (_) {}

    if (!apiResult || !apiResult.success) {
      await this.refreshStats();
      const isWaitlist = Boolean(paymentMeta.isWaitlist) || this.stats.isFull;
      const status = isWaitlist ? 'WAITLISTED' : 'CONFIRMED';
      const seatNumber = isWaitlist ? null : this.stats.confirmedCount + 1;
      const queuePos = isWaitlist ? this.stats.waitlistCount + 1 : null;
      const amountInr = isWaitlist ? 0 : BOOTCAMP_CONFIG.feeInr;
      const invoiceNo = `${isWaitlist ? 'WQ' : 'INV'}-${this.currentStudentId}`;
      const paymentId = isWaitlist
        ? 'WAITLIST-QUEUE'
        : paymentMeta.paymentId || `SNAS-TXN-${Date.now().toString().slice(-6)}`;

      const booking = {
        id: `BC-${Date.now()}`,
        student_id: this.currentStudentId,
        name: this.currentApplicant.name,
        email: this.currentApplicant.email,
        phone: this.currentApplicant.phone,
        city: this.currentApplicant.city,
        role: this.currentApplicant.role,
        organization: this.currentApplicant.organization,
        goal: this.currentApplicant.goal,
        status,
        seat_number: seatNumber,
        queue_position: queuePos,
        batch_label: BOOTCAMP_CONFIG.batchLabel,
        batch_datetime: isWaitlist
          ? 'Date and time will be sent to you soon'
          : `${BOOTCAMP_CONFIG.batchDate} • ${BOOTCAMP_CONFIG.batchTime}`,
        amount_inr: amountInr,
        invoice_no: invoiceNo,
        payment_id: paymentId,
        payment_method: paymentMeta.paymentMethod || (isWaitlist ? 'Priority Queue' : 'Online Checkout'),
        utm_source: this.attribution.utmSource,
        utm_campaign: this.attribution.utmCampaign,
        fbclid: this.attribution.fbclid
      };

      if (BOOTCAMP_CONFIG.googleSheetWebhookUrl) {
        fetch(BOOTCAMP_CONFIG.googleSheetWebhookUrl, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stage: isWaitlist ? 'STEP2_WAITLISTED' : 'STEP2_PAID_CONFIRMED',
            sendEmail: true,
            ...booking
          })
        }).catch(() => {});
      }

      if (this.supabaseClient) {
        this.supabaseClient
          .from('snas_bootcamp')
          .update(booking)
          .eq('student_id', this.currentStudentId)
          .then(() => {})
          .catch(() => {});
      }
      this.saveLocalRecord(booking);

      const waLines = [
        `*SKIP NOT AD STUDIOS — BOOTCAMP ${isWaitlist ? 'QUEUE CONFIRMATION' : 'BOOKING & BILL'}*`,
        `Student ID: ${booking.student_id}`,
        `Name: ${booking.name}`,
        `Status: ${isWaitlist ? `WAITLISTED (Queue #${queuePos})` : `CONFIRMED (Seat #${seatNumber} of ${BOOTCAMP_CONFIG.maxSeats})`}`,
        `Schedule: ${booking.batch_datetime}`,
        `Invoice No: ${booking.invoice_no}`,
        `Amount Paid: Rs. ${amountInr.toLocaleString('en-IN')}`
      ].join('\n');

      apiResult = {
        success: true,
        booking,
        whatsappLink: `https://wa.me/${BOOTCAMP_CONFIG.whatsappAdminPhone}?text=${encodeURIComponent(waLines)}`,
        notifications: {
          emailSent: Boolean(BOOTCAMP_CONFIG.googleSheetWebhookUrl),
          whatsappAutoSent: false,
          sheetSynced: Boolean(BOOTCAMP_CONFIG.googleSheetWebhookUrl)
        }
      };
    }

    if (!apiResult.booking.status || apiResult.booking.status === 'CONFIRMED') {
      this.trackPixel('Purchase', {
        value: apiResult.booking.amount_inr || BOOTCAMP_CONFIG.feeInr,
        currency: 'INR',
        content_name: 'Digital Marketing Bootcamp'
      });
    }

    sessionStorage.setItem('SNAS_ACTIVE_BOOTCAMP_BOOKING', JSON.stringify(apiResult));
    this.renderStep3Pass(apiResult);
    this.setStep(3);
    this.refreshStats();
  }

  renderStep3Pass(payload) {
    const b = payload.booking;
    const isWaitlist = b.status === 'WAITLISTED';
    const notif = payload.notifications || {};

    document.getElementById('pass-heading').textContent = isWaitlist
      ? 'Priority Queue Confirmation'
      : 'Bootcamp Confirmation & Official Bill';
    document.getElementById('pass-batch-label').textContent = b.batch_label || BOOTCAMP_CONFIG.batchLabel;
    document.getElementById('pass-student-id').textContent = b.student_id;
    document.getElementById('pass-invoice-no').textContent = b.invoice_no;
    document.getElementById('pass-name').textContent = b.name;
    document.getElementById('pass-email').textContent = b.email;
    document.getElementById('pass-phone').textContent = b.phone;
    document.getElementById('pass-datetime').textContent = isWaitlist
      ? 'Date and time will be sent to you soon.'
      : b.batch_datetime;
    document.getElementById('pass-payment-id').textContent = b.payment_id || 'WAITLIST-QUEUE';
    document.getElementById('pass-amount').textContent = `₹${Number(b.amount_inr || 0).toLocaleString('en-IN')}`;

    const pill = document.getElementById('pass-status-pill');
    const alloc = document.getElementById('pass-seat-alloc');
    const note = document.getElementById('pass-footer-note');

    if (isWaitlist) {
      pill.classList.add('waitlist');
      pill.textContent = `QUEUE #${b.queue_position || 1}`;
      alloc.textContent = `Priority Queue #${b.queue_position || 1} (Batch 01 Full)`;
      note.innerHTML = `All 20 seats are filled for Cohort 01. <strong>Date and time will be sent to you soon</strong> via WhatsApp &amp; Email.`;
    } else {
      pill.classList.remove('waitlist');
      pill.textContent = `CONFIRMED • SEAT #${b.seat_number || 1}/20`;
      alloc.textContent = `Seat #${b.seat_number || 1} of ${BOOTCAMP_CONFIG.maxSeats}`;
      note.textContent = `Please bring or show your Student ID (${b.student_id}) on ${BOOTCAMP_CONFIG.batchDate}. Studio Support: +91 6380404840.`;
    }

    const sheetTag = document.getElementById('disp-sheet-status');
    const emailTag = document.getElementById('disp-email-status');
    const waTag = document.getElementById('disp-wa-status');

    if (sheetTag) {
      sheetTag.textContent = notif.sheetSynced ? 'Row Synced' : 'Ready (Connect Sheet URL)';
      sheetTag.className = `bc-dispatch-tag ${notif.sheetSynced ? '' : 'pending'}`;
    }
    if (emailTag) {
      emailTag.textContent = notif.emailSent ? 'Bill Sent to Email' : 'Ready (PDF Available)';
      emailTag.className = `bc-dispatch-tag ${notif.emailSent ? '' : 'pending'}`;
    }
    if (waTag) {
      waTag.textContent = notif.whatsappAutoSent ? 'Auto-Sent via Cloud API' : 'Click Below to Receive';
      waTag.className = `bc-dispatch-tag ${notif.whatsappAutoSent ? '' : 'pending'}`;
    }

    const waBtn = document.getElementById('btn-whatsapp-pass');
    if (waBtn && payload.whatsappLink) {
      waBtn.href = payload.whatsappLink;
    }
  }

  restoreActiveSession() {
    try {
      const saved = sessionStorage.getItem('SNAS_ACTIVE_BOOTCAMP_BOOKING');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.booking?.student_id) {
          this.renderStep3Pass(parsed);
          this.setStep(3);
        }
      }
    } catch (_) {}
  }

  async handleLookup() {
    const q = document.getElementById('lookup-query').value.trim();
    const box = document.getElementById('lookup-result-box');
    if (!q || !box) return;

    box.style.display = 'block';
    box.textContent = 'Searching registration records...';

    let found = null;
    try {
      const resp = await fetch(`/api/bootcamp?action=lookup&query=${encodeURIComponent(q)}`);
      if (resp.ok) {
        const data = await resp.json();
        if (data.success && data.booking) found = data;
      }
    } catch (_) {}

    if (!found) {
      const local = this.getLocalRecords().find(
        r =>
          String(r.student_id || '').toLowerCase() === q.toLowerCase() ||
          String(r.email || '').toLowerCase() === q.toLowerCase() ||
          String(r.phone || '').endsWith(q.replace(/\D/g, '') || '__nomatch__')
      );
      if (local) {
        found = {
          booking: local,
          whatsappLink: `https://wa.me/${BOOTCAMP_CONFIG.whatsappAdminPhone}?text=${encodeURIComponent(
            `Student ID: ${local.student_id} | Name: ${local.name} | Schedule: ${local.batch_datetime}`
          )}`
        };
      }
    }

    if (!found) {
      box.innerHTML = `<span style="color: #fca5a5;">No matching Student ID, Email, or Phone found.</span>`;
      return;
    }

    this.renderStep3Pass(found);
    this.setStep(3);
    document.getElementById('bc-lookup-modal')?.classList.remove('open');
    document.getElementById('register')?.scrollIntoView({ behavior: 'smooth' });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.SNAS_BOOTCAMP = new BootcampEngine();
});
