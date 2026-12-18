// /js/firebase-db.js - Clean Data Access Layer with Atomic Dual-List Inventory & In-Place Read Caching
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
    initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
    collection, doc, setDoc, getDoc, updateDoc, deleteDoc,
    addDoc, getDocs, query, where, or, and, serverTimestamp, runTransaction, writeBatch,
    increment
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";
import {
    getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
    GoogleAuthProvider, signInWithPopup, sendPasswordResetEmail, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";

const firebaseConfig = {
    apiKey: "AIzaSyBVW7YEih-nk_jNOiblY8tZOQRHU28bEX0",
    authDomain: "squadron-innovatory.firebaseapp.com",
    projectId: "squadron-innovatory",
    storageBucket: "squadron-innovatory.firebasestorage.app",
    messagingSenderId: "937800647620",
    appId: "1:937800647620:web:e4a192d2905d4a0ab15a91",
    measurementId: "G-YRW7ZCNXRY"
};

// Initialize Firebase App with Multi-Tab IndexedDB Persistence
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(app, {
    localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
    })
});

const supplyRef = collection(db, "supply");
const usersRef = collection(db, "users");
const issuesRef = collection(db, "issues");
const supplyLogsRef = collection(db, "supply_logs");

/* --- SMART READ CACHE (IN-PLACE PATCHING + TTL) --- */
const SUPPLY_CACHE_KEY = 'equipshare_supply_cache_v3';
const SUPPLY_PUBLIC_CACHE_KEY = 'equipshare_supply_public_cache_v1';
const SUPPLY_CACHE_TTL_MS = 5 * 60 * 1000;
const PROFILE_CACHE_PREFIX = 'equipshare_profile_';
const PROFILE_CACHE_TTL_MS = 10 * 60 * 1000;
const USERS_CACHE_KEY = 'equipshare_users_cache_v1';

let inflightSupplyPromise = null;
let inflightPublicSupplyPromise = null;
let inflightUsersPromise = null;

export function invalidateSupplyCache() {
    inflightSupplyPromise = null;
    inflightPublicSupplyPromise = null;
    try {
        sessionStorage.removeItem(SUPPLY_CACHE_KEY);
        sessionStorage.removeItem(SUPPLY_PUBLIC_CACHE_KEY);
        sessionStorage.removeItem('equipshare_supply_cache_v2');
        localStorage.removeItem('equipshare_supply_cache_v1');
    } catch { /* ignore storage errors */ }
}

export function getCachedSupplySnapshot() {
    try {
        const raw = sessionStorage.getItem(SUPPLY_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed?.items) ? parsed.items : null;
    } catch {
        return null;
    }
}

function readCachedSupply() {
    try {
        const raw = sessionStorage.getItem(SUPPLY_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.items) && (Date.now() - parsed.timestamp) < SUPPLY_CACHE_TTL_MS) {
            return parsed.items;
        }
    } catch { /* ignore parse errors */ }
    return null;
}

function writeCachedSupply(items) {
    try {
        sessionStorage.setItem(SUPPLY_CACHE_KEY, JSON.stringify({
            timestamp: Date.now(),
            items
        }));
    } catch { /* ignore quota errors */ }
}

function patchSupplyCacheItem(itemId, updaterFn) {
    const cached = getCachedSupplySnapshot();
    if (!cached) return;

    const idx = cached.findIndex(i => i.id === itemId);
    if (idx === -1) return;

    const updated = updaterFn({ ...cached[idx] });
    if (updated === null) {
        cached.splice(idx, 1);
    } else {
        cached[idx] = updated;
    }
    writeCachedSupply(cached);
}

export const normalizeSizeKey = (size) => {
    const clean = String(size || "OS").toUpperCase().trim();
    return (!clean || clean === "ONE SIZE") ? "OS" : clean;
};

const parseArray = (input) => {
    if (Array.isArray(input)) return input.map(s => String(s).trim()).filter(Boolean);
    if (typeof input === 'string' && input.trim()) {
        return input.split(',').map(s => s.trim()).filter(Boolean);
    }
    return [];
};

const parseStock = (stockInput, defaultQuantity = 1) => {
    if (stockInput && typeof stockInput === 'object' && !Array.isArray(stockInput)) {
        const cleanStock = {};
        Object.keys(stockInput).forEach(size => {
            const qty = parseInt(stockInput[size], 10);
            if (!isNaN(qty) && qty >= 0) {
                const key = normalizeSizeKey(size);
                cleanStock[key] = (cleanStock[key] || 0) + qty;
            }
        });
        return Object.keys(cleanStock).length > 0 ? cleanStock : { "OS": defaultQuantity };
    }

    const qty = parseInt(stockInput, 10);
    return { "OS": !isNaN(qty) && qty >= 0 ? qty : defaultQuantity };
};

export const getTotalQuantity = (stockMap) => {
    if (!stockMap || typeof stockMap !== 'object') return 0;
    return Object.values(stockMap).reduce((sum, q) => sum + (parseInt(q, 10) || 0), 0);
};

/* --- AUDIT LOG & LOW STOCK ALERTS --- */

function getCurrentMonthKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export async function logSupplyEvent({ action, itemId, locationCode, title, size = "OS", qty = 1, price = 0, note = "" }) {
    try {
        await addDoc(supplyLogsRef, {
            action,
            supplyItemId: itemId || "",
            locationCode: locationCode || "",
            title: title || "Untitled Item",
            size,
            qty: Math.max(1, parseInt(qty, 10) || 1),
            price: parseFloat(price) || 0,
            note,
            monthKey: getCurrentMonthKey(),
            timestamp: serverTimestamp()
        });
    } catch (err) {
        console.warn("Supply audit log skipped:", err);
    }
}

export async function sendLowStockAlertIfNeeded(itemData, previousStockMap, newStockMap) {
    const threshold = parseInt(itemData?.lowStockThreshold, 10);
    if (!threshold || threshold <= 0) return;

    const prevTotal = getTotalQuantity(previousStockMap);
    const newTotal = getTotalQuantity(newStockMap);

    // Only email when stock actually CROSSES below the threshold
    if (prevTotal < threshold || newTotal >= threshold) return;

    const sizeBreakdown = Object.entries(newStockMap || {})
        .map(([sz, qty]) => `${sz}: ${qty}`)
        .join(', ');

    const payload = new URLSearchParams({
        'form-name': 'low-stock-alert',
        item_title: itemData.title || 'Untitled Item',
        location_code: itemData.locationCode || 'N/A',
        current_stock: String(newTotal),
        threshold: String(threshold),
        size_breakdown: sizeBreakdown,
        message: `${itemData.title} (${itemData.locationCode || 'N/A'}) dropped to ${newTotal} total in stock (alert threshold: below ${threshold}). Breakdown: ${sizeBreakdown}`
    });

    try {
        await fetch('/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: payload.toString()
        });
    } catch (err) {
        console.warn("Could not send low stock alert email:", err);
    }
}

