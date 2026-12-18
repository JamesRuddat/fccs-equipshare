// /pages/item.js - Controller for Item Details Page with Officer Inline Editing (Pure CSS)
import { AppState, saveCart, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    getSupplyItems,
    getSupplyItemById,
    getSupplyItemByCode,
    getPublicSupplyItems,
    updateSupplyItem,
    deleteSupplyItem,
    normalizeSizeKey,
    recordItemView,
    getPriceHistoryForItem
} from '/js/firebase-db.js';
import {
    CAP_FALLBACK_IMAGE,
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
import { ROLES, PERMISSIONS, hasPermission } from '/js/roles.js';

let activeItem = null;
let allSupplyCache = [];

document.addEventListener('DOMContentLoaded', async () => {
    setupItemModals({
        onSaved: () => loadItemDetails(true),
        onDeleted: () => { window.location.href = '/pages/catalog.html'; },
        onIssued: () => loadItemDetails(true),
        getAllItems: () => allSupplyCache
    });

    setupOfficerActions();

    initAuth(() => syncAdminVisibility());
    window.addEventListener('user-state-changed', syncAdminVisibility);
    window.addEventListener('cart-updated', syncDetailCartControls);

    await loadItemDetails();
});

function canManageSupply() {
    const role = (AppState.currentUser?.role || ROLES.MEMBER).toLowerCase().trim().replace(/\s+/g, '_');
    return hasPermission(role, PERMISSIONS.MANAGE_SUPPLY);
}

function syncAdminVisibility() {
    const bar = document.getElementById('item-admin-actions');
    if (bar) {
        bar.classList.toggle('is-hidden', !canManageSupply() || !activeItem);
    }
    if (activeItem) {
        const isHidden = activeItem.hideFromCatalog === true || activeItem.hideFromCatalog === 'true';
        const visBtn = document.getElementById('btn-item-toggle-vis');
        if (visBtn) {
            visBtn.title = isHidden ? 'Show in Catalog' : 'Hide from Catalog';
            visBtn.innerHTML = `<i class="fa-solid ${isHidden ? 'fa-eye' : 'fa-eye-slash'}"></i>`;
        }
    }
}

/* --- LOAD ITEM & RELATED --- */
async function revealShowcase(item) {
    bindItemData(item);
    syncAdminVisibility();
    document.getElementById('item-loading')?.classList.add('is-hidden');
    document.getElementById('item-error')?.classList.add('is-hidden');
    document.getElementById('item-showcase')?.classList.remove('is-hidden');

    allSupplyCache = AppState.supply?.length
        ? AppState.supply
        : await (canManageSupply() ? getSupplyItems() : getPublicSupplyItems()).catch(() => []);
    renderRelatedItems(item, allSupplyCache);
    loadPriceHistory(item);
}

async function loadItemDetails(forceRefresh = false) {
    const urlParams = new URLSearchParams(window.location.search);
    const paramId = urlParams.get('id');
    const paramCode = urlParams.get('code');
    const lookupKey = paramId || paramCode;

    if (!lookupKey) {
        showError("No Item Specified", "Please choose an item from the catalog.");
        return;
    }

    try {
        let matchedItem = paramId
            ? await getSupplyItemById(paramId, forceRefresh)
            : await getSupplyItemByCode(paramCode);

        if (!matchedItem && paramId) {
            matchedItem = await getSupplyItemByCode(paramId);
        }

        if (!matchedItem) {
            showError("Item Not Found", `Item "${lookupKey}" does not exist in active inventory.`);
            return;
        }

        activeItem = matchedItem;
        recordItemView(activeItem.id, activeItem.title);
        await revealShowcase(activeItem);
    } catch (err) {
        console.error("Failed to load item details:", err);
        showError("Error Loading Item", "Could not fetch inventory item from server.");
    }
}

/* --- OFFICER TOOLBAR ACTIONS --- */
function setupOfficerActions() {
    document.getElementById('btn-item-edit')?.addEventListener('click', () => {
        if (activeItem) openItemModal(activeItem);
    });

    document.getElementById('btn-item-direct-issue')?.addEventListener('click', () => {
        if (activeItem) openDirectIssueModal(activeItem);
    });

    const adjustSelectedStock = async (delta) => {
        if (!activeItem) return;
        const sizeSelect = document.getElementById('item-size-select');
        const targetSize = normalizeSizeKey(
            sizeSelect && sizeSelect.value ? sizeSelect.value : Object.keys(activeItem.stock || { OS: 0 })[0]
        );
        const stockMap = { ...(activeItem.stock || { OS: 0 }) };
        stockMap[targetSize] = Math.max(0, (parseInt(stockMap[targetSize] || 0, 10)) + delta);

        try {
            await updateSupplyItem(activeItem.id, { stock: stockMap });
            await loadItemDetails(true);
            showToast(`${activeItem.title} (${formatSizeDisplay(targetSize)}: ${formatQtyDisplay(stockMap[targetSize], activeItem)})`);
        } catch (err) {
            if (window.showAlert) window.showAlert("Stock Update Failed", err.message, "error");
        }
    };

    document.getElementById('btn-item-stock-inc')?.addEventListener('click', () => adjustSelectedStock(1));
    document.getElementById('btn-item-stock-dec')?.addEventListener('click', () => adjustSelectedStock(-1));

    document.getElementById('btn-item-toggle-vis')?.addEventListener('click', async () => {
        if (!activeItem) return;
        const nextHidden = !(activeItem.hideFromCatalog === true || activeItem.hideFromCatalog === 'true');
        try {
            await updateSupplyItem(activeItem.id, { hideFromCatalog: nextHidden });
            await loadItemDetails(true);
            showToast(nextHidden ? "Item hidden from catalog." : "Item is now visible in catalog.");
        } catch (err) {
            if (window.showAlert) window.showAlert("Visibility Toggle Failed", err.message, "error");
        }
    });

    document.getElementById('btn-item-delete')?.addEventListener('click', () => {
        if (!activeItem) return;
        const title = activeItem.title || 'this item';
        openConfirmModal({
            title: 'Delete Supply Item?',
            message: `Permanently delete <strong>${title}</strong> from inventory? This cannot be undone.`,
            confirmLabel: 'Delete Item',
            onConfirm: async () => {
                await deleteSupplyItem(activeItem.id);
                showToast(`Deleted "${title}" from inventory.`);
                window.location.href = '/pages/catalog.html';
            }
        });
    });
}

/* --- SHOWCASE & CART --- */
function getCartQuantityForSelection(item, selectedSize) {
    if (!item || !Array.isArray(AppState.cart)) return 0;
    const match = AppState.cart.find(
        c => (c.id === item.id || c.locationCode === item.locationCode) && (c.selectedSize || 'OS') === selectedSize
    );
    return match ? (parseInt(match.quantity, 10) || 1) : 0;
}

function syncDetailCartControls() {
    if (!activeItem) return;

    const sizeSelect = document.getElementById('item-size-select');
    const addBtn = document.getElementById('btn-add-to-cart-detail');
    const removeBtn = document.getElementById('btn-remove-from-cart-detail');
    if (!addBtn) return;

    const selectedSize = sizeSelect ? sizeSelect.value : 'OS';
    const inCartQty = getCartQuantityForSelection(activeItem, selectedSize);

    if (inCartQty > 0) {
        addBtn.innerHTML = `<i class="fa-solid fa-plus"></i> <span>Add Another (${inCartQty} in Cart)</span>`;
        removeBtn?.classList.remove('is-hidden');
    } else {
        addBtn.innerHTML = `<i class="fa-solid fa-cart-plus"></i> <span>Add to Cart</span>`;
        removeBtn?.classList.add('is-hidden');
    }
}

function syncVanguardSizeLink() {
    if (!activeItem) return;
    const vanguardBtn = document.getElementById('btn-vanguard-link');
    if (!vanguardBtn || !activeItem.vanguardUrl) return;

    const sizeSelect = document.getElementById('item-size-select');
    const selectedSize = (sizeSelect?.value || 'OS').trim().toUpperCase();
    const variantMap = activeItem.variantMap || {};

    let matchedVariantId = '';
    for (const [vTitle, vId] of Object.entries(variantMap)) {
        const cleanTitle = vTitle.trim().toUpperCase();
        if (cleanTitle === selectedSize || (selectedSize !== 'OS' && cleanTitle.includes(selectedSize))) {
            matchedVariantId = vId;
            break;
        }
    }

    if (!matchedVariantId && activeItem.variantId) {
        matchedVariantId = activeItem.variantId;
    }

    try {
        const url = new URL(activeItem.vanguardUrl.trim());
        if (matchedVariantId) {
            url.searchParams.set('variant', String(matchedVariantId));
        }
        vanguardBtn.href = url.toString();
    } catch {
        vanguardBtn.href = activeItem.vanguardUrl.trim();
    }
}

function bindItemData(item) {
    const stockMap = item.stock || { "OS": 1 };
    const rawEntries = Object.entries(stockMap);
    const stockEntries = rawEntries.length > 1
        ? rawEntries.filter(([sz, qty]) => !(sz === 'OS' && (parseInt(qty, 10) || 0) === 0))
        : rawEntries;

    const totalQty = stockEntries.reduce((sum, [, qty]) => sum + (parseInt(qty, 10) || 0), 0);
    const firstInStockSize = stockEntries.find(([, qty]) => (parseInt(qty, 10) || 0) > 0)?.[0];
    const isHidden = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
    const isCustom = isCustomCategoryItem(item);
    const isAvailable = totalQty > 0 && item.status !== 'VANGUARD' && !isHidden;
    const isDiscontinued = item.vanguardDiscontinued === true;
    const rawPrice = parseFloat(item.price) || 0;
    const externalUrl = item.vanguardUrl && item.vanguardUrl.trim() !== ''
        ? item.vanguardUrl.trim()
        : (isCustom ? '' : 'https://www.vanguardmil.com');

    document.getElementById('detail-title').textContent = item.title || 'Untitled Item';
    document.getElementById('detail-location-tag').textContent = item.locationCode || 'N/A';
    document.getElementById('detail-location').textContent = item.location || 'Main Supply Closet';
    document.getElementById('detail-categories').textContent = getItemCategories(item).join(' • ') || 'General Supply';

    // Discontinued warning banner
    const discBanner = document.getElementById('discontinued-banner');
    const discText = document.getElementById('discontinued-banner-text');
    if (discBanner) {
        discBanner.classList.toggle('is-hidden', !isDiscontinued);
        if (isDiscontinued && discText) {
            const removedDate = item.vanguardRemovedAt ? ` (flagged ${item.vanguardRemovedAt})` : '';
            discText.textContent = `No longer listed on Vanguard${removedDate}. Verify supply closet stock before ordering.`;
        }
    }

    const imgEl = document.getElementById('detail-image');
    imgEl.src = item.image && item.image.trim() ? item.image : CAP_FALLBACK_IMAGE;
    imgEl.onerror = () => {
        imgEl.onerror = null;
        imgEl.src = CAP_FALLBACK_IMAGE;
    };

    const statusBadge = document.getElementById('detail-status-badge');
    if (isHidden) {
        statusBadge.textContent = 'Unit Property';
        statusBadge.className = 'badge badge--issued item-detail-badge';
    } else if (isCustom && !isAvailable) {
        statusBadge.textContent = 'Custom Order';
        statusBadge.className = 'badge badge--neutral item-detail-badge';
    } else if (isAvailable) {
        statusBadge.textContent = `${formatQtyDisplay(totalQty, item)} In Stock`;
        statusBadge.className = 'badge badge--in item-detail-badge';
    } else {
        statusBadge.textContent = item.status === 'VANGUARD' ? 'Vanguard Only' : 'Out of Supply';
        statusBadge.className = 'badge badge--out item-detail-badge';
    }

    document.getElementById('detail-retail-price').textContent = `$${rawPrice.toFixed(2)}`;
    document.getElementById('detail-savings-amount').textContent = `$${rawPrice.toFixed(2)} saved if returned`;

    const sizeContainer = document.getElementById('size-selector-container');
    const sizeSelect = document.getElementById('item-size-select');
    const hasMultipleSizes = stockEntries.length > 1 || (stockEntries.length === 1 && stockEntries[0][0] !== 'OS');

    sizeContainer?.classList.toggle('is-hidden', !hasMultipleSizes);

    sizeSelect.disabled = isHidden && !canManageSupply();
    sizeSelect.innerHTML = stockEntries.map(([size, qty]) => {
        const count = parseInt(qty, 10) || 0;
        const label = formatSizeDisplay(size);
        const selectedAttr = size === firstInStockSize ? 'selected' : '';
        return `<option value="${size}" ${count <= 0 && !canManageSupply() ? 'disabled' : ''} ${selectedAttr}>${label} (${count > 0 ? formatQtyDisplay(count, item) + ' available' : 'Out of Supply'})</option>`;
    }).join('');

    sizeSelect.onchange = () => {
        syncDetailCartControls();
        syncVanguardSizeLink();
    };

    const inStockActions = document.getElementById('in-stock-actions');
    const unitOnlyNotice = document.getElementById('unit-only-notice');
    const vanguardBtn = document.getElementById('btn-vanguard-link');

    if (isHidden) {
        inStockActions?.classList.add('is-hidden');
        if (externalUrl && vanguardBtn) {
            vanguardBtn.classList.remove('is-hidden');
            vanguardBtn.href = externalUrl;
            vanguardBtn.innerHTML = `<i class="fa-solid fa-arrow-up-right-from-square"></i> <span>View Item Link</span>`;
        } else {
            vanguardBtn?.classList.add('is-hidden');
        }
        unitOnlyNotice?.classList.remove('is-hidden');
    } else if (isAvailable) {
        inStockActions?.classList.remove('is-hidden');
        vanguardBtn?.classList.add('is-hidden');
        unitOnlyNotice?.classList.add('is-hidden');
    } else if (isCustom) {
        inStockActions?.classList.add('is-hidden');
        unitOnlyNotice?.classList.add('is-hidden');
        if (externalUrl && vanguardBtn) {
            vanguardBtn.classList.remove('is-hidden');
            vanguardBtn.href = externalUrl;
            vanguardBtn.innerHTML = `<i class="fa-solid fa-arrow-up-right-from-square"></i> <span>Order Custom Item</span>`;
        } else {
            vanguardBtn?.classList.add('is-hidden');
        }
    } else {
        inStockActions?.classList.add('is-hidden');
        unitOnlyNotice?.classList.add('is-hidden');
        vanguardBtn?.classList.remove('is-hidden');
        vanguardBtn.href = externalUrl;
        vanguardBtn.innerHTML = isDiscontinued
            ? `<i class="fa-solid fa-link-slash"></i> <span>Removed from Vanguard (Check Link)</span>`
            : `<i class="fa-solid fa-cart-shopping"></i> <span>Buy Direct on Vanguard Store</span>`;
    }

    let removeBtn = document.getElementById('btn-remove-from-cart-detail');
    const addBtn = document.getElementById('btn-add-to-cart-detail');
    if (!removeBtn && addBtn && addBtn.parentElement) {
        removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.id = 'btn-remove-from-cart-detail';
        removeBtn.className = 'btn btn--neu is-hidden';
        removeBtn.title = 'Remove 1 from cart';
        removeBtn.innerHTML = `<i class="fa-solid fa-minus"></i> <span>Remove 1</span>`;
        addBtn.parentElement.appendChild(removeBtn);
    }

    if (addBtn) {
        addBtn.onclick = () => {
            if (isHidden) return;
            const selectedSize = sizeSelect ? sizeSelect.value : 'OS';
            const qtyInput = document.getElementById('detail-qty-input');
            const quantity = qtyInput ? Math.max(1, parseInt(qtyInput.value, 10) || 1) : 1;
            addToCart(item, selectedSize, quantity);
        };
    }

    if (removeBtn) {
        removeBtn.onclick = () => {
            const selectedSize = sizeSelect ? sizeSelect.value : 'OS';
            removeOneFromCart(item, selectedSize);
        };
    }

    syncDetailCartControls();
    syncVanguardSizeLink();
}

function renderRelatedItems(currentItem, allItems) {
    const section = document.getElementById('related-items-section');
    const row = document.getElementById('related-items-row');
    const heading = document.getElementById('related-items-heading');
    if (!section || !row) return;

    const currentCats = getItemCategories(currentItem);
    if (currentCats.length === 0) {
        section.classList.add('is-hidden');
        return;
    }

    const primaryCat = currentCats.find(c => c.toLowerCase() !== 'general') || currentCats[0];
    if (heading) heading.textContent = `More ${primaryCat} Items`;

    const related = (allItems || [])
        .filter(other => {
            if (other.id === currentItem.id || other.locationCode === currentItem.locationCode) return false;
            if (other.hideFromCatalog === true || other.hideFromCatalog === 'true') return false;
            return getItemCategories(other).some(c => currentCats.includes(c));
        })
        .slice(0, 4);

    if (related.length === 0) {
        section.classList.add('is-hidden');
        return;
    }

    row.innerHTML = related.map(rel => {
        const stockMap = rel.stock || { "OS": 1 };
        const totalQty = Object.values(stockMap).reduce((sum, q) => sum + (parseInt(q, 10) || 0), 0);
        const isAvailable = totalQty > 0 && rel.status !== 'VANGUARD';
        const rawPrice = parseFloat(rel.price) || 0;
        const thumbSrc = rel.image && rel.image.trim() ? rel.image : CAP_FALLBACK_IMAGE;

        const statusBadge = isAvailable
            ? `<span class="badge badge--in">${formatQtyDisplay(totalQty, rel)} in stock</span>`
            : `<span class="badge badge--out">Out</span>`;

        const priceLine = isAvailable
            ? `<div class="product-card__price-row" style="align-items: center; justify-content: space-between;">
                   <span class="product-card__price">$${rawPrice.toFixed(2)} <small style="font-weight:500; color:var(--text-muted);">value</small></span>
                   <span class="badge badge--in">Free Loan</span>
               </div>`
            : `<div class="product-card__price-row" style="align-items: center; justify-content: space-between;">
                   <span class="product-card__price">$${rawPrice.toFixed(2)}</span>
                   <span class="product-card__muted">Retail Est.</span>
               </div>`;

        return `
            <a href="/pages/item.html?id=${encodeURIComponent(rel.id || rel.locationCode)}" class="card card--interactive product-card">
                <div>
                    <div class="product-card__media" style="height:9rem;">
                        <img src="${thumbSrc}" loading="lazy" decoding="async" onerror="this.onerror=null; this.src='${CAP_FALLBACK_IMAGE}';" alt="${rel.title}">
                        <span class="product-card__tag">${rel.locationCode || 'N/A'}</span>
                        <div class="product-card__status">${statusBadge}</div>
                    </div>
                    <div class="product-card__body">
                        <h3 class="product-card__title">${rel.title || 'Untitled Item'}</h3>
                        ${priceLine}
                    </div>
                </div>
            </a>
        `;
    }).join('');

    section.classList.remove('is-hidden');
}

function addToCart(item, selectedSize, quantity) {
    if (!AppState.cart) AppState.cart = [];
    const existingIndex = AppState.cart.findIndex(
        c => (c.id === item.id || c.locationCode === item.locationCode) && (c.selectedSize || 'OS') === selectedSize
    );
    if (existingIndex >= 0) {
        AppState.cart[existingIndex].quantity += quantity;
        showToast(`Updated quantity for ${item.title} (${selectedSize})!`);
    } else {
        AppState.cart.push({ ...item, selectedSize, quantity });
        showToast(`Added ${quantity}x ${item.title} (${selectedSize}) to cart!`);
    }
    saveCart();
}

function removeOneFromCart(item, selectedSize) {
    if (!Array.isArray(AppState.cart)) return;
    const existingIndex = AppState.cart.findIndex(
        c => (c.id === item.id || c.locationCode === item.locationCode) && (c.selectedSize || 'OS') === selectedSize
    );
    if (existingIndex === -1) return;

    if (AppState.cart[existingIndex].quantity > 1) {
        AppState.cart[existingIndex].quantity -= 1;
    } else {
        AppState.cart.splice(existingIndex, 1);
    }
    saveCart();
    showToast(`Removed 1x ${item.title} (${selectedSize}) from cart.`);
}

function showError(title, message) {
    document.getElementById('item-loading')?.classList.add('is-hidden');
    document.getElementById('item-showcase')?.classList.add('is-hidden');
    const errorEl = document.getElementById('item-error');
    document.getElementById('error-title').textContent = title;
    document.getElementById('error-message').textContent = message;
    errorEl?.classList.remove('is-hidden');
}

async function loadPriceHistory(item) {
    const section = document.getElementById('price-history-section');
    const chartEl = document.getElementById('price-history-chart');
    const deltaEl = document.getElementById('price-history-delta');
    const subEl = document.getElementById('price-history-subtitle');
    if (!section || !chartEl || !item?.id) return;

    if (!canManageSupply()) {
        section.classList.add('is-hidden');
        return;
    }

    try {
        const logs = await getPriceHistoryForItem(item.id);
        const currentPrice = parseFloat(item.price) || 0;

        const points = [];
        logs.forEach((entry, idx) => {
            if (idx === 0 && entry.oldPrice !== undefined && entry.oldPrice > 0) {
                points.push({ date: 'Prev', price: parseFloat(entry.oldPrice) });
            }
            points.push({
                date: entry.date || '',
                price: parseFloat(entry.newPrice) || 0,
                change: parseFloat(entry.change) || 0
            });
        });

        if (points.length === 0) {
            if (currentPrice <= 0) {
                section.classList.add('is-hidden');
                return;
            }
            points.push({ date: 'Current', price: currentPrice, change: 0 });
        }

        const firstP = points[0].price;
        const lastP = points[points.length - 1].price;
        const netDiff = lastP - firstP;

        if (deltaEl) {
            if (points.length < 2 || Math.abs(netDiff) < 0.01) {
                deltaEl.className = 'badge badge--neutral';
                deltaEl.textContent = 'Stable';
            } else if (netDiff > 0) {
                deltaEl.className = 'badge badge--out';
                deltaEl.textContent = `+$${netDiff.toFixed(2)} overall`;
            } else {
                deltaEl.className = 'badge badge--in';
                deltaEl.textContent = `-$${Math.abs(netDiff).toFixed(2)} overall`;
            }
        }

        // Compact SVG geometry
        const width = Math.max(380, points.length * 68);
        const height = 105;
        const padX = 36;
        const padTop = 20;
        const padBottom = 26;

        const prices = points.map(p => p.price);
        const minP = Math.min(...prices);
        const maxP = Math.max(...prices);
        const range = maxP - minP || 1;

        if (subEl) {
            const snapText = `${points.length} snapshot${points.length === 1 ? '' : 's'} tracked`;
            subEl.textContent = points.length > 1
                ? `${snapText} • Low: $${minP.toFixed(2)} • High: $${maxP.toFixed(2)}`
                : snapText;
        }

        const xFor = (i) =>
            points.length === 1
                ? width / 2
                : padX + (i / (points.length - 1)) * (width - padX * 2);

        const yFor = (p) =>
            padTop + (1 - (p - minP) / range) * (height - padTop - padBottom);

        const polylinePoints = points.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.price).toFixed(1)}`).join(' ');

        const dotsHtml = points.map((p, i) => {
            const cx = xFor(i).toFixed(1);
            const cy = yFor(p.price).toFixed(1);
            const labelY = Math.max(12, yFor(p.price) - 8).toFixed(1);
            const tooltip = `${p.date}: $${p.price.toFixed(2)}`;
            return `
                <g>
                    <circle cx="${cx}" cy="${cy}" r="4" fill="var(--brand-primary)" stroke="#ffffff" stroke-width="1.5">
                        <title>${tooltip}</title>
                    </circle>
                    <text x="${cx}" y="${labelY}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--text-main, #0f172a)">
                        $${p.price.toFixed(2)}
                    </text>
                    <text x="${cx}" y="${height - 8}" text-anchor="middle" font-size="9" fill="var(--text-muted, #64748b)">
                        ${p.date}
                    </text>
                </g>
            `;
        }).join('');

        chartEl.innerHTML = `
            <svg viewBox="0 0 ${width} ${height}" width="100%" style="min-width:${Math.min(width, 320)}px; max-height:110px; height:auto; display:block;">
                <line x1="${padX}" y1="${height - padBottom}" x2="${width - padX}" y2="${height - padBottom}" stroke="rgba(148,163,184,0.35)" stroke-width="1" />
                ${points.length > 1
                    ? `<polyline fill="none" stroke="var(--brand-primary)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}" />`
                    : ''
                }
                ${dotsHtml}
            </svg>
        `;

        section.classList.remove('is-hidden');
    } catch (err) {
        console.warn("Could not load price history:", err);
        section.classList.add('is-hidden');
    }
}