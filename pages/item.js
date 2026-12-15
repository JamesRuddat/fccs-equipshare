// /js/item.js - Lightweight Controller for Item Details Page (Pure CSS)
import { AppState, saveCart, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import { getSupplyItemById, getSupplyItemByCode, getPublicSupplyItems } from '/js/firebase-db.js';

const CAP_FALLBACK_IMAGE = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg/250px-Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg.png';

let activeItem = null;

document.addEventListener('DOMContentLoaded', async () => {
    initAuth();
    window.addEventListener('cart-updated', syncDetailCartControls);
    await loadItemDetails();
});

function isCustomCategoryItem(item) {
    const cats = Array.isArray(item.categories)
        ? item.categories
        : [item.categories || item.category].filter(Boolean);
    return cats.some(c => String(c).trim().toLowerCase() === 'custom');
}

async function revealShowcase(item) {
    bindItemData(item);
    document.getElementById('item-loading')?.classList.add('is-hidden');
    document.getElementById('item-error')?.classList.add('is-hidden');
    document.getElementById('item-showcase')?.classList.remove('is-hidden');

    const allPublic = AppState.supply?.length ? AppState.supply : await getPublicSupplyItems().catch(() => []);
    renderRelatedItems(item, allPublic);
}

async function loadItemDetails() {
    const urlParams = new URLSearchParams(window.location.search);
    const paramId = urlParams.get('id');
    const paramCode = urlParams.get('code');
    const lookupKey = paramId || paramCode;

    if (!lookupKey) {
        showError("No Item Specified", "Please choose an item from the catalog.");
        return;
    }

    try {
        // 1. Check sessionStorage cache first (0 Firestore reads if cached)
        let matchedItem = paramId
            ? await getSupplyItemById(paramId)
            : await getSupplyItemByCode(paramCode);

        // 2. If ?id= was actually a location tag (e.g. AA-01), try looking up by code
        if (!matchedItem && paramId) {
            matchedItem = await getSupplyItemByCode(paramId);
        }

        if (!matchedItem) {
            showError("Item Not Found", `Item "${lookupKey}" does not exist in active inventory.`);
            return;
        }

        activeItem = matchedItem;
        revealShowcase(activeItem);
    } catch (err) {
        console.error("Failed to load item details:", err);
        showError("Error Loading Item", "Could not fetch inventory item from server.");
    }
}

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
    const rawPrice = parseFloat(item.price) || 0;
    const externalUrl = item.vanguardUrl && item.vanguardUrl.trim() !== ''
        ? item.vanguardUrl.trim()
        : (isCustom ? '' : 'https://www.vanguardmil.com');

    document.getElementById('detail-title').textContent = item.title || 'Untitled Item';
    document.getElementById('detail-location-tag').textContent = item.locationCode || 'N/A';
    document.getElementById('detail-location').textContent = item.location || 'Main Supply Closet';
    document.getElementById('detail-categories').textContent = Array.isArray(item.categories)
        ? item.categories.join(' • ')
        : (item.category || 'General Supply');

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
        statusBadge.textContent = `${totalQty} In Stock`;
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

    if (sizeContainer) {
        sizeContainer.classList.toggle('is-hidden', !hasMultipleSizes);
    }

    sizeSelect.disabled = isHidden;
    sizeSelect.innerHTML = stockEntries.map(([size, qty]) => {
        const count = parseInt(qty, 10) || 0;
        const label = size === 'OS' ? 'Single Size' : `${size}`;
        const selectedAttr = size === firstInStockSize ? 'selected' : '';
        return `<option value="${size}" ${count <= 0 || isHidden ? 'disabled' : ''} ${selectedAttr}>${label} (${count > 0 ? count + ' available' : 'Out of Supply'})</option>`;
    }).join('');

    sizeSelect.onchange = syncDetailCartControls;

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
    }

    // Ensure a Remove from Cart button exists right beside Add to Cart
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
}

function renderRelatedItems(currentItem, allItems) {
    const section = document.getElementById('related-items-section');
    const row = document.getElementById('related-items-row');
    const heading = document.getElementById('related-items-heading');
    if (!section || !row) return;

    const getCats = (it) => Array.isArray(it.categories)
        ? it.categories
        : [it.categories || it.category].filter(Boolean);

    const currentCats = getCats(currentItem);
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
            const otherCats = getCats(other);
            return otherCats.some(c => currentCats.includes(c));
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
            ? `<span class="badge badge--in">${totalQty} in stock</span>`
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
            <a href="/pages/item.html?id=${encodeURIComponent(rel.id || rel.locationCode)}"
               class="card card--interactive product-card">
                <div>
                    <div class="product-card__media" style="height:9rem;">
                        <img src="${thumbSrc}"
                             loading="lazy"
                             decoding="async"
                             onerror="this.onerror=null; this.src='${CAP_FALLBACK_IMAGE}';"
                             alt="${rel.title}">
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
        AppState.cart.push({
            ...item,
            selectedSize: selectedSize,
            quantity: quantity
        });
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