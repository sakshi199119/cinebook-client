const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');
const router = express.Router();
const Movie = require('../models/Movie');
const Show = require('../models/Show');
const Seat = require('../models/Seat');
const Booking = require('../models/Booking');
const authAdmin = require('../middleware/auth');
const jwt = require('jsonwebtoken');

const timingSafeMatch = (provided, expected) => {
    if (typeof provided !== 'string' || typeof expected !== 'string') return false;
    const hashA = crypto.createHash('sha256').update(provided).digest();
    const hashB = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(hashA, hashB);
};

// Admin Login (Environment-configured credentials)
router.post('/login', (req, res) => {
    const adminUser = process.env.ADMIN_USERNAME;
    const adminPass = process.env.ADMIN_PASSWORD;
    const jwtSecret = process.env.JWT_SECRET;

    if (!adminUser || !adminPass || !jwtSecret) {
        return res.status(500).json({ error: 'Admin authentication is not configured on the server.' });
    }

    const { username, password } = req.body || {};
    if (timingSafeMatch(username, adminUser) && timingSafeMatch(password, adminPass)) {
        const token = jwt.sign({ username: adminUser, role: 'admin' }, jwtSecret, { expiresIn: '8h' });
        return res.json({ token });
    }

    return res.status(401).json({ error: 'Invalid credentials' });
});

// GET /api/admin/bookings - View recent bookings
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

// POST /api/admin/scan-ticket - Admin scans QR code (atomic one-time redemption)
router.post('/scan-ticket', authAdmin, async (req, res) => {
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

        const updated = await Booking.findOneAndUpdate(
            { _id: existing._id, status: 'confirmed', isUsed: false },
            { isUsed: true, scannedAt: new Date() },
            { new: true }
        ).populate({
            path: 'showId',
            populate: { path: 'movieId' }
        });

        if (!updated) {
            return res.status(400).json({
                error: 'Ticket Already Used',
                scannedAt: existing.scannedAt,
                details: existing
            });
        }

        res.json({ message: 'Ticket Scanned Successfully', details: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/shows - List all shows
router.get('/shows', authAdmin, async (req, res) => {
    try {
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

// POST /api/admin/shows - Create a movie/show and generate seats
router.post('/shows', authAdmin, async (req, res) => {
    try {
        const { movieTitle, time, date, theatre, ticketPrice, rows = 6, cols = 8 } = req.body || {};
        if (!movieTitle || !time || !ticketPrice) {
            return res.status(400).json({ error: 'Movie title, show time, and ticket price are required.' });
        }

        const parsedPrice = Number(ticketPrice);
        const parsedRows = Math.min(Math.max(Number(rows) || 6, 1), 15);
        const parsedCols = Math.min(Math.max(Number(cols) || 8, 1), 16);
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
            theatre: theatre ? String(theatre).trim() : 'Main Screen',
            ticketPrice: parsedPrice
        });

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

        res.status(201).json({
            message: 'Show created successfully',
            showId: show._id,
            seatsCreated: seats.length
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
