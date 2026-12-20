// Chrome serializes this function into the active tab's isolated world.
function execute({ action, text, token }) {
  try {
    if (!document.hasFocus()) throw Error("Focus Chrome first");
    const help = globalThis.dexterHelp;
    if (action === "closeHelp") {
      help?.dialog.close();
      return;
    }
    if (help?.dialog.open) {
      if (action === "up" || action === "down")
        help.body.scrollBy({
          top: (action === "up" ? -1 : 1) * help.body.clientHeight * 0.8,
        });
      else if (action === "help") help.body.scrollTop = 0;
      else
        throw Error("Say Close help before dictating or using page controls");
      return;
    }
    if (action === "help") {
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "closed" });
      function add(parent, tag, value) {
        const el = document.createElement(tag);
        if (value) el.textContent = value;
        parent.append(el);
        return el;
      }
      add(
        root,
        "style",
        `
        :host { all:initial; }
        dialog { color-scheme:light; color:#182539; background:#f6f8fb;
          padding:0; border:0; border-radius:18px; width:min(940px,94vw);
          max-height:90vh; box-shadow:0 24px 80px #07172d40;
          font: 17px/1.45 system-ui,sans-serif; text-align:left; }
        dialog[open] {display:flex;flex-direction:column}
        dialog::backdrop {background:#071326a6}
        header,footer {display:flex;align-items:center;gap:14px;padding:16px 22px}
        header {background:#112739;color:white}
        h1 {font-size:22px;margin:0;flex:1}
        button {font:inherit;background:#294556;color:white;padding:6px 14px;
          border:1px solid #7294a5;border-radius:9px;cursor:pointer}
        button:focus-visible {outline:3px solid #80e5cb}
        main {overflow:auto;overscroll-behavior:contain;padding:16px;
          display:grid;gap:12px;grid-template-columns:repeat(2,minmax(0,1fr))}
        section {background:white;border:1px solid #dde5ed;padding:14px 18px;
          border-radius:12px;overflow-wrap:anywhere}
        h2 {margin:0 0 8px;color:#076955;font-size:16px}
        p {margin:5px 0} strong {font-weight:650}
        span {color:#465872;font-size:16px}
        footer {border-top:1px solid #dde5ed;font-size:16px;flex-wrap:wrap}
        @media(max-width:700px){main {grid-template-columns:1fr}}
      `,
      );
      const dialog = add(root, "dialog");
      dialog.setAttribute("aria-label", "Dexter voice commands");
      const header = add(dialog, "header");
      add(header, "h1", "Dexter voice commands");
      const close = add(header, "button", "Close help  ×");
      close.onclick = () => dialog.close();
      const body = add(dialog, "main");
      body.tabIndex = 0;
      for (const [title, rows] of Object.entries(JSON.parse(text))) {
        const card = add(body, "section");
        add(card, "h2", title);
        for (const [first, ...aliases] of rows) {
          const line = add(card, "p");
          add(line, "strong", first);
          if (aliases.length)
            add(line, "span", "  ·  " + aliases.join("  ·  "));
        }
      }
      add(
        dialog,
        "footer",
        "Say “scroll down” or “scroll up” to browse. Say “close help” to resume dictation.",
      );
      dialog.onclose = () => {
        host.remove();
        if (globalThis.dexterHelp?.dialog === dialog)
          delete globalThis.dexterHelp;
      };
      document.body.append(host);
      globalThis.dexterHelp = { dialog, body };
      dialog.showModal();
      return;
    }
    const t3 =
      location.origin === "http://127.0.0.1:3773" &&
      document.title.includes("T3 Code");
    const form = document.querySelector("[data-chat-composer-form]");
    const editor = form?.querySelector('[contenteditable="true"], textarea');
    const read = () => (editor.value ?? editor.innerText).trim();
    const previous = globalThis.dexterDraft;
    const ownsDraft = () =>
      previous &&
      previous.url === location.href &&
      previous.editor === editor &&
      previous.text === read();
    const press = (key, code, modifiers = {}) => {
      for (const type of ["keydown", "keyup"]) {
        (document.activeElement || document.body).dispatchEvent(
          new KeyboardEvent(type, {
            key,
            code,
            bubbles: true,
            cancelable: true,
            ...modifiers,
          }),
        );
      }
    };
    if (action === "up" || action === "down") {
      const panels = [
        ...document.querySelectorAll("main, section, div"),
      ].filter(
        (el) =>
          el.clientHeight > 120 &&
          el.scrollHeight > el.clientHeight &&
          /auto|scroll/.test(getComputedStyle(el).overflowY),
      );
      const area = (el) => el.clientWidth * el.clientHeight;
      const panel = panels.sort((a, b) => area(b) - area(a))[0] || window;
      panel.scrollBy({ top: (action === "up" ? -1 : 1) * innerHeight * 0.65 });
      return;
    }
    if (action === "hints") {
      document.activeElement?.blur();

      globalThis.dexterHints = { url: location.href, time: Date.now() };
      return "f";
    }
    if (action === "click" || action === "cancel") {
      const hints = globalThis.dexterHints;
      globalThis.dexterHints = null;
      if (hints?.url !== location.href || Date.now() - hints.time > 15000)
        throw Error("Say show links first");
      if (
        document.activeElement.matches("input,textarea,[contenteditable=true]")
      )
        throw Error("Text field active");
      return action === "cancel" ? "!" : text;
    }
    if (
      !t3 ||
      !editor ||
      !editor.checkVisibility() ||
      document.querySelector("dialog[open], [aria-modal=true]")
    )
      throw Error("Open a local T3 composer");
    if (["next", "previous", "diff"].includes(action)) {
      editor.blur();
      if (action === "diff") press("d", "KeyD", { ctrlKey: true });
      else if (action === "next")
        press("]", "BracketRight", { ctrlKey: true, shiftKey: true });
      else press("[", "BracketLeft", { ctrlKey: true, shiftKey: true });
      return;
    }
    if (action === "draft") {
      if (read() && !ownsDraft()) throw Error("Existing draft");
      editor.focus();
      if (editor.matches("textarea"))
        editor.setSelectionRange(read().length, read().length);
      else {
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      }
      const expected = [read(), text].filter(Boolean).join(" ");
      document.execCommand("insertText", false, (read() ? " " : "") + text);
      if (read() !== expected) throw Error("Check draft");
      globalThis.dexterDraft = {
        editor,
        url: location.href,
        text: expected,
        token,
      };
      return;
    }
    if (!ownsDraft()) throw Error("No matching Dexter draft");
    if (action === "discard") {
      editor.focus();
      if (document.activeElement !== editor) throw Error("Cannot select draft");
      if (editor.matches("textarea")) editor.select();
      else getSelection().selectAllChildren(editor);
      document.execCommand("delete");
    } else if (action === "send" || action === "autoSend") {
      if (action === "autoSend" && (!token || previous.token !== token))
        throw Error("Draft changed");

      const send = [...form.querySelectorAll("button")].find(
        (b) =>
          b.checkVisibility() &&
          !b.disabled &&
          b.getAttribute("aria-disabled") !== "true" &&
          b.getAttribute("aria-busy") !== "true" &&
          /^(Send|Send message|Submit message)$/i.test(
            b.getAttribute("aria-label") || b.innerText.trim(),
          ),
      );
      if (
        !send &&
        [...form.querySelectorAll("button")].some(
          (b) =>
            b.checkVisibility() &&
            /^(Queue|Steer) message$/i.test(b.getAttribute("aria-label") || ""),
        )
      )
        throw Error("Thread busy. Wait for T3 to finish, then say Send it.");
      if (!send)
        throw Error(
          "No enabled Send or Submit message button. Check whether T3 is busy.",
        );
      send.click();
    }
    globalThis.dexterDraft = null;
  } catch (error) {
    return { failure: error.message };
  }
}

