const {spawn, execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {setTimeout: sleep} = require('node:timers/promises');

assert.equal(process.env.WAYLAND_DISPLAY, 'dexter-test');
assert.ok(process.env.DEXTER_TEST_BUS);
assert.equal(process.env.DBUS_SESSION_BUS_ADDRESS, process.env.DEXTER_TEST_BUS);
assert.match(process.env.HOME, /^\/tmp\/dexter-focus\.[a-zA-Z0-9]{10}$/);
assert.equal(process.env.XDG_RUNTIME_DIR, process.env.HOME + '/run');
process.exitCode = 1;
const chrome = spawn('google-chrome', [
    '--ozone-platform=wayland', '--user-data-dir=' + process.env.HOME + '/profile',
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--password-store=basic',
    '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', 'about:blank',
], {stdio: ['ignore', 'ignore', fs.openSync(process.env.HOME + '/chrome.log', 'w'), 'pipe', 'pipe']});

let buffer = '', counter = 0;
const pending = new Map();
chrome.stdio[4].setEncoding('utf8').on('data', chunk => {
    buffer += chunk;
    while (buffer.includes('\0')) {
        const i = buffer.indexOf('\0');
        const message = JSON.parse(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
        pending.get(message.id)?.(message);
        pending.delete(message.id);
    }
});
function call(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
        const id = ++counter;
        pending.set(id, msg => msg.error ? reject(Error(msg.error.message)) : resolve(msg.result));
        chrome.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + '\0');
    });
}

function shell(method, ...args) {
    return execFileSync('gdbus', ['call', '--session', '--dest', 'org.gnome.Shell',
        '--object-path', '/org/dexter/Focus', '--method', 'org.dexter.Focus.' + method,
        ...args.map(String)], {encoding: 'utf8'}).trim();
}
const list = () => JSON.parse(shell('List').slice(2, -3));
async function until(fn) {
    for (let i = 0; i < 50; i++) {
        const result = await fn();
        if (result) return result;
        await sleep(100);
    }
    throw Error('Timed out: ' + fn);
}

async function run() {
    const {id} = await call('Extensions.loadUnpacked', {path: __dirname + '/chrome'});
    const worker = await until(async () => (await call('Target.getTargets')).targetInfos
        .find(t => t.type === 'service_worker' && t.url.includes(id)));
    const {sessionId} = await call('Target.attachToTarget', {targetId: worker.targetId, flatten: true});
    async function evaluate(expression) {
        const reply = await call('Runtime.evaluate', {expression, awaitPromise: true,
            returnByValue: true, userGesture: false}, sessionId);
        if (reply.exceptionDetails) throw Error(reply.result.description);
        return reply.result.value;
    }
    await evaluate('chrome.tabs.update({url:chrome.runtime.getURL("test.html")})');
    await evaluate('chrome.windows.create({url:chrome.runtime.getURL("test.html")})');
    await sleep(1200);
    const initial = list();

    const browsers = initial.filter(w => w.app === 'google-chrome');
    const terminals = initial.filter(w => w.app === 'org.gnome.Terminal');
    assert.equal(browsers.length, 2);
    assert.equal(terminals.length, 2);
    assert.equal(browsers[0].title, browsers[1].title);
    assert.equal(terminals[0].title, terminals[1].title);

    const chromeWindows = () => evaluate('chrome.windows.getAll()');
    const focusedBrowser = async () => (await chromeWindows()).find(w => w.focused);
    const pairs = new Map();
    async function activate(target) {
        assert.equal(shell('Activate', target.id), '(true,)');
        await until(() => list().some(w => w.id === target.id && w.focused && !w.minimized));
        if (target.app === 'google-chrome') {
            const active = await until(focusedBrowser);
            assert.equal(list().find(w => w.focused)?.id, target.id);
            if (pairs.has(target.id)) assert.equal(active.id, pairs.get(target.id));
            pairs.set(target.id, active.id);
            console.log('Focused GNOME', target.id, 'Chrome', active.id);
        } else {
            await until(async () => !(await focusedBrowser()));
            console.log('Focused terminal', target.id);
        }
    }
    for (const w of [...browsers, ...terminals, ...browsers]) await activate(w);
    assert.equal(new Set(pairs.values()).size, 2);
    for (const w of [browsers[0], terminals[0]]) {
        shell('Minimize', w.id);
        await until(() => list().some(t => t.id === w.id && t.minimized));
        console.log('Confirmed minimized', w.id);
        await activate(w);
    }

    // Select another tab in a background window, then return using the cached pair.
    const target = browsers[1];
    const windowId = pairs.get(target.id);
    const tab = await evaluate(`chrome.tabs.create({windowId:${windowId},active:true,url:"about:blank"})`);
    await until(() => list().some(w => w.id === target.id && w.title !== target.title));
    assert.equal(list().find(w => w.focused)?.id, terminals[0].id);
    await activate(target);
    assert.equal(await evaluate(`chrome.tabs.query({windowId:${windowId},active:true}).then(ts=>ts[0].id)`), tab.id);
    console.log('Tab change kept the same mapping');
    await activate(terminals[1]);
    await evaluate(`chrome.windows.remove(${windowId})`);
    await until(() => !list().some(w => w.id === target.id));
    assert.equal(shell('Activate', target.id), '(false,)');
    assert.equal(list().find(w => w.focused)?.id, terminals[1].id);
    console.log('PASS: closed target rejected, focus unchanged');
    process.exitCode = 0;
}

run().catch(error => {console.log(error); process.exitCode = 1;})
    .finally(() => call('Browser.close'));
