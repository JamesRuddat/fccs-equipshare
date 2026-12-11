// /pages/catalog.js - Shop & Inventory Catalog Module (Pure CSS)
import { AppState, saveCart, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    getPublicSupplyItems,
    getCachedSupplySnapshot,
    getAllIssuedEquipment,
    getAllPendingRequests
} from '/js/firebase-db.js';
import { addToRequisitionQueue } from '/js/modules/requisitionDrawer.js';
import { ROLES, PERMISSIONS, hasPermission } from '/js/roles.js';

const CAP_FALLBACK_IMAGE = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg/250px-Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg.png';
const PRIORITY_CATEGORY = 'Uniform';

let supplyLoaded = false;

document.addEventListener('DOMContentLoaded', async () => {
    initAuth();
    setupEventListeners();

    // Instant first paint from sessionStorage if available (0ms wait)
    const instantCache = getCachedSupplySnapshot();
    if (instantCache && instantCache.length > 0) {
        AppState.supply = instantCache.filter(i => !i.hideFromCatalog);
        supplyLoaded = true;
        updateShopStats();
        populateCategoryDropdown();
        populateSizeDropdown();
        renderShopItems();
    }

    await loadSupply();
});

function getItemCategories(item) {
    if (Array.isArray(item.categories)) return item.categories.filter(Boolean);
    return [item.categories || item.category].filter(Boolean);
}

function getPrimaryCategory(item) {
    const cats = getItemCategories(item);
    if (cats.length === 0) return 'Uncategorized';
    const uniformMatch = cats.find(c => c.toLowerCase().includes(PRIORITY_CATEGORY.toLowerCase()));
    return uniformMatch || cats[0];
}

function compareCategories(a, b) {
    const aIsUniform = a.toLowerCase().includes(PRIORITY_CATEGORY.toLowerCase());
    const bIsUniform = b.toLowerCase().includes(PRIORITY_CATEGORY.toLowerCase());
    if (aIsUniform && !bIsUniform) return -1;
    if (!aIsUniform && bIsUniform) return 1;
    return a.localeCompare(b);
}