/* --- LIST 1: SUPPLY / INVENTORY MANAGEMENT (`supply` collection) --- */

export async function createSupplyItem(itemData) {
    const stockMap = parseStock(itemData.stock, itemData.quantity || 1);
    const totalQty = getTotalQuantity(stockMap);

    const initialStatus = itemData.status === "VANGUARD"
        ? "VANGUARD"
        : (totalQty > 0 ? "IN" : "OUT");

    const lowStockThreshold = (itemData.lowStockThreshold === null || itemData.lowStockThreshold === '' || itemData.lowStockThreshold === undefined)
        ? null
        : Math.max(0, parseInt(itemData.lowStockThreshold, 10) || 0);

    const payload = {
        locationCode: (itemData.locationCode || "").toUpperCase().trim(),
        location: itemData.location || "Closet Slot",
        title: itemData.title || "Untitled Item",
        price: parseFloat(itemData.price) || 0,
        lowStockThreshold,
        categories: parseArray(itemData.categories),
        sizes: Object.keys(stockMap),
        stock: stockMap,
        isOneSize: Object.keys(stockMap).length === 1 && Object.keys(stockMap)[0] === "OS",
        status: initialStatus,
        hideFromCatalog: !!itemData.hideFromCatalog,
        soldInPairs: !!itemData.soldInPairs,
        sku: (itemData.sku || "").trim(),
        variantId: (itemData.variantId || "").trim(),
        vanguardUrl: itemData.vanguardUrl || "",
        image: itemData.image || "",
        createdAt: serverTimestamp()
    };

    const docRef = await addDoc(supplyRef, payload);

    const cached = getCachedSupplySnapshot();
    if (cached) {
        cached.push({
            id: docRef.id,
            ...payload,
            createdAt: Date.now(),
            totalQuantity: totalQty
        });
        writeCachedSupply(cached);
    }

    return docRef;
}

export async function getSupplyItems(forceRefresh = false) {
    if (!forceRefresh) {
        const cached = readCachedSupply();
        if (cached) return cached;
        if (inflightSupplyPromise) return inflightSupplyPromise;
    }

    inflightSupplyPromise = getDocs(supplyRef)
        .then(snapshot => {
            const items = snapshot.docs.map(d => {
                const data = d.data();
                const stockMap = parseStock(data.stock || { "OS": 1 }, 0);
                return {
                    id: d.id,
                    ...data,
                    stock: stockMap,
                    totalQuantity: getTotalQuantity(stockMap)
                };
            });
            writeCachedSupply(items);
            return items;
        })
        .finally(() => {
            inflightSupplyPromise = null;
        });

    return inflightSupplyPromise;
}

export async function getSupplyItemByCode(code) {
    const cleanCode = String(code || "").toUpperCase().trim();
    if (!cleanCode) return null;

    const cached = getCachedSupplySnapshot();
    if (cached) {
        const found = cached.find(i => (i.locationCode || "").toUpperCase() === cleanCode);
        if (found) return found;
    }

    const q = query(supplyRef, where("locationCode", "==", cleanCode));
    const snap = await getDocs(q);
    if (snap.empty) return null;

    const d = snap.docs[0];
    const data = d.data();
    const stockMap = parseStock(data.stock || { "OS": 1 }, 0);
    return {
        id: d.id,
        ...data,
        stock: stockMap,
        totalQuantity: getTotalQuantity(stockMap)
    };
}

export async function getPublicSupplyItems(forceRefresh = false) {
    if (!forceRefresh) {
        const cachedFull = readCachedSupply();
        if (cachedFull) return cachedFull.filter(i => !i.hideFromCatalog);
        try {
            const raw = sessionStorage.getItem(SUPPLY_PUBLIC_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.items) && (Date.now() - parsed.timestamp) < SUPPLY_CACHE_TTL_MS) {
                    return parsed.items;
                }
            }
        } catch { /* ignore */ }
        if (inflightPublicSupplyPromise) return inflightPublicSupplyPromise;
    }

    const q = query(supplyRef, where("hideFromCatalog", "==", false));
    inflightPublicSupplyPromise = getDocs(q)
        .then(snapshot => {
            const items = snapshot.docs.map(d => {
                const data = d.data();
                const stockMap = parseStock(data.stock || { "OS": 1 }, 0);
                return {
                    id: d.id,
                    ...data,
                    stock: stockMap,
                    totalQuantity: getTotalQuantity(stockMap)
                };
            });
            try {
                sessionStorage.setItem(SUPPLY_PUBLIC_CACHE_KEY, JSON.stringify({
                    timestamp: Date.now(),
                    items
                }));
            } catch { /* ignore */ }
            return items;
        })
        .finally(() => {
            inflightPublicSupplyPromise = null;
        });

    return inflightPublicSupplyPromise;
}

export async function recordItemView(itemId, itemTitle = "") {
    if (!itemId) return;

    // Session guard so the same user clicking/refreshing repeatedly doesn't inflate stats
    const viewKey = `equipshare_viewed_${itemId}`;
    if (sessionStorage.getItem(viewKey)) return;
    sessionStorage.setItem(viewKey, "1");

    try {
        await setDoc(doc(db, "item_stats", itemId), {
            itemId,
            title: itemTitle || "Untitled Item",
            views: increment(1),
            lastViewedAt: serverTimestamp()
        }, { merge: true });
    } catch (err) {
        console.warn("Could not record item view:", err);
    }
}

