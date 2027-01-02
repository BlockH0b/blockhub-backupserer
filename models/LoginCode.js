const mongoose = require("mongoose");

/*
 * One-time email login codes (see route_user/twitterAuth.js).
 * Only a hash of the code is stored. Expired codes delete themselves.
 */
const loginCodeSchema = new mongoose.Schema(
    {
        email: { type: String, required: true, unique: true },
        user: { type: mongoose.Schema.Types.ObjectId, ref: "users", required: true },
        codeHash: { type: String, required: true },
        attempts: { type: Number, default: 0 },
        sentAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "login_codes" }
);
loginCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.LoginCode || mongoose.model("LoginCode", loginCodeSchema);
