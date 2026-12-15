// /pages/catalog.js - Shop Catalog, Officer Top-Left 3-Dots Card Menu & Master Item/Bulk Modals (Pure CSS)
import { AppState, saveCart, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    getSupplyItems,
    getPublicSupplyItems,
    getCachedSupplySnapshot,
    getAllIssuedEquipment,
    getAllPendingRequests,
    createSupplyItem,
    updateSupplyItem,
    deleteSupplyItem,
    bulkUpsertSupplyItems,
    issueSupplyItemToMember,
    getAllUsers,
    normalizeSizeKey
} from '/js/firebase-db.js';
import { addToRequisitionQueue } from '/js/modules/requisitionDrawer.js';
import { ROLES, PERMISSIONS, hasPermission } from '/js/roles.js';

const CAP_FALLBACK_IMAGE = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg/250px-Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg.png';
const PRIORITY_CATEGORY = 'Uniform';
const DEFAULT_CATEGORIES = ["ABU", "OCP", "Blues", "Insignia", "Outerwear", "Headwear", "Boots", "Equipment", "General"];

let supplyLoaded = false;
let activeDirectIssueItemId = null;
let activeConfirmCallback = null;

document.addEventListener('DOMContentLoaded', async () => {
    setupConfirmModal();
    setupEventListeners();
    setupItemAndBulkModals();
    setupImageUploadListeners();
    setupInlineCategoryEditor();
    setupDirectIssueForm();
    setupSizeManagerEvents();

    initAuth(async () => {
        syncAdminToolbarVisibility();
        await loadSupply(false);
    });

    syncAdminToolbarVisibility();

    const instantCache = getCachedSupplySnapshot();
    if (instantCache && instantCache.length > 0) {
        AppState.supply = instantCache;
        supplyLoaded = true;
        updateShopStats();
        populateCategoryDropdown();
        populateSizeDropdown();
        renderShopItems();
    }

    await loadSupply(false);
});

/* --- ROLE HELPERS --- */
function canManageCatalogSupply() {
    const role = (AppState.currentUser?.role || ROLES.MEMBER).toLowerCase().trim().replace(/\s+/g, '_');
    return hasPermission(role, PERMISSIONS.MANAGE_SUPPLY);
}

function syncAdminToolbarVisibility() {
    const bar = document.getElementById('catalog-admin-bar');
    if (bar) {
        bar.classList.toggle('is-hidden', !canManageCatalogSupply());
    }
}

/* --- STYLED NEUMORPHIC CONFIRMATION MODAL --- */
function setupConfirmModal() {
    let modal = document.getElementById('catalog-confirm-modal');
    if (!modal) {
        const wrapper = document.createElement('div');
        wrapper.innerHTML = `
            <div id="catalog-confirm-modal" class="modal-backdrop is-hidden no-print" role="dialog" aria-modal="true" aria-labelledby="catalog-confirm-title">
                <div class="alert-dialog">
                    <div class="alert-dialog__icon alert-dialog__icon--error">
                        <i class="fa-solid fa-trash-can"></i>
                    </div>
                    <div class="alert-dialog__body">
                        <h3 id="catalog-confirm-title" class="alert-dialog__title">Confirm Action</h3>
                        <p id="catalog-confirm-msg" class="alert-dialog__message"></p>
                    </div>
                    <div class="modal-footer" style="border-top:none; padding:0.25rem 0 0; justify-content:center;">
                        <button type="button" id="btn-catalog-confirm-cancel" class="btn btn--neu">Cancel</button>
                        <button type="button" id="btn-catalog-confirm-ok" class="btn btn--danger">Confirm</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(wrapper.firstElementChild);
        modal = document.getElementById('catalog-confirm-modal');
    }

    const closeConfirm = () => {
        modal?.classList.add('is-hidden');
        activeConfirmCallback = null;
    };

    document.getElementById('btn-catalog-confirm-cancel')?.addEventListener('click', closeConfirm);
    modal?.addEventListener('click', (e) => {
        if (e.target === modal) closeConfirm();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal && !modal.classList.contains('is-hidden')) {
            closeConfirm();
        }
    });

    document.getElementById('btn-catalog-confirm-ok')?.addEventListener('click', async () => {
        const fn = activeConfirmCallback;
        const okBtn = document.getElementById('btn-catalog-confirm-ok');
        if (!fn) {
            closeConfirm();
            return;
        }

        const originalHtml = okBtn?.innerHTML || 'Confirm';
        try {
            if (okBtn) {
                okBtn.disabled = true;
                okBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Working...`;
            }
            await fn();
            closeConfirm();
        } catch (err) {
            closeConfirm();
            if (window.showAlert) window.showAlert("Action Failed", err.message, "error");
        } finally {
            if (okBtn) {
                okBtn.disabled = false;
                okBtn.innerHTML = originalHtml;
            }
        }
    });
}

function openConfirmModal({ title = 'Confirm Action', message = '', confirmLabel = 'Confirm', onConfirm }) {
    const modal = document.getElementById('catalog-confirm-modal');
    const titleEl = document.getElementById('catalog-confirm-title');
    const msgEl = document.getElementById('catalog-confirm-msg');
    const okBtn = document.getElementById('btn-catalog-confirm-ok');

    if (!modal || !titleEl || !msgEl || !okBtn) return;

    titleEl.textContent = title;
    msgEl.innerHTML = message;
    okBtn.textContent = confirmLabel;

    activeConfirmCallback = onConfirm;
    modal.classList.remove('is-hidden');
}

/* --- DATA HELPERS --- */
function formatLocationCode(input) {
    if (!input) return "";
    const cleaned = String(input).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (/^[A-Z]{2}\d{2}$/.test(cleaned)) {
        return `${cleaned.slice(0, 2)}-${cleaned.slice(2)}`;
    }
    return input.toUpperCase().trim();
}

function isValidLocationCode(code) {
    return /^[A-Z]{2}-\d{2}$/.test(code);
}

function formatSizeDisplay(sizeKey) {
    return sizeKey === "OS" ? "One Size" : sizeKey;
}

function getItemCategories(item) {
    if (Array.isArray(item.categories)) return item.categories.filter(Boolean);
    return [item.categories || item.category].filter(Boolean);
}

function isCustomCategoryItem(item) {
    return getItemCategories(item).some(c => c.toLowerCase() === 'custom');
}

function compareCategories(a, b) {
    const aIsUniform = a.toLowerCase().includes(PRIORITY_CATEGORY.toLowerCase());
    const bIsUniform = b.toLowerCase().includes(PRIORITY_CATEGORY.toLowerCase());
    if (aIsUniform && !bIsUniform) return -1;
    if (!aIsUniform && bIsUniform) return 1;
    return a.localeCompare(b);
}

async function loadSupply(forceRefresh = false) {
    try {
        const items = canManageCatalogSupply()
            ? await getSupplyItems(forceRefresh)
            : await getPublicSupplyItems(forceRefresh);

        const freshItems = items || [];
        const changed = !supplyLoaded || JSON.stringify(AppState.supply) !== JSON.stringify(freshItems);

        AppState.supply = freshItems;
        supplyLoaded = true;

        updateShopStats();
        if (changed) {
            populateCategoryDropdown();
            populateSizeDropdown();
            renderShopItems();
        }

        const hasOutStats = Boolean(
            document.getElementById('stat-out-value') || document.getElementById('stat-out-items')
        );
        if (hasOutStats) {
            Promise.all([
                getAllIssuedEquipment().catch(() => []),
                getAllPendingRequests().catch(() => [])
            ]).then(([issued, pending]) => {
                AppState.issuedItems = issued || [];
                AppState.pendingRequests = pending || [];
                updateShopStats();
            });
        }
    } catch (err) {
        supplyLoaded = true;
        console.error("Failed to fetch supply items:", err);
        if (!AppState.supply.length) showToast("Error loading shop supply.");
    }
}

