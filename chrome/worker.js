// Chrome serializes this function into the active tab's isolated world.
function execute({
  action,
  text,
  token,
  option,
  retryId,
  request,
  label: promptLabel,
  shortcut,
  chime,
  id,
  choices,
  choice,
  recent,
  routing,
  manual,
}) {
  try {
    globalThis.dexterTab?.cancel();
    const active = globalThis.dexterPrompt;
    if (action === "dismiss" || action === "verify") {
      if (!active || active.request !== request) return false;
      const valid = action === "verify" && active.valid();
      active.close();
      return valid && document.hasFocus() && location.href === active.url;
    }
    if (!document.hasFocus()) throw Error("Focus Chrome first");
    const notice = globalThis.dexterNotice;
    globalThis.dexterNotice = null;
    notice?.box.remove();
    if (choice && (notice?.request !== choice || notice.url !== location.href))
      throw Error("Repeat thread request");
    const help = globalThis.dexterHelp;
    const t3 =
      location.origin === "http://127.0.0.1:3773" &&
      document.title.includes("T3 Code");
    const form = document.querySelector("[data-chat-composer-form]");
    const editor = form?.querySelector('[contenteditable="true"], textarea');
    const raw = () => editor.value ?? editor.innerText;
    const read = () => raw().trim();
    const enabled = (node) =>
      node.checkVisibility() &&
      !node.disabled &&
      node.getAttribute("aria-disabled") !== "true" &&
      !node.closest("[inert],[hidden],[aria-hidden=true]");
    const panelSelectors = {
      Sidebar: 'button[data-slot="sidebar-trigger"]',
      RightPanel: "button[data-right-panel-toggle]",
      Details: 'button[aria-label="Toggle thread details panel"]',
    };
    if (routing || action === "inspect" || action === "selectThread") {
      if (
        !t3 ||
        document.querySelector("dialog[open], [aria-modal=true]") ||
        (help?.dialog.open && !routing)
      )
        throw Error("Open local T3 first");
      const prior = globalThis.dexterSnapshot;
      const entry = globalThis.navigation?.currentEntry?.key;
      if (routing && action === "draft") {
        // Draft ownership depends on the composer, never unrelated rows.
        if (
          !request ||
          prior?.request !== request ||
          prior.url !== location.href ||
          prior.entry !== entry ||
          prior.editor !== editor ||
          prior.draft !== (editor ? read() : undefined) ||
          prior.edited
        )
          throw Error("Draft changed. Repeat the full dictation.");
        globalThis.dexterSnapshot = null;
      } else {
        let nodes = [],
          rows = [],
          unavailable = false;
        try {
          nodes = [
            ...document.querySelectorAll(
              '[data-app-sidebar] [data-thread-item] [data-sidebar-row][role="button"][aria-label]',
            ),
          ].filter(enabled);
          if ((!routing && !nodes.length) || nodes.length > 100)
            throw Error("Show up to 100 sidebar threads");
          rows = nodes.map((node) => {
            const label = node.getAttribute("aria-label");
            const title = node.querySelector("span.text-start.text-sm")
              ?.firstChild?.textContent;
            if (!title || !(label === title || label.startsWith(title + ", ")))
              throw Error("Unknown T3 sidebar layout");
            const parts = label.slice(title.length + 2).split(", ");
            const status = [
              "Working",
              "Goal",
              "Setting up",
              "Approval",
              "Needs you",
              "Limited",
              "Request",
              "Input",
              "Waiting",
              "Pending",
              "Done",
              "Failed",
              "Ready",
              "Stopped",
              "Woke",
              "Unsent draft",
            ].includes(parts[0])
              ? parts.shift()
              : "";
            return {
              id: node.dataset.sidebarRow,
              title,
              project: parts.join(", "),
              status,
              age:
                node.querySelector("span.tabular-nums")?.textContent.trim() ||
                "",
              current: node.getAttribute("aria-current") === "page",
            };
          });
          if (
            JSON.stringify(rows).length > 32000 ||
            rows.some(
              (r) =>
                !r.id ||
                Object.values(r).some(
                  (v) => typeof v === "string" && v.length > 512,
                ),
            ) ||
            new Set(rows.map((r) => r.id)).size !== rows.length ||
            rows.filter((r) => r.current).length > 1
          )
            throw Error("Sidebar too large or ambiguous");
        } catch (error) {
          if (!routing || action !== "inspect") throw error;
          rows = [];
          unavailable = true;
        }
        // Only relative activity selection depends on the changing age labels.
        const includeAge =
          action === "inspect" ? recent === "yes" : prior?.includeAge;
        function pressed(selector) {
          const controls = [...document.querySelectorAll(selector)].filter(
            enabled,
          );
          const state =
            controls.length === 1 && controls[0].getAttribute("aria-pressed");
          return state === "true" ? true : state === "false" ? false : null;
        }
        const context = routing
          ? {
              app: "T3",
              sidebar: pressed(panelSelectors.Sidebar),
              rightPanel: pressed(panelSelectors.RightPanel),
              details: pressed(panelSelectors.Details),
              help: !!help?.dialog.open,
              draft: !!(editor && read()),
            }
          : undefined;
        const snapshot = JSON.stringify([
          location.href,
          context,
          globalThis.navigation?.currentEntry?.key,
          rows.map(({ age, status, ...identity }) => identity),
        ]);
        const activity = JSON.stringify([
          rows.map(({ age, status }) => (includeAge ? [age, status] : status)),
        ]);
        if (action === "inspect") {
          const snapshotState = {
            entry,
            snapshot,
            activity,
            editor,
            draft: routing && editor ? read() : undefined,
            request,
            includeAge,
            url: location.href,
          };
          globalThis.dexterSnapshot = snapshotState;
          if (routing && editor) {
            globalThis.dexterEditGuard?.abort();
            const guard = new AbortController();
            globalThis.dexterEditGuard = guard;
            editor.addEventListener(
              "input",
              () => {
                snapshotState.edited = true;
              },
              { once: true, signal: guard.signal },
            );
          }
          return { rows, context, unavailable };
        }

        const dependsOnActivity =
          action === "notice" || action === "selectThread";
        if (
          !request ||
          prior?.request !== request ||
          prior.snapshot !== snapshot ||
          (dependsOnActivity && prior.activity !== activity)
        )
          throw Error("Sidebar changed. Repeat command.");
        if (
          routing &&
          (prior.editor !== editor ||
            prior.draft !== (editor ? read() : undefined))
        )
          throw Error("Draft changed. Repeat command.");
        if (action !== "notice") globalThis.dexterSnapshot = null;
        if (action === "selectThread") {
          const matches = nodes.filter(
            (node) => node.dataset.sidebarRow === id,
          );
          if (matches.length !== 1) throw Error("Thread unavailable");
          releaseDraft();
          matches[0].click();
          return;
        }
      }
    }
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
    if (action === "prompt") {
      if (active) throw Error("A shortcut is already pending");
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "closed" });
      const style = document.createElement("style");
      style.textContent = `
        dialog { color-scheme:dark; color:#fafafa; background:#162030;
          border:1px solid #526077; border-radius:18px; padding:24px;
          width:min(360px,75vw); font:16px/1.5 system-ui; box-shadow:0 18px 60px #0008 }
        dialog::backdrop { background:#07112199 }
        h2 { margin:10px 0; font-size:24px }
        kbd { background:#2b394d; padding:4px 10px; border-radius:6px }
        strong { color:#ffd391; font-size:14px }
        p { margin:14px 0; color:#dee7f4 }
        button { font:inherit; font-weight:600; padding:8px 18px; border:none;
          border-radius:9px; background:#344359; color:white; cursor:pointer }
        button+button { background:#ffd391; color:#201605; margin-left:12px }
        button:focus-visible { outline:3px solid #88deff; outline-offset:3px }
      `;
      const dialog = document.createElement("dialog");
      root.append(style, dialog);
      dialog.setAttribute("aria-labelledby", "title");
      dialog.setAttribute("aria-describedby", "shortcut warning instructions");
      function add(tag, value, id) {
        const node = document.createElement(tag);
        if (id) node.id = id;
        node.textContent = value;
        dialog.append(node);
        return node;
      }
      const countdown = add("strong", "Dexter · 10 seconds left");
      countdown.setAttribute("role", "timer");
      add("h2", promptLabel + "?", "title");
      add("kbd", shortcut, "shortcut");
      add("p", "This shortcut may discard unsaved work.", "warning");
      add(
        "p",
        "Say “Confirm” or “Cancel”. Any other phrase cancels.",
        "instructions",
      );
      const cancel = add("button", "Cancel");
      const confirm = add("button", "Confirm");
      const url = location.href;
      const deadline = performance.now() + 10000;
      const valid = () =>
        dialog.open &&
        dialog.isConnected &&
        dialog.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }) &&
        document.hasFocus() &&
        location.href === url &&
        performance.now() < deadline;
      const events = new AbortController();
      function close() {
        events.abort();
        clearInterval(timer);
        if (globalThis.dexterPrompt?.request === request)
          delete globalThis.dexterPrompt;
        dialog.close();
        host.remove();
      }
      function dismiss() {
        close();
        chrome.runtime
          .sendMessage({ decision: "dismiss", request })
          .catch(() => {});
      }
      const timer = setInterval(() => {
        if (!valid()) return dismiss();
        countdown.textContent =
          "Dexter · " +
          Math.ceil((deadline - performance.now()) / 1000) +
          "s left";
      }, 200);
      const options = { signal: events.signal };
      for (const name of ["blur", "pagehide", "popstate", "hashchange"])
        window.addEventListener(name, dismiss, options);
      globalThis.navigation?.addEventListener("navigate", dismiss, options);
      dialog.addEventListener("close", dismiss, options);
      cancel.onclick = dismiss;
      confirm.onclick = (event) => {
        if (event.isTrusted && valid())
          chrome.runtime
            .sendMessage({ decision: "confirm", request })
            .catch(dismiss);
      };
      globalThis.dexterPrompt = { request, valid, close, url };
      try {
        document.body.append(host);
        dialog.showModal();
        cancel.focus();
        if (!valid()) throw Error("Shortcut dialog unavailable");
      } catch (error) {
        close();
        throw error;
      }
      if (chime === "on") {
        try {
          const audio = new AudioContext();
          const tone = audio.createOscillator();
          const gain = audio.createGain();
          gain.gain.value = 0.025;
          gain.gain.exponentialRampToValueAtTime(
            0.001,
            audio.currentTime + 0.18,
          );
          tone.connect(gain).connect(audio.destination);
          tone.start();
          tone.stop(audio.currentTime + 0.2);
          setTimeout(() => audio.close(), 400);
        } catch {
          /* Audio is optional. */
        }
      }
      return true;
    }
    const previous = globalThis.dexterDraft;
    // A keyboard edit invalidates ownership, but must not lift a hold.
    const heldBefore = () =>
      !!(manual || (previous?.manual && previous.url === location.href &&
        previous.editor === editor && editor && read()));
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
    if (action === "acceptSelection") {
      const target = document.activeElement;
      if (!t3 || !target?.checkVisibility() || target.disabled)
        throw Error("Focus the T3 palette, issue search or an issue row");
      const issues = location.pathname === "/issues";
      if (
        target.matches("input") &&
        (target.closest('[aria-label="Command palette"]') ||
          target.placeholder === "Search commands, projects, and threads..." ||
          (issues && target.placeholder === "Search issues"))
      ) {
        // T3 handles Enter on keydown. Keep it local to this input even
        // when accepting a result immediately moves focus elsewhere.
        target.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        );
        return;
      }
      if (
        issues &&
        target.matches('button[type="button"]') &&
        [...target.querySelectorAll("span")].some((span) =>
          /^#\d+$/.test(span.textContent.trim()),
        )
      ) {
        target.click();
        return;
      }
      throw Error("Tab to an issue row or focus the palette or issue search");
    }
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
    // Keep the caret in the composer so T3 can accept a completion.
    if (action === "keyChord") return text;
    // T3 portals the drawer outside the form, including while results load.
    const drawer =
      t3 &&
      editor &&
      document.querySelector('[data-composer-command-drawer="true"]');
    const choosing = drawer && drawer.checkVisibility();
    const cancelMenu = action === "cancel" && document.activeElement === editor;
    if (choosing && (option || action === "tabKey" || cancelMenu)) {
      if (
        document.activeElement !== editor ||
        !editor.checkVisibility() ||
        document.querySelector("dialog[open], [aria-modal=true]")
      )
        throw Error("Focus the T3 composer first");
      const list = editor.getAttribute("aria-controls");
      if (list && !drawer.contains(document.getElementById(list)))
        throw Error("Suggestions belong to another composer");
      if (action === "cancel") {
        press("Escape", "Escape");
        return;
      }
      const rows = [
        ...drawer.querySelectorAll("[data-composer-item-id]"),
      ].filter((row) => row.checkVisibility());
      if (!rows.length) throw Error("No composer suggestions");
      if (option === "next" || option === "previous") {
        const key = option === "next" ? "ArrowDown" : "ArrowUp";
        press(key, key);
        return;
      }
      const row = option
        ? rows[Number(option) - 1]
        : rows.find((item) => item.getAttribute("aria-selected") === "true");
      if (!row) throw Error("No matching composer suggestion");
      const before = raw();
      const url = location.href;
      const held = heldBefore();
      // Keep the hold even if capture times out, without claiming the text.
      globalThis.dexterDraft = held ? { editor, url, manual: true } : null;
      row.click();
      // T3 renders mentions asynchronously. Never adopt unrelated later edits.
      const controller = new AbortController();
      const cancel = () => controller.abort();
      globalThis.dexterTab = { cancel };
      for (const event of ["blur", "keydown", "beforeinput"])
        editor.addEventListener(event, cancel, { signal: controller.signal });
      const capture = (remaining) => {
        if (
          controller.signal.aborted ||
          !document.hasFocus() ||
          document.activeElement !== editor ||
          location.href !== url
        )
          return cancel();
        if (raw() !== before && read()) {
          globalThis.dexterDraft = { editor, url, text: read(), manual: held };
        } else if (remaining) {
          return setTimeout(() => capture(remaining - 1), 25);
        }
        cancel();
      };
      capture(20);
      return;
    }
    if (action === "enterKey") return "\r";
    if (action === "tabKey") {
      if (
        !t3 ||
        !editor ||
        document.activeElement !== editor ||
        !editor.checkVisibility() ||
        document.querySelector("dialog[open], [aria-modal=true]")
      )
        return "\t";

      // The native key arrives after this injection returns. Only adopt a
      // changed composer when T3 handled Tab and retained focus.
      const url = location.href;
      const before = read();
      const held = heldBefore();
      const controller = new AbortController();
      const { signal } = controller;
      const cancel = () => controller.abort();
      const done = new Promise((resolve) => {
        const timer = setTimeout(cancel, 1000);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve(false);
        });
        editor.addEventListener("blur", cancel, { signal });
        editor.addEventListener(
          "keydown",
          (event) => {
            if (!event.isTrusted || event.key !== "Tab" || event.repeat)
              return cancel();
            editor.addEventListener("keydown", cancel, {
              capture: true,
              signal,
            });
            // Allow a delayed render, but stop on any further keystroke.
            const capture = () => {
              if (
                signal.aborted ||
                !event.defaultPrevented ||
                !document.hasFocus() ||
                document.activeElement !== editor ||
                location.href !== url
              )
                return cancel();
              const text = read();
              if (!text || text === before) return setTimeout(capture, 25);
              globalThis.dexterDraft = { editor, url, text, manual: held, token: held ? undefined : token };
              resolve(true);
              cancel();
            };
            setTimeout(capture, 0);
          },
          { capture: true, once: true, signal },
        );
      });
      globalThis.dexterTab = { done, cancel };
      return { tab: true, manual: held };
    }
    if (action === "hints") {
      document.activeElement?.blur();

      globalThis.dexterHints = { url: location.href, time: Date.now() };
      return "f";
    }
    // Vimium gets first refusal while its hint session is live. Otherwise
    // Cancel uses the same ownership checks as an explicit discard.
    if (action === "cancel") {
      const hints = globalThis.dexterHints;
      if (hints?.url !== location.href || Date.now() - hints.time > 15000)
        action = "discard";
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
    // Resolve the focused editing surface before applying T3's composer
    // and modal checks. Never move focus to recover from a failed insertion.
    if (["draft", "send", "autoSend", "discard"].includes(action)) {
      let doc = document;
      let field = doc.activeElement;
      while (field) {
        if (field.shadowRoot?.activeElement) {
          field = field.shadowRoot.activeElement;
        } else if (field.tagName === "IFRAME") {
          doc = field.contentDocument;
          if (!doc) throw Error("Cannot dictate inside this embedded page");
          field = doc.activeElement;
        } else break;
      }
      const inComposer = t3 && editor && field === editor;
      if (
        !inComposer &&
        (field?.matches?.("input, textarea") || field?.isContentEditable)
      ) {
        if (action !== "draft") throw Error("Focus the chat composer first");
        const rich = field.isContentEditable;
        if (
          (!rich &&
            field.tagName !== "TEXTAREA" &&
            !["text", "search", "url", "tel", "email"].includes(field.type)) ||
          field.readOnly ||
          field.disabled ||
          !field.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          }) ||
          field.closest(
            ".xterm, [role=terminal], [aria-hidden=true], [aria-readonly=true], [inert]",
          )
        )
          throw Error("Focus a writable text or search field");

        let before = "";
        if (rich) {
          const selection =
            field.getRootNode().getSelection?.() ?? doc.getSelection();
          // An empty editing host can receive focus before Chrome places a caret.
          if (selection && !field.hasChildNodes()) selection.collapse(field, 0);
          if (!selection?.rangeCount)
            throw Error("Place the caret in the text field");
          const range = selection.getRangeAt(0).cloneRange();
          if (!field.contains(range.commonAncestorContainer))
            throw Error("Place the caret in the text field");
          range.collapse(true);
          range.setStart(field, 0);
          before = range.toString();
        } else if (field.selectionStart != null) {
          before = field.value.slice(0, field.selectionStart);
        }
        const addition = (/\S$/.test(before) ? " " : "") + text;
        if (!doc.execCommand("insertText", false, addition))
          throw Error("Cannot insert text in this field");
        return;
      }
    }
    if (
      action !== "feedback" &&
      (!t3 || document.querySelector("dialog[open], [aria-modal=true]"))
    )
      throw Error("Open local T3 first");
    if (action === "notice" || action === "feedback") {
      const prior = globalThis.dexterSnapshot;
      if (
        action === "notice" &&
        (!prior || prior.request !== request || prior.url !== location.href)
      )
        throw Error("Thread changed");
      globalThis.dexterSnapshot = null;
      const box = document.createElement("div");
      box.setAttribute("role", "status");
      box.style.cssText =
        "position:fixed;bottom:15%;left:15%;right:15%;z-index:2147483647;background:#132338;color:white;padding:16px;border-radius:12px;font:16px/1.5 system-ui;pointer-events:none;overflow-wrap:anywhere";
      box.textContent = text.slice(0, 1200);
      document.body.append(box);
      globalThis.dexterNotice = {
        box,
        request: choices === "yes" ? request : null,
        url: location.href,
      };
      setTimeout(() => box.remove(), 30000);
      return;
    }
    function control(selector) {
      const nodes = [...document.querySelectorAll(selector)].filter(enabled);
      if (nodes.length !== 1)
        throw Error("T3 control unavailable or ambiguous");
      return nodes[0];
    }
    const panel = /^(show|hide|toggle)(Sidebar|RightPanel|Details)$/.exec(action);
    if (panel) {
      const button = control(panelSelectors[panel[2]]);
      if (panel[1] === "toggle") {
        button.click();
        return;
      }
      const state =
        button.getAttribute("aria-pressed") ??
        button.getAttribute("aria-expanded");
      if (!["true", "false"].includes(state))
        throw Error("Unknown panel state");
      if ((panel[1] === "show") !== (state === "true")) button.click();
      return;
    }
    function releaseDraft() {
      // T3 owns the per-thread content. Only forget Dexter's send permission.
      globalThis.dexterDraft = null;
    }
    if (action === "newThread") {
      const button = control(
        '[data-app-sidebar] button[aria-label="New thread"]',
      );
      releaseDraft();
      button.click();
      return;
    }
    if (
      !t3 ||
      !editor ||
      !editor.checkVisibility() ||
      document.querySelector("dialog[open], [aria-modal=true]")
    )
      throw Error("Open a local T3 composer");
    if (["next", "previous", "diff"].includes(action)) {
      if (action !== "diff") releaseDraft();
      editor.blur();
      if (action === "diff") press("d", "KeyD", { ctrlKey: true });
      else if (action === "next")
        press("]", "BracketRight", { ctrlKey: true, shiftKey: true });
      else press("[", "BracketLeft", { ctrlKey: true, shiftKey: true });
      return;
    }
    if (action === "skill") {
      const picker = form.querySelector("[data-chat-provider-model-picker]");
      const model =
        picker?.getAttribute("aria-label") || picker?.innerText || "";
      const claude = /\bclaude|\bopus\b|\bsonnet\b|\bhaiku\b/i.test(model);
      const codex = /\bcodex|\bgpt|\bo[134]\b/i.test(model);
      if (claude === codex) throw Error("Say dollar skill or slash skill");
      text = (claude ? "/" : "$") + text;
    }
    if (["draft", "composer", "skill"].includes(action)) {
      const held = !!routing || heldBefore();
      editor.focus();
      if (document.activeElement !== editor) throw Error("Cannot focus draft");
      if (choosing) token = undefined;
      const before = raw();
      if (editor.matches("textarea"))
        editor.setSelectionRange(before.length, before.length);
      else {
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      }
      const addition = (/\S$/.test(before) ? " " : "") + text;
      const expected = (before + addition).trim();
      document.execCommand("insertText", false, addition);
      if (read() !== expected) throw Error("Check draft");
      globalThis.dexterDraft = {
        manual: held,
        editor,
        url: location.href,
        text: expected,
        token: held ? undefined : token,
      };
      if (choosing) return { choosing: true };
      return { drafted: true, manual: held };
    }
    if (!ownsDraft()) throw Error("No matching Dexter draft");
    if (
      retryId &&
      (previous.retryId !== retryId ||
        previous.entry !== globalThis.navigation?.currentEntry?.key)
    )
      throw Error("Draft changed while waiting");
    if (action === "discard") {
      editor.focus();
      if (document.activeElement !== editor) throw Error("Cannot select draft");
      if (editor.matches("textarea")) editor.select();
      else getSelection().selectAllChildren(editor);
      document.execCommand("delete");
    } else if (action === "send" || action === "autoSend") {
      if (
        action === "autoSend" &&
        (choosing || !token || previous.token !== token)
      )
        throw Error("Draft changed");

      const buttons = [...form.querySelectorAll("button")].filter((b) =>
        b.checkVisibility(),
      );
      const label = (b) => (b.getAttribute("aria-label") || b.innerText).trim();
      const busy = buttons.some((b) =>
        /^(Queue|Steer) message$/i.test(label(b)),
      );
      const send = buttons.find((b) =>
        /^(Send|Send message|Submit message)$/i.test(label(b)),
      );
      const enabled =
        send &&
        !send.disabled &&
        send.getAttribute("aria-disabled") !== "true" &&
        send.getAttribute("aria-busy") !== "true";
      if (busy || (retryId && send && !enabled)) {
        if (!retryId) {
          previous.retryId = crypto.randomUUID();
          // Even editing and then restoring identical text cancels this request.
          const invalidate = () => {
            delete previous.retryId;
          };
          editor.addEventListener("input", invalidate, { once: true });
          previous.entry = globalThis.navigation?.currentEntry?.key;
        }
        return { busy: previous.retryId };
      }
      if (!enabled) throw Error("No enabled Send or Submit message button.");
      globalThis.dexterDraft = null;
      send.click();
      return { clicked: true };
    }
    globalThis.dexterDraft = null;
  } catch (error) {
    return { failure: error.message };
  }
}

