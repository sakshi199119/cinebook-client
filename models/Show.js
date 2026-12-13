const mongoose = require('mongoose');

const ShowSchema = new mongoose.Schema({
    movieId: { type: mongoose.Schema.Types.ObjectId, ref: 'Movie', required: true },
    time: { type: String, required: true }, // e.g., "10:00 AM"
    date: { type: Date, required: true },
    theatre: String,
    ticketPrice: { type: Number, required: true, default: 350 },
    passLabel: { type: String, default: 'General Entry Pass' },
    allInclusive: { type: Boolean, default: true },
    capacity: { type: Number, default: 10000 },
    bookedCount: { type: Number, default: 0 }
});

module.exports = mongoose.model('Show', ShowSchema);
