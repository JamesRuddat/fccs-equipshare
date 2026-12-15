// /pages/profile.js - Member Profile, Grouped Issued Property & Pending Requests Controller (Pure CSS)
import { AppState, saveCurrentUser, showToast } from '/js/state.js';
import { initAuth, openAuthModal } from '/js/auth.js';
import {
    getIssuedItemsForMember,
    getPendingRequestsForMember,
    cancelPendingRequest,
    updateUserProfileInDB
} from '/js/firebase-db.js';

let pendingCancelContext = null;

document.addEventListener('DOMContentLoaded', () => {
    setupEditProfileModal();
    setupCancelRequestModal();
    setupUnrequestListener();

    initAuth(async (user) => {
        if (!user) {
            renderSignedOutState();
            return;
        }
        await loadMemberProfile(user);
    });
});

function getInitials(name) {
    if (!name) return 'M';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatFirestoreDate(ts) {
    if (!ts) return 'N/A';
    try {
        const date = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
        return 'N/A';
    }
}

/**
 * Groups individual issue/request records by item + size so identical items
 * display as "3x Item Title" with combined replacement cost (3 × unit price).
 */
function groupGearRecords(records) {
    const grouped = new Map();

    for (const rec of records) {
        const sizeKey = (rec.size || 'OS').toUpperCase().trim();
        const itemKey = `${rec.supplyItemId || rec.locationCode || rec.title}__${sizeKey}`;
        const unitPrice = parseFloat(rec.price) || 0;

        if (!grouped.has(itemKey)) {
            grouped.set(itemKey, {
                locationCode: rec.locationCode || 'N/A',
                title: rec.title || 'Untitled Item',
                size: sizeKey,
                unitPrice,
                quantity: 0,
                totalPrice: 0,
                latestDate: rec.issuedAt || rec.requestedAt || null,
                recordIds: []
            });
        }

        const entry = grouped.get(itemKey);
        entry.quantity += 1;
        entry.totalPrice += unitPrice;
        entry.recordIds.push(rec.id);

        const candidateTs = rec.issuedAt || rec.requestedAt;
        if (candidateTs) entry.latestDate = candidateTs;
    }

    return Array.from(grouped.values());
}

function renderSignedOutState() {
    document.getElementById('user-avatar-initials').textContent = '?';
    document.getElementById('user-display-name').textContent = 'Not Signed In';
    document.getElementById('user-display-email').textContent = 'Sign in to view your issued gear and pending requests.';
    document.getElementById('user-role-badge').textContent = 'Guest';

    document.getElementById('info-full-name').textContent = '--';
    document.getElementById('info-phone').textContent = '--';
    document.getElementById('info-email').textContent = '--';
    document.getElementById('info-role').textContent = 'Guest';

    const issuedList = document.getElementById('issued-equipment-list');
    if (issuedList) {
        issuedList.innerHTML = `
            <tr>
                <td colspan="5" class="table-empty-cell">
                    <p style="margin-bottom:0.75rem;">Please sign in to view your issued equipment.</p>
                    <button type="button" id="btn-profile-signin" class="btn btn--primary">Sign In</button>
                </td>
            </tr>
        `;
        document.getElementById('btn-profile-signin')?.addEventListener('click', openAuthModal);
    }

    const pendingList = document.getElementById('pending-requests-list');
    if (pendingList) {
        pendingList.innerHTML = `<tr><td colspan="4" class="table-empty-cell">Sign in to view pending requests.</td></tr>`;
    }
}

async function loadMemberProfile(user) {
    if (!user) return;

    const fullName = user.fullName || user.displayName || 'Member';
    const email = user.email || 'N/A';
    const phone = user.phone || 'Not Provided';
    const roleLabel = (user.role || 'member').replace(/_/g, ' ');

    document.getElementById('user-avatar-initials').textContent = getInitials(fullName);
    document.getElementById('user-display-name').textContent = fullName;
    document.getElementById('user-display-email').textContent = email;
    document.getElementById('user-role-badge').textContent = roleLabel;

    document.getElementById('info-full-name').textContent = fullName;
    document.getElementById('info-phone').textContent = phone;
    document.getElementById('info-email').textContent = email;
    document.getElementById('info-role').textContent = roleLabel;

    const [issuedEquipment, pendingRequests] = await Promise.all([
        getIssuedItemsForMember(user.uid, user.email).catch(() => []),
        getPendingRequestsForMember(user.uid, user.email).catch(() => [])
    ]);

    const groupedIssued = groupGearRecords(issuedEquipment);
    const groupedPending = groupGearRecords(pendingRequests);

    const totalLiability = issuedEquipment.reduce((sum, item) => sum + (parseFloat(item.price) || 0), 0);
    const totalCountBadge = document.getElementById('total-issued-count');
    if (totalCountBadge) {
        totalCountBadge.textContent = `${issuedEquipment.length} Issued ($${totalLiability.toFixed(2)} Value)`;
    }

    const issuedHeader = document.getElementById('issued-equipment-count');
    if (issuedHeader) {
        issuedHeader.innerHTML = `<i class="fa-solid fa-boxes-packing"></i> Issued Equipment (${issuedEquipment.length})`;
    }

    const pendingHeader = document.getElementById('pending-requests-count');
    if (pendingHeader) {
        pendingHeader.innerHTML = `<i class="fa-solid fa-clock-rotate-left"></i> Pending Requests (${pendingRequests.length})`;
    }

    const issuedContainer = document.getElementById('issued-equipment-list');
    if (issuedContainer) {
        if (groupedIssued.length === 0) {
            issuedContainer.innerHTML = `<tr><td colspan="5" class="table-empty-cell">No property currently on issue.</td></tr>`;
        } else {
            issuedContainer.innerHTML = groupedIssued.map(group => {
                const qtyBadge = group.quantity > 1
                    ? `<span class="badge badge--in" style="margin-right:0.35rem;">${group.quantity}x</span>`
                    : '';
                const costBreakdown = group.quantity > 1
                    ? `<div style="font-size:0.6875rem; color:var(--text-muted);">${group.quantity} &times; $${group.unitPrice.toFixed(2)}</div>`
                    : '';

                return `
                    <tr>
                        <td class="font-mono"><strong>${group.locationCode}</strong></td>
                        <td>
                            ${qtyBadge}<strong>${group.title}</strong>
                            ${costBreakdown}
                        </td>
                        <td class="font-mono">${group.size === 'OS' ? 'Single Size' : group.size}</td>
                        <td style="color:var(--text-muted);">${formatFirestoreDate(group.latestDate)}</td>
                        <td style="text-align:right;">
                            <div style="display:inline-flex; flex-direction:column; align-items:flex-end; gap:0.2rem;">
                                <strong class="font-mono">$${group.totalPrice.toFixed(2)}</strong>
                                <span class="badge badge--issued">ISSUED</span>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }

    const pendingContainer = document.getElementById('pending-requests-list');
    if (pendingContainer) {
        if (groupedPending.length === 0) {
            pendingContainer.innerHTML = `<tr><td colspan="4" class="table-empty-cell">No pending equipment requests.</td></tr>`;
        } else {
            pendingContainer.innerHTML = groupedPending.map(group => {
                const nextRequestId = group.recordIds[0];
                const qtyBadge = group.quantity > 1
                    ? `<span class="badge badge--out" style="margin-right:0.35rem;">${group.quantity}x</span>`
                    : '';
                const costLine = group.quantity > 1
                    ? `<div style="font-size:0.6875rem; color:var(--text-muted);">${group.quantity} &times; $${group.unitPrice.toFixed(2)} = <strong>$${group.totalPrice.toFixed(2)}</strong></div>`
                    : `<div style="font-size:0.6875rem; color:var(--text-muted);">$${group.unitPrice.toFixed(2)}</div>`;

                return `
                    <tr>
                        <td class="font-mono"><strong>${group.locationCode}</strong></td>
                        <td>
                            ${qtyBadge}<strong>${group.title}</strong>
                            ${costLine}
                        </td>
                        <td class="font-mono">${group.size === 'OS' ? 'Single Size' : group.size}</td>
                        <td style="text-align:right;">
                            <div style="display: inline-flex; align-items: center; gap: 0.4rem;">
                                <span class="badge badge--out">PENDING PICKUP</span>
                                <button type="button" data-action="unrequest-item" data-request-id="${nextRequestId}" data-qty="${group.quantity}" data-size="${group.size}" data-title="${group.title.replace(/"/g, '&quot;')}" class="btn btn--danger" style="padding: 0.2rem 0.55rem; min-height: 1.75rem; font-size: 0.6875rem;" title="${group.quantity > 1 ? 'Cancel 1 unit' : 'Cancel Request'}">
                                    <i class="fa-solid fa-xmark"></i> ${group.quantity > 1 ? 'Cancel 1' : 'Cancel'}
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }
}

/* --- STYLED CANCEL / UNREQUEST CONFIRMATION MODAL --- */
function setupCancelRequestModal() {
    let modal = document.getElementById('cancel-request-modal');
    if (!modal) {
        const wrapper = document.createElement('div');
        wrapper.innerHTML = `
            <div id="cancel-request-modal" class="modal-backdrop is-hidden no-print" role="dialog" aria-modal="true" aria-labelledby="cancel-req-modal-title">
                <div class="alert-dialog">
                    <div class="alert-dialog__icon alert-dialog__icon--warning">
                        <i class="fa-solid fa-rotate-left"></i>
                    </div>
                    <div class="alert-dialog__body">
                        <h3 id="cancel-req-modal-title" class="alert-dialog__title">Cancel Equipment Request?</h3>
                        <p id="cancel-req-modal-msg" class="alert-dialog__message"></p>
                    </div>
                    <div class="modal-footer" style="border-top:none; padding:0.25rem 0 0; justify-content:center;">
                        <button type="button" id="btn-dismiss-cancel-req" class="btn btn--neu">Keep Request</button>
                        <button type="button" id="btn-confirm-cancel-req" class="btn btn--danger">
                            <i class="fa-solid fa-xmark"></i> Cancel Request
                        </button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(wrapper.firstElementChild);
        modal = document.getElementById('cancel-request-modal');
    }

    const closeModal = () => {
        modal?.classList.add('is-hidden');
        pendingCancelContext = null;
    };

    document.getElementById('btn-dismiss-cancel-req')?.addEventListener('click', closeModal);
    modal?.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal && !modal.classList.contains('is-hidden')) {
            closeModal();
        }
    });

    document.getElementById('btn-confirm-cancel-req')?.addEventListener('click', async () => {
        if (!pendingCancelContext) return;

        const { requestId, title, triggerBtn } = pendingCancelContext;
        const confirmBtn = document.getElementById('btn-confirm-cancel-req');

        try {
            if (confirmBtn) {
                confirmBtn.disabled = true;
                confirmBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Canceling...`;
            }
            if (triggerBtn) triggerBtn.disabled = true;

            await cancelPendingRequest(requestId);
            closeModal();
            showToast(`Canceled 1x ${title} and returned to stock.`);

            if (AppState.currentUser) {
                await loadMemberProfile(AppState.currentUser);
            }
        } catch (err) {
            console.error('Failed to cancel request:', err);
            closeModal();
            if (window.showAlert) window.showAlert('Cancel Failed', err.message, 'error');
            if (triggerBtn) triggerBtn.disabled = false;
        } finally {
            if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.innerHTML = `<i class="fa-solid fa-xmark"></i> Cancel Request`;
            }
        }
    });
}