let port;
let pending;
let waiting;
let inspection;
// Keep automatic submission off until a routed utterance has landed safely.
let unresolved = false;
let generation = 0;

// A single timer in the native-connected worker. No independent page timer
// can keep submitting after the user stops Dexter or changes tabs.
function scheduleRetry(job) {
  waiting = job;
  status("BSY", "Waiting for T3 to finish. Say Wait to cancel.");
  port?.postMessage("thread-busy");
  async function check() {
    if (waiting !== job) return;
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: job.tab, documentIds: [job.documentId] },
        func: execute,
        args: [job.message],
      });
      if (waiting !== job) return;
      if (result.error || result.result?.failure)
        throw Error(result.result?.failure || result.error.message);
      if (result.result?.busy === job.message.retryId) {
        job.timer = setTimeout(check, 1000);
        return;
      }
      if (!result.result?.clicked) throw Error("Draft no longer available");
      waiting = undefined;
      sent();
    } catch (error) {
      if (waiting !== job) return;
      waiting = undefined;
      reportFailure(error);
    }
  }
  job.timer = setTimeout(check, 1000);
}

function sent() {
  port?.postMessage("send-clicked");
  status("OK", "Clicked the T3 send button");
}
let automatic = false;
function reportFailure(error) {
  const msg = error.message || "";
  const code = /draft/i.test(msg)
    ? "draft-mismatch"
    : msg.startsWith("No enabled")
      ? "send-unavailable"
      : "composer-unavailable";
  port?.postMessage(code);
  status("?", msg);
}
let promptJob;