let port;
let pending;
let automatic = false;
function reportFailure(error) {
  const msg = error.message || "";
  const code = msg.startsWith("Thread busy")
    ? "thread-busy"
    : /draft/i.test(msg)
      ? "draft-mismatch"
      : msg.startsWith("No enabled")
        ? "send-unavailable"
        : "composer-unavailable";
  port?.postMessage(code);
  status("?", msg);
}
function interrupt() {
  if (pending) {
    status(automatic ? "AUTO" : "ON", "Automatic send cancelled");
    port?.postMessage("send-cancelled");
  }
  pending = undefined;
}
chrome.tabs.onActivated.addListener(interrupt);
chrome.windows.onFocusChanged.addListener(interrupt);

function status(text, title) {
  chrome.action.setBadgeText({ text });
  chrome.action.setTitle({
    title: `Dexter ${chrome.runtime.getManifest().version} — ${title}`,
  });
}
async function route(message) {
  const { action } = message;
  const scheduled = pending;
  if (action === "autoSend") pending = undefined;
  else interrupt();
  if (message.automatic) automatic = message.automatic === "on";
  if (action === "speech" || action === "hold") return;
  if (action === "autoSend" && scheduled?.token !== message.token) return;
  if (action === "autoOn") return status("AUTO", "Automatic sending enabled");
  if (action === "autoOff") return status("ON", "Manual sending");
  if (action === "sleep") return status("ZZ", "Listening for wake phrase");
  status(automatic ? "AUTO" : "ON", "Dexter listening");
  if (action === "wake") return;
  const win = await chrome.windows.getLastFocused();
  if (!win.focused) throw Error("Focus Chrome first");
  const tabs = await chrome.tabs.query({ windowId: win.id });
  const index = tabs.findIndex((tab) => tab.active);
  if (index < 0) throw Error("No active tab");
  if (action === "autoSend" && scheduled?.tab !== tabs[index].id) return;
  if (action === "nextTab" || action === "prevTab") {
    const delta = action === "nextTab" ? 1 : -1;
    return chrome.tabs.update(
      tabs[(index + delta + tabs.length) % tabs.length].id,
      { active: true },
    );
  }
  if (action === "unknown") throw Error("Repeat hint using phonetic letters");
  // Chrome omits the URL when this extension lacks access to the page.
  // Keep tab navigation available, but never inject or replay a blocked prompt.
  const url = tabs[index].url;
  if (
    !url ||
    !/^https?:\/\//i.test(url) ||
    url.startsWith("https://chromewebstore.google.com/")
  ) {
    return status(
      "TAB",
      "Switch to T3 or a regular web page, then repeat your command.",
    );
  }
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tabs[index].id },
    func: execute,
    args: [message],
  });
  if (typeof result.result === "string") port.postMessage(result.result);
  if (result.result?.failure) throw Error(result.result.failure);
  if (result.error) throw Error(result.error.message);
  if (action === "send" || action === "autoSend") {
    port?.postMessage("send-clicked");
    status("SENT", "Clicked the T3 send button");
  }
  if (action === "draft" && message.token) {
    pending = { tab: tabs[index].id, token: message.token };
    status(
      "WAIT",
      "Sending after four seconds of silence. Speak to interrupt.",
    );
  }
}

chrome.action.onClicked.addListener(() => {
  if (port) {
    interrupt();
    port.disconnect();
    port = null;
    return status("", "Start Dexter");
  }
  status("...", "Starting the microphone and speech model. Wait for ZZ.");
  const connection = chrome.runtime.connectNative("org.gilesknap.dexter");
  port = connection;
  connection.onMessage.addListener((msg) => {
    if (port === connection) return route(msg).catch(reportFailure);
  });
  connection.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message;
    if (port !== connection) return;
    port = null;
    interrupt();
    status("OFF", reason || "Stopped");
  });
});