function populateCategoryDropdown() {
    const catSelect = document.getElementById('shop-category');
    if (!catSelect) return;

    const categoriesSet = new Set();
    (AppState.supply || []).forEach(item => {
        getItemCategories(item).forEach(c => categoriesSet.add(c));
    });

    const sortedCategories = Array.from(categoriesSet).sort(compareCategories);
    const currentSelection = catSelect.value || 'ALL';

    catSelect.innerHTML = `<option value="ALL">All Categories</option>` +
        sortedCategories.map(c => `<option value="${c}" ${c === currentSelection ? 'selected' : ''}>${c}</option>`).join('');
}

function populateSizeDropdown() {
    const sizeSelect = document.getElementById('shop-size-filter');
    if (!sizeSelect) return;

    const sizesSet = new Set();
    (AppState.supply || []).forEach(item => {
        const stockKeys = item.stock ? Object.keys(item.stock) : [];
        stockKeys.forEach(sz => {
            if (sz && sz !== 'OS') sizesSet.add(sz);
        });
    });

    const currentSelection = sizeSelect.value || 'ALL';
    sizeSelect.innerHTML = `<option value="ALL">All Sizes</option>` +
        Array.from(sizesSet).sort().map(sz => `<option value="${sz}" ${sz === currentSelection ? 'selected' : ''}> ${sz}</option>`).join('');
}

function updateShopStats() {
    const totalValEl = document.getElementById('stat-total-value');
    const totalItemsEl = document.getElementById('stat-total-items');
    const totalSlotsEl = document.getElementById('stat-total-slots');
    const inValEl = document.getElementById('stat-in-value');
    const inItemsEl = document.getElementById('stat-in-items');
    const outValEl = document.getElementById('stat-out-value');
    const outItemsEl = document.getElementById('stat-out-items');

    const uniqueSupply = Array.from(
        new Map((AppState.supply || []).map(i => [i.id || i.locationCode, i])).values()
    );

    let remainingStockValue = 0;
    let remainingStockUnits = 0;

    uniqueSupply.forEach(item => {
        const unitPrice = parseFloat(item.price) || 0;
        const stockMap = item.stock || {};
        const inStockQty = Object.values(stockMap).reduce((sum, q) => sum + (parseInt(q, 10) || 0), 0);

        if (inStockQty > 0 && item.status !== 'VANGUARD') {
            remainingStockValue += unitPrice * inStockQty;
            remainingStockUnits += inStockQty;
        }
    });

    const activeOut = [...(AppState.issuedItems || []), ...(AppState.pendingRequests || [])];
    const totalSavingsIssued = activeOut.reduce((sum, item) => sum + (parseFloat(item.price) || 0), 0);
    const issuedItemCount = activeOut.length;
    const totalCatalogValue = remainingStockValue + totalSavingsIssued;

    if (totalValEl) totalValEl.textContent = `$${totalCatalogValue.toFixed(2)}`;
    if (totalSlotsEl) totalSlotsEl.textContent = uniqueSupply.length;
    if (totalItemsEl) totalItemsEl.textContent = remainingStockUnits;
    if (inItemsEl) inItemsEl.textContent = remainingStockUnits;
    if (inValEl) inValEl.textContent = `$${remainingStockValue.toFixed(2)}`;
    if (outValEl) outValEl.textContent = `$${totalSavingsIssued.toFixed(2)}`;
    if (outItemsEl) outItemsEl.textContent = issuedItemCount;
}

function closeAllCardMenus() {
    document.querySelectorAll('.product-card__dots-menu').forEach(m => m.classList.add('is-hidden'));
}

/* --- MAIN CATALOG GRID & CARD 3-DOTS MENU EVENTS --- */
function setupEventListeners() {
    const shopSearch = document.getElementById('shop-search');
    const shopCat = document.getElementById('shop-category');
    const shopStatus = document.getElementById('shop-status-filter');
    const shopSize = document.getElementById('shop-size-filter');
    const showHiddenToggle = document.getElementById('toggle-show-hidden-catalog');

    if (shopSearch) shopSearch.addEventListener('input', renderShopItems);
    if (shopCat) shopCat.addEventListener('change', renderShopItems);
    if (shopStatus) shopStatus.addEventListener('change', renderShopItems);
    if (shopSize) shopSize.addEventListener('change', renderShopItems);
    if (showHiddenToggle) showHiddenToggle.addEventListener('change', renderShopItems);

    document.getElementById('btn-reset-filters')?.addEventListener('click', () => {
        if (shopSearch) shopSearch.value = '';
        if (shopCat) shopCat.value = 'ALL';
        if (shopSize) shopSize.value = 'ALL';
        if (shopStatus) shopStatus.value = 'IN';
        renderShopItems();
    });

    document.getElementById('btn-add-item-slot')?.addEventListener('click', () => openItemModal(null));

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.product-card__admin-wrap')) {
            closeAllCardMenus();
        }
    });

    const shopGrid = document.getElementById('shop-items-grid');
    if (shopGrid) {
        shopGrid.addEventListener('click', async (e) => {
            const actionBtn = e.target.closest('[data-action]');
            const cardEl = e.target.closest('[data-item-id]');

            if (actionBtn) {
                e.preventDefault();
                e.stopPropagation();

                const action = actionBtn.dataset.action;
                const itemId = actionBtn.dataset.itemId;
                const card = e.target.closest('.product-card');

                if (action === 'toggle-card-menu') {
                    const menu = card?.querySelector('.product-card__dots-menu');
                    const wasHidden = menu?.classList.contains('is-hidden');
                    closeAllCardMenus();
                    if (wasHidden) menu?.classList.remove('is-hidden');
                    return;
                }

                closeAllCardMenus();

                if (action === 'add-to-cart') {
                    const sizeSelect = card?.querySelector('.card-size-select');
                    const selectedSize = sizeSelect ? sizeSelect.value : 'OS';
                    const existingIdx = (AppState.cart || []).findIndex(
                        c => c.id === itemId && (c.selectedSize || 'OS') === selectedSize
                    );

                    if (existingIdx >= 0) {
                        if (AppState.cart[existingIdx].quantity > 1) {
                            AppState.cart[existingIdx].quantity -= 1;
                        } else {
                            AppState.cart.splice(existingIdx, 1);
                        }
                        saveCart();
                        showToast(`Removed 1 from cart`);
                    } else {
                        addToCartWithDetails(itemId, selectedSize, 1);
                    }
                } else if (action === 'add-to-requisition') {
                    const item = AppState.supply.find(i => i.id === itemId);
                    if (item) addToRequisitionQueue(item, 1);
                } else if (action === 'card-edit-item') {
                    openItemModal(itemId);
                } else if (action === 'card-direct-issue') {
                    openDirectIssueModal(itemId);
                } else if (action === 'card-stock-delta') {
                    const delta = parseInt(actionBtn.dataset.delta, 10) || 0;
                    const item = AppState.supply.find(i => i.id === itemId);
                    if (!item) return;

                    const sizeSelect = card?.querySelector('.card-size-select');
                    const targetSize = normalizeSizeKey(
                        sizeSelect ? sizeSelect.value : (Object.keys(item.stock || { OS: 0 })[0] || 'OS')
                    );
                    const stockMap = { ...(item.stock || { OS: 0 }) };
                    stockMap[targetSize] = Math.max(0, (parseInt(stockMap[targetSize] || 0, 10)) + delta);

                    try {
                        await updateSupplyItem(itemId, { stock: stockMap });
                        await loadSupply(false);
                        showToast(`${item.title} (${formatSizeDisplay(targetSize)}: ${stockMap[targetSize]})`);
                    } catch (err) {
                        if (window.showAlert) window.showAlert("Stock Update Failed", err.message, "error");
                    }
                } else if (action === 'card-toggle-visibility') {
                    const item = AppState.supply.find(i => i.id === itemId);
                    if (!item) return;

                    const nextHidden = !Boolean(item.hideFromCatalog);
                    try {
                        await updateSupplyItem(itemId, { hideFromCatalog: nextHidden });
                        await loadSupply(false);
                        showToast(nextHidden ? `Hidden "${item.title}" from catalog.` : `Made "${item.title}" visible in catalog.`);
                    } catch (err) {
                        if (window.showAlert) window.showAlert("Visibility Toggle Failed", err.message, "error");
                    }
                } else if (action === 'card-delete-item') {
                    const item = AppState.supply.find(i => i.id === itemId);
                    if (!item) return;

                    openConfirmModal({
                        title: 'Delete Supply Item?',
                        message: `Permanently delete <strong>${item.title}</strong> from inventory? This cannot be undone.`,
                        confirmLabel: 'Delete Item',
                        onConfirm: async () => {
                            await deleteSupplyItem(itemId);
                            await loadSupply(false);
                            showToast(`Deleted "${item.title}" from inventory.`);
                        }
                    });
                }
            } else if (cardEl && !e.target.closest('select') && !e.target.closest('a') && !e.target.closest('.product-card__admin-wrap')) {
                const itemId = cardEl.dataset.itemId;
                window.location.href = `/pages/item.html?id=${encodeURIComponent(itemId)}`;
            }
        });
    }

    window.addEventListener('user-state-changed', () => {
        syncAdminToolbarVisibility();
        loadSupply(false);
    });
    window.addEventListener('cart-updated', renderShopItems);
}