async function inDocument(job, action) {
  const [reply] = await chrome.scripting.executeScript({
    target: { tabId: job.tab, documentIds: [job.documentId] },
    func: execute,
    args: [{ action, request: job.request }],
  });
  return reply.documentId === job.documentId && reply.result === true;
}

function finish(job, approved = false) {
  if (promptJob !== job) return;
  promptJob = undefined;
  clearTimeout(job.timer);
  if (!approved && job.documentId) inDocument(job, "dismiss").catch(() => {});
  port?.postMessage((approved ? "approve:" : "dismiss:") + job.request);
  status(
    automatic ? "AUT" : "ON",
    approved ? "Shortcut confirmed" : "Shortcut cancelled",
  );
}

async function decide(request) {
  const job = promptJob;
  if (!job || job.request !== request || job.checking) return;
  if (!job.documentId) return finish(job);
  job.checking = true;
  try {
    const win = await chrome.windows.getLastFocused();
    const [tab] = await chrome.tabs.query({ windowId: win.id, active: true });
    if (
      promptJob === job &&
      win.focused &&
      win.id === job.window &&
      tab?.id === job.tab &&
      tab.url === job.url &&
      (await inDocument(job, "verify"))
    )
      return finish(job, true);
  } catch {
    /* A missing document cancels the request. */
  }
  finish(job);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const job = promptJob;
  if (
    !job ||
    sender.tab?.id !== job.tab ||
    sender.documentId !== job.documentId ||
    sender.frameId !== 0 ||
    message?.request !== job.request
  )
    return;
  respond(true);
  if (message.decision === "confirm") void decide(job.request);
  if (message.decision === "dismiss") finish(job);
});

