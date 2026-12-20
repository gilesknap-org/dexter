const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

function browser(label = "Send message") {
  let sent = 0;
  const editor = {
    value: "",
    addEventListener(name, fn) {
      this[name] = fn;
    },
    checkVisibility: () => true,
    focus() {
      context.document.activeElement = this;
    },
    matches: () => true,
    setSelectionRange() {},
  };
  const form = {
    querySelector: () => editor,
    querySelectorAll: () => [
      {
        checkVisibility: () => true,
        getAttribute: (name) =>
          name === "aria-label"
            ? typeof label === "function"
              ? label()
              : label
            : null,
        click: () => sent++,
      },
    ],
  };
  let click;
  const context = vm.createContext({
    crypto: require("node:crypto"),
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            context.onDecision = fn;
          },
        },
        getManifest: () => ({ version: "0.1.1" }),
      },
      tabs: {
        onUpdated: { addListener() {} },
        onActivated: { addListener() {} },
      },
      windows: { onFocusChanged: { addListener() {} } },
      action: {
        onClicked: {
          addListener(fn) {
            click = fn;
          },
        },
      },
    },
    location: { origin: "http://127.0.0.1:3773", href: "/thread/1" },
    document: {
      title: "T3 Code",
      hasFocus: () => true,
      querySelector: (s) => (s.startsWith("[data-chat") ? form : null),
      execCommand: (_cmd, _ui, value) => {
        editor.value += value;
      },
    },
  });
  vm.runInContext(fs.readFileSync("chrome/worker.js", "utf8"), context);
  return { context, editor, click, sent: () => sent, run: context.execute };
}

test("draft pauses append and Send cannot be replayed", () => {
  const b = browser();
  b.run({ action: "draft", text: "Review" });
  b.run({ action: "draft", text: "the patch" });
  assert.equal(b.editor.value, "Review the patch");
  assert.equal(b.sent(), 0);
  b.run({ action: "send" });
  b.run({ action: "send" });
  assert.equal(b.sent(), 1);
});
test("refuse edited and cross-thread drafts", () => {
  const b = browser();
  b.run({ action: "draft", text: "Test" });
  b.context.location.href = "/thread/2";
  b.run({ action: "send" });
  b.context.location.href = "/thread/1";
  b.editor.value = "other";
  b.run({ action: "send" });
  assert.equal(b.sent(), 0);
});
test("no dictation in an unrelated tab", () => {
  const b = browser();
  b.context.location.origin = "https://example.org";
  b.run({ action: "draft", text: "Private" });
  assert.equal(b.editor.value, "");
});

test("T3 Submit message works, alternate actions stay untouched", () => {
  for (const label of [
    "Submit message",
    "Steer message",
    "Queue message",
    "Resume thread",
  ]) {
    const b = browser(label);
    b.run({ action: "draft", text: "Hello" });
    b.run({ action: "send" });
    assert.equal(b.sent(), label === "Submit message" ? 1 : 0);
  }
});
test("automatic send is bound to one draft revision", () => {
  const b = browser("Submit message");
  b.run({ action: "draft", text: "Hello", token: "a" });
  b.run({ action: "draft", text: "again", token: "b" });
  b.run({ action: "autoSend", token: "a" });
  assert.equal(b.sent(), 0);
  b.run({ action: "autoSend", token: "b" });
  assert.equal(b.sent(), 1);
});

test("restricted tabs refuse dictation but still allow voice tab navigation", async () => {
  const { context } = browser();
  const { chrome, route } = context;
  let badge, selected;
  chrome.action.setBadgeText = ({ text }) => {
    badge = text;
  };
  chrome.action.setTitle = () => {};
  chrome.windows.getLastFocused = async () => ({ focused: true, id: 1 });
  chrome.tabs.update = async (id) => {
    selected = id;
  };
  chrome.scripting = {
    executeScript: () => assert.fail("unexpected injection"),
  };
  for (const url of [
    undefined,
    "chrome://extensions/",
    "https://chromewebstore.google.com/",
  ]) {
    chrome.tabs.query = async () => [
      { id: 1, active: true, url },
      { id: 2, url: "http://127.0.0.1:3773/" },
    ];
    await route({ action: "draft", text: "Test", token: "one" });
    assert.equal(badge, "TAB");
    await route({ action: "nextTab" });
    assert.equal(selected, 2);
    await route({ action: "autoSend", token: "one" });
  }
});

test("unpunctuated draft waits for silence and submits once", async () => {
  const b = browser("Submit message");
  const { chrome, route } = b.context;
  let badge;
  chrome.action.setBadgeText = ({ text }) => {
    badge = text;
  };
  chrome.action.setTitle = () => {};
  chrome.windows.getLastFocused = async () => ({ focused: true, id: 1 });
  chrome.tabs.query = async () => [
    { id: 1, active: true, url: "http://127.0.0.1:3773/" },
  ];
  chrome.scripting = {
    executeScript: async ({ args }) => [{ result: b.run(args[0]) }],
  };
  await route({
    action: "draft",
    text: "Tell me a joke about C programmers",
    token: "test",
  });
  assert.equal(badge, "2s");
  assert.equal(b.sent(), 0);
  await route({ action: "autoSend", token: "test" });
  assert.equal(badge, "OK");
  await route({ action: "autoSend", token: "test" });
  assert.equal(badge, "OK");
  assert.equal(b.sent(), 1);
});

test("busy thread refuses send and keeps the draft", () => {
  const b = browser("Queue message");
  b.run({ action: "draft", text: "Review my code" });
  assert.ok(b.run({ action: "send" }).busy);
  assert.equal(b.sent(), 0);
  assert.equal(b.editor.value, "Review my code");
});

test("help scrolls independently and protects a draft until closed", () => {
  const b = browser();
  b.run({ action: "draft", text: "Keep me" });
  let scrolled = 0;
  const dialog = {
    open: true,
    close() {
      this.open = false;
    },
  };
  b.context.dexterHelp = {
    dialog,
    body: {
      clientHeight: 500,
      scrollBy: ({ top }) => {
        scrolled += top;
      },
    },
  };
  b.run({ action: "down" });
  assert.equal(scrolled, 400);
  b.run({ action: "draft", text: "Not part of the draft" });
  b.run({ action: "send" });
  assert.equal(b.sent(), 0);
  assert.equal(b.editor.value, "Keep me");
  b.run({ action: "closeHelp" });
  assert.equal(dialog.open, false);
  b.run({ action: "send" });
  assert.equal(b.sent(), 1);
});

