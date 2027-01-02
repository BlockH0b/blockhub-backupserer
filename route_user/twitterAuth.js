const express = require("express");
const router = express.Router();

const passport = require("../confiq/passport");
const jwt = require("jsonwebtoken");
const user = require("../models/user");
const setAuthCookie = require("../utils/setAuthCookie");
const crypto = require("crypto");
const LoginCode = require("../models/LoginCode");
const { sendOTP } = require("../utils/nodemailer");
const requireAdmin = require("../middlewave/adminAuth");


// ============================================================
// STEP 1 — START TWITTER AUTHENTICATION
// ============================================================

router.get("/auth/twitter", (req, res, next) => {

    const source = req.query.source || "website";
    const telegramToken = req.query.telegramToken || null;

    // --------------------------------------------------------
    // Store OAuth context in the current Express session
    // --------------------------------------------------------

    req.session.twitterSource = source;

    if (source === "telegram" && telegramToken) {
        req.session.telegramToken = telegramToken;
    } else {
        delete req.session.telegramToken;
    }


    // --------------------------------------------------------
    // DEBUG
    // --------------------------------------------------------

    console.log("\n=================================");
    console.log("TWITTER AUTH — START");
    console.log("=================================");

    console.log("Session ID:", req.sessionID);

    console.log("Twitter Source:", req.session.twitterSource);

    console.log(
        "Telegram Token:",
        req.session.telegramToken
    );


    console.log(
        "Session:",
        {
            twitterSource: req.session.twitterSource,
            telegramToken: req.session.telegramToken,
        }
    );

    console.log("=================================\n");


    // --------------------------------------------------------
    // IMPORTANT:
    // Save the session BEFORE sending the user to Twitter
    // --------------------------------------------------------

    req.session.save((err) => {

        if (err) {

            console.error(
                "❌ TWITTER AUTH SESSION SAVE ERROR:",
                err
            );

            return next(err);
        }


        console.log("\n=================================");
        console.log("TWITTER SESSION SAVED");
        console.log("=================================");

        console.log(
            "Session ID:",
            req.sessionID
        );

        console.log(
            "Source:",
            req.session.twitterSource
        );

        console.log(
            "Telegram Token:",
            req.session.telegramToken
        );

        console.log("=================================\n");


        // ----------------------------------------------------
        // Now start Passport Twitter authentication
        // ----------------------------------------------------

        passport.authenticate("twitter")(req, res, next);

    });

});


// ============================================================
// STEP 2 — TWITTER CALLBACK
// ============================================================

