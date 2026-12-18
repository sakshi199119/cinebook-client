const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Seat = require('../models/Seat');
const Show = require('../models/Show');
const Booking = require('../models/Booking');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { sendBookingEmail } = require('../services/emailService');

const MAX_SEATS_PER_BOOKING = 10;
const MAX_PASSES_PER_BOOKING = 20;
const LOCK_DURATION_MS = 7 * 60 * 1000; // 7 minutes

const getRazorpayClient = () => {
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
        return null;
    }
    return new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET
    });
};

const getGstRate = () => {
    const parsed = parseFloat(process.env.GST_RATE);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0.18;
};

const safeCompareHex = (a, b) => {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
};

const verifyRazorpaySignature = (orderId, paymentId, signature) => {
    if (!process.env.RAZORPAY_KEY_SECRET || !orderId || !paymentId || !signature) {
        return false;
    }
    const payload = `${orderId}|${paymentId}`;
    const expectedSign = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(payload)
        .digest('hex');
    return safeCompareHex(signature, expectedSign);
};

const sortSeatNumbers = (seats) => {
    return seats.sort((a, b) => {
        const matchA = a.seatNumber.match(/^([A-Z]+)(\d+)$/i);
        const matchB = b.seatNumber.match(/^([A-Z]+)(\d+)$/i);
        if (!matchA || !matchB) return a.seatNumber.localeCompare(b.seatNumber);
        const rowCmp = matchA[1].localeCompare(matchB[1]);
        if (rowCmp !== 0) return rowCmp;
        return Number(matchA[2]) - Number(matchB[2]);
    });
};

const finalizeConfirmedBooking = async ({ bookingId, razorpayOrderId, razorpayPaymentId, utrNumber }) => {
    const query = bookingId ? { _id: bookingId } : { razorpayOrderId };
    const existing = await Booking.findOne(query).populate({
        path: 'showId',
        populate: { path: 'movieId' }
    });

    if (!existing) {
        const err = new Error('Booking order not found.');
        err.statusCode = 404;
        throw err;
    }

    if (existing.status === 'confirmed') {
        return {
            alreadyConfirmed: true,
            bookingId: existing._id,
            ticketId: existing.ticketId,
            qrCode: existing.qrCodeDataURL
        };
    }

    const ticketId = existing.ticketId || 'CB-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const movieTitle = existing.showId?.movieId?.title || 'भव्य क्रिसमस महोत्सव 2026 पुणे';
    const showTime = existing.showId?.time || '';

    const qrCodeDataURL = await QRCode.toDataURL(ticketId, {
        width: 260,
        margin: 2,
        errorCorrectionLevel: 'M'
    });

    const updateFields = {
        status: 'confirmed',
        razorpayPaymentId,
        ticketId,
        qrCodeDataURL
    };
    if (utrNumber) {
        updateFields.utrNumber = utrNumber;
    }

    // Atomic transition from pending -> confirmed to prevent duplicate emails/bookings
    const confirmed = await Booking.findOneAndUpdate(
        { _id: existing._id, status: { $ne: 'confirmed' } },
        updateFields,
        { new: true }
    );

    if (!confirmed) {
        const refreshed = await Booking.findById(existing._id);
        return {
            alreadyConfirmed: true,
            bookingId: refreshed._id,
            ticketId: refreshed.ticketId,
            qrCode: refreshed.qrCodeDataURL
        };
    }

    const seatUpdateResult = await Seat.updateMany(
        { showId: existing.showId._id, seatNumber: { $in: existing.seats } },
        { status: 'booked', lockedBy: null, lockedUntil: null }
    );

    if (!seatUpdateResult.matchedCount) {
        await Show.updateOne(
            { _id: existing.showId._id },
            { $inc: { bookedCount: existing.quantity || 1 } }
        );
    }

    const emailSent = await sendBookingEmail({
        bookingId: confirmed._id,
        ticketId,
        userDetails: confirmed.userDetails,
        movieTitle,
        time: showTime,
        seats: confirmed.seats,
        totalAmount: confirmed.totalAmount,
        razorpayPaymentId,
        qrCodeDataURL
    });

    if (emailSent) {
        await Booking.updateOne({ _id: confirmed._id }, { ticketEmailSent: true });
    }

    return {
        alreadyConfirmed: false,
        bookingId: confirmed._id,
        ticketId,
        qrCode: qrCodeDataURL
    };
};

