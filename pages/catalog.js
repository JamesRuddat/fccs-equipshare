// /pages/catalog.js - Shop Catalog, Quick Category Pills, Sort Dropdown, Officer 3-Dots Menu & Bulk Spreadsheet Editor
import { AppState, saveCart, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    getSupplyItems,
    getPublicSupplyItems,
    getCachedSupplySnapshot,
    getAllIssuedEquipment,
    getAllPendingRequests,
    updateSupplyItem,
    deleteSupplyItem,
    bulkUpsertSupplyItems,
    normalizeSizeKey,
    recordItemView
} from '/js/firebase-db.js';
import {
    CAP_FALLBACK_IMAGE,
    formatLocationCode,
    formatSizeDisplay,
    formatQtyDisplay,
    getItemCategories,
    isCustomCategoryItem
} from '/js/modules/itemHelpers.js';
import {
    setupItemModals,
    openConfirmModal,
    openItemModal,
    openDirectIssueModal
} from '/js/components/itemModals.js';
import { addToRequisitionQueue } from '/js/modules/requisitionDrawer.js';
import { ROLES, PERMISSIONS, hasPermission } from '/js/roles.js';

const PRIORITY_CATEGORY = 'Uniform';
let supplyLoaded = false;

document.addEventListener('DOMContentLoaded', async () => {
    setupItemModals({
        onSaved: () => loadSupply(false),
        onDeleted: () => loadSupply(false),
        onIssued: () => loadSupply(false),
        getAllItems: () => AppState.supply || []
    });

    setupEventListeners();
    setupBulkModal();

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

function compareCategories(a, b) {
    const aIsUniform = a.toLowerCase().includes(PRIORITY_CATEGORY.toLowerCase());
    const bIsUniform = b.toLowerCase().includes(PRIORITY_CATEGORY.toLowerCase());
    if (aIsUniform && !bIsUniform) return -1;
    if (!aIsUniform && bIsUniform) return 1;
    return a.localeCompare(b);
}

/* --- DATA LOADING & FILTERS --- */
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
    sizeSelect.innerHTML = `<option value="ALL">All Types</option>` +
        Array.from(sizesSet).sort().map(sz => `<option value="${sz}" ${sz === currentSelection ? 'selected' : ''}>${sz}</option>`).join('');
}

function renderCategoryPills(baseItems, selectedCategory) {
    const container = document.getElementById('catalog-filter-pills');
    if (!container) return;

    const counts = new Map();
    baseItems.forEach(item => {
        getItemCategories(item).forEach(cat => {
            const clean = cat.trim();
            if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
        });
    });

    const topCats = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12);

    const pills = [
        { label: `All`, value: 'ALL' },
        ...topCats.map(([cat, count]) => ({ label: `${cat}`, value: cat }))
    ];

    container.innerHTML = pills.map(p => {
        const isActive = selectedCategory === p.value;
        return `<button type="button" class="btn ${isActive ? 'btn--primary' : 'btn--neu'}" data-cat-pill="${p.value}" style="font-size:0.75rem; padding:0.35rem 0.7rem;">${p.label}</button>`;
    }).join('');

    container.querySelectorAll('[data-cat-pill]').forEach(btn => {
        btn.addEventListener('click', () => {
            const catSelect = document.getElementById('shop-category');
            if (catSelect) catSelect.value = btn.dataset.catPill || 'ALL';
            renderShopItems();
        });
    });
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
    const shopSort = document.getElementById('catalog-sort-select');
    const showHiddenToggle = document.getElementById('toggle-show-hidden-catalog');

    if (shopSearch) shopSearch.addEventListener('input', renderShopItems);
    if (shopCat) shopCat.addEventListener('change', renderShopItems);
    if (shopStatus) shopStatus.addEventListener('change', renderShopItems);
    if (shopSize) shopSize.addEventListener('change', renderShopItems);
    if (shopSort) shopSort.addEventListener('change', renderShopItems);
    if (showHiddenToggle) showHiddenToggle.addEventListener('change', renderShopItems);

    document.getElementById('btn-reset-filters')?.addEventListener('click', () => {
        if (shopSearch) shopSearch.value = '';
        if (shopCat) shopCat.value = 'ALL';
        if (shopSize) shopSize.value = 'ALL';
        if (shopStatus) shopStatus.value = 'IN';
        if (shopSort) shopSort.value = 'stock';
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
            const vanguardLink = e.target.closest('a[href]');

            if (actionBtn) {
                e.preventDefault();
                e.stopPropagation();

                const action = actionBtn.dataset.action;
                const itemId = actionBtn.dataset.itemId;
                const card = e.target.closest('.product-card');
                const item = AppState.supply.find(i => i.id === itemId);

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
                        if (item) recordItemView(item.id, item.title);
                    }
                } else if (action === 'add-to-requisition' && item) {
                    addToRequisitionQueue(item, 1);
                } else if (action === 'card-edit-item' && item) {
                    openItemModal(item);
                } else if (action === 'card-direct-issue' && item) {
                    openDirectIssueModal(item);
                } else if (action === 'card-stock-delta' && item) {
                    const delta = parseInt(actionBtn.dataset.delta, 10) || 0;
                    const sizeSelect = card?.querySelector('.card-size-select');
                    const targetSize = normalizeSizeKey(
                        sizeSelect ? sizeSelect.value : (Object.keys(item.stock || { OS: 0 })[0] || 'OS')
                    );
                    const stockMap = { ...(item.stock || { OS: 0 }) };
                    stockMap[targetSize] = Math.max(0, (parseInt(stockMap[targetSize] || 0, 10)) + delta);

                    try {
                        await updateSupplyItem(itemId, { stock: stockMap });
                        await loadSupply(false);
                        showToast(`${item.title} (${formatSizeDisplay(targetSize)}: ${formatQtyDisplay(stockMap[targetSize], item)})`);
                    } catch (err) {
                        if (window.showAlert) window.showAlert("Stock Update Failed", err.message, "error");
                    }
                } else if (action === 'card-toggle-visibility' && item) {
                    const nextHidden = !Boolean(item.hideFromCatalog);
                    try {
                        await updateSupplyItem(itemId, { hideFromCatalog: nextHidden });
                        await loadSupply(false);
                        showToast(nextHidden ? `Hidden "${item.title}" from catalog.` : `Made "${item.title}" visible in catalog.`);
                    } catch (err) {
                        if (window.showAlert) window.showAlert("Visibility Toggle Failed", err.message, "error");
                    }
                } else if (action === 'card-delete-item' && item) {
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
            } else if (vanguardLink && cardEl) {
                const item = AppState.supply.find(i => i.id === cardEl.dataset.itemId);
                if (item) recordItemView(item.id, item.title);
            } else if (cardEl && !e.target.closest('select') && !e.target.closest('.product-card__admin-wrap')) {
                const itemId = cardEl.dataset.itemId;
                const item = AppState.supply.find(i => i.id === itemId);
                if (item) recordItemView(item.id, item.title);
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

/* --- RENDERING --- */
function sortItemsWithinGroup(items, isStaffOrOfficer, lowStockThreshold, sortMode = 'stock') {
    const getTotalStock = (item) =>
        Object.values(item.stock || { "OS": 0 }).reduce((sum, q) => sum + (parseInt(q, 10) || 0), 0);

    return [...items].sort((a, b) => {
        if (sortMode === 'price-asc') {
            return (parseFloat(a.price) || 0) - (parseFloat(b.price) || 0);
        }
        if (sortMode === 'price-desc') {
            return (parseFloat(b.price) || 0) - (parseFloat(a.price) || 0);
        }
        if (sortMode === 'title-asc') {
            return (a.title || '').localeCompare(b.title || '');
        }

        // Default 'stock': In Stock first, low stock prioritized for staff
        const qtyA = getTotalStock(a);
        const qtyB = getTotalStock(b);
        const inA = qtyA > 0 && a.status === 'IN' ? 1 : 0;
        const inB = qtyB > 0 && b.status === 'IN' ? 1 : 0;
        if (inB !== inA) return inB - inA;

        if (isStaffOrOfficer) {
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
    const isDiscontinued = item.vanguardDiscontinued === true;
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
        statusPill = `<span class="badge badge--low">${formatQtyDisplay(totalQty, item)} left</span>`;
    } else if (isHidden) {
        statusPill = `<span class="badge badge--neutral">Unit Only</span>`;
    } else if (isCustom && !isAvailable) {
        statusPill = `<span class="badge badge--neutral">Custom Order</span>`;
    } else if (isAvailable) {
        statusPill = `<span class="badge badge--in">${formatQtyDisplay(totalQty, item)} in stock</span>`;
    } else {
        statusPill = `<span class="badge badge--out">Out</span>`;
    }

    if (isDiscontinued && isStaffOrOfficer) {
        statusPill += ` <span class="badge badge--out" title="No longer listed on Vanguard">Removed on Vanguard</span>`;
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
                const label = formatSizeDisplay(sz);
                const selectedAttr = sz === firstInStockSize ? 'selected' : '';
                return `<option value="${sz}" ${count <= 0 || isHidden ? 'disabled' : ''} ${selectedAttr}>${label} (${formatQtyDisplay(count, item)})</option>`;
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
    const sortMode = document.getElementById('catalog-sort-select')?.value || 'stock';

    const LOW_STOCK_THRESHOLD = 2;

    // Filter everything except category so pill counts reflect current search/status/size
    const baseFiltered = (AppState.supply || []).filter(item => {
        const isHidden = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
        if (isHidden && !showHiddenItems) return false;

        const matchSearch = (item.title || '').toLowerCase().includes(searchTerm) ||
                            (item.locationCode || '').toLowerCase().includes(searchTerm);

        const itemSizes = item.stock ? Object.keys(item.stock) : (Array.isArray(item.sizes) ? item.sizes : [item.size].filter(Boolean));
        const isCustom = isCustomCategoryItem(item);

        const matchStatus = selectedStatus === 'ALL' || item.status === selectedStatus || (selectedStatus === 'IN' && isCustom);
        const matchSize = selectedSize === 'ALL' || itemSizes.includes(selectedSize);

        return matchSearch && matchStatus && matchSize;
    });

    renderCategoryPills(baseFiltered, selectedCategory);

    const filtered = selectedCategory === 'ALL'
        ? baseFiltered
        : baseFiltered.filter(item => getItemCategories(item).includes(selectedCategory));

    const countEl = document.getElementById('catalog-result-count');
    if (countEl) countEl.textContent = filtered.length;

    const resetBtn = document.getElementById('btn-reset-filters');
    const hasActiveFilters = searchTerm !== '' || selectedCategory !== 'ALL' || selectedSize !== 'ALL' || selectedStatus !== 'IN' || sortMode !== 'stock';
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

    // Flat sorted grid when filtering a specific category OR using a custom sort
    if (selectedCategory !== 'ALL' || sortMode !== 'stock') {
        container.classList.add('catalog-grid');
        const sorted = sortItemsWithinGroup(filtered, isStaffOrOfficer, LOW_STOCK_THRESHOLD, sortMode);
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
        const groupItems = sortItemsWithinGroup(groups[categoryName], isStaffOrOfficer, LOW_STOCK_THRESHOLD, sortMode);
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

/* --- BULK SPREADSHEET & CSV EDITOR (CATALOG ONLY) --- */
function setupBulkModal() {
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
                soldInPairs: Boolean(item.soldInPairs),
                image: item.image || "",
                vanguardUrl: item.vanguardUrl || "",
                sku: item.sku || "",
                variantId: item.variantId || ""
            };
        });
    };

    const createSheetRowHtml = (item, disabledAttr) => {
        const cats = getItemCategories(item);
        return `
            <tr data-id="${item.id || ''}" data-status="${item.status || 'IN'}" data-sku="${(item.sku || '').replace(/"/g, '&quot;')}" data-variant-id="${(item.variantId || '').replace(/"/g, '&quot;')}">
                <td><input type="text" data-col="locationCode" value="${item.locationCode || ''}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="AA-01"></td>
                <td><input type="text" data-col="location" value="${(item.location || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="Rack A"></td>
                <td><input type="text" data-col="title" value="${(item.title || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="Item Title"></td>
                <td><input type="text" data-col="categories" value="${cats.join(', ').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="ABU, Gear"></td>
                <td><input type="number" step="0.01" data-col="price" value="${parseFloat(item.price) || 0}" ${disabledAttr} class="form-input size-qty-input font-mono"></td>
                <td><input type="text" data-col="stock" value="${formatStockToCell(item.stock)}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="38R: 2, 40R: 4"></td>
                <td><input type="text" data-col="image" value="${(item.image || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="/assets/... or https://..."></td>
                <td><input type="url" data-col="vanguardUrl" value="${(item.vanguardUrl || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="https://vanguardmil.com/..."></td>
                <td style="text-align:center;"><input type="checkbox" data-col="hideFromCatalog" ${item.hideFromCatalog ? 'checked' : ''} ${disabledAttr}></td>
                <td style="text-align:center;"><input type="checkbox" data-col="soldInPairs" ${item.soldInPairs ? 'checked' : ''} ${disabledAttr}></td>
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
                soldInPairs: Boolean(tr.querySelector('[data-col="soldInPairs"]')?.checked),
                image: tr.querySelector('[data-col="image"]')?.value.trim() || "",
                vanguardUrl: tr.querySelector('[data-col="vanguardUrl"]')?.value.trim() || "",
                sku: tr.dataset.sku || "",
                variantId: tr.dataset.variantId || ""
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
        const header = ['id', 'locationCode', 'location', 'title', 'categories', 'price', 'status', 'stock', 'image', 'vanguardUrl', 'hideFromCatalog', 'soldInPairs', 'sku', 'variantId'];
        const rows = items.map(i => [
            esc(i.id), esc(i.locationCode), esc(i.location), esc(i.title),
            esc(getItemCategories(i).join(', ')), esc(i.price), esc(i.status || 'IN'),
            esc(formatStockToCell(i.stock)), esc(i.image || ''), esc(i.vanguardUrl || ''),
            esc(i.hideFromCatalog ? 'TRUE' : 'FALSE'),
            esc(i.soldInPairs ? 'TRUE' : 'FALSE'),
            esc(i.sku || ''),
            esc(i.variantId || '')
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
                const [id, locationCode, location, title, cats, price, status, stock, image, vanguardUrl, hide, pairs, sku, variantId] = parseCsvLine(line);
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
                    hideFromCatalog: String(hide || '').trim().toUpperCase() === 'TRUE',
                    soldInPairs: String(pairs || '').trim().toUpperCase() === 'TRUE',
                    sku: (sku || '').trim(),
                    variantId: (variantId || '').trim()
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

            const { updated, created, deleted } = await bulkUpsertSupplyItems(prepared);
            showToast(`Bulk sync complete: ${updated} updated, ${created} created, ${deleted} removed!`);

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