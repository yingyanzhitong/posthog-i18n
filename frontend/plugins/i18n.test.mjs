import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
const { build } = createRequire(import.meta.resolve('@posthog/esbuilder'))('esbuild')
import { transformUi, messageId } from './i18n.mjs'

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = path.join(frontend, 'src/i18n-fixture.tsx')
const translations = Object.fromEntries(
    Object.entries({
        Save: '保存',
        'Hello {{0}}, you have {{1}} events.': '{{0}}，你好，共有 {{1}} 个事件。',
        'Delete {{0}}?': '删除 {{0}}？',
        Loading: '正在加载',
        Ready: '已就绪',
        'Choose a project': '选择项目',
    }).map(([text, translated]) => [messageId(text), translated])
)

async function execute(source, language = 'zh-CN', preference = null, resources = translations) {
    const transformed = transformUi(source, fixture, resources)
    const result = await build({
        stdin: { contents: transformed.code, loader: 'tsx', resolveDir: frontend },
        bundle: true,
        write: false,
        format: 'cjs',
        platform: 'browser',
        logLevel: 'silent',
    })
    const context = {
        exports: {},
        module: { exports: {} },
        navigator: { language, languages: [language] },
        localStorage: { getItem: () => preference },
        React: { createElement: (tag, props, ...children) => ({ tag, props, children }) },
    }
    vm.runInNewContext(result.outputFiles[0].text, context)
    return JSON.parse(JSON.stringify(context.module.exports))
}

test('localizes UI copy without translating customer data, wire values, code or telemetry', async () => {
    const result = await execute(`
        const userName = 'Save';
        const posthog = { capture: (name, data) => ({ name, data }) };
        export const event = posthog.capture('Save', { title: 'Save', label: 'Save' });
        export const element = <button data-attr="Save" title="Save">{userName}</button>;
        export const code = <pre>Save</pre>;
        export const options = [{ value: 'Save', label: 'Save' }];
        export const opaque = <span translate="no">Save</span>;
    `)
    assert.equal(result.element.props.title, '保存')
    assert.equal(result.element.props['data-attr'], 'Save')
    assert.deepEqual(result.element.children, ['Save'])
    assert.deepEqual(result.event, { name: 'Save', data: { title: 'Save', label: 'Save' } })
    assert.deepEqual(result.options, [{ value: 'Save', label: '保存' }])
    assert.deepEqual(result.code.children, ['Save'])
    assert.deepEqual(result.opaque.children, ['Save'])
})

test('reorders rich-text placeholders while preserving elements and dynamic values', async () => {
    const result = await execute(`export const element = <p>Hello <strong>Sam</strong>, you have {3} events.</p>`)
    assert.deepEqual(result.element.children, [
        ['', { tag: 'strong', props: null, children: ['Sam'] }, '，你好，共有 ', 3, ' 个事件。'],
    ])
})

test('preserves template interpolation, conditional text, and JSX whitespace', async () => {
    const result = await execute(
        'const name = "<script>"; export const a = <button title={`Delete ${name}?`}>{true ? "Loading" : "Ready"}</button>; export const b = <p>\n    Choose a project\n</p>'
    )
    assert.equal(result.a.props.title, '删除 <script>？')
    assert.deepEqual(result.a.children, ['正在加载'])
    assert.deepEqual(result.b.children, ['选择项目'])
})

for (const [language, preference, expected] of [
    ['zh-CN', null, '保存'],
    ['zh-TW', null, '保存'],
    ['zh-Hans', null, '保存'],
    ['en-US', null, 'Save'],
    ['fr-FR', null, 'Save'],
    ['', null, 'Save'],
    ['zh-CN', 'en', 'Save'],
    ['en-US', 'zh-CN', '保存'],
    ['zh-CN', 'invalid', '保存'],
]) {
    test(`language detection and preference: ${language}/${preference}`, async () => {
        const result = await execute('export const element = <button>Save</button>', language, preference)
        assert.deepEqual(result.element.children, [expected])
    })
}

test('missing translations and invalid placeholders fall back to English', async () => {
    const result = await execute(
        'const name = "Sam"; export const element = <button title={`Delete ${name}?`}>Save</button>',
        'zh-CN',
        null,
        { [messageId('Delete {{0}}?')]: '删除？' }
    )
    assert.equal(result.element.props.title, 'Delete Sam?')
    assert.deepEqual(result.element.children, ['Save'])
})

