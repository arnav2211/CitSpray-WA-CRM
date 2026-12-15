// Stop the browser's password manager from treating CRM forms as a login.
// Any page with a password box (API keys on Settings > Lead sources, SMTP password,
// new-user password ...) made Chrome fill the saved CRM username ("admin") into the
// text box just before it - e.g. the Settings "Find a setting..." search box.
// "new-password" tells the browser this is not a sign-in, so it fills nothing;
// search boxes are also marked as not-a-username. Runs for every page, also future ones.
function fix(el) {
  if (!(el instanceof HTMLInputElement)) return;
  const t = (el.getAttribute("type") || "text").toLowerCase();
  if (t === "password" || el.dataset.secret === "1") {
    el.dataset.secret = "1";            // stays marked when a "show" eye turns it into text
    if (el.getAttribute("autocomplete") !== "new-password") el.setAttribute("autocomplete", "new-password");
  } else if (t === "search" || /^(search|find)\b/i.test(el.getAttribute("placeholder") || "")) {
    if (el.getAttribute("autocomplete") !== "off") el.setAttribute("autocomplete", "off");
    el.setAttribute("data-lpignore", "true");   // LastPass / other managers
    el.setAttribute("data-1p-ignore", "true");  // 1Password
  }
}

export function installNoAutofill() {
  if (typeof window === "undefined" || window.__noAutofill) return;
  window.__noAutofill = true;
  const scan = (root) => {
    if (root.nodeType !== 1) return;
    if (root.tagName === "INPUT") fix(root);
    root.querySelectorAll?.("input").forEach(fix);
  };
  scan(document.body);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "attributes") fix(m.target);
      else m.addedNodes.forEach(scan);
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["type", "placeholder"] });
}
