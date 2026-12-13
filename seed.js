require('dotenv').config();
const mongoose = require('mongoose');
const Movie = require('./models/Movie');
const Show = require('./models/Show');
const Seat = require('./models/Seat');

const seedData = async () => {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log('Connected for seeding...');

        // Clear existing data
        await Movie.deleteMany({});
        await Show.deleteMany({});
        await Seat.deleteMany({});

        // Create a Movie
        const movie = await Movie.create({
            title: "AVATAR: THE WAY OF WATER",
            description: "Jake Sully lives with his newfound family formed on the extrasolar moon Pandora.",
            duration: 192,
            language: "English",
            genre: ["Action", "Adventure", "Fantasy"],
            posterUrl: "https://example.com/poster.jpg"
        });

        // Create Shows
        const shows = await Show.create([
            { movieId: movie._id, time: "10:00 AM", date: new Date(), theatre: "Cinema 1" },
            { movieId: movie._id, time: "01:30 PM", date: new Date(), theatre: "Cinema 1" },
            { movieId: movie._id, time: "05:00 PM", date: new Date(), theatre: "Cinema 1" },
            { movieId: movie._id, time: "08:30 PM", date: new Date(), theatre: "Cinema 1" }
        ]);

        // Create Seats for each show
        for (const show of shows) {
            const seats = [];
            const ROWS = 6;
            const COLS = 8;
            for (let i = 0; i < ROWS; i++) {
                const rowLabel = String.fromCharCode(65 + i);
                for (let j = 1; j <= COLS; j++) {
                    seats.push({
                        showId: show._id,
                        seatNumber: `${rowLabel}${j}`,
                        status: 'available'
                    });
                }
            }
            await Seat.insertMany(seats);
        }

        console.log('Seeding complete!');
        process.exit();
    } catch (err) {
        console.error('Seeding failed:', err);
        process.exit(1);
    }
};

seedData();
