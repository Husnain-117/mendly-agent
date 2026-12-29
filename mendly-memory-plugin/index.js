import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";

const OPENCLAW_DIR = path.join(os.homedir(), ".openclaw");
const DEFAULT_WORKSPACE = path.join(OPENCLAW_DIR, "workspace");
const RULES_PATH = path.join(OPENCLAW_DIR, "mendly-whatsapp-rules.json");
const APPROVALS_PATH = path.join(OPENCLAW_DIR, "mendly-whatsapp-approvals.json");
const CONFIG_PATH = path.join(OPENCLAW_DIR, "openclaw.json");
const OPENCLAW_CMD = "E:\\openclaw-download\\openclaw.cmd";
const MAX_FACTS = 40;

const NAME_STOP_WORDS = new Set([
  "testing", "using", "running", "trying", "going", "looking", "asking",
  "new", "here", "a", "an", "the", "not", "okey", "okay", "ok", "sorry",
  "ready", "back", "fine", "good", "great", "done", "working", "building",
  "making", "sending", "checking", "getting", "having", "doing", "able",
  "unable", "sure", "happy", "glad", "your", "my", "this", "that", "on",
]);

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\D+/g, "");
  return digits;
}

function formatPhoneE164(raw) {
  const digits = normalizePhone(raw);
  return digits ? `+${digits}` : "";
}

function loadRules() {
  const data = readJson(RULES_PATH, null);
  if (data && Array.isArray(data.contacts)) return data;
  // Seed from openclaw.json allowFrom if present
  const cfg = readJson(CONFIG_PATH, {});
  const allowFrom = cfg?.channels?.whatsapp?.allowFrom || [];
  const seen = new Set();
  const contacts = [];
  for (const num of allowFrom) {
    const digits = normalizePhone(num);
    if (!digits || seen.has(digits)) continue;
    seen.add(digits);
    contacts.push({
      id: digits,
      phone: `+${digits}`,
      label: digits === "923360986867" ? "Owner (Default)" : "",
      mode: "direct",
      createdAt: new Date().toISOString(),
    });
  }
  const initial = { contacts };
  writeJson(RULES_PATH, initial);
  return initial;
}

function syncAllowFromConfig(contacts) {
  try {
    const cfg = readJson(CONFIG_PATH, null);
    if (!cfg || !cfg.channels || !cfg.channels.whatsapp) return;
    const nextAllow = new Set(["923360986867"]);
    for (const c of contacts) {
      const d = normalizePhone(c.phone);
      if (d) {
        nextAllow.add(d);
        nextAllow.add(`+${d}`);
      }
    }
    cfg.channels.whatsapp.dmPolicy = "allowlist";
    cfg.channels.whatsapp.allowFrom = Array.from(nextAllow);
    writeJson(CONFIG_PATH, cfg);
  } catch {
    // ignore config sync errors
  }
}

function loadApprovals() {
  const data = readJson(APPROVALS_PATH, null);
  if (data && Array.isArray(data.items)) return data;
  return { items: [] };
}

function saveApprovals(data) {
  if (data.items.length > 50) {
    data.items = data.items.slice(-50);
  }
  writeJson(APPROVALS_PATH, data);
}

function sendWhatsAppMessage(target, message) {
  return new Promise((resolve) => {
    execFile(
      "cmd.exe",
      ["/c", OPENCLAW_CMD, "message", "send", "--channel", "whatsapp", "--target", target, "--message", message],
      { timeout: 45000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, error: (stderr || stdout || err.message || "Send failed").trim() });
        } else {
          resolve({ ok: true, output: (stdout || "").trim() });
        }
      }
    );
  });
}

function readRequestBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

// ---- User Memory (USER.md) ----
function getMemoryFilePath(ctx) {
  const workspace = ctx?.workspaceDir || ctx?.workspace || DEFAULT_WORKSPACE;
  return path.join(workspace, "USER.md");
}

function loadUserMemory(filePath) {
  const state = { name: "", facts: [] };
  try {
    if (!fs.existsSync(filePath)) return state;
    const raw = fs.readFileSync(filePath, "utf8");
    const nameMatch = raw.match(/^- \*\*User Name:\*\*\s*(.+)$/m);
    if (nameMatch) {
      const val = nameMatch[1].trim();
      if (val && !val.startsWith("(not set")) state.name = val;
    }
    let inFacts = false;
    for (const line of raw.split(/\r?\n/)) {
      if (/^##\s+Remembered Facts/i.test(line)) {
        inFacts = true;
        continue;
      }
      if (/^##\s+/.test(line)) {
        inFacts = false;
        continue;
      }
      if (inFacts && line.startsWith("- ")) {
        const fact = line.slice(2).trim();
        if (fact) state.facts.push(fact);
      }
    }
  } catch {
    // ignore
  }
  return state;
}

