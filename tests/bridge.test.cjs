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
    location: { origin: "http://127.0.0.1:3773", href: "http://127.0.0.1:3773/" },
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

test("appending dictation does not report a keyboard edit", () => {
  const b = browser();
  b.run({ action: "draft", text: "Review", token: "first" });
  const prior = b.context.dexterDraft;
  b.context.document.execCommand = (_cmd, _ui, value) => {
    b.editor.value += value;
    b.editor.input();
  };
  b.run({ action: "draft", text: "the patch", token: "second" });
  assert.equal(b.editor.value, "Review the patch");
  assert.ok(!prior.edited);
  b.editor.input();
  assert.equal(b.context.dexterDraft.edited, true);
});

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
test("refuse a cross-thread send but accept a fresh explicit send after editing", () => {
  const b = browser();
  b.run({ action: "draft", text: "Test" });
  b.context.location.href = "/thread/2";
  b.run({ action: "send" });
  assert.equal(b.sent(), 0);
  b.context.location.href = "http://127.0.0.1:3773/";
  b.editor.value = "other";
  b.run({ action: "send" });
  assert.equal(b.sent(), 1);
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
  assert.equal(badge, "MAN");
  await route({ action: "autoSend", token: "test" });
  assert.equal(badge, "MAN");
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
  chrome.runtime.connectNative = (host) => {
    assert.equal(host, "org.gilesknap.dexter");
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
  assert.equal(badge, "MAN");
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
    assert.equal(b.badge(), "MAN");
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
  const insert = document.execCommand;
  document.execCommand = (...args) => {
    insert(...args);
    b.editor.selectionStart = b.editor.selectionEnd = b.editor.value.length;
  };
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
    b.run({ action: "skill", text: "pr-super-cycle" });
    assert.equal(b.editor.value, expected && expected + "pr-super-cycle");
    if (expected) b.editor.blur();
    b.run({ action: "composer", text: "/plan" });
    assert.ok(b.editor.value.endsWith("/plan"));
  }
});