router.get(
    "/twitter/callback",

    // --------------------------------------------------------
    // Middleware BEFORE Passport
    // --------------------------------------------------------

    (req, res, next) => {

        console.log("\n=================================");
        console.log("TWITTER CALLBACK — BEFORE PASSPORT");
        console.log("=================================");

        console.log(
            "Session ID:",
            req.sessionID
        );


        console.log(
            "Session:",
            req.session
        );

        console.log(
            "Twitter Source:",
            req.session?.twitterSource
        );

        console.log(
            "Telegram Token:",
            req.session?.telegramToken
        );

        console.log("=================================\n");


        // ----------------------------------------------------
        // IMPORTANT
        //
        // Your old code had:
        //
        // req.session.authSource
        //
        // BUT you saved:
        //
        // req.session.twitterSource
        //
        // So we use twitterSource here.
        // ----------------------------------------------------

        req.oauthContext = {

            source:
                req.session?.twitterSource || "website",

            telegramToken:
                req.session?.telegramToken || null,

        };


        console.log(
            "OAuth context BEFORE Passport:",
            req.oauthContext
        );


        next();

    },


    // --------------------------------------------------------
    // Passport Twitter authentication
    // --------------------------------------------------------

    passport.authenticate("twitter", {

        failureRedirect: "/auth/failure",

    }),


    // --------------------------------------------------------
    // SUCCESS CALLBACK
    // --------------------------------------------------------

    async (req, res) => {

        try {

            console.log("\n=================================");
            console.log("TWITTER CALLBACK — AFTER PASSPORT");
            console.log("=================================");


            // ------------------------------------------------
            // Check authenticated user
            // ------------------------------------------------

            const loggedInUser = req.user;


            if (!loggedInUser) {

                console.error(
                    "❌ Twitter authenticated but req.user is missing"
                );

                return res.redirect(
                    `${process.env.USER_FRONTEND_URL || "http://localhost:5173"}/login`
                );

            }


            console.log(
                "Authenticated BlockHub User:",
                {
                    id: loggedInUser._id,
                    twitterId: loggedInUser.twitterId,
                    twitterHandle: loggedInUser.twitterHandle,
                    email: loggedInUser.email,
                }
            );


            // ------------------------------------------------
            // IMPORTANT
            //
            // Use req.oauthContext because it was captured
            // BEFORE Passport potentially modifies the session.
            // ------------------------------------------------

            const source =
                req.oauthContext?.source ||
                req.session?.twitterSource ||
                "website";


            const telegramToken =
                req.oauthContext?.telegramToken ||
                req.session?.telegramToken ||
                null;


            console.log("\n=================================");
            console.log("OAUTH CONTEXT AFTER PASSPORT");
            console.log("=================================");

            console.log(
                "Source:",
                source
            );

            console.log(
                "Telegram Token:",
                telegramToken
            );

            console.log(
                "Session ID:",
                req.sessionID
            );

            console.log("=================================\n");


            // ------------------------------------------------
            // CREATE JWT
            // ------------------------------------------------

            const token = jwt.sign(

                {
                    id: loggedInUser._id,
                    admin: loggedInUser.admin,
                },

                process.env.JWT_SECRET,

                {
                    expiresIn: "30d",
                }

            );


            // ------------------------------------------------
            // FRONTEND URL
            // ------------------------------------------------

            const frontendUrl =
                process.env.USER_FRONTEND_URL ||
                "http://localhost:5173";


            // ------------------------------------------------
            // DETERMINE REDIRECT
            // ------------------------------------------------

            let redirectBase;


            switch (source) {

                case "academy":

                    redirectBase =
                        `${frontendUrl}/academy/waitlist`;

                    break;


                case "website":

                    redirectBase =
                        `${frontendUrl}/profile`;

                    break;


                case "marketplace":

                    redirectBase =
                        `${frontendUrl}/market`;

                    break;


                case "continueAcademy":

                    redirectBase =
                        `${frontendUrl}/dashboard`;

                    break;


                case "newAcademy":

                    redirectBase =
                        `${frontendUrl}/academy/courses`;

                    break;


                case "telegram":

                    if (!telegramToken) {

                        console.error(
                            "❌ Telegram source but Telegram token is missing."
                        );

                        redirectBase =
                            `${frontendUrl}/profile`;

                    } else {

                        redirectBase =
                            `${frontendUrl}/connect-telegram?token=${encodeURIComponent(
                                telegramToken
                            )}`;

                    }

                    break;


                default:

                    redirectBase =
                        `${frontendUrl}/profile`;

                    break;

            }


            // ------------------------------------------------
            // SET BLOCKHUB JWT COOKIE
            // ------------------------------------------------

            setAuthCookie(res, token);


            // ------------------------------------------------
            // CLEAN ONLY OUR TEMPORARY OAUTH DATA
            // ------------------------------------------------

            delete req.session.twitterSource;

            delete req.session.telegramToken;


            // ------------------------------------------------
            // SAVE CLEANED SESSION
            // ------------------------------------------------

            req.session.save((err) => {

                if (err) {

                    console.error(
                        "❌ Session cleanup error:",
                        err
                    );

                    // Even if cleanup fails, we already have
                    // the redirect URL and JWT cookie.
                }


                console.log("\n=================================");
                console.log("TWITTER AUTH COMPLETE");
                console.log("=================================");

                console.log(
                    "User:",
                    loggedInUser.twitterHandle
                );

                console.log(
                    "Source:",
                    source
                );

                console.log(
                    "Telegram Token:",
                    telegramToken
                );

                console.log(
                    "Session ID:",
                    req.sessionID
                );

                console.log(
                    "Redirecting to:",
                    redirectBase
                );

                console.log("=================================\n");


                return res.redirect(
                    redirectBase
                );

            });

        } catch (err) {

            console.error(
                "❌ Twitter callback error:",
                err
            );


            return res.redirect(
                `${process.env.USER_FRONTEND_URL || "http://localhost:5173"}/login`
            );

        }

    }

);


