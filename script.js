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
    passLabel: 'General Entry Pass',
    showId: null,
    movieTitle: 'भव्य क्रिसमस महोत्सव 2026 पुणे',
    showTime: 'सुबह 10:00 से शाम 5:00 बजे तक',
    venue: 'मोतीलाल गोपालदास मथुरावाला स्पोर्ट ग्राउण्ड, बानउडी बाजार',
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
            state.razorpayKeyId = configData.razorpayKeyId || '';
            if (typeof configData.gstRate === 'number') {
                state.gstRate = configData.gstRate;
            }

            const shows = await showsRes.json();
            if (Array.isArray(shows) && shows.length > 0) {
                const active = shows[0];
                state.showId = active.showId;
                state.unitPrice = Number(active.ticketPrice) || 350;
                state.passLabel = active.passLabel || 'General Entry Pass';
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
        if (passNameEl) passNameEl.textContent = state.passLabel;
        if (unitLabelEl) {
            const taxText = state.allInclusive ? 'All Inclusive' : '+ 18% GST';
            unitLabelEl.innerHTML = `₹${state.unitPrice.toLocaleString('en-IN')} <span class="text-xs font-semibold text-slate-500">/ pass (${taxText})</span>`;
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
        if (step2Badge) step2Badge.textContent = `${state.qty} ${state.qty === 1 ? 'Pass' : 'Passes'} • ${formattedTotal}`;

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
        if (!state.razorpayKeyId) {
            showError('Payment gateway is not configured yet. Please contact the organizer.');
            return;
        }

        const userDetails = { name: fullName, phone: phoneNumber, email: emailAddress };
        const { qty } = recalculateTotals();

        setLoading(true);

        try {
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
        } catch (err) {
            console.error('Confirm booking error:', err);
            showError('Error confirming booking. Please contact support if amount was debited.');
        } finally {
            setLoading(false);
        }
    }

    function openTicketModal({ ticketId, qrCode, name, qty, totalAmount }) {
        document.getElementById('modalShowTitle').textContent = state.movieTitle;
        document.getElementById('modalName').textContent = name;
        document.getElementById('modalBookingId').textContent = ticketId;
        document.getElementById('modalTime').textContent = state.showTime;
        document.getElementById('modalVenue').textContent = state.venue;
        document.getElementById('modalPasses').textContent = `${state.passLabel} × ${qty}`;
        document.getElementById('modalPaid').textContent = `₹${Number(totalAmount).toLocaleString('en-IN')}`;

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
                copyBtn.textContent = 'Copy Pass Info';
            }, 2000);
        } catch (err) {
            console.error('Copy failed:', err);
        }
    });

    initApp();
});
