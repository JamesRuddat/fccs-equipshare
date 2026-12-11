// /pages/members.js - Member Directory, Financial Stats, Liabilities & Role Manager (Pure CSS)
import { ROLES } from '/js/roles.js';
import { AppState, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    getSupplyItems,
    getAllIssuedEquipment,
    getAllPendingRequests,
    getAllUsers,
    updateUserRoleInDB,
    createDirectoryMember,
    getTotalQuantity
} from '/js/firebase-db.js';

document.addEventListener('DOMContentLoaded', () => {
    setupTabSwitcher();
    setupMemberModalHandlers();
    setupRoleChangeListeners();

    initAuth(async (user) => {
        AppState.currentUser = user;
        await refreshMembersData();
    });
});

async function refreshMembersData() {
    try {
        const [supply, issuedItems, pendingRequests, users] = await Promise.all([
            getSupplyItems().catch(() => []),
            getAllIssuedEquipment().catch(() => []),
            getAllPendingRequests().catch(() => []),
            getAllUsers().catch(() => [])
        ]);

        AppState.supply = supply || [];
        AppState.issuedItems = issuedItems || [];
        AppState.pendingRequests = pendingRequests || [];
        AppState.membersList = users || [];

        updateMembersDashboardStats();
        renderMembersGrid();
        renderUserRolesTable(AppState.membersList);
    } catch (err) {
        console.error("Error loading members, supply, and roles data:", err);
    }
}

function updateMembersDashboardStats() {
    const supply = AppState.supply || [];
    const issuedItems = AppState.issuedItems || [];
    const pendingRequests = AppState.pendingRequests || [];

    let inSupplyValue = 0;
    let availableListingsCount = 0;

    supply.forEach(item => {
        const qty = item.totalQuantity !== undefined
            ? item.totalQuantity
            : getTotalQuantity(item.stock || {});
        const price = parseFloat(item.price) || 0;

        if (qty > 0 && item.status !== 'VANGUARD') {
            inSupplyValue += price * qty;
            availableListingsCount++;
        }
    });

    const outValue = issuedItems.reduce((sum, item) => sum + (parseFloat(item.price) || 0), 0);
    const outCount = issuedItems.length;
    const pendingValue = pendingRequests.reduce((sum, req) => sum + (parseFloat(req.price) || 0), 0);

    const totalValue = inSupplyValue + outValue + pendingValue;
    const totalSlots = supply.length;

    const totalValEl = document.getElementById('stat-total-value');
    const totalItemsEl = document.getElementById('stat-total-items');
    const outValEl = document.getElementById('stat-out-value');
    const outItemsEl = document.getElementById('stat-out-items');
    const inValEl = document.getElementById('stat-in-value');
    const inItemsEl = document.getElementById('stat-in-items');

    if (totalValEl) totalValEl.textContent = `$${totalValue.toFixed(2)}`;
    if (totalItemsEl) totalItemsEl.textContent = totalSlots;
    if (outValEl) outValEl.textContent = `$${outValue.toFixed(2)}`;
    if (outItemsEl) outItemsEl.textContent = outCount;
    if (inValEl) inValEl.textContent = `$${inSupplyValue.toFixed(2)}`;
    if (inItemsEl) inItemsEl.textContent = availableListingsCount;
}

function setupTabSwitcher() {
    const btnMembers = document.getElementById('btn-show-members');
    const btnRoles = document.getElementById('btn-show-roles');
    const viewMembers = document.getElementById('view-members');
    const viewRoles = document.getElementById('view-roles');

    btnMembers?.addEventListener('click', () => {
        btnMembers.classList.add('is-active');
        btnRoles?.classList.remove('is-active');
        viewMembers?.classList.remove('is-hidden');
        viewRoles?.classList.add('is-hidden');
    });

    btnRoles?.addEventListener('click', () => {
        btnRoles.classList.add('is-active');
        btnMembers?.classList.remove('is-active');
        viewRoles?.classList.remove('is-hidden');
        viewMembers?.classList.add('is-hidden');
    });
}

