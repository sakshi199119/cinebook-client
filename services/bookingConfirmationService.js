const crypto = require('crypto');
const QRCode = require('qrcode');
const Booking = require('../models/Booking');
const Seat = require('../models/Seat');
const Show = require('../models/Show');
const { sendBookingEmail } = require('./emailService');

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
            qrCode: existing.qrCodeDataURL,
            emailSent: Boolean(existing.ticketEmailSent)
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

    // Atomic transition to confirmed to prevent duplicate emails/bookings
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
            qrCode: refreshed.qrCodeDataURL,
            emailSent: Boolean(refreshed.ticketEmailSent)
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
        qrCode: qrCodeDataURL,
        emailSent: Boolean(emailSent)
    };
};

module.exports = { finalizeConfirmedBooking };
