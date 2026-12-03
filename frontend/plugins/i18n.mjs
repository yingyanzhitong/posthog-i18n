import { parse } from '@babel/parser'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const runtime = path.join(root, 'frontend/src/lib/utils/i18n/runtime.ts')
const localeFile = path.join(root, 'frontend/src/locales/zh-CN.json')
const labels = new Set([
    'title',
    'label',
    'description',
    'tooltip',
    'placeholder',
    'aria-label',
    'alt',
    'emptyText',
    'emptyMessage',
    'help',
    'helpText',
    'hint',
    'caption',
    'subtitle',
    'loadingText',
    'buttonText',
    'submitText',
    'cancelText',
    'confirmText',
    'okText',
    'disabledReason',
    'searchPlaceholder',
    'namePlaceholder',
    'message',
    'content',
    'displayLabel',
    'heading',
    'subheading',
    'detail',
])
const opaqueTags =
    /^(?:script|style|code|pre|CodeSnippet|CodeEditor|MonacoEditor|Editor|JSONViewer|JsonViewer|HogQLEditor)$/
const ignored =
    /(?:^|\/)(?:node_modules|generated|__tests__|__mocks__|__snapshots__|mocks|fixtures|vendor|locales)(?:\/|$)|(?:\.test|\.spec|\.stories|\.config|Type|\.d)\.[cm]?[jt]sx?$|lib\/utils\/i18n\//