// GET /api/bookings/config - Public frontend configuration
router.get('/config', (req, res) => {
    res.json({
        paymentMode: (process.env.PAYMENT_MODE || 'upi').toLowerCase(),
        upiId: process.env.UPI_ID || 'MSTUNEBOSS.eazypay@icici',
        upiMerchantName: process.env.UPI_MERCHANT_NAME || 'M/S.TUNEBOSS',
        upiQrUrl: process.env.UPI_QR_URL || 'image/upi-qr.jpg',
        razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
        gstRate: getGstRate()
    });
});

// GET /api/bookings/shows - List available shows with movie & pricing details
router.get('/shows', async (req, res) => {
    try {
        await Show.ensureDefaultShow();
        const shows = await Show.find().populate('movieId').sort({ date: 1, _id: 1 });
        const formatted = shows.map(show => ({
            showId: show._id,
            movieTitle: show.movieId?.title || 'Show',
            description: show.movieId?.description || '',
            duration: show.movieId?.duration || null,
            language: show.movieId?.language || '',
            time: show.time,
            date: show.date,
            theatre: show.theatre || '',
            ticketPrice: show.ticketPrice,
            passLabel: show.passLabel || 'Entry Ticket',
            allInclusive: show.allInclusive !== false,
            capacity: show.capacity || 10000,
            bookedCount: show.bookedCount || 0
        }));
        res.json(formatted);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/bookings/shows/default - Backward-compatible default show endpoint
router.get('/shows/default', async (req, res) => {
    try {
        await Show.ensureDefaultShow();
        const show = await Show.findOne().populate('movieId');
        if (!show) return res.status(404).json({ error: 'No shows found.' });
        res.json({
            showId: show._id,
            movieTitle: show.movieId?.title || 'Show',
            time: show.time,
            ticketPrice: show.ticketPrice,
            passLabel: show.passLabel || 'Entry Ticket',
            allInclusive: show.allInclusive !== false
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/bookings/show-by-time - Backward-compatible show lookup by time
router.get('/show-by-time', async (req, res) => {
    try {
        const { time } = req.query;
        const show = await Show.findOne({ time }).populate('movieId');
        if (!show) return res.status(404).json({ error: 'Show not found for this time.' });
        res.json({
            showId: show._id,
            movieTitle: show.movieId?.title || 'Show',
            time: show.time,
            ticketPrice: show.ticketPrice
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/bookings/seats/:showId - Get seat availability
router.get('/seats/:showId', async (req, res) => {
    try {
        const { showId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(showId)) {
            return res.status(400).json({ error: 'Invalid showId.' });
        }

        const now = new Date();
        const seats = await Seat.find({ showId });
        sortSeatNumbers(seats);

        const availability = seats.map(seat => {
            let status = seat.status;
            if (status === 'locked' && seat.lockedUntil && seat.lockedUntil < now) {
                status = 'available';
            }
            return {
                seatNumber: seat.seatNumber,
                status
            };
        });

        res.json(availability);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/bookings/lock-seats - Temporarily lock seats (for seat-map shows)
router.post('/lock-seats', async (req, res) => {
    try {
        const { showId, seatNumbers, userId } = req.body;
        if (!mongoose.Types.ObjectId.isValid(showId)) {
            return res.status(400).json({ error: 'Invalid showId.' });
        }
        if (!userId || typeof userId !== 'string') {
            return res.status(400).json({ error: 'Invalid userId.' });
        }
        if (!Array.isArray(seatNumbers) || seatNumbers.length === 0) {
            return res.status(400).json({ error: 'Please select at least one seat.' });
        }

        const uniqueSeats = [...new Set(seatNumbers.map(s => String(s).trim()))].filter(Boolean);
        if (uniqueSeats.length === 0 || uniqueSeats.length > MAX_SEATS_PER_BOOKING) {
            return res.status(400).json({ error: `You can book between 1 and ${MAX_SEATS_PER_BOOKING} seats per transaction.` });
        }

        const now = new Date();
        const lockExpiry = new Date(now.getTime() + LOCK_DURATION_MS);

        const lockPromises = uniqueSeats.map(seatNo =>
            Seat.findOneAndUpdate(
                {
                    showId,
                    seatNumber: seatNo,
                    $or: [
                        { status: 'available' },
                        { status: 'locked', lockedUntil: { $lt: now } },
                        { status: 'locked', lockedBy: userId }
                    ]
                },
                {
                    status: 'locked',
                    lockedBy: userId,
                    lockedUntil: lockExpiry
                },
                { new: true }
            )
        );

        const results = await Promise.all(lockPromises);

        if (results.some(r => !r)) {
            await Seat.updateMany(
                { showId, seatNumber: { $in: uniqueSeats }, lockedBy: userId, status: 'locked' },
                { status: 'available', lockedBy: null, lockedUntil: null }
            );
            return res.status(409).json({ error: 'Some selected seats are already booked or locked by another user.' });
        }

        res.json({ message: 'Seats locked successfully', lockExpiry });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

const prepareValidatedOrder = async (body) => {
    const { showId, seatNumbers, quantity, userId, userDetails } = body || {};
    if (!mongoose.Types.ObjectId.isValid(showId)) {
        return { errorStatus: 400, error: 'Invalid showId.' };
    }
    if (!userId || typeof userId !== 'string') {
        return { errorStatus: 400, error: 'Invalid userId.' };
    }

    const name = userDetails?.name?.trim();
    const phone = userDetails?.phone?.trim();
    const email = userDetails?.email?.trim();
    if (!name || !phone || !email) {
        return { errorStatus: 400, error: 'Full Name, Phone Number, and Email Address are required.' };
    }

    const show = await Show.findById(showId);
    if (!show) {
        return { errorStatus: 404, error: 'Show not found.' };
    }

    let itemCount = 0;
    let bookingLabels = [];

    if (Array.isArray(seatNumbers) && seatNumbers.length > 0) {
        const uniqueSeats = [...new Set(seatNumbers.map(s => String(s).trim()))].filter(Boolean);
        if (uniqueSeats.length === 0 || uniqueSeats.length > MAX_SEATS_PER_BOOKING) {
            return { errorStatus: 400, error: `Invalid seat count (max ${MAX_SEATS_PER_BOOKING}).` };
        }

        const now = new Date();
        const seats = await Seat.find({ showId, seatNumber: { $in: uniqueSeats } });
        if (seats.length !== uniqueSeats.length) {
            return { errorStatus: 400, error: 'One or more selected seats do not exist.' };
        }

        const allLockedByUser = seats.every(
            s => s.status === 'locked' && s.lockedBy === userId && s.lockedUntil && s.lockedUntil > now
        );
        if (!allLockedByUser) {
            return { errorStatus: 409, error: 'Your seat lock expired or seats were taken. Please re-select your seats.' };
        }

        const checkoutLockExpiry = new Date(now.getTime() + 10 * 60 * 1000);
        await Seat.updateMany(
            { showId, seatNumber: { $in: uniqueSeats }, lockedBy: userId, status: 'locked' },
            { lockedUntil: checkoutLockExpiry }
        );

        itemCount = uniqueSeats.length;
        bookingLabels = uniqueSeats;
    } else {
        const parsedQty = Number(quantity);
        if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > MAX_PASSES_PER_BOOKING) {
            return { errorStatus: 400, error: `Select between 1 and ${MAX_PASSES_PER_BOOKING} passes.` };
        }

        if (show.capacity && (show.bookedCount || 0) + parsedQty > show.capacity) {
            return { errorStatus: 409, error: 'Sorry, enough passes are no longer available for this show.' };
        }

        itemCount = parsedQty;
        bookingLabels = [`${show.passLabel || 'Entry Ticket'} × ${parsedQty}`];
    }

    const baseAmount = itemCount * show.ticketPrice;
    const gst = show.allInclusive ? 0 : Math.round(baseAmount * getGstRate());
    const totalAmount = baseAmount + gst;
    if (totalAmount < 1) {
        return { errorStatus: 400, error: 'Order total must be at least ₹1.' };
    }

    return {
        showId,
        userId,
        userDetails: { name, phone, email },
        bookingLabels,
        itemCount,
        baseAmount,
        gst,
        totalAmount
    };
};

// POST /api/bookings/create-upi-order - Create pending UPI booking order (server-side pricing)
router.post('/create-upi-order', async (req, res) => {
    try {
        const prep = await prepareValidatedOrder(req.body);
        if (prep.error) {
            return res.status(prep.errorStatus).json({ error: prep.error });
        }

        const booking = await Booking.create({
            showId: prep.showId,
            userId: prep.userId,
            seats: prep.bookingLabels,
            quantity: prep.itemCount,
            amount: prep.baseAmount,
            gst: prep.gst,
            totalAmount: prep.totalAmount,
            paymentMethod: 'upi',
            status: 'pending',
            userDetails: prep.userDetails
        });

        const upiId = process.env.UPI_ID || 'MSTUNEBOSS.eazypay@icici';
        const upiMerchantName = process.env.UPI_MERCHANT_NAME || 'M/S.TUNEBOSS';
        const txRef = `JSKM${String(booking._id).slice(-8).toUpperCase()}`;
        const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(upiMerchantName)}&tr=${txRef}&am=${Number(prep.totalAmount).toFixed(2)}&cu=INR&tn=${encodeURIComponent('JSKM Entry Ticket')}`;
        const upiQrDataUrl = await QRCode.toDataURL(upiUri, {
            width: 280,
            margin: 2,
            errorCorrectionLevel: 'M'
        });

        res.json({
            bookingOrderId: booking._id,
            totalAmount: prep.totalAmount,
            quantity: prep.itemCount,
            upiId,
            upiMerchantName,
            upiUri,
            upiQrUrl: upiQrDataUrl
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/bookings/confirm-upi - Issue E-Ticket on 1-tap payment confirmation
router.post('/confirm-upi', async (req, res) => {
    try {
        const { bookingOrderId, utrNumber } = req.body || {};
        if (!mongoose.Types.ObjectId.isValid(bookingOrderId)) {
            return res.status(400).json({ error: 'Invalid booking order ID.' });
        }

        const cleanedUtr = String(utrNumber || '').replace(/\s+/g, '').trim();
        if (cleanedUtr) {
            if (!/^\d{12}$/.test(cleanedUtr)) {
                return res.status(400).json({ error: 'Please enter a valid 12-digit UPI UTR / Reference Number.' });
            }
            const duplicate = await Booking.findOne({
                utrNumber: cleanedUtr,
                _id: { $ne: bookingOrderId }
            });
            if (duplicate) {
                return res.status(409).json({
                    error: 'This 12-digit UTR number has already been used for another ticket.'
                });
            }
        }

        const result = await finalizeConfirmedBooking({
            bookingId: bookingOrderId,
            razorpayPaymentId: cleanedUtr ? `UPI:${cleanedUtr}` : `UPI:${bookingOrderId}`,
            utrNumber: cleanedUtr || undefined
        });

        res.json({
            message: 'Booking confirmed',
            bookingId: result.bookingId,
            ticketId: result.ticketId,
            qrCode: result.qrCode
        });
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ error: 'This UTR number is already used for another booking.' });
        }
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// POST /api/bookings/create-order - Create Razorpay Order (supports pass quantity or seat numbers)
router.post('/create-order', async (req, res) => {
    try {
        const razorpay = getRazorpayClient();
        if (!razorpay) {
            return res.status(500).json({ error: 'Payment gateway is not configured on the server.' });
        }

        const prep = await prepareValidatedOrder(req.body);
        if (prep.error) {
            return res.status(prep.errorStatus).json({ error: prep.error });
        }

        const amountInPaise = Math.round(prep.totalAmount * 100);
        const order = await razorpay.orders.create({
            amount: amountInPaise,
            currency: 'INR',
            receipt: req.body?.receipt || `cb_${Date.now()}`,
            notes: {
                showId: String(prep.showId),
                userId: prep.userId,
                passes: prep.bookingLabels.join(',')
            }
        });

        await Booking.create({
            showId: prep.showId,
            userId: prep.userId,
            seats: prep.bookingLabels,
            quantity: prep.itemCount,
            amount: prep.baseAmount,
            gst: prep.gst,
            totalAmount: prep.totalAmount,
            paymentMethod: 'razorpay',
            razorpayOrderId: order.id,
            status: 'pending',
            userDetails: prep.userDetails
        });

        res.json({
            id: order.id,
            amount: order.amount,
            currency: order.currency,
            baseAmount: prep.baseAmount,
            gst: prep.gst,
            totalAmount: prep.totalAmount,
            quantity: prep.itemCount
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/bookings/verify-payment - Verify Razorpay signature
router.post('/verify-payment', async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
        if (verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
            return res.json({ message: 'Payment verified successfully', success: true });
        }
        return res.status(400).json({ message: 'Invalid signature', success: false });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/bookings/confirm-booking - Verify signature and confirm pending booking
router.post('/confirm-booking', async (req, res) => {
    try {
        const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;

        if (!verifyRazorpaySignature(razorpayOrderId, razorpayPaymentId, razorpaySignature)) {
            return res.status(400).json({ error: 'Payment signature verification failed.' });
        }

        const result = await finalizeConfirmedBooking({
            razorpayOrderId,
            razorpayPaymentId
        });

        res.json({
            message: 'Booking confirmed',
            bookingId: result.bookingId,
            ticketId: result.ticketId,
            qrCode: result.qrCode
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// POST /api/bookings/webhook - Razorpay Webhook (payment.captured / order.paid)
router.post('/webhook', async (req, res) => {
    try {
        const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (!webhookSecret) {
            return res.status(500).json({ error: 'Webhook secret not configured.' });
        }

        const signature = req.headers['x-razorpay-signature'];
        const rawBody = req.rawBody;
        if (!signature || !rawBody) {
            return res.status(400).json({ error: 'Missing webhook signature or payload.' });
        }

        const expected = crypto
            .createHmac('sha256', webhookSecret)
            .update(rawBody)
            .digest('hex');

        if (!safeCompareHex(String(signature), expected)) {
            return res.status(400).json({ error: 'Invalid webhook signature.' });
        }

        const event = req.body?.event;
        if (event === 'payment.captured' || event === 'order.paid') {
            const paymentEntity = req.body?.payload?.payment?.entity;
            const orderEntity = req.body?.payload?.order?.entity;
            const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;
            const razorpayPaymentId = paymentEntity?.id || '';

            if (razorpayOrderId) {
                await finalizeConfirmedBooking({ razorpayOrderId, razorpayPaymentId });
            }
        }

        res.json({ status: 'ok' });
    } catch (err) {
        console.error('Razorpay webhook error:', err.message);
        res.status(500).json({ error: 'Webhook processing failed.' });
    }
});

// POST /api/bookings/unlock-seats - Manually unlock seats (e.g., on Back/cancel)
router.post('/unlock-seats', async (req, res) => {
    try {
        const { showId, seatNumbers, userId } = req.body;
        if (!mongoose.Types.ObjectId.isValid(showId) || !Array.isArray(seatNumbers) || !userId) {
            return res.status(400).json({ error: 'Invalid unlock parameters.' });
        }

        await Seat.updateMany(
            {
                showId,
                seatNumber: { $in: seatNumbers },
                lockedBy: userId,
                status: 'locked'
            },
            {
                status: 'available',
                lockedBy: null,
                lockedUntil: null
            }
        );

        res.json({ message: 'Seats unlocked successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
