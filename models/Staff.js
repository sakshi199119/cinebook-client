const mongoose = require('mongoose');
const crypto = require('crypto');

const StaffSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    passwordSalt: { type: String, required: true },
    gateName: { type: String, required: true, trim: true },
    role: { type: String, enum: ['scanner'], default: 'scanner' },
    active: { type: Boolean, default: true }
}, { timestamps: true });

StaffSchema.statics.hashPassword = function (password, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return { salt, hash };
};

StaffSchema.methods.verifyPassword = function (password) {
    if (typeof password !== 'string' || !this.passwordHash || !this.passwordSalt) {
        return false;
    }
    const derived = crypto.scryptSync(password, this.passwordSalt, 64);
    const stored = Buffer.from(this.passwordHash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
};

StaffSchema.statics.ensureDefaultGates = async function () {
    const count = await this.countDocuments();
    if (count > 0) return;

    const defaults = [
        { username: 'gate1', gateName: 'Gate 1', password: process.env.GATE1_PASSWORD || 'Gate1#2026' },
        { username: 'gate2', gateName: 'Gate 2', password: process.env.GATE2_PASSWORD || 'Gate2#2026' },
        { username: 'gate3', gateName: 'Gate 3', password: process.env.GATE3_PASSWORD || 'Gate3#2026' }
    ];

    const docs = defaults.map(item => {
        const { salt, hash } = this.hashPassword(item.password);
        return {
            username: item.username,
            gateName: item.gateName,
            passwordHash: hash,
            passwordSalt: salt,
            role: 'scanner',
            active: true
        };
    });

    await this.insertMany(docs);
};

module.exports = mongoose.model('Staff', StaffSchema);
