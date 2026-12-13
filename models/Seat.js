const mongoose = require('mongoose');

const SeatSchema = new mongoose.Schema({
    showId: { type: mongoose.Schema.Types.ObjectId, ref: 'Show', required: true },
    seatNumber: { type: String, required: true }, // e.g., "A1"
    status: {
        type: String,
        enum: ['available', 'locked', 'booked'],
        default: 'available'
    },
    lockedBy: { type: String }, // Session ID or User ID
    lockedUntil: { type: Date }
});

// Index for quick lookup and expiry
SeatSchema.index({ showId: 1, seatNumber: 1 }, { unique: true });

module.exports = mongoose.model('Seat', SeatSchema);
