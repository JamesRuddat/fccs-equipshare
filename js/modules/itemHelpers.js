// /js/modules/itemHelpers.js
export const CAP_FALLBACK_IMAGE = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg/250px-Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg.png';
export const DEFAULT_CATEGORIES = ["ABU", "OCP", "Blues", "Insignia", "Outerwear", "Headwear", "Boots", "Equipment", "General"];

export const SIZE_PRESETS = {
    sml: { "X-SMALL": 0, "SMALL": 0, "MEDIUM": 0, "LARGE": 0, "XL": 0 },
    hats: { "6": 0, "6 3/8": 0, "6 1/2": 0, "6 5/8": 0, "6 3/4": 0, "6 7/8": 0, "7": 0, "7 1/8": 0, "7 1/4": 0, "7 3/8": 0, "7 1/2": 0, "7 5/8": 0, "7 3/4": 0, "7 7/8": 0, "8": 0 },
    ocp: { "EXTRA SMALL - REGULAR": 0, "SMALL - REGULAR": 0, "SMALL - SHORT": 0, "SMALL - LONG": 0, "MEDIUM - REGULAR": 0, "MEDIUM - SHORT": 0, "MEDIUM - LONG": 0, "LARGE - REGULAR": 0, "LARGE - SHORT": 0, "LARGE - LONG": 0, "EXTRA LARGE - REGULAR": 0, "EXTRA LARGE - LONG": 0 },
    female: { "2R": 0, "4R": 0, "6R": 0, "8R": 0, "10R": 0, "12R": 0, "14R": 0, "16R": 0, "18R": 0 },
    shirts: { "14.5 / 32-33": 0, "15 / 32-33": 0, "15.5 / 32-33": 0, "15.5 / 34-35": 0, "16 / 32-33": 0, "16 / 34-35": 0, "16.5 / 34-35": 0, "17 / 34-35": 0 }
};

export function formatLocationCode(input) {
    if (!input) return "";
    const cleaned = String(input).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (/^[A-Z]{2}\d{2}$/.test(cleaned)) {
        return `${cleaned.slice(0, 2)}-${cleaned.slice(2)}`;
    }
    return input.toUpperCase().trim();
}

export function isValidLocationCode(code) {
    return /^[A-Z]{2}-\d{2}$/.test(code);
}

export function formatSizeDisplay(sizeKey) {
    return sizeKey === "OS" ? "One Size" : sizeKey;
}

export function formatQtyDisplay(qty, item) {
    const count = parseInt(qty, 10) || 0;
    if (!item?.soldInPairs) return `${count}`;
    const pairs = Math.floor(count / 2);
    const remainder = count % 2;
    if (pairs === 0 && remainder === 1) return '1 single';
    if (remainder === 1) return `${pairs} ${pairs === 1 ? 'pair' : 'pairs'} + 1 single`;
    return `${pairs} ${pairs === 1 ? 'pair' : 'pairs'}`;
}

export function getItemCategories(item) {
    if (Array.isArray(item.categories)) return item.categories.filter(Boolean);
    return [item.categories || item.category].filter(Boolean);
}

export function isCustomCategoryItem(item) {
    return getItemCategories(item).some(c => String(c).trim().toLowerCase() === 'custom');
}