export async function getPriceHistoryForItem(itemId) {
    if (!itemId) return [];
    const q = query(
        collection(db, "price_history"),
        where("itemId", "==", itemId)
    );
    const snap = await getDocs(q);
    return snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

export async function getSupplyItemById(itemId, forceRefresh = false) {
    if (!itemId) return null;

    if (!forceRefresh) {
        const cached = getCachedSupplySnapshot();
        if (cached) {
            const found = cached.find(i => i.id === itemId);
            if (found) return found;
        }
    }

    const snap = await getDoc(doc(db, "supply", itemId));
    if (!snap.exists()) return null;

    const data = snap.data();
    const stockMap = parseStock(data.stock || { "OS": 1 }, 0);
    return {
        id: snap.id,
        ...data,
        stock: stockMap,
        totalQuantity: getTotalQuantity(stockMap)
    };
}

export async function updateSupplyItem(itemId, updatedData) {
    const itemRef = doc(db, "supply", itemId);
    const cleanPayload = {};

    if (updatedData.locationCode !== undefined) cleanPayload.locationCode = updatedData.locationCode.toUpperCase().trim();
    if (updatedData.location !== undefined) cleanPayload.location = updatedData.location;
    if (updatedData.title !== undefined) cleanPayload.title = updatedData.title;
    if (updatedData.price !== undefined) cleanPayload.price = parseFloat(updatedData.price) || 0;
    if (updatedData.vanguardUrl !== undefined) cleanPayload.vanguardUrl = updatedData.vanguardUrl;
    if (updatedData.image !== undefined) cleanPayload.image = updatedData.image;
    if (updatedData.status !== undefined) cleanPayload.status = updatedData.status;
    if (updatedData.hideFromCatalog !== undefined) cleanPayload.hideFromCatalog = !!updatedData.hideFromCatalog;
    if (updatedData.hideFromCatalog !== undefined) cleanPayload.hideFromCatalog = !!updatedData.hideFromCatalog;
    if (updatedData.soldInPairs !== undefined) cleanPayload.soldInPairs = !!updatedData.soldInPairs;
    if (updatedData.sku !== undefined) cleanPayload.sku = String(updatedData.sku).trim();
    if (updatedData.variantId !== undefined) cleanPayload.variantId = String(updatedData.variantId).trim();
    if (updatedData.lowStockThreshold !== undefined) {
        cleanPayload.lowStockThreshold = (updatedData.lowStockThreshold === null || updatedData.lowStockThreshold === '')
            ? null
            : Math.max(0, parseInt(updatedData.lowStockThreshold, 10) || 0);
    }

    let previousItem = null;
    if (updatedData.stock !== undefined) {
        previousItem = await getSupplyItemById(itemId).catch(() => null);
        const stockMap = parseStock(updatedData.stock, 0);
        cleanPayload.stock = stockMap;
        cleanPayload.sizes = Object.keys(stockMap);
        cleanPayload.isOneSize = Object.keys(stockMap).length === 1 && Object.keys(stockMap)[0] === "OS";

        if (!cleanPayload.status) {
            const totalQty = getTotalQuantity(stockMap);
            cleanPayload.status = totalQty > 0 ? "IN" : "OUT";
        }
    }

    if (updatedData.categories !== undefined) cleanPayload.categories = parseArray(updatedData.categories);

    await updateDoc(itemRef, cleanPayload);

    if (previousItem && cleanPayload.stock) {
        sendLowStockAlertIfNeeded({ ...previousItem, ...cleanPayload }, previousItem.stock, cleanPayload.stock);
    }

    patchSupplyCacheItem(itemId, (existing) => {
        const merged = { ...existing, ...cleanPayload };
        if (cleanPayload.stock) {
            merged.totalQuantity = getTotalQuantity(cleanPayload.stock);
        }
        return merged;
    });
}

export async function deleteSupplyItem(itemId) {
    const itemRef = doc(db, "supply", itemId);
    const snap = await getDoc(itemRef).catch(() => null);
    if (snap?.exists()) {
        const data = snap.data();
        await logSupplyEvent({
            action: "DELETED",
            itemId,
            locationCode: data.locationCode,
            title: data.title,
            qty: getTotalQuantity(data.stock),
            price: data.price
        });
    }
    await deleteDoc(itemRef);
    patchSupplyCacheItem(itemId, () => null);
}

export async function bulkUpsertSupplyItems(itemsArray, { deleteMissing = true } = {}) {
    if (!Array.isArray(itemsArray) || itemsArray.length === 0) {
        return { updated: 0, created: 0, deleted: 0 };
    }

    // Collect every existing ID kept in the incoming spreadsheet / CSV
    const incomingIds = new Set(
        itemsArray
            .map(raw => (raw.id ? String(raw.id).trim() : ""))
            .filter(Boolean)
    );

    const CHUNK_SIZE = 450;
    let updated = 0;
    let created = 0;
    let deleted = 0;

    // 1. Upsert (create / update) all rows present in the incoming array
    for (let i = 0; i < itemsArray.length; i += CHUNK_SIZE) {
        const chunk = itemsArray.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);

        chunk.forEach(raw => {
            const stockMap = parseStock(raw.stock !== undefined ? raw.stock : raw.qty, 0);
            const totalQty = getTotalQuantity(stockMap);
            const sizes = Object.keys(stockMap);

            const status = raw.status === "VANGUARD"
                ? "VANGUARD"
                : (totalQty > 0 ? "IN" : "OUT");

            const rawCats = raw.categories ?? raw.cat ?? raw.category ?? ["General"];
            const categories = parseArray(rawCats);

            const payload = {
                locationCode: (raw.locationCode || "").toUpperCase().trim(),
                location: (raw.location || "Main Supply Closet").trim(),
                title: (raw.title || "Untitled Item").trim(),
                price: parseFloat(raw.price) || 0,
                lowStockThreshold: (raw.lowStockThreshold === null || raw.lowStockThreshold === '' || raw.lowStockThreshold === undefined)
                    ? null
                    : Math.max(0, parseInt(raw.lowStockThreshold, 10) || 0),
                categories: categories.length > 0 ? categories : ["General"],
                sizes,
                stock: stockMap,
                isOneSize: sizes.length === 1 && sizes[0] === "OS",
                status,
                hideFromCatalog: !!raw.hideFromCatalog,
                soldInPairs: !!raw.soldInPairs,
                sku: (raw.sku || "").trim(),
                variantId: (raw.variantId || "").trim(),
                vanguardUrl: (raw.vanguardUrl || "").trim(),
                image: (raw.image || "").trim()
            };

            const existingId = raw.id ? String(raw.id).trim() : "";
            if (existingId) {
                const itemRef = doc(db, "supply", existingId);
                batch.set(itemRef, { ...payload, updatedAt: serverTimestamp() }, { merge: true });
                updated++;
            } else {
                const newRef = doc(supplyRef);
                incomingIds.add(newRef.id);
                batch.set(newRef, { ...payload, createdAt: serverTimestamp() });
                created++;
            }
        });

        await batch.commit();
    }

    // 2. Delete any Firestore supply docs that were removed from the spreadsheet / CSV & log them
    if (deleteMissing) {
        const existingSnap = await getDocs(supplyRef);
        const toDeleteDocs = existingSnap.docs.filter(d => !incomingIds.has(d.id));

        for (let i = 0; i < toDeleteDocs.length; i += CHUNK_SIZE) {
            const batch = writeBatch(db);
            for (const docSnap of toDeleteDocs.slice(i, i + CHUNK_SIZE)) {
                const data = docSnap.data();
                logSupplyEvent({
                    action: "BULK_REMOVED",
                    itemId: docSnap.id,
                    locationCode: data.locationCode,
                    title: data.title,
                    qty: getTotalQuantity(data.stock),
                    price: data.price
                });
                batch.delete(docSnap.ref);
                deleted++;
            }
            await batch.commit();
        }
    }

    invalidateSupplyCache();
    return { updated, created, deleted };
}

