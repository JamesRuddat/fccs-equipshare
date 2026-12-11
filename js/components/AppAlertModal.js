// /js/components/AppAlertModal.js - Global Custom Alert Component (Pure CSS)
class AppAlertModal extends HTMLElement {
    connectedCallback() {
        this.innerHTML = `
            <div id="global-alert-backdrop" class="modal-backdrop is-hidden no-print">
                <div id="global-alert-card" class="alert-dialog">
                    <div id="global-alert-icon-container" class="alert-dialog__icon alert-dialog__icon--warning">
                        <i id="global-alert-icon" class="fa-solid fa-triangle-exclamation"></i>
                    </div>

                    <div class="alert-dialog__body">
                        <h3 id="global-alert-title" class="alert-dialog__title">Notification</h3>
                        <p id="global-alert-message" class="alert-dialog__message">Alert message content.</p>
                    </div>

                    <button type="button" id="global-alert-btn-close" class="btn btn--primary btn--block">
                        OK
                    </button>
                </div>
            </div>
        `;

        const backdrop = this.querySelector('#global-alert-backdrop');
        const closeBtn = this.querySelector('#global-alert-btn-close');

        closeBtn?.addEventListener('click', () => this.hide());

        backdrop?.addEventListener('click', (e) => {
            if (e.target === backdrop) this.hide();
        });
    }

    show(title, message, type = 'warning') {
        const backdrop = this.querySelector('#global-alert-backdrop');
        const titleEl = this.querySelector('#global-alert-title');
        const msgEl = this.querySelector('#global-alert-message');
        const iconContainer = this.querySelector('#global-alert-icon-container');
        const iconEl = this.querySelector('#global-alert-icon');

        if (!backdrop || !titleEl || !msgEl) return;

        titleEl.textContent = title || 'Notice';
        msgEl.textContent = message || '';

        iconContainer.className = 'alert-dialog__icon';

        if (type === 'error') {
            iconContainer.classList.add('alert-dialog__icon--error');
            iconEl.className = 'fa-solid fa-circle-xmark';
        } else if (type === 'success') {
            iconContainer.classList.add('alert-dialog__icon--success');
            iconEl.className = 'fa-solid fa-circle-check';
        } else if (type === 'info') {
            iconContainer.classList.add('alert-dialog__icon--info');
            iconEl.className = 'fa-solid fa-circle-info';
        } else {
            iconContainer.classList.add('alert-dialog__icon--warning');
            iconEl.className = 'fa-solid fa-triangle-exclamation';
        }

        backdrop.classList.remove('is-hidden');
    }

    hide() {
        this.querySelector('#global-alert-backdrop')?.classList.add('is-hidden');
    }
}

customElements.define('app-alert-modal', AppAlertModal);

window.showAlert = function(title, message, type = 'warning') {
    let alertModal = document.querySelector('app-alert-modal');

    if (!alertModal) {
        alertModal = document.createElement('app-alert-modal');
        document.body.appendChild(alertModal);
    }

    alertModal.show(title, message, type);
};

export { AppAlertModal };