function sortItemsWithinGroup(items, isStaffOrOfficer, lowStockThreshold) {
    return [...items].sort((a, b) => {
        if (isStaffOrOfficer) {
            const qtyA = Object.values(a.stock || { "OS": 0 }).reduce((sum, q) => sum + (parseInt(q, 10) || 0), 0);
            const qtyB = Object.values(b.stock || { "OS": 0 }).reduce((sum, q) => sum + (parseInt(q, 10) || 0), 0);
            const isLowA = (qtyA <= lowStockThreshold && a.status === 'IN') ? 1 : 0;
            const isLowB = (qtyB <= lowStockThreshold && b.status === 'IN') ? 1 : 0;
            if (isLowA !== isLowB) return isLowB - isLowA;
        }
        return (a.title || '').localeCompare(b.title || '');
    });
}

function renderProductCard(item, isStaffOrOfficer, canManage, lowStockThreshold) {
    const isHidden = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
    const isCustom = isCustomCategoryItem(item);
    const isAvailable = item.status === 'IN' && !isHidden;
    const vanguardUrl = item.vanguardUrl && item.vanguardUrl.trim() !== ''
        ? item.vanguardUrl.trim()
        : (isCustom ? '' : 'https://www.vanguardmil.com/pages/civil-air-patrol-collection');
    const rawPrice = parseFloat(item.price) || 0;
    const thumbSrc = item.image && item.image.trim() !== "" ? item.image : CAP_FALLBACK_IMAGE;

    const stockMap = item.stock || { "OS": 1 };
    const rawEntries = Object.entries(stockMap);
    const stockEntries = rawEntries.length > 1
        ? rawEntries.filter(([sz, qty]) => !(sz === 'OS' && (parseInt(qty, 10) || 0) === 0))
        : rawEntries;

    const totalQty = stockEntries.reduce((sum, [, q]) => sum + (parseInt(q, 10) || 0), 0);
    const firstInStockSize = stockEntries.find(([, qty]) => (parseInt(qty, 10) || 0) > 0)?.[0];

    const isLowStock = isStaffOrOfficer && isAvailable && totalQty <= lowStockThreshold;
    const isInCart = (AppState.cart || []).some(c => c.id === item.id);

    let statusPill = '';
    if (isLowStock) {
        statusPill = `<span class="badge badge--low">${totalQty} left</span>`;
    } else if (isHidden) {
        statusPill = `<span class="badge badge--neutral">Unit Only</span>`;
    } else if (isCustom && !isAvailable) {
        statusPill = `<span class="badge badge--neutral">Custom Order</span>`;
    } else if (isAvailable) {
        statusPill = `<span class="badge badge--in">${totalQty} in stock</span>`;
    } else {
        statusPill = `<span class="badge badge--out">Out</span>`;
    }

    const topLeftHtml = canManage ? `
        <div class="product-card__admin-wrap">
            <button type="button" data-action="toggle-card-menu" data-item-id="${item.id}" class="product-card__dots-btn" title="Manage Item" aria-label="Manage Item">
                <i class="fa-solid fa-ellipsis-vertical"></i>
            </button>
            <span class="badge badge--neutral font-mono">${item.locationCode || 'N/A'}</span>
            <div class="product-card__dots-menu is-hidden">
                <button type="button" data-action="card-edit-item" data-item-id="${item.id}" class="product-card__dots-item">
                    <i class="fa-solid fa-pen-to-square"></i> Edit Item &amp; Sizes
                </button>
                <button type="button" data-action="card-stock-delta" data-item-id="${item.id}" data-delta="1" class="product-card__dots-item">
                    <i class="fa-solid fa-plus"></i>Current Stock +1
                </button>
                <button type="button" data-action="card-stock-delta" data-item-id="${item.id}" data-delta="-1" class="product-card__dots-item">
                    <i class="fa-solid fa-minus"></i>Current Stock -1
                </button>
                <button type="button" data-action="card-direct-issue" data-item-id="${item.id}" class="product-card__dots-item">
                    <i class="fa-solid fa-hand-holding-hand"></i> Direct Issue
                </button>
                <button type="button" data-action="card-toggle-visibility" data-item-id="${item.id}" class="product-card__dots-item">
                    <i class="fa-solid ${isHidden ? 'fa-eye' : 'fa-eye-slash'}"></i> ${isHidden ? 'Show in Catalog' : 'Hide from Catalog'}
                </button>
                <hr style="border:none; border-top:1px solid rgba(0,0,0,0.08); margin:0.15rem 0;">
                <button type="button" data-action="card-delete-item" data-item-id="${item.id}" class="product-card__dots-item product-card__dots-item--danger">
                    <i class="fa-solid fa-trash-can"></i> Delete Item
                </button>
            </div>
        </div>
    ` : `<span class="product-card__tag font-mono">${item.locationCode || 'N/A'}</span>`;

    const hasMultipleSizes = stockEntries.length > 1 || (stockEntries.length === 1 && stockEntries[0][0] !== 'OS');
    const sizeSelectorHtml = hasMultipleSizes ? `
        <select class="card-size-select form-select product-card__size" ${isHidden ? 'disabled' : ''}>
            ${stockEntries.map(([sz, qty]) => {
                const count = parseInt(qty, 10) || 0;
                const label = sz === 'OS' ? 'One Size' : sz;
                const selectedAttr = sz === firstInStockSize ? 'selected' : '';
                return `<option value="${sz}" ${count <= 0 || isHidden ? 'disabled' : ''} ${selectedAttr}>${label} (${count})</option>`;
            }).join('')}
        </select>
    ` : '';

    const priceHtml = isHidden
        ? `<span class="product-card__muted">Unit Property Only</span>`
        : isAvailable
            ? `<div class="product-card__price-row" style="align-items: center; justify-content: space-between;">
                 <span class="product-card__price">$${rawPrice.toFixed(2)} <small style="font-weight:500; color:var(--text-muted);">value</small></span>
                 <span class="badge badge--in">Free Loan</span>
               </div>`
            : `<div class="product-card__price-row" style="align-items: center; justify-content: space-between;">
                 <span class="product-card__price">$${rawPrice.toFixed(2)}</span>
                 <span class="product-card__muted">Retail Est.</span>
               </div>`;

    let actionHtml = '';
    if (isHidden) {
        actionHtml = vanguardUrl ? `
            <a href="${vanguardUrl}" target="_blank" rel="noopener" class="btn btn--neu product-card__main-btn">
                <span>View Item</span>
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
            </a>
        ` : `<div class="product-card__muted product-card__muted--center">Not available for checkout</div>`;
    } else if (isAvailable) {
        actionHtml = `
            <button type="button" data-action="add-to-cart" data-item-id="${item.id}" class="btn ${isInCart ? 'btn--neu' : 'btn--primary'} product-card__main-btn" title="${isInCart ? 'Click to remove 1 from cart' : 'Add to cart'}">
                <i class="fa-solid ${isInCart ? 'fa-minus' : 'fa-plus'}"></i>
                <span>${isInCart ? 'In Cart' : 'Add'}</span>
            </button>
            ${isStaffOrOfficer ? `
                <button type="button" data-action="add-to-requisition" data-item-id="${item.id}" title="Add to Booster Requisition" class="btn btn--neu product-card__req-btn">
                    <i class="fa-solid fa-truck-ramp-box"></i>
                </button>
            ` : ''}
        `;
    } else if (isCustom) {
        actionHtml = `
            ${vanguardUrl ? `
                <a href="${vanguardUrl}" target="_blank" rel="noopener" class="btn btn--neu product-card__main-btn">
                    <span>Order Link</span>
                    <i class="fa-solid fa-arrow-up-right-from-square"></i>
                </a>
            ` : `<div class="product-card__muted product-card__muted--center">Custom Order Item</div>`}
            ${isStaffOrOfficer ? `
                <button type="button" data-action="add-to-requisition" data-item-id="${item.id}" title="Add to Booster Requisition" class="btn btn--neu product-card__req-btn">
                    <i class="fa-solid fa-truck-ramp-box"></i>
                </button>
            ` : ''}
        `;
    } else {
        actionHtml = `
            <a href="${vanguardUrl}" target="_blank" rel="noopener" class="btn btn--neu product-card__main-btn">
                <span>Vanguard</span>
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
            </a>
            ${isStaffOrOfficer ? `
                <button type="button" data-action="add-to-requisition" data-item-id="${item.id}" title="Add to Booster Requisition" class="btn btn--neu product-card__req-btn">
                    <i class="fa-solid fa-truck-ramp-box"></i>
                </button>
            ` : ''}
        `;
    }

    return `
        <article data-item-id="${item.id}" class="card card--interactive product-card ${isLowStock ? 'product-card--low' : ''}" style="${isHidden ? 'opacity:0.78;' : ''}">
            <div>
                <div class="product-card__media">
                    <img src="${thumbSrc}" loading="lazy" decoding="async" onerror="this.onerror=null; this.src='${CAP_FALLBACK_IMAGE}';" alt="${item.title}">
                    ${topLeftHtml}
                    <div class="product-card__status">${statusPill}</div>
                </div>

                <div class="product-card__body">
                    <h3 class="product-card__title">${item.title}</h3>
                    ${priceHtml}
                    ${sizeSelectorHtml}
                </div>
            </div>

            <div class="product-card__footer">
                ${actionHtml}
            </div>
        </article>
    `;
}