/* --- LIST 2: ISSUED EQUIPMENT & PENDING REQUESTS LEDGER (`issues` collection) --- */

export async function issueSupplyItemToMember(itemId, memberData, selectedSize = "OS") {
    const itemRef = doc(db, "supply", itemId);
    const newIssueRef = doc(issuesRef);
    const targetSize = normalizeSizeKey(selectedSize);
    let alertContext = null;
    let latestStock = null;
    let latestStatus = null;

    await runTransaction(db, async (transaction) => {
        const itemDoc = await transaction.get(itemRef);
        if (!itemDoc.exists()) throw new Error("Supply item does not exist.");

        const itemData = itemDoc.data();
        const previousStock = parseStock(itemData.stock || { "OS": 1 }, 0);
        const stockMap = { ...previousStock };

        const currentQty = parseInt(stockMap[targetSize] || 0, 10);
        if (currentQty <= 0) {
            throw new Error(`Size "${targetSize}" is currently out of stock for "${itemData.title}".`);
        }

        stockMap[targetSize] = currentQty - 1;
        const totalRemaining = getTotalQuantity(stockMap);

        let updatedStatus = "IN";
        if (itemData.status === "VANGUARD") {
            updatedStatus = "VANGUARD";
        } else if (totalRemaining === 0) {
            updatedStatus = "OUT";
        }

        latestStock = stockMap;
        latestStatus = updatedStatus;
        alertContext = { itemData, previousStock, stockMap };

        transaction.update(itemRef, {
            stock: stockMap,
            status: updatedStatus,
            lastIssuedToUid: memberData?.uid || null,
            lastIssuedToEmail: memberData?.email ? memberData.email.toLowerCase().trim() : null,
            lastIssuedToName: memberData?.fullName || memberData?.displayName || "Unassigned Member",
            lastIssuedDate: serverTimestamp()
        });

        transaction.set(newIssueRef, {
            supplyItemId: itemId,
            locationCode: itemData.locationCode || "",
            title: itemData.title || "Untitled Item",
            size: targetSize,
            price: parseFloat(itemData.price) || 0,
            issuedToUid: memberData?.uid || null,
            issuedToEmail: memberData?.email ? memberData.email.toLowerCase().trim() : null,
            issuedToName: memberData?.fullName || memberData?.displayName || "Unassigned / General Unit",
            status: "ISSUED",
            issuedAt: serverTimestamp()
        });
    });

    if (alertContext) {
        sendLowStockAlertIfNeeded(alertContext.itemData, alertContext.previousStock, alertContext.stockMap);
    }

    if (latestStock) {
        patchSupplyCacheItem(itemId, (existing) => ({
            ...existing,
            stock: latestStock,
            status: latestStatus,
            totalQuantity: getTotalQuantity(latestStock)
        }));
    }
}

export async function requestSupplyItem(itemId, memberData, selectedSize = "OS") {
    const itemRef = doc(db, "supply", itemId);
    const newRequestRef = doc(issuesRef);
    const targetSize = normalizeSizeKey(selectedSize);
    let alertContext = null;
    let latestStock = null;
    let latestStatus = null;

    await runTransaction(db, async (transaction) => {
        const itemDoc = await transaction.get(itemRef);
        if (!itemDoc.exists()) throw new Error("Item does not exist.");

        const itemData = itemDoc.data();
        const previousStock = parseStock(itemData.stock || { "OS": 1 }, 0);
        const stockMap = { ...previousStock };

        const currentQty = parseInt(stockMap[targetSize] || 0, 10);
        if (currentQty <= 0) {
            throw new Error(`Size "${targetSize}" is out of stock for "${itemData.title}".`);
        }

        stockMap[targetSize] = currentQty - 1;
        const totalRemaining = getTotalQuantity(stockMap);

        const updatedStatus = itemData.status === "VANGUARD"
            ? "VANGUARD"
            : (totalRemaining > 0 ? "IN" : "OUT");

        latestStock = stockMap;
        latestStatus = updatedStatus;
        alertContext = { itemData, previousStock, stockMap };

        transaction.update(itemRef, {
            stock: stockMap,
            status: updatedStatus
        });

        transaction.set(newRequestRef, {
            supplyItemId: itemId,
            locationCode: itemData.locationCode || "",
            title: itemData.title || "Untitled Item",
            size: targetSize,
            price: parseFloat(itemData.price) || 0,
            issuedToUid: memberData?.uid || null,
            issuedToEmail: memberData?.email ? memberData.email.toLowerCase().trim() : null,
            issuedToName: memberData?.fullName || memberData?.displayName || "Member",
            issuedToPhone: memberData?.phone || "",
            status: "REQUESTED",
            requestedAt: serverTimestamp()
        });
    });

    if (alertContext) {
        sendLowStockAlertIfNeeded(alertContext.itemData, alertContext.previousStock, alertContext.stockMap);
    }

    if (latestStock) {
        patchSupplyCacheItem(itemId, (existing) => ({
            ...existing,
            stock: latestStock,
            status: latestStatus,
            totalQuantity: getTotalQuantity(latestStock)
        }));
    }
}

export async function issueSupplyItem(issueRecordId) {
    const issueRef = doc(db, "issues", issueRecordId);
    const issueDoc = await getDoc(issueRef);

    if (!issueDoc.exists()) throw new Error("Request record no longer exists.");
    const issueData = issueDoc.data();

    await updateDoc(issueRef, {
        status: "ISSUED",
        issuedAt: serverTimestamp()
    });

    if (issueData.supplyItemId) {
        try {
            await updateDoc(doc(db, "supply", issueData.supplyItemId), {
                lastIssuedToUid: issueData.issuedToUid || null,
                lastIssuedToEmail: issueData.issuedToEmail || null,
                lastIssuedToName: issueData.issuedToName || "Member",
                lastIssuedDate: serverTimestamp()
            });
        } catch (err) {
            console.warn("Could not update lastIssued metadata on supply item:", err);
        }
    }
}

/* --- IN-FLIGHT WRITE GUARD --- */
let pendingWritesCount = 0;

function warnBeforeUnload(e) {
    e.preventDefault();
    e.returnValue = '';
}

function beginWrite() {
    pendingWritesCount++;
    if (pendingWritesCount === 1) {
        window.addEventListener('beforeunload', warnBeforeUnload);
    }
}

function endWrite() {
    pendingWritesCount = Math.max(0, pendingWritesCount - 1);
    if (pendingWritesCount === 0) {
        window.removeEventListener('beforeunload', warnBeforeUnload);
    }
}