test("startup waits for the microphone and ignores stale connections", async () => {
  const { context, click } = browser();
  const { chrome } = context;
  let badge;
  const connections = [];
  chrome.action.setBadgeText = ({ text }) => {
    badge = text;
  };
  chrome.action.setTitle = () => {};
  chrome.runtime.connectNative = () => {
    const connection = {
      disconnect() {},
      onMessage: {
        addListener(fn) {
          connection.message = fn;
        },
      },
      onDisconnect: {
        addListener(fn) {
          connection.disconnected = fn;
        },
      },
    };
    connections.push(connection);
    return connection;
  };
  click();
  assert.equal(badge, "...");
  click();
  click();
  connections[0].disconnected();
  await connections[0].message({ action: "wake" });
  assert.equal(badge, "...");
  await connections[1].message({ action: "sleep" });
  assert.equal(badge, "ZZ");
  await connections[1].message({ action: "wake" });
  assert.equal(badge, "ON");
});

function busyBrowser() {
  let label = "Queue message",
    badge;
  const b = browser(() => label);
  const c = b.context;
  const { chrome } = c;
  const timers = new Set();
  c.setTimeout = (fn) => {
    timers.add(fn);
    return fn;
  };
  c.clearTimeout = (fn) => timers.delete(fn);
  chrome.action.setBadgeText = ({ text }) => {
    badge = text;
  };
  chrome.action.setTitle = () => {};
  chrome.windows.getLastFocused = async () => ({ focused: true, id: 1 });
  chrome.tabs.query = async () => [
    { id: 1, active: true, url: "http://127.0.0.1:3773/" },
  ];
  chrome.scripting = {
    executeScript: async ({ target, args }) => {
      if (args[0].retryId) assert.equal(target.documentIds[0], "original");
      return [{ documentId: "original", result: b.run(args[0]) }];
    },
  };
  return {
    ...b,
    route: c.route,
    badge: () => badge,
    setLabel: (value) => {
      label = value;
    },
    tick: async () => {
      for (const fn of [...timers]) {
        timers.delete(fn);
        await fn();
      }
    },
  };
}

test("manual and automatic sends wait for normal submit exactly once", async () => {
  for (const action of ["send", "autoSend"]) {
    const b = busyBrowser();
    const token = action === "autoSend" ? "revision" : undefined;
    await b.route({ action: "draft", text: "Please check this", token });
    await b.route({ action, token });
    assert.equal(b.badge(), "BSY");
    b.setLabel("Steer message");
    await b.tick();
    assert.equal(b.sent(), 0);
    b.setLabel("Submit message");
    await b.tick();
    await b.tick();
    assert.equal(b.sent(), 1);
    assert.equal(b.badge(), "OK");
  }
});
test("deferred submission is cancelled when draft, focus or instructions change", async () => {
  for (const cancel of [
    (b) => b.route({ action: "hold" }),
    (b) => b.route({ action: "sleep" }),
    (b) => b.context.interrupt(),
    (b) => {
      b.editor.value = "edited";
    },
    (b) => b.editor.input(),
    (b) => {
      b.context.location.href = "/thread/2";
    },
    (b) => {
      b.context.document.hasFocus = () => false;
    },
    (b) => b.route({ action: "draft", text: "more" }),
  ]) {
    const b = busyBrowser();
    await b.route({ action: "draft", text: "Review" });
    await b.route({ action: "send" });
    await cancel(b);
    b.setLabel("Submit message");
    await b.tick();
    assert.equal(b.sent(), 0);
  }
});

test("Tab requests one native key without blurring the composer", () => {
  const b = browser();
  b.context.document.activeElement = { blur: () => assert.fail("focus moved") };
  assert.equal(b.run({ action: "tabKey" }), "\t");
  assert.equal(b.sent(), 0);
  b.context.document.hasFocus = () => false;
  assert.match(b.run({ action: "tabKey" }).failure, /Focus Chrome/);
});

test("keyboard shortcuts require page focus and preserve the caret", () => {
  const b = browser();
  b.context.document.activeElement = { blur: () => assert.fail("focus moved") };
  const chord = { action: "keyChord", text: "key:LEFTCTRL+X" };
  assert.equal(b.run(chord), chord.text);
  b.context.document.hasFocus = () => false;
  assert.match(b.run(chord).failure, /Focus Chrome/);
  assert.equal(b.sent(), 0);
});

test("compact badges keep the complete explanation in the tooltip", async () => {
  const { context } = browser();
  let badge, tooltip;
  context.chrome.action.setBadgeText = ({ text }) => {
    badge = text;
  };
  context.chrome.action.setTitle = ({ title }) => {
    tooltip = title;
  };
  await context.route({ action: "wake", automatic: "on" });
  assert.equal(badge, "AUT");
  assert.match(tooltip, /automatic sending enabled/);
  context.status("LONGER", "Full status description");
  assert.equal(badge, "LON");
  assert.match(tooltip, /Full status description/);
});

function promptBrowser() {
  const b = busyBrowser();
  const c = b.context;
  const messages = [];
  const buttons = [];
  const events = {};
  c.AbortController = AbortController;
  c.window = {
    addEventListener(name, fn) {
      events[name] = fn;
    },
  };
  c.performance = performance;
  c.setInterval = () => 1;
  c.clearInterval = () => {};
  c.document.body = { append() {} };
  c.document.createElement = (tag) => {
    const node = {
      append() {},
      style: {},
      attachShadow() {
        return this;
      },
      remove() {},
      focus() {},
      addEventListener() {},
      setAttribute() {},
      isConnected: true,
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
      },
      checkVisibility: () => true,
    };
    if (tag === "button") buttons.push(node);
    return node;
  };
  c.connection = { postMessage: (message) => messages.push(message) };
  vm.runInContext("port = connection", c);
  c.chrome.runtime.sendMessage = async (message) =>
    c.onDecision(
      message,
      {
        tab: { id: 1 },
        frameId: 0,
        documentId: "original",
      },
      () => {},
    );
  const show = () =>
    b.route({
      action: "prompt",
      request: "abc",
      label: "Close tab",
      shortcut: "Ctrl+W",
    });
  const confirm = () => b.route({ action: "confirm", request: "abc" });
  return { ...b, messages, buttons, events, show, confirm };
}

test("voice confirmation checks the original document once and cancels automatic send", async () => {
  const b = promptBrowser();
  await b.route({ action: "draft", text: "Keep me", token: "old" });
  await b.show();
  assert.equal(b.badge(), "CFM");
  await b.route({ action: "autoSend", token: "old" });
  await b.route({ action: "confirm", request: "stale" });
  await b.confirm();
  await b.confirm();
  assert.deepEqual(b.messages, ["send-cancelled", "shown:abc", "approve:abc"]);
  assert.equal(b.sent(), 0);
  assert.equal(b.context.dexterPrompt, undefined);
});

test("only a trusted click in the original document can approve", async () => {
  const b = promptBrowser();
  await b.show();
  b.buttons[1].onclick({ isTrusted: false });
  b.context.onDecision(
    { decision: "confirm", request: "abc" },
    { tab: { id: 1 }, frameId: 0, documentId: "other" },
  );
  await new Promise(setImmediate);
  assert.deepEqual(b.messages, ["shown:abc"]);
  b.buttons[1].onclick({ isTrusted: true });
  await new Promise(setImmediate);
  assert.deepEqual(b.messages, ["shown:abc", "approve:abc"]);
});