function openCancelRequestModal({ requestId, title, qty, size, triggerBtn }) {
    const modal = document.getElementById('cancel-request-modal');
    const msgEl = document.getElementById('cancel-req-modal-msg');
    if (!modal || !msgEl) return;

    const sizeNote = size && size !== 'OS' ? ` (Size ${size})` : '';
    msgEl.innerHTML = qty > 1
        ? `Cancel <strong>1</strong> of your <strong>${qty}</strong> requested <strong>${title}${sizeNote}</strong> items and return it to available squadron stock?`
        : `Cancel your request for <strong>${title}${sizeNote}</strong> and return it to available squadron stock?`;

    pendingCancelContext = { requestId, title, triggerBtn };
    modal.classList.remove('is-hidden');
}

function setupUnrequestListener() {
    document.getElementById('pending-requests-list')?.addEventListener('click', (e) => {
        const cancelBtn = e.target.closest('[data-action="unrequest-item"]');
        if (!cancelBtn) return;

        openCancelRequestModal({
            requestId: cancelBtn.dataset.requestId,
            title: cancelBtn.dataset.title || 'this item',
            qty: parseInt(cancelBtn.dataset.qty, 10) || 1,
            size: cancelBtn.dataset.size || 'OS',
            triggerBtn: cancelBtn
        });
    });
}

