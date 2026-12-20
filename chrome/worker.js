// Chrome serializes this function into the active tab's isolated world.
function execute({
  action,
  text,
  token,
  sentence,
  checked,
  option,
  filterFile,
  filterSlug,
  retryId,
  destination,
  discardId,
  request,
  label: promptLabel,
  shortcut,
  chime,
  id,
  choices,
  pickerNumber,
  options,
  choice,
  recent,
  routing,
  manual,
  fallback,
  automatic: mode,
}) {
  function feedback(message, warning = false) {
    if (!document.hasFocus() || !document.body?.append || !document.createElement) return;
    const local = location.origin === "http://127.0.0.1:3773";
    if (!local && !warning) return;
    // Never expose raw exceptions, speech or T3 context to another site.
    if (!local && action !== "warning" && action !== "unheard" &&
        !["Say show links first", "Text field active", "Open local T3 first",
          "Open a local T3 composer", "Say Close help before dictating or using page controls"].includes(message))
      message = "Dexter couldn’t do that here. Check the active tab and try again.";
    globalThis.dexterFeedback?.remove();
    const box = document.createElement("div");
    box.setAttribute("role","status");
    box.style.cssText = "position:fixed;bottom:18%;left:50%;transform:translateX(-50%);max-width:75%;padding:13px 20px;border-radius:14px;box-shadow:0 6px 24px #0003;color:white;font:16px/1.5 system-ui;z-index:2147483647;pointer-events:none;background:"+(warning?"#703224":"#123c49");
    box.textContent = message;
    const help = globalThis.dexterHelp?.dialog;
    (help?.open && help.append ? help : document.body).append(box);
    globalThis.dexterFeedback=box;
    setTimeout(()=>box.remove(),warning?5500:3000);
  }
  try {
    // Displaying a warning must never disturb a draft, picker or confirmation.
    if (action === "warning") {
      feedback(text, true);
      return;
    }
    if (action === "unheard") {
      feedback("I didn’t catch that. Please repeat.",true);
      return;
    }
    globalThis.dexterTab?.cancel();
    const active = globalThis.dexterPrompt;
    if (action === "cancel" && active) {
      active.close();
      return;
    }
    if (action === "dismiss" || action === "verify") {
      if (!active || active.request !== request) return false;
      const valid = action === "verify" && active.valid();
      active.close();
      return valid && document.hasFocus() && location.href === active.url;
    }
    if (action === "cancel" && (!document.hasFocus() ||
        (destination && destination !== location.href))) return;
    if (action !== "checkMenu" && !document.hasFocus()) throw Error("Focus Chrome first");
    const help = globalThis.dexterHelp;
    const t3 =
      location.origin === "http://127.0.0.1:3773" &&
      document.title.includes("T3 Code");
    const form = document.querySelector("[data-chat-composer-form]");
    const editor = form?.querySelector('[contenteditable="true"], textarea');
    const raw = () => editor.value ?? editor.innerText;
    const read = () => raw().trim();
    let previous = globalThis.dexterDraft;
    function track(draft) {
      globalThis.dexterDraft = draft;
      if (!draft) return;
      draft.entry = entryKey();
      draft.form = form;
      draft.raw = raw();
      if (draft.sentenceId) editor.addEventListener("blur", () => {
        if (globalThis.dexterDraft !== draft) return;
        const lostFocus = draft.retryId || draft.token;
        delete draft.token;
        delete draft.retryId;
        if (lostFocus) chrome.runtime.sendMessage?.({lostFocus}).catch(() => {});
      }, {once:true});
      editor.addEventListener("input", () => {
        if (globalThis.dexterDraft !== draft) return;
        const edited = draft.discardId || draft.retryId || draft.token;
        draft.edited = true;
        delete draft.token;
        delete draft.retryId;
        delete draft.discardId;
        if (edited) chrome.runtime.sendMessage?.({edited}).then(shown => {
          if (shown) draft.holdShown = true;
        }).catch(() => {});
      }, {once:true});
    }
    const ownsDraft = () =>
      previous &&
      previous.url === location.href &&
      previous.editor === editor &&
      previous.form === form &&
      previous.entry === entryKey() &&
      !previous.edited && previous.raw === raw() &&
      previous.text === read();
    function heldFeedback(reason, continuing) {
      const draft = globalThis.dexterDraft;
      draft.holdShown = true;
      if (continuing && previous?.holdShown) return;
      feedback(reason + " Draft held. Say “Send it” to send." +
        (mode === "on" ? " Auto-send stays on for new drafts." : " Manual sending is on."), true);
    }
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
    function resolveSkill() {
      const picker = form.querySelector("[data-chat-provider-model-picker]");
      const model =
        picker?.getAttribute("aria-label") || picker?.innerText || "";
      const claude = /\bclaude|\bopus\b|\bsonnet\b|\bhaiku\b/i.test(model);
      const codex = /\bcodex|\bgpt|\bo[134]\b/i.test(model);
      if (claude === codex) throw Error("Say dollar skill or slash skill");
      return (claude ? "/" : "$") + text;
    }
    // T3 portals the drawer outside the form, including while results load.
    const drawer =
      t3 &&
      document.querySelector('[data-composer-command-drawer="true"]');
    const visible = drawer && drawer.checkVisibility();
    // T3 can unmount the drawer between searches or when there are no matches.
    const owned = t3 && globalThis.dexterQuery;
    const choosing = visible || !!owned;
    if (action === "checkMenu" && !document.hasFocus()) return { choosing };
    const entryKey = () => globalThis.navigation?.currentEntry?.key;
    function forgetQuery() {
      globalThis.dexterQuery?.controller.abort();
      globalThis.dexterQuery = null;
    }
    // ProseMirror represents an empty paragraph with a placeholder BR.
    // innerText can include its extra newline, which disappears on insertion.
    // Keep actual paragraph boundaries and any user-entered spaces.
    const withoutMarkers = value => value.replace(/[\u200b\ufeff]/g, "");
    function queryValue() {
      if (editor.matches("textarea")) return raw();
      const value = withoutMarkers(raw());
      let last = editor;
      while (last.lastChild) last = last.lastChild;
      return last.nodeName === "BR" && last.classList.contains("ProseMirror-trailingBreak")
        ? value.replace(/\n$/, "") : value;
    }
    function decoration(n) {
      return (n.nodeType === 3 && !withoutMarkers(n.data)) ||
        (n.nodeName === "BR" && n.classList.contains("ProseMirror-trailingBreak"));
    }
    // Re-resolve only the final editable suffix. ProseMirror may replace its
    // text node or leave the caret at the containing paragraph boundary.
    function querySpan(suffix) {
      if (editor.matches("textarea")) {
        if (editor.selectionStart === raw().length && editor.selectionEnd === raw().length)
          return { node: editor };
        return;
      }
      const sel = getSelection();
      const anchor = sel?.anchorNode;
      if (!anchor || !sel.isCollapsed || !editor.contains(anchor)) return;
      if (anchor.nodeType === 3) {
        if (withoutMarkers(anchor.data.slice(sel.anchorOffset))) return;
      } else if (anchor.nodeType !== 1 ||
          !Array.from(anchor.childNodes).slice(sel.anchorOffset).every(decoration)) return;
      for (let n = anchor; n !== editor; n = n.parentNode)
        for (let next = n.nextSibling; next; next = next.nextSibling)
          if (!decoration(next)) return;

      let node = editor;
      while (node?.nodeType === 1) {
        if (node.getAttribute("contenteditable") === "false") return;
        node = node.lastChild;
        while (node && decoration(node)) node = node.previousSibling;
      }
      if (node?.nodeType !== 3 || !editor.contains(node)) return;
      const end = node.data.replace(/[\u200b\ufeff]+$/, "").length;
      const start = end - suffix.length;
      if (start < 0 || node.data.slice(start, end) !== suffix) return;
      return {node, start, end};
    }
    function rememberQuery(query, before, original) {
      forgetQuery();
      // Record the proven insertion even if selection hasn't settled yet.
      // Never infer ownership from an already visible drawer.
      const controller = new AbortController();
      globalThis.dexterQuery = {
        editor, form, query, before, original, draft: globalThis.dexterDraft, value: queryValue(), url: location.href, entry: entryKey(), controller,
      };
      for (const event of ["beforeinput", "input", "blur"])
        editor.addEventListener(event, forgetQuery, { signal: controller.signal });
      editor.addEventListener("keydown", event => {
        if (event.isTrusted && ["Escape", "Enter", "Tab"].includes(event.key)) forgetQuery();
      }, { signal: controller.signal });
    }
    function currentQuery(q) {
      return q && q.editor === editor && q.form === form && q.url === location.href &&
        q.entry === entryKey() && q.value === queryValue() &&
        q.draft === previous && previous && !previous.edited &&
        querySpan(q.value.slice(q.before.length));
    }
    function refilter(cancel = false) {
      const q = globalThis.dexterQuery;
      const span = currentQuery(q);
      if (!span) throw Error("Query changed. Say Cancel, then start a new search.");
      const prefix = q.query[0];
      const replacement = cancel ? "" : action === "skill" ? resolveSkill() :
        action === "composer" ? text : prefix + (prefix === "@" ? filterFile : filterSlug);
      if (!cancel && (replacement[0] !== prefix || !/^[@/$][a-z0-9._/-]*$/i.test(replacement)))
        throw Error("Say Cancel before changing the suggestion type.");
      if (replacement === q.query) return;
      // Remove the separator Dexter inserted only when restoring the original.
      const start = cancel ? q.before.length : q.value.length - q.query.length;
      const expected = q.value.slice(0, start) + replacement;
      forgetQuery();
      if (span.node === editor) editor.setSelectionRange(start, q.value.length);
      else {
        const range = document.createRange();
        range.setStart(span.node, span.end - (q.value.length - start));
        range.setEnd(span.node, span.end);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      globalThis.dexterDraft = null;
      document.execCommand(cancel ? "delete" : "insertText", false, replacement);
      if (queryValue() !== expected || document.activeElement !== editor ||
          location.href !== q.url || entryKey() !== q.entry)
        throw Error("Check the composer before continuing.");
      if (cancel) {
        track(q.original);
        return;
      }
      track({ editor, url: q.url, text: read(), sentenceId: previous.sentenceId, manual: previous.manual, mixed: previous.mixed, reason: previous.reason, holdShown: previous.holdShown });
      rememberQuery(replacement, q.before, q.original);
    }
    if (!t3) forgetQuery();
    if (choosing && !(action === "cancel" && document.activeElement !== editor && globalThis.dexterHints)) {
      if (
        !editor ||
        document.activeElement !== editor ||
        !editor.checkVisibility() ||
        document.querySelector("dialog[open], [aria-modal=true]")
      )
        throw Error("Focus the T3 composer first");
      const list = editor.getAttribute("aria-controls");
      if (visible && list && !drawer.contains(document.getElementById(list)))
        throw Error("Suggestions belong to another composer");
      if (!routing && (action === "cancel" || (action === "keyChord" && text === "key:ESC"))) {
        if (currentQuery(owned)) refilter(true);
        else forgetQuery();
        if (visible) press("Escape", "Escape");
        return;
      }
      if (owned && !currentQuery(owned)) {
        forgetQuery();
        throw Error("Query changed. Check the composer before continuing.");
      }
      const terms = typeof filterFile === "string" && typeof filterSlug === "string";
      if ((!routing && (action === "composer" || action === "skill")) ||
          (terms && (action === "inspect" || (action === "draft" && !routing)))) {
        if (!owned) throw Error("Start a voice search with At file or Slash.");
        refilter();
        return { choosing: true };
      }
      if (action === "draft" && !routing) option ||= pickerNumber;
      if (routing || (action !== "tabKey" && !(action === "draft" && option))) {
        const guidance = "Suggestions open. Say Next, Previous, Select, a number, Filter or Cancel.";
        if (action === "autoSend" || action === "send") throw Error(guidance);
        feedback(guidance, true);
        return { choosing: true };
      }
      if (!visible) throw Error("No suggestions yet. Say a new filter, Clear or Cancel.");
      if (drawer.getAttribute?.("aria-busy") === "true" || drawer.querySelector?.('[aria-busy="true"]'))
        throw Error("Suggestions are loading. Try again or say Cancel.");
      const rows = [
        ...drawer.querySelectorAll("[data-composer-item-id]"),
      ].filter((row) => row.checkVisibility());
      if (!rows.length) throw Error("No composer suggestions");
      if (option === "next" || option === "previous") {
        const key = option === "next" ? "ArrowDown" : "ArrowUp";
        press(key, key);
        return;
      }
      const row = option && option !== "highlighted"
        ? rows[Number(option) - 1]
        : rows.find((item) => item.getAttribute("aria-selected") === "true");
      if (!row || row.disabled || row.getAttribute("aria-disabled") === "true") throw Error("No matching composer suggestion");
      const before = raw();
      const alreadyHeld = ownsDraft() && previous.manual;
      const mixed = !ownsDraft() || previous.mixed;
      const sentenceId = mixed ? undefined : previous.sentenceId;
      const reason = mixed ? "Keyboard edits detected." : previous?.reason;
      const url = location.href;
      globalThis.dexterDraft = null;
      forgetQuery();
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
          track({ editor, url, text: read(), sentenceId, mixed, reason, manual: mixed || alreadyHeld });
          if (mixed) heldFeedback(reason, alreadyHeld);
        } else if (remaining) {
          return setTimeout(() => capture(remaining - 1), 25);
        }
        cancel();
      };
      capture(20);
      return;
    }
    if (action === "checkMenu") return { choosing: false };
    if (action === "unknown") throw Error("Repeat hint using phonetic letters");
    const notice = globalThis.dexterNotice;
    if (action === "draft" && pickerNumber && notice?.request &&
        notice.box.isConnected && Date.now() < notice.expires &&
        notice.url === location.href && notice.entry === globalThis.navigation?.currentEntry?.key &&
        !document.querySelector("dialog[open], [aria-modal=true]")) {
      const picked = Number(pickerNumber);
      if (!Number.isInteger(picked) || picked < 1 || picked > notice.count)
        throw Error("Choose a number shown in the list.");
      // Keep the notice until the native host rechecks this request and its row.
      return {picked, request: notice.request};
    }
    globalThis.dexterNotice = null;
    notice?.box.remove();
    if (action === "cancel" && notice?.request) return;
    if (choice) {
      if (!notice?.request) throw Error("Repeat thread request: no numbered list here");
      if (notice.request !== choice) throw Error("New request detected. Ask for the thread again.");
      if (notice.url !== location.href) throw Error("Conversation changed. Ask again here.");
      if (Date.now() >= notice.expires) throw Error("List expired. Ask for the thread again.");
    }
    if (action === "sendHint") {
      feedback("Heard “send”. Say “Send it” or “Send prompt”. Draft unchanged.", true);
      return;
    }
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
    if (action === "closeHelp" || (action === "cancel" && help?.dialog.open)) {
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
      const alreadyHeld = ownsDraft() && previous.manual;
      // Qwen only checked dictated text, not the completion inserted by T3.
      const sentenceId = ownsDraft() ? previous.sentenceId : undefined;
      const held = manual || sentenceId || (before && (!ownsDraft() || alreadyHeld || previous.mixed));
      const reason = fallback || (alreadyHeld && previous.reason) ||
        (sentenceId ? "Review the Tab completion." : "Keyboard edits detected.");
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
              track({ editor, url, text, sentenceId, token: held ? undefined : token, manual: !!held,
                mixed: !!held, reason: held ? reason : undefined });
              if (held) heldFeedback(reason, alreadyHeld);
              resolve(true);
              cancel();
            };
            setTimeout(capture, 0);
          },
          { capture: true, once: true, signal },
        );
      });
      globalThis.dexterTab = { done, cancel };
      return { tab: true, manual: !!held, reason };
    }
    if (action === "hints") {
      document.activeElement?.blur();

      globalThis.dexterHints = { url: location.href, time: Date.now() };
      return "f";
    }
    if (action === "click" || action === "cancel") {
      const hints = globalThis.dexterHints;
      globalThis.dexterHints = null;
      if (hints?.url === location.href && Date.now() - hints.time <= 15000) {
        if (document.activeElement?.matches("input,textarea,[contenteditable=true]")) {
          if (action === "cancel") return;
          throw Error("Text field active");
        }
        return action === "cancel" ? "!" : text;
      }
      if (action === "click") throw Error("Say show links first");
      // All higher-priority interactions have returned. Reuse the complete
      // discard path, including destination checks and edited-draft consent.
      if (!t3 || !editor || document.activeElement !== editor ||
          !editor.checkVisibility() || !read() ||
          document.querySelector("dialog[open], [aria-modal=true]")) return;
      action = "discard";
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
      let count = 0;
      if (choices === "yes" && options) {
        const list = JSON.parse(options);
        count = list.length;
        box.style.cssText = "position:fixed;z-index:2147483647;top:14%;left:50%;transform:translateX(-50%);width:min(560px,90vw);max-height:68vh;overflow:auto;border-radius:20px;box-shadow:0 20px 75px #00102060";
        const root = box.attachShadow({mode:"closed"});
        const style = document.createElement("style");
        style.textContent = `
          section{background:#122238;color:#f3f8ff;padding:22px;font:16px/1.4 system-ui;border:1px solid #415773;border-radius:20px}
          header,footer,button{display:flex;align-items:center;gap:14px}
          header,footer{justify-content:space-between}
          header{font-size:21px;font-weight:650;margin-bottom:16px}
          small,footer{display:block;color:#b8cce1;font-size:14px}
          footer{display:flex;margin-top:16px}
          button{width:100%;text-align:left;background:#213750;border:1px solid #405875;color:white;padding:12px;border-radius:12px;font:600 17px/1.35 system-ui;margin:8px 0;cursor:pointer;overflow-wrap:anywhere}
          button:hover,button:focus-visible{background:#2e4a66;outline:2px solid #7ce6cd}
          b{display:grid;place-items:center;background:#93f1d4;color:#102d3a;min-width:32px;height:32px;border-radius:9px}
          header button{width:auto;margin:0;padding:6px 12px;font-size:14px}
        `;
        root.append(style);
        const add=(parent,tag,content="")=>{
          const el=document.createElement(tag); el.textContent=content; parent.append(el);return el;
        };
        const section=add(root,"section");
        const head=add(section,"header",list.length===1?"Switch to this thread?":"Choose a thread");
        const close=()=>{if(globalThis.dexterNotice?.box===box) globalThis.dexterNotice=null;box.remove()};
        add(head,"button","Cancel").onclick=e=>{if(e.isTrusted)close()};
        for (const [i,[title,project]] of list.entries()) {
          const button=add(section,"button");
          add(button,"b",String(i+1));
          const label=add(button,"span",title);
          if(project) add(label,"small",project);
          button.onclick=e=>{
            const current=globalThis.dexterNotice;
            if(!e.isTrusted || current?.box!==box || current.url!==location.href ||
               !document.hasFocus() || Date.now()>=current.expires) return;
            chrome.runtime.sendMessage({picked:i+1,request}).catch(close);
          };
        }
        const foot=add(section,"footer","Say “one”, “two”, etc. or “Cancel”.");
        const timer=add(foot,"span","30s");
        const tick=()=>{
          if(!box.isConnected)return;
          const left=Math.ceil((globalThis.dexterNotice?.expires-Date.now())/1000);
          if(!(left>0))return close();
          timer.textContent=left+"s";setTimeout(tick,500);
        };
        setTimeout(tick,500);
      } else {
        if (choices === "yes") box.style.whiteSpace = "pre-line";
        box.textContent = text.slice(0, 1200);
      }
      document.body.append(box);
      globalThis.dexterNotice = {
        box,
        request: choices === "yes" ? request : null,
        count, entry: globalThis.navigation?.currentEntry?.key,
        expires: Date.now()+30000,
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
      // While T3 transitions, don't adopt the departing draft as keyboard input.
      globalThis.dexterDraft = editor && {
        released: true, editor, url: location.href, entry: entryKey(), raw: raw(),
      };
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
    if (action === "skill") text = resolveSkill();
    if (["draft", "composer", "skill"].includes(action)) {
      const ownsExisting = read() && ownsDraft();
      editor.focus();
      if (document.activeElement !== editor) throw Error("Cannot focus draft");
      const before = action === "draft" ? raw() : queryValue();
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
      // The insertion fires input synchronously. Retire the old edit listener first.
      globalThis.dexterDraft = null;
      document.execCommand("insertText", false, addition);
      if (action === "draft" ? read() !== expected : queryValue() !== before + addition)
        throw Error("Check draft");
      const mixed = !!(before.trim() && (!ownsExisting || previous.mixed));
      const checking = sentence === "yes" && token && mode === "on" && !fallback;
      const held = !!(mixed || (routing && !checking) || (sentence && !checking) ||
        manual || (ownsExisting && previous.manual));
      const prior = ownsExisting ? previous.sentenceId : undefined;
      const reason = fallback || (mixed ? "Keyboard edits detected." :
        (ownsExisting && previous.reason) || "This sounded like a possible command.");
      track({ manual: held, mixed, reason: held ? reason : undefined,
        // Menu changes retain only the context ID, never the old send token.
        sentenceId: checking && !held ? token : prior,
        editor, url: location.href, text: expected, token: held ? undefined : token });
      if (action !== "draft")
        rememberQuery(text, before, ownsExisting
          ? { editor, url: location.href, text: previous.text, sentenceId: prior, manual: previous.manual,
              mixed: previous.mixed, reason: previous.reason, holdShown: previous.holdShown }
          : null);
      if (held) heldFeedback(reason, before.trim() && previous?.editor === editor &&
        previous.url === location.href && previous.entry === entryKey() && !previous.sent);
      return { drafted: action === "draft", manual: held, reason, prior };
    }
    if (active || document.activeElement !== editor ||
        (destination && location.href !== destination) ||
        (document.querySelectorAll?.("[data-chat-composer-form]")?.length > 1))
      throw Error("Focus the intended T3 composer first.");
    if (!read()) throw Error("No matching nonempty draft. Dictate or type a message first.");
    const explicit = action === "send" && !retryId && !routing;
    if (explicit || action === "discard") {
      if (previous?.released) {
        globalThis.dexterDraft = null;
        if (previous.editor === editor && previous.url === location.href &&
            previous.entry === entryKey() && previous.raw === raw())
          throw Error("No matching Dexter draft after navigation. Check the composer and repeat.");
        previous = null;
      }
      if (!ownsDraft()) {
        if (previous && (previous.url !== location.href || previous.entry !== entryKey() ||
            previous.editor !== editor || previous.form !== form)) {
          globalThis.dexterDraft = null;
          throw Error("Composer changed. Check the draft and repeat.");
        }
        track({editor, url: location.href, text: read(), manual: true, mixed: true});
        previous = globalThis.dexterDraft;
      }
    }
    if (!ownsDraft() || previous.sent) throw Error("Draft changed or already sent.");
    if (retryId && previous.retryId !== retryId) throw Error("Draft changed while waiting");
    if (action === "discard" || action === "confirmDiscard") {
      if (action === "discard" && previous.mixed) {
        previous.discardId = crypto.randomUUID();
        previous.deadline = Date.now() + 10000;
        feedback("Discard keyboard edits? Say “Confirm discard” within ten seconds or “Cancel”.", true);
        return {discardId: previous.discardId};
      }
      if (action === "confirmDiscard" && (!discardId || previous.discardId !== discardId ||
          Date.now() >= previous.deadline)) throw Error("Discard expired. Draft kept.");
      delete previous.discardId;
      if (editor.matches("textarea")) editor.select();
      else getSelection().selectAllChildren(editor);
      if (!ownsDraft() || document.activeElement !== editor) throw Error("Draft changed.");
      document.execCommand("delete");
      if (read()) throw Error("Could not clear draft.");
      feedback("Draft discarded.");
    } else if (action === "send" || action === "autoSend") {
      if (routing || (action === "autoSend" &&
          (previous.manual || previous.mixed || !token || previous.token !== token ||
           (previous.sentenceId && checked !== "yes"))))
        throw Error("Draft changed. Review it and say “Send it”.");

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
          feedback("T3 is busy. I’ll send when it finishes. Say “Wait” to cancel.");
          delete previous.discardId;
          previous.retryId = crypto.randomUUID();
        }
        return { busy: previous.retryId };
      }
      if (!enabled) throw Error("No enabled Send or Submit message button.");
      if (!ownsDraft() || !document.hasFocus() || document.activeElement !== editor ||
          document.querySelector("[data-chat-composer-form]") !== form)
        throw Error("Composer changed. Check the draft.");
      previous.sent = true;
      delete previous.retryId;
      delete previous.token;
      send.click();
      feedback("Clicked Send in T3.");
      return { clicked: true };
    }
    globalThis.dexterDraft = null;
  } catch (error) {
    if (action === "send" || action === "autoSend") {
      feedback("Not sent. " + error.message, true);
    } else {
      feedback(error.name === "Error" ? error.message : "Dexter couldn’t complete that command. Try again.", true);
    }
    return { failure: error.message };
  }
}