test("timeout, cancel, blur, navigation and lost focus invalidate approval", async () => {
  for (const cancel of [
    (b) => b.tick(),
    (b) => b.buttons[0].onclick(),
    (b) => b.events.blur(),
    (b) => b.events.pagehide(),
    (b) => b.context.interrupt(),
    (b) => {
      b.context.location.href = "/thread/other";
    },
    (b) => {
      b.context.document.hasFocus = () => false;
    },
    (b) => b.route({ action: "dismiss", request: "abc" }),
    (b) => {
      b.context.chrome.tabs.query = async () => [{ id: 2, active: true }];
    },
  ]) {
    const b = promptBrowser();
    await b.show();
    await cancel(b);
    await b.confirm();
    assert.deepEqual(b.messages, ["shown:abc", "dismiss:abc"]);
    assert.equal(b.context.dexterPrompt, undefined);
  }
});

test("help prevents arming a shortcut", async () => {
  const b = promptBrowser();
  b.context.dexterHelp = { dialog: { open: true } };
  await assert.rejects(b.show(), /Close help/);
  await b.confirm();
  assert.deepEqual(b.messages, ["dismiss:abc"]);
});

test("disconnect while document verification is in flight invalidates the result", async () => {
  const b = promptBrowser();
  await b.show();
  const scripting = b.context.chrome.scripting;
  const inject = scripting.executeScript;
  let release;
  scripting.executeScript = async (options) => {
    const result = await inject(options);
    if (options.args[0].action === "verify") {
      assert.equal(options.target.documentIds[0], "original");
      await new Promise((resolve) => {
        release = resolve;
      });
    }
    return result;
  };
  const decision = b.confirm();
  await new Promise(setImmediate);
  b.context.connection.disconnect = () => {};
  b.click();
  release();
  await decision;
  assert.deepEqual(b.messages, ["shown:abc", "dismiss:abc"]);
});

test("append to typed or edited text and track the combined draft", () => {
  for (const prefix of ["Typed", "Typed  ", "Typed\n"]) {
    const b = browser();
    b.editor.value = prefix;
    b.editor.setSelectionRange = (start, end) => {
      assert.equal(start, prefix.length);
      assert.equal(end, prefix.length);
    };
    b.run({ action: "draft", text: "more" });
    assert.equal(
      b.editor.value,
      (prefix === "Typed" ? "Typed " : prefix) + "more",
    );
    b.run({ action: "send" });
    assert.equal(b.sent(), 1);
  }
});

function completionBrowser(accept) {
  const b = busyBrowser();
  b.setLabel("Send message");
  const c = b.context;
  Object.assign(c, { AbortController, setTimeout, clearTimeout });
  b.editor.focus();
  c.nativePort = {
    postMessage(key) {
      if (key === "send-clicked") return;
      assert.equal(key, "\t");
      b.editor.keydown({ key: "Tab", isTrusted: true, defaultPrevented: true });
      accept(b);
    },
  };
  vm.runInContext("port = nativePort", c);
  c.chrome.scripting.executeScript = async ({ args, func }) => [
    { documentId: "original", result: await func(...(args || [])) },
  ];
  return b;
}

test("accepted Tab supports manual and automatic send exactly once", async () => {
  for (const token of [undefined, "completion"]) {
    const b = completionBrowser(({ editor }) => {
      setTimeout(() => {
        editor.value = "Suggested prompt";
      }, 35);
    });
    await b.route({ action: "tabKey", token });
    assert.equal(await b.context.dexterTab.done, true);
    if (token) assert.equal(b.badge(), "2s");
    assert.equal(b.sent(), 0);
    const send = { action: token ? "autoSend" : "send", token };
    await b.route(send);
    b.run(send);
    assert.equal(b.sent(), 1);
  }
});

test("unchanged Tab or lost focus cannot authorize existing text", async () => {
  for (const accept of [
    () => {},
    ({ editor }) => {
      editor.value = "Changed";
      editor.blur();
    },
  ]) {
    const b = completionBrowser(accept);
    b.editor.value = "Unrelated";
    await b.route({ action: "tabKey", token: "test" });
    assert.notEqual(b.badge(), "2s");
    await b.route({ action: "autoSend", token: "test" });
    b.run({ action: "send" });
    assert.equal(b.sent(), 0);
  }
});

function menuBrowser(model = "GPT-5") {
  const b = completionBrowser(() => assert.fail("Unexpected native key"));
  const { document } = b.context;
  const form = document.querySelector("[data-chat-composer-form]");
  form.querySelector = (s) =>
    s === "[data-chat-provider-model-picker]"
      ? { getAttribute: () => model }
      : b.editor;
  b.editor.getAttribute = () => null;
  const menu = { open: false, selected: 0 };
  const rows = ["@router.py", "@tests/router.py"].map((name, index) => ({
    checkVisibility: () => true,
    getAttribute: (key) =>
      key === "aria-selected" && String(index === menu.selected),
    click() {
      menu.open = false;
      b.editor.value = b.editor.value.replace(/@router$/, name + " ");
    },
  }));
  const drawer = {
    checkVisibility: () => menu.open,
    querySelectorAll: (s) => (s === "[data-composer-item-id]" ? rows : []),
  };
  const query = document.querySelector;
  document.querySelector = (s) =>
    s === '[data-composer-command-drawer="true"]' ? drawer : query(s);
  b.context.KeyboardEvent = class {
    constructor(type, init) {
      Object.assign(this, { type }, init);
    }
  };
  b.editor.dispatchEvent = ({ type, key }) => {
    if (type !== "keydown") return;
    if (key === "Escape") menu.open = false;
    else if (key === "ArrowDown") menu.selected++;
    else if (key === "ArrowUp") menu.selected--;
    else assert.fail(key);
  };
  return { ...b, menu, rows };
}

test("skill prefix follows the current model or requires an explicit override", () => {
  for (const [model, expected] of [
    ["GPT-5", "$"],
    ["Claude Sonnet", "/"],
    ["Opus", "/"],
    ["Unknown", ""],
  ]) {
    const b = menuBrowser(model);
    b.run({ action: "skill", text: "pr-cycle" });
    assert.equal(b.editor.value, expected && expected + "pr-cycle");
    b.run({ action: "composer", text: "/plan" });
    assert.ok(b.editor.value.endsWith("/plan"));
  }
});

