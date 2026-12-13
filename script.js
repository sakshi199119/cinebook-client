const API_BASE_URL = (window.location.protocol === 'file:' || window.location.origin === 'null')
    ? 'http://localhost:5000/api/bookings'
    : '/api/bookings';

let showsCatalog = [];
let currentShowId = null;
let currentSeatPrice = 250;
let gstRate = 0.18;
let razorpayKeyId = null;

const generatedId = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? 'user_' + crypto.randomUUID()
    : 'user_' + Math.random().toString(36).slice(2, 11);
const userId = localStorage.getItem('cinebook_userid') || generatedId;
localStorage.setItem('cinebook_userid', userId);

document.addEventListener('DOMContentLoaded', () => {
    const seatMap = document.getElementById('seat-map');
    const selectedSeatsDisplay = document.getElementById('selected-seats-list');
    const totalPriceDisplay = document.getElementById('total-price');
    const showTimeSelect = document.getElementById('show-time');
    const bookingForm = document.getElementById('booking-form');
    const ticketModal = document.getElementById('ticket-modal');
    const closeModalBtn = document.getElementById('close-modal');
    const movieTitleEl = document.getElementById('movie-title');

    let selectedSeats = [];

    async function initShow() {
        try {
            const [configRes, showsRes] = await Promise.all([
                fetch(`${API_BASE_URL}/config`),
                fetch(`${API_BASE_URL}/shows`)
            ]);

            const configData = await configRes.json();
            razorpayKeyId = configData.razorpayKeyId;
            if (typeof configData.gstRate === 'number') {
                gstRate = configData.gstRate;
            }

            const shows = await showsRes.json();
            if (!Array.isArray(shows) || shows.length === 0) {
                movieTitleEl.textContent = 'NO SHOWS AVAILABLE';
                showTimeSelect.innerHTML = '<option value="">No shows scheduled</option>';
                seatMap.innerHTML = '<p style="grid-column: 1 / -1; color: #a0a0a5;">No active shows found. Please check back later.</p>';
                return;
            }

            showsCatalog = shows;
            showTimeSelect.innerHTML = '';
            shows.forEach(show => {
                const opt = document.createElement('option');
                opt.value = show.showId;
                opt.textContent = `${show.time}${show.theatre ? ` (${show.theatre})` : ''} - ₹${show.ticketPrice}`;
                showTimeSelect.appendChild(opt);
            });

            selectActiveShow(shows[0]);
        } catch (err) {
            console.error('Failed to init show:', err);
            alert('Failed to load show details. Please try again later.');
        }
    }

    function selectActiveShow(show) {
        currentShowId = show.showId;
        currentSeatPrice = Number(show.ticketPrice) || 250;
        movieTitleEl.textContent = show.movieTitle || 'MOVIE SHOW';
        selectedSeats = [];
        updateSummary();
        renderSeats();
    }

    async function renderSeats() {
        if (!currentShowId) return;

        try {
            const response = await fetch(`${API_BASE_URL}/seats/${currentShowId}`);
            const seatData = await response.json();

            seatMap.innerHTML = '';
            if (!Array.isArray(seatData)) return;

            seatData.forEach(data => {
                const seat = document.createElement('div');
                seat.classList.add('seat');
                seat.dataset.seatNumber = data.seatNumber;
                seat.textContent = data.seatNumber;
                seat.title = `Seat ${data.seatNumber}`;

                if (data.status === 'booked') {
                    seat.classList.add('booked');
                } else if (data.status === 'locked') {
                    seat.classList.add('locked');
                    seat.title = `Seat ${data.seatNumber} (Processing)`;
                } else {
                    seat.classList.add('available');
                    if (selectedSeats.includes(data.seatNumber)) {
                        seat.classList.add('selected');
                    }
                    seat.addEventListener('click', () => toggleSeat(seat, data.seatNumber));
                }
                seatMap.appendChild(seat);
            });
        } catch (err) {
            console.error('Error fetching seats:', err);
            alert('Failed to load seats. Please try again.');
        }
    }

    function toggleSeat(seatElement, seatNumber) {
        if (seatElement.classList.contains('selected')) {
            seatElement.classList.remove('selected');
            selectedSeats = selectedSeats.filter(id => id !== seatNumber);
        } else {
            if (selectedSeats.length >= 10) {
                alert('You can select up to 10 seats per booking.');
                return;
            }
            seatElement.classList.add('selected');
            selectedSeats.push(seatNumber);
        }
        updateSummary();
    }

    function updateSummary() {
        const basePrice = selectedSeats.length * currentSeatPrice;
        const gstAmount = Math.round(basePrice * gstRate);
        const totalPrice = basePrice + gstAmount;

        selectedSeatsDisplay.textContent = selectedSeats.length > 0 ? selectedSeats.join(', ') : 'None';
        document.getElementById('base-price').textContent = `₹${basePrice}`;
        document.getElementById('gst-amount').textContent = `₹${gstAmount}`;
        totalPriceDisplay.textContent = `₹${totalPrice}`;
    }

    showTimeSelect.addEventListener('change', () => {
        const chosen = showsCatalog.find(s => s.showId === showTimeSelect.value);
        if (chosen) {
            selectActiveShow(chosen);
        }
    });

    // Step 1 -> Step 2: Lock Seats
    bookingForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        if (!currentShowId) {
            alert('No active show selected.');
            return;
        }
        if (selectedSeats.length === 0) {
            alert('Please select at least one seat.');
            return;
        }

        try {
            const response = await fetch(`${API_BASE_URL}/lock-seats`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    showId: currentShowId,
                    seatNumbers: selectedSeats,
                    userId
                })
            });

            if (!response.ok) {
                const err = await response.json();
                alert(err.error || 'Failed to lock seats. They might have been taken.');
                selectedSeats = [];
                updateSummary();
                renderSeats();
                return;
            }

            document.getElementById('summary-movie-title').textContent = movieTitleEl.textContent;
            document.getElementById('summary-seats').textContent = selectedSeats.join(', ');
            document.getElementById('summary-total-amount').textContent = totalPriceDisplay.textContent;

            const step1 = document.getElementById('booking-step-1');
            const step2 = document.getElementById('booking-step-2');

            step1.classList.add('hidden');
            step2.classList.remove('hidden');
            step2.classList.add('slide-in');

            if (window.lucide) lucide.createIcons();
        } catch (err) {
            alert('Server error while locking seats.');
            console.error('Lock seats error:', err);
        }
    });

    // Step 2 -> Step 1: Unlock Seats
    document.getElementById('back-to-form').addEventListener('click', async () => {
        try {
            await fetch(`${API_BASE_URL}/unlock-seats`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    showId: currentShowId,
                    seatNumbers: selectedSeats,
                    userId
                })
            });
        } catch (err) {
            console.error('Error unlocking seats:', err);
        }

        const step1 = document.getElementById('booking-step-1');
        const step2 = document.getElementById('booking-step-2');

        step2.classList.add('hidden');
        step2.classList.remove('slide-in');
        step1.classList.remove('hidden');
        step1.classList.add('slide-in');

        renderSeats();
    });

    // Step 2 -> Payment (Razorpay)
    document.getElementById('confirm-payment').addEventListener('click', async () => {
        const userDetails = {
            name: document.getElementById('user-name').value.trim(),
            phone: document.getElementById('user-phone').value.trim(),
            email: document.getElementById('user-email').value.trim()
        };

        try {
            const orderRes = await fetch(`${API_BASE_URL}/create-order`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    showId: currentShowId,
                    seatNumbers: selectedSeats,
                    userId,
                    userDetails,
                    receipt: 'receipt_' + Date.now()
                })
            });
            const order = await orderRes.json();

            if (!orderRes.ok || order.error) {
                alert(order.error || 'Could not initiate payment order.');
                renderSeats();
                return;
            }

            const options = {
                key: razorpayKeyId,
                amount: order.amount,
                currency: order.currency || 'INR',
                name: 'Cinebook',
                description: 'Movie Ticket Booking',
                order_id: order.id,
                handler: async function (response) {
                    await confirmBookingOnBackend(response, order.totalAmount);
                },
                prefill: {
                    name: userDetails.name,
                    email: userDetails.email,
                    contact: userDetails.phone
                },
                theme: { color: '#e50914' },
                modal: {
                    ondismiss: function () {
                        unlockSeatsOnPaymentFailure();
                    }
                }
            };

            const rzp = new Razorpay(options);
            rzp.on('payment.failed', function (response) {
                alert(response.error?.description || 'Payment failed.');
                unlockSeatsOnPaymentFailure();
            });

            rzp.open();
        } catch (err) {
            alert('Failed to initiate payment. Please try again.');
            console.error('Create order or Razorpay init error:', err);
        }
    });

    async function unlockSeatsOnPaymentFailure() {
        try {
            await fetch(`${API_BASE_URL}/unlock-seats`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    showId: currentShowId,
                    seatNumbers: selectedSeats,
                    userId
                })
            });
            renderSeats();
        } catch (err) {
            console.error('Error unlocking seats on failure:', err);
        }
    }

    async function confirmBookingOnBackend(paymentResponse, totalAmount) {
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
                alert(data.error || 'Booking confirmation failed.');
                return;
            }

            const activeShow = showsCatalog.find(s => s.showId === currentShowId);
            displayTicket({
                id: data.bookingId,
                ticketId: data.ticketId,
                qrCode: data.qrCode,
                movie: movieTitleEl.textContent,
                time: activeShow ? activeShow.time : '',
                seats: [...selectedSeats],
                amount: totalAmount
            });

            selectedSeats = [];
            updateSummary();
            renderSeats();
            bookingForm.reset();

            const step1 = document.getElementById('booking-step-1');
            const step2 = document.getElementById('booking-step-2');
            step2.classList.add('hidden');
            step2.classList.remove('slide-in');
            step1.classList.remove('hidden');
        } catch (err) {
            alert('Error confirming booking record.');
            console.error('Confirm booking API error:', err);
        }
    }

    function displayTicket(data) {
        document.getElementById('booking-id-display').textContent = `ID: ${data.ticketId}`;
        document.getElementById('ticket-movie-title').textContent = data.movie;
        document.getElementById('ticket-show-time').textContent = data.time;
        document.getElementById('ticket-seats').textContent = data.seats.join(', ');
        document.getElementById('ticket-amount').textContent = `₹${data.amount}`;

        const qrContainer = document.getElementById('ticket-qr');
        qrContainer.innerHTML = '';
        if (data.qrCode) {
            const img = document.createElement('img');
            img.src = data.qrCode;
            img.style.width = '100%';
            qrContainer.appendChild(img);
        } else {
            new QRCode(qrContainer, {
                text: `BookingID:${data.ticketId}|Movie:${data.movie}|Seats:${data.seats.join(',')}`,
                width: 120,
                height: 120
            });
        }

        ticketModal.classList.remove('hidden');
    }

    closeModalBtn.addEventListener('click', () => {
        ticketModal.classList.add('hidden');
    });

    initShow();
});
