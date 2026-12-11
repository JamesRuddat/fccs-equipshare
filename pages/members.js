// /pages/members.js - Member Directory, Financial Stats, Liabilities & Role-Gated Admin Editor (Pure CSS)
import { ROLES, PERMISSIONS, hasPermission } from '/js/roles.js';
import { AppState, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    getSupplyItems,
    getAllIssuedEquipment,
    getAllPendingRequests,
    getAllUsers,
    updateUserRoleInDB,
    updateUserProfileInDB,
    createDirectoryMember,
    deleteDirectoryMember,
    issueSupplyItemToMember,
    checkinSupplyItem,
    getTotalQuantity
} from '/js/firebase-db.js';

let membersEditorLocked = true;

const ROLE_OPTIONS = [
    { value: ROLES.MEMBER, label: 'Member' },
    { value: ROLES.CADET_SUPPLY_OFFICER, label: 'Cadet Supply Officer' },
    { value: ROLES.SUPPLY_OFFICER, label: 'Senior Supply Officer' },
    { value: ROLES.CADET_COMMANDER, label: 'Cadet Commander' },
    { value: ROLES.SQUADRON_COMMANDER, label: 'Squadron Commander' }
];

function getCurrentUserRole() {
    return (AppState.currentUser?.role || ROLES.MEMBER)
        .toLowerCase()
        .trim()
        .replace(/\s+/g, '_');
}

function getMemberPagePermissions() {
    const role = getCurrentUserRole();
    return {
        canManageRoles: hasPermission(role, PERMISSIONS.MANAGE_USER_ROLES),
        canManageMembers: hasPermission(role, PERMISSIONS.MANAGE_SUPPLY) || hasPermission(role, PERMISSIONS.MANAGE_USER_ROLES),
        canIssueGear: hasPermission(role, PERMISSIONS.CHECK_OUT_ITEMS),
        canReturnGear: hasPermission(role, PERMISSIONS.CHECK_IN_ITEMS),
        canUnlockAny: hasPermission(role, PERMISSIONS.MANAGE_USER_ROLES) ||
                      hasPermission(role, PERMISSIONS.MANAGE_SUPPLY) ||
                      hasPermission(role, PERMISSIONS.CHECK_OUT_ITEMS) ||
                      hasPermission(role, PERMISSIONS.CHECK_IN_ITEMS)
    };
}

document.addEventListener('DOMContentLoaded', () => {
    setupLockGate();
    setupTabSwitcher();
    setupSearchFilter();
    setupMemberEditorModal();
    setupQuickIssueModal();
    setupDelegatedActions();

    initAuth(async (user) => {
        AppState.currentUser = user;
        setMembersEditorLocked(membersEditorLocked);
        await refreshMembersData();
    });

    window.addEventListener('user-state-changed', () => {
        setMembersEditorLocked(membersEditorLocked);
    });
});

/* --- LOCK GATE CONTROLLER --- */
function setMembersEditorLocked(locked) {
    const perms = getMemberPagePermissions();
    membersEditorLocked = perms.canUnlockAny ? locked : true;

    const lockBanner = document.getElementById('btn-unlock-members-editor')?.closest('.notice-amber');
    if (lockBanner) {
        lockBanner.classList.toggle('is-hidden', !perms.canUnlockAny);
    }

    const badge = document.getElementById('members-lock-badge');
    const desc = document.getElementById('members-lock-desc');
    const btnUnlock = document.getElementById('btn-unlock-members-editor');
    const btnLock = document.getElementById('btn-lock-members-editor');
    const btnAddMember = document.getElementById('btn-add-member');

    if (badge) {
        badge.className = membersEditorLocked ? 'badge badge--low' : 'badge badge--in';
        badge.innerHTML = membersEditorLocked
            ? `<i class="fa-solid fa-lock"></i> Directory Locked`
            : `<i class="fa-solid fa-lock-open"></i> Directory Unlocked`;
    }

    if (desc) {
        desc.textContent = membersEditorLocked
            ? 'Editing member profiles, roles, and issued gear is locked to prevent accidental changes.'
            : 'Edit mode active: Permitted actions are unlocked for your role.';
    }

    btnUnlock?.classList.toggle('is-hidden', !membersEditorLocked);
    btnLock?.classList.toggle('is-hidden', membersEditorLocked);
    if (btnAddMember) {
        btnAddMember.disabled = membersEditorLocked || !perms.canManageMembers;
    }

    renderMembersGrid();
    renderUserRolesTable();
}