export function renderShopItems() {
    if (!supplyLoaded) return;

    const container = document.getElementById('shop-items-grid');
    if (!container) return;

    const user = AppState.currentUser;
    const userRole = (user?.role || ROLES.MEMBER).toLowerCase().trim().replace(/\s+/g, '_');
    const isStaffOrOfficer = hasPermission(userRole, PERMISSIONS.CHECK_OUT_ITEMS);
    const canManage = hasPermission(userRole, PERMISSIONS.MANAGE_SUPPLY);
    const showHiddenItems = canManage && Boolean(document.getElementById('toggle-show-hidden-catalog')?.checked);

    const searchTerm = (document.getElementById('shop-search')?.value || '').toLowerCase();
    const selectedCategory = document.getElementById('shop-category')?.value || 'ALL';
    const selectedStatus = document.getElementById('shop-status-filter')?.value || 'IN';
    const selectedSize = document.getElementById('shop-size-filter')?.value || 'ALL';

    const LOW_STOCK_THRESHOLD = 2;

    const filtered = (AppState.supply || []).filter(item => {
        const isHidden = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
        if (isHidden && !showHiddenItems) return false;

        const matchSearch = (item.title || '').toLowerCase().includes(searchTerm) ||
                            (item.locationCode || '').toLowerCase().includes(searchTerm);

        const itemCategories = getItemCategories(item);
        const itemSizes = item.stock ? Object.keys(item.stock) : (Array.isArray(item.sizes) ? item.sizes : [item.size].filter(Boolean));
        const isCustom = isCustomCategoryItem(item);

        const matchCat = selectedCategory === 'ALL' || itemCategories.includes(selectedCategory);
        const matchStatus = selectedStatus === 'ALL' || item.status === selectedStatus || (selectedStatus === 'IN' && isCustom);
        const matchSize = selectedSize === 'ALL' || itemSizes.includes(selectedSize);

        return matchSearch && matchCat && matchStatus && matchSize;
    });

    const countEl = document.getElementById('catalog-result-count');
    if (countEl) countEl.textContent = filtered.length;

    const resetBtn = document.getElementById('btn-reset-filters');
    const hasActiveFilters = searchTerm !== '' || selectedCategory !== 'ALL' || selectedSize !== 'ALL' || selectedStatus !== 'IN';
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !hasActiveFilters);

    if (filtered.length === 0) {
        container.classList.remove('catalog-grid');
        container.innerHTML = `
            <div class="card catalog-empty">
                <i class="fa-solid fa-boxes-packing catalog-empty__icon"></i>
                <p class="catalog-empty__text">No items match your filters.</p>
            </div>
        `;
        return;
    }

    if (selectedCategory !== 'ALL') {
        container.classList.add('catalog-grid');
        const sorted = sortItemsWithinGroup(filtered, isStaffOrOfficer, LOW_STOCK_THRESHOLD);
        container.innerHTML = sorted.map(item => renderProductCard(item, isStaffOrOfficer, canManage, LOW_STOCK_THRESHOLD)).join('');
        return;
    }

    container.classList.remove('catalog-grid');
    const groups = {};
    filtered.forEach(item => {
        const cats = getItemCategories(item);
        const targetCats = cats.length > 0 ? Array.from(new Set(cats)) : ['Uncategorized'];
        targetCats.forEach(cat => {
            if (!groups[cat]) groups[cat] = [];
            groups[cat].push(item);
        });
    });

    const sortedCategoryNames = Object.keys(groups).sort(compareCategories);

    container.innerHTML = sortedCategoryNames.map(categoryName => {
        const groupItems = sortItemsWithinGroup(groups[categoryName], isStaffOrOfficer, LOW_STOCK_THRESHOLD);
        return `
            <section style="margin-bottom: 2rem;">
                <div class="section-header">
                    <h2 class="section-header__title">
                        <i class="fa-solid fa-layer-group"></i>
                        <span>${categoryName}</span>
                    </h2>
                    <span class="badge badge--neutral">${groupItems.length} ${groupItems.length === 1 ? 'Item' : 'Items'}</span>
                </div>

                <div class="catalog-grid">
                    ${groupItems.map(item => renderProductCard(item, isStaffOrOfficer, canManage, LOW_STOCK_THRESHOLD)).join('')}
                </div>
            </section>
        `;
    }).join('');
}

function addToCartWithDetails(itemId, size, quantity) {
    if (!AppState.cart) AppState.cart = [];

    const item = AppState.supply.find(i => i.id === itemId);
    if (!item) return;

    if (item.hideFromCatalog === true || item.hideFromCatalog === 'true') {
        showToast("Squadron property items cannot be added to cart.");
        return;
    }

    const existingIndex = AppState.cart.findIndex(c => c.id === itemId && c.selectedSize === size);

    if (existingIndex >= 0) {
        AppState.cart[existingIndex].quantity += quantity;
    } else {
        AppState.cart.push({
            ...item,
            selectedSize: size,
            quantity: quantity
        });
    }

    saveCart();
    showToast(`Added ${item.title} to cart`);
}

/* ==========================================================================
   OFFICER ITEM EDITOR, SIZE MANAGER, CATEGORY EDITOR & BULK SPREADSHEET
   ========================================================================== */

function renderSizeFormRows(stockMap = { "OS": 0 }, mergeWithExisting = false) {
    const container = document.getElementById('size-rows-container');
    if (!container) return;

    let targetStockMap = { ...stockMap };

    if (mergeWithExisting) {
        const currentMap = getStockMapFromFormRows();
        if (currentMap["OS"] === 0 && Object.keys(stockMap).length > 0 && !stockMap["OS"]) {
            delete currentMap["OS"];
        }
        const mergedKeys = new Set([...Object.keys(currentMap), ...Object.keys(stockMap)]);
        targetStockMap = {};

        mergedKeys.forEach(sz => {
            targetStockMap[sz] = currentMap[sz] !== undefined ? currentMap[sz] : (stockMap[sz] || 0);
        });
    }

    const entries = Object.entries(targetStockMap);
    if (entries.length === 0) entries.push(["OS", 0]);

    container.innerHTML = entries.map(([size, qty]) => `
        <div class="size-input-row">
            <div style="flex:1;">
                <input type="text" value="${formatSizeDisplay(size)}" class="form-input size-label-input font-mono" style="text-transform:uppercase; font-weight:700;" placeholder="Size (e.g. S, M, L, OS)">
            </div>
            <div style="width:4.5rem;">
                <input type="number" min="0" value="${qty}" class="form-input size-qty-input" style="text-align:center; font-weight:700;" title="Quantity">
            </div>
            <button type="button" data-action="remove-size-row" class="drawer-item__remove" title="Remove Size">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        </div>
    `).join('');
}

