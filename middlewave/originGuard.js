const { allowedOrigins } = require("../confiq/origins");

/*
 * Stops other websites from sending requests with a logged-in user's
 * cookies (CSRF). Browsers always send Origin on these requests; servers
 * (webhooks) and mail apps don't, so a missing Origin is let through.
 */
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

module.exports = function originGuard(req, res, next) {
    if (SAFE.has(req.method)) return next();
    if (req.path === "/email/unsubscribe") return next(); // one-click unsubscribe, uses its own signed token
    const origin = req.headers.origin;
    if (!origin || allowedOrigins.includes(origin)) return next();
    console.warn(`[originGuard] blocked ${req.method} ${req.path} from ${String(origin).slice(0, 100)}`);
    return res.status(403).json({ success: false, message: "Request blocked." });
};