async function loadSupply() {
    try {
        // Render product grid immediately when supply resolves (never blocked by secondary stats)
        const items = await getPublicSupplyItems();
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

        // Load issued/pending stats asynchronously in the background if stat elements exist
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

function setupEventListeners() {
    const shopSearch = document.getElementById('shop-search');
    const shopCat = document.getElementById('shop-category');
    const shopStatus = document.getElementById('shop-status-filter');
    const shopSize = document.getElementById('shop-size-filter');

    if (shopSearch) shopSearch.addEventListener('input', renderShopItems);
    if (shopCat) shopCat.addEventListener('change', renderShopItems);
    if (shopStatus) shopStatus.addEventListener('change', renderShopItems);
    if (shopSize) shopSize.addEventListener('change', renderShopItems);

    document.getElementById('btn-reset-filters')?.addEventListener('click', () => {
        if (shopSearch) shopSearch.value = '';
        if (shopCat) shopCat.value = 'ALL';
        if (shopSize) shopSize.value = 'ALL';
        if (shopStatus) shopStatus.value = 'IN';
        renderShopItems();
    });

    const shopGrid = document.getElementById('shop-items-grid');
    if (shopGrid) {
        shopGrid.addEventListener('click', (e) => {
            const actionBtn = e.target.closest('[data-action]');
            const cardEl = e.target.closest('[data-item-id]');

            if (actionBtn) {
                e.preventDefault();
                e.stopPropagation();

                const action = actionBtn.dataset.action;
                const itemId = actionBtn.dataset.itemId;
                const card = e.target.closest('.product-card');

                if (action === 'add-to-cart') {
                    const sizeSelect = card?.querySelector('.card-size-select');
                    const selectedSize = sizeSelect ? sizeSelect.value : 'OS';
                    addToCartWithDetails(itemId, selectedSize, 1);
                } else if (action === 'add-to-requisition') {
                    const item = AppState.supply.find(i => i.id === itemId);
                    if (item) addToRequisitionQueue(item, 1);
                }
            } else if (cardEl && !e.target.closest('select') && !e.target.closest('a')) {
                const itemId = cardEl.dataset.itemId;
                window.location.href = `/pages/item.html?id=${encodeURIComponent(itemId)}`;
            }
        });
    }

    window.addEventListener('user-state-changed', renderShopItems);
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

function renderProductCard(item, isStaffOrOfficer, lowStockThreshold) {
    const isHidden = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
    const isAvailable = item.status === 'IN' && !isHidden;
    const vanguardUrl = item.vanguardUrl || 'https://www.vanguardmil.com/pages/civil-air-patrol-collection';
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
    } else if (isAvailable) {
        statusPill = `<span class="badge badge--in">${totalQty} in stock</span>`;
    } else {
        statusPill = `<span class="badge badge--out">Out</span>`;
    }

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
        ? `<span class="product-card__muted">Unit Pending</span>`
        : isAvailable
            ? `<div class="product-card__price-row">
                 <span class="product-card__price">$0.00</span>
                 <span class="product-card__retail">$${rawPrice.toFixed(2)}</span>
               </div>`
            : `<span class="product-card__price">$${rawPrice.toFixed(2)}</span>`;

    let actionHtml = '';
    if (isHidden) {
        actionHtml = `<div class="product-card__muted product-card__muted--center">Not available for checkout</div>`;
    } else {
        actionHtml = `
            ${isAvailable ? `
                <button type="button" data-action="add-to-cart" data-item-id="${item.id}" class="btn ${isInCart ? 'btn--neu' : 'btn--primary'} product-card__main-btn">
                    <i class="fa-solid ${isInCart ? 'fa-check' : 'fa-plus'}"></i>
                    <span>${isInCart ? 'In Cart' : 'Add'}</span>
                </button>
            ` : `
                <a href="${vanguardUrl}" target="_blank" rel="noopener" class="btn btn--neu product-card__main-btn">
                    <span>Vanguard</span>
                    <i class="fa-solid fa-arrow-up-right-from-square"></i>
                </a>
            `}

            ${isStaffOrOfficer ? `
                <button type="button" data-action="add-to-requisition" data-item-id="${item.id}" title="Add to Booster Requisition" class="btn btn--neu product-card__req-btn">
                    <i class="fa-solid fa-truck-ramp-box"></i>
                </button>
            ` : ''}
        `;
    }

    return `
        <article data-item-id="${item.id}" class="card card--interactive product-card ${isLowStock ? 'product-card--low' : ''}">
            <div>
                <div class="product-card__media">
                    <img src="${thumbSrc}" loading="lazy" decoding="async" onerror="this.onerror=null; this.src='${CAP_FALLBACK_IMAGE}';" alt="${item.title}">
                    <span class="product-card__tag">${item.locationCode || 'N/A'}</span>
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

    const searchTerm = (document.getElementById('shop-search')?.value || '').toLowerCase();
    const selectedCategory = document.getElementById('shop-category')?.value || 'ALL';
    const selectedStatus = document.getElementById('shop-status-filter')?.value || 'IN';
    const selectedSize = document.getElementById('shop-size-filter')?.value || 'ALL';

    const LOW_STOCK_THRESHOLD = 2;

    const filtered = (AppState.supply || []).filter(item => {
        const matchSearch = (item.title || '').toLowerCase().includes(searchTerm) ||
                            (item.locationCode || '').toLowerCase().includes(searchTerm);

        const itemCategories = getItemCategories(item);
        const itemSizes = item.stock ? Object.keys(item.stock) : (Array.isArray(item.sizes) ? item.sizes : [item.size].filter(Boolean));

        const matchCat = selectedCategory === 'ALL' || itemCategories.includes(selectedCategory);
        const matchStatus = selectedStatus === 'ALL' || item.status === selectedStatus;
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
        container.innerHTML = sorted.map(item => renderProductCard(item, isStaffOrOfficer, LOW_STOCK_THRESHOLD)).join('');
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
                    ${groupItems.map(item => renderProductCard(item, isStaffOrOfficer, LOW_STOCK_THRESHOLD)).join('')}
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