function getStockMapFromFormRows() {
    const rows = document.querySelectorAll('.size-input-row');
    const stockMap = {};

    rows.forEach(row => {
        const sizeInput = row.querySelector('.size-label-input');
        const qtyInput = row.querySelector('.size-qty-input');
        const size = normalizeSizeKey(sizeInput?.value || "OS");
        const qty = parseInt(qtyInput?.value, 10);

        if (size) {
            stockMap[size] = (stockMap[size] || 0) + (!isNaN(qty) && qty >= 0 ? qty : 0);
        }
    });

    return Object.keys(stockMap).length > 0 ? stockMap : { "OS": 0 };
}

function setupSizeManagerEvents() {
    const sizeContainer = document.getElementById('size-rows-container');
    sizeContainer?.addEventListener('click', (e) => {
        const removeBtn = e.target.closest('[data-action="remove-size-row"]');
        if (removeBtn) {
            const row = removeBtn.closest('.size-input-row');
            if (document.querySelectorAll('.size-input-row').length > 1) {
                row.remove();
            } else {
                showToast("An item must have at least one size entry.");
            }
        }
    });

    document.getElementById('btn-add-size-row')?.addEventListener('click', () => {
        const currentStock = getStockMapFromFormRows();
        currentStock[`SZ_${Object.keys(currentStock).length + 1}`] = 0;
        renderSizeFormRows(currentStock);
    });

    document.getElementById('preset-s-m-l')?.addEventListener('click', () => {
        renderSizeFormRows({ "X-SMALL": 0, "SMALL": 0, "MEDIUM": 0, "LARGE": 0, "XL": 0 }, true);
    });

    document.getElementById('preset-hats')?.addEventListener('click', () => {
        renderSizeFormRows({
            "6": 0, "6 3/8": 0, "6 1/2": 0, "6 5/8": 0, "6 3/4": 0,
            "6 7/8": 0, "7": 0, "7 1/8": 0, "7 1/4": 0, "7 3/8": 0,
            "7 1/2": 0, "7 5/8": 0, "7 3/4": 0, "7 7/8": 0, "8": 0
        }, true);
    });

    document.getElementById('preset-ocp')?.addEventListener('click', () => {
        renderSizeFormRows({
            "EXTRA SMALL - REGULAR": 0, "SMALL - REGULAR": 0, "SMALL - SHORT": 0, "SMALL - LONG": 0,
            "MEDIUM - REGULAR": 0, "MEDIUM - SHORT": 0, "MEDIUM - LONG": 0,
            "LARGE - REGULAR": 0, "LARGE - SHORT": 0, "LARGE - LONG": 0,
            "EXTRA LARGE - REGULAR": 0, "EXTRA LARGE - LONG": 0
        }, true);
    });

    document.getElementById('preset-female')?.addEventListener('click', () => {
        renderSizeFormRows({
            "2R": 0, "4R": 0, "6R": 0, "8R": 0,
            "10R": 0, "12R": 0, "14R": 0, "16R": 0, "18R": 0
        }, true);
    });

    document.getElementById('preset-dress-shirts')?.addEventListener('click', () => {
        renderSizeFormRows({
            "14.5 / 32-33": 0, "15 / 32-33": 0, "15.5 / 32-33": 0, "15.5 / 34-35": 0,
            "16 / 32-33": 0, "16 / 34-35": 0, "16.5 / 34-35": 0, "17 / 34-35": 0
        }, true);
    });
}

function getAllAvailableCategories() {
    const existingCategories = new Set(DEFAULT_CATEGORIES);
    (AppState.supply || []).forEach(item => {
        getItemCategories(item).forEach(c => existingCategories.add(c));
    });
    return Array.from(existingCategories);
}

function renderCategoryCheckboxes(selectedCategories = []) {
    const container = document.getElementById('category-checkboxes-container');
    if (!container) return;

    const allCategories = getAllAvailableCategories();
    const selectedArray = Array.isArray(selectedCategories)
        ? selectedCategories
        : String(selectedCategories || '').split(',').map(s => s.trim()).filter(Boolean);

    container.innerHTML = allCategories.map(cat => {
        const isChecked = selectedArray.includes(cat);
        return `
            <label class="pill-toggle">
                <input type="checkbox" name="form-category-checkbox" value="${cat}" ${isChecked ? 'checked' : ''}>
                <span>${cat}</span>
            </label>
        `;
    }).join('');
}

function getSelectedCategoriesFromForm() {
    const checkboxes = document.querySelectorAll('input[name="form-category-checkbox"]:checked');
    return Array.from(checkboxes).map(cb => cb.value);
}

function setupInlineCategoryEditor() {
    const btnToggle = document.getElementById('btn-toggle-cat-edit');
    const labelToggle = document.getElementById('label-cat-edit-toggle');
    const checkboxContainer = document.getElementById('category-checkboxes-container');
    const inlineEditor = document.getElementById('category-inline-editor');

    btnToggle?.addEventListener('click', () => {
        const isEditing = !inlineEditor?.classList.contains('is-hidden');
        if (isEditing) {
            inlineEditor?.classList.add('is-hidden');
            checkboxContainer?.classList.remove('is-hidden');
            if (labelToggle) labelToggle.textContent = 'Edit Names';
        } else {
            renderInlineCategoryRows();
            checkboxContainer?.classList.add('is-hidden');
            inlineEditor?.classList.remove('is-hidden');
            if (labelToggle) labelToggle.textContent = 'Done Editing';
        }
    });
}

function renderInlineCategoryRows() {
    const container = document.getElementById('category-inline-editor');
    if (!container) return;

    const allCategories = getAllAvailableCategories();
    container.innerHTML = allCategories.map(cat => `
        <div class="inline-cat-row">
            <input type="text" data-original="${cat}" value="${cat}" class="form-input inline-cat-input">
            <button type="button" data-action="save-inline-rename" data-original="${cat}" class="btn btn--indigo">Save</button>
            <button type="button" data-action="delete-inline-cat" data-original="${cat}" class="drawer-item__remove" title="Delete">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        </div>
    `).join('');

    container.querySelectorAll('[data-action="save-inline-rename"]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const oldName = btn.dataset.original;
            const row = btn.closest('.inline-cat-row');
            const newName = row?.querySelector('.inline-cat-input')?.value.trim();
            if (!newName || newName === oldName) return;
            await renameCategoryGlobally(oldName, newName);
        });
    });

    container.querySelectorAll('[data-action="delete-inline-cat"]').forEach(btn => {
        btn.addEventListener('click', () => {
            const catName = btn.dataset.original;
            openConfirmModal({
                title: 'Remove Category?',
                message: `Remove <strong>${catName}</strong> from all supply items?`,
                confirmLabel: 'Remove Category',
                onConfirm: () => deleteCategoryGlobally(catName)
            });
        });
    });
}

async function renameCategoryGlobally(oldName, newName) {
    let count = 0;
    for (const item of AppState.supply || []) {
        const cats = getItemCategories(item);
        if (cats.includes(oldName)) {
            const updated = Array.from(new Set(cats.map(c => c === oldName ? newName : c)));
            await updateSupplyItem(item.id, { categories: updated });
            count++;
        }
    }
    await loadSupply(false);
    renderInlineCategoryRows();
    showToast(`Renamed "${oldName}" to "${newName}" across ${count} items!`);
}

