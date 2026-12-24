/*
 * ============================================================
 * NextGen email relay (TEMPORARY)
 * ============================================================
 * NextGen's server (DigitalOcean) can't use email ports, so it posts its finished emails here
 * and this route sends them from NextGen's OWN Gmail account, never from BlockHub's.
 *
 * .env (all three needed, otherwise the route is off):
 *   NEXTGEN_MAIL_KEY   the same long secret as MAIL_RELAY_KEY on the NextGen server
 *   NEXTGEN_MAIL_USER  punchnextgen@gmail.com
 *   NEXTGEN_MAIL_PASS  that account's Google App Password
 *
 * It is mounted BEFORE the shield in index.js: the shield would read an email's HTML as an attack
 * and could ban NextGen's server. So this route has its own key check and limits.
 * To remove it: delete this file, its line in index.js and the three .env lines.
 * ============================================================
 */
const crypto = require("crypto");
const express = require("express");
const nodemailer = require("nodemailer");

const router = express.Router();

const DAILY_MAX = 450; // Gmail allows about 500 a day
const MINUTE_MAX = 60;
const BAD_KEY_MAX = 20; // wrong keys per address in 15 minutes

const env = (k) => String(process.env[k] || "").trim();
const ready = () => env("NEXTGEN_MAIL_KEY").length >= 32 && env("NEXTGEN_MAIL_USER") && env("NEXTGEN_MAIL_PASS");
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

// A counter that starts again after `ms`
function counter(ms) {
    let from = 0;
    let n = 0;
    return {
        full(max) {
            if (Date.now() - from >= ms) { from = Date.now(); n = 0; }
            return n >= max;
        },
        add() { n += 1; },
    };
}
const today = counter(24 * 60 * 60 * 1000);
const minute = counter(60 * 1000);
const badKeys = new Map();

let transporter = null;
function getTransporter() {
    if (!transporter) {
        // One long-lived connection: Gmail locks an account that logs in again and again
        transporter = nodemailer.createTransport({
            service: "gmail",
            pool: true,
            maxConnections: 1,
            auth: { user: env("NEXTGEN_MAIL_USER"), pass: env("NEXTGEN_MAIL_PASS").replace(/\s/g, "") },
        });
    }
    return transporter;
}

function checkKey(req, res, next) {
    if (!ready()) return res.status(503).json({ message: "The NextGen email relay is not set up." });
    let bad = badKeys.get(req.ip);
    if (bad && bad.full(BAD_KEY_MAX)) return res.status(429).json({ message: "Too many tries. Wait 15 minutes." });
    const given = String(req.headers.authorization || "").replace(/^Bearer /, "");
    if (!crypto.timingSafeEqual(sha(given), sha(env("NEXTGEN_MAIL_KEY")))) {
        if (!bad) {
            if (badKeys.size > 1000) badKeys.clear();
            bad = counter(15 * 60 * 1000);
            bad.full(0);
            badKeys.set(req.ip, bad);
        }
        bad.add();
        return res.status(401).json({ message: "Wrong key." });
    }
    return next();
}

const line = (v, max) => String(v || "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
const isEmail = (v) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(v) && v.length <= 254;

// The key is checked before the body is read
router.post("/", checkKey, express.json({ limit: "500kb" }), async (req, res) => {
    const b = req.body || {};
    const to = line(b.to, 300);
    const subject = line(b.subject, 300);
    const replyTo = line(b.replyTo, 300);
    if (!isEmail(to)) return res.status(400).json({ message: "Send to one email address." });
    if (!subject || typeof b.html !== "string" || !b.html) return res.status(400).json({ message: "subject and html are needed." });
    if (minute.full(MINUTE_MAX)) return res.status(429).json({ message: "Too many emails this minute." });
    if (today.full(DAILY_MAX)) return res.status(429).json({ message: "Today's email limit is reached." });
    minute.add();
    today.add();
    try {
        const unsubscribe = line(b.unsubscribe, 1000);
        await getTransporter().sendMail({
            from: { name: line(b.fromName, 60) || "Punch NextGen", address: env("NEXTGEN_MAIL_USER") }, // always NextGen's account
            to,
            replyTo: isEmail(replyTo) ? replyTo : undefined,
            subject,
            html: b.html,
            text: typeof b.text === "string" ? b.text : undefined,
            headers: /^https:\/\/[^\s<>]+$/.test(unsubscribe) ? { "List-Unsubscribe": `<${unsubscribe}>` } : undefined,
        });
        return res.json({ ok: true });
    } catch (err) {
        console.error("[nextgen mail] not sent:", err.message); // no addresses or contents in the log
        return res.status(502).json({ message: `Gmail did not take it: ${line(err.message, 200)}` });
    }
});

// Not JSON, or too big
router.use((err, req, res, next) => res.status(err.status || 500).json({ message: "The email could not be read." })); // eslint-disable-line no-unused-vars

module.exports = router;