test("T3 suggestion controls use the active or numbered row without auto-send", async () => {
  for (const choose of [
    { action: "tabKey", token: "tab" },
    { action: "draft", option: "highlighted", text: "Select." },
    { action: "draft", option: "2", text: "choose two" },
  ]) {
    const b = menuBrowser();
    b.editor.value = "Review";
    await b.route({ action: "composer", text: "@router" });
    b.menu.open = true;
    for (const option of ["next", "previous", "next"])
      await b.route({ action: "draft", option, text: option });
    assert.equal(b.menu.selected, 1);
    if (choose.option === "2") b.menu.selected = 0;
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
  await b.route({action: "draft", text: "Keep this draft here"});
  b.menu.open = true;
  await b.route({
    action: "draft",
    text: "Unrelated speech",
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
    text: "Choose thread one\n1. Speech in Dexter\n2. Speech in Audio",
    choices: "yes",
  });
  assert.equal(box.style.whiteSpace, "pre-line");
  assert.deepEqual(box.textContent.split("\n").slice(1), [
    "1. Speech in Dexter",
    "2. Speech in Audio",
  ]);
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
  assert.equal(b.badge(), "HLD");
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
    assert.equal(b.badge(), "HLD");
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
    assert.equal(b.badge(), "HLD");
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
    assert.equal(b.badge(), "HLD");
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
test("picker shows individual rows, trusted clicks and verified selection", async()=>{
 const b=sidebar(), c=b.context, buttons=[], requests=[];
 function element(tag){
   const n={style:{},setAttribute(){},attachShadow(){return element("root")},append(){},remove(){}};
   if(tag==="button")buttons.push(n);
   return n;
 }
 c.document.createElement=element;
 c.document.body={append(){}};
 c.chrome.runtime.sendMessage=async m=>{requests.push(m)};
 await b.route({action:"inspect",request:"A"});
 await b.route({action:"notice",request:"A",choices:"yes",options:JSON.stringify([["Speech","Dexter"]])});
 assert.equal(buttons.length,2);
 buttons[1].onclick({isTrusted:false});
 assert.equal(requests.length,0);
 buttons[1].onclick({isTrusted:true});
 assert.equal(requests[0].picked,1);
 c.onDecision(requests[0],{tab:{active:true},documentId:"d",frameId:0},()=>{});
 assert.equal(b.messages.at(-1).picked,1);
 await b.route({action:"inspect",request:"B",choice:"A"});
 await b.route({action:"selectThread",request:"B",id:"two"});
 assert.deepEqual(b.clicks,["two"]);
});
test("bare number uses the displayed picker only",async()=>{
 const b=sidebar(), c=b.context;
 const box={isConnected:true,remove(){this.isConnected=false}};
 c.dexterNotice={box,request:"q",count:3,expires:Date.now()+30000,url:c.location.href};
 await b.route({action:"draft",text:"Three.",pickerNumber:"3"});
 assert.equal(b.messages.at(-1).picked,3);
 assert.equal(b.messages.at(-1).request,"q");
 assert.equal(b.editor.value,"");
 await b.route({action:"cancel"});
 await b.route({action:"draft",text:"Three.",pickerNumber:"3"});
 assert.equal(b.editor.value,"Three.");
});
test("send feedback distinguishes blocked, queued and clicked",async()=>{
 const b=busyBrowser(), notices=[];
 b.editor.focus();
 b.context.document.createElement=()=>({style:{},setAttribute(){},remove(){}});
 b.context.document.body={append(el){notices.push(el.textContent)}};
 await assert.rejects(b.route({action:"send"}),/No matching/);
 assert.match(notices.at(-1),/Not sent/);
 await b.route({action:"draft",text:"test"});
 await b.route({action:"send"});
 assert.match(notices.at(-1),/busy/);
 b.setLabel("Send message");await b.tick();
 assert.match(notices.at(-1),/Clicked Send/);
 assert.equal(b.sent(),1);
});

test("select needs a highlighted suggestion and otherwise stays dictation outside the menu", async () => {
  const b = menuBrowser();
  const choice = { action: "draft", option: "highlighted", text: "Select" };
  await b.route(choice);
  assert.equal(b.editor.value, "Select");
  b.menu.open = true;
  b.menu.selected = -1;
  assert.ok(b.run(choice).failure);
  assert.equal(b.sent(), 0);
});

function warningBrowser() {
  const b = busyBrowser();
  const notices = [];
  b.context.document.createElement = () => ({ style: {}, setAttribute() {}, remove() {} });
  b.context.document.body = { append(el) { notices.push(el.textContent); } };
  return { ...b, notices };
}

test("worker warnings leave pending choices alone and normal status stays quiet", async () => {
  const b = warningBrowser();
  await b.route({ action: "wake" });
  await b.route({ action: "autoOn" });
  assert.deepEqual(b.notices, []);
  const picker = { box: { remove: () => assert.fail("picker dismissed") } };
  b.context.dexterNotice = picker;
  await b.route({ action: "blocked" });
  assert.equal(b.context.dexterNotice, picker);
  assert.deepEqual(b.notices, ["Shortcut blocked for safety"]);
  await b.route({ action: "continuing", request: "gone" });
  assert.match(b.notices.at(-1), /Original composer unavailable/);
});

test("page errors appear once and an invalid choice keeps the picker", async () => {
  const b = warningBrowser();
  const c = b.context;
  const box = { isConnected: true, remove: () => assert.fail("removed") };
  c.dexterNotice = { box, request: "q", count: 2, expires: Date.now()+30000, url: c.location.href };
  await b.route({action:"draft", text:"Three", pickerNumber:"3"}).catch(c.reportFailure);
  assert.deepEqual(b.notices, ["Choose a number shown in the list."]);
  assert.equal(b.editor.value, "");
  assert.equal(b.badge(), "?");
});

test("routing warnings explain held drafts without showing dictation", async () => {
  const b = warningBrowser();
  await b.route({ action: "draft", text: "private text", manual: "yes", fallback: "Routing unavailable." });
  assert.match(b.notices[0], /Routing unavailable.*Draft held/);
  assert.ok(!b.notices[0].includes("private text"));
  assert.equal(b.sent(), 0);
});

test("browser diagnostics stay out of popups and protected tabs are skipped", async () => {
  const b = warningBrowser();
  await b.context.reportFailure(Error("private details"));
  assert.match(b.notices[0], /active tab/);
  assert.ok(!b.notices[0].includes("private"));
  b.context.chrome.tabs.query = async () => [{ active: true, id: 1, url: "chrome://settings" }];
  await b.route({ action: "blocked" });
  assert.equal(b.notices.length, 1);
  assert.equal(b.badge(), "BLK");
});

test("an unexpected manual hold interrupts automatic sending just once per draft", async () => {
  const b = warningBrowser();
  for (const text of ["First", "More"])
    await b.route({ action: "draft", manual: "yes", automatic: "on", text });
  assert.equal(b.notices.length, 1);
  assert.match(b.notices[0], /possible command.*Draft held/);
  assert.equal(b.editor.value, "First More");
});

test("suggestion mode blocks speech, model inspection, navigation and native keys", async () => {
  const b = menuBrowser();
  const c = b.context, messages = [], notices = [];
  c.nativePort.postMessage = msg => messages.push(msg);
  c.setTimeout = () => 0;
  c.document.createElement = () => ({style:{}, setAttribute(){}, remove(){}});
  c.document.body = {append(el){notices.push(el.textContent)}};
  b.menu.open = true;
  b.editor.value = "@router";
  for (const command of [
    {action:"draft", text:"ignore me", token:"old"},
    {action:"inspect", routing:"yes", request:"model"},
    {action:"inspect", request:"sidebar"},
    {action:"nextTab"}, {action:"next"}, {action:"discard"},
    {action:"keyChord", text:"key:LEFTCTRL+X"},
    {action:"autoSend", token:"old"},
  ]) await b.route(command);
  assert.equal(b.editor.value, "@router");
  assert.equal(b.menu.open, true);
  assert.equal(b.sent(), 0);
  assert.match(notices[0], /Suggestions open/);
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [
    {request:"model", choosing:true}, {request:"sidebar", choosing:true},
  ]);
  await b.route({action:"keyChord", text:"key:ESC"});
  assert.equal(b.menu.open, false);
  b.editor.value = "";
  await b.route({action:"draft", text:"continue", token:"new"});
  assert.equal(b.badge(),"2s");
});

test("bare positions respect loading, empty, disabled and missing rows", async () => {
  const b = menuBrowser();
  b.menu.open = true;
  b.editor.value = "@router";
  const drawer = b.context.document.querySelector('[data-composer-command-drawer="true"]');
  const two = {action:"draft", pickerNumber:"2", text:"Two"};
  drawer.getAttribute = () => "true";
  assert.match(b.run(two).failure, /loading/);
  drawer.getAttribute = () => null;
  b.rows[1].disabled = true;
  assert.ok(b.run(two).failure);
  b.rows[1].disabled = false;
  assert.ok(b.run({...two, option:"3"}).failure);
  assert.equal(b.editor.value,"@router");
  await b.route(two);
  assert.equal(b.editor.value,"@tests/router.py ");
  assert.equal(b.menu.open,false);
});

function filterBrowser(model) {
  const b = menuBrowser(model);
  const e = b.editor;
  e.setSelectionRange = (start,end) => {
    e.selectionStart = start;
    e.selectionEnd = end;
  };
  b.context.document.execCommand = (_, __, value) => {
    const start = e.selectionStart;
    e.value = e.value.slice(0,start) + value + e.value.slice(e.selectionEnd);
    e.setSelectionRange(start + value.length, start + value.length);
  };
  return b;
}

const filterSpeech = {action:"draft", text:"Filter speech", filterFile:"speech", filterSlug:"speech"};

test("repeated queries and filter replace only the final owned query, even with zero results", async () => {
  for (const [action, prefix, model] of [
    ["composer","@"], ["composer","/"], ["skill","$","GPT-5"], ["skill","/","Claude"],
  ]) {
    const b = filterBrowser(model);
    const before = "Previous @router and /plan";
    const query = name => ({action, text:(action==="skill" ? "" : prefix) + name});
    b.editor.value = before;
    await b.route(query("router"));
    b.menu.open = true;
    b.rows.length = 0;
    await b.route(query("other"));
    assert.equal(b.editor.value, before+" "+prefix+"other");
    await b.route(filterSpeech);
    assert.equal(b.editor.value, before+" "+prefix+"speech");
    assert.equal(b.menu.open,true);
    assert.equal(b.sent(),0);
  }
});

test("stale or unowned filters cannot edit composer text", () => {
  for (const change of [
    b => b.editor.selectionStart--,
    b => b.editor.value += " ",
    b => b.context.location.href += "/new",
    b => b.context.navigation = {currentEntry:{key:"new"}},
    b => b.editor.input(),
    b => b.editor.blur(),
    b => b.context.document.activeElement = null,
    b => b.context.dexterQuery = null,
    b => b.context.dexterQuery.editor = {},
  ]) {
    const b = filterBrowser();
    b.run({action:"composer", text:"@router"});
    b.menu.open = true;
    assert.ok(b.run({action:"composer",text:"/plan"}).failure);
    change(b);
    const before = b.editor.value;
    assert.ok(b.run(filterSpeech).failure);
    assert.equal(b.editor.value,before);
    assert.equal(b.menu.open,true);
  }
});

test("rich text filtering changes only the trailing text node and rejects a replaced node", () => {
  const b = menuBrowser();
  const e = b.editor, c = b.context;
  const prior = "Keep @router";
  delete e.value;
  e.matches = () => false;
  e.innerText = prior;
  const node = {
    nodeType: 3, parentNode: e, parentElement: {closest: () => null}, data: "",
    get length() { return this.data.length; },
  };
  e.nodeType = 1;
  e.lastChild = node;
  e.contains = n => n === node;
  const selection = {
    isCollapsed: true, anchorNode: node, anchorOffset: 0,
    removeAllRanges() {}, addRange(range) { this.range = range; },
  };
  c.getSelection = () => selection;
  c.document.createRange = () => ({
    selectNodeContents(editor) { assert.equal(editor, e); }, collapse() {},
    setStart(n, offset) { assert.equal(n, node); this.start = offset; },
    setEnd(n, offset) { assert.equal(n, node); this.end = offset; },
  });
  c.document.execCommand = (_, __, value) => {
    const range = selection.range;
    node.data = node.data.slice(0,range.start ?? node.length) + value +
      node.data.slice(range.end ?? node.length);
    selection.anchorOffset = node.length;
    e.innerText = prior + node.data;
  };
  b.run({action:"composer", text:"@router"});
  b.menu.open = true;
  assert.equal(b.run(filterSpeech).choosing,true);
  assert.equal(e.innerText, prior+" @speech");
  b.run({action:"cancel"});
  assert.equal(node.data, "");
  assert.equal(e.innerText, prior);
  b.run({action:"composer", text:"@speech"});
  b.menu.open = true;
  selection.anchorNode = {...node};
  assert.match(b.run({action:"composer", text:"@other"}).failure,/Query changed/);
  assert.equal(e.innerText, prior+" @speech");
});

test("voice selection replaces ordinary speech, clears and restores exact draft on cancel", async () => {
  for (const prefix of ["@", "/"]) {
    for (const original of ["", "Keep @prior", "Keep @prior  ", "Keep @prior\n"]) {
      const b = filterBrowser();
      b.editor.value = original;
      const base = original + (/\S$/.test(original) ? " " : "");
      await b.route({action:"composer",text:prefix});
      assert.equal(b.editor.value,base+prefix);
      for (const term of ["router", "speech", "", "router"]) {
        b.menu.open = term === "router";
        await b.route({action:"draft",text:term || "Clear",filterFile:term,filterSlug:term,token:"never"});
        await b.route({action:"autoSend",token:"never"});
        assert.equal(b.editor.value,base+prefix+term);
        assert.notEqual(b.badge(),"2s");
      }
      await b.route(prefix === "@" ? {action:"cancel"} : {action:"keyChord",text:"key:ESC"});
      assert.equal(b.editor.value,original);
      assert.equal(b.menu.open,false);
      assert.equal(b.context.dexterQuery,null);
      assert.equal(b.context.dexterDraft,null);
      assert.equal(b.sent(),0);
    }
  }
});

test("owned query consumes an inspection locally even without a rendered drawer", async () => {
  const b = filterBrowser(), messages = [];
  b.context.nativePort.postMessage = m => messages.push(m);
  await b.route({action:"draft",text:"Review",token:"old"});
  await b.route({action:"composer",text:"@router"});
  await b.route({action:"inspect",routing:"yes",request:"test",filterFile:"open-sidebar",filterSlug:"open-sidebar"});
  assert.equal(b.editor.value,"Review @open-sidebar");
  assert.deepEqual(JSON.parse(JSON.stringify(messages)),["send-cancelled",{request:"test",choosing:true}]);
  await assert.rejects(b.route({action:"send"}),/Suggestions open/);
  await b.route({action:"cancel"});
  assert.equal(b.editor.value,"Review");
  await b.route({action:"autoSend",token:"old"});
  assert.equal(b.sent(),0);
  await b.route({action:"send"});
  assert.equal(b.sent(),1);
});

function editingBrowser() {
  const b = warningBrowser();
  b.editor.focus();
  b.editor.select = () => {};
  const insert = b.context.document.execCommand;
  b.context.document.execCommand = (name, ...args) => {
    if (name === "delete") b.editor.value = "";
    else insert(name, ...args);
  };
  b.context.chrome.runtime.sendMessage = async message =>
    b.context.onDecision(message, {tab:{id:1},documentId:"original",frameId:0}, () => {});
  return b;
}

test("manual input cancels auto-send even after restoring identical text", async () => {
  const b = editingBrowser();
  b.setLabel("Send message");
  await b.route({action:"draft",text:"Original",automatic:"on",token:"one"});
  b.editor.value = "edited";
  b.editor.input();
  b.editor.value = "Original";
  assert.equal(b.badge(),"HLD");
  await b.route({action:"autoSend",token:"one"});
  await b.route({action:"draft",text:"plus more",automatic:"on",token:"two"});
  assert.equal(b.badge(),"HLD");
  assert.equal(b.editor.value,"Original plus more");
  await b.route({action:"autoSend",token:"two"});
  assert.equal(b.sent(),0);
  await b.route({action:"send"});
  assert.equal(b.sent(),1);
  b.editor.value = "";
  await b.route({action:"draft",text:"A completely new message",token:"new"});
  assert.equal(b.badge(),"2s");
  await b.route({action:"autoSend",token:"new"});
  assert.equal(b.sent(),2);
});

test("busy explicit send binds keyboard text, focus, entry and revision", async () => {
  for (const change of ["none","edit","entry","blur","url","spaces"]) {
    const b = editingBrowser();
    b.editor.value = "Keyboard text";
    await b.route({action:"send"});
    assert.equal(b.badge(),"BSY");
    if (change === "edit") {
      b.editor.input();
      assert.equal(b.badge(),"HLD");
    }
    if (change === "entry") b.context.navigation = {currentEntry:{key:"other"}};
    if (change === "blur") b.context.document.activeElement = null;
    if (change === "url") b.context.location.href += "another";
    if (change === "spaces") b.editor.value += " ";
    b.setLabel("Submit message");
    await b.tick();
    await b.tick();
    assert.equal(b.sent(),Number(change === "none"));
  }
});

test("explicit send rejects stale destination, empty, unfocused or ambiguous composer", async () => {
  for (const change of ["empty","location","focus","duplicate","confirmation"]) {
    const b = editingBrowser();
    b.setLabel("Send message");
    b.editor.value = change === "empty" ? "  " : "Typed";
    if (change === "location") b.context.location.href += "other";
    if (change === "focus") b.context.document.activeElement = null;
    if (change === "duplicate") b.context.document.querySelectorAll = () => [{},{}];
    if (change === "confirmation") b.context.dexterPrompt = {};
    await assert.rejects(b.route({action:"send"}));
    assert.equal(b.sent(),0);
  }
});

test("edited text needs one fresh, document-bound discard confirmation", async () => {
  for (const change of ["none","cancel","expiry","edit","thread","focus","other"]) {
    const b = editingBrowser();
    await b.route({action:"draft",text:"Original"});
    b.editor.value = "Keep me";
    b.editor.input();
    await b.route({action:"discard"});
    assert.equal(b.editor.value,"Keep me");
    assert.equal(b.badge(),"CFM");
    assert.match(b.notices.at(-1),/Confirm discard/);
    if (change === "edit") b.editor.input();
    if (change === "cancel") await b.route({action:"cancel"});
    if (change === "expiry") await b.tick();
    if (change === "thread") b.context.location.href += "new";
    if (change === "focus") b.context.document.activeElement = null;
    if (change === "other") await b.route({action:"hold"});
    if (["thread","focus"].includes(change)) await assert.rejects(b.route({action:"confirmDiscard"}));
    else await b.route({action:"confirmDiscard"});
    assert.equal(b.editor.value,change === "none" ? "" : "Keep me");
    b.editor.value = "Another draft";
    await b.route({action:"confirmDiscard"});
    assert.equal(b.editor.value,"Another draft");
  }
});

test("a selected suggestion keeps a mixed draft manual", async () => {
  const b = filterBrowser();
  b.editor.value = "Typed";
  await b.route({action:"composer",text:"@router"});
  b.menu.open = true;
  await b.route({action:"draft",option:"highlighted",text:"select"});
  await b.route({action:"draft",text:"more",token:"new"});
  assert.equal(b.badge(),"HLD");
  await b.route({action:"autoSend",token:"new"});
  assert.equal(b.sent(),0);
});

function proseMirrorBrowser(before) {
  const b = menuBrowser();
  const e = b.editor, c = b.context;
  delete e.value;
  e.matches = () => false;
  e.nodeType = 1;
  const p = {nodeType:1, parentNode:e, getAttribute:()=>null};
  const br = {nodeName:"BR",nodeType:1,parentNode:p,
    classList:{contains:name=>name==="ProseMirror-trailingBreak"}};
  const priorMention = {nodeType:1,parentNode:p,getAttribute:()=>"false"};
  const selection = {
    isCollapsed:true, removeAllRanges(){}, addRange(range){this.range=range;},
  };
  c.getSelection = () => selection;
  e.lastChild = p;
  e.contains = n => n === p || p.childNodes.includes(n);
  let suffix = "";
  function render(placeholder, caret) {
    const node = {nodeType:3, data:suffix, parentNode:p};
    const marker = {nodeType:3, data:"\u200b", parentNode:p, previousSibling:node};
    node.nextSibling = marker;
    marker.nextSibling = placeholder ? br : null;
    br.previousSibling = marker;
    p.lastChild = placeholder ? br : marker;
    p.childNodes = [priorMention,node,marker,...(placeholder ? [br] : [])];
    e.innerText = before + suffix + marker.data + (placeholder ? "\n" : "");
    selection.anchorNode = caret ? p : null;
    selection.anchorOffset = 2;
  }
  render(!before.trim() || before.endsWith("\n"),true);
  c.document.createRange = () => ({
    selectNodeContents(){}, collapse(){},
    setStart(n, offset) { assert.equal(n,p.childNodes[1]); this.start=offset; },
    setEnd(n, offset) { assert.equal(n,p.childNodes[1]); this.end=offset; },
  });
  c.document.execCommand = (cmd, _, text) => {
    const r = selection.range;
    suffix = suffix.slice(0,r.start ?? suffix.length) + (cmd === "delete" ? "" : text) +
      suffix.slice(r.end ?? suffix.length);
    render(true,false);
  };
  return {...b, settle:()=>render(false,true), value:()=>before+suffix, p, selection};
}

test("ProseMirror empty, new line and inline searches survive delayed caret and node replacement", async () => {
  for (const before of ["", "Review @prior\n", "Review @prior", "Review @prior  "]) {
    for (const opener of ["@", "@router", "/", "/plan"]) {
      const b = proseMirrorBrowser(before);
      const prefix = opener[0], sep = /\S$/.test(before) ? " " : "";
      await b.route({action:"composer",text:opener});
      assert.equal(b.value(),before+sep+opener);
      b.menu.open = true;
      for (const term of opener.length === 1 ? ["router","speech"] : ["speech"]) {
        b.settle();
        await b.route({...filterSpeech,filterFile:term,filterSlug:term,text:term});
        assert.equal(b.value(),before+sep+prefix+term);
      }
      b.settle();
      await b.route({action:"cancel"});
      assert.equal(b.value(),before);
      assert.equal(b.menu.open,false);
      assert.equal(b.sent(),0);
    }
  }
});

test("rich search never adopts a manual query, moved caret or protected mention", () => {
  for (const invalidate of [
    b => b.editor.beforeinput(),
    b => b.editor.input(),
    b => b.editor.blur(),
    b => b.selection.anchorOffset = 1,
    b => b.p.getAttribute = () => "false",
    b => b.context.location.href += "changed",
    b => b.context.dexterQuery = null,
  ]) {
    const b = proseMirrorBrowser("Keep @prior\n");
    b.run({action:"composer",text:"@router"});
    b.settle();
    b.menu.open = true;
    invalidate(b);
    assert.ok(b.run(filterSpeech).failure);
    b.run({action:"cancel"});
    assert.equal(b.value(),"Keep @prior\n@router");
  }
});

test("Cancel handles only one of confirmation, picker, help, hints and draft", async () => {
  const b = editingBrowser(), c = b.context;
  await b.route({action:"draft",text:"Keep me"});
  const help = {open:true,close(){this.open=false;}};
  c.dexterHelp = {dialog:help};
  c.dexterNotice = {request:"list",box:{remove(){}}};
  c.dexterHints = {url:c.location.href,time:Date.now()};
  await b.route({action:"cancel"});
  assert.equal(c.dexterNotice,null);
  assert.ok(help.open);
  await b.route({action:"cancel"});
  assert.ok(!help.open && c.dexterHints);
  c.document.activeElement = {matches:()=>false};
  assert.equal(b.run({action:"cancel"}),"!");
  assert.equal(b.editor.value,"Keep me");
  b.editor.focus();
  await b.route({action:"cancel"});
  assert.equal(b.editor.value,"");
  const prompt = promptBrowser();
  await prompt.route({action:"draft",text:"Keep me"});
  await prompt.show();
  await prompt.route({action:"cancel"});
  assert.equal(prompt.messages.at(-1),"dismiss:abc");
  assert.equal(prompt.editor.value,"Keep me");
});

test("idle Cancel is quiet and stale destinations or focus never discard", async () => {
  const b = editingBrowser();
  await b.route({action:"cancel"});
  await b.route({action:"draft",text:"Original"});
  b.context.document.activeElement = null;
  await b.route({action:"cancel"});
  b.editor.focus();
  b.context.location.href += "other";
  await b.route({action:"cancel"});
  b.context.location.origin = "https://example.org";
  b.run({action:"cancel"});
  assert.equal(b.editor.value,"Original");
  assert.deepEqual(b.notices,[]);
});

test("Cancel discards a voice draft after file selection and asks before deleting mixed content", async () => {
  for (const typed of ["","Review"]) {
    const b = filterBrowser();
    b.editor.value = typed;
    b.editor.select = () => b.editor.setSelectionRange(0,b.editor.value.length);
    const insert = b.context.document.execCommand;
    b.context.document.execCommand = (cmd,ui,value) => insert(cmd,ui,cmd==="delete" ? "" : value);
    await b.route({action:"composer",text:"@router"});
    b.menu.open = true;
    await b.route({action:"draft",option:"highlighted",text:"Select"});
    const accepted = b.editor.value;
    assert.match(accepted,/@router.py/);
    await b.route({action:"cancel"});
    if (typed) {
      assert.equal(b.badge(),"CFM");
      await b.route({action:"cancel"});
      assert.equal(b.editor.value,accepted);
      await b.route({action:"cancel"});
      await b.route({action:"confirmDiscard"});
    }
    assert.equal(b.editor.value,"");
  }
});

test("Wait keeps the draft and Cancel discards it, both stop queued and automatic sends", async () => {
  for (const action of ["hold","cancel"]) for (const busy of [false,true]) {
    const b = editingBrowser();
    await b.route({action:"draft",text:"Message",token:"old"});
    if (busy) await b.route({action:"autoSend",token:"old"});
    await b.route({action});
    b.setLabel("Send message");
    await b.tick();
    await b.route({action:"autoSend",token:"old"});
    assert.equal(b.sent(),0);
    assert.equal(b.editor.value,action==="hold" ? "Message" : "");
  }
});

test("manual and automatic holds give one explanatory toast per draft without moving focus", async () => {
  for (const automatic of ["on","off"]) {
    const b = editingBrowser();
    for (const text of ["first","second"])
      await b.route({action:"draft",text,automatic,manual:"yes",fallback:"Routing unavailable."});
    assert.equal(b.notices.length,1);
    assert.match(b.notices[0], /Routing unavailable.*Say “Send it” to send/);
    assert.match(b.notices[0],automatic==="on" ? /Auto-send stays on/ : /Manual sending is on/);
    assert.equal(b.badge(),"HLD");
    assert.equal(b.context.document.activeElement,b.editor);
  }
});

test("manual Tab completion shows a hold toast after acceptance only", async () => {
  const b = completionBrowser(({editor})=>{editor.value += " completion";});
  b.editor.value = "Typed";
  const notices = [];
  b.context.document.createElement = () => ({style:{},setAttribute(){},remove(){}});
  b.context.document.body = {append(el){notices.push(el.textContent);}};
  const timeout = b.context.setTimeout;
  b.context.setTimeout = (fn,ms) => ms===5500 ? 0 : timeout(fn,ms);
  await b.route({action:"tabKey",automatic:"off"});
  assert.equal(b.badge(),"HLD");
  assert.match(notices[0],/Keyboard edits.*Say “Send it” to send.*Manual sending/);
  await b.route({action:"draft",text:"more"});
  assert.equal(notices.length,1);
  assert.equal(b.context.document.activeElement,b.editor);
});

function sentenceBrowser() {
  const b = editingBrowser();
  const messages = [];
  b.context.connection = {postMessage:m=>messages.push(m)};
  vm.runInContext("port=connection", b.context);
  b.setLabel("Send message");
  const dictate = (token, text="I agree with that.") => b.route({
    action:"draft",text,token,automatic:"on",sentence:"yes",
  });
  const approve = token => b.route({action:"autoSend",token,checked:"yes"});
  return {...b,messages,dictate,approve};
}

test("Qwen requires the checked silence event, uses only opaque context IDs and sends once", async () => {
  const b = sentenceBrowser();
  await b.dictate("a","I was thinking that.");
  assert.equal(b.badge(),"2s");
  await b.route({action:"autoSend",token:"a"});
  assert.equal(b.sent(),0);
  await b.route({action:"sentenceWait",token:"a",reason:"unfinished"});
  assert.equal(b.badge(),"AUT");
  await b.approve("a");
  await b.dictate("b","We should do it.");
  assert.deepEqual(JSON.parse(JSON.stringify(b.messages)), [
    {sentence:"a",prior:""}, {sentence:"b",prior:"a"},
  ]);
  await b.approve("a");
  assert.equal(b.sent(),0);
  await b.approve("b");
  await b.approve("b");
  assert.equal(b.sent(),1);
  assert.equal(b.badge(),"AUT");
});

test("routed plain questions can be checked and routed failures remain held", async () => {
  for (const fallback of [undefined,"Routing unavailable."]) {
    const b = sidebar();
    const job = {routing:"yes",request:"q"};
    await b.route({...job,action:"inspect",automatic:"on"});
    await b.route({...job,action:"draft",text:"What do you think of this?",sentence:"yes",token:"a",fallback});
    assert.equal(b.badge(),fallback ? "HLD" : "2s");
    assert.equal(b.messages.some(m=>m.sentence==="a"),!fallback);
  }
});

test("Qwen replies cannot send after interruption, focus loss, edits, timeout or mode change", async () => {
  for (const stop of [
    b=>b.route({action:"hold"}), b=>b.route({action:"speech"}),
    b=>b.route({action:"cancel"}), b=>b.route({action:"autoOff"}),
    b=>b.route({action:"sleep"}), b=>b.context.interrupt(),
    b=>b.editor.input(), b=>b.editor.blur(),
    b=>b.route({action:"sentenceWait",token:"a",reason:"unavailable"}),
  ]) {
    const b = sentenceBrowser();
    await b.dictate("a");
    await stop(b);
    await b.approve("a");
    assert.equal(b.sent(),0);
  }
});

test("busy checked sends respect new speech, keyboard edits and blur before retry", async () => {
  for (const stop of [b=>b.editor.input(), b=>b.editor.blur(), b=>b.route({action:"speech"})]) {
    const b = sentenceBrowser();
    b.setLabel("Queue message");
    await b.dictate("a");
    await b.approve("a");
    assert.equal(b.badge(),"BSY");
    await stop(b);
    b.setLabel("Send message");
    await b.tick();
    assert.equal(b.sent(),0);
  }
});

test("mixed drafts never ask for Qwen approval, explicit send restores global mode",async()=>{
  for (const automatic of ["on","off"]) {
    const b = sentenceBrowser();
    b.editor.value = "Keyboard";
    await b.route({action:"draft",text:"More",token:"test",sentence:"yes",automatic});
    assert.equal(b.badge(),"HLD");
    assert.equal(b.messages.length,0);
    await b.route({action:"send"});
    assert.equal(b.sent(),1);
    assert.equal(b.badge(),automatic==="on" ? "AUT" : "MAN");
  }
});

test("temporary badge timeout restores mode and cannot overwrite a newer state",async()=>{
  const b = sentenceBrowser();
  await b.route({action:"autoOn"});
  await b.route({action:"blocked"});
  await b.tick();
  assert.equal(b.badge(),"AUT");
  await b.route({action:"blocked"});
  await b.route({action:"sleep"});
  await b.tick();
  assert.equal(b.badge(),"ZZ");
  await b.route({action:"wake",automatic:"off"});
  assert.equal(b.badge(),"MAN");
  await b.route({action:"blocked"});
  await b.dictate("a");
  await b.tick();
  assert.equal(b.badge(),"2s");
  await b.route({action:"speech"});
  assert.equal(b.badge(),"AUT");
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
  assert.ok(b.run({ action: "autoSend", token: "stale" }).failure);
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
  assert.equal(b.badge(), "MAN");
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
  await b.route({ action: "cancel" });
  assert.equal(b.badge(), "CFM");
  assert.equal(b.editor.value, "Manual edit");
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

test("Tab cannot bypass a missing or negative Qwen verdict", async () => {
  for (const reason of ["unfinished", "unavailable"]) {
    const b = completionBrowser(({ editor }) => {
      editor.value += " we should do it.";
    });
    const post = b.context.nativePort.postMessage;
    b.context.nativePort.postMessage = msg => {
      if (msg.sentence !== "a") post(msg);
    };
    await b.route({
      action: "draft", text: "I was thinking that", token: "a",
      automatic: "on", sentence: "yes",
    });
    assert.equal(b.badge(), "2s");
    await b.route({ action: "sentenceWait", token: "a", reason });
    await b.route({ action: "tabKey", token: "tab" });
    assert.equal(await b.context.dexterTab.done, true);
    assert.equal(b.badge(), "HLD");
    await b.route({ action: "autoSend", token: "tab" });
    assert.equal(b.sent(), 0);
    await b.route({ action: "send" });
    assert.equal(b.sent(), 1);
  }
});

test("a menu pick or cancellation cannot clear a pending sentence check", async () => {
  for (const prefix of ["@", "/"]) {
    for (const cancel of [false, true]) {
      const b = filterBrowser();
      const messages = [];
      b.context.nativePort.postMessage = msg => {
        if (msg === "\t") {
          b.editor.keydown({ key: "Tab", isTrusted: true, defaultPrevented: true });
          b.editor.value += " and";
        } else messages.push(msg);
      };
      await b.route({
        action: "draft", text: "Please look at", token: "a",
        automatic: "on", sentence: "yes",
      });
      await b.route({ action: "sentenceWait", token: "a", reason: "unfinished" });
      await b.route({ action: "composer", text: prefix });
      b.menu.open = true;
      await b.route(filterSpeech);
      assert.equal(b.editor.value, "Please look at " + prefix + "speech");
      b.rows[1].click = () => {
        b.menu.open = false;
        b.editor.value += ".py ";
      };
      await b.route(cancel ? { action: "cancel" } :
        { action: "draft", option: "2", text: "choose two" });
      assert.equal(b.editor.value, cancel ? "Please look at" : "Please look at " + prefix + "speech.py ");
      await b.route({ action: "tabKey", token: "tab" });
      assert.equal(await b.context.dexterTab.done, true);
      assert.equal(b.badge(), "HLD");
      assert.equal(b.context.dexterDraft.sentenceId, "a");
      assert.equal(b.context.dexterDraft.token, undefined);
      await b.route({ action: "autoSend", token: "tab" });
      assert.equal(b.sent(), 0);
    }
  }
});

test("dictation after a file pick resumes the previous Qwen context without its token", async () => {
  const b = menuBrowser();
  const messages = [];
  b.context.nativePort.postMessage = msg => messages.push(msg);
  const dictate = (token, text) => b.route({
    action: "draft", text, token, automatic: "on", sentence: "yes",
  });
  await dictate("first", "Please look at");
  await b.route({ action: "sentenceWait", token: "first", reason: "unfinished" });
  await b.route({ action: "composer", text: "@router" });
  b.menu.open = true;
  await b.route({ action: "draft", option: "2", text: "choose two" });
  assert.match(b.editor.value, /@tests\/router\.py/);
  assert.equal(b.context.dexterDraft.token, undefined);
  await dictate("second", "and review the changes.");
  assert.equal(messages.at(-1).prior, "first");
  assert.equal(messages.at(-1).sentence, "second");
  await b.route({ action: "autoSend", token: "first", checked: "yes" });
  assert.equal(b.sent(), 0);
});

test("tab navigation with the address bar focused still respects open menus", async () => {
  const b = menuBrowser();
  const { chrome, document } = b.context;
  document.hasFocus = () => false;
  chrome.tabs.query = async () => [
    { id: 1, active: true, url: "http://127.0.0.1:3773/" },
    { id: 2 }, { id: 3 },
  ];
  const selected = [];
  chrome.tabs.update = async id => selected.push(id);
  await b.route({ action: "nextTab" });
  await b.route({ action: "prevTab" });
  b.menu.open = true;
  await b.route({ action: "nextTab" });
  assert.deepEqual(selected, [2, 3]);
  assert.ok(b.run({ action: "draft", text: "blocked" }).failure);
});

test("unheard feedback leaves Tab capture alone", async () => {
  const b = completionBrowser(({ editor, run }) => {
    run({ action: "unheard" });
    editor.value = "Suggested prompt";
  });
  await b.route({ action: "tabKey" });
  assert.equal(await b.context.dexterTab.done, true);
  assert.equal(b.sent(), 0);
});

test("a checked send dropped on a different tab releases the native gate", async () => {
  const b = sentenceBrowser();
  await b.dictate("a");
  b.context.chrome.tabs.query = async () => [{ id: 2, active: true }];
  await b.approve("a");
  assert.equal(b.messages.at(-1), "send-cancelled");
  assert.equal(b.sent(), 0);
});

test("late checked send after interruption releases busy only for its revision", async () => {
  const b = sentenceBrowser();
  await b.dictate("a");
  b.context.interrupt();
  b.messages.length = 0;
  await b.approve("a");
  await b.approve("a");
  assert.deepEqual(b.messages, ["send-cancelled"]);
  await b.dictate("b");
  await b.approve("a");
  assert.equal(b.messages.at(-1).sentence, "b");
  await b.approve("b");
  assert.equal(b.sent(), 1);
});

test("a stale dispatch cannot cancel a newer checked send in flight", async () => {
  const b = sentenceBrowser();
  const tabs = b.context.chrome.tabs;
  const query = tabs.query;
  const delays = [];
  const delay = () => new Promise(resolve => delays.push(() => resolve(query())));
  await b.dictate("a");
  tabs.query = delay;
  const first = b.approve("a");
  await new Promise(setImmediate);
  tabs.query = query;
  await b.dictate("b");
  tabs.query = delay;
  const second = b.approve("b");
  await new Promise(setImmediate);
  delays[0]();
  await first;
  assert.equal(b.messages.at(-1).sentence, "b");
  delays[1]();
  await second;
  assert.equal(b.sent(), 1);
});

test("unheard audio outside Chrome does not report a send failure", async () => {
  const b = sentenceBrowser();
  b.context.chrome.windows.getLastFocused = async () => ({ focused: false });
  await b.route({ action: "unheard" });
  assert.deepEqual(b.messages, []);
});
