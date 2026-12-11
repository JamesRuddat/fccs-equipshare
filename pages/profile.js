// /pages/profile.js - Member Profile, Issued Property & Pending Requests Controller (Pure CSS)
import { AppState, showToast } from '/js/state.js';
import { initAuth, openAuthModal } from '/js/auth.js';
import {
    getIssuedItemsForMember,
    getPendingRequestsForMember,
    updateUserProfileInDB
} from '/js/firebase-db.js';

const USER_CACHE_KEY = 'equipshare_cached_user';

document.addEventListener('DOMContentLoaded', () => {
    setupEditProfileModal();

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
        if (issuedEquipment.length === 0) {
            issuedContainer.innerHTML = `<tr><td colspan="5" class="table-empty-cell">No property currently on issue.</td></tr>`;
        } else {
            issuedContainer.innerHTML = issuedEquipment.map(item => `
                <tr>
                    <td class="font-mono"><strong>${item.locationCode || 'N/A'}</strong></td>
                    <td><strong>${item.title || 'Untitled Item'}</strong></td>
                    <td class="font-mono">${item.size === 'OS' ? 'Single Size' : (item.size || 'OS')}</td>
                    <td style="color:var(--text-muted);">${formatFirestoreDate(item.issuedAt)}</td>
                    <td style="text-align:right;"><span class="badge badge--issued">ISSUED</span></td>
                </tr>
            `).join('');
        }
    }

    const pendingContainer = document.getElementById('pending-requests-list');
    if (pendingContainer) {
        if (pendingRequests.length === 0) {
            pendingContainer.innerHTML = `<tr><td colspan="4" class="table-empty-cell">No pending equipment requests.</td></tr>`;
        } else {
            pendingContainer.innerHTML = pendingRequests.map(req => `
                <tr>
                    <td class="font-mono"><strong>${req.locationCode || 'N/A'}</strong></td>
                    <td><strong>${req.title || 'Untitled Item'}</strong></td>
                    <td class="font-mono">${req.size === 'OS' ? 'Single Size' : (req.size || 'OS')}</td>
                    <td style="text-align:right;"><span class="badge badge--out">PENDING PICKUP</span></td>
                </tr>
            `).join('');
        }
    }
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

            AppState.currentUser = { ...user, fullName: newName, phone: newPhone };
            try {
                localStorage.setItem(USER_CACHE_KEY, JSON.stringify(AppState.currentUser));
            } catch { /* ignore */ }

            window.dispatchEvent(new CustomEvent('user-state-changed'));
            await loadMemberProfile(AppState.currentUser);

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