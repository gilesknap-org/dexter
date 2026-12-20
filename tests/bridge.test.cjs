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
    assert.equal(b.editor.value, (prefix === "Typed" ? "Typed " : prefix) + "more");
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
