'use strict';

// IPC delivery and executeJavaScript do not share an ordering guarantee.
// Wait for an observable DOM result rather than another renderer round trip.
async function waitForText(win, id) {
  await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const element = document.getElementById(${JSON.stringify(id)});
    if (!element) { reject(new Error('Missing fixture element')); return; }
    if (element.textContent.trim()) { resolve(); return; }
    const observer = new MutationObserver(() => {
      if (element.textContent.trim()) {
        clearTimeout(deadline);
        observer.disconnect();
        resolve();
      }
    });
    const deadline = setTimeout(() => {
      observer.disconnect();
      reject(new Error('Timed out waiting for dialog text'));
    }, 10000);
    observer.observe(element, { childList: true, characterData: true, subtree: true });
  })`);
}

module.exports = { waitForText };