export function renderMembersGrid() {
    const container = document.getElementById('members-grid');
    if (!container) return;

    const members = AppState.membersList || [];

    if (members.length === 0) {
        container.innerHTML = `
            <div class="card catalog-empty">
                <i class="fa-solid fa-users catalog-empty__icon"></i>
                <p class="catalog-empty__text">No members found in directory.</p>
            </div>
        `;
        return;
    }

    const issuedMap = new Map();
    const requestedMap = new Map();

    (AppState.issuedItems || []).forEach(issue => {
        [issue.issuedToUid, (issue.issuedToEmail || '').toLowerCase().trim(), issue.issuedToName]
            .filter(Boolean)
            .forEach(key => {
                if (!issuedMap.has(key)) issuedMap.set(key, []);
                if (!issuedMap.get(key).includes(issue)) issuedMap.get(key).push(issue);
            });
    });

    (AppState.pendingRequests || []).forEach(req => {
        [req.issuedToUid, (req.issuedToEmail || '').toLowerCase().trim(), req.issuedToName]
            .filter(Boolean)
            .forEach(key => {
                if (!requestedMap.has(key)) requestedMap.set(key, []);
                if (!requestedMap.get(key).includes(req)) requestedMap.get(key).push(req);
            });
    });

    container.innerHTML = members.map(member => {
        const memberEmail = (member.email || '').toLowerCase().trim();
        const memberName = member.fullName || '';
        const memberUid = member.uid || member.id;

        const issuedItems = Array.from(new Set([
            ...(issuedMap.get(memberUid) || []),
            ...(issuedMap.get(memberEmail) || []),
            ...(issuedMap.get(memberName) || [])
        ]));

        const requestedItems = Array.from(new Set([
            ...(requestedMap.get(memberUid) || []),
            ...(requestedMap.get(memberEmail) || []),
            ...(requestedMap.get(memberName) || [])
        ]));

        const totalValueOwed = issuedItems.reduce((sum, item) => sum + (parseFloat(item.price) || 0), 0);

        const issuedItemsHtml = issuedItems.length > 0 ? issuedItems.map(item => `
            <div class="member-gear-row">
                <span class="member-gear-row__name">${item.title} <small class="font-mono">(${item.size || 'OS'})</small></span>
                <span class="font-mono">$${(parseFloat(item.price) || 0).toFixed(2)}</span>
            </div>
        `).join('') : `<p class="member-gear-empty">No property currently on issue.</p>`;

        const requestedItemsHtml = requestedItems.length > 0 ? requestedItems.map(item => `
            <div class="member-gear-row">
                <span class="member-gear-row__name">${item.title} <small class="font-mono">(${item.size || 'OS'})</small></span>
                <span class="badge badge--out">Pending Pickup</span>
            </div>
        `).join('') : '';

        return `
            <article class="card member-card">
                <div class="member-card__top">
                    <div class="member-card__header">
                        <div class="member-card__avatar">${(memberName || 'M').charAt(0).toUpperCase()}</div>
                        <div>
                            <h3 class="member-card__name">${memberName || 'Unnamed Member'}</h3>
                            <span class="badge badge--in" style="text-transform:capitalize;">${(member.role || 'member').replace(/_/g, ' ')}</span>
                        </div>
                    </div>

                    <div class="member-card__contact">
                        <div><i class="fa-regular fa-envelope"></i> ${member.email || 'N/A'}</div>
                        <div><i class="fa-solid fa-phone"></i> ${member.phone || 'N/A'}</div>
                    </div>

                    ${requestedItems.length > 0 ? `
                        <div class="member-card__section">
                            <div class="member-card__section-label member-card__section-label--amber">
                                <i class="fa-solid fa-clock"></i> Pending Pickup Orders (${requestedItems.length})
                            </div>
                            <div class="member-card__list">${requestedItemsHtml}</div>
                        </div>
                    ` : ''}

                    <div class="member-card__section">
                        <div class="member-card__section-label">
                            <i class="fa-solid fa-boxes-packing"></i> Issued Equipment (${issuedItems.length})
                        </div>
                        <div class="member-card__list">${issuedItemsHtml}</div>
                    </div>
                </div>

                <div class="well member-card__footer">
                    <div>
                        <div class="member-card__foot-label">On Loan</div>
                        <div class="member-card__foot-val">${issuedItems.length} Items</div>
                    </div>
                    <div style="text-align:right;">
                        <div class="member-card__foot-label">Replacement Liability</div>
                        <div class="member-card__foot-val ${totalValueOwed > 0 ? 'member-card__foot-val--owed' : ''}">
                            $${totalValueOwed.toFixed(2)}
                        </div>
                    </div>
                </div>
            </article>
        `;
    }).join('');
}

function renderUserRolesTable(users) {
    const container = document.getElementById('user-roles-list');
    if (!container) return;

    if (!users || users.length === 0) {
        container.innerHTML = `<tr><td colspan="5" class="table-empty-cell">No users found.</td></tr>`;
        return;
    }

    container.innerHTML = users.map(user => {
        const currentRole = user.role || ROLES.MEMBER;
        const docId = user.id || user.uid;

        const roleOptions = [
            { value: ROLES.MEMBER, label: 'Member' },
            { value: ROLES.CADET_SUPPLY_OFFICER, label: 'Cadet Supply Officer' },
            { value: ROLES.SUPPLY_OFFICER, label: 'Senior Supply Officer' },
            { value: ROLES.CADET_COMMANDER, label: 'Cadet Commander' },
            { value: ROLES.SQUADRON_COMMANDER, label: 'Squadron Commander' }
        ].map(opt => `
            <option value="${opt.value}" ${currentRole === opt.value ? 'selected' : ''}>${opt.label}</option>
        `).join('');

        return `
            <tr>
                <td><strong>${user.fullName || 'N/A'}</strong></td>
                <td>${user.email || 'N/A'}</td>
                <td>${user.phone || 'N/A'}</td>
                <td>
                    <select data-action="update-user-role" data-uid="${docId}" class="form-select" style="width:auto; min-width:11rem;">
                        ${roleOptions}
                    </select>
                </td>
                <td style="color:var(--text-subtle); font-size:0.6875rem;">${user.uid ? 'Synced with Auth' : 'Directory Only'}</td>
            </tr>
        `;
    }).join('');
}