export function isUiSource(filename) {
    const relative = path.relative(root, filename).replaceAll('\\', '/')
    return (
        !ignored.test(relative) &&
        /\.[jt]sx?$/.test(relative) &&
        (relative.startsWith('frontend/src/') ||
            relative.startsWith('frontend/@posthog/') ||
            /^products\/[^/]+\/frontend\//.test(relative) ||
            relative.startsWith('docs/onboarding/') ||
            /^packages\/quill\/packages\/[^/]+\/(?:src|dist)\//.test(relative))
    )
}

export function messageId(message) {
    return createHash('sha256').update(message).digest('hex').slice(0, 20)
}

export function jsxText(value) {
    const lines = value.split(/\r\n|\n|\r/)
    let lastNonEmpty = 0
    lines.forEach((line, index) => {
        if (/[^ \t]/.test(line)) {
            lastNonEmpty = index
        }
    })
    return lines
        .map((line, index) => {
            let text = line.replaceAll('\t', ' ')
            if (index !== 0) {
                text = text.replace(/^ +/, '')
            }
            if (index !== lines.length - 1) {
                text = text.replace(/ +$/, '')
            }
            return text + (text && index !== lastNonEmpty ? ' ' : '')
        })
        .join('')
}

function hasCopy(text) {
    const literal = text.replace(/\{\{\d+\}\}/g, '')
    if (/^\s*(?:\{\s*["']|\[\s*[[{"\d]|(?:SELECT|INSERT|CREATE TABLE|import|const|function|curl)\s)/.test(text)) {
        return false
    }
    if (/^[\w./:*{}?#@+_-]+$/.test(literal) && /[./:*{}?#@_]|[a-z]-[a-z]/.test(literal)) {
        return false
    }
    return /[a-zA-Z]{2}/.test(text) && !/^\s*(?:https?:\/\/|[\w.-]+@[\w.-]+\.[a-z]+$)/.test(text)
}

export function transformUi(source, filename, translations = {}, onMessage = () => {}) {
    if (!isUiSource(filename)) {
        return { code: source, count: 0 }
    }
    const ast = parse(source, {
        sourceType: 'unambiguous',
        plugins: ['jsx', 'typescript', 'decorators-legacy'],
        errorRecovery: false,
    })
    const compiledQuill = /packages\/quill\/packages\/[^/]+\/dist\//.test(filename)
    const jsxFactories = new Set(
        ast.program.body
            .filter((n) => n.type === 'ImportDeclaration' && n.source.value === 'react/jsx-runtime')
            .flatMap((n) =>
                n.specifiers.filter((s) => ['jsx', 'jsxs'].includes(s.imported?.name)).map((s) => s.local.name)
            )
    )
    let count = 0
    const suffix = createHash('sha256').update(source).digest('hex').slice(0, 8)
    const tName = `__phText_${suffix}`
    const rName = `__phNodes_${suffix}`
    let richUsed = false
    const original = (node) => source.slice(node.start, node.end)
    const emit = (message, values, node, rich = false) => {
        if (!hasCopy(message)) {
            return null
        }
        const id = messageId(message)
        onMessage({ id, message, file: path.relative(root, filename).replaceAll('\\', '/'), line: node.loc.start.line })
        count++
        richUsed ||= rich
        const translation = translations[id] || ''
        return `${rich ? rName : tName}(${JSON.stringify(message)}, ${JSON.stringify(translation)}${values.length ? `, [${values.join(', ')}]` : ''})`
    }
    function render(node, visible = false, blocked = false) {
        if (!node || typeof node.type !== 'string') {
            return ''
        }
        if (blocked) {
            return original(node)
        }
        if (
            compiledQuill &&
            node.type === 'CallExpression' &&
            jsxFactories.has(node.callee.name) &&
            opaqueTags.test(node.arguments[0]?.value || '')
        ) {
            return original(node)
        }
        if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
            let receiver = node.callee
            while (receiver?.type === 'MemberExpression' || receiver?.type === 'OptionalMemberExpression') {
                receiver = receiver.object
            }
            if (
                [
                    'fetch',
                    'captureException',
                    'api',
                    'posthog',
                    'client',
                    'console',
                    'logger',
                    'toolbarLogger',
                ].includes(receiver?.name)
            ) {
                return original(node)
            }
        }
        if (node.type === 'StringLiteral' && visible) {
            return emit(node.value, [], node) || original(node)
        }
        if (node.type === 'TemplateLiteral' && visible) {
            let message = ''
            node.quasis.forEach((part, index) => {
                message += part.value.cooked ?? part.value.raw
                if (index < node.expressions.length) {
                    message += `{{${index}}}`
                }
            })
            return (
                emit(
                    message,
                    node.expressions.map((expression) => render(expression)),
                    node
                ) || original(node)
            )
        }
        if (compiledQuill && node.type === 'ArrayExpression' && visible) {
            let message = ''
            const values = []
            for (const child of node.elements) {
                if (child?.type === 'StringLiteral') {
                    message += child.value
                } else {
                    message += `{{${values.length}}}`
                    values.push(child ? render(child) : 'null')
                }
            }
            const translated = emit(message, values, node, true)
            if (translated) {
                return translated
            }
        }
        if (node.type === 'BinaryExpression' && node.operator === '+' && visible) {
            const containsText = (part) =>
                part.type === 'StringLiteral' ||
                (part.type === 'BinaryExpression' &&
                    part.operator === '+' &&
                    (containsText(part.left) || containsText(part.right)))
            if (containsText(node)) {
                const values = []
                const collect = (part) => {
                    if (part.type === 'StringLiteral') {
                        return part.value
                    }
                    if (part.type === 'BinaryExpression' && part.operator === '+' && containsText(part)) {
                        return collect(part.left) + collect(part.right)
                    }
                    values.push(render(part))
                    return `{{${values.length - 1}}}`
                }
                const message = collect(node)
                return emit(message, values, node) || original(node)
            }
        }
        if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
            const name = node.openingElement?.name?.name
            if (
                opaqueTags.test(name || '') ||
                node.openingElement?.attributes.some((a) => a.name?.name === 'translate' && a.value?.value === 'no')
            ) {
                return original(node)
            }
            if (node.openingElement?.selfClosing) {
                return render(node.openingElement)
            }
            const opening = node.openingElement || node.openingFragment
            const closing = node.closingElement || node.closingFragment
            let message = ''
            const values = []
            const renderedChildren = []
            for (const child of node.children) {
                if (child.type === 'JSXText') {
                    message += jsxText(child.value)
                    renderedChildren.push(original(child))
                } else if (child.type === 'JSXExpressionContainer' && child.expression.type === 'JSXEmptyExpression') {
                    continue
                } else if (child.type === 'JSXExpressionContainer' && child.expression.type === 'StringLiteral') {
                    message += child.expression.value
                    renderedChildren.push(original(child))
                } else {
                    message += `{{${values.length}}}`
                    const rendered = render(
                        child.type === 'JSXExpressionContainer' ? child.expression : child,
                        child.type === 'JSXExpressionContainer'
                    )
                    values.push(rendered)
                    renderedChildren.push(child.type === 'JSXExpressionContainer' ? `{${rendered}}` : rendered)
                }
            }
            const localized = emit(message, values, node, values.length > 0)
            const children = localized ? `{${localized}}` : renderedChildren.join('')
            return render(opening) + children + render(closing)
        }
        const edits = []
        for (const [key, value] of Object.entries(node)) {
            if (
                ['loc', 'tokens', 'comments', 'leadingComments', 'trailingComments', 'innerComments', 'extra'].includes(
                    key
                )
            ) {
                continue
            }
            const children = Array.isArray(value) ? value : [value]
            for (const child of children) {
                if (!child || typeof child.type !== 'string' || typeof child.start !== 'number') {
                    continue
                }
                let childVisible = false
                if (node.type === 'ObjectExpression') {
                    childVisible = node.properties.some((p) =>
                        ['onClick', 'onClose', 'className', 'icon'].includes(p.key?.name)
                    )
                }
                if (['AssignmentExpression', 'AssignmentPattern'].includes(node.type) && key === 'right') {
                    childVisible = labels.has(node.left?.name)
                }
                if (
                    node.type === 'VariableDeclarator' &&
                    key === 'init' &&
                    /(?:Label|Title|Placeholder)$/.test(node.id?.name || '')
                ) {
                    childVisible = true
                }
                if (node.type === 'JSXAttribute' && key === 'value') {
                    childVisible =
                        labels.has(node.name?.name) ||
                        /^render(?:Label|Option|Item|ButtonContent)$/.test(node.name?.name || '')
                }
                if (['ArrowFunctionExpression', 'FunctionExpression'].includes(node.type) && key === 'body') {
                    childVisible = visible
                }
                if (node.type === 'BlockStatement' || node.type === 'ReturnStatement') {
                    childVisible = visible
                }
                if (node.type === 'JSXExpressionContainer' && key === 'expression') {
                    childVisible = visible
                }
                if (node.type === 'ConditionalExpression' && ['consequent', 'alternate'].includes(key)) {
                    childVisible = visible
                }
                if (node.type === 'LogicalExpression' && key === 'right') {
                    childVisible = visible
                }
                if (
                    [
                        'TSAsExpression',
                        'TSNonNullExpression',
                        'TSSatisfiesExpression',
                        'ParenthesizedExpression',
                    ].includes(node.type) &&
                    key === 'expression'
                ) {
                    childVisible = visible
                }
                if (
                    node.type === 'VariableDeclarator' &&
                    key === 'init' &&
                    /(?:^|_)(?:LABEL|TITLE|DESCRIPTION|TEXT|MESSAGE|PLACEHOLDER)S?$/.test(node.id?.name || '')
                ) {
                    childVisible = true
                }
                if (node.type === 'ArrayExpression' && key === 'elements') {
                    childVisible = visible
                }
                if (node.type === 'ObjectProperty' && key === 'value' && !node.computed) {
                    childVisible =
                        (labels.has(node.key.name ?? node.key.value) &&
                            !['content', 'message'].includes(node.key.name ?? node.key.value)) ||
                        ((compiledQuill || visible) && (node.key.name ?? node.key.value) === 'children') ||
                        (filename.endsWith('/projectNoticeLogic.tsx') && node.key.name === 'message') ||
                        (filename.endsWith('/scenes/scenes.ts') && node.key.name === 'name')
                }
                if (node.type === 'CallExpression' && key === 'arguments' && child === node.arguments[0]) {
                    const receiver = node.callee.object?.name
                    childVisible = ['toast', 'lemonToast', 'message', 'notification'].includes(receiver)
                }
                const childBlocked =
                    (node.type === 'JSXAttribute' && ['style', 'dangerouslySetInnerHTML'].includes(node.name?.name)) ||
                    (node.type === 'ObjectProperty' && ['style', 'styles', 'css'].includes(node.key.name))
                let text = render(child, childVisible, childBlocked)
                if (node.type === 'JSXAttribute' && child.type === 'StringLiteral' && text !== original(child)) {
                    text = `{${text}}`
                }
                edits.push({ start: child.start, end: child.end, text })
            }
        }
        edits.sort((a, b) => a.start - b.start)
        let result = '',
            offset = node.start
        for (const edit of edits) {
            if (edit.start < offset) {
                continue
            }
            result += source.slice(offset, edit.start) + edit.text
            offset = edit.end
        }
        result += source.slice(offset, node.end)
        if (node.type === 'ObjectExpression' && /(?:products|navProductItems|defaultTree)\.tsx?$/.test(filename)) {
            const property = (name) => node.properties.find((p) => p.key?.name === name)
            const route = property('path')?.value
            if (route?.type === 'StringLiteral' && property('href') && !property('displayLabel')) {
                const label = emit(route.value.split('/').pop(), [], route)
                if (label) {
                    result = result.slice(0, -1).replace(/,?\s*$/, '') + `, displayLabel: ${label} }`
                }
            }
        }
        return result
    }
    const body = render(ast.program)
    if (!count) {
        return { code: source, count }
    }
    const imports = `import { localize as ${tName}${richUsed ? `, localizeNodes as ${rName}` : ''} } from ${JSON.stringify(runtime)};\n`
    return { code: imports + body, count }
}

function readTranslations() {
    return fs.existsSync(localeFile) ? JSON.parse(fs.readFileSync(localeFile, 'utf8')) : {}
}

export function i18nEsbuildPlugin({ transformImports } = {}) {
    const translations = readTranslations()
    return {
        name: 'posthog-i18n',
        setup(build) {
            build.onLoad({ filter: /\.[jt]sx?$/ }, async (args) => {
                if (args.namespace !== 'file' || !isUiSource(args.path)) {
                    return
                }
                const source = await fs.promises.readFile(args.path, 'utf8')
                const { code } = transformUi(source, args.path, translations)
                return {
                    contents: transformImports?.(code) ?? code,
                    loader: args.path.endsWith('x') ? 'tsx' : 'ts',
                    watchFiles: [
                        localeFile,
                        ...(args.path.endsWith('/extension/panel.tsx')
                            ? [args.path.replace(/panel\.tsx$/, 'panel.html')]
                            : []),
                    ],
                }
            })
        },
    }
}

export function i18nVitePlugin() {
    let translations = readTranslations()
    return {
        name: 'posthog-i18n',
        enforce: 'pre',
        transform(code, id) {
            const filename = id.split('?')[0]
            if (!isUiSource(filename)) {
                return null
            }
            const result = transformUi(code, filename, translations)
            return result.count ? { code: result.code, map: null } : null
        },
        handleHotUpdate(context) {
            if (context.file === localeFile) {
                translations = readTranslations()
                context.server.ws.send({ type: 'full-reload' })
            }
        },
    }
}
