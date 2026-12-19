const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');
const router = express.Router();
const Movie = require('../models/Movie');
const Show = require('../models/Show');
const Seat = require('../models/Seat');
const Booking = require('../models/Booking');
const { authAdmin, authScannerOrAdmin } = require('../middleware/auth');
const jwt = require('jsonwebtoken');
const { finalizeConfirmedBooking } = require('../services/bookingConfirmationService');
const { sendBookingEmail } = require('../services/emailService');

const timingSafeMatch = (provided, expected) => {
    if (typeof provided !== 'string' || typeof expected !== 'string') return false;
    const hashA = crypto.createHash('sha256').update(provided).digest();
    const hashB = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(hashA, hashB);
};

// Backend-only Gate Scanner accounts (configurable via Hostinger env vars)
const getGateAccounts = () => [
    {
        gateName: 'Gate 1',
        username: (process.env.GATE1_USERNAME || 'gate1').trim().toLowerCase(),
        password: process.env.GATE1_PASSWORD || 'Gate1#2026'
    },
    {
        gateName: 'Gate 2',
        username: (process.env.GATE2_USERNAME || 'gate2').trim().toLowerCase(),
        password: process.env.GATE2_PASSWORD || 'Gate2#2026'
    },
    {
        gateName: 'Gate 3',
        username: (process.env.GATE3_USERNAME || 'gate3').trim().toLowerCase(),
        password: process.env.GATE3_PASSWORD || 'Gate3#2026'
    }
];

// Login for Admin (env credentials) or Gate Scanner Staff (backend-configured)
router.post('/login', async (req, res) => {
    try {
        const adminUser = process.env.ADMIN_USERNAME;
        const adminPass = process.env.ADMIN_PASSWORD;
        const jwtSecret = process.env.JWT_SECRET;

        if (!adminUser || !adminPass || !jwtSecret) {
            return res.status(500).json({ error: 'Admin authentication is not configured on the server.' });
        }

        const { username, password } = req.body || {};
        if (timingSafeMatch(username, adminUser) && timingSafeMatch(password, adminPass)) {
            const token = jwt.sign(
                { username: adminUser, role: 'admin', gateName: 'Admin' },
                jwtSecret,
                { expiresIn: '12h' }
            );
            return res.json({ token, role: 'admin', username: adminUser, gateName: 'Admin' });
        }

        const normalizedUser = typeof username === 'string' ? username.trim().toLowerCase() : '';
        if (normalizedUser && typeof password === 'string') {
            const matchedGate = getGateAccounts().find(
                g => timingSafeMatch(normalizedUser, g.username) && timingSafeMatch(password, g.password)
            );
            if (matchedGate) {
                const token = jwt.sign(
                    { username: matchedGate.username, role: 'scanner', gateName: matchedGate.gateName },
                    jwtSecret,
                    { expiresIn: '12h' }
                );
                return res.json({
                    token,
                    role: 'scanner',
                    username: matchedGate.username,
                    gateName: matchedGate.gateName
                });
            }
        }

        return res.status(401).json({ error: 'Invalid credentials' });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/me - Current authenticated user profile
router.get('/me', authScannerOrAdmin, (req, res) => {
    res.json({
        username: req.admin.username,
        role: req.admin.role,
        gateName: req.admin.gateName || (req.admin.role === 'admin' ? 'Admin' : 'Gate')
    });
});

// GET /api/admin/bookings - View recent bookings (Admin only)
router.get('/bookings', authAdmin, async (req, res) => {
    try {
        const bookings = await Booking.find()
            .select('-qrCodeDataURL')
            .sort({ createdAt: -1 })
            .limit(100)
            .populate({ path: 'showId', populate: { path: 'movieId' } });
        res.json(bookings);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/upi-pending - List UPI payments awaiting Admin verification (Admin only)
router.get('/upi-pending', authAdmin, async (req, res) => {
    try {
        const pending = await Booking.find({
            paymentMethod: 'upi',
            status: { $in: ['pending_verification', 'pending'] }
        })
            .select('_id userDetails.name userDetails.email userDetails.phone seats quantity totalAmount createdAt status')
            .sort({ createdAt: -1 })
            .limit(100);
        pending.sort((a, b) => {
            if (a.status === b.status) return 0;
            return a.status === 'pending_verification' ? -1 : 1;
        });
        res.json(pending);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/upi-approve/:id - Approve UPI payment, generate E-Ticket QR, and email customer
router.post('/upi-approve/:id', authAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid booking ID.' });
        }

        const existing = await Booking.findById(id);
        if (!existing) {
            return res.status(404).json({ error: 'Booking not found.' });
        }
        if (existing.status === 'cancelled' || existing.status === 'failed') {
            return res.status(400).json({ error: 'Booking is already rejected/cancelled.' });
        }

        const result = await finalizeConfirmedBooking({
            bookingId: existing._id,
            razorpayPaymentId: existing.razorpayPaymentId || `UPI-APPROVED:${req.admin.username}`
        });

        res.json({
            message: result.emailSent
                ? 'Payment approved and E-Ticket emailed.'
                : 'Payment approved and E-Ticket issued (email not delivered — check SMTP settings).',
            bookingId: result.bookingId,
            ticketId: result.ticketId,
            emailSent: Boolean(result.emailSent)
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// POST /api/admin/resend-email/:id - Resend confirmed E-Ticket email (Admin only)
router.post('/resend-email/:id', authAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid booking ID.' });
        }

        const booking = await Booking.findById(id).populate({
            path: 'showId',
            populate: { path: 'movieId' }
        });
        if (!booking || booking.status !== 'confirmed' || !booking.ticketId) {
            return res.status(404).json({ error: 'Confirmed booking not found.' });
        }

        let qrCodeDataURL = booking.qrCodeDataURL;
        if (!qrCodeDataURL) {
            const QRCode = require('qrcode');
            qrCodeDataURL = await QRCode.toDataURL(booking.ticketId, {
                width: 260,
                margin: 2,
                errorCorrectionLevel: 'M'
            });
            await Booking.updateOne({ _id: booking._id }, { qrCodeDataURL });
        }

        const emailSent = await sendBookingEmail({
            bookingId: booking._id,
            ticketId: booking.ticketId,
            userDetails: booking.userDetails,
            movieTitle: booking.showId?.movieId?.title || 'भव्य क्रिसमस महोत्सव 2026 पुणे',
            time: booking.showId?.time || '',
            seats: booking.seats,
            totalAmount: booking.totalAmount,
            razorpayPaymentId: booking.razorpayPaymentId,
            qrCodeDataURL
        });

        if (emailSent) {
            await Booking.updateOne({ _id: booking._id }, { ticketEmailSent: true });
            return res.json({ message: 'Ticket email sent successfully.', emailSent: true });
        }

        return res.status(502).json({
            error: 'Email delivery failed. Check SMTP_HOST/SMTP_USER/SMTP_PASS/EMAIL_FROM on your server.',
            emailSent: false
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/upi-reject/:id - Reject unpaid UPI submission
router.post('/upi-reject/:id', authAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid booking ID.' });
        }

        const updated = await Booking.findOneAndUpdate(
            { _id: id, status: { $in: ['pending', 'pending_verification'] } },
            { status: 'cancelled' },
            { new: true }
        );

        if (!updated) {
            return res.status(404).json({ error: 'Pending booking not found or already confirmed.' });
        }

        res.json({ message: 'Booking rejected.', bookingId: updated._id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/scan-ticket - Gate Staff or Admin scans QR code (atomic one-time redemption)
router.post('/scan-ticket', authScannerOrAdmin, async (req, res) => {
    try {
        const rawId = req.body?.ticketId;
        const cleanedId = typeof rawId === 'string' ? rawId.trim().replace(/^#/, '') : '';
        if (!cleanedId) {
            return res.status(400).json({ error: 'Ticket ID is required.' });
        }

        const query = mongoose.Types.ObjectId.isValid(cleanedId)
            ? { $or: [{ ticketId: cleanedId.toUpperCase() }, { _id: cleanedId }] }
            : { ticketId: cleanedId.toUpperCase() };

        const existing = await Booking.findOne(query).populate({
            path: 'showId',
            populate: { path: 'movieId' }
        });

        if (!existing) {
            return res.status(404).json({ error: 'Invalid Ticket' });
        }

        if (existing.status !== 'confirmed') {
            return res.status(400).json({ error: 'Ticket is not confirmed/paid' });
        }

        const scannerLabel = req.admin.gateName
            ? `${req.admin.gateName} (${req.admin.username})`
            : req.admin.username;

        const updated = await Booking.findOneAndUpdate(
            { _id: existing._id, status: 'confirmed', isUsed: false },
            { isUsed: true, scannedAt: new Date(), scannedBy: scannerLabel },
            { new: true }
        ).populate({
            path: 'showId',
            populate: { path: 'movieId' }
        });

        if (!updated) {
            return res.status(400).json({
                error: 'Ticket Already Used',
                scannedAt: existing.scannedAt,
                scannedBy: existing.scannedBy || 'Previous Scanner',
                details: existing
            });
        }

        res.json({ message: 'Ticket Scanned Successfully', details: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/staff - List backend-configured gate scanner accounts (read-only, Admin only)
router.get('/staff', authAdmin, (req, res) => {
    const accounts = getGateAccounts().map(g => ({
        gateName: g.gateName,
        username: g.username,
        active: true
    }));
    res.json(accounts);
});

// GET /api/admin/shows - List all shows (Admin only)
router.get('/shows', authAdmin, async (req, res) => {
    try {
        await Show.ensureDefaultShow();
        const shows = await Show.find().populate('movieId').sort({ date: 1, _id: 1 });
        const showsWithStats = await Promise.all(
            shows.map(async (show) => {
                const seatDocs = await Seat.countDocuments({ showId: show._id });
                const bookedSeatDocs = await Seat.countDocuments({ showId: show._id, status: 'booked' });
                return {
                    _id: show._id,
                    movieTitle: show.movieId?.title || 'Unknown',
                    time: show.time,
                    date: show.date,
                    theatre: show.theatre,
                    ticketPrice: show.ticketPrice,
                    passLabel: show.passLabel || 'Entry Ticket',
                    allInclusive: show.allInclusive !== false,
                    totalSeats: seatDocs > 0 ? seatDocs : (show.capacity || 10000),
                    bookedSeats: seatDocs > 0 ? bookedSeatDocs : (show.bookedCount || 0)
                };
            })
        );
        res.json(showsWithStats);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/shows - Create a movie/show (pass-based or seat-map)
router.post('/shows', authAdmin, async (req, res) => {
    try {
        const {
            movieTitle,
            time,
            date,
            theatre,
            ticketPrice,
            passMode = true,
            capacity = 10000,
            allInclusive = true,
            passLabel = 'Entry Ticket',
            rows = 6,
            cols = 8
        } = req.body || {};

        if (!movieTitle || !time || !ticketPrice) {
            return res.status(400).json({ error: 'Movie title, show time, and ticket price are required.' });
        }

        const parsedPrice = Number(ticketPrice);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 1) {
            return res.status(400).json({ error: 'Ticket price must be at least ₹1.' });
        }

        const trimmedTitle = String(movieTitle).trim();
        let movie = await Movie.findOne({ title: trimmedTitle });
        if (!movie) {
            movie = await Movie.create({ title: trimmedTitle });
        }

        const show = await Show.create({
            movieId: movie._id,
            time: String(time).trim(),
            date: date ? new Date(date) : new Date(),
            theatre: theatre ? String(theatre).trim() : 'Main Venue',
            ticketPrice: parsedPrice,
            passLabel: String(passLabel || 'Entry Ticket').trim(),
            allInclusive: Boolean(allInclusive),
            capacity: Math.max(Number(capacity) || 10000, 1)
        });

        let seatsCreated = 0;
        if (!passMode) {
            const parsedRows = Math.min(Math.max(Number(rows) || 6, 1), 15);
            const parsedCols = Math.min(Math.max(Number(cols) || 8, 1), 16);
            const seats = [];
            for (let i = 0; i < parsedRows; i++) {
                const rowLabel = String.fromCharCode(65 + i);
                for (let j = 1; j <= parsedCols; j++) {
                    seats.push({
                        showId: show._id,
                        seatNumber: `${rowLabel}${j}`,
                        status: 'available'
                    });
                }
            }
            await Seat.insertMany(seats);
            seatsCreated = seats.length;
        }

        res.status(201).json({
            message: 'Show created successfully',
            showId: show._id,
            seatsCreated
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PATCH /api/admin/shows/:id - Update ticket price or show details
router.patch('/shows/:id', authAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid show ID.' });
        }

        const updates = {};
        if (req.body?.ticketPrice !== undefined) {
            const parsedPrice = Number(req.body.ticketPrice);
            if (!Number.isFinite(parsedPrice) || parsedPrice < 1) {
                return res.status(400).json({ error: 'Ticket price must be at least ₹1.' });
            }
            updates.ticketPrice = parsedPrice;
        }
        if (req.body?.passLabel !== undefined) {
            updates.passLabel = String(req.body.passLabel).trim();
        }
        if (req.body?.time !== undefined) {
            updates.time = String(req.body.time).trim();
        }
        if (req.body?.theatre !== undefined) {
            updates.theatre = String(req.body.theatre).trim();
        }
        if (req.body?.allInclusive !== undefined) {
            updates.allInclusive = Boolean(req.body.allInclusive);
        }
        if (req.body?.capacity !== undefined) {
            const parsedCap = Number(req.body.capacity);
            if (!Number.isFinite(parsedCap) || parsedCap < 1) {
                return res.status(400).json({ error: 'Capacity must be at least 1.' });
            }
            updates.capacity = parsedCap;
        }

        const updated = await Show.findByIdAndUpdate(id, updates, { new: true }).populate('movieId');
        if (!updated) {
            return res.status(404).json({ error: 'Show not found.' });
        }

        res.json({
            message: 'Show updated successfully',
            show: updated
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/admin/shows/:id - Delete a show only if it has no confirmed bookings
router.delete('/shows/:id', authAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid show ID.' });
        }

        const confirmedCount = await Booking.countDocuments({ showId: id, status: 'confirmed' });
        if (confirmedCount > 0) {
            return res.status(400).json({ error: 'Cannot delete a show that already has confirmed bookings.' });
        }

        await Seat.deleteMany({ showId: id });
        await Booking.deleteMany({ showId: id });
        await Show.findByIdAndDelete(id);
        res.json({ message: 'Show deleted successfully.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/reports/income', authAdmin, async (req, res) => {
    try {
        const result = await Booking.aggregate([
            { $match: { status: 'confirmed' } },
            { $group: { _id: null, totalRevenue: { $sum: '$totalAmount' } } }
        ]);
        const revenue = result.length > 0 ? result[0].totalRevenue : 0;
        res.json({ totalRevenue: revenue });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/reports/attendance', authAdmin, async (req, res) => {
    try {
        const totalBooked = await Booking.countDocuments({ status: 'confirmed' });
        const totalUsed = await Booking.countDocuments({ status: 'confirmed', isUsed: true });
        const totalUnused = totalBooked - totalUsed;

        res.json({
            totalBooked,
            totalUsed,
            totalUnused
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