function clearInspection(completed = false) {
  const job = inspection;
  inspection = undefined;
  if (!job?.routing) return;
  clearTimeout(job.timer);
  if (!completed) port?.postMessage({ request: job.request, abandoned: true });
}

function limitInspection(job, ms) {
  if (job.timer) clearTimeout(job.timer);
  job.deadline = Date.now() + ms;
  job.timer = setTimeout(() => {
    if (inspection !== job) return;
    interrupt();
    status("?", "Speech request expired. Repeat the full dictation.");
  }, ms);
}

function interrupt() {
  if (promptJob) finish(promptJob);
  generation++;
  clearInspection();
  if (waiting) clearTimeout(waiting.timer);
  if (pending || waiting) {
    status(automatic ? "AUT" : "ON", "Automatic send cancelled");
    port?.postMessage("send-cancelled");
  }
  pending = undefined;
  waiting = undefined;
}
chrome.tabs.onActivated.addListener(interrupt);
chrome.tabs.onUpdated.addListener((tab, changes) => {
  if (
    (inspection?.tab === tab ||
      waiting?.tab === tab ||
      pending?.tab === tab ||
      promptJob?.tab === tab) &&
    (changes.url || changes.status === "loading")
  )
    interrupt();
});
chrome.windows.onFocusChanged.addListener(interrupt);