let port;
let pending;
// Track the last scheduled revision even after dispatch consumes pending.
let latestRevision;
let interruptedSentence;
let waiting;
let discardJob;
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
        throw commandError(result);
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
  idle("Clicked the T3 send button");
}
let automatic = false;
// Page failures already showed feedback in the originating document.
function commandError(result) {
  return Object.assign(Error(result.result?.failure || result.error.message), {
    fromPage: !!result.result?.failure,
  });
}

async function warn(badge, title, message = title) {
  status(badge, title);
  const current = generation;
  try {
    const win = await chrome.windows.getLastFocused();
    if (!win.focused) return;
    const [tab] = await chrome.tabs.query({ windowId: win.id, active: true });
    if (current !== generation || !tab?.active || !/^https?:\/\//i.test(tab.url || "") ||
        tab.url.startsWith("https://chromewebstore.google.com/")) return;
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: execute,
      args: [{ action: "warning", text: message }],
    });
  } catch {
    // Protected pages and closed tabs still have the badge and tooltip.
  }
}

function reportFailure(error) {
  const msg = error.message || "";
  const code = /draft/i.test(msg)
    ? "draft-mismatch"
    : msg.startsWith("No enabled")
      ? "send-unavailable"
      : "composer-unavailable";
  port?.postMessage(code);
  if (error.fromPage) return status("?", msg);
  const message = msg === "Repeat hint using phonetic letters" ? msg :
    "Dexter couldn’t complete that command. Check the active tab and try again.";
  return warn("?", msg, message);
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
    automatic ? "AUT" : "MAN",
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
  if (message?.lostFocus && sender.frameId === 0) {
    const job = waiting || pending;
    if (job && sender.tab?.id === job.tab && sender.documentId === job.documentId &&
        message.lostFocus === (job.message?.retryId || job.token)) interrupt();
    return;
  }
  if (message?.edited && sender.frameId === 0) {
    const job = waiting || pending || discardJob;
    if (job && sender.tab?.id === job.tab && sender.documentId === job.documentId &&
        message.edited === (job.message?.retryId || job.token || job.discardId)) {
      interrupt();
      respond(true);
      void warn("HLD", "Keyboard edit cancelled the pending action. Draft held. Say “Send it” to send." +
        (automatic ? " Auto-send stays on for new drafts." : " Manual sending is on."));
    }
    return;
  }
  if (message?.picked && sender.frameId===0 && sender.tab?.active && sender.documentId && port) {
    port?.postMessage({picked:message.picked,request:message.request,document:sender.documentId});
    respond(true);
    return;
  }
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
    void warn("?", "Speech request expired. Repeat the full dictation.");
  }, ms);
}

