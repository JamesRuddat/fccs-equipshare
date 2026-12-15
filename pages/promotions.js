// /pages/promotions.js - Promotion Batch Issue Controller
import { AppState, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import { ROLES, PERMISSIONS, hasPermission } from '/js/roles.js';
import {
    getSupplyItems,
    getAllUsers,
    issuePromotionItemsBatch
} from '/js/firebase-db.js';

const CAP_FALLBACK_IMAGE = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg/250px-Roundel_of_the_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg.png';

let promoQueue = []; // [{ id, locationCode, title, size, price, quantity }]
let selectedExistingMember = null;

document.addEventListener('DOMContentLoaded', () => {
    setupRecipientModeToggle();
    setupFilterListeners();
    setupQueueListeners();
    setupIssueForm();

    initAuth(async (user) => {
        AppState.currentUser = user;
        const role = (user?.role || ROLES.MEMBER).toLowerCase().trim().replace(/\s+/g, '_');
        const canIssue = hasPermission(role, PERMISSIONS.CHECK_OUT_ITEMS);

        document.getElementById('promo-unauthorized')?.classList.toggle('is-hidden', canIssue);
        document.getElementById('promo-workspace')?.classList.toggle('is-hidden', !canIssue);

        if (canIssue) {
            await loadPromotionPageData();
        }
    });
});

async function loadPromotionPageData() {
    const [supply, users] = await Promise.all([
        getSupplyItems().catch(() => []),
        getAllUsers().catch(() => [])
    ]);

    AppState.supply = supply || [];
    AppState.membersList = users || [];

    populatePromoCategories();
    populateMemberDropdown();
    renderAvailablePromoItems();
    renderPromoQueue();
}

function getItemCategories(item) {
    if (Array.isArray(item.categories)) return item.categories.filter(Boolean);
    return [item.categories || item.category].filter(Boolean);
}

function populatePromoCategories() {
    const select = document.getElementById('promo-category-filter');
    if (!select) return;

    const cats = new Set();
    (AppState.supply || []).forEach(item => getItemCategories(item).forEach(c => cats.add(c)));

    const sorted = Array.from(cats).sort((a, b) => {
        const aRank = /rank|insignia|ribbon|promotion/i.test(a) ? 0 : 1;
        const bRank = /rank|insignia|ribbon|promotion/i.test(b) ? 0 : 1;
        return aRank !== bRank ? aRank - bRank : a.localeCompare(b);
    });

    const current = select.value || 'ALL';
    select.innerHTML = `<option value="ALL">All Categories</option>` +
        sorted.map(c => `<option value="${c}" ${c === current ? 'selected' : ''}>${c}</option>`).join('');

    if (current === 'ALL') {
        const defaultPromoCat = sorted.find(c => /rank|insignia|ribbon|promotion/i.test(c));
        if (defaultPromoCat) select.value = defaultPromoCat;
    }
}

function populateMemberDropdown() {
    const select = document.getElementById('promo-member-select');
    if (!select) return;

    const members = [...(AppState.membersList || [])].sort((a, b) =>
        (a.fullName || '').localeCompare(b.fullName || '')
    );

    select.innerHTML = `<option value="">-- Choose a Member --</option>` +
        members.map(m => {
            const docId = m.id || m.uid;
            const statusTag = m.uid ? '' : ' [Unregistered]';
            return `<option value="${docId}">${m.fullName || 'Unnamed'}${statusTag}</option>`;
        }).join('');
}

function setupRecipientModeToggle() {
    const btnNew = document.getElementById('btn-mode-new-member');
    const btnExisting = document.getElementById('btn-mode-existing-member');
    const existingPanel = document.getElementById('existing-member-panel');
    const memberSelect = document.getElementById('promo-member-select');

    btnNew?.addEventListener('click', () => {
        btnNew.classList.add('is-active');
        btnExisting?.classList.remove('is-active');
        existingPanel?.classList.add('is-hidden');
        selectedExistingMember = null;
        if (memberSelect) memberSelect.value = '';
    });

    btnExisting?.addEventListener('click', () => {
        btnExisting.classList.add('is-active');
        btnNew?.classList.remove('is-active');
        existingPanel?.classList.remove('is-hidden');
    });

    memberSelect?.addEventListener('change', () => {
        const docId = memberSelect.value;
        const member = (AppState.membersList || []).find(m => (m.id || m.uid) === docId) || null;
        selectedExistingMember = member;

        if (member) {
            const parts = (member.fullName || '').trim().split(/\s+/);
            document.getElementById('promo-first-name').value = member.firstName || parts[0] || '';
            document.getElementById('promo-last-name').value = member.lastName || parts.slice(1).join(' ') || '';
        }
    });
}

function setupFilterListeners() {
    document.getElementById('promo-item-search')?.addEventListener('input', renderAvailablePromoItems);
    document.getElementById('promo-category-filter')?.addEventListener('change', renderAvailablePromoItems);
}

function renderAvailablePromoItems() {
    const container = document.getElementById('promo-items-list');
    if (!container) return;

    const search = (document.getElementById('promo-item-search')?.value || '').toLowerCase().trim();
    const cat = document.getElementById('promo-category-filter')?.value || 'ALL';

    const inStockItems = (AppState.supply || []).filter(item => {
        if (item.status === 'VANGUARD') return false;
        const stockMap = item.stock || {};
        const totalQty = Object.values(stockMap).reduce((s, q) => s + (parseInt(q, 10) || 0), 0);
        if (totalQty <= 0) return false;

        const matchSearch = !search ||
            (item.title || '').toLowerCase().includes(search) ||
            (item.locationCode || '').toLowerCase().includes(search);

        const matchCat = cat === 'ALL' || getItemCategories(item).includes(cat);
        return matchSearch && matchCat;
    }).sort((a, b) => (a.title || '').localeCompare(b.title || ''));

    if (inStockItems.length === 0) {
        container.innerHTML = `<p class="table-empty-cell">No matching in-stock items found.</p>`;
        return;
    }

    container.innerHTML = inStockItems.map(item => {
        const stockEntries = Object.entries(item.stock || { OS: 0 })
            .filter(([, qty]) => (parseInt(qty, 10) || 0) > 0);
        const totalQty = stockEntries.reduce((s, [, q]) => s + (parseInt(q, 10) || 0), 0);
        const hasSizes = stockEntries.length > 1 || (stockEntries.length === 1 && stockEntries[0][0] !== 'OS');
        const thumbSrc = item.image && item.image.trim() !== '' ? item.image : CAP_FALLBACK_IMAGE;

        const sizeSelectHtml = hasSizes ? `
            <select class="form-select promo-row-size" style="width:auto; min-height:2rem; padding:0.25rem 1.75rem 0.25rem 0.5rem; font-size:0.6875rem;">
                ${stockEntries.map(([sz, q]) => `<option value="${sz}">${sz === 'OS' ? 'One Size' : sz} (${q})</option>`).join('')}
            </select>
        ` : `<input type="hidden" class="promo-row-size" value="${stockEntries[0]?.[0] || 'OS'}">`;

        return `
            <div class="well" data-promo-item-id="${item.id}" style="display:flex; align-items:center; justify-content:space-between; gap:0.75rem; padding:0.65rem 0.85rem;">
                <img src="${thumbSrc}"
                     loading="lazy"
                     decoding="async"
                     onerror="this.onerror=null; this.src='${CAP_FALLBACK_IMAGE}';"
                     alt="${item.title}"
                     style="width:2.65rem; height:2.65rem; object-fit:contain; background:#ffffff; border-radius:var(--radius-sm); padding:0.2rem; box-shadow:var(--neu-inset-sm); flex-shrink:0;">

                <div style="min-width:0; flex:1;">
                    <div style="display:flex; align-items:center; gap:0.4rem;">
                        <span class="badge badge--neutral font-mono">${item.locationCode || 'N/A'}</span>
                        <strong style="font-size:0.8125rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${item.title}</strong>
                    </div>
                    <div style="font-size:0.6875rem; color:var(--text-muted); margin-top:0.15rem;">
                        ${totalQty} in stock &bull; $${(parseFloat(item.price) || 0).toFixed(2)} value
                    </div>
                </div>

                <div style="display:flex; align-items:center; gap:0.4rem; flex-shrink:0;">
                    ${sizeSelectHtml}
                    <button type="button" data-action="queue-promo-item" data-item-id="${item.id}" class="btn btn--primary" style="min-height:2rem; padding:0.35rem 0.7rem;">
                        <i class="fa-solid fa-plus"></i> Add
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function setupQueueListeners() {
    document.getElementById('promo-items-list')?.addEventListener('click', (e) => {
        const addBtn = e.target.closest('[data-action="queue-promo-item"]');
        if (!addBtn) return;

        const itemId = addBtn.dataset.itemId;
        const row = addBtn.closest('[data-promo-item-id]');
        const sizeInput = row?.querySelector('.promo-row-size');
        const size = sizeInput ? sizeInput.value : 'OS';

        const item = (AppState.supply || []).find(i => i.id === itemId);
        if (!item) return;

        const available = parseInt((item.stock || {})[size] || 0, 10);
        const existing = promoQueue.find(q => q.id === itemId && q.size === size);
        const currentQueued = existing ? existing.quantity : 0;

        if (currentQueued + 1 > available) {
            showToast(`Only ${available} available in size ${size}.`);
            return;
        }

        if (existing) {
            existing.quantity += 1;
        } else {
            promoQueue.push({
                id: item.id,
                locationCode: item.locationCode || 'N/A',
                title: item.title,
                size,
                price: parseFloat(item.price) || 0,
                quantity: 1
            });
        }

        renderPromoQueue();
    });

    document.getElementById('promo-queued-items')?.addEventListener('click', (e) => {
        const removeBtn = e.target.closest('[data-action="remove-queued-item"]');
        if (!removeBtn) return;

        const idx = parseInt(removeBtn.dataset.index, 10);
        if (idx >= 0 && idx < promoQueue.length) {
            if (promoQueue[idx].quantity > 1) {
                promoQueue[idx].quantity -= 1;
            } else {
                promoQueue.splice(idx, 1);
            }
            renderPromoQueue();
        }
    });

    document.getElementById('btn-clear-promo-queue')?.addEventListener('click', () => {
        promoQueue = [];
        renderPromoQueue();
    });
}

function renderPromoQueue() {
    const container = document.getElementById('promo-queued-items');
    const countEl = document.getElementById('promo-queue-count');
    const totalEl = document.getElementById('promo-total-value');

    const totalUnits = promoQueue.reduce((sum, i) => sum + i.quantity, 0);
    const totalValue = promoQueue.reduce((sum, i) => sum + (i.price * i.quantity), 0);

    if (countEl) countEl.textContent = totalUnits;
    if (totalEl) totalEl.textContent = `$${totalValue.toFixed(2)}`;
    if (!container) return;

    if (promoQueue.length === 0) {
        container.innerHTML = `<p class="member-gear-empty">No items added yet. Click "+ Add" on items to the left.</p>`;
        return;
    }

    container.innerHTML = promoQueue.map((item, idx) => `
        <div class="member-gear-row">
            <span class="member-gear-row__name">
                <strong>${item.quantity}x</strong> ${item.title}
                <small class="font-mono">(${item.size === 'OS' ? 'One Size' : item.size})</small>
            </span>
            <div style="display:flex; align-items:center; gap:0.4rem;">
                <span class="font-mono">$${(item.price * item.quantity).toFixed(2)}</span>
                <button type="button" data-action="remove-queued-item" data-index="${idx}" class="btn btn--danger" style="padding:0.15rem 0.45rem; min-height:1.65rem; font-size:0.6875rem;" title="Remove 1">
                    <i class="fa-solid fa-minus"></i>
                </button>
            </div>
        </div>
    `).join('');
}

function setupIssueForm() {
    const form = document.getElementById('promo-issue-form');
    form?.addEventListener('submit', async (e) => {
        e.preventDefault();

        const firstName = document.getElementById('promo-first-name')?.value?.trim();
        const lastName = document.getElementById('promo-last-name')?.value?.trim();
        const note = document.getElementById('promo-note')?.value?.trim();
        const submitBtn = document.getElementById('btn-submit-promotion');

        if (!firstName || !lastName) {
            if (window.showAlert) window.showAlert("Member Name Required", "Please enter both First Name and Last Name.", "warning");
            return;
        }

        if (promoQueue.length === 0) {
            if (window.showAlert) window.showAlert("No Items Selected", "Add at least one promotion item from the left list first.", "warning");
            return;
        }

        const fullName = `${firstName} ${lastName}`.trim();

        try {
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Issuing...`;
            }

            await issuePromotionItemsBatch(promoQueue, {
                uid: selectedExistingMember?.uid || null,
                existingDocId: selectedExistingMember?.id || null,
                fullName,
                email: selectedExistingMember?.email || '',
                phone: selectedExistingMember?.phone || ''
            }, note);

            promoQueue = [];
            form.reset();
            selectedExistingMember = null;

            await loadPromotionPageData();
            showToast(`Issued promotion to ${fullName}!`);
        } catch (err) {
            console.error("Promotion issue failed:", err);
            if (window.showAlert) window.showAlert("Issue Failed", err.message, "error");
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = `<i class="fa-solid fa-award"></i> Transfer &amp; Issue Promotion`;
            }
        }
    });
}