function status(text, title) {
  chrome.action.setBadgeText({ text: text.slice(0, 3) });
  chrome.action.setTitle({
    title: `Dexter ${chrome.runtime.getManifest().version} — ${title}`,
  });
}
async function route(message) {
  const { action } = message;
  if (action === "continuing") {
    if (
      inspection?.routing &&
      inspection.request === message.request &&
      !inspection.continuing &&
      Date.now() < inspection.deadline
    ) {
      inspection.continuing = true;
      limitInspection(inspection, 35000);
      return status("MAN", "Continuing dictation. Say Wait to cancel.");
    }
    return status(
      "?",
      "Original composer unavailable. Repeat the full dictation.",
    );
  }
  if (message.routing && action === "inspect") unresolved = true;
  if (["hold", "cancel", "discard"].includes(action)) unresolved = false;
  if (unresolved && ["draft", "tabKey"].includes(action) && !message.routing)
    message = {
      ...message,
      token: undefined,
      manual: "yes",
      fallback: "Previous speech may be missing.",
    };
  if (action === "confirm") return decide(message.request);
  if (action === "dismiss") {
    if (!message.request) interrupt();
    else if (promptJob?.request === message.request) finish(promptJob);
    return;
  }
  if (action === "autoSend" && (!pending || pending.token !== message.token))
    return;
  const reply =
    action === "notice" ||
    action === "selectThread" ||
    (message.routing && action !== "inspect");
  const source = inspection;
  if (
    reply &&
    (!source ||
      source.request !== message.request ||
      source.routing !== message.routing ||
      (source.continuing && !message.joined) ||
      !source.documentId ||
      Date.now() >= source.deadline)
  ) {
    if (message.joined)
      status("?", "Original composer unavailable. Repeat the full dictation.");
    return;
  }
  if (reply) clearInspection(true);
  const scheduled = pending;
  if (action === "autoSend") pending = undefined;
  else interrupt();
  if (message.automatic) automatic = message.automatic === "on";
  if (action === "speech" || action === "hold") return;
  if (action === "blocked") return status("BLK", "Shortcut blocked for safety");
  if (action === "autoOn") return status("AUT", "Automatic sending enabled");
  if (action === "autoOff") return status("ON", "Manual sending");
  if (action === "sleep") return status("ZZ", "Listening for wake phrase");
  status(
    automatic ? "AUT" : "ON",
    automatic
      ? "Listening with automatic sending enabled"
      : "Listening with manual sending",
  );
  if (action === "wake") return;
  if (action === "inspect" && message.routing) {
    // Own the request before awaiting focus, tab lookup or script injection.
    const job = { request: message.request, routing: message.routing };
    inspection = job;
    limitInspection(job, 6000);
    try {
      await dispatch(message, scheduled, {});
    } finally {
      if (inspection === job && !job.documentId) clearInspection();
    }
    return;
  }
  if (action !== "prompt")
    return dispatch(message, scheduled, { source: reply ? source : undefined });
  const job = { request: message.request };
  promptJob = job;
  job.timer = setTimeout(() => finish(job), 10000);
  try {
    await dispatch(message, scheduled, { job });
  } finally {
    if (!job.shown) finish(job);
  }
}