export async function requestSupplyItemsBatch(cartItems, memberData) {
    if (!Array.isArray(cartItems) || cartItems.length === 0) {
        throw new Error("Cart is empty.");
    }

    if (typeof auth.authStateReady === 'function') {
        await auth.authStateReady();
    }
    if (!auth.currentUser) {
        throw new Error("Your session expired. Please sign in again before checking out.");
    }

    const groupedRequests = new Map();
    for (const raw of cartItems) {
        const itemId = raw.id || raw.docId;
        if (!itemId) continue;
        const size = normalizeSizeKey(raw.selectedSize || raw.size || "OS");
        const qty = Math.max(1, parseInt(raw.quantity, 10) || 1);

        if (!groupedRequests.has(itemId)) {
            groupedRequests.set(itemId, { sizes: {}, sample: raw });
        }
        const entry = groupedRequests.get(itemId);
        entry.sizes[size] = (entry.sizes[size] || 0) + qty;
    }

    const cachePatches = [];
    const alertContexts = [];

    beginWrite();
    try {
        await runTransaction(db, async (transaction) => {
            const docEntries = [];
            for (const [itemId, reqInfo] of groupedRequests.entries()) {
                const itemRef = doc(db, "supply", itemId);
                const itemDoc = await transaction.get(itemRef);
                if (!itemDoc.exists()) {
                    throw new Error(`Item "${reqInfo.sample.title || itemId}" no longer exists.`);
                }
                docEntries.push({ itemId, itemRef, itemData: itemDoc.data(), reqInfo });
            }

            cachePatches.length = 0;
            alertContexts.length = 0;

            for (const { itemId, itemRef, itemData, reqInfo } of docEntries) {
                const previousStock = parseStock(itemData.stock || { "OS": 1 }, 0);
                const stockMap = { ...previousStock };

                for (const [targetSize, neededQty] of Object.entries(reqInfo.sizes)) {
                    const currentQty = parseInt(stockMap[targetSize] || 0, 10);
                    if (currentQty < neededQty) {
                        throw new Error(
                            `Only ${currentQty} left in size "${targetSize}" for "${itemData.title}" (you requested ${neededQty}).`
                        );
                    }
                    stockMap[targetSize] = currentQty - neededQty;

                    for (let i = 0; i < neededQty; i++) {
                        const newRequestRef = doc(issuesRef);
                        transaction.set(newRequestRef, {
                            supplyItemId: itemId,
                            locationCode: itemData.locationCode || "",
                            title: itemData.title || "Untitled Item",
                            size: targetSize,
                            price: parseFloat(itemData.price) || 0,
                            issuedToUid: memberData?.uid || null,
                            issuedToEmail: memberData?.email ? memberData.email.toLowerCase().trim() : null,
                            issuedToName: memberData?.fullName || memberData?.displayName || "Member",
                            issuedToPhone: memberData?.phone || "",
                            status: "REQUESTED",
                            requestedAt: serverTimestamp()
                        });
                    }
                }

                const totalRemaining = getTotalQuantity(stockMap);
                const updatedStatus = itemData.status === "VANGUARD"
                    ? "VANGUARD"
                    : (totalRemaining > 0 ? "IN" : "OUT");

                transaction.update(itemRef, {
                    stock: stockMap,
                    status: updatedStatus
                });

                cachePatches.push({ itemId, stock: stockMap, status: updatedStatus });
                alertContexts.push({ itemData, previousStock, stockMap });
            }
        });

        for (const ctx of alertContexts) {
            sendLowStockAlertIfNeeded(ctx.itemData, ctx.previousStock, ctx.stockMap);
        }

        for (const patch of cachePatches) {
            patchSupplyCacheItem(patch.itemId, (existing) => ({
                ...existing,
                stock: patch.stock,
                status: patch.status,
                totalQuantity: getTotalQuantity(patch.stock)
            }));
        }
    } finally {
        endWrite();
    }
}

export async function cancelPendingRequest(issueRecordId) {
    const issueRef = doc(db, "issues", issueRecordId);
    let restoredItemId = null;
    let latestStock = null;
    let latestStatus = null;

    await runTransaction(db, async (transaction) => {
        const issueDoc = await transaction.get(issueRef);
        if (!issueDoc.exists()) throw new Error("Request record does not exist.");

        const issueData = issueDoc.data();
        if (issueData.status !== "REQUESTED") {
            throw new Error("Only pending requests can be canceled.");
        }

        const targetSize = normalizeSizeKey(issueData.size || "OS");

        if (issueData.supplyItemId) {
            const itemRef = doc(db, "supply", issueData.supplyItemId);
            const itemDoc = await transaction.get(itemRef);

            if (itemDoc.exists()) {
                const itemData = itemDoc.data();
                const stockMap = parseStock(itemData.stock || { "OS": 0 }, 0);
                stockMap[targetSize] = (parseInt(stockMap[targetSize] || 0, 10)) + 1;
                const updatedStatus = itemData.status === "VANGUARD" ? "VANGUARD" : "IN";

                restoredItemId = issueData.supplyItemId;
                latestStock = stockMap;
                latestStatus = updatedStatus;

                transaction.update(itemRef, {
                    stock: stockMap,
                    status: updatedStatus
                });
            }
        }

        transaction.update(issueRef, {
            status: "CANCELED",
            canceledAt: serverTimestamp()
        });
    });

    if (restoredItemId && latestStock) {
        patchSupplyCacheItem(restoredItemId, (existing) => ({
            ...existing,
            stock: latestStock,
            status: latestStatus,
            totalQuantity: getTotalQuantity(latestStock)
        }));
    }
}

