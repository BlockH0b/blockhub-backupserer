const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const mongoose = require('mongoose');
const path = require('path');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const User = require('../models/user');
const Purchase = require('../models/Purchase');
const { generateCertificate } = require('../utils/certificate');
const notify = require('../services/email/notify');
require('dotenv').config();


const verifyUser = async (req, res, next) => {
    try {
        // ✅ Cookie first
        let token = req.cookies?.token;

        // Optional fallback for mobile/API clients
        if (!token) {
            const authHeader = req.headers.authorization;

            if (authHeader?.startsWith("Bearer ")) {
                token = authHeader.split(" ")[1];
            }
        }

        if (!token) {
            return res.status(401).json({
                success: false,
                message: "Authentication required",
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        // Get fresh user from DB
        const user = await User.findById(decoded.id).select("-password");

        if (!user) {
            return res.status(401).json({
                success: false,
                message: "User not found",
            });
        }

        req.user = user;

        next();

    } catch (err) {
        return res.status(401).json({
            success: false,
            message: "Invalid or expired session",
        });
    }
};


/*
 * Generate + upload the certificate in the background, then email it.
 * Everything is wrapped in try/catch: an error here used to be an
 * unhandled rejection (undefined functions), which crashed the server.
 */
function generateCertificateAsync(enrollmentId) {
    setTimeout(async () => {
        try {
            const enrollment = await Enrollment.findById(enrollmentId)
                .populate("user")
                .populate("course");

            if (!enrollment || !enrollment.user || !enrollment.course) return;

            const { url } = await generateCertificate({
                enrollmentId: enrollment._id,
                name: enrollment.user.fullName,
                course: enrollment.course.name,
                date: enrollment.completedAt,
            });

            enrollment.certificateStatus = "delivered";
            enrollment.certificateUrl = url;
            enrollment.certificateIssuedAt = new Date();
            await enrollment.save();

            notify.courseCompleted(enrollment);
        } catch (error) {
            console.error("Certificate generation failed:", error?.message || error);
            await Enrollment.updateOne(
                { _id: enrollmentId },
                { certificateStatus: "pending" }
            ).catch(() => null);
        }
    }, 1000);
}

const excludedTutorId = "69a9403baad07a476521df9d";

// Never send these to the public: tutorCode is a login code
const PUBLIC_TUTOR = "-tutorCode -earnings -totalCourseSales";

/** Ids of the courses this visitor has joined (nobody signed in = none) */
async function joinedCourseIds(req) {
    try {
        const token = req.cookies?.token;
        if (!token) return new Set();
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (!mongoose.Types.ObjectId.isValid(decoded?.id)) return new Set();
        return new Set((await Enrollment.distinct("course", { user: decoded.id })).map(String));
    } catch {
        return new Set();
    }
}

/**
 * Paid course the visitor hasn't joined: show the outline only, not the
 * lessons themselves. "locked" tells the website to load it again after payment.
 */
function forVisitor(course, joined) {
    const c = course.toObject();
    if (c.pricing?.type !== "paid" || joined.has(String(c._id))) return c;
    c.locked = true;
    c.lessons = (c.lessons || []).map((l) => ({
        _id: l._id,
        title: l.title,
        description: l.description,
        type: l.type,
        quizEnabled: l.quizEnabled,
        content: "",
        files: [],
        quiz: [],
    }));
    return c;
}

// Endpoint to get all courses
router.get('/courses', async (req, res) => {
    try {

        // console.log("starting")

        const courses = await Course.find({
            isPublished: true,
            isDraft: false,
            tutor: { $ne: excludedTutorId } // 👈 EXCLUDE THIS TUTOR
        })


            .populate({
                path: 'tutor',
                select: PUBLIC_TUTOR,
                populate: {
                    path: 'user',
                    select: 'fullName twitterHandle profileImage bio' // adjust based on your user model
                }
            });

        // console.log("ending")

        const joined = await joinedCourseIds(req);
        res.json(courses.map((c) => forVisitor(c, joined)));
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});


// PUBLIC: Get single course by ID (no auth)
router.get("/course/:id", async (req, res) => {
    try {
        const { id } = req.params;

        const course = await Course.findOne({
            _id: id,
            isPublished: true,
            isDraft: false,
            tutor: { $ne: excludedTutorId }
        }).populate({
            path: "tutor",
            select: PUBLIC_TUTOR,
            populate: {
                path: "user",
                select: "fullName twitterHandle profileImage bio"
            }
        });

        if (!course) {
            return res.status(404).json({
                success: false,
                message: "Course not found"
            });
        }

        return res.json({
            success: true,
            data: forVisitor(course, await joinedCourseIds(req))
        });

    } catch (err) {
        return res.status(500).json({
            success: false,
            message: err.message
        });
    }
});


// 🔥 GET USER COURSES
router.get("/user_courses", verifyUser, async (req, res) => {
    try {
        const enrollments = await Enrollment.find({ user: req.user.id })
            .populate({
                path: "course",
                populate: {
                    path: "tutor",
                    select: PUBLIC_TUTOR,
                    populate: {
                        path: "user",
                        select: "fullName twitterHandle profileImage bio",
                    },
                },
            });

        // split into active + completed
        const validEnrollments = enrollments.filter(e => e.course);

        const active = validEnrollments.filter(e => !e.completed);
        const completed = validEnrollments.filter(e => e.completed);

        res.json({
            active: active.map(e => {
                const enrollment = e.toObject();

                return {
                    ...enrollment.course,
                    courseId: enrollment.course._id,

                    completedLessons: enrollment.completedLessons,
                    totalLessons: enrollment.totalLessons,
                    progress: enrollment.progress,
                    completed: enrollment.completed,
                    lastLessonIndex: enrollment.lastLessonIndex,

                    certificateStatus: enrollment.certificateStatus,
                    certificateUrl: enrollment.certificateUrl,
                    certificateIssuedAt: enrollment.certificateIssuedAt,

                    isPaid: true,
                };
            }),

            completed: completed.map(e => {
                const enrollment = e.toObject();

                return {
                    ...enrollment.course,
                    courseId: enrollment.course._id,

                    completedLessons: enrollment.completedLessons,
                    totalLessons: enrollment.totalLessons,
                    progress: enrollment.progress,
                    completed: enrollment.completed,

                    certificateStatus: enrollment.certificateStatus,
                    certificateUrl: enrollment.certificateUrl,
                    certificateIssuedAt: enrollment.certificateIssuedAt,

                    isPaid: true,
                };
            }),
        });

    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});

router.post("/complete-lesson", verifyUser, async (req, res) => {
    const { courseId, lessonIndex } = req.body;

    try {
        const enrollment = await Enrollment.findOne({
            user: req.user.id,
            course: courseId,
        });

        if (!enrollment) {
            return res.status(404).json({ message: "Not enrolled" });
        }

        // prevent duplicates
        if (!enrollment.completedLessons.includes(lessonIndex)) {
            enrollment.completedLessons.push(lessonIndex);
        }

        // safety check
        const total = enrollment.totalLessons || 1;

        // calculate progress ONCE
        const progress =
            (enrollment.completedLessons.length / total) * 100;

        enrollment.progress = Math.min(progress, 100);

        // mark completion
        if (enrollment.completedLessons.length >= total) {
            enrollment.completed = true;
            enrollment.completedAt = new Date();
        }

        enrollment.lastAccessedAt = new Date();

        await enrollment.save();

        return res.json(enrollment);

    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

router.post("/enroll", verifyUser, async (req, res) => {
    try {
        const { courseId } = req.body;

        if (!courseId) {
            return res.status(400).json({ message: "courseId is required" });
        }

        const course = await Course.findById(courseId);
        if (!course) {
            return res.status(404).json({ message: "Course not found" });
        }

        const existing = await Enrollment.findOne({
            user: req.user.id,
            course: courseId,
        });

        if (existing) {
            return res.status(400).json({ message: "Already enrolled" });
        }

        // SECURITY: a paid course needs a confirmed payment
        if (course.pricing?.type === "paid") {
            const paid = await Purchase.exists({
                user: req.user._id,
                item: course._id,
                itemType: "courses",
                paymentStatus: "paid",
            });
            if (!paid) {
                return res.status(402).json({ message: "Please pay for this course to join it." });
            }
        }

        const enrollment = await Enrollment.create({
            user: req.user.id,
            course: courseId,
            totalLessons: course.lessons?.length || 0,
            completedLessons: [],
            progress: 0,
            completed: false,
            lastAccessedAt: new Date(),
        });

        await Course.findByIdAndUpdate(courseId, {
            $inc: { totalEnrollments: 1 }
        });

        notify.courseEnrolled(req.user.id, course);

        return res.status(201).json({
            message: "Enrolled successfully",
            enrollment,
        });

    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});


// PATCH: complete quiz


// The server marks the quiz. Points are given once per lesson.
router.post("/complete-quiz", verifyUser, async (req, res) => {
    try {
        const { courseId, answers } = req.body;
        const lessonIndex = Number(req.body.lessonIndex);

        if (!courseId || !Number.isInteger(lessonIndex) || lessonIndex < 0) {
            return res.status(400).json({ message: "Missing fields" });
        }

        const [enrollment, course] = await Promise.all([
            Enrollment.findOne({ user: req.user.id, course: courseId }),
            Course.findById(courseId).select("lessons").lean(),
        ]);

        if (!enrollment) {
            return res.status(404).json({ message: "Enrollment not found" });
        }

        const questions = course?.lessons?.[lessonIndex]?.quiz || [];
        if (!questions.length) {
            return res.status(400).json({ message: "This lesson has no quiz" });
        }

        const given = Array.isArray(answers) ? answers : [];
        const correct = questions.filter((q, i) => {
            const right = (q.options || []).find((o) => o.isCorrect);
            return right && typeof given[i] === "string" && given[i] === right.text;
        }).length;

        const POINTS_PER_QUESTION = 10;
        let earnedPoints = 0;

        // Only the first try at this lesson's quiz gets points
        const first = await Enrollment.updateOne(
            { _id: enrollment._id, quizCompletedLessons: { $ne: lessonIndex } },
            { $push: { quizCompletedLessons: lessonIndex } }
        );
        if (first.modifiedCount === 1) earnedPoints = correct * POINTS_PER_QUESTION;

        const updatedUser = await User.findByIdAndUpdate(
            req.user.id,
            { $inc: { points: earnedPoints, total_points: earnedPoints, academy_points: earnedPoints } },
            { new: true }
        );

        // progress
        const done = await Enrollment.findOneAndUpdate(
            { _id: enrollment._id },
            { $addToSet: { completedLessons: lessonIndex }, $set: { lastAccessedAt: new Date() } },
            { new: true }
        );
        const total = done.totalLessons || course.lessons.length || 1;
        done.progress = Math.min(100, Math.round((done.completedLessons.length / total) * 100));
        if (done.progress >= 100 && !done.completed) {
            done.completed = true;
            done.completedAt = new Date();
        }
        await done.save();

        return res.json({
            success: true,
            correct,
            total: questions.length,
            earnedPoints,
            newUserPoints: updatedUser?.points,
            progress: done.progress
        });

    } catch (err) {
        console.error("complete-quiz error:", err);
        return res.status(500).json({ message: "Server error" });
    }
});


router.post("/complete_lesson", verifyUser, async (req, res) => {
    try {
        const { courseId, lessonIndex } = req.body;

        if (!courseId || lessonIndex === undefined) {
            return res.status(400).json({ message: "Missing fields" });
        }

        const enrollment = await Enrollment.findOne({
            user: req.user.id,
            course: courseId,
        });

        if (!enrollment) {
            return res.status(404).json({ message: "Not enrolled in course" });
        }

        // prevent duplicate lesson completion
        if (!enrollment.completedLessons.includes(lessonIndex)) {
            enrollment.completedLessons.push(lessonIndex);
        }

        const totalLessons = enrollment.totalLessons || 1;

        // 📊 calculate progress
        const progress = Math.round(
            (enrollment.completedLessons.length / totalLessons) * 100
        );

        enrollment.progress = Math.min(progress, 100);

        // 🎯 mark course complete
        if (enrollment.completedLessons.length >= totalLessons) {
            enrollment.completed = true;
            enrollment.completedAt = new Date();
        }

        enrollment.lastAccessedAt = new Date();

        await enrollment.save();

        return res.json({
            success: true,
            message: "Lesson completed",
            progress: enrollment.progress,
            completedLessons: enrollment.completedLessons,
        });

    } catch (err) {
        console.error("complete_lesson error:", err);
        return res.status(500).json({ message: "Server error" });
    }
});


router.post("/complete_course", verifyUser, async (req, res) => {
    try {
        const { courseId } = req.body;

        if (!courseId) {
            return res.status(400).json({ message: "courseId is required" });
        }

        const enrollment = await Enrollment.findOne({
            user: req.user.id,
            course: courseId,
        });

        if (!enrollment) {
            return res.status(404).json({ message: "Not enrolled in course" });
        }

        // ❌ prevent re-processing
        if (enrollment.completed) {
            return res.json({
                success: true,
                message: "Already completed",
                enrollment,
            });
        }

        // ✅ mark course completion
        enrollment.completed = true;
        enrollment.progress = 100;
        enrollment.completedAt = new Date();

        if (enrollment.totalLessons > 0) {
            enrollment.completedLessons = Array.from(
                { length: enrollment.totalLessons },
                (_, i) => i
            );
        }

        // 🔥 NEW: trigger certificate pipeline
        enrollment.certificateStatus = "processing";

        await enrollment.save();

        // 🚀 ASYNC CERTIFICATE GENERATION (IMPORTANT)
        generateCertificateAsync(enrollment._id);

        const response = {
            courseId: enrollment.course.toString(),
            progress: enrollment.progress,
            completed: enrollment.completed,
            completedLessons: enrollment.completedLessons,
            totalLessons: enrollment.totalLessons,
            lastLessonIndex: enrollment.totalLessons - 1,

            // 🔥 add this
            certificateStatus: enrollment.certificateStatus,
        };

        return res.json({
            success: true,
            message: "Course completed successfully",
            userCourse: response,
        });

    } catch (err) {
        console.error("complete-course error:", err);
        return res.status(500).json({ message: "Server error" });
    }
});


module.exports = router;