require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const bookingRoutes = require('./routes/bookingRoutes');
const adminRoutes = require('./routes/adminRoutes');

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security Headers
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (process.env.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
});

// Simple In-Memory Rate Limiter (zero external dependencies)
const createRateLimiter = ({ windowMs, max }) => {
    const hits = new Map();
    return (req, res, next) => {
        const now = Date.now();
        const key = `${req.ip}:${req.baseUrl}${req.path}`;
        const entry = hits.get(key);
        if (!entry || entry.resetAt <= now) {
            hits.set(key, { count: 1, resetAt: now + windowMs });
            return next();
        }
        entry.count += 1;
        if (entry.count > max) {
            return res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
        }
        return next();
    };
};

// Middleware (preserve rawBody for Razorpay webhook signature verification)
app.use(cors());
app.use(express.json({
    limit: '1mb',
    verify: (req, res, buf) => {
        if (req.originalUrl.startsWith('/api/bookings/webhook')) {
            req.rawBody = buf;
        }
    }
}));

// Cached DB connection helper (supports both Render persistent server and serverless)
let dbPromise = null;
const connectDB = async () => {
    if (mongoose.connection.readyState === 1) return;
    if (!process.env.MONGODB_URI) {
        throw new Error('MONGODB_URI environment variable is not set.');
    }
    if (!dbPromise) {
        dbPromise = mongoose.connect(process.env.MONGODB_URI).catch(err => {
            dbPromise = null;
            throw err;
        });
    }
    await dbPromise;
};

app.use('/api', async (req, res, next) => {
    try {
        await connectDB();
        next();
    } catch (err) {
        console.error('MongoDB connection error:', err.message);
        res.status(503).json({ error: 'Database unavailable. Please try again.' });
    }
});

// Rate-limit sensitive endpoints
app.use('/api/admin/login', createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 }));
app.use('/api/bookings/lock-seats', createRateLimiter({ windowMs: 60 * 1000, max: 30 }));
app.use('/api/bookings/create-order', createRateLimiter({ windowMs: 60 * 1000, max: 20 }));
app.use('/api/bookings/create-upi-order', createRateLimiter({ windowMs: 60 * 1000, max: 20 }));
app.use('/api/bookings/confirm-upi', createRateLimiter({ windowMs: 60 * 1000, max: 20 }));

// Routes
app.use('/api/bookings', bookingRoutes);
app.use('/api/admin', adminRoutes);

// Health Check
app.get('/health', async (req, res) => {
    try {
        await connectDB();
        res.status(200).json({ status: 'ok', db: 'connected' });
    } catch (err) {
        res.status(503).json({ status: 'degraded', db: 'disconnected' });
    }
});

// Serve Admin Dashboard & Gate Scanner
app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'admin.html'));
});

app.get('/scanner', (req, res) => {
    res.sendFile(path.join(__dirname, 'admin.html'));
});

// Serve static frontend assets (avoid exposing server/package files)
app.use(express.static(path.join(__dirname), {
    index: 'index.html',
    dotfiles: 'ignore'
}));

// Start server when run directly (Render / local)
if (require.main === module) {
    connectDB()
        .then(() => {
            console.log('Connected to MongoDB');
            app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
        })
        .catch(err => {
            console.error('Startup MongoDB connection error:', err.message);
            process.exit(1);
        });
}

module.exports = app;