async function dispatch(message, scheduled, { job, source }) {
  const { action } = message;
  if (action === "notice") status("T3", "See the answer in T3");
  const current = generation;
  const win = await chrome.windows.getLastFocused();
  if (!win.focused) throw Error("Focus Chrome first");
  const tabs = await chrome.tabs.query({ windowId: win.id });
  if (current !== generation) return;
  const index = tabs.findIndex((tab) => tab.active);
  if (index < 0) throw Error("No active tab");
  if (source && tabs[index].id !== source.tab) return;
  if (action === "inspect" && message.routing) inspection.tab = tabs[index].id;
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
  if (job) {
    if (promptJob !== job) return;
    Object.assign(job, { tab: tabs[index].id, window: win.id, url });
  }
  const [result] = await chrome.scripting.executeScript({
    target: {
      tabId: tabs[index].id,
      ...(source ? { documentIds: [source.documentId] } : {}),
    },
    func: execute,
    args: [message],
  });
  if (current !== generation && !job) return;
  if (job) {
    if (result.result?.failure && job === promptJob)
      throw Error(result.result.failure);
    if (!result.documentId || result.result !== true) return;
    job.documentId = result.documentId;
    if (job !== promptJob) return inDocument(job, "dismiss").catch(() => {});
    port.postMessage("shown:" + job.request);
    job.shown = true;
    return status("CFM", "Say Confirm or Cancel within ten seconds");
  }
  if (action === "tabKey" && result.result?.tab) {
    port.postMessage("\t");
    if (!message.token && !result.result.manual) return;
    const [completion] = await chrome.scripting.executeScript({
      target: { tabId: tabs[index].id, documentIds: [result.documentId] },
      func: () => globalThis.dexterTab?.done,
    });
    if (current !== generation || completion?.result !== true) return;
  }
  if (typeof result.result === "string") port.postMessage(result.result);
  if (result.result?.failure) throw Error(result.result.failure);
  if (result.error) throw Error(result.error.message);
  if (action === "inspect" && result.result?.rows && result.documentId) {
    if (message.routing) {
      if (Date.now() >= inspection.deadline) return;
      inspection.documentId = result.documentId;
    } else {
      inspection = {
        request: message.request,
        tab: tabs[index].id,
        documentId: result.documentId,
        deadline: Date.now() + 6000,
      };
    }
    port.postMessage({
      request: message.request,
      document: result.documentId,
      rows: result.result.rows,
      context: result.result.context,
      unavailable: result.result.unavailable,
    });
    return;
  }
  if (action === "send" || action === "autoSend") {
    if (result.result?.busy && result.documentId) {
      scheduleRetry({
        tab: tabs[index].id,
        documentId: result.documentId,
        message: { ...message, retryId: result.result.busy },
      });
    } else if (result.result?.clicked) sent();
    else throw Error("Draft no longer available");
  }
  if (source?.routing || result.result?.manual) unresolved = false;
  if (result.result?.manual) {
    return status(
      "MAN",
      (message.fallback ? message.fallback + " " : "") +
        "Draft held for manual send. Say Send it or Discard draft.",
    );
  }
  if ((result.result?.drafted || result.result?.tab) && message.token) {
    pending = { tab: tabs[index].id, token: message.token };
    status("2s", "Sending after two seconds of silence. Speak to interrupt.");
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