function setupRoleChangeListeners() {
    document.getElementById('user-roles-list')?.addEventListener('change', async (e) => {
        const selectEl = e.target.closest('[data-action="update-user-role"]');
        if (selectEl) {
            const uid = selectEl.dataset.uid;
            const newRole = selectEl.value;
            try {
                await updateUserRoleInDB(uid, newRole);
                showToast("User role updated successfully!");
                await refreshMembersData();
            } catch (err) {
                if (window.showAlert) {
                    window.showAlert("Failed to update role", err.message, "error");
                }
            }
        }
    });
}

function createMemberModalElement() {
    const modal = document.createElement('div');
    modal.id = 'new-member-modal';
    modal.className = 'modal-backdrop is-hidden no-print';
    modal.innerHTML = `
        <div class="modal-dialog">
            <div class="modal-header">
                <h3 class="section-header__title">Add Member to Directory</h3>
                <button type="button" id="btn-close-member-modal" class="btn btn--neu">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>

            <form id="add-member-form" class="modal-body">
                <div class="form-group">
                    <label class="form-label">Full Name</label>
                    <input type="text" id="member-full-name" required placeholder="e.g. John Doe" class="form-input">
                </div>
                <div class="form-group">
                    <label class="form-label">Email Address</label>
                    <input type="email" id="member-email" required placeholder="cadet@wi055.cap.gov" class="form-input">
                </div>
                <div class="form-group">
                    <label class="form-label">Phone Number</label>
                    <input type="tel" id="member-phone" placeholder="(920) 555-0199" class="form-input">
                </div>
                <div class="form-group">
                    <label class="form-label">Assigned Role</label>
                    <select id="member-role" class="form-select">
                        <option value="${ROLES.MEMBER}">Member / Cadet</option>
                        <option value="${ROLES.CADET_SUPPLY_OFFICER}">Cadet Supply Officer</option>
                        <option value="${ROLES.SUPPLY_OFFICER}">Senior Supply Officer</option>
                        <option value="${ROLES.CADET_COMMANDER}">Cadet Commander</option>
                        <option value="${ROLES.SQUADRON_COMMANDER}">Squadron Commander</option>
                    </select>
                </div>

                <div class="modal-footer" style="padding:0; border:none;">
                    <button type="button" id="btn-cancel-member-modal" class="btn btn--neu">Cancel</button>
                    <button type="submit" id="btn-submit-new-member" class="btn btn--primary">Save Member</button>
                </div>
            </form>
        </div>
    `;

    modal.querySelector('#btn-close-member-modal')?.addEventListener('click', () => modal.classList.add('is-hidden'));
    modal.querySelector('#btn-cancel-member-modal')?.addEventListener('click', () => modal.classList.add('is-hidden'));

    modal.querySelector('#add-member-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fullName = modal.querySelector('#member-full-name').value.trim();
        const email = modal.querySelector('#member-email').value.trim();
        const phone = modal.querySelector('#member-phone').value.trim();
        const role = modal.querySelector('#member-role').value;
        const submitBtn = modal.querySelector('#btn-submit-new-member');

        if (!fullName || !email) {
            if (window.showAlert) window.showAlert("Required Fields", "Please enter both name and email.", "warning");
            return;
        }

        try {
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.textContent = "Saving...";
            }

            await createDirectoryMember({ fullName, email, phone, role });
            await refreshMembersData();

            modal.classList.add('is-hidden');
            modal.querySelector('#add-member-form').reset();
            showToast(`Added ${fullName} to directory!`);
        } catch (err) {
            if (window.showAlert) window.showAlert("Error", "Could not add member: " + err.message, "error");
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = "Save Member";
            }
        }
    });

    return modal;
}

function setupMemberModalHandlers() {
    document.getElementById('btn-add-member')?.addEventListener('click', () => {
        let modal = document.getElementById('new-member-modal');
        if (!modal) {
            modal = createMemberModalElement();
            document.body.appendChild(modal);
        }
        modal.classList.remove('is-hidden');
    });
}