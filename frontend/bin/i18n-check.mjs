import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/locales')
const english = JSON.parse(fs.readFileSync(path.join(directory, 'en.json'), 'utf8'))
const chinese = JSON.parse(fs.readFileSync(path.join(directory, 'zh-CN.json'), 'utf8'))
const references = JSON.parse(fs.readFileSync(path.join(directory, 'references.json'), 'utf8'))
if (process.argv.includes('--apply-overrides')) {
    const overrides = JSON.parse(fs.readFileSync(path.join(directory, 'zh-CN.overrides.json'), 'utf8'))
    for (const [id, message] of Object.entries(english)) {
        if (Object.hasOwn(overrides, message)) {
            chinese[id] = overrides[message]
        }
    }
    fs.writeFileSync(path.join(directory, 'zh-CN.json'), JSON.stringify(chinese, null, 2) + '\n')
}
const placeholders = (text) => (text.match(/\{\{[^{}]+\}\}/g) || []).sort().join(',')
const errors = []
const modules = new Map()
for (const [id, message] of Object.entries(english)) {
    if (typeof chinese[id] !== 'string' || !chinese[id].trim()) {
        errors.push(`${id}: missing Chinese translation`)
    } else if (placeholders(message) !== placeholders(chinese[id])) {
        errors.push(`${id}: placeholder mismatch`)
    }
    for (const reference of references[id] || []) {
        const source = reference.replace(/:\d+$/, '')
        const group = source.startsWith('products/')
            ? source.split('/').slice(0, 2).join('/')
            : source
                  .split('/')
                  .slice(0, source.startsWith('frontend/src/scenes/') ? 4 : 3)
                  .join('/')
        if (!modules.has(group)) {
            modules.set(group, new Set())
        }
        modules.get(group).add(id)
    }
}
const report = {
    total: Object.keys(english).length,
    translated: Object.keys(english).filter((id) => typeof chinese[id] === 'string' && chinese[id].trim()).length,
    modules: Object.fromEntries(
        [...modules]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, ids]) => [
                name,
                { messages: ids.size, translated: [...ids].filter((id) => chinese[id]?.trim()).length },
            ])
    ),
    errors,
}
if (process.argv.includes('--report')) {
    fs.writeFileSync(path.join(directory, 'coverage.json'), JSON.stringify(report, null, 2) + '\n')
}
console.info(`Translated ${report.translated}/${report.total} extracted messages in ${modules.size} source groups.`)
if (errors.length) {
    console.error(errors.slice(0, 30).join('\n'))
    process.exitCode = 1
}