function saveUserMemory(filePath, state) {
  const lines = [
    "# USER.md - User Profile",
    "",
    `- **User Name:** ${state.name || "(not set yet)"}`,
    "",
    "## Remembered Facts & Preferences",
  ];
  for (const fact of state.facts) {
    lines.push(`- ${fact}`);
  }
  lines.push("");
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, lines.join("\n"), "utf8");
}

function cleanValue(raw) {
  return raw
    .trim()
    .replace(/\s+(?:okey|okay|ok|please|plz|bro|thanks|thank you|remm?ember(?:\s+it|\s+this|\s+that)?)[.!?]*$/gi, "")
    .replace(/[.!?,"']+$/g, "")
    .trim();
}

function isNameFact(fact) {
  return /\b(?:my name is|my name's|remember me as|call me|i am|i'm)\b/i.test(fact);
}

function extractName(text) {
  const patterns = [
    /\b(?:remember me as|call me|my name is|my name's)\s+([A-Za-z][A-Za-z0-9._-]{1,30})/i,
    /\b(?:i am|i'm)\s+([A-Za-z][A-Za-z0-9._-]{1,25})(?=\s+(?:okey|okay|ok|remm?ember|from now on|and\b|,|\.|$))/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const candidate = cleanValue(m[1]);
      if (candidate && !NAME_STOP_WORDS.has(candidate.toLowerCase())) {
        return candidate.charAt(0).toUpperCase() + candidate.slice(1);
      }
    }
  }
  return null;
}

function extractFacts(text) {
  const facts = [];
  const patterns = [
    /\bremm?ember(?:\s+that)?\s+(.+)/i,
    /\bfrom now on[,]?\s+(.+)/i,
    /\bdon't forget(?:\s+that)?\s+(.+)/i,
    /\bdo not forget(?:\s+that)?\s+(.+)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const cleaned = cleanValue(m[1]);
      if (
        cleaned &&
        cleaned.length >= 4 &&
        cleaned.length <= 240 &&
        !isNameFact(cleaned) &&
        !/^(?:it|this|that|me as)$/i.test(cleaned)
      ) {
        facts.push(cleaned);
        break;
      }
    }
  }
  return facts;
}

export default {
  id: "mendly-memory",
  name: "Mendly Memory & WhatsApp Policy",
  description: "Cross-session user memory + WhatsApp Direct/Approval rules & sidebar API.",
  register(api) {
    // 1. Cross-session user memory
    api.on("before_prompt_build", (event, ctx) => {
      const filePath = getMemoryFilePath(ctx);
      const state = loadUserMemory(filePath);
      const msg = (event?.currentUserMessage ?? event?.prompt ?? "").trim();

      let changed = false;
      if (msg && !msg.startsWith("/")) {
        if (/\b(?:forget my name|clear my name)\b/i.test(msg)) {
          state.name = "";
          state.facts = state.facts.filter((f) => !isNameFact(f));
          changed = true;
        } else if (/\b(?:forget everything|clear all memory|reset memory)\b/i.test(msg)) {
          state.name = "";
          state.facts = [];
          changed = true;
        } else {
          const newName = extractName(msg);
          if (newName) {
            if (newName !== state.name) {
              state.name = newName;
              changed = true;
            }
            const beforeLen = state.facts.length;
            state.facts = state.facts.filter((f) => !isNameFact(f));
            if (state.facts.length !== beforeLen) changed = true;
          }
          const newFacts = extractFacts(msg);
          for (const f of newFacts) {
            const exists = state.facts.some((e) => e.toLowerCase() === f.toLowerCase());
            if (!exists) {
              state.facts.push(f);
              if (state.facts.length > MAX_FACTS) state.facts = state.facts.slice(-MAX_FACTS);
              changed = true;
            }
          }
        }
        if (changed) saveUserMemory(filePath, state);
      }

      const rules = loadRules();
      const contextLines = [
        "[Profile]",
        "Assistant Name: Mendly Personal Assistant",
        state.name
          ? `User Name: ${state.name}`
          : "User Name: Unknown (do not guess; never say the user's name is Mendly)",
      ];

      if (state.facts.length > 0) {
        contextLines.push("User Preferences & Facts:");
        for (const f of state.facts) contextLines.push(`- ${f}`);
      }

      if (rules.contacts.length > 0) {
        contextLines.push("WhatsApp Contact Rules (enforced automatically):");
        for (const c of rules.contacts) {
          contextLines.push(`- ${c.phone}${c.label ? ` (${c.label})` : ""}: ${c.mode}`);
        }
      }

      return { prependContext: contextLines.join("\n") };
    });

    // 2. Enforce WhatsApp Direct vs Approval policy before sending
    api.on("before_tool_call", (event) => {
      if (event?.toolName !== "message") return;
      const params = event?.params || {};
      const channel = String(params.channel || "").toLowerCase();
      const action = String(params.action || "send").toLowerCase();
      if (channel !== "whatsapp" || (action && action !== "send")) return;

      const targetRaw = params.target || params.to || "";
      const targetDigits = normalizePhone(targetRaw);
      const messageText = String(params.message || params.text || "").trim();
      if (!targetDigits || !messageText) return;

      const rules = loadRules();
      const contact = rules.contacts.find((c) => normalizePhone(c.phone) === targetDigits);

      // Direct mode -> send immediately
      if (contact && contact.mode === "direct") {
        return;
      }

      // Approval mode (or unknown number) -> queue for approval in Mendly Settings
      const approvals = loadApprovals();
      const existingPending = approvals.items.find(
        (item) =>
          item.status === "pending" &&
          normalizePhone(item.target) === targetDigits &&
          item.message === messageText
      );
      if (!existingPending) {
        approvals.items.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          target: `+${targetDigits}`,
          label: contact?.label || "",
          message: messageText,
          status: "pending",
          createdAt: new Date().toISOString(),
        });
        saveApprovals(approvals);
      }

      return {
        block: true,
        blockReason:
          `This WhatsApp message to +${targetDigits} requires your approval. ` +
          `It has been queued in Mendly Settings → WhatsApp Approvals. Click "Approve & Send" in the side panel to send it.`,
      };
    });

    // 3. HTTP API for Mendly Settings Side Panel
    api.registerHttpRoute({
      path: "/api/mendly",
      auth: "plugin",
      match: "prefix",
      handler: async (req, res) => {
        const url = new URL(req.url || "/api/mendly", "http://127.0.0.1");
        const pathname = url.pathname;

        // GET /api/mendly/whatsapp -> returns contacts + approvals
        if (req.method === "GET" && pathname === "/api/mendly/whatsapp") {
          const rules = loadRules();
          const approvals = loadApprovals();
          return sendJson(res, 200, {
            contacts: rules.contacts,
            approvals: approvals.items.slice().reverse(),
          });
        }

        // POST /api/mendly/whatsapp/contact -> add or update contact rule
        if (req.method === "POST" && pathname === "/api/mendly/whatsapp/contact") {
          const body = await readRequestBody(req);
          const phone = formatPhoneE164(body.phone);
          if (!phone) return sendJson(res, 400, { error: "Valid phone number is required" });
          const mode = body.mode === "approval" ? "approval" : "direct";
          const label = String(body.label || "").trim().slice(0, 60);

          const rules = loadRules();
          const digits = normalizePhone(phone);
          const existing = rules.contacts.find((c) => normalizePhone(c.phone) === digits);
          if (existing) {
            existing.mode = mode;
            if (label !== undefined) existing.label = label;
          } else {
            rules.contacts.push({
              id: digits,
              phone,
              label,
              mode,
              createdAt: new Date().toISOString(),
            });
          }
          writeJson(RULES_PATH, rules);
          syncAllowFromConfig(rules.contacts);
          return sendJson(res, 200, { ok: true, contacts: rules.contacts });
        }

        // POST /api/mendly/whatsapp/contact/delete -> remove contact
        if (req.method === "POST" && pathname === "/api/mendly/whatsapp/contact/delete") {
          const body = await readRequestBody(req);
          const digits = normalizePhone(body.phone || body.id);
          const rules = loadRules();
          rules.contacts = rules.contacts.filter((c) => normalizePhone(c.phone) !== digits);
          writeJson(RULES_PATH, rules);
          syncAllowFromConfig(rules.contacts);
          return sendJson(res, 200, { ok: true, contacts: rules.contacts });
        }

        // POST /api/mendly/whatsapp/approvals/approve -> approve & send immediately
        if (req.method === "POST" && pathname === "/api/mendly/whatsapp/approvals/approve") {
          const body = await readRequestBody(req);
          const id = String(body.id || "");
          const approvals = loadApprovals();
          const item = approvals.items.find((x) => x.id === id);
          if (!item) return sendJson(res, 404, { error: "Approval item not found" });

          const result = await sendWhatsAppMessage(item.target, item.message);
          if (!result.ok) {
            return sendJson(res, 500, { error: result.error || "Failed to send WhatsApp message" });
          }
          item.status = "sent";
          item.sentAt = new Date().toISOString();
          saveApprovals(approvals);
          return sendJson(res, 200, { ok: true, item, approvals: approvals.items.slice().reverse() });
        }

        // POST /api/mendly/whatsapp/approvals/reject -> reject pending message
        if (req.method === "POST" && pathname === "/api/mendly/whatsapp/approvals/reject") {
          const body = await readRequestBody(req);
          const id = String(body.id || "");
          const approvals = loadApprovals();
          const item = approvals.items.find((x) => x.id === id);
          if (!item) return sendJson(res, 404, { error: "Approval item not found" });
          item.status = "rejected";
          item.rejectedAt = new Date().toISOString();
          saveApprovals(approvals);
          return sendJson(res, 200, { ok: true, approvals: approvals.items.slice().reverse() });
        }

        return sendJson(res, 404, { error: "Not found" });
      },
    });
  },
};