test("T3 suggestion controls use the active or numbered row without auto-send", async () => {
  for (const choose of [
    { action: "tabKey", token: "tab" },
    { action: "draft", option: "2", text: "choose two" },
  ]) {
    const b = menuBrowser();
    b.editor.value = "Review";
    await b.route({ action: "composer", text: "@router" });
    b.menu.open = true;
    for (const option of ["next", "previous", "next"])
      await b.route({ action: "draft", option, text: option });
    assert.equal(b.menu.selected, 1);
    if (choose.option) b.menu.selected = 0;
    await b.route(choose);
    assert.equal(b.editor.value, "Review @tests/router.py ");
    assert.notEqual(b.badge(), "2s");
    await b.route({ action: "autoSend", token: "tab" });
    assert.equal(b.sent(), 0);
    await b.route({ action: "send" });
    assert.equal(b.sent(), 1);
  }
});

test("no send while choosing, cancel keeps text and further dictation resumes sending", async () => {
  const b = menuBrowser();
  b.menu.open = true;
  await b.route({
    action: "draft",
    text: "Keep this draft here",
    token: "old",
  });
  assert.notEqual(b.badge(), "2s");
  await b.route({ action: "autoSend", token: "old" });
  assert.equal(b.sent(), 0);
  assert.ok(
    b.run({ action: "draft", option: "3", text: "choose three" }).failure,
  );
  b.rows.length = 0;
  assert.ok(b.run({ action: "tabKey" }).failure);
  await b.route({ action: "cancel" });
  assert.equal(b.menu.open, false);
  await b.route({ action: "draft", option: "next", text: "Next." });
  assert.equal(b.editor.value, "Keep this draft here Next.");
  await b.route({
    action: "draft",
    text: "Continue with the review",
    token: "new",
  });
  assert.equal(b.badge(), "2s");
  await b.route({ action: "autoSend", token: "new" });
  assert.equal(b.sent(), 1);
});

test("menu guards reject stale selections and a countdown that predates the drawer", async () => {
  const b = menuBrowser();
  await b.route({ action: "draft", text: "Review @router", token: "old" });
  b.menu.open = true;
  assert.ok(b.run({ action: "autoSend", token: "old" }).failure);
  b.context.document.activeElement = null;
  assert.ok(b.run({ action: "tabKey" }).failure);
  b.editor.focus();
  b.rows[0].click = () => {
    b.editor.value = "Other thread";
    b.context.location.href = "/thread/2";
  };
  b.run({ action: "tabKey" });
  assert.ok(b.run({ action: "send" }).failure);
  assert.equal(b.sent(), 0);
});

test("cancel dismisses Vimium hints even with a blurred drawer", () => {
  const b = menuBrowser();
  b.context.document.activeElement = { matches: () => false };
  for (const open of [false, true]) {
    b.menu.open = open;
    b.context.dexterHints = { url: b.context.location.href, time: Date.now() };
    assert.equal(b.run({ action: "cancel" }), "!");
  }
});
function sidebar(b = busyBrowser(), status = "Input") {
  const messages = [],
    clicks = [];
  const c = b.context;
  c.AbortController = AbortController;
  c.port = { postMessage: (m) => messages.push(m) };
  vm.runInContext("port=globalThis.port", c);
  b.editor.querySelector = () => null;
  function button(name) {
    return {
      pressed: "false",
      closest: () => null,
      checkVisibility: () => true,
      getAttribute(attr) {
        return attr === "aria-pressed" ? this.pressed : null;
      },
      click() {
        clicks.push(name);
        this.pressed = String(this.pressed !== "true");
      },
    };
  }
  function row(id, title, status, current) {
    return {
      ...button(id),
      dataset: { sidebarRow: id },
      title,
      getAttribute(attr) {
        return {
          "aria-label": [this.title, status, "Dexter"].join(", "),
          "aria-current": current ? "page" : null,
        }[attr];
      },
      querySelector(selector) {
        if (selector === "span.text-start.text-sm")
          return { firstChild: { textContent: this.title } };
        if (selector === "span.tabular-nums")
          return { textContent: this.age ?? "2m" };
        return null;
      },
    };
  }
  const rows = [
    row("one", "Build, test", "Working", true),
    row("two", "Speech", status, false),
  ];
  const selectors = {
    '[data-app-sidebar] [data-thread-item] [data-sidebar-row][role="button"][aria-label]':
      rows,
    'button[data-slot="sidebar-trigger"]': [button("sidebar")],
    "button[data-right-panel-toggle]": [button("right")],
    'button[aria-label="Toggle thread details panel"]': [button("details")],
    '[data-app-sidebar] button[aria-label="New thread"]': [button("new")],
  };
  c.document.querySelectorAll = (s) => selectors[s] || [];
  return { ...b, messages, clicks, rows, selectors };
}
test("T3 panel state and new thread use scoped controls", async () => {
  const b = sidebar();
  for (const action of [
    "showSidebar",
    "showSidebar",
    "hideSidebar",
    "toggleDetails",
    "showDetails",
    "newThread",
  ])
    await b.route({ action });
  assert.deepEqual(b.clicks, ["sidebar", "sidebar", "details", "new"]);
});
test("The workspace panel is independent of sidebar and thread details", async () => {
  const b = sidebar();
  for (const action of ["hideRightPanel", "showRightPanel", "showRightPanel"])
    await b.route({ action });
  const job = { routing: "yes", request: "q" };
  await b.route({ ...job, action: "inspect" });
  const { sidebar: left, rightPanel, details } = b.messages[0].context;
  assert.deepEqual([left, rightPanel, details], [false, true, false]);
  await b.route({ ...job, action: "hideRightPanel" });
  await b.route({ action: "toggleRightPanel" });
  assert.deepEqual(b.clicks, ["right", "right", "right"]);
});
test("A workspace panel change invalidates a pending hybrid command", async () => {
  const b = sidebar();
  const job = { routing: "yes", request: "q" };
  await b.route({ ...job, action: "inspect" });
  b.selectors["button[data-right-panel-toggle]"][0].pressed = "true";
  await assert.rejects(
    b.route({ ...job, action: "showDetails" }),
    /Sidebar changed/,
  );
  assert.deepEqual(b.clicks, []);
});
test("Panel toggles need a unique control but no state", async () => {
  const b = sidebar();
  const buttons = b.selectors['button[data-slot="sidebar-trigger"]'];
  buttons[0].pressed = null;
  await assert.rejects(
    b.route({ action: "showSidebar" }),
    /Unknown panel state/,
  );
  await assert.rejects(
    b.route({ action: "hideSidebar" }),
    /Unknown panel state/,
  );
  await b.route({ action: "toggleSidebar" });
  buttons.push({ ...buttons[0] });
  await assert.rejects(b.route({ action: "toggleSidebar" }), /ambiguous/);
  assert.deepEqual(b.clicks, ["sidebar"]);
});
test("Panel commands use aria-expanded when aria-pressed is absent", async () => {
  const b = sidebar();
  const [button] =
    b.selectors['button[aria-label="Toggle thread details panel"]'];
  button.getAttribute = (attr) =>
    attr === "aria-expanded" ? button.pressed : null;
  for (const action of [
    "hideDetails",
    "showDetails",
    "showDetails",
    "hideDetails",
  ])
    await b.route({ action });
  assert.deepEqual(b.clicks, ["details", "details"]);
});
test("T3 sidebar selection uses a single fresh, document-bound request", async () => {
  const b = sidebar();
  const request = "request";
  const selection = { action: "selectThread", request, id: "two" };
  await b.route({ action: "inspect", request });
  assert.deepEqual(JSON.parse(JSON.stringify(b.messages[0].rows[0])), {
    id: "one",
    title: "Build, test",
    project: "Dexter",
    status: "Working",
    age: "2m",
    current: true,
  });
  await b.route(selection);
  await b.route(selection);
  assert.deepEqual(b.clicks, ["two"]);
  await b.route({ action: "inspect", request });
  b.rows[1].title = "Changed";
  await assert.rejects(b.route(selection), /Sidebar changed/);
  await b.route({ action: "inspect", request });
  b.context.interrupt();
  await b.route(selection);
  assert.deepEqual(b.clicks, ["two"]);
});
test("navigation cancels pending sends and protects the draft", async () => {
  for (const busy of [true, false]) {
    const b = sidebar();
    await b.route({ action: "draft", text: "Keep me", token: "revision" });
    if (busy) await b.route({ action: "autoSend", token: "revision" });
    await b.route({ action: "inspect", request: "q" });
    await b.route({ action: "selectThread", request: "q", id: "two" });
    assert.match(b.run({ action: "send" }).failure, /matching Dexter draft/);
    await b.route({ action: "newThread" });
    b.setLabel("Send message");
    await b.tick();
    await b.route({ action: "autoSend", token: "revision" });
    assert.equal(b.sent(), 0);
    assert.equal(b.editor.value, "Keep me");
    assert.deepEqual(b.clicks, ["two", "new"]);
  }
});

