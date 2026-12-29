(() => {
  if (window.__mendlySettingsMounted) return;
  window.__mendlySettingsMounted = true;

  const API_BASE = "/api/mendly/whatsapp";
  let state = { contacts: [], approvals: [], loading: false, error: "" };
  let isOpen = false;
  let pollTimer = null;

  async function apiGet() {
    const res = await fetch(API_BASE, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function apiPost(path, body) {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function createUI() {
    // Sidebar trigger button
    const btn = document.createElement("button");
    btn.id = "mendly-settings-trigger";
    btn.type = "button";
    btn.title = "Mendly Settings";
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/>
        <circle cx="12" cy="12" r="3"/>
      </svg>
      <span>Mendly Settings</span>
      <span id="mendly-pending-badge" hidden>0</span>
    `;
    btn.addEventListener("click", () => toggleDrawer(true));
    document.body.appendChild(btn);

    // Backdrop + Drawer
    const backdrop = document.createElement("div");
    backdrop.id = "mendly-settings-backdrop";
    backdrop.hidden = true;
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) toggleDrawer(false);
    });

    backdrop.innerHTML = `
      <aside id="mendly-settings-drawer" role="dialog" aria-label="Mendly Settings">
        <header class="mendly-drawer__header">
          <div>
            <div class="mendly-drawer__brand">mendly<span class="mendly-dot">.</span> Settings</div>
            <div class="mendly-drawer__sub">Manage WhatsApp rules, approvals, and assistant preferences</div>
          </div>
          <button id="mendly-drawer-close" type="button" aria-label="Close">✕</button>
        </header>

        <div class="mendly-drawer__body">
          <div id="mendly-drawer-error" class="mendly-alert" hidden></div>

          <!-- Section 1: WhatsApp Numbers & Send Rules -->
          <section class="mendly-section">
            <div class="mendly-section__head">
              <h3>WhatsApp Numbers</h3>
              <span class="mendly-pill">Active</span>
            </div>
            <p class="mendly-section__desc">
              Choose whether Mendly can message each number <strong>Direct</strong> (immediately) or requires your <strong>Approval</strong> first.
            </p>

            <form id="mendly-add-contact-form" class="mendly-form">
              <input id="mendly-input-phone" type="text" placeholder="Phone (e.g. +923087816472)" required />
              <input id="mendly-input-label" type="text" placeholder="Name / Label (optional)" />
              <select id="mendly-input-mode">
                <option value="direct">Direct (Send immediately)</option>
                <option value="approval">Needs Approval</option>
              </select>
              <button type="submit" class="mendly-btn mendly-btn--primary">Add Number</button>
            </form>

            <div id="mendly-contacts-list" class="mendly-list"></div>
          </section>

          <!-- Section 2: Pending Approvals -->
          <section class="mendly-section">
            <div class="mendly-section__head">
              <h3>WhatsApp Approvals Queue</h3>
              <button id="mendly-refresh-btn" type="button" class="mendly-btn mendly-btn--ghost">Refresh</button>
            </div>
            <div id="mendly-approvals-list" class="mendly-list"></div>
          </section>

          <!-- Section 3: Extensible Future Settings -->
          <section class="mendly-section mendly-section--muted">
            <div class="mendly-section__head">
              <h3>More Features</h3>
              <span class="mendly-pill mendly-pill--soft">Extensible</span>
            </div>
            <p class="mendly-section__desc">
              Additional Mendly controls (Gmail, voice notes, quiet hours, and client templates) can be added here.
            </p>
          </section>
        </div>
      </aside>
    `;

    document.body.appendChild(backdrop);

    document.getElementById("mendly-drawer-close").addEventListener("click", () => toggleDrawer(false));
    document.getElementById("mendly-refresh-btn").addEventListener("click", refreshData);
    document.getElementById("mendly-add-contact-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const phone = document.getElementById("mendly-input-phone").value.trim();
      const label = document.getElementById("mendly-input-label").value.trim();
      const mode = document.getElementById("mendly-input-mode").value;
      if (!phone) return;
      try {
        setError("");
        await apiPost("/contact", { phone, label, mode });
        document.getElementById("mendly-input-phone").value = "";
        document.getElementById("mendly-input-label").value = "";
        await refreshData();
      } catch (err) {
        setError(err.message);
      }
    });
  }

  function setError(msg) {
    const el = document.getElementById("mendly-drawer-error");
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.hidden = false;
    } else {
      el.hidden = true;
      el.textContent = "";
    }
  }

  function toggleDrawer(open) {
    isOpen = open;
    const backdrop = document.getElementById("mendly-settings-backdrop");
    if (backdrop) backdrop.hidden = !open;
    if (open) {
      refreshData();
      if (!pollTimer) {
        pollTimer = setInterval(() => {
          if (isOpen) refreshData();
        }, 4000);
      }
    } else if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function render() {
    const pendingCount = state.approvals.filter((a) => a.status === "pending").length;
    const badge = document.getElementById("mendly-pending-badge");
    if (badge) {
      badge.textContent = String(pendingCount);
      badge.hidden = pendingCount === 0;
    }

    const contactsEl = document.getElementById("mendly-contacts-list");
    if (contactsEl) {
      if (state.contacts.length === 0) {
        contactsEl.innerHTML = `<div class="mendly-empty">No WhatsApp numbers added yet.</div>`;
      } else {
        contactsEl.innerHTML = state.contacts
          .map((c) => {
            const isDirect = c.mode === "direct";
            return `
              <div class="mendly-item">
                <div class="mendly-item__info">
                  <div class="mendly-item__title">${esc(c.label || c.phone)}</div>
                  ${c.label ? `<div class="mendly-item__sub">${esc(c.phone)}</div>` : ""}
                </div>
                <div class="mendly-item__actions">
                  <button type="button" class="mendly-mode-btn ${isDirect ? "is-direct" : "is-approval"}" data-action="toggle" data-phone="${esc(c.phone)}" data-mode="${isDirect ? "approval" : "direct"}" data-label="${esc(c.label || "")}">
                    ${isDirect ? "Direct" : "Needs Approval"}
                  </button>
                  <button type="button" class="mendly-btn mendly-btn--danger" data-action="delete" data-phone="${esc(c.phone)}">Remove</button>
                </div>
              </div>
            `;
          })
          .join("");

        contactsEl.querySelectorAll("button[data-action]").forEach((b) => {
          b.addEventListener("click", async () => {
            const action = b.getAttribute("data-action");
            const phone = b.getAttribute("data-phone");
            try {
              setError("");
              if (action === "toggle") {
                const mode = b.getAttribute("data-mode");
                const label = b.getAttribute("data-label");
                await apiPost("/contact", { phone, label, mode });
              } else if (action === "delete") {
                await apiPost("/contact/delete", { phone });
              }
              await refreshData();
            } catch (err) {
              setError(err.message);
            }
          });
        });
      }
    }

    const approvalsEl = document.getElementById("mendly-approvals-list");
    if (approvalsEl) {
      if (state.approvals.length === 0) {
        approvalsEl.innerHTML = `<div class="mendly-empty">No WhatsApp approval requests yet.</div>`;
      } else {
        approvalsEl.innerHTML = state.approvals
          .slice(0, 15)
          .map((a) => {
            const isPending = a.status === "pending";
            return `
              <div class="mendly-item mendly-item--stack">
                <div class="mendly-item__top">
                  <div>
                    <div class="mendly-item__title">To: ${esc(a.label ? `${a.label} (${a.target})` : a.target)}</div>
                    <div class="mendly-item__sub">${new Date(a.createdAt).toLocaleString()}</div>
                  </div>
                  <span class="mendly-status mendly-status--${esc(a.status)}">${esc(a.status)}</span>
                </div>
                <div class="mendly-item__msg">${esc(a.message)}</div>
                ${
                  isPending
                    ? `<div class="mendly-item__actions">
                        <button type="button" class="mendly-btn mendly-btn--primary" data-approval="approve" data-id="${esc(a.id)}">Approve & Send</button>
                        <button type="button" class="mendly-btn mendly-btn--danger" data-approval="reject" data-id="${esc(a.id)}">Reject</button>
                      </div>`
                    : ""
                }
              </div>
            `;
          })
          .join("");

        approvalsEl.querySelectorAll("button[data-approval]").forEach((b) => {
          b.addEventListener("click", async () => {
            const act = b.getAttribute("data-approval");
            const id = b.getAttribute("data-id");
            b.disabled = true;
            try {
              setError("");
              await apiPost(`/approvals/${act}`, { id });
              await refreshData();
            } catch (err) {
              setError(err.message);
              b.disabled = false;
            }
          });
        });
      }
    }
  }

  async function refreshData() {
    try {
      const data = await apiGet();
      state.contacts = Array.isArray(data.contacts) ? data.contacts : [];
      state.approvals = Array.isArray(data.approvals) ? data.approvals : [];
      render();
    } catch {
      // ignore background poll errors
    }
  }

  function init() {
    createUI();
    refreshData();
    setInterval(refreshData, 15000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
