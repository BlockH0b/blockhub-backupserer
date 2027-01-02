/*
 * Products sold with the simple checkout (/user/create_payment).
 * The price is decided HERE, never by the browser.
 * Keep it the same as Frontend/src/data/jobKit.ts when you change a price.
 */
const KIT_PRODUCTS = {
    "kit_9f3a7c1b82d4": {
        title: "Done-For-You Early Project Package",
        price: 100, // NGN
        isCall: false,
    },
};

const getKitProduct = (id) =>
    typeof id === "string" && Object.prototype.hasOwnProperty.call(KIT_PRODUCTS, id) ? KIT_PRODUCTS[id] : null;

module.exports = { getKitProduct };
