// /js/components/AppFooter.js - Global Footer & Donation Banner Component (Pure CSS)
class AppFooter extends HTMLElement {
    connectedCallback() {
        this.innerHTML = `
            <!-- Global Donation & Booster Club Banner -->
            <section class="donation-banner no-print">
                <div class="donation-banner__inner">
                    <div class="donation-banner__content">
                        <div class="donation-banner__pill">
                            <i class="fa-solid fa-heart"></i> Supporting Our Squadron
                        </div>

                        <h2 class="donation-banner__title">
                            Help Keep Squadron Equipment Free for Every Cadet
                        </h2>

                        <p class="donation-banner__text">
                            The <strong>Friends of the Fox Cities Composite Squadron (WI-055)</strong> is our 501(c)(3) non-profit organization dedicated to funding uniform items, flight gear, field equipment, and training supplies. Through community donations, we acquire and maintain inventory so cadets can get uniforms at <strong class="donation-banner__highlight">$0 cost</strong>.
                        </p>

                        <div class="donation-banner__perks">
                            <span><i class="fa-solid fa-box-open"></i> Direct Supply Funding</span>
                            <span><i class="fa-solid fa-check"></i> Zero Platform Fees via Zeffy</span>
                        </div>
                    </div>

                    <div class="donation-banner__cta">
                        <a href="https://www.zeffy.com/en-US/ticketing/friends-of-the-fox-cities-composite-squadron-wi-055s-memberships"
                           target="_blank"
                           rel="noopener noreferrer"
                           class="btn btn--lime">
                            <i class="fa-solid fa-hand-holding-heart"></i>
                            <span>Support WI-055 Supply Fund</span>
                            <i class="fa-solid fa-arrow-up-right-from-square"></i>
                        </a>
                        <span class="donation-banner__note">100% of donations help fund us</span>
                    </div>
                </div>
            </section>

            <!-- Site Copyright Footer -->
            <footer class="site-footer no-print">
                <div class="site-footer__inner">
                    <p>&copy; ${new Date().getFullYear()} EquipShare - Squadron Supply &amp; Logistics Management System.</p>
                    <p class="site-footer__sub">Made by members for members at the Fox Cities Composite Squadron</p>
                </div>
            </footer>
        `;
    }
}

customElements.define('app-footer', AppFooter);

export { AppFooter };