function interrupt() {
  if (discardJob) clearTimeout(discardJob.timer);
  discardJob = undefined;
  if (promptJob) finish(promptJob);
  generation++;
  clearInspection();
  if (waiting) clearTimeout(waiting.timer);
  if (pending?.sentence) interruptedSentence = pending.token;
  if (pending || waiting) {
    status(automatic ? "AUT" : "MAN", "Automatic send cancelled");
    port?.postMessage("send-cancelled");
  }
  pending = undefined;
  waiting = undefined;
}
chrome.tabs.onActivated.addListener(interrupt);
chrome.tabs.onUpdated.addListener((tab, changes) => {
  if (
    (discardJob?.tab === tab || inspection?.tab === tab ||
      waiting?.tab === tab ||
      pending?.tab === tab ||
      promptJob?.tab === tab) &&
    (changes.url || changes.status === "loading")
  )
    interrupt();
});
chrome.windows.onFocusChanged.addListener(interrupt);

let badgeRevision = 0;
function idle(title = "Listening") {
  status(automatic ? "AUT" : "MAN", title);
}
function status(text, title) {
  const revision = ++badgeRevision;
  const transient = { "?":5500, BLK:5500, SAY:5500, TAB:5500, T3:30000, PCK:30000 };
  if (transient[text] && typeof setTimeout === "function") {
    const timer = setTimeout(() => {
      if (badgeRevision === revision) idle();
    }, transient[text]);
    timer?.unref?.();
  }
  if (!["", "...", "OFF", "ZZ"].includes(text))
    title += automatic ? " · Auto-send on" : " · Manual sending";
  chrome.action.setBadgeText({ text: text.slice(0, 3) });
  chrome.action.setTitle({
    title: `Dexter ${chrome.runtime.getManifest().version} — ${title}`,
  });
}
async function route(message) {
  const { action } = message;
  if (action === "sentenceWait") {
    if (!pending?.sentence || pending.token !== message.token) return;
    pending = undefined;
    if (message.reason === "unavailable")
      return warn("?", "Completion check unavailable. Continue or say “Send it”.");
    return idle("Waiting for more dictation. Say Send it to submit.");
  }
  if (action === "confirmDiscard") {
    const job = discardJob;
    interrupt();
    if (!job || Date.now() >= job.deadline) return warn("?", "No pending discard. Draft kept.");
    return dispatch({...message, discardId:job.discardId}, undefined, {source:job});
  }
  if (promptJob && action === "cancel") {
    interrupt();
    return;
  }
  if (discardJob && action === "cancel") {
    interrupt();
    return warn(automatic ? "AUT" : "MAN", "Discard cancelled. Draft kept.");
  }
  if (action === "continuing") {
    if (
      inspection?.routing &&
      inspection.request === message.request &&
      !inspection.continuing &&
      Date.now() < inspection.deadline
    ) {
      inspection.continuing = true;
      limitInspection(inspection, 35000);
      return status("…", "Continuing dictation. Say Wait to cancel.");
    }
    return warn(
      "?",
      "Original composer unavailable. Repeat the full dictation.",
    );
  }
  if (action === "unheard") {
    status("?", "No words recognised. Please repeat.");
    return dispatch(message, undefined, {});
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
  if (action === "autoSend" && (!pending || pending.token !== message.token ||
      (pending.sentence && message.checked !== "yes"))) {
    // A focus change can precede the native gate raising busy at silence.
    if (message.checked === "yes" && message.token &&
        message.token === interruptedSentence && !pending && !waiting) {
      interruptedSentence = undefined;
      port?.postMessage("send-cancelled");
    }
    return;
  }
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
      return warn("?", "Original composer unavailable. Repeat the full dictation.");
    return;
  }
  if (reply) clearInspection(true);
  const scheduled = action === "autoSend" ? pending : undefined;
  if (action === "autoSend") pending = undefined;
  else interrupt();
  if (message.automatic) automatic = message.automatic === "on";
  if (action === "speech") return;
  if (action === "hold") return idle("Send cancelled. Draft kept.");
  if (action === "blocked") return warn("BLK", "Shortcut blocked for safety");
  if (action === "autoOn" || action === "autoOff") {
    automatic = action === "autoOn";
    return idle();
  }
  if (action === "sleep") return status("ZZ", "Listening for wake phrase");
  status(
    automatic ? "AUT" : "MAN",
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
  const dropped = () => {
    if (action === "autoSend" && message.checked === "yes" && scheduled === latestRevision && !pending && !waiting)
      port?.postMessage("send-cancelled");
  };
  const win = await chrome.windows.getLastFocused();
  if (!win.focused && (action === "cancel" || action === "unheard")) return;
  if (!win.focused) throw Error("Focus Chrome first");
  const tabs = await chrome.tabs.query({ windowId: win.id });
  if (current !== generation) return dropped();
  const index = tabs.findIndex((tab) => tab.active);
  if (index < 0 && action === "cancel") return;
  if (index < 0) throw Error("No active tab");
  if (source && tabs[index].id !== source.tab) return;
  if (action === "inspect" && message.routing) inspection.tab = tabs[index].id;
  if (action === "autoSend" && scheduled?.tab !== tabs[index].id) return dropped();
  if (action === "nextTab" || action === "prevTab") {
    if (tabs[index].url?.startsWith("http://127.0.0.1:3773/")) {
      const [check] = await chrome.scripting.executeScript({
        target: { tabId: tabs[index].id }, func: execute, args: [{ action: "checkMenu" }],
      });
      if (current !== generation) return;
      if (check?.result?.choosing !== false)
        return status("TAB", "Check the T3 composer and close suggestions before switching tabs.");
    }
    const delta = action === "nextTab" ? 1 : -1;
    return chrome.tabs.update(
      tabs[(index + delta + tabs.length) % tabs.length].id,
      { active: true },
    );
  }
  // Chrome omits the URL when this extension lacks access to the page.
  // Keep tab navigation available, but never inject or replay a blocked prompt.
  const url = tabs[index].url;
  if (
    !url ||
    !/^https?:\/\//i.test(url) ||
    url.startsWith("https://chromewebstore.google.com/")
  ) {
    if (action === "cancel") return;
    dropped();
    return status(
      "TAB",
      "Switch to T3 or a regular web page, then repeat your command.",
    );
  }
  if (job) {
    if (promptJob !== job) return;
    Object.assign(job, { tab: tabs[index].id, window: win.id, url });
  }
  if (["draft", "composer", "skill", "tabKey"].includes(action))
    message = {...message, automatic: automatic ? "on" : "off"};
  if (["send", "autoSend", "discard", "confirmDiscard", "cancel"].includes(action))
    message = {...message, destination:url};
  const [result] = await chrome.scripting.executeScript({
    target: {
      tabId: tabs[index].id,
      ...(source ? { documentIds: [source.documentId] } :
        scheduled?.documentId ? { documentIds: [scheduled.documentId] } : {}),
    },
    func: execute,
    args: [message],
  });
  if (current !== generation && !job) return dropped();
  if (result.result?.discardId && result.documentId) {
    const confirm = {tab:tabs[index].id, documentId:result.documentId,
      discardId:result.result.discardId, deadline:Date.now()+10000};
    discardJob = confirm;
    confirm.timer = setTimeout(() => {
      if (discardJob !== confirm) return;
      discardJob = undefined;
      status(automatic ? "AUT" : "MAN", "Discard expired. Draft kept.");
    }, 10000);
    return status("CFM", "Say Confirm discard or Cancel within ten seconds");
  }
  if (result.result?.choosing) {
    if (action === "inspect") {
      if (message.routing) {
        clearInspection(true);
        unresolved = false;
      }
      port?.postMessage({ request: message.request, choosing: true });
    }
    return;
  }
  if (job) {
    if (result.result?.failure && job === promptJob)
      throw commandError(result);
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
  if (action === "draft" && result.result?.picked && result.documentId) {
    port?.postMessage({picked:result.result.picked, request:result.result.request, document:result.documentId});
    return;
  }
  if (typeof result.result === "string") port.postMessage(result.result);
  if (result.result?.failure) throw commandError(result);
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
  if(action==="sendHint") return status("SAY","Say Send it or Send prompt.");
  if(action==="notice" && message.choices==="yes") return status("PCK","Say a number or click a thread within 30 seconds");
  if (result.result?.manual) {
    return status(
      "HLD",
      (result.result.reason || "Check this draft.") + " Say Send it." +
        (automatic ? " Auto-send stays on for new drafts." : " Manual sending is on."),
    );
  }
  if (
    (result.result?.drafted || result.result?.tab) &&
    message.token &&
    !result.result?.choosing
  ) {
    const sentence = message.sentence === "yes";
    pending = { tab: tabs[index].id, documentId:result.documentId, token: message.token, sentence };
    latestRevision = pending;
    interruptedSentence = undefined;
    if (sentence) {
      // Only opaque voice revision IDs leave the composer.
      port?.postMessage({sentence: message.token, prior: result.result?.prior || ""});
    }
    status("2s", sentence ? "Checking completion during two seconds of silence." :
      "Sending after two seconds of silence. Speak to interrupt.");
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
    void warn("OFF", reason || "Stopped", "Dexter stopped listening. Click the Dexter icon to restart.");
  });
});
