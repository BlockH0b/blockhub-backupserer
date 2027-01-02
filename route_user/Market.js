const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const mongoose = require('mongoose');
const path = require('path');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const User = require('../models/user');
const Product = require('../models/Product');
require('dotenv').config();
const Seller = require('../models/Seller');


const PUBLIC_SELLER = "-sellerCode -earnings -pendingEarnings -withdrawnEarnings";

// Paid files: show the name and size, not the download link
// (buyers get the link from /user_purchase/my-purchases)
function forPublic(product) {
    const p = product.toObject();
    if (p.pricing?.type === "paid") {
        p.files = (p.files || []).map(({ name, size, type }) => ({ name, size, type }));
    }
    return p;
}

// Endpoint to get all courses
// PUBLIC: Get all published products
router.get("/products", async (req, res) => {
    try {
        const products = await Product.find({
            status: "published",
            visibility: "public",
        })
            .populate({
                path: "seller",
                select: PUBLIC_SELLER,
                populate: {
                    path: "user",
                    select: "fullName twitterHandle profileImage bio",
                },
            })
            .sort({ createdAt: -1 });

        return res.json({
            success: true,
            data: products.map(forPublic),
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message,
        });
    }
});

// PUBLIC: Get single product
// PUBLIC: Get single product by slug
router.get("/product/:slug", async (req, res) => {
    try {
        const { slug } = req.params;

        const product = await Product.findOne({
            slug,
            status: "published",
            visibility: "public",
        }).populate({
            path: "seller",
            select: PUBLIC_SELLER,
            populate: {
                path: "user",
                select: "fullName twitterHandle profileImage bio",
            },
        });

        if (!product) {
            return res.status(404).json({
                success: false,
                message: "Product not found",
            });
        }

        return res.json({
            success: true,
            data: forPublic(product),
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message,
        });
    }
});

// PUBLIC: Get all sellers
router.get("/sellers", async (req, res) => {
    try {
        const sellers = await Seller.find()
            .select(PUBLIC_SELLER)
            .populate({
                path: "user",
                select:
                    "fullName twitterHandle profileImage bio followersCount followingCount isVerified",
            })
            .sort({ totalSales: -1 });

        return res.status(200).json({
            success: true,
            count: sellers.length,
            data: sellers,
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message,
        });
    }
});



module.exports = router;