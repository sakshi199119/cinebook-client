const API_BASE_URL = (window.location.protocol === 'file:' || window.location.origin === 'null')
    ? 'http://localhost:5000/api/bookings'
    : '/api/bookings';

const MIN_QTY = 1;
const MAX_QTY = 20;

const generatedId = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? 'user_' + crypto.randomUUID()
    : 'user_' + Math.random().toString(36).slice(2, 11);
const userId = localStorage.getItem('cinebook_userid') || generatedId;
localStorage.setItem('cinebook_userid', userId);

const state = {
    qty: 1,
    unitPrice: 350,
    gstRate: 0.18,
    allInclusive: true,
    passLabel: 'Entry Ticket',
    showId: null,
    movieTitle: 'भव्य क्रिसमस महोत्सव 2026 पुणे',
    showTime: 'सुबह 10:00 से शाम 5:00 बजे तक',
    venue: 'मोतीलाल गोपालदास मथुरावाला स्पोर्ट ग्राउण्ड, बानउडी बाजार',
    paymentMode: 'upi',
    upiId: 'SBIBHIM.INSTANT48158585932759798@sbipay',
    upiMerchantName: 'SBI Payments',
    upiQrUrl: 'image/upi-qr.jpg?v=20261219b',
    razorpayKeyId: ''
};