test("a numbered choice needs the displayed question in the same thread", async () => {
  const b = sidebar(),
    document = b.context.document;
  const box = { style: {}, setAttribute() {}, remove() {} };
  document.createElement = () => box;
  document.body = {
    append(node) {
      assert.equal(node, box);
    },
  };
  await b.route({ action: "inspect", request: "q" });
  await b.route({
    action: "notice",
    request: "q",
    text: "Choose thread one",
    choices: "yes",
  });
  assert.equal(box.textContent, "Choose thread one");
  await b.route({ action: "inspect", request: "pick", choice: "q" });
  await b.route({ action: "selectThread", request: "pick", id: "two" });
  await assert.rejects(
    b.route({ action: "inspect", request: "again", choice: "q" }),
    /Repeat thread request/,
  );
  assert.deepEqual(b.clicks, ["two"]);
});

test("a shortcut prompt invalidates both outstanding and displayed thread choices", async () => {
  for (const displayed of [true, false]) {
    const b = sidebar(promptBrowser());
    await b.route({ action: "inspect", request: "query" });
    const answer = {
      action: "notice",
      request: "query",
      choices: "yes",
      text: "Choose thread one",
    };
    if (displayed) await b.route(answer);
    await b.show();
    await b.route(answer);
    await b.route({ action: "selectThread", request: "query", id: "two" });
    await b.route({ action: "confirm", request: "query" });
    assert.equal(b.badge(), "CFM");
    assert.equal(b.messages.at(-1), "shown:abc");
    await b.route({ action: "dismiss", request: "abc" });
    await assert.rejects(
      b.route({ action: "inspect", choice: "query", request: "choice" }),
      /Repeat thread request/,
    );
    assert.deepEqual(b.clicks, []);
    assert.equal(b.messages.includes("approve:abc"), false);
  }
});

test("delayed navigation cannot bypass focus or cancel a newer pending send", async () => {
  const b = sidebar();
  const reply = { action: "selectThread", request: "old", id: "two" };
  await b.route({ action: "inspect", request: "old" });
  b.context.document.hasFocus = () => false;
  await assert.rejects(b.route(reply), /Focus Chrome/);
  b.context.document.hasFocus = () => true;
  await b.route({ action: "inspect", request: "old" });
  b.editor.value = "Typed manually";
  await b.route(reply);
  assert.equal(b.editor.value, "Typed manually");
  assert.deepEqual(b.clicks, ["two"]);
  b.editor.value = "";
  await b.route({ action: "inspect", request: "old" });
  await b.route({ action: "draft", text: "A fresh draft", token: "new" });
  await b.route(reply);
  assert.equal(b.badge(), "2s");
  assert.deepEqual(b.clicks, ["two"]);
  assert.equal(b.sent(), 0);
  await b.route({ action: "hold" });
});

test("age ticks only invalidate activity-dependent selections", async () => {
  const b = sidebar();
  const select = () =>
    b.route({ action: "selectThread", request: "q", id: "two" });
  await b.route({ action: "inspect", request: "q" });
  b.rows[1].age = "3m";
  await select();
  await b.route({ action: "inspect", request: "q", recent: "yes" });
  b.rows[1].age = "4m";
  await assert.rejects(select(), /Sidebar changed/);
  await b.route({ action: "inspect", request: "q" });
  b.rows[1].dataset.sidebarRow = "other";
  await assert.rejects(select(), /Sidebar changed/);
  assert.deepEqual(b.clicks, ["two"]);
});

test("T3 keeps wake and draft labels separate from project names", async () => {
  for (const status of ["Woke", "Unsent draft"]) {
    const b = sidebar(busyBrowser(), status);
    await b.route({ action: "inspect", request: "request" });
    const row = b.messages[0].rows[1];
    assert.equal(row.project, "Dexter");
    assert.equal(row.status, status);
  }
});

test("hybrid context excludes composer contents and checks changes locally", async () => {
  const b = sidebar();
  const job = { request: "q", routing: "yes" };
  b.editor.value = "private content";
  await b.route({ ...job, action: "inspect" });
  assert.equal(b.messages[0].context.draft, true);
  assert.equal(JSON.stringify(b.messages).includes("private content"), false);
  b.editor.value = "replacement";
  await assert.rejects(
    b.route({ ...job, action: "showSidebar" }),
    /Draft changed/,
  );
  assert.deepEqual(b.clicks, []);
  await b.route({ ...job, action: "inspect" });
  b.rows[1].title = "renamed";
  await assert.rejects(
    b.route({ ...job, action: "showSidebar" }),
    /Sidebar changed/,
  );
  assert.deepEqual(b.clicks, []);
});

