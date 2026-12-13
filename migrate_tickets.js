const mongoose = require('mongoose');
require('dotenv').config();
const Booking = require('./models/Booking');
const crypto = require('crypto');

mongoose.connect(process.env.MONGODB_URI)
    .then(async () => {
        console.log('Connected to MongoDB for migration...');

        const bookings = await Booking.find({ ticketId: { $exists: false }, status: 'confirmed' });
        console.log(`Found ${bookings.length} bookings to migrate.`);

        for (const booking of bookings) {
            const ticketId = 'CB-' + crypto.randomBytes(4).toString('hex').toUpperCase();
            booking.ticketId = ticketId;
            await booking.save();
            console.log(`Updated booking ${booking._id} with ticketId: ${ticketId}`);
        }

        console.log('Migration complete.');
        process.exit(0);
    })
    .catch(err => {
        console.error('Migration error:', err);
        process.exit(1);
    });
