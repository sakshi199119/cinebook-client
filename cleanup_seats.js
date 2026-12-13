require('dotenv').config();
const mongoose = require('mongoose');
const Seat = require('./models/Seat');

async function resetSeats() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log('Connected to MongoDB');

        const result = await Seat.updateMany(
            {},
            { status: 'available', lockedBy: null, lockedUntil: null }
        );

        console.log(`Successfully reset ${result.modifiedCount} seats to available.`);
        process.exit(0);
    } catch (err) {
        console.error('Error resetting seats:', err);
        process.exit(1);
    }
}

resetSeats();