test("hybrid drafts require a fresh request, even with a hidden sidebar", async () => {
  const b = sidebar();
  b.rows.length = 0;
  const job = { request: "q", routing: "yes" };
  const draft = { ...job, action: "draft", text: "Hello" };
  await b.route({ ...job, action: "inspect" });
  await b.route({ action: "speech" });
  await b.route(draft);
  assert.equal(b.editor.value, "");
  await b.route({ ...job, action: "inspect" });
  await b.route(draft);
  await b.route(draft);
  assert.equal(b.editor.value, "Hello");
});

test("hybrid panel replies recheck state and app identity", async () => {
  const b = sidebar();
  const job = { request: "q", routing: "yes" };
  await b.route({ ...job, action: "inspect" });
  b.context.document.querySelectorAll(
    'button[data-slot="sidebar-trigger"]',
  )[0].pressed = "true";
  await assert.rejects(
    b.route({ ...job, action: "hideSidebar" }),
    /Sidebar changed/,
  );
  b.context.location.origin = "https://example.org";
  await assert.rejects(b.route({ ...job, action: "inspect" }), /local T3/);
  assert.deepEqual(b.clicks, []);
});

test("status changes only invalidate activity-dependent hybrid replies", async () => {
  for (const action of [
    "draft",
    "showSidebar",
    "selectThread",
    "notice",
    "closeHelp",
  ]) {
    const b = sidebar();
    const job = { routing: "yes", request: "q" };
    await b.route({ ...job, action: "inspect" });
    const row = b.rows[1],
      original = row.getAttribute;
    row.getAttribute = function (attr) {
      const value = original.call(this, attr);
      return attr === "aria-label" ? value.replace("Input", "Working") : value;
    };
    const reply = b.route({ ...job, action, id: "two", text: "Original" });
    if (action === "selectThread" || action === "notice")
      await assert.rejects(reply, /Sidebar changed/);
    else await reply;
    if (action === "draft") assert.equal(b.editor.value, "Original");
    if (action === "showSidebar") assert.deepEqual(b.clicks, ["sidebar"]);
  }
});

test("failed routing holds the whole draft even after more dictation", async () => {
  const b = sidebar();
  const job = { routing: "yes", request: "q" };
  await b.route({ ...job, action: "inspect" });
  await b.route({
    ...job,
    action: "draft",
    text: "Switch back",
    fallback: "Offline",
  });
  assert.equal(b.badge(), "MAN");
  await b.route({ action: "draft", text: "Next sentence", token: "new" });
  await b.route({ action: "autoSend", token: "new" });
  assert.equal(b.editor.value, "Switch back Next sentence");
  assert.equal(b.sent(), 0);
});

test("cancellation and stale context suppress fallback drafts", async () => {
  for (const change of ["speech", "hold", "url", "focus", "app", "editor"]) {
    const b = sidebar();
    const job = { routing: "yes", request: "q" };
    await b.route({ ...job, action: "inspect" });
    if (change === "url") b.context.location.href = "/thread/2";
    else if (change === "focus") b.context.document.hasFocus = () => false;
    else if (change === "app")
      b.context.location.origin = "https://example.org";
    else if (change === "editor") b.editor.value = "Edited";
    else await b.route({ action: change });
    const reply = b.route({
      ...job,
      action: "draft",
      text: "Switch back",
      fallback: "Offline",
    });
    if (["speech", "hold"].includes(change)) await reply;
    else await assert.rejects(reply);
    assert.equal(b.editor.value, change === "editor" ? "Edited" : "");
    assert.equal(b.sent(), 0);
  }
});

test("continued speech supersedes model results and holds later text", async () => {
  const b = sidebar();
  b.setLabel("Send message");
  const job = { request: "q", routing: "yes" };
  await b.route({ ...job, action: "inspect" });
  await b.route({ action: "continuing", request: "q" });
  await b.route({ ...job, action: "showSidebar" });
  b.rows.reverse();
  b.rows[0].title = "Renamed";
  await b.route({
    ...job,
    action: "draft",
    joined: "yes",
    text: "First sentence. Second sentence.",
  });
  await b.route({ ...job, action: "hideDetails" });
  await b.route({ action: "draft", text: "Third.", token: "next" });
  await b.route({ action: "autoSend", token: "next" });
  assert.equal(b.editor.value, "First sentence. Second sentence. Third.");
  assert.equal(b.sent(), 0);
  assert.deepEqual(b.clicks, []);
  await b.route({ action: "send" });
  assert.equal(b.sent(), 1);
});

test("lost context blocks joining and any automatic send of remaining speech", async () => {
  for (const reason of ["focus", "entry", "input", "dialog", "tab"]) {
    const b = sidebar(),
      job = { request: "q", routing: "yes" };
    b.setLabel("Send message");
    await b.route({ ...job, action: "inspect" });
    await b.route({ action: "continuing", request: "q" });
    const doc = b.context.document,
      original = doc.querySelector;
    if (reason === "focus") doc.hasFocus = () => false;
    if (reason === "entry")
      b.context.navigation = { currentEntry: { key: "new" } };
    if (reason === "input") b.editor.input();
    if (reason === "dialog")
      doc.querySelector = (s) => (s.includes("dialog") ? {} : original(s));
    if (reason === "tab") vm.runInContext("interrupt()", b.context);
    const reply = b.route({
      ...job,
      action: "draft",
      joined: "yes",
      text: "Both",
    });
    if (reason === "tab") await reply;
    else await assert.rejects(reply);
    assert.equal(b.editor.value, "");
    doc.hasFocus = () => true;
    doc.querySelector = original;
    await b.route({ action: "draft", text: "Third", token: "next" });
    await b.route({ action: "autoSend", token: "next" });
    assert.equal(b.sent(), 0);
    assert.equal(b.badge(), "MAN");
  }
});

test("unusable sidebar degrades to manual dictation only on a verified composer", async () => {
  for (const reason of ["large", "layout", "size", "duplicate"]) {
    const b = sidebar(),
      job = { request: "q", routing: "yes" };
    if (reason === "large") b.rows.push(...Array(101).fill(b.rows[0]));
    if (reason === "layout") b.rows[0].querySelector = () => null;
    if (reason === "size") b.rows[0].title = "x".repeat(33000);
    if (reason === "duplicate") b.rows[1].dataset.sidebarRow = "one";
    await b.route({ ...job, action: "inspect" });
    assert.equal(b.messages[0].unavailable, true);
    assert.equal(b.messages[0].rows.length, 0);
    await b.route({
      ...job,
      action: "draft",
      fallback: "Sidebar unavailable.",
      text: "Original",
    });
    assert.equal(b.editor.value, "Original");
    assert.equal(b.badge(), "MAN");
    await assert.rejects(b.route({ action: "inspect", request: "ordinary" }));
  }
});