test('preserves arithmetic, selectors and styles while translating string concatenation', async () => {
    const resources = { [messageId('Delete {{0}} items')]: '删除 {{0}} 项' }
    const result = await execute(
        `
        const count = 2;
        export const element = <button style={{ content: 'Save' }} data-selector=".more-btn" title={'Delete ' + (count + 1) + ' items'} />;
    `,
        'zh-CN',
        null,
        resources
    )
    assert.equal(result.element.props.title, '删除 3 项')
    assert.deepEqual(result.element.props.style, { content: 'Save' })
    assert.equal(result.element.props['data-selector'], '.more-btn')
})

test('adds a display label without changing navigation paths', () => {
    const source = `export const items = [{ path: 'Home', href: '/home' }]`
    const result = transformUi(source, path.join(frontend, 'src/layout/defaultTree.tsx'), {
        [messageId('Home')]: '首页',
    })
    assert.match(result.code, /path: 'Home'/)
    assert.match(result.code, /href: '\/home'/)
    assert.match(result.code, /displayLabel: .*"Home", "首页"/)
})

test('does not translate protocol constants, accessibility IDs, config globs, or nested API payloads', async () => {
    const result = await execute(`
        const APP_MESSAGE_PING = 'posthog-toolbar-extension:ping';
        const DESCRIPTION_ID = 'toolbar-auth-confirm-description';
        const api = { actions: { create: value => value } };
        export const payload = api.actions.create({ title: 'Save', content: 'Save' });
        export const config = { content: ['../../types.ts'] };
        export const constants = [APP_MESSAGE_PING, DESCRIPTION_ID];
    `)
    assert.deepEqual(result.payload, { title: 'Save', content: 'Save' })
    assert.deepEqual(result.config, { content: ['../../types.ts'] })
    assert.deepEqual(result.constants, ['posthog-toolbar-extension:ping', 'toolbar-auth-confirm-description'])
})

test('localizes compiled design-system copy without changing opaque code snippets', () => {
    const source = `import { jsx as j } from 'react/jsx-runtime'; export const a = j('button', { children: 'Save' }); export const code = j('pre', { children: 'Save' });`
    const result = transformUi(
        source,
        path.resolve(frontend, '../packages/quill/packages/components/dist/button.js'),
        translations
    )
    assert.match(result.code, /children: .*"Save", "保存"/)
    assert.match(result.code, /j\('pre', \{ children: 'Save' \}\)/)
})

test('leaves JSON and SQL examples unchanged even when they occur in display properties', async () => {
    const result = await execute(
        `export const a = <input placeholder={'{"results": [1, 2]}'} />; export const b = <input placeholder="SELECT * FROM events" />;`
    )
    assert.equal(result.a.props.placeholder, '{"results": [1, 2]}')
    assert.equal(result.b.props.placeholder, 'SELECT * FROM events')
})

test('extracts display defaults, computed labels, and button props without changing option keys', async () => {
    const result = await execute(`
        let title; title = title ?? 'Save';
        const exportLabel = 'Save';
        const props = { onClick: () => {}, children: 'Save', 'data-attr': 'Save' };
        export const data = { title, label: exportLabel, props };
    `)
    assert.equal(result.data.title, '保存')
    assert.equal(result.data.label, '保存')
    assert.equal(result.data.props.children, '保存')
    assert.equal(result.data.props['data-attr'], 'Save')
})

test('recognizes rich text next to a placeholder without treating it as an identifier', async () => {
    const result = await execute(`export const a = <span>{3}events</span>`, 'zh-CN', null, {
        [messageId('{{0}}events')]: '{{0}} 个事件',
    })
    assert.deepEqual(result.a.children, [['', 3, ' 个事件']])
})

test('changing display language preserves date boundaries and week numbers', async () => {
    const source = `import { dayjs } from './src/lib/dayjs'; export const value = { start: dayjs('2026-01-01').startOf('week').format('YYYY-MM-DD'), week: dayjs('2026-01-01').week() };`
    const english = await execute(source, 'en-US')
    const chinese = await execute(source, 'zh-CN')
    assert.deepEqual(chinese.value, english.value)
})

test('preserves named template examples and falls back when a dotted placeholder is lost', async () => {
    const source = `export const a = <input placeholder="Hi {{customer.first_name}}" />;`
    const id = messageId('Hi {{customer.first_name}}')
    const missing = await execute(source, 'zh-CN', null, { [id]: '你好，客户' })
    assert.equal(missing.a.props.placeholder, 'Hi {{customer.first_name}}')
    const valid = await execute(source, 'zh-CN', null, { [id]: '你好，{{customer.first_name}}' })
    assert.equal(valid.a.props.placeholder, '你好，{{customer.first_name}}')
})