function setupEditProfileModal() {
    const modal = document.getElementById('edit-profile-modal');
    const openBtn = document.getElementById('btn-open-edit-profile');
    const closeBtn = document.getElementById('btn-close-edit-profile');
    const cancelBtn = document.getElementById('btn-cancel-edit-profile');
    const form = document.getElementById('edit-profile-form');

    openBtn?.addEventListener('click', () => {
        const user = AppState.currentUser;
        if (!user?.uid) {
            openAuthModal();
            return;
        }

        document.getElementById('edit-full-name').value = user.fullName || '';
        document.getElementById('edit-phone').value = user.phone || '';
        modal?.classList.remove('is-hidden');
    });

    const hideModal = () => modal?.classList.add('is-hidden');
    closeBtn?.addEventListener('click', hideModal);
    cancelBtn?.addEventListener('click', hideModal);
    modal?.addEventListener('click', (e) => {
        if (e.target === modal) hideModal();
    });

    form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const user = AppState.currentUser;
        if (!user?.uid) return;

        const newName = document.getElementById('edit-full-name').value.trim();
        const newPhone = document.getElementById('edit-phone').value.trim();
        const submitBtn = form.querySelector('button[type="submit"]');

        if (!newName) return;

        try {
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.textContent = 'Saving...';
            }

            await updateUserProfileInDB(user.uid, { fullName: newName, phone: newPhone });

            const updatedUser = { ...user, fullName: newName, phone: newPhone };
            saveCurrentUser(updatedUser);
            await loadMemberProfile(updatedUser);

            hideModal();
            showToast('Profile updated!');
        } catch (err) {
            console.error('Profile update failed:', err);
            if (window.showAlert) window.showAlert('Update Failed', err.message, 'error');
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Save Profile';
            }
        }
    });
}