test("failed routing inspections notify the host and hold fresh dictation", async () => {
  for (const reason of ["modal", "focus", "tab", "unavailable"]) {
    const b = sidebar(),
      job = { request: "old", routing: "yes" };
    const doc = b.context.document,
      original = doc.querySelector;
    const tabs = b.context.chrome.tabs,
      query = tabs.query;
    if (reason === "modal")
      doc.querySelector = (s) => (s.includes("dialog") ? {} : original(s));
    if (reason === "focus") doc.hasFocus = () => false;
    if (reason === "tab") b.context.location.origin = "https://example.org";
    if (reason === "unavailable")
      tabs.query = async () => [{ id: 1, active: true }];
    const result = b.route({ ...job, action: "inspect" });
    if (reason === "unavailable") await result;
    else await assert.rejects(result);
    assert.deepEqual(JSON.parse(JSON.stringify(b.messages)), [
      { request: "old", abandoned: true },
    ]);
    doc.querySelector = original;
    doc.hasFocus = () => true;
    tabs.query = query;
    b.context.location.origin = "http://127.0.0.1:3773";
    await b.route({ ...job, action: "showSidebar" });
    await b.route({ action: "draft", text: "Fresh sentence", token: "unsafe" });
    await b.route({ action: "autoSend", token: "unsafe" });
    assert.equal(b.editor.value, "Fresh sentence");
    assert.equal(b.badge(), "MAN");
    assert.equal(b.sent(), 0);
    assert.deepEqual(b.clicks, []);
  }
});

test("inspection timeout or tab loss abandons only the pending request", async () => {
  for (const reason of ["focus", "timeout", "noise"]) {
    const b = sidebar(),
      job = { request: "old", routing: "yes" };
    await b.route({ ...job, action: "inspect" });
    if (reason === "noise")
      await b.route({ action: "continuing", request: "old" });
    if (reason === "focus") b.context.interrupt();
    else await b.tick();
    assert.equal(b.messages.at(-1).abandoned, true);
    assert.equal(b.messages.at(-1).request, "old");
    await b.route({ ...job, action: "draft", joined: "yes", text: "Stale" });
    await b.route({ ...job, action: "inspect", request: "new" });
    await b.route({ ...job, action: "showSidebar" });
    await b.route({ ...job, request: "new", action: "draft", text: "Fresh" });
    await b.tick();
    assert.equal(b.editor.value, "Fresh");
    assert.deepEqual(b.clicks, []);
    assert.equal(b.messages.filter((m) => m.abandoned).length, 1);
  }
});

test("focus loss during a pending tab lookup abandons before any rows", async () => {
  const b = sidebar(),
    tabs = b.context.chrome.tabs;
  let release;
  tabs.query = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const lookup = b.route({
    action: "inspect",
    routing: "yes",
    request: "early",
  });
  await new Promise(setImmediate);
  b.context.interrupt();
  release([{ active: true, id: 1, url: "http://127.0.0.1:3773/" }]);
  await lookup;
  assert.deepEqual(JSON.parse(JSON.stringify(b.messages)), [
    { request: "early", abandoned: true },
  ]);
});

test("Tab, menu choices and keyboard edits preserve a manual hold", async () => {
  for (const step of ["tab", "menu", "edit"]) {
    const b = step === "menu" ? menuBrowser() : completionBrowser(({ editor }) => {
      editor.value += " completion";
    });
    await b.route({ action: "draft", manual: "yes", text: "Review @router" });
    if (step === "tab") {
      await b.route({ action: "tabKey", token: "tab" });
      assert.equal(await b.context.dexterTab.done, true);
      assert.notEqual(b.badge(), "2s");
      await b.route({ action: "autoSend", token: "tab" });
    } else if (step === "menu") {
      b.menu.open = true;
      await b.route({ action: "draft", option: "2", text: "choose two" });
      assert.match(b.editor.value, /@tests\/router.py/);
    } else b.editor.value += " edited";
    await b.route({ action: "draft", text: "carefully", token: "more" });
    assert.match(b.editor.value, /carefully$/);
    assert.notEqual(b.badge(), "2s");
    await b.route({ action: "autoSend", token: "more" });
    assert.equal(b.sent(), 0);
  }
});

test("Tab cannot arm auto-send after unresolved speech", async () => {
  const b = completionBrowser(({ editor }) => {
    editor.value = "Suggested prompt";
  });
  vm.runInContext("unresolved = true", b.context);
  await b.route({ action: "tabKey", token: "tab" });
  assert.equal(await b.context.dexterTab.done, true);
  assert.equal(b.context.dexterDraft.manual, true);
  assert.notEqual(b.badge(), "2s");
  await b.route({ action: "autoSend", token: "tab" });
  assert.equal(b.sent(), 0);
});

test("an interrupted mention render keeps the hold without authorizing send", async () => {
  const b = menuBrowser();
  await b.route({ action: "draft", manual: "yes", text: "Review @router" });
  b.menu.open = true;
  b.rows[1].click = () => { b.menu.open = false; };
  await b.route({ action: "draft", option: "2", text: "choose two" });
  b.context.dexterTab.cancel();
  b.editor.value = "Review @tests/router.py ";
  assert.ok(b.run({ action: "send" }).failure);
  await b.route({ action: "draft", text: "carefully", token: "more" });
  assert.match(b.editor.value, /carefully$/);
  assert.notEqual(b.badge(), "2s");
  await b.route({ action: "autoSend", token: "more" });
  assert.equal(b.sent(), 0);
});

test("palette dictation preserves the draft and never schedules a send", async () => {
  const b = busyBrowser();
  b.setLabel("Submit message");
  await b.route({ action: "draft", text: "Keep this" });
  const doc = b.context.document;
  const query = doc.querySelector;
  doc.querySelector = (selector) =>
    selector.startsWith("dialog") ? {} : query(selector);
  const field = (doc.activeElement = {
    type: "search",
    matches: () => true,
    closest: () => null,
    checkVisibility: () => true,
    value: "Open old",
    selectionStart: 5,
  });
  doc.execCommand = (cmd, ui, value) => {
    assert.equal(cmd, "insertText");
    field.value = field.value.slice(0, field.selectionStart) + value;
    return true;
  };
  await b.route({ action: "draft", text: "issues", token: "search" });
  assert.equal(field.value, "Open issues");
  assert.equal(b.badge(), "ON");
  doc.querySelector = query;
  for (const action of ["send", "discard", "autoSend"])
    assert.match(b.run({ action }).failure, /composer/);
  b.editor.focus();
  await b.route({ action: "autoSend", token: "search" });
  assert.equal(b.sent(), 0);
  assert.equal(b.editor.value, "Keep this");
  await b.route({ action: "send" });
  assert.equal(b.sent(), 1);
});

test("unsupported fields cannot redirect dictation to chat", () => {
  for (const override of [
    { readOnly: true },
    { checkVisibility: () => false },
    { closest: () => ({}) },
    { type: "password" },
  ]) {
    const b = browser();
    b.context.document.activeElement = {
      type: "text",
      matches: () => true,
      closest: () => null,
      checkVisibility: () => true,
      ...override,
    };
    assert.match(
      b.run({ action: "draft", text: "Private" }).failure,
      /writable/,
    );
    assert.equal(b.editor.value, "");
  }
});

test("ordinary speech reaches focused web fields without a T3 composer", () => {
  for (const props of [
    { type: "text" },
    { type: "search" },
    { tagName: "TEXTAREA" },
    { type: "email", selectionStart: null },
    { type: "url" },
    { type: "tel" },
  ]) {
    const b = browser();
    const doc = b.context.document;
    b.context.location.origin = "https://example.org";
    doc.querySelector = () => null;
    const field = {
      matches: () => true,
      closest: () => null,
      checkVisibility: () => true,
      value: "",
      selectionStart: 0,
      ...props,
    };
    doc.activeElement = { shadowRoot: { activeElement: field } };
    doc.execCommand = (name, ui, text) => {
      assert.equal(name, "insertText");
      field.value = text;
      return true;
    };
    assert.equal(
      b.run({ action: "draft", text: "Open issues", token: "ignored" }),
      undefined,
    );
    assert.equal(field.value, "Open issues");
    assert.equal(b.context.dexterDraft, undefined);
  }
});

test("dictation uses the rich editor's selection, including in a same-origin frame", () => {
  const b = browser();
  const range = {
    cloneRange() {
      return this;
    },
    collapse() {},
    setStart() {},
    toString: () => "Find",
  };
  const frame = {
    activeElement: {
      isContentEditable: true,
      hasChildNodes: () => true,
      checkVisibility: () => true,
      closest: () => null,
      contains: () => true,
      getRootNode: () => frame,
    },
    getSelection: () => ({ rangeCount: 1, getRangeAt: () => range }),
    execCommand(name, ui, text) {
      this.inserted = text;
      return true;
    },
  };
  b.context.document.activeElement = {
    tagName: "IFRAME",
    contentDocument: frame,
  };
  b.run({ action: "draft", text: "issues" });
  assert.equal(frame.inserted, " issues");
  frame.activeElement.contains = () => false;
  assert.match(b.run({ action: "draft", text: "lost" }).failure, /caret/);
  b.context.document.activeElement.contentDocument = null;
  assert.match(b.run({ action: "draft", text: "blocked" }).failure, /embedded/);
  assert.equal(b.editor.value, "");
});

test("select that accepts T3 searches and focused issue rows only", () => {
  const b = browser();
  const c = b.context;
  const select = () => b.run({ action: "acceptSelection" });
  b.run({ action: "draft", text: "Keep this" });
  assert.ok(select().failure);
  c.KeyboardEvent = class {
    constructor(type, props) {
      Object.assign(this, props, { type });
    }
  };
  const events = [];
  const field = (c.document.activeElement = {
    checkVisibility: () => true,
    matches: (s) => s === "input",
    closest: () => ({}),
    dispatchEvent: (e) => events.push([e.type, e.key]),
  });
  select();
  field.closest = () => null;
  field.placeholder = "Search issues";
  c.location.pathname = "/issues";
  select();
  assert.deepEqual(events, [
    ["keydown", "Enter"],
    ["keydown", "Enter"],
  ]);
  let clicks = 0;
  const row = (c.document.activeElement = {
    checkVisibility: () => true,
    matches: (s) => s === 'button[type="button"]',
    innerText: "#11\nWindow switching",
    querySelectorAll() {
      return [{ textContent: this.innerText.split("\n")[0] }];
    },
    click: () => clicks++,
  });
  select();
  row.innerText = "Close issue";
  assert.ok(select().failure);
  row.innerText = "#10";
  c.location.origin = "https://example.org";
  assert.ok(select().failure);
  assert.equal(clicks, 1);
  assert.equal(b.sent(), 0);
  assert.equal(b.editor.value, "Keep this");
});

test("Enter requests one native key without changing focus or using Send", () => {
  const b = browser();
  b.run({ action: "draft", text: "Pending" });
  const target = (b.context.document.activeElement = {});
  assert.equal(b.run({ action: "enterKey" }), "\r");
  assert.equal(b.context.document.activeElement, target);
  assert.equal(b.sent(), 0);
  b.context.document.hasFocus = () => false;
  assert.match(b.run({ action: "enterKey" }).failure, /Focus Chrome/);
});

test("adjacent navigation leaves text intact and releases draft ownership", () => {
  for (const action of ["next", "previous"]) {
    const b = browser();
    b.run({ action: "draft", text: "Leave here" });
    b.context.KeyboardEvent = class {};
    b.editor.blur = () => {};
    b.editor.dispatchEvent = () => {};
    assert.equal(b.run({ action }), undefined);
    assert.equal(b.editor.value, "Leave here");
    assert.match(b.run({ action: "send" }).failure, /matching Dexter draft/);
  }
});

test("Cancel clears only the unchanged Dexter draft and stops auto-send", async () => {
  const b = busyBrowser();
  b.setLabel("Send message");
  await b.route({
    action: "draft",
    text: "Keep until cancelled",
    token: "revision",
  });
  const doc = b.context.document;
  let deleted = 0;
  b.editor.select = () => {};
  doc.execCommand = (cmd) => {
    assert.equal(cmd, "delete");
    deleted++;
    b.editor.value = "";
  };
  await b.route({ action: "cancel" });
  await b.route({ action: "autoSend", token: "revision" });
  assert.equal(b.sent(), 0);
  assert.equal(deleted, 1);
  assert.equal(b.editor.value, "");
  assert.equal(b.context.dexterDraft, null);
  b.editor.value = "Manual edit";
  await assert.rejects(b.route({ action: "cancel" }), /No matching/);
  assert.equal(deleted, 1);
});

test("Cancel dismisses live link hints before touching the draft", () => {
  const b = browser();
  b.run({ action: "draft", text: "Keep me" });
  b.context.document.activeElement = { matches: () => false, blur() {} };
  assert.equal(b.run({ action: "hints" }), "f");
  assert.equal(b.run({ action: "cancel" }), "!");
  assert.equal(b.editor.value, "Keep me");
  assert.equal(b.context.dexterDraft.text, "Keep me");
});

test("routing feedback interrupts sending without a sidebar inspection", async () => {
  const b = sidebar();
  let removed = 0;
  const box = { style: {}, setAttribute() {}, remove() { removed++; } };
  b.context.document.createElement = () => box;
  b.context.document.body = { append(node) { assert.equal(node, box); } };
  await b.route({ action: "draft", text: "Keep me", token: "old" });
  await b.route({ action: "feedback", text: "Repeat the title" });
  assert.equal(box.textContent, "Repeat the title");
  await b.route({ action: "feedback", text: "Try again" });
  assert.equal(removed, 1);
  await b.route({ action: "autoSend", token: "old" });
  assert.equal(b.sent(), 0);
  assert.equal(b.editor.value, "Keep me");
});