// ============================================================
// SIGNUP
// ============================================================
// SECURITY: admin only - it can create an account with any email
router.post("/signup", requireAdmin, async (req, res) => {
    try {
        const {
            fullName,
            email,
            interest,
            track,
            profileImage,
            bio,
            description,
            expertise,
            cohortContribution,
            personalDetail,
            linkedinUrl,
            xUrl,
            followersCount,
            followingCount,
            tweetCount,
        } = req.body;

        const uniqueId = Date.now();
        const dummyTwitterId = `demo_${uniqueId}`;

        const userInstance = await user.create({
            fullName,
            email: email || null,

            interest: interest || [],

            track: track || null,

            profileImage: profileImage || null,

            twitterId: dummyTwitterId,

            twitterHandle: xUrl
                ? xUrl.split("/").pop()
                : null,

            xUrl: xUrl || null,

            linkedinUrl: linkedinUrl || null,

            bio: bio || null,

            description: description || null,

            expertise: expertise || [],

            cohortContribution: cohortContribution || null,

            personalDetail: personalDetail || null,

            followersCount: followersCount || 0,
            followingCount: followingCount || 0,
            tweetCount: tweetCount || 0,
        });

        res.status(201).json({
            success: true,
            userInstance,
        });

    } catch (err) {
        console.error("Signup error:", err);

        res.status(500).json({
            success: false,
            message: "Signup failed",
            error: err.message,
        });
    }
});

// ============================================================
// LOGIN
// ============================================================

// Two steps, no password:
//   POST /auth/login          { email }        -> emails a 6-digit code
//   POST /auth/login/verify   { email, code }  -> signs the user in
// (Before, ONE shared password opened every account, admins included.)

const CODE_MINUTES = 10;
const CODE_MAX_TRIES = 5;
const CODE_RESEND_SECONDS = 60;

const cleanEmail = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const hashCode = (email, code) =>
    crypto.createHmac("sha256", process.env.JWT_SECRET).update(`login:${email}:${code}`).digest("hex");

router.post("/login", async (req, res) => {
    // Same answer whether or not the account exists
    const generic = {
        success: true,
        message: "If that email has a BlockHub account, a login code is on its way. Check your inbox and spam.",
    };

    try {
        const email = cleanEmail(req.body?.email);
        if (!email || !email.includes("@")) {
            return res.status(400).json({ success: false, message: "Please enter your email address." });
        }

        const account = await user.findOne({ email }).sort({ _id: 1 }).select("_id").lean();
        if (!account) return res.status(200).json(generic);

        const last = await LoginCode.findOne({ email }).lean();
        if (last && Date.now() - last.sentAt.getTime() < CODE_RESEND_SECONDS * 1000) {
            return res.status(200).json(generic); // one was sent a moment ago
        }

        const code = String(crypto.randomInt(100000, 1000000));
        const now = new Date();
        await LoginCode.findOneAndUpdate(
            { email },
            {
                $set: {
                    user: account._id,
                    codeHash: hashCode(email, code),
                    attempts: 0,
                    sentAt: now,
                    expiresAt: new Date(now.getTime() + CODE_MINUTES * 60 * 1000),
                },
            },
            { upsert: true }
        );
        // Not awaited, so the reply time doesn't show whether the account exists
        sendOTP(email, code);

        return res.status(200).json(generic);
    } catch (err) {
        console.error("Login code error:", err?.message);
        return res.status(500).json({ success: false, message: "Could not send a code. Please try again." });
    }
});

router.post("/login/verify", async (req, res) => {
    const wrong = { success: false, message: "That code is wrong or has expired. Ask for a new one." };

    try {
        const email = cleanEmail(req.body?.email);
        const code = String(req.body?.code || "").trim();
        if (!email || !/^\d{6}$/.test(code)) return res.status(400).json(wrong);

        // Counts the try first, so guesses can't be raced
        const record = await LoginCode.findOneAndUpdate(
            { email, expiresAt: { $gt: new Date() }, attempts: { $lt: CODE_MAX_TRIES } },
            { $inc: { attempts: 1 } },
            { new: true }
        );
        if (!record) return res.status(400).json(wrong);

        const given = Buffer.from(hashCode(email, code));
        const expected = Buffer.from(record.codeHash);
        if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
            return res.status(400).json(wrong);
        }

        // Works once
        const used = await LoginCode.findOneAndDelete({ _id: record._id, codeHash: record.codeHash });
        if (!used) return res.status(400).json(wrong);

        const userInstance = await user.findById(record.user);
        if (!userInstance) return res.status(400).json(wrong);

        const token = jwt.sign(
            { id: userInstance._id, admin: userInstance.admin },
            process.env.JWT_SECRET,
            { expiresIn: "30d" }
        );
        setAuthCookie(res, token);

        return res.status(200).json({
            success: true,
            message: "Login successful",
            user: {
                id: userInstance._id,
                email: userInstance.email,
                admin: userInstance.admin,
            },
        });
    } catch (err) {
        console.error("Login verify error:", err?.message);
        return res.status(500).json({ success: false, message: "Login failed" });
    }
});


// ============================================================
// EXPORT ROUTER
// ============================================================

module.exports = router;