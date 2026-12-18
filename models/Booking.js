const mongoose = require('mongoose');

const BookingSchema = new mongoose.Schema({
    showId: { type: mongoose.Schema.Types.ObjectId, ref: 'Show', required: true },
    userId: { type: String, required: true }, // Or ObjectId if using User model
    seats: [String],
    quantity: { type: Number, default: 1 },
    amount: { type: Number, required: true },
    gst: { type: Number, required: true },
    totalAmount: { type: Number, required: true },
    razorpayOrderId: String,
    razorpayPaymentId: String,
    paymentMethod: { type: String, enum: ['razorpay', 'upi'], default: 'razorpay' },
    utrNumber: { type: String, unique: true, sparse: true },
    status: {
        type: String,
        enum: ['pending', 'pending_verification', 'confirmed', 'cancelled', 'failed'],
        default: 'pending'
    },
    userDetails: {
        name: String,
        phone: String,
        email: String
    },
    ticketId: { type: String, unique: true, sparse: true },
    qrCodeDataURL: String,
    ticketEmailSent: { type: Boolean, default: false },
    isUsed: { type: Boolean, default: false },
    scannedAt: { type: Date, default: null },
    scannedBy: { type: String, default: null }
}, { timestamps: true });

// Indexing for performance and lookup
BookingSchema.index({ razorpayOrderId: 1 });
BookingSchema.index({ userId: 1 });
BookingSchema.index({ status: 1 });

module.exports = mongoose.model('Booking', BookingSchema);
