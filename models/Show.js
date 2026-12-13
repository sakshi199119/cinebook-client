const mongoose = require('mongoose');

const ShowSchema = new mongoose.Schema({
    movieId: { type: mongoose.Schema.Types.ObjectId, ref: 'Movie', required: true },
    time: { type: String, required: true }, // e.g., "10:00 AM"
    date: { type: Date, required: true },
    theatre: String,
    ticketPrice: { type: Number, required: true, default: 250 }
});

module.exports = mongoose.model('Show', ShowSchema);
