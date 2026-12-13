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

module.exports = mongoose.model('Staff', StaffSchema);
