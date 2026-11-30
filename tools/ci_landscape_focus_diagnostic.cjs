const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const path = require('node:path');
const Module = require('node:module');
const { Script } = require('node:vm');

// Run the original native EDITOR-RC-LANDSCAPE journey. Compile the exact
// test source with read-only observations around its existing focus action.
const root = process.env.HPC_FOCUS_REPO || '/private/tmp/hpc-cta-option-c';
const revision = process.env.HPC_FOCUS_REV || '65835abed09c4161bd69012d11a019e362aeba9a';
assert(!process.env.HPC_EDITOR_HOSTED_URL, 'This diagnostic must serve the exact local Git blob');
const git = (...args) => execFileSync('git', ['-C', root, ...args], {
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
});
const sha = git('rev-parse', '--verify', revision + '^{commit}').trim();
const testFile = 'tests/editor_e2e.test.js';
const original = git('show', sha + ':' + testFile);
const html = git('show', sha + ':index.html');
const digest = (value) => createHash('sha256').update(value).digest('hex');
console.log('FOCUS_SOURCE ' + JSON.stringify({ sha, app: digest(html), suite: digest(original),
  driver: git('rev-parse', sha + ':tests/helpers/cdp.js').trim(), traces: process.env.HPC_FOCUS_TRACE !== '0' }));
assert.equal(git('hash-object', 'tests/helpers/cdp.js').trim(),
  git('rev-parse', sha + ':tests/helpers/cdp.js').trim(), 'working driver is different from the requested revision');

function once(source, match, replacement) {
  assert.equal(source.split(match).length, 2, 'Expected one exact anchor: ' + match);
  return source.replace(match, () => replacement);
}

// The existing loopback server reads the exact detached tree without interception.
assert.equal(git('hash-object', 'index.html').trim(),
  git('rev-parse', sha + ':index.html').trim(), 'working app is different from the requested revision');
let source = original;

function install() {
  const field = document.getElementById('editor-name');
  const describe = (node) => node && {
    id: node.id, tag: node.tagName, classes: node.getAttribute?.('class'), field: node === field,
  };
  const records = [];
  const measure = (label, event) => {
    const bounds = field.getBoundingClientRect();
    const hit = bounds.width && bounds.height
      ? document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
      : null;
    records.push({
      label, elapsed: Math.round(performance.now() * 100) / 100,
      viewport: [innerWidth, innerHeight], visual: [visualViewport.width, visualViewport.height],
      active: describe(document.activeElement), hasFocus: document.hasFocus(), visibility: document.visibilityState,
      naming: editorSession?.naming, fieldValue: field.value,
      committedName: editorSession?.history.present.options.name || '',
      layout: document.getElementById('editor')?.dataset.drawerLayout,
      expanded: window.drawerExperiment?.expanded, inert: document.getElementById('drawerexp-body')?.inert,
      fieldRect: [bounds.left, bounds.top, bounds.width, bounds.height],
      hit: describe(hit), fieldParent: describe(field.parentElement),
      fieldInDrawer: !!field.closest('#drawerexp'), fieldConnected: field.isConnected,
      event: event && { type: event.type, target: describe(event.target), related: describe(event.relatedTarget),
        trusted: event.isTrusted, data: event.data },
    });
  };
  for (const type of ['focus', 'blur', 'focusin', 'focusout', 'input', 'beforeinput', 'pointerdown', 'pointerup', 'click']) {
    document.addEventListener(type, (event) => measure(type, event), true);
  }
  document.addEventListener('visibilitychange', () => measure('visibilitychange'));
  for (const type of ['focus', 'blur', 'resize']) {
    window.addEventListener(type, (event) => {
      if (event.target === window) measure('window ' + type);
    });
  }
  visualViewport.addEventListener('resize', () => measure('visualViewport resize'));
  window.hpcFocusDiagnostic = {
    measure,
    read: () => records.slice(),
  };
  measure('before existing clickReady');
}

if (process.env.HPC_FOCUS_TRACE !== '0') {
  const originalFocusSteps = `await clickReady("#editor-name");
      await b.send("Input.insertText", { text: "A longer name carried into the desktop dock" });
      const focusedName = await b.eval('return editorEl("editor-name").value;');
      await resize(1280, 800, "wide");`;
  source = once(source, originalFocusSteps, `
      const version = await b.send('Browser.getVersion');
      console.log('FOCUS_BROWSER ' + JSON.stringify(version));
      await b.eval(${JSON.stringify(`(${install.toString()})(); return true;`)});
      const trace = label => b.eval('window.hpcFocusDiagnostic.measure(' + JSON.stringify(label) + '); return true;');
      try {
        await clickReady("#editor-name");
        await trace('after existing clickReady');
        await b.send("Input.insertText", { text: "A longer name carried into the desktop dock" });
        await trace('after native InsertText');
      } catch (error) {
        console.log('FOCUS_TRACE ' + JSON.stringify(await b.eval('return window.hpcFocusDiagnostic.read();')));
        throw error;
      }
      const focusedName = await b.eval('window.hpcFocusDiagnostic.measure("immediately before resize"); return editorEl("editor-name").value;');
      try {
        await resize(1280, 800, "wide");
        await trace('after existing wide resize and settle');
      } finally {
        console.log('FOCUS_TRACE ' + JSON.stringify(await b.eval('return window.hpcFocusDiagnostic.read();')));
      }`);
}

const filename = path.join(root, testFile);
if (process.env.HPC_FOCUS_PREP_ONLY === '1') {
  new Script(Module.wrap(source), { filename });
  console.log('FOCUS_PREP ready');
} else {
  const replacement = new Module(filename, module);
  replacement.filename = filename;
  replacement.paths = Module._nodeModulePaths(path.dirname(filename));
  replacement._compile(source, filename);
}
