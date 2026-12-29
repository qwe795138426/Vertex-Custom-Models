import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const run = new Function('document', 'extension_settings', 'saveSettingsDebounced', 'popupCaller',
    source.slice(source.indexOf('const providers'), source.indexOf('// old popups')) +
    'const popupType = {}, popupResult = { AFFIRMATIVE: 1 };' + source.slice(source.indexOf('for (const provider of providers)')));

test('legacy settings, event propagation and editing the active model', async () => {
    const settings = { customModels: { provider: { openai: [' a ', '', null, 'a', 'b'], google: 42 } } };
    let click, changes = 0;
    const stockOptions = [];
    const select = Object.assign(new EventTarget(), {
        value: 'a', children: [], parentElement: { querySelector: () => ({ append() {} }) },
        insertBefore(group) { this.group = group; },
    });
    Object.defineProperties(select, {
        options: { get: () => [...select.group.children, ...stockOptions] },
        selectedIndex: { set: i => { select.value = select.options[i]?.value ?? ''; } },
    });
    const document = {
        querySelector: id => id === '#model_openai_select' ? select : null,
        createElement: () => ({ children: [], classList: { add() {} },
            append(child) { this.children.push(child); }, set innerHTML(_) { this.children = []; },
            addEventListener(_,fn) { click = fn; },
        }),
    };
    let input = ' b \nb\nc';
    run(document, settings, () => {}, dom => { dom.children.at(-1).value = input; return 1; });
    assert.deepEqual(select.options.map(o => o.value), ['a','b']);
    select.addEventListener('change', () => changes++);
    select.value = 'b'; select.dispatchEvent(new Event('change'));
    await click();
    assert.equal(changes, 1);
    assert.equal(select.value, 'b');
    input = 'c'; await click();
    assert.equal(changes, 2);
    assert.equal(settings.customModels.openai_model, 'c');
    assert.deepEqual(settings.customModels.provider.google, []);

    // In Vertex Express mode the first built-in group is disabled by the host.
    stockOptions.push(
        { value: 'full-only', parentElement: { disabled: true } },
        { value: 'unavailable', disabled: true },
        { value: 'available' },
    );
    input = '';
    await click();
    assert.equal(select.value, 'available');
    assert.equal(settings.customModels.openai_model, 'available');
    assert.equal(changes, 3);
});

test('editor keeps state on rejection and skips storage writes for unchanged input', async () => {
    const settings = { customModels: { provider: { openai: ['a', 'b'] } } };
    let click;
    let saves = 0;
    const select = Object.assign(new EventTarget(), {
        value: 'a', children: [], parentElement: { querySelector: () => ({ append() {} }) },
        insertBefore(group) { this.group = group; },
    });
    Object.defineProperties(select, {
        options: { get: () => select.group.children },
        selectedIndex: { set: i => { select.value = select.options[i]?.value ?? ''; } },
    });
    const document = {
        querySelector: id => id === '#model_openai_select' ? select : null,
        createElement: () => ({ children: [], classList: { add() {} },
            append(child) { this.children.push(child); }, set innerHTML(_) { this.children = []; },
            addEventListener(_, fn) { click = fn; },
        }),
    };
    let input = ' a \nb\n';
    let reject = false;
    run(document, settings, () => saves++, dom => {
        dom.children.at(-1).value = input;
        return reject ? Promise.reject(new Error('popup closed')) : 1;
    });

    await click();
    assert.equal(saves, 0, 'unchanged model list must not write settings');
    assert.deepEqual(select.options.map(o => o.value), ['a', 'b']);

    reject = true;
    input = 'c';
    await click();
    assert.equal(saves, 0);
    assert.deepEqual(select.options.map(o => o.value), ['a', 'b']);
    assert.deepEqual(settings.customModels.provider.openai, ['a', 'b']);
});

test('an older editor cannot undo a later confirmed model list', async () => {
    const settings = { customModels: { provider: { vertexai: ['base'] } } };
    let click, saves = 0;
    const select = Object.assign(new EventTarget(), {
        value: 'base', children: [], parentElement: { querySelector: () => ({ append() {} }) },
        insertBefore(group) { this.group = group; },
    });
    Object.defineProperty(select, 'options', { get: () => select.group.children });
    const document = {
        querySelector: id => id === '#model_vertexai_select' ? select : null,
        createElement: () => ({ children: [], classList: { add() {} },
            append(child) { this.children.push(child); }, set innerHTML(_) { this.children = []; },
            addEventListener(_, fn) { click = fn; },
        }),
    };
    const answers = [];
    run(document, settings, () => saves++, dom => {
        dom.children.at(-1).value = answers.length ? 'base\nnew' : 'base\nold';
        return new Promise(resolve => answers.push(resolve));
    });
    const first = click(), next = click();
    answers[1](1);
    await next;
    answers[0](1);
    await first;
    assert.deepEqual(settings.customModels.provider.vertexai, ['base', 'new']);
    assert.deepEqual(select.options.map(option => option.value), ['base', 'new']);
    assert.equal(saves, 1);
});

test('unchanged save avoids rebuilding the option list', async () => {
    const names = Array.from({ length: 500 }, (_, i) => `model-${i}`);
    const settings = { customModels: { provider: { openai: [...names] }, openai_model: names[0] } };
    let click;
    let optionCreates = 0;
    const select = Object.assign(new EventTarget(), {
        value: names[0], children: [], parentElement: { querySelector: () => ({ append() {} }) },
        insertBefore(group) { this.group = group; },
    });
    Object.defineProperties(select, {
        options: { get: () => select.group.children },
        selectedIndex: { set: i => { select.value = select.options[i]?.value ?? ''; } },
    });
    const document = {
        querySelector: id => id === '#model_openai_select' ? select : null,
        createElement: (tag) => {
            if (tag === 'option') optionCreates++;
            return { children: [], classList: { add() {} },
                append(child) { this.children.push(child); }, set innerHTML(_) { this.children = []; },
                addEventListener(_, fn) { click = fn; },
            };
        },
    };
    run(document, settings, () => {}, dom => { dom.children.at(-1).value = names.join('\n'); return 1; });
    assert.equal(select.options.length, 500);
    optionCreates = 0;
    await click();
    assert.equal(optionCreates, 0, 'no-op save must not recreate option elements');
    assert.deepEqual(select.options.map(o => o.value), names);
});
