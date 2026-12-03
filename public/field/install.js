// =====================================================================
// install.js — registers the service worker; runs the install button
// =====================================================================
// Loaded by the download page (/field) and the app (/field/app).
// Registering on the download page means the app's files are already
// saved on the phone before it's even opened, so the very first launch
// works with no signal.

// scope /field covers the download page and the app, never the public site
if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/field/sw.js", { scope: "/field" });
}

const btn = document.getElementById("install");
const help = document.getElementById("install-help");

if (btn) {
    let installPrompt = null;

    // Shows a status message on the install page.
    function say(text) {
        help.textContent = text;
        help.hidden = false;
    }

    // Android/Chrome: the browser hands us its install prompt. we hold on
    // to it and show it when the button is tapped.
    addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        installPrompt = e;
    });

    addEventListener("appinstalled", () => {
        installPrompt = null;
        btn.hidden = true;
        say("Installed! Open SR&C Field from your home screen.");
    });

    btn.addEventListener("click", async () => {
        if (installPrompt) {
            installPrompt.prompt();
            await installPrompt.userChoice;
            installPrompt = null;   // each prompt can only be used once
            return;
        }

        // no prompt available: iPhone never gives one, it's already
        // installed, or the browser hasn't offered it yet
        const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
            (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        say(iOS
            ? "On iPhone: tap the Share button, then \"Add to Home Screen\"."
            : "Already installed? Open SR&C Field from your home screen. If not, open your browser menu (⋮) and choose \"Install app\".");
    });
}