async function deleteCategoryGlobally(catName) {
    let count = 0;
    for (const item of AppState.supply || []) {
        const cats = getItemCategories(item);
        if (cats.includes(catName)) {
            const updated = cats.filter(c => c !== catName);
            await updateSupplyItem(item.id, { categories: updated.length > 0 ? updated : ["General"] });
            count++;
        }
    }
    await loadSupply(false);
    renderInlineCategoryRows();
    showToast(`Removed "${catName}" from ${count} items.`);
}

function setupImageUploadListeners() {
    const fileInput = document.getElementById('form-image-file');
    const imgPreview = document.getElementById('modal-image-preview');
    const pathInput = document.getElementById('form-image-path');

    fileInput?.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (event) => {
                const base64Data = event.target.result;
                if (pathInput) pathInput.value = base64Data;
                if (imgPreview) {
                    imgPreview.src = base64Data;
                    imgPreview.classList.remove('is-hidden');
                }
            };
            reader.readAsDataURL(file);
        }
    });

    pathInput?.addEventListener('input', () => {
        if (imgPreview) {
            if (pathInput.value) {
                imgPreview.src = pathInput.value;
                imgPreview.classList.remove('is-hidden');
            } else {
                imgPreview.classList.add('is-hidden');
            }
        }
    });
}

function openItemModal(targetDocId = null) {
    const modal = document.getElementById('item-modal');
    if (!modal) return;

    document.getElementById('category-inline-editor')?.classList.add('is-hidden');
    document.getElementById('category-checkboxes-container')?.classList.remove('is-hidden');
    const labelToggle = document.getElementById('label-cat-edit-toggle');
    if (labelToggle) labelToggle.textContent = 'Edit Names';

    const item = (AppState.supply || []).find(i => (i.id || i.docId) === targetDocId);
    const imgPreview = document.getElementById('modal-image-preview');
    const hideCheckbox = document.getElementById('form-hide-from-catalog');
    const deleteBtn = document.getElementById('btn-delete-item-modal');

    if (targetDocId && item) {
        document.getElementById('modal-title').textContent = 'Edit Item';
        document.getElementById('form-doc-id').value = item.id || item.docId;
        document.getElementById('form-location-code').value = item.locationCode || '';
        document.getElementById('form-location').value = item.location || '';
        document.getElementById('form-title').value = item.title || '';
        document.getElementById('form-price').value = item.price || '';

        renderCategoryCheckboxes(getItemCategories(item));
        renderSizeFormRows(item.stock || { "OS": 0 });

        if (hideCheckbox) hideCheckbox.checked = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
        deleteBtn?.classList.remove('is-hidden');

        const imageVal = item.image || '';
        document.getElementById('form-image-path').value = imageVal;
        if (imgPreview) {
            if (imageVal) {
                imgPreview.src = imageVal;
                imgPreview.classList.remove('is-hidden');
            } else {
                imgPreview.classList.add('is-hidden');
            }
        }

        document.getElementById('form-vanguard-url').value = item.vanguardUrl || '';
    } else {
        document.getElementById('modal-title').textContent = 'Add New Item';
        document.getElementById('form-doc-id').value = '';
        document.getElementById('item-form').reset();
        renderCategoryCheckboxes([]);
        renderSizeFormRows({ "OS": 1 });
        if (hideCheckbox) hideCheckbox.checked = false;
        deleteBtn?.classList.add('is-hidden');
        if (imgPreview) imgPreview.classList.add('is-hidden');
    }

    modal.classList.remove('is-hidden');
}

function closeItemModal() {
    document.getElementById('item-modal')?.classList.add('is-hidden');
    document.getElementById('direct-issue-modal')?.classList.add('is-hidden');
}

async function handleItemFormSubmit() {
    const docId = document.getElementById('form-doc-id').value;
    const rawTag = document.getElementById('form-location-code').value;
    const formattedTag = formatLocationCode(rawTag);
    document.getElementById('form-location-code').value = formattedTag;

    if (!isValidLocationCode(formattedTag)) {
        if (window.showAlert) window.showAlert("Invalid Location Tag format!", "Please use 2 letters followed by 2 numbers (e.g. AA-00 or A1-04).", "error");
        document.getElementById('form-location-code').focus();
        return;
    }

    const stockMap = getStockMapFromFormRows();
    const hideCheckbox = document.getElementById('form-hide-from-catalog');
    const selectedCategories = getSelectedCategoriesFromForm();

    const itemData = {
        locationCode: formattedTag,
        location: document.getElementById('form-location').value,
        title: document.getElementById('form-title').value,
        price: parseFloat(document.getElementById('form-price').value) || 0,
        categories: selectedCategories.length > 0 ? selectedCategories : ["General"],
        stock: stockMap,
        hideFromCatalog: hideCheckbox ? hideCheckbox.checked : false,
        image: document.getElementById('form-image-path').value.trim(),
        vanguardUrl: document.getElementById('form-vanguard-url').value.trim()
    };

    try {
        if (docId) {
            await updateSupplyItem(docId, itemData);
        } else {
            await createSupplyItem(itemData);
        }
        await loadSupply(false);
        closeItemModal();
        showToast("Supply item saved!");
    } catch (err) {
        if (window.showAlert) window.showAlert("Failed to save item", err.message, "error");
    }
}

async function openDirectIssueModal(itemId) {
    const item = (AppState.supply || []).find(i => (i.id || i.docId) === itemId);
    const modal = document.getElementById('direct-issue-modal');
    const memberSelect = document.getElementById('direct-issue-member-select');
    const sizeSelect = document.getElementById('direct-issue-size-select');
    const titleEl = document.getElementById('direct-issue-item-title');

    if (!item || !modal) return;
    activeDirectIssueItemId = itemId;

    if (titleEl) titleEl.textContent = `${item.title || 'Untitled Item'} (${item.locationCode || 'N/A'})`;

    const stockMap = item.stock || { "OS": 0 };
    if (sizeSelect) {
        sizeSelect.innerHTML = Object.entries(stockMap)
            .map(([size, qty]) => `<option value="${size}" ${qty <= 0 ? 'disabled' : ''}>${formatSizeDisplay(size)} (${qty} available)</option>`)
            .join('');
    }

    try {
        const users = await getAllUsers();
        if (memberSelect) {
            memberSelect.innerHTML = `<option value="">-- Select Member --</option>` +
                (users || []).map(u => {
                    const displayName = u.fullName || u.email || 'Unnamed Member';
                    const uId = u.uid || u.id;
                    return `<option value="${uId}" data-name="${displayName}" data-email="${u.email || ''}">${displayName}</option>`;
                }).join('');
        }
    } catch {
        if (memberSelect) memberSelect.innerHTML = `<option value="">Error loading members</option>`;
    }

    modal.classList.remove('is-hidden');
}