document.addEventListener('DOMContentLoaded', () => {
    const decrementBtn = document.getElementById('decrementBtn');
    const incrementBtn = document.getElementById('incrementBtn');
    const bookingForm = document.getElementById('bookingForm');
    const errorBox = document.getElementById('formErrorBox');
    const proceedBtn = document.getElementById('proceedBtn');
    const proceedBtnText = document.getElementById('proceedBtnText');
    const ticketModal = document.getElementById('ticketModal');
    const selectPassesSection = document.getElementById('selectPassesSection');
    const userDetailsSection = document.getElementById('userDetailsSection');
    const continueToDetailsBtn = document.getElementById('continueToDetailsBtn');
    const backToPassesBtn = document.getElementById('backToPassesBtn');

    async function initApp() {
        try {
            const [configRes, showsRes] = await Promise.all([
                fetch(`${API_BASE_URL}/config`),
                fetch(`${API_BASE_URL}/shows`)
            ]);

            const configData = await configRes.json();
            state.paymentMode = configData.paymentMode || 'upi';
            state.upiId = configData.upiId || state.upiId;
            state.upiMerchantName = configData.upiMerchantName || state.upiMerchantName;
            state.upiQrUrl = configData.upiQrUrl || state.upiQrUrl;
            state.razorpayKeyId = configData.razorpayKeyId || '';
            if (typeof configData.gstRate === 'number') {
                state.gstRate = configData.gstRate;
            }

            const shows = await showsRes.json();
            if (Array.isArray(shows) && shows.length > 0) {
                const active = shows[0];
                state.showId = active.showId;
                state.unitPrice = Number(active.ticketPrice) || 350;
                state.passLabel = active.passLabel || 'Entry Ticket';
                state.allInclusive = active.allInclusive !== false;
                state.movieTitle = active.movieTitle || state.movieTitle;
                state.showTime = active.time || state.showTime;
                state.venue = active.theatre || state.venue;

                syncShowUI();
            }
        } catch (err) {
            console.error('Failed to load show configuration:', err);
        }
        recalculateTotals();
        await restorePendingUpiOrder();
    }

    function syncShowUI() {
        const titleEl = document.getElementById('eventTitleHeading');
        const heroTimeEl = document.getElementById('heroShowTime');
        const schedTimeEl = document.getElementById('scheduleShowTime');
        const heroVenueEl = document.getElementById('heroVenue');
        const schedVenueEl = document.getElementById('scheduleVenue');
        const passNameEl = document.getElementById('passTierName');
        const unitLabelEl = document.getElementById('unitPriceLabel');

        if (titleEl) titleEl.textContent = state.movieTitle;
        if (heroTimeEl) heroTimeEl.textContent = state.showTime;
        if (schedTimeEl) schedTimeEl.textContent = state.showTime;
        if (heroVenueEl) heroVenueEl.textContent = state.venue;
        if (schedVenueEl) schedVenueEl.textContent = state.venue;
        if (passNameEl) passNameEl.textContent = state.passLabel === 'Entry Ticket' ? 'Entry Ticket Price' : state.passLabel;
        if (unitLabelEl) {
            unitLabelEl.textContent = `₹${state.unitPrice.toLocaleString('en-IN')}`;
        }
    }

    function updateQuantity(delta) {
        const nextQty = state.qty + delta;
        if (nextQty < MIN_QTY || nextQty > MAX_QTY) return;

        state.qty = nextQty;
        document.getElementById('qty-general').textContent = state.qty;
        decrementBtn.disabled = state.qty <= MIN_QTY;
        incrementBtn.disabled = state.qty >= MAX_QTY;

        recalculateTotals();
    }

    function recalculateTotals() {
        const baseAmount = state.qty * state.unitPrice;
        const gstAmount = state.allInclusive ? 0 : Math.round(baseAmount * state.gstRate);
        const totalAmount = baseAmount + gstAmount;
        const formattedTotal = `₹${totalAmount.toLocaleString('en-IN')}`;

        const gstNote = state.allInclusive ? '' : ` (+ ₹${gstAmount} GST)`;
        document.getElementById('summaryText').textContent = `${state.passLabel} × ${state.qty} @ ₹${state.unitPrice} each${gstNote}`;
        document.getElementById('totalAmountDisplay').textContent = formattedTotal;
        document.getElementById('btnPriceTag').textContent = `• ${formattedTotal}`;
        const continueTag = document.getElementById('continuePriceTag');
        if (continueTag) continueTag.textContent = `• ${formattedTotal}`;
        const step2Badge = document.getElementById('step2SummaryBadge');
        if (step2Badge) step2Badge.textContent = `${state.qty} ${state.qty === 1 ? 'Ticket' : 'Tickets'} • ${formattedTotal}`;

        return { baseAmount, gstAmount, totalAmount, qty: state.qty };
    }

    function showError(msg) {
        errorBox.textContent = msg;
        errorBox.classList.remove('hidden');
        errorBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function hideError() {
        errorBox.classList.add('hidden');
    }

    function setLoading(isLoading) {
        proceedBtn.disabled = isLoading;
        proceedBtnText.textContent = isLoading ? 'PROCESSING...' : 'PROCEED TO PAYMENT';
    }

    decrementBtn.addEventListener('click', () => updateQuantity(-1));
    incrementBtn.addEventListener('click', () => updateQuantity(1));

    if (continueToDetailsBtn) {
        continueToDetailsBtn.addEventListener('click', () => {
            recalculateTotals();
            selectPassesSection.classList.add('hidden');
            userDetailsSection.classList.remove('hidden');
            userDetailsSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
            document.getElementById('fullName')?.focus();
        });
    }

    if (backToPassesBtn) {
        backToPassesBtn.addEventListener('click', () => {
            hideError();
            userDetailsSection.classList.add('hidden');
            selectPassesSection.classList.remove('hidden');
            selectPassesSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    }

    bookingForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        hideError();

        const fullName = document.getElementById('fullName').value.trim();
        const phoneNumber = document.getElementById('phoneNumber').value.trim();
        const emailAddress = document.getElementById('emailAddress').value.trim();

        if (!fullName || !phoneNumber || !emailAddress) {
            showError('Please fill in your Full Name, Phone Number, and Email Address.');
            return;
        }
        if (!state.showId) {
            showError('Show is still loading or unavailable. Please refresh the page.');
            return;
        }
        if (state.paymentMode === 'razorpay' && !state.razorpayKeyId) {
            showError('Payment gateway is not configured yet. Please contact the organizer.');
            return;
        }

        const userDetails = { name: fullName, phone: phoneNumber, email: emailAddress };
        const { qty } = recalculateTotals();

        setLoading(true);

        try {
            if (state.paymentMode !== 'razorpay') {
                const upiRes = await fetch(`${API_BASE_URL}/create-upi-order`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        showId: state.showId,
                        quantity: qty,
                        userId,
                        userDetails
                    })
                });
                const upiOrder = await upiRes.json();
                if (!upiRes.ok || upiOrder.error) {
                    showError(upiOrder.error || 'Could not start UPI payment.');
                    setLoading(false);
                    return;
                }
                openUpiPaymentModal({
                    bookingOrderId: upiOrder.bookingOrderId,
                    totalAmount: upiOrder.totalAmount,
                    qty: upiOrder.quantity,
                    upiId: upiOrder.upiId,
                    upiMerchantName: upiOrder.upiMerchantName,
                    upiUri: upiOrder.upiUri,
                    upiQrUrl: upiOrder.upiQrUrl,
                    userDetails
                });
                setLoading(false);
                return;
            }

            const orderRes = await fetch(`${API_BASE_URL}/create-order`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    showId: state.showId,
                    quantity: qty,
                    userId,
                    userDetails,
                    receipt: `jskm_${Date.now()}`
                })
            });

            const order = await orderRes.json();
            if (!orderRes.ok || order.error) {
                showError(order.error || 'Could not initiate payment order.');
                setLoading(false);
                return;
            }

            const options = {
                key: state.razorpayKeyId,
                amount: order.amount,
                currency: order.currency || 'INR',
                name: 'JSKM Live Show',
                description: `${state.passLabel} × ${qty}`,
                order_id: order.id,
                handler: async function (response) {
                    await confirmBookingOnBackend(response, userDetails, qty, order.totalAmount);
                },
                prefill: {
                    name: fullName,
                    email: emailAddress,
                    contact: phoneNumber
                },
                theme: { color: '#e50914' },
                modal: {
                    ondismiss: function () {
                        setLoading(false);
                    }
                }
            };

            const rzp = new Razorpay(options);
            rzp.on('payment.failed', function (response) {
                showError(response.error?.description || 'Payment failed. Please try again.');
                setLoading(false);
            });
            rzp.open();
        } catch (err) {
            console.error('Order initiation error:', err);
            showError('Server connection error. Please try again.');
            setLoading(false);
        }
    });

    const upiModal = document.getElementById('upiPaymentModal');
    const upiErrorBox = document.getElementById('upiErrorBox');
    const resumeUpiBanner = document.getElementById('resumeUpiBanner');
    const PENDING_UPI_STORAGE_KEY = 'cinebook_pending_upi_order';
    const PENDING_UPI_MAX_AGE_MS = 24 * 60 * 60 * 1000;
    let pendingUpiCheckout = null;
    let upiPollTimer = null;

    function savePendingUpiCheckout(orderInfo) {
        if (!orderInfo || !orderInfo.bookingOrderId) return;
        try {
            const payload = { ...orderInfo, savedAt: orderInfo.savedAt || Date.now() };
            localStorage.setItem(PENDING_UPI_STORAGE_KEY, JSON.stringify(payload));
        } catch (e) {}
    }

    function loadPendingUpiCheckout() {
        try {
            const raw = localStorage.getItem(PENDING_UPI_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.bookingOrderId) return null;
            if (parsed.savedAt && Date.now() - parsed.savedAt > PENDING_UPI_MAX_AGE_MS) {
                localStorage.removeItem(PENDING_UPI_STORAGE_KEY);
                return null;
            }
            return parsed;
        } catch (e) {
            return null;
        }
    }

    function clearPendingUpiCheckout() {
        pendingUpiCheckout = null;
        try {
            localStorage.removeItem(PENDING_UPI_STORAGE_KEY);
        } catch (e) {}
        if (resumeUpiBanner) resumeUpiBanner.classList.add('hidden');
    }

    function syncResumeUpiBanner() {
        if (!resumeUpiBanner) return;
        const modalOpen = !upiModal.classList.contains('hidden');
        if (pendingUpiCheckout && !modalOpen) {
            const amt = `₹${Number(pendingUpiCheckout.totalAmount || 0).toLocaleString('en-IN')}`;
            const titleEl = document.getElementById('resumeUpiTitle');
            const subEl = document.getElementById('resumeUpiSubtext');
            if (titleEl) {
                titleEl.textContent = pendingUpiCheckout.submitted
                    ? `Verifying ${amt} UPI Payment...`
                    : `Unfinished ${amt} UPI Payment`;
            }
            if (subEl) {
                subEl.textContent = pendingUpiCheckout.submitted
                    ? 'Tap Open to check approval & view your E-Ticket.'
                    : 'Already paid in your UPI app? Tap Open and confirm Step 2.';
            }
            resumeUpiBanner.classList.remove('hidden');
        } else {
            resumeUpiBanner.classList.add('hidden');
        }
    }

    function showUpiError(msg) {
        upiErrorBox.textContent = msg;
        upiErrorBox.classList.remove('hidden');
    }

    function stopUpiPolling() {
        if (upiPollTimer) {
            clearInterval(upiPollTimer);
            upiPollTimer = null;
        }
    }

    function showUpiWaitingState(orderInfo) {
        document.getElementById('upiPayStepSection').classList.add('hidden');
        document.getElementById('upiWaitingSection').classList.remove('hidden');
        document.getElementById('upiWaitRejectedBox').classList.add('hidden');
        document.getElementById('upiWaitOrderRef').textContent = String(orderInfo.bookingOrderId).slice(-8).toUpperCase();
        const emailTarget = orderInfo.userDetails?.email || 'your email';
        document.getElementById('upiWaitInfoText').textContent = `Once your ₹${orderInfo.totalAmount} payment is verified by the organizer, your E-Ticket QR will open automatically here and be sent to ${emailTarget}.`;

        stopUpiPolling();
        upiPollTimer = setInterval(checkUpiApprovalStatus, 4000);
    }

    function openUpiPaymentModal(orderInfo, options = {}) {
        stopUpiPolling();
        pendingUpiCheckout = { ...orderInfo, savedAt: orderInfo.savedAt || Date.now() };
        savePendingUpiCheckout(pendingUpiCheckout);

        const formattedAmt = `₹${Number(orderInfo.totalAmount).toLocaleString('en-IN')}`;
        const fallbackUpiId = orderInfo.upiId || state.upiId;
        const upiHref = orderInfo.upiUri || (fallbackUpiId.toLowerCase() === 'sbibhim.instant48158585932759798@sbipay'
            ? `upi://pay?pa=${fallbackUpiId}&tn=StaticQR&mode=01&orgid=180080&purpose=00`
            : `upi://pay?pa=${encodeURIComponent(fallbackUpiId)}&pn=${encodeURIComponent(orderInfo.upiMerchantName || state.upiMerchantName)}&am=${Number(orderInfo.totalAmount).toFixed(2)}&cu=INR`);
        const upiQuery = upiHref.includes('?') ? upiHref.slice(upiHref.indexOf('?')) : '';

        document.getElementById('upiMerchantHeading').textContent = orderInfo.upiMerchantName || state.upiMerchantName;
        document.getElementById('upiPayAmount').textContent = formattedAmt;
        document.getElementById('upiInstructionAmount').textContent = formattedAmt;
        document.getElementById('upiIdLabel').textContent = orderInfo.upiId || state.upiId;
        document.getElementById('upiQrImg').src = orderInfo.upiQrUrl || state.upiQrUrl;
        document.getElementById('saveUpiQrBtn').href = orderInfo.upiQrUrl || state.upiQrUrl;
        document.getElementById('upiQrLink').href = upiHref;
        document.getElementById('upiAppPayBtn').href = upiHref;
        document.getElementById('upiGpayBtn').href = `tez://upi/pay${upiQuery}`;
        document.getElementById('upiPhonepeBtn').href = `phonepe://pay${upiQuery}`;
        document.getElementById('upiPaytmBtn').href = `paytmmp://pay${upiQuery}`;
        document.getElementById('upiAppPayBtnText').textContent = `Pay ${formattedAmt} Now (Any UPI App)`;

        const confirmBtn = document.getElementById('confirmUpiBtn');
        if (options.highlightConfirm || orderInfo.launchedApp) {
            confirmBtn.classList.add('ring-4', 'ring-emerald-300', 'animate-pulse');
            confirmBtn.textContent = '✓ Done Paying? Tap to Verify Payment';
        } else {
            confirmBtn.classList.remove('ring-4', 'ring-emerald-300', 'animate-pulse');
            confirmBtn.textContent = 'Step 2: I Have Paid — Verify Payment';
        }

        upiErrorBox.classList.add('hidden');
        upiModal.classList.remove('hidden');
        upiModal.classList.add('flex');

        if (options.showWaiting || orderInfo.submitted) {
            showUpiWaitingState(pendingUpiCheckout);
        } else {
            document.getElementById('upiPayStepSection').classList.remove('hidden');
            document.getElementById('upiWaitingSection').classList.add('hidden');
            document.getElementById('upiWaitRejectedBox').classList.add('hidden');
        }
        syncResumeUpiBanner();
    }

    document.querySelectorAll('.upi-launch-link').forEach((el) => {
        el.addEventListener('click', () => {
            if (pendingUpiCheckout) {
                pendingUpiCheckout.launchedApp = true;
                savePendingUpiCheckout(pendingUpiCheckout);
            }
            const confirmBtn = document.getElementById('confirmUpiBtn');
            confirmBtn.classList.add('ring-4', 'ring-emerald-300', 'animate-pulse');
            confirmBtn.textContent = '✓ Done Paying? Tap to Verify Payment';
        });
    });

    function closeUpiPaymentModal() {
        stopUpiPolling();
        upiModal.classList.add('hidden');
        upiModal.classList.remove('flex');
        syncResumeUpiBanner();
    }

    document.getElementById('closeUpiModalBtn').addEventListener('click', closeUpiPaymentModal);

    if (document.getElementById('resumeUpiBtn')) {
        document.getElementById('resumeUpiBtn').addEventListener('click', () => {
            if (!pendingUpiCheckout) return;
            openUpiPaymentModal(pendingUpiCheckout, {
                showWaiting: Boolean(pendingUpiCheckout.submitted),
                highlightConfirm: Boolean(pendingUpiCheckout.launchedApp)
            });
            checkUpiApprovalStatus();
        });
    }

    if (document.getElementById('dismissResumeUpiBtn')) {
        document.getElementById('dismissResumeUpiBtn').addEventListener('click', () => {
            clearPendingUpiCheckout();
        });
    }

    document.getElementById('copyUpiIdBtn').addEventListener('click', async () => {
        const upiIdText = document.getElementById('upiIdLabel').textContent;
        try {
            await navigator.clipboard.writeText(upiIdText);
            const btn = document.getElementById('copyUpiIdBtn');
            btn.textContent = 'Copied ✓';
            setTimeout(() => { btn.textContent = 'Copy UPI ID'; }, 1800);
        } catch (e) {}
    });

    async function checkUpiApprovalStatus() {
        if (!pendingUpiCheckout) return;
        try {
            const res = await fetch(`${API_BASE_URL}/upi-status/${pendingUpiCheckout.bookingOrderId}?userId=${encodeURIComponent(userId)}`);
            if (res.status === 404) {
                clearPendingUpiCheckout();
                return;
            }
            const statusData = await res.json();
            if (!res.ok) return;

            if (statusData.status === 'confirmed' && statusData.ticketId) {
                const paidInfo = pendingUpiCheckout;
                clearPendingUpiCheckout();
                closeUpiPaymentModal();
                const userDetails = paidInfo.userDetails || statusData.userDetails || { name: '-', email: '' };
                const qty = paidInfo.qty || statusData.quantity || 1;
                const totalAmount = paidInfo.totalAmount || statusData.totalAmount || 0;
                completeBookingSuccessUI(statusData, userDetails, qty, totalAmount);
            } else if (statusData.status === 'cancelled' || statusData.status === 'failed') {
                stopUpiPolling();
                clearPendingUpiCheckout();
                document.getElementById('upiWaitRejectedBox').classList.remove('hidden');
            }
        } catch (e) {}
    }

    async function restorePendingUpiOrder() {
        const saved = loadPendingUpiCheckout();
        if (!saved) return;
        pendingUpiCheckout = saved;

        try {
            const res = await fetch(`${API_BASE_URL}/upi-status/${saved.bookingOrderId}?userId=${encodeURIComponent(userId)}`);
            if (res.status === 404) {
                clearPendingUpiCheckout();
                return;
            }
            const statusData = await res.json();
            if (!res.ok) {
                syncResumeUpiBanner();
                return;
            }

            if (statusData.status === 'confirmed' && statusData.ticketId) {
                clearPendingUpiCheckout();
                const userDetails = saved.userDetails || statusData.userDetails || { name: '-', email: '' };
                const qty = saved.qty || statusData.quantity || 1;
                const totalAmount = saved.totalAmount || statusData.totalAmount || 0;
                completeBookingSuccessUI(statusData, userDetails, qty, totalAmount);
            } else if (statusData.status === 'pending_verification') {
                saved.submitted = true;
                openUpiPaymentModal(saved, { showWaiting: true });
            } else if (statusData.status === 'pending') {
                if (saved.launchedApp) {
                    openUpiPaymentModal(saved, { highlightConfirm: true });
                } else {
                    syncResumeUpiBanner();
                }
            } else if (statusData.status === 'cancelled' || statusData.status === 'failed') {
                clearPendingUpiCheckout();
            }
        } catch (e) {
            syncResumeUpiBanner();
        }
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && pendingUpiCheckout) {
            checkUpiApprovalStatus();
        }
    });

    document.getElementById('checkUpiStatusBtn').addEventListener('click', checkUpiApprovalStatus);

    document.getElementById('backToUpiPayBtn').addEventListener('click', () => {
        stopUpiPolling();
        if (pendingUpiCheckout) {
            pendingUpiCheckout.submitted = false;
            savePendingUpiCheckout(pendingUpiCheckout);
        }
        document.getElementById('upiWaitingSection').classList.add('hidden');
        document.getElementById('upiPayStepSection').classList.remove('hidden');
    });

    document.getElementById('upiConfirmForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!pendingUpiCheckout) return;

        upiErrorBox.classList.add('hidden');
        const confirmBtn = document.getElementById('confirmUpiBtn');
        const origLabel = confirmBtn.textContent;
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'SUBMITTING...';

        try {
            const res = await fetch(`${API_BASE_URL}/confirm-upi`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    bookingOrderId: pendingUpiCheckout.bookingOrderId
                })
            });
            const data = await res.json();
            if (!res.ok || data.error) {
                showUpiError(data.error || 'Could not submit UPI payment.');
                return;
            }

            if (data.status === 'confirmed' && data.ticketId) {
                const paidInfo = pendingUpiCheckout;
                clearPendingUpiCheckout();
                closeUpiPaymentModal();
                completeBookingSuccessUI(data, paidInfo.userDetails, paidInfo.qty, paidInfo.totalAmount);
                return;
            }

            // Show waiting screen until Admin verifies payment and clicks Approve
            pendingUpiCheckout.submitted = true;
            savePendingUpiCheckout(pendingUpiCheckout);
            showUpiWaitingState(pendingUpiCheckout);
        } catch (err) {
            showUpiError('Connection error. Please try again.');
        } finally {
            confirmBtn.disabled = false;
            confirmBtn.textContent = origLabel;
        }
    });

    function completeBookingSuccessUI(data, userDetails, qty, totalAmount) {
        openTicketModal({
            ticketId: data.ticketId,
            qrCode: data.qrCode,
            name: userDetails.name,
            qty,
            totalAmount
        });

        bookingForm.reset();
        state.qty = 1;
        document.getElementById('qty-general').textContent = '1';
        decrementBtn.disabled = true;
        incrementBtn.disabled = false;
        recalculateTotals();
        userDetailsSection.classList.add('hidden');
        selectPassesSection.classList.remove('hidden');
    }

    async function confirmBookingOnBackend(paymentResponse, userDetails, qty, totalAmount) {
        try {
            const res = await fetch(`${API_BASE_URL}/confirm-booking`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    razorpayOrderId: paymentResponse.razorpay_order_id,
                    razorpayPaymentId: paymentResponse.razorpay_payment_id,
                    razorpaySignature: paymentResponse.razorpay_signature
                })
            });

            const data = await res.json();
            if (!res.ok || data.error) {
                showError(data.error || 'Payment succeeded, but booking confirmation failed. Contact helpline with your Payment ID.');
                setLoading(false);
                return;
            }

            completeBookingSuccessUI(data, userDetails, qty, totalAmount);
        } catch (err) {
            console.error('Confirm booking error:', err);
            showError('Error confirming booking. Please contact support if amount was debited.');
        } finally {
            setLoading(false);
        }
    }

    let lastTicketData = null;

    function openTicketModal({ ticketId, qrCode, name, qty, totalAmount }) {
        lastTicketData = {
            ticketId,
            qrCode,
            name,
            qty,
            totalAmount,
            movieTitle: state.movieTitle,
            showTime: state.showTime,
            venue: state.venue,
            passesLabel: `${state.passLabel} × ${qty}`,
            paidLabel: `₹${Number(totalAmount).toLocaleString('en-IN')}`
        };

        document.getElementById('modalShowTitle').textContent = state.movieTitle;
        document.getElementById('modalName').textContent = name;
        document.getElementById('modalBookingId').textContent = ticketId;
        document.getElementById('modalTime').textContent = state.showTime;
        document.getElementById('modalVenue').textContent = state.venue;
        document.getElementById('modalPasses').textContent = lastTicketData.passesLabel;
        document.getElementById('modalPaid').textContent = lastTicketData.paidLabel;

        const qrContainer = document.getElementById('modalQrContainer');
        qrContainer.innerHTML = '';
        if (qrCode) {
            const img = document.createElement('img');
            img.src = qrCode;
            img.alt = `Ticket QR ${ticketId}`;
            img.className = 'w-full h-full object-contain';
            qrContainer.appendChild(img);
        }

        ticketModal.classList.remove('hidden');
        ticketModal.classList.add('flex');
    }

    function loadImageSafe(src) {
        return new Promise((resolve) => {
            if (!src) return resolve(null);
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = src;
        });
    }

    function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight) {
        const words = String(text || '').split(/\s+/);
        let line = '';
        let curY = y;
        for (const word of words) {
            const test = line ? `${line} ${word}` : word;
            if (ctx.measureText(test).width > maxWidth && line) {
                ctx.fillText(line, x, curY);
                line = word;
                curY += lineHeight;
            } else {
                line = test;
            }
        }
        if (line) {
            ctx.fillText(line, x, curY);
            curY += lineHeight;
        }
        return curY;
    }

    function drawRoundedBox(ctx, x, y, w, h, r) {
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, w, h, r);
            return;
        }
        const radius = Array.isArray(r) ? r[0] : r;
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + w - radius, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
        ctx.lineTo(x + w, y + h - radius);
        ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
        ctx.lineTo(x + radius, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
    }

    async function renderTicketPngBlob(ticket) {
        const W = 840;
        const H = 1140;
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');

        // Outer background
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(0, 0, W, H);

        // Card container
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        drawRoundedBox(ctx, 30, 30, W - 60, H - 60, 28);
        ctx.fill();
        ctx.stroke();

        // Top banner gradient
        const grad = ctx.createLinearGradient(30, 30, W - 30, 175);
        grad.addColorStop(0, '#1d4ed8');
        grad.addColorStop(0.55, '#4338ca');
        grad.addColorStop(1, '#e50914');
        ctx.save();
        ctx.beginPath();
        drawRoundedBox(ctx, 30, 30, W - 60, 145, [28, 28, 0, 0]);
        ctx.clip();
        ctx.fillStyle = grad;
        ctx.fillRect(30, 30, W - 60, 145);
        ctx.restore();

        // Circular logo + header text
        const [logoImg, qrImg] = await Promise.all([
            loadImageSafe('image/logo.png'),
            loadImageSafe(ticket.qrCode)
        ]);

        if (logoImg) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(105, 102, 42, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.clip();
            ctx.drawImage(logoImg, 63, 60, 84, 84);
            ctx.restore();
        }

        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 18px Inter, Arial, sans-serif';
        ctx.fillText('OFFICIAL ENTRY E-TICKET', 170, 86);

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 21px Inter, Arial, sans-serif';
        ctx.fillText('JHOLLYWOOD SANSKRITIK KALA MANCH PVT. LTD.', 170, 118);

        // Event title & date
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 30px Inter, Arial, sans-serif';
        ctx.fillText(ticket.movieTitle, 65, 230);

        ctx.fillStyle = '#1d4ed8';
        ctx.font = 'bold 20px Inter, Arial, sans-serif';
        ctx.fillText(`20 दिसम्बर 2026, रविवार  •  ${ticket.showTime}`, 65, 268);

        // Details box
        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        drawRoundedBox(ctx, 60, 298, W - 120, 315, 20);
        ctx.fill();
        ctx.stroke();

        // Attendee & Booking ID
        ctx.fillStyle = '#64748b';
        ctx.font = '600 17px Inter, Arial, sans-serif';
        ctx.fillText('Attendee Name', 90, 336);
        ctx.fillText('Booking ID', 475, 336);

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 24px Inter, Arial, sans-serif';
        ctx.fillText(String(ticket.name || '-').slice(0, 24), 90, 368);

        ctx.fillStyle = '#e50914';
        ctx.font = 'bold 26px monospace';
        ctx.fillText(ticket.ticketId, 475, 368);

        // Venue
        ctx.fillStyle = '#64748b';
        ctx.font = '600 17px Inter, Arial, sans-serif';
        ctx.fillText('कार्यक्रम स्थल (Venue)', 90, 420);

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 20px Inter, Arial, sans-serif';
        drawWrappedText(ctx, ticket.venue, 90, 450, W - 180, 28);

        // Passes & Paid
        ctx.fillStyle = '#64748b';
        ctx.font = '600 17px Inter, Arial, sans-serif';
        ctx.fillText('Entry Ticket', 90, 535);
        ctx.fillText('Amount Paid', 475, 535);

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 23px Inter, Arial, sans-serif';
        ctx.fillText(ticket.passesLabel, 90, 568);

        ctx.fillStyle = '#059669';
        ctx.font = 'bold 28px Inter, Arial, sans-serif';
        ctx.fillText(ticket.paidLabel, 475, 570);

        // Perforated divider
        ctx.save();
        ctx.setLineDash([12, 10]);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(65, 650);
        ctx.lineTo(W - 65, 650);
        ctx.stroke();
        ctx.restore();

        // QR Code frame
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        drawRoundedBox(ctx, 245, 682, 350, 350, 20);
        ctx.fill();
        ctx.stroke();

        if (qrImg) {
            ctx.drawImage(qrImg, 265, 702, 310, 310);
        }

        ctx.fillStyle = '#334155';
        ctx.font = 'bold 19px Inter, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Scan at Entrance Gate • Valid for one-time scan only', W / 2, 1072);
        ctx.textAlign = 'left';

        return new Promise((resolve) => {
            canvas.toBlob((blob) => resolve(blob), 'image/png');
        });
    }

    document.getElementById('downloadTicketBtn').addEventListener('click', async () => {
        if (!lastTicketData) return;
        const btn = document.getElementById('downloadTicketBtn');
        const originalHtml = btn.innerHTML;
        btn.disabled = true;
        btn.textContent = 'Preparing Ticket Image...';

        try {
            const blob = await renderTicketPngBlob(lastTicketData);
            if (!blob) throw new Error('Could not generate image');
            const fileName = `JSKM-Ticket-${lastTicketData.ticketId || 'pass'}.png`;
            const blobUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);

            btn.textContent = 'Saved to Device ✓';
            setTimeout(() => {
                btn.innerHTML = originalHtml;
            }, 2200);
        } catch (err) {
            console.error('Ticket download error:', err);
            alert('Could not download ticket image. Please take a screenshot.');
            btn.innerHTML = originalHtml;
        } finally {
            btn.disabled = false;
        }
    });

    function closeTicketModal() {
        ticketModal.classList.add('hidden');
        ticketModal.classList.remove('flex');
    }

    document.getElementById('closeModalX').addEventListener('click', closeTicketModal);
    document.getElementById('closeModalDone').addEventListener('click', closeTicketModal);

    ticketModal.addEventListener('click', (e) => {
        if (e.target.id === 'ticketModal') {
            closeTicketModal();
        }
    });

    document.getElementById('copyBtn').addEventListener('click', async () => {
        const name = document.getElementById('modalName').textContent;
        const bookingId = document.getElementById('modalBookingId').textContent;
        const passes = document.getElementById('modalPasses').textContent;
        const paid = document.getElementById('modalPaid').textContent;

        const textToCopy = `JSKM Live Show E-Ticket\nEvent: ${state.movieTitle}\nBooking ID: ${bookingId}\nName: ${name}\nDate: 20 दिसम्बर 2026, रविवार\nTime: ${state.showTime}\nVenue: ${state.venue}\nPasses: ${passes}\nPaid: ${paid}`;

        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(textToCopy);
            } else {
                const tempInput = document.createElement('textarea');
                tempInput.value = textToCopy;
                document.body.appendChild(tempInput);
                tempInput.select();
                document.execCommand('copy');
                document.body.removeChild(tempInput);
            }
            const copyBtn = document.getElementById('copyBtn');
            copyBtn.textContent = 'Copied ✓';
            setTimeout(() => {
                copyBtn.textContent = 'Copy Ticket Info';
            }, 2000);
        } catch (err) {
            console.error('Copy failed:', err);
        }
    });

    initApp();
});