function setupLockGate() {
    document.getElementById('btn-unlock-members-editor')?.addEventListener('click', () => {
        const perms = getMemberPagePermissions();
        if (!perms.canUnlockAny) return;
        setMembersEditorLocked(false);
        showToast('Members directory unlocked.');
    });

    document.getElementById('btn-lock-members-editor')?.addEventListener('click', () => {
        setMembersEditorLocked(true);
        showToast('Members directory locked.');
    });
}

/* --- DATA REFRESH --- */
async function refreshMembersData(forceUsers = false) {
    try {
        const [supply, issuedItems, pendingRequests, users] = await Promise.all([
            getSupplyItems().catch(() => []),
            getAllIssuedEquipment().catch(() => []),
            getAllPendingRequests().catch(() => []),
            getAllUsers(forceUsers).catch(() => [])
        ]);

        AppState.supply = supply || [];
        AppState.issuedItems = issuedItems || [];
        AppState.pendingRequests = pendingRequests || [];
        AppState.membersList = users || [];

        updateMembersDashboardStats();
        renderMembersGrid();
        renderUserRolesTable();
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

function setupSearchFilter() {
    document.getElementById('members-search-input')?.addEventListener('input', () => {
        renderMembersGrid();
        renderUserRolesTable();
    });
}

function getFilteredMembers() {
    const queryText = (document.getElementById('members-search-input')?.value || '').toLowerCase().trim();
    const members = AppState.membersList || [];
    if (!queryText) return members;

    return members.filter(m =>
        (m.fullName || '').toLowerCase().includes(queryText) ||
        (m.email || '').toLowerCase().includes(queryText) ||
        (m.phone || '').toLowerCase().includes(queryText) ||
        (m.role || '').toLowerCase().includes(queryText)
    );
}

/* --- RENDER MEMBER ROSTER CARDS --- */
export function renderMembersGrid() {
    const container = document.getElementById('members-grid');
    if (!container) return;

    const members = getFilteredMembers();
    const perms = getMemberPagePermissions();
    const canEditMembers = !membersEditorLocked && perms.canManageMembers;
    const canIssue = !membersEditorLocked && perms.canIssueGear;
    const canReturn = !membersEditorLocked && perms.canReturnGear;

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
        const docId = member.id || member.uid;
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
                <div style="display:flex; align-items:center; gap:0.4rem;">
                    <span class="font-mono">$${(parseFloat(item.price) || 0).toFixed(2)}</span>
                    ${canReturn ? `
                        <button type="button" data-action="quick-return-item" data-issue-id="${item.id}" data-supply-id="${item.supplyItemId || ''}" data-size="${item.size || 'OS'}" data-title="${(item.title || '').replace(/"/g, '&quot;')}" class="btn btn--neu" style="padding:0.15rem 0.4rem; font-size:0.6875rem;" title="Check in item">
                            <i class="fa-solid fa-rotate-left"></i>
                        </button>
                    ` : ''}
                </div>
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
                    <div class="member-card__header" style="justify-content:space-between;">
                        <div style="display:flex; align-items:center; gap:0.65rem;">
                            <div class="member-card__avatar">${(memberName || 'M').charAt(0).toUpperCase()}</div>
                            <div>
                                <h3 class="member-card__name">${memberName || 'Unnamed Member'}</h3>
                                <span class="badge badge--in" style="text-transform:capitalize;">${(member.role || 'member').replace(/_/g, ' ')}</span>
                            </div>
                        </div>

                        ${(canIssue || canEditMembers) ? `
                            <div style="display:flex; gap:0.35rem;">
                                ${canIssue ? `
                                    <button type="button" data-action="open-member-issue" data-member-id="${docId}" class="btn btn--indigo" title="Issue gear to member">
                                        <i class="fa-solid fa-hand-holding-hand"></i>
                                    </button>
                                ` : ''}
                                ${canEditMembers ? `
                                    <button type="button" data-action="edit-member" data-member-id="${docId}" class="btn btn--neu" title="Edit member">
                                        <i class="fa-solid fa-pen-to-square"></i>
                                    </button>
                                ` : ''}
                            </div>
                        ` : ''}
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

/* --- RENDER ROLES & ACCESS TABLE --- */
function renderUserRolesTable() {
    const container = document.getElementById('user-roles-list');
    if (!container) return;

    const users = getFilteredMembers();
    const perms = getMemberPagePermissions();

    if (!users || users.length === 0) {
        container.innerHTML = `<tr><td colspan="6" class="table-empty-cell">No users found.</td></tr>`;
        return;
    }

    const disableRoleSelect = (membersEditorLocked || !perms.canManageRoles) ? 'disabled' : '';
    const disableEditBtn = (membersEditorLocked || !perms.canManageMembers) ? 'disabled' : '';

    container.innerHTML = users.map(user => {
        const currentRole = user.role || ROLES.MEMBER;
        const docId = user.id || user.uid;

        const roleOptionsHtml = ROLE_OPTIONS.map(opt => `
            <option value="${opt.value}" ${currentRole === opt.value ? 'selected' : ''}>${opt.label}</option>
        `).join('');

        return `
            <tr>
                <td><strong>${user.fullName || 'N/A'}</strong></td>
                <td>${user.email || 'N/A'}</td>
                <td>${user.phone || 'N/A'}</td>
                <td>
                    <select data-action="update-user-role" data-uid="${docId}" ${disableRoleSelect} class="form-select" style="width:auto; min-width:11rem;">
                        ${roleOptionsHtml}
                    </select>
                </td>
                <td style="color:var(--text-subtle); font-size:0.6875rem;">${user.uid ? 'Synced with Auth' : 'Directory Only'}</td>
                <td style="text-align:right;">
                    <button type="button" data-action="edit-member" data-member-id="${docId}" ${disableEditBtn} class="btn btn--neu" title="Edit member">
                        <i class="fa-solid fa-pen-to-square"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

/* --- DELEGATED ACTIONS (ROLES, EDIT, ISSUE, RETURN) --- */
function setupDelegatedActions() {
    document.getElementById('user-roles-list')?.addEventListener('change', async (e) => {
        const selectEl = e.target.closest('[data-action="update-user-role"]');
        const perms = getMemberPagePermissions();
        if (!selectEl || membersEditorLocked || !perms.canManageRoles) return;

        const uid = selectEl.dataset.uid;
        const newRole = selectEl.value;
        try {
            await updateUserRoleInDB(uid, newRole);
            const member = (AppState.membersList || []).find(m => (m.id || m.uid) === uid);
            if (member) member.role = newRole;
            renderMembersGrid();
            showToast("User role updated successfully!");
        } catch (err) {
            if (window.showAlert) window.showAlert("Failed to update role", err.message, "error");
        }
    });

    document.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('[data-action="edit-member"]');
        const issueBtn = e.target.closest('[data-action="open-member-issue"]');
        const returnBtn = e.target.closest('[data-action="quick-return-item"]');
        const perms = getMemberPagePermissions();

        if (editBtn) {
            if (membersEditorLocked || !perms.canManageMembers) return;
            openMemberEditorModal(editBtn.dataset.memberId);
        } else if (issueBtn) {
            if (membersEditorLocked || !perms.canIssueGear) return;
            openQuickIssueModal(issueBtn.dataset.memberId);
        } else if (returnBtn) {
            if (membersEditorLocked || !perms.canReturnGear) return;
            const { issueId, supplyId, size, title } = returnBtn.dataset;
            if (!confirm(`Check in "${title}" (${size}) back into supply stock?`)) return;

            try {
                await checkinSupplyItem(issueId, supplyId, size, 1);
                await refreshMembersData(false);
                showToast(`Checked in "${title}"!`);
            } catch (err) {
                if (window.showAlert) window.showAlert("Check-In Failed", err.message, "error");
            }
        }
    });
}

/* --- ADD / EDIT / DELETE MEMBER MODAL --- */
function openMemberEditorModal(memberDocId = null) {
    const perms = getMemberPagePermissions();
    if (membersEditorLocked || !perms.canManageMembers) return;

    const modal = document.getElementById('member-editor-modal');
    const roleSelect = document.getElementById('member-role');
    const deleteBtn = document.getElementById('btn-delete-member-modal');
    if (!modal || !roleSelect) return;

    roleSelect.innerHTML = ROLE_OPTIONS.map(o => `<option value="${o.value}">${o.label}</option>`).join('');
    roleSelect.disabled = !perms.canManageRoles;

    const member = memberDocId
        ? (AppState.membersList || []).find(m => (m.id || m.uid) === memberDocId)
        : null;

    if (member) {
        document.getElementById('member-editor-title').textContent = 'Edit Member';
        document.getElementById('edit-member-doc-id').value = member.id || member.uid;
        document.getElementById('member-full-name').value = member.fullName || '';
        document.getElementById('member-email').value = member.email || '';
        document.getElementById('member-phone').value = member.phone || '';
        roleSelect.value = member.role || ROLES.MEMBER;
        deleteBtn?.classList.remove('is-hidden');
    } else {
        document.getElementById('member-editor-title').textContent = 'Add Member to Directory';
        document.getElementById('edit-member-doc-id').value = '';
        document.getElementById('member-editor-form').reset();
        roleSelect.value = ROLES.MEMBER;
        deleteBtn?.classList.add('is-hidden');
    }

    modal.classList.remove('is-hidden');
}

function setupMemberEditorModal() {
    const modal = document.getElementById('member-editor-modal');
    const form = document.getElementById('member-editor-form');
    const close = () => modal?.classList.add('is-hidden');

    document.getElementById('btn-add-member')?.addEventListener('click', () => {
        openMemberEditorModal(null);
    });
    document.getElementById('btn-close-member-editor')?.addEventListener('click', close);
    document.getElementById('btn-cancel-member-editor')?.addEventListener('click', close);
    modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });

    document.getElementById('btn-delete-member-modal')?.addEventListener('click', async () => {
        const perms = getMemberPagePermissions();
        const docId = document.getElementById('edit-member-doc-id').value;
        const name = document.getElementById('member-full-name').value || 'this member';
        if (!docId || membersEditorLocked || !perms.canManageMembers) return;

        if (!confirm(`Delete "${name}" from the directory? This cannot be undone.`)) return;

        try {
            await deleteDirectoryMember(docId);
            await refreshMembersData(true);
            close();
            showToast(`Removed ${name} from directory.`);
        } catch (err) {
            if (window.showAlert) window.showAlert("Delete Failed", err.message, "error");
        }
    });

    form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const perms = getMemberPagePermissions();
        if (membersEditorLocked || !perms.canManageMembers) return;

        const docId = document.getElementById('edit-member-doc-id').value;
        const fullName = document.getElementById('member-full-name').value.trim();
        const email = document.getElementById('member-email').value.trim();
        const phone = document.getElementById('member-phone').value.trim();
        const roleSelect = document.getElementById('member-role');
        const submitBtn = document.getElementById('btn-submit-member-editor');

        if (!fullName || !email) return;

        try {
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.textContent = 'Saving...';
            }

            if (docId) {
                const updates = { fullName, email, phone };
                if (perms.canManageRoles) updates.role = roleSelect.value;
                await updateUserProfileInDB(docId, updates);
                showToast(`Updated ${fullName}!`);
            } else {
                const role = perms.canManageRoles ? roleSelect.value : ROLES.MEMBER;
                await createDirectoryMember({ fullName, email, phone, role });
                showToast(`Added ${fullName} to directory!`);
            }

            await refreshMembersData(true);
            close();
        } catch (err) {
            if (window.showAlert) window.showAlert("Save Failed", err.message, "error");
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Save Member';
            }
        }
    });
}

/* --- QUICK ISSUE GEAR TO MEMBER MODAL --- */
function openQuickIssueModal(memberDocId) {
    const perms = getMemberPagePermissions();
    if (membersEditorLocked || !perms.canIssueGear) return;

    const modal = document.getElementById('member-issue-modal');
    const itemSelect = document.getElementById('issue-supply-item-select');
    const sizeSelect = document.getElementById('issue-supply-size-select');
    const member = (AppState.membersList || []).find(m => (m.id || m.uid) === memberDocId);

    if (!modal || !member || !itemSelect || !sizeSelect) return;

    document.getElementById('issue-target-member-id').value = memberDocId;
    document.getElementById('issue-target-member-display').textContent = `${member.fullName} (${member.email || 'No email'})`;

    const availableItems = (AppState.supply || []).filter(item => {
        const qty = item.totalQuantity !== undefined ? item.totalQuantity : getTotalQuantity(item.stock || {});
        return qty > 0 && item.status !== 'VANGUARD';
    });

    if (availableItems.length === 0) {
        itemSelect.innerHTML = `<option value="">No items currently in stock</option>`;
        sizeSelect.innerHTML = `<option value="">--</option>`;
    } else {
        itemSelect.innerHTML = availableItems.map(item =>
            `<option value="${item.id}">[${item.locationCode || 'N/A'}] ${item.title}</option>`
        ).join('');
        populateQuickIssueSizes(availableItems[0].id);
    }

    modal.classList.remove('is-hidden');
}

function populateQuickIssueSizes(itemId) {
    const sizeSelect = document.getElementById('issue-supply-size-select');
    const item = (AppState.supply || []).find(i => i.id === itemId);
    if (!sizeSelect || !item) return;

    const stockMap = item.stock || { "OS": 0 };
    sizeSelect.innerHTML = Object.entries(stockMap)
        .map(([sz, qty]) => `<option value="${sz}" ${qty <= 0 ? 'disabled' : ''}>${sz === 'OS' ? 'One Size' : sz} (${qty} available)</option>`)
        .join('');
}

function setupQuickIssueModal() {
    const modal = document.getElementById('member-issue-modal');
    const close = () => modal?.classList.add('is-hidden');

    document.getElementById('btn-close-member-issue')?.addEventListener('click', close);
    document.getElementById('btn-cancel-member-issue')?.addEventListener('click', close);
    modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });

    document.getElementById('issue-supply-item-select')?.addEventListener('change', (e) => {
        populateQuickIssueSizes(e.target.value);
    });

    document.getElementById('member-issue-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const perms = getMemberPagePermissions();
        if (membersEditorLocked || !perms.canIssueGear) return;

        const memberDocId = document.getElementById('issue-target-member-id').value;
        const itemId = document.getElementById('issue-supply-item-select').value;
        const size = document.getElementById('issue-supply-size-select').value;
        const submitBtn = document.getElementById('btn-submit-member-issue');

        const member = (AppState.membersList || []).find(m => (m.id || m.uid) === memberDocId);
        if (!member || !itemId || !size) return;

        try {
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.textContent = 'Issuing...';
            }

            await issueSupplyItemToMember(itemId, {
                uid: member.uid || null,
                fullName: member.fullName,
                email: member.email
            }, size);

            await refreshMembersData(false);
            close();
            showToast(`Issued item to ${member.fullName}!`);
        } catch (err) {
            if (window.showAlert) window.showAlert("Issue Failed", err.message, "error");
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = `<i class="fa-solid fa-check"></i> Issue Item`;
            }
        }
    });
}