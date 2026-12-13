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

ShowSchema.statics.ensureDefaultShow = async function () {
    const count = await this.countDocuments();
    if (count > 0) return;

    const Movie = mongoose.model('Movie');
    const movie = await Movie.create({
        title: 'भव्य क्रिसमस महोत्सव 2026 पुणे',
        description: 'रंगा रंग नागपुरी लाइव शो — One-Day Special Show',
        language: 'Hindi / Nagpuri',
        genre: ['Cultural', 'Live Show', 'Family']
    });

    await this.create({
        movieId: movie._id,
        time: 'सुबह 10:00 से शाम 5:00 बजे तक',
        date: new Date('2026-12-20T10:00:00+05:30'),
        theatre: 'मोतीलाल गोपालदास मथुरावाला स्पोर्ट ग्राउण्ड, बानउडी बाजार',
        ticketPrice: 350,
        passLabel: 'General Entry Pass',
        allInclusive: true,
        capacity: 10000,
        bookedCount: 0
    });
};

module.exports = mongoose.model('Show', ShowSchema);