export async function getAllPendingRequests() {
    try {
        const q = query(issuesRef, where("status", "==", "REQUESTED"));
        const snapshot = await getDocs(q);
        return snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (err) {
        console.warn("Error fetching pending requests:", err);
        return [];
    }
}

export async function getAllIssuedEquipment() {
    try {
        const q = query(issuesRef, where("status", "==", "ISSUED"));
        const snapshot = await getDocs(q);
        return snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (err) {
        console.warn("Error fetching issued equipment list:", err);
        return [];
    }
}

export async function getIssuedItemsForMember(userUid, userEmail = '') {
    const cleanEmail = (userEmail || '').toLowerCase().trim();
    const conditions = [];
    if (userUid) conditions.push(where("issuedToUid", "==", userUid));
    if (cleanEmail) conditions.push(where("issuedToEmail", "==", cleanEmail));
    if (conditions.length === 0) return [];

    try {
        const q = query(issuesRef, and(where("status", "==", "ISSUED"), or(...conditions)));
        const snap = await getDocs(q);
        return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (err) {
        console.warn("Error querying 'issues' collection for member:", err);
        return [];
    }
}

export async function checkinSupplyItem(issueRecordId, itemId, returnedSize = "OS", returnedQty = 1) {
    const parsedQty = parseInt(returnedQty, 10);
    const qtyToRestore = isNaN(parsedQty) ? 1 : Math.max(0, parsedQty);
    const targetSize = normalizeSizeKey(returnedSize);
    let restoredItemId = null;
    let latestStock = null;
    let latestStatus = null;

    await runTransaction(db, async (transaction) => {
        let issueDocRef = null;
        let issueDoc = null;
        if (issueRecordId) {
            issueDocRef = doc(db, "issues", issueRecordId);
            issueDoc = await transaction.get(issueDocRef);
        }

        const resolvedItemId = itemId || (issueDoc?.exists() ? issueDoc.data().supplyItemId : null);

        let itemRef = null;
        let itemDoc = null;
        if (resolvedItemId) {
            itemRef = doc(db, "supply", resolvedItemId);
            itemDoc = await transaction.get(itemRef);
        }

        if (issueDocRef && issueDoc?.exists()) {
            transaction.update(issueDocRef, {
                status: "RETURNED",
                returnedAt: serverTimestamp()
            });
        }

        if (itemRef && itemDoc?.exists()) {
            const itemData = itemDoc.data();
            const stockMap = parseStock(itemData.stock || { "OS": 0 }, 0);
            stockMap[targetSize] = (parseInt(stockMap[targetSize] || 0, 10)) + qtyToRestore;
            const updatedStatus = itemData.status === "VANGUARD" ? "VANGUARD" : "IN";

            restoredItemId = resolvedItemId;
            latestStock = stockMap;
            latestStatus = updatedStatus;

            transaction.update(itemRef, {
                stock: stockMap,
                status: updatedStatus
            });
        }
    });

    if (restoredItemId && latestStock) {
        patchSupplyCacheItem(restoredItemId, (existing) => ({
            ...existing,
            stock: latestStock,
            status: latestStatus,
            totalQuantity: getTotalQuantity(latestStock)
        }));
    }
}

export async function setAsVanguardItem(itemId, vanguardUrl) {
    const itemRef = doc(db, "supply", itemId);
    await updateDoc(itemRef, {
        status: "VANGUARD",
        stock: { "OS": 0 },
        vanguardUrl: vanguardUrl || "https://www.vanguardmil.com"
    });
    patchSupplyCacheItem(itemId, (existing) => ({
        ...existing,
        status: "VANGUARD",
        stock: { "OS": 0 },
        totalQuantity: 0,
        vanguardUrl: vanguardUrl || "https://www.vanguardmil.com"
    }));
}

/* --- USER ACCOUNT & ROLE MANAGEMENT --- */

export async function createDirectoryMember(memberData) {
    const cleanEmail = (memberData.email || '').trim().toLowerCase();
    const res = await addDoc(usersRef, {
        fullName: (memberData.fullName || '').trim(),
        email: cleanEmail,
        phone: (memberData.phone || '').trim(),
        role: memberData.role || "member",
        createdAt: serverTimestamp()
    });
    try { sessionStorage.removeItem(USERS_CACHE_KEY); } catch { /* ignore */ }
    return res;
}

export async function deleteDirectoryMember(targetDocId) {
    if (!targetDocId) throw new Error("Missing member document ID.");
    await deleteDoc(doc(db, "users", targetDocId));
    try {
        sessionStorage.removeItem(`${PROFILE_CACHE_PREFIX}${targetDocId}`);
        sessionStorage.removeItem(USERS_CACHE_KEY);
    } catch { /* ignore */ }
}

export async function registerUserAccount(email, password, firstName, lastName, phone) {
    const userCredential = await createUserWithEmailAndPassword(auth, email, password);
    const user = userCredential.user;
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = (phone || '').trim();
    const cleanFirst = (firstName || '').trim();
    const cleanLast = (lastName || '').trim();
    const combinedName = `${cleanFirst} ${cleanLast}`.trim();

    let existingDocId = null;
    let existingRole = "member";
    let existingName = null;
    let existingPhone = "";

    try {
        const qEmail = query(usersRef, where("email", "==", cleanEmail));
        const snapEmail = await getDocs(qEmail);

        if (!snapEmail.empty) {
            existingDocId = snapEmail.docs[0].id;
            existingRole = snapEmail.docs[0].data().role || "member";
            existingName = snapEmail.docs[0].data().fullName;
            existingPhone = snapEmail.docs[0].data().phone || "";
        } else if (cleanPhone) {
            const qPhone = query(usersRef, where("phone", "==", cleanPhone));
            const snapPhone = await getDocs(qPhone);
            if (!snapPhone.empty) {
                existingDocId = snapPhone.docs[0].id;
                existingRole = snapPhone.docs[0].data().role || "member";
                existingName = snapPhone.docs[0].data().fullName;
            }
        }
    } catch (lookupErr) {
        console.warn("Pre-existing directory lookup skipped:", lookupErr);
    }

    const profilePayload = {
        uid: user.uid,
        firstName: cleanFirst,
        lastName: cleanLast,
        fullName: combinedName || existingName || "Member",
        email: cleanEmail,
        phone: cleanPhone || existingPhone,
        role: existingRole,
        createdAt: serverTimestamp()
    };

    await setDoc(doc(db, "users", user.uid), profilePayload);

    // Best-effort cleanup of pre-created directory placeholder
    if (existingDocId && existingDocId !== user.uid) {
        deleteDoc(doc(db, "users", existingDocId)).catch(() => {});
    }

    const hydratedProfile = { ...profilePayload, createdAt: Date.now() };
    try {
        sessionStorage.setItem(`${PROFILE_CACHE_PREFIX}${user.uid}`, JSON.stringify({
            timestamp: Date.now(),
            profile: hydratedProfile
        }));
        sessionStorage.removeItem(USERS_CACHE_KEY);
    } catch { /* ignore */ }

    return { user, profile: hydratedProfile };
}

export async function loginWithGoogleAccount() {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    const result = await signInWithPopup(auth, provider);
    const user = result.user;
    const cleanEmail = (user.email || '').trim().toLowerCase();

    const existingUidSnap = await getDoc(doc(db, "users", user.uid));
    if (existingUidSnap.exists()) {
        const existingProfile = existingUidSnap.data();
        try {
            sessionStorage.setItem(`${PROFILE_CACHE_PREFIX}${user.uid}`, JSON.stringify({
                timestamp: Date.now(),
                profile: existingProfile
            }));
        } catch { /* ignore */ }
        return { user, profile: existingProfile };
    }

    let existingDocId = null;
    let existingRole = "member";
    let existingPhone = "";
    let existingName = "";

    if (cleanEmail) {
        try {
            const snapEmail = await getDocs(query(usersRef, where("email", "==", cleanEmail)));
            if (!snapEmail.empty) {
                existingDocId = snapEmail.docs[0].id;
                existingRole = snapEmail.docs[0].data().role || "member";
                existingPhone = snapEmail.docs[0].data().phone || "";
                existingName = snapEmail.docs[0].data().fullName || "";
            }
        } catch { /* ignore */ }
    }

    const displayName = existingName || user.displayName || cleanEmail.split('@')[0] || "Member";
    const nameParts = displayName.split(/\s+/);
    const firstName = nameParts[0] || "";
    const lastName = nameParts.slice(1).join(" ") || "";

    const newProfile = {
        uid: user.uid,
        firstName,
        lastName,
        fullName: displayName,
        email: cleanEmail,
        phone: existingPhone,
        role: existingRole,
        createdAt: serverTimestamp()
    };

    await setDoc(doc(db, "users", user.uid), newProfile);

    if (existingDocId && existingDocId !== user.uid) {
        deleteDoc(doc(db, "users", existingDocId)).catch(() => {});
    }

    const hydratedProfile = { ...newProfile, createdAt: Date.now() };
    try {
        sessionStorage.setItem(`${PROFILE_CACHE_PREFIX}${user.uid}`, JSON.stringify({
            timestamp: Date.now(),
            profile: hydratedProfile
        }));
        sessionStorage.removeItem(USERS_CACHE_KEY);
    } catch { /* ignore */ }

    return { user, profile: hydratedProfile };
}

export async function resetUserPassword(email) {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail) throw new Error("Please enter a valid email address.");
    await sendPasswordResetEmail(auth, cleanEmail);
}

export async function correctUserEmail(identifier, password, newEmail) {
    const cleanIdentifier = (identifier || '').trim();
    const cleanNewEmail = (newEmail || '').trim().toLowerCase();
    const cleanPhone = cleanIdentifier.replace(/\D/g, '');

    if (!cleanIdentifier || !password || !cleanNewEmail) {
        throw new Error("All fields are required.");
    }

    let matchingDoc = null;

    const snapName = await getDocs(query(usersRef, where("fullName", "==", cleanIdentifier)));
    if (!snapName.empty) {
        matchingDoc = snapName.docs[0];
    } else if (cleanPhone.length >= 7) {
        const snapPhone = await getDocs(query(usersRef, where("phone", "==", cleanIdentifier)));
        if (!snapPhone.empty) matchingDoc = snapPhone.docs[0];
    }

    if (!matchingDoc) {
        throw new Error("No account found matching that exact full name or phone number.");
    }

    const userData = matchingDoc.data();
    const oldEmail = userData.email;

    try {
        await signInWithEmailAndPassword(auth, oldEmail, password);
    } catch {
        throw new Error("Incorrect password for this account.");
    }

    const newCredential = await createUserWithEmailAndPassword(auth, cleanNewEmail, password);
    const newUid = newCredential.user.uid;

    await setDoc(doc(db, "users", newUid), {
        ...userData,
        uid: newUid,
        email: cleanNewEmail,
        updatedAt: serverTimestamp()
    });

    if (matchingDoc.id !== newUid) {
        deleteDoc(doc(db, "users", matchingDoc.id)).catch(() => {});
    }

    try { sessionStorage.removeItem(USERS_CACHE_KEY); } catch { /* ignore */ }
    return cleanNewEmail;
}

export function loginUserAccount(email, password) {
    return signInWithEmailAndPassword(auth, email, password);
}

export function logoutUserAccount() {
    try {
        Object.keys(sessionStorage).forEach(k => {
            if (k.startsWith(PROFILE_CACHE_PREFIX)) sessionStorage.removeItem(k);
        });
        sessionStorage.removeItem(USERS_CACHE_KEY);
    } catch { /* ignore */ }
    return signOut(auth);
}

export function listenToAuthState(callback) {
    return onAuthStateChanged(auth, callback);
}

export async function getUserProfile(uid, forceRefresh = false) {
    if (!uid) return null;
    const cacheKey = `${PROFILE_CACHE_PREFIX}${uid}`;

    if (!forceRefresh) {
        try {
            const raw = sessionStorage.getItem(cacheKey);
            if (raw) {
                const cached = JSON.parse(raw);
                if (cached && (Date.now() - cached.timestamp) < PROFILE_CACHE_TTL_MS) {
                    return cached.profile;
                }
            }
        } catch { /* ignore */ }
    }

    try {
        const userDoc = await getDoc(doc(db, "users", uid));
        const profile = userDoc.exists() ? userDoc.data() : null;
        if (profile) {
            try {
                sessionStorage.setItem(cacheKey, JSON.stringify({ timestamp: Date.now(), profile }));
            } catch { /* ignore */ }
        }
        return profile;
    } catch {
        return null;
    }
}

export async function getAllUsers(forceRefresh = false) {
    if (!forceRefresh) {
        try {
            const raw = sessionStorage.getItem(USERS_CACHE_KEY);
            if (raw) {
                const cached = JSON.parse(raw);
                if (cached && Array.isArray(cached.users) && (Date.now() - cached.timestamp) < PROFILE_CACHE_TTL_MS) {
                    return cached.users;
                }
            }
        } catch { /* ignore */ }

        if (inflightUsersPromise) return inflightUsersPromise;
    }

    inflightUsersPromise = getDocs(usersRef)
        .then(snapshot => {
            const users = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
            try {
                sessionStorage.setItem(USERS_CACHE_KEY, JSON.stringify({ timestamp: Date.now(), users }));
            } catch { /* ignore */ }
            return users;
        })
        .finally(() => {
            inflightUsersPromise = null;
        });

    return inflightUsersPromise;
}

export async function updateUserRoleInDB(targetUid, newRole) {
    await updateDoc(doc(db, "users", targetUid), { role: newRole });
    try {
        sessionStorage.removeItem(`${PROFILE_CACHE_PREFIX}${targetUid}`);
        sessionStorage.removeItem(USERS_CACHE_KEY);
    } catch { /* ignore */ }
}

export async function getPendingRequestsForMember(userUid, userEmail = '') {
    const cleanEmail = (userEmail || '').toLowerCase().trim();
    const conditions = [];
    if (userUid) conditions.push(where("issuedToUid", "==", userUid));
    if (cleanEmail) conditions.push(where("issuedToEmail", "==", cleanEmail));
    if (conditions.length === 0) return [];

    try {
        const q = query(issuesRef, and(where("status", "==", "REQUESTED"), or(...conditions)));
        const snap = await getDocs(q);
        return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (err) {
        console.warn("Error querying pending requests for member:", err);
        return [];
    }
}

export async function updateUserProfileInDB(uid, updates) {
    const cleanPayload = {};
    if (updates.fullName !== undefined) cleanPayload.fullName = updates.fullName.trim();
    if (updates.firstName !== undefined) cleanPayload.firstName = updates.firstName.trim();
    if (updates.lastName !== undefined) cleanPayload.lastName = updates.lastName.trim();
    if (updates.email !== undefined) cleanPayload.email = updates.email.trim().toLowerCase();
    if (updates.phone !== undefined) cleanPayload.phone = updates.phone.trim();
    if (updates.role !== undefined) cleanPayload.role = updates.role;
    cleanPayload.updatedAt = serverTimestamp();

    await setDoc(doc(db, "users", uid), cleanPayload, { merge: true });
    try {
        sessionStorage.removeItem(`${PROFILE_CACHE_PREFIX}${uid}`);
        sessionStorage.removeItem(USERS_CACHE_KEY);
    } catch { /* ignore */ }
}

export async function issuePromotionItemsBatch(itemsList, recipientData, promotionNote = '') {
    if (!Array.isArray(itemsList) || itemsList.length === 0) {
        throw new Error("Select at least one promotion item to issue.");
    }

    const cleanName = (recipientData?.fullName || '').trim();
    const cleanEmail = (recipientData?.email || '').trim().toLowerCase();
    const cleanPhone = (recipientData?.phone || '').trim();
    const targetUid = recipientData?.uid || null;

    if (!cleanName) {
        throw new Error("Please enter or select the cadet's name.");
    }

    // Group quantities by itemId -> { size -> qty }
    const grouped = new Map();
    for (const raw of itemsList) {
        const itemId = String(raw?.id || raw?.itemId || '').trim();
        if (!itemId) continue;
        const size = normalizeSizeKey(raw.size || raw.selectedSize || 'OS');
        const qty = Math.max(1, parseInt(raw.quantity, 10) || 1);

        if (!grouped.has(itemId)) {
            grouped.set(itemId, { sizes: {}, sample: raw });
        }
        const entry = grouped.get(itemId);
        entry.sizes[size] = (entry.sizes[size] || 0) + qty;
    }

    const cachePatches = [];
    const alertContexts = [];

    beginWrite();
    try {
        await runTransaction(db, async (transaction) => {
            // 1. Read all supply documents first
            const docEntries = [];
            for (const [itemId, reqInfo] of grouped.entries()) {
                const itemRef = doc(db, "supply", itemId);
                const itemDoc = await transaction.get(itemRef);
                if (!itemDoc.exists()) {
                    throw new Error(`Item "${reqInfo.sample.title || itemId}" no longer exists.`);
                }
                docEntries.push({ itemId, itemRef, itemData: itemDoc.data(), reqInfo });
            }

            // 2. Validate stock and queue writes
            cachePatches.length = 0;
            alertContexts.length = 0;

            for (const { itemId, itemRef, itemData, reqInfo } of docEntries) {
                const previousStock = parseStock(itemData.stock || { "OS": 1 }, 0);
                const stockMap = { ...previousStock };

                for (const [targetSize, neededQty] of Object.entries(reqInfo.sizes)) {
                    const currentQty = parseInt(stockMap[targetSize] || 0, 10);
                    if (currentQty < neededQty) {
                        throw new Error(
                            `Only ${currentQty} left in size "${targetSize}" for "${itemData.title}" (needed ${neededQty}).`
                        );
                    }
                    stockMap[targetSize] = currentQty - neededQty;

                    for (let i = 0; i < neededQty; i++) {
                        const newIssueRef = doc(issuesRef);
                        transaction.set(newIssueRef, {
                            supplyItemId: itemId,
                            locationCode: itemData.locationCode || "",
                            title: itemData.title || "Untitled Item",
                            size: targetSize,
                            price: parseFloat(itemData.price) || 0,
                            issuedToUid: targetUid,
                            issuedToEmail: cleanEmail || null,
                            issuedToName: cleanName,
                            issuedToPhone: cleanPhone,
                            issueType: "PROMOTION",
                            promotionNote: promotionNote.trim(),
                            status: "ISSUED",
                            issuedAt: serverTimestamp()
                        });
                    }
                }

                const totalRemaining = getTotalQuantity(stockMap);
                const updatedStatus = itemData.status === "VANGUARD"
                    ? "VANGUARD"
                    : (totalRemaining > 0 ? "IN" : "OUT");

                transaction.update(itemRef, {
                    stock: stockMap,
                    status: updatedStatus,
                    lastIssuedToUid: targetUid,
                    lastIssuedToEmail: cleanEmail || null,
                    lastIssuedToName: cleanName,
                    lastIssuedDate: serverTimestamp()
                });

                cachePatches.push({ itemId, stock: stockMap, status: updatedStatus });
                alertContexts.push({ itemData, previousStock, stockMap });
            }
        });

        for (const ctx of alertContexts) {
            sendLowStockAlertIfNeeded(ctx.itemData, ctx.previousStock, ctx.stockMap);
        }

        // If recipient isn't in the directory yet, create a placeholder record so they appear on Members
        // and link seamlessly when they register with that email/phone
        if (!targetUid && !recipientData?.existingDocId) {
            try {
                let alreadyExists = false;
                if (cleanEmail) {
                    const snap = await getDocs(query(usersRef, where("email", "==", cleanEmail)));
                    alreadyExists = !snap.empty;
                }
                if (!alreadyExists) {
                    await addDoc(usersRef, {
                        fullName: cleanName,
                        email: cleanEmail,
                        phone: cleanPhone,
                        role: "member",
                        createdAt: serverTimestamp()
                    });
                    sessionStorage.removeItem(USERS_CACHE_KEY);
                }
            } catch (dirErr) {
                console.warn("Could not auto-create directory placeholder:", dirErr);
            }
        }

        for (const patch of cachePatches) {
            patchSupplyCacheItem(patch.itemId, (existing) => ({
                ...existing,
                stock: patch.stock,
                status: patch.status,
                totalQuantity: getTotalQuantity(patch.stock)
            }));
        }
    } finally {
        endWrite();
    }
}

export async function claimUnlinkedIssuesByName(uid, fullName, email = '') {
    const normalizedTarget = String(fullName || '').trim().toLowerCase();
    if (!uid || !normalizedTarget) return;

    try {
        const unlinkedSnap = await getDocs(
            query(issuesRef, where("issuedToUid", "==", null))
        );

        const updates = [];
        unlinkedSnap.forEach((docSnap) => {
            const data = docSnap.data();
            const recordName = String(data.issuedToName || '').trim().toLowerCase();
            if (recordName === normalizedTarget) {
                updates.push(
                    updateDoc(docSnap.ref, {
                        issuedToUid: uid,
                        ...(email ? { issuedToEmail: email.toLowerCase().trim() } : {})
                    })
                );
            }
        });

        if (updates.length > 0) {
            await Promise.all(updates);
        }
    } catch (err) {
        console.warn("Could not auto-claim name-matched issues:", err);
    }
}