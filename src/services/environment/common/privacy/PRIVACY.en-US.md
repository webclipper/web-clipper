# Privacy Policy

We take your privacy and data ownership seriously. This Privacy Policy explains how the Web Clipper browser extension handles your configuration, clipped content, and optional anonymous usage analytics.

## Where Your Data Is Saved

- **Accounts & Preferences**: Your connected note accounts, snapshot accounts (including endpoint URLs and access tokens), and extension preferences are stored exclusively in your browser's own storage (`chrome.storage.local` / `chrome.storage.sync`) and are **never uploaded to Web Clipper developer servers**.
- **Clipped Content & Offline Snapshots**: Your clipped Markdown notes, images, and full `.mhtml` offline webpage snapshots are sent directly to the destination you configure (such as your note service, local inbox endpoint, or local Downloads folder) without passing through Web Clipper servers.

## Anonymous Usage Analytics (Opt-Out Anytime)

To understand feature adoption and improve product reliability, Web Clipper uses cookie-free anonymous analytics (Umami) to collect minimal, de-identified feature usage events.

### What We Collect

- Anonymous internal feature interactions (e.g. opening the clipper, switching between Clip Notes and Offline Snapshot tabs, save success/error outcomes, and destination service type);
- Sanitized internal extension routes (e.g. `/`, `/snapshot`, `/preference/account`, with no external URLs or query parameters);
- Basic environment metadata: extension version, UI language, and screen resolution.

### What We Never Collect

- The URLs, titles, or browsing history of the webpages you visit;
- Any clipped text, images, notes, or `.mhtml` offline snapshot contents;
- Any third-party credentials, API tokens, custom endpoint URLs, or personally identifiable information (PII);
- No cookies are set, no cross-site tracking is performed, and no data is sold or shared with advertising networks.

### How to Disable Analytics

- **In-Extension Toggle**: Open Web Clipper **Settings → Basic → Anonymous Usage Analytics** and switch it off. All analytics requests stop immediately.
- **Browser Do Not Track (DNT)**: Web Clipper also automatically respects the browser's `Do Not Track` (`DNT`) setting and stops sending events when enabled.

## Optional Browser Permissions

Web Clipper follows the principle of least privilege. Full-page MHTML capture (`pageCapture`) and host access for specific note services or local/custom endpoints are declared as optional permissions and are requested only when you explicitly enable and authorize those features.

## Changes to This Privacy Policy

Changes to this Privacy Policy take effect when published on this page. The full history of changes is maintained in the public [repository](https://github.com/webclipper/web-clipper).

If you have any questions regarding this Privacy Policy, please contact us at **admin@diamonyuan.com** or open an issue on GitHub.