function setupDirectIssueForm() {
    const modal = document.getElementById('direct-issue-modal');
    document.getElementById('btn-close-direct-issue-modal')?.addEventListener('click', closeItemModal);
    document.getElementById('btn-cancel-direct-issue-modal')?.addEventListener('click', closeItemModal);
    modal?.addEventListener('click', (e) => { if (e.target === modal) closeItemModal(); });

    document.getElementById('direct-issue-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!activeDirectIssueItemId) return;

        const memberSelect = document.getElementById('direct-issue-member-select');
        const selectedOption = memberSelect.options[memberSelect.selectedIndex];
        const sizeSelect = document.getElementById('direct-issue-size-select');
        const submitBtn = document.getElementById('btn-submit-direct-issue');

        if (!memberSelect.value) {
            if (window.showAlert) window.showAlert("Select Member", "Please select a member to receive gear.", "error");
            return;
        }

        const memberData = {
            uid: memberSelect.value,
            fullName: selectedOption.dataset.name,
            email: selectedOption.dataset.email
        };

        try {
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Issuing...`;
            }

            await issueSupplyItemToMember(activeDirectIssueItemId, memberData, sizeSelect.value);
            closeItemModal();
            await loadSupply(false);
            showToast(`Successfully issued gear to ${memberData.fullName}!`);
        } catch (err) {
            if (window.showAlert) window.showAlert("Issue Failed", err.message, "error");
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = `<i class="fa-solid fa-check"></i> Confirm &amp; Issue Gear`;
            }
        }
    });
}

function setupItemAndBulkModals() {
    const tagInput = document.getElementById('form-location-code');
    tagInput?.addEventListener('blur', () => { tagInput.value = formatLocationCode(tagInput.value); });

    document.getElementById('btn-add-new-category')?.addEventListener('click', () => {
        const input = document.getElementById('input-new-category');
        const newCatName = input?.value.trim();
        if (!newCatName) return;

        const currentSelected = getSelectedCategoriesFromForm();
        if (!currentSelected.includes(newCatName)) currentSelected.push(newCatName);

        renderCategoryCheckboxes(currentSelected);
        if (input) input.value = '';
        showToast(`Added category: ${newCatName}`);
    });

    document.getElementById('item-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleItemFormSubmit();
    });

    document.getElementById('btn-delete-item-modal')?.addEventListener('click', () => {
        const docId = document.getElementById('form-doc-id').value;
        const title = document.getElementById('form-title').value || 'this item';
        if (!docId) return;

        openConfirmModal({
            title: 'Delete Supply Item?',
            message: `Permanently delete <strong>${title}</strong> from inventory? This cannot be undone.`,
            confirmLabel: 'Delete Item',
            onConfirm: async () => {
                await deleteSupplyItem(docId);
                await loadSupply(false);
                closeItemModal();
                showToast(`Deleted "${title}" from inventory.`);
            }
        });
    });

    document.getElementById('btn-close-item-modal')?.addEventListener('click', closeItemModal);
    document.getElementById('btn-cancel-item-modal')?.addEventListener('click', closeItemModal);

    /* --- BULK SPREADSHEET & CSV EDITOR --- */
    const bulkModal = document.getElementById('bulk-import-modal');
    const textarea = document.getElementById('bulk-import-textarea');
    const sheetContainer = document.getElementById('bulk-sheet-container');
    const sheetTbody = document.getElementById('bulk-sheet-tbody');
    const tabSheet = document.getElementById('tab-bulk-sheet');
    const tabJson = document.getElementById('tab-bulk-json');
    const btnAddSheetRow = document.getElementById('btn-add-bulk-sheet-row');
    const btnExportCsv = document.getElementById('btn-export-bulk-csv');
    const inputImportCsv = document.getElementById('input-import-bulk-csv');
    const lblImportCsv = document.getElementById('lbl-import-bulk-csv');
    const btnOpenBulk = document.getElementById('btn-open-bulk-import');
    const btnExportBulk = document.getElementById('btn-export-bulk-array');
    const btnUnlockBulk = document.getElementById('btn-unlock-bulk-editor');
    const lockStatusBadge = document.getElementById('bulk-lock-status');
    const btnCloseBulk = document.getElementById('btn-close-bulk-modal');
    const btnCancelBulk = document.getElementById('btn-cancel-bulk-modal');
    const btnRunBulk = document.getElementById('btn-run-bulk-import');

    let bulkEditorLocked = true;

    const formatStockToCell = (stockObj) => {
        if (!stockObj || typeof stockObj !== 'object') return 'OS: 0';
        return Object.entries(stockObj).map(([sz, qty]) => `${sz}: ${qty}`).join(', ');
    };

    const parseCellToStock = (cellText) => {
        const clean = String(cellText || '').trim();
        if (!clean) return { "OS": 0 };
        if (/^\d+$/.test(clean)) return { "OS": parseInt(clean, 10) };

        const map = {};
        clean.split(',').forEach(part => {
            const [rawSize, rawQty] = part.split(':');
            if (rawSize && rawSize.trim()) {
                const key = normalizeSizeKey(rawSize.trim());
                const qty = parseInt((rawQty || '0').trim(), 10);
                map[key] = !isNaN(qty) && qty >= 0 ? qty : 0;
            }
        });
        return Object.keys(map).length > 0 ? map : { "OS": 0 };
    };

    const getSortedSupplyItems = () => {
        return [...(AppState.supply || [])].sort((a, b) => {
            const catA = getItemCategories(a)[0] || 'General';
            const catB = getItemCategories(b)[0] || 'General';
            const catCmp = catA.localeCompare(catB);
            return catCmp !== 0 ? catCmp : (a.title || '').localeCompare(b.title || '');
        }).map(item => {
            const stockMap = item.stock || { "OS": 0 };
            const sizes = Object.keys(stockMap);
            return {
                id: item.id || item.docId || "",
                locationCode: item.locationCode || "",
                location: item.location || "Main Supply Closet",
                title: item.title || "",
                categories: getItemCategories(item).length > 0 ? getItemCategories(item) : ["General"],
                price: parseFloat(item.price) || 0,
                status: item.status || "IN",
                sizes,
                isOneSize: sizes.length === 1 && sizes[0] === "OS",
                stock: stockMap,
                hideFromCatalog: Boolean(item.hideFromCatalog),
                image: item.image || "",
                vanguardUrl: item.vanguardUrl || ""
            };
        });
    };

    const createSheetRowHtml = (item, disabledAttr) => {
        const cats = getItemCategories(item);
        return `
            <tr data-id="${item.id || ''}" data-status="${item.status || 'IN'}">
                <td><input type="text" data-col="locationCode" value="${item.locationCode || ''}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="AA-01"></td>
                <td><input type="text" data-col="location" value="${(item.location || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="Rack A"></td>
                <td><input type="text" data-col="title" value="${(item.title || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="Item Title"></td>
                <td><input type="text" data-col="categories" value="${cats.join(', ').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="ABU, Gear"></td>
                <td><input type="number" step="0.01" data-col="price" value="${parseFloat(item.price) || 0}" ${disabledAttr} class="form-input size-qty-input font-mono"></td>
                <td><input type="text" data-col="stock" value="${formatStockToCell(item.stock)}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="38R: 2, 40R: 4"></td>
                <td><input type="text" data-col="image" value="${(item.image || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="/assets/... or https://..."></td>
                <td><input type="url" data-col="vanguardUrl" value="${(item.vanguardUrl || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="https://vanguardmil.com/..."></td>
                <td style="text-align:center;"><input type="checkbox" data-col="hideFromCatalog" ${item.hideFromCatalog ? 'checked' : ''} ${disabledAttr}></td>
                <td>
                    <button type="button" data-action="delete-sheet-row" ${disabledAttr} class="drawer-item__remove" title="Remove row">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </td>
            </tr>
        `;
    };

    const renderBulkSheet = (items) => {
        if (!sheetTbody) return;
        const disabledAttr = bulkEditorLocked ? 'disabled' : '';
        sheetTbody.innerHTML = items.map(item => createSheetRowHtml(item, disabledAttr)).join('');
    };

    const readItemsFromSheet = () => {
        if (!sheetTbody) return [];
        return Array.from(sheetTbody.querySelectorAll('tr')).map(tr => {
            const stock = parseCellToStock(tr.querySelector('[data-col="stock"]')?.value);
            const sizes = Object.keys(stock);
            const categories = (tr.querySelector('[data-col="categories"]')?.value || "General")
                .split(',').map(s => s.trim()).filter(Boolean);

            return {
                id: tr.dataset.id || "",
                locationCode: tr.querySelector('[data-col="locationCode"]')?.value.trim() || "",
                location: tr.querySelector('[data-col="location"]')?.value.trim() || "Main Supply Closet",
                title: tr.querySelector('[data-col="title"]')?.value.trim() || "Untitled Item",
                categories: categories.length > 0 ? categories : ["General"],
                price: parseFloat(tr.querySelector('[data-col="price"]')?.value) || 0,
                status: tr.dataset.status || "IN",
                sizes,
                isOneSize: sizes.length === 1 && sizes[0] === "OS",
                stock,
                hideFromCatalog: Boolean(tr.querySelector('[data-col="hideFromCatalog"]')?.checked),
                image: tr.querySelector('[data-col="image"]')?.value.trim() || "",
                vanguardUrl: tr.querySelector('[data-col="vanguardUrl"]')?.value.trim() || ""
            };
        });
    };

    const setBulkEditorLocked = (locked) => {
        bulkEditorLocked = locked;
        if (textarea) textarea.disabled = locked;
        if (btnRunBulk) btnRunBulk.disabled = locked;
        if (btnAddSheetRow) btnAddSheetRow.disabled = locked;
        if (inputImportCsv) inputImportCsv.disabled = locked;

        if (lblImportCsv) {
            lblImportCsv.style.opacity = locked ? '0.45' : '1';
            lblImportCsv.style.pointerEvents = locked ? 'none' : 'auto';
            lblImportCsv.style.cursor = locked ? 'not-allowed' : 'pointer';
        }

        sheetTbody?.querySelectorAll('input, button').forEach(el => { el.disabled = locked; });

        if (lockStatusBadge) {
            lockStatusBadge.className = locked ? 'badge badge--low' : 'badge badge--in';
            lockStatusBadge.innerHTML = locked
                ? `<i class="fa-solid fa-lock"></i> Editor Locked`
                : `<i class="fa-solid fa-lock-open"></i> Editor Unlocked`;
        }

        if (btnUnlockBulk) btnUnlockBulk.classList.toggle('is-hidden', !locked);
    };

    tabSheet?.addEventListener('click', () => {
        try {
            if (textarea?.value.trim()) {
                const parsed = JSON.parse(textarea.value);
                if (Array.isArray(parsed)) renderBulkSheet(parsed);
            }
        } catch { /* ignore */ }
        tabSheet.classList.add('is-active');
        tabJson?.classList.remove('is-active');
        sheetContainer?.classList.remove('is-hidden');
        textarea?.classList.add('is-hidden');
    });

    tabJson?.addEventListener('click', () => {
        if (textarea) textarea.value = JSON.stringify(readItemsFromSheet(), null, 4);
        tabJson.classList.add('is-active');
        tabSheet?.classList.remove('is-active');
        textarea?.classList.remove('is-hidden');
        sheetContainer?.classList.add('is-hidden');
    });

    btnAddSheetRow?.addEventListener('click', () => {
        if (bulkEditorLocked || !sheetTbody) return;
        sheetTbody.insertAdjacentHTML('beforeend', createSheetRowHtml({
            id: "", locationCode: "", location: "Main Supply Closet",
            title: "", categories: ["General"], price: 0, stock: { "OS": 1 }, hideFromCatalog: false
        }, ''));
        sheetTbody.lastElementChild?.querySelector('[data-col="locationCode"]')?.focus();
    });

    sheetTbody?.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-action="delete-sheet-row"]');
        if (delBtn && !bulkEditorLocked) delBtn.closest('tr')?.remove();
    });

    btnExportCsv?.addEventListener('click', () => {
        const items = sheetContainer?.classList.contains('is-hidden')
            ? JSON.parse(textarea?.value || '[]')
            : readItemsFromSheet();

        const esc = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
        const header = ['id', 'locationCode', 'location', 'title', 'categories', 'price', 'status', 'stock', 'image', 'vanguardUrl', 'hideFromCatalog'];
        const rows = items.map(i => [
            esc(i.id), esc(i.locationCode), esc(i.location), esc(i.title),
            esc(getItemCategories(i).join(', ')), esc(i.price), esc(i.status || 'IN'),
            esc(formatStockToCell(i.stock)), esc(i.image || ''), esc(i.vanguardUrl || ''),
            esc(i.hideFromCatalog ? 'TRUE' : 'FALSE')
        ].join(','));

        const blob = new Blob([[header.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `equipshare-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        showToast("Downloaded full Excel (.csv) spreadsheet!");
    });

    inputImportCsv?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (ev) => {
            const lines = String(ev.target?.result || '').split(/\r?\n/).filter(l => l.trim());
            if (lines.length < 2) return;

            const parseCsvLine = (line) => {
                const cols = [];
                let cur = '', inQuotes = false;
                for (let i = 0; i < line.length; i++) {
                    const ch = line[i];
                    if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
                    else if (ch === '"') { inQuotes = !inQuotes; }
                    else if (ch === ',' && !inQuotes) { cols.push(cur); cur = ''; }
                    else { cur += ch; }
                }
                cols.push(cur);
                return cols;
            };

            const parsedItems = lines.slice(1).map(line => {
                const [id, locationCode, location, title, cats, price, status, stock, image, vanguardUrl, hide] = parseCsvLine(line);
                const stockMap = parseCellToStock(stock);
                const sizes = Object.keys(stockMap);
                return {
                    id: (id || '').trim(),
                    locationCode: (locationCode || '').trim(),
                    location: (location || 'Main Supply Closet').trim(),
                    title: (title || 'Untitled Item').trim(),
                    categories: (cats || 'General').split(',').map(s => s.trim()).filter(Boolean),
                    price: parseFloat(price) || 0,
                    status: (status || 'IN').trim().toUpperCase(),
                    sizes,
                    isOneSize: sizes.length === 1 && sizes[0] === 'OS',
                    stock: stockMap,
                    image: (image || '').trim(),
                    vanguardUrl: (vanguardUrl || '').trim(),
                    hideFromCatalog: String(hide || '').trim().toUpperCase() === 'TRUE'
                };
            });

            renderBulkSheet(parsedItems);
            if (textarea) textarea.value = JSON.stringify(parsedItems, null, 4);
            showToast(`Loaded ${parsedItems.length} rows from CSV!`);
            inputImportCsv.value = '';
        };
        reader.readAsText(file);
    });

    btnUnlockBulk?.addEventListener('click', () => {
        setBulkEditorLocked(false);
        showToast("Bulk editor unlocked.");
    });

    btnOpenBulk?.addEventListener('click', () => {
        const initialItems = getSortedSupplyItems();
        renderBulkSheet(initialItems);
        if (textarea) textarea.value = JSON.stringify(initialItems, null, 4);

        tabSheet?.classList.add('is-active');
        tabJson?.classList.remove('is-active');
        sheetContainer?.classList.remove('is-hidden');
        textarea?.classList.add('is-hidden');
        setBulkEditorLocked(true);

        bulkModal?.classList.remove('is-hidden');
    });

    btnExportBulk?.addEventListener('click', async () => {
        const items = sheetContainer?.classList.contains('is-hidden')
            ? JSON.parse(textarea?.value || '[]')
            : readItemsFromSheet();
        const code = JSON.stringify(items, null, 4);
        if (textarea) textarea.value = code;
        try {
            await navigator.clipboard.writeText(code);
            showToast("Copied current inventory JSON to clipboard!");
        } catch {
            showToast("Updated JSON view.");
        }
    });

    btnCloseBulk?.addEventListener('click', () => bulkModal?.classList.add('is-hidden'));
    btnCancelBulk?.addEventListener('click', () => bulkModal?.classList.add('is-hidden'));

    btnRunBulk?.addEventListener('click', async () => {
        if (bulkEditorLocked) return;

        try {
            let itemsArray;
            if (!sheetContainer?.classList.contains('is-hidden')) {
                itemsArray = readItemsFromSheet();
            } else {
                const cleanedCode = (textarea?.value || '').trim()
                    .replace(/^(export\s+)?(const|let|var)\s+[a-zA-Z0-9_$]+\s*=\s*/, '')
                    .replace(/;$/, '');
                itemsArray = Function(`"use strict"; return (${cleanedCode});`)();
            }

            if (!Array.isArray(itemsArray) || itemsArray.length === 0) {
                throw new Error("Inventory list cannot be empty.");
            }

            btnRunBulk.disabled = true;
            btnRunBulk.textContent = "Saving...";

            let tagCounter = (AppState.supply?.length || 0) + 1;
            const prepared = itemsArray.map(item => ({
                ...item,
                locationCode: item.locationCode
                    ? formatLocationCode(item.locationCode)
                    : `IN-${String(tagCounter++).padStart(2, '0')}`
            }));

            const { updated, created } = await bulkUpsertSupplyItems(prepared);
            showToast(`Bulk sync complete: ${updated} updated, ${created} created!`);

            bulkModal?.classList.add('is-hidden');
            setBulkEditorLocked(true);
            await loadSupply(true);
        } catch (err) {
            if (window.showAlert) window.showAlert("Save Failed", err.message, "error");
            btnRunBulk.disabled = false;
        } finally {
            btnRunBulk.innerHTML = `<i class="fa-solid fa-cloud-arrow-up"></i> Save All Changes`;
        }
    });
}