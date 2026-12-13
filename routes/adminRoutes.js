const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');
const router = express.Router();
const Movie = require('../models/Movie');
const Show = require('../models/Show');
const Seat = require('../models/Seat');
const Booking = require('../models/Booking');
const Staff = require('../models/Staff');
const { authAdmin, authScannerOrAdmin } = require('../middleware/auth');
const jwt = require('jsonwebtoken');

const timingSafeMatch = (provided, expected) => {
    if (typeof provided !== 'string' || typeof expected !== 'string') return false;
    const hashA = crypto.createHash('sha256').update(provided).digest();
    const hashB = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(hashA, hashB);
};

// Login for Admin (env credentials) or Gate Scanner Staff (MongoDB)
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
            await Staff.ensureDefaultGates();
            const staff = await Staff.findOne({ username: normalizedUser, active: true });
            if (staff && staff.verifyPassword(password)) {
                const token = jwt.sign(
                    { username: staff.username, role: 'scanner', gateName: staff.gateName },
                    jwtSecret,
                    { expiresIn: '12h' }
                );
                return res.json({
                    token,
                    role: 'scanner',
                    username: staff.username,
                    gateName: staff.gateName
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
            .sort({ createdAt: -1 })
            .limit(100)
            .populate({ path: 'showId', populate: { path: 'movieId' } });
        res.json(bookings);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/scan-ticket - Admin or Gate Staff scans QR code (atomic one-time redemption)
router.post('/scan-ticket', authScannerOrAdmin, async (req, res) => {
    try {
        const rawId = req.body?.ticketId;
        const ticketId = typeof rawId === 'string' ? rawId.trim() : '';
        if (!ticketId) {
            return res.status(400).json({ error: 'Ticket ID is required.' });
        }

        const query = mongoose.Types.ObjectId.isValid(ticketId)
            ? { $or: [{ ticketId }, { _id: ticketId }] }
            : { ticketId };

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

// GET /api/admin/staff - List gate scanner accounts (Admin only)
router.get('/staff', authAdmin, async (req, res) => {
    try {
        await Staff.ensureDefaultGates();
        const staffList = await Staff.find()
            .select('username gateName role active createdAt')
            .sort({ createdAt: 1 });
        res.json(staffList);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/staff - Create a gate scanner account (Admin only)
router.post('/staff', authAdmin, async (req, res) => {
    try {
        const { username, password, gateName } = req.body || {};
        const cleanUser = typeof username === 'string' ? username.trim().toLowerCase() : '';
        const cleanGate = typeof gateName === 'string' ? gateName.trim() : '';

        if (!cleanUser || cleanUser.length < 3) {
            return res.status(400).json({ error: 'Username must be at least 3 characters.' });
        }
        if (process.env.ADMIN_USERNAME && cleanUser === process.env.ADMIN_USERNAME.trim().toLowerCase()) {
            return res.status(400).json({ error: 'Cannot reuse the main admin username.' });
        }
        if (typeof password !== 'string' || password.length < 6) {
            return res.status(400).json({ error: 'Password must be at least 6 characters.' });
        }
        if (!cleanGate) {
            return res.status(400).json({ error: 'Gate name is required (e.g. Gate 1).' });
        }

        const existing = await Staff.findOne({ username: cleanUser });
        if (existing) {
            return res.status(409).json({ error: 'That username already exists.' });
        }

        const { salt, hash } = Staff.hashPassword(password);
        const created = await Staff.create({
            username: cleanUser,
            passwordHash: hash,
            passwordSalt: salt,
            gateName: cleanGate,
            active: true
        });

        res.status(201).json({
            _id: created._id,
            username: created.username,
            gateName: created.gateName,
            active: created.active
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PATCH /api/admin/staff/:id - Enable/disable or reset password for gate scanner (Admin only)
router.patch('/staff/:id', authAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid staff ID.' });
        }

        const updates = {};
        if (typeof req.body?.active === 'boolean') {
            updates.active = req.body.active;
        }
        if (typeof req.body?.gateName === 'string' && req.body.gateName.trim()) {
            updates.gateName = req.body.gateName.trim();
        }
        if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
            if (req.body.password.length < 6) {
                return res.status(400).json({ error: 'Password must be at least 6 characters.' });
            }
            const { salt, hash } = Staff.hashPassword(req.body.password);
            updates.passwordHash = hash;
            updates.passwordSalt = salt;
        }

        const updated = await Staff.findByIdAndUpdate(id, updates, { new: true })
            .select('username gateName role active');
        if (!updated) {
            return res.status(404).json({ error: 'Staff user not found.' });
        }

        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/admin/staff/:id - Delete a gate scanner account (Admin only)
router.delete('/staff/:id', authAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid staff ID.' });
        }
        await Staff.findByIdAndDelete(id);
        res.json({ message: 'Staff account deleted.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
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
                    passLabel: show.passLabel || 'General Entry Pass',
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
            passLabel = 'General Entry Pass',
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
            passLabel: String(passLabel || 'General Entry Pass').trim(),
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
