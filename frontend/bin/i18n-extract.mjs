import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { isUiSource, transformUi } from '../plugins/i18n.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const directory = path.join(root, 'frontend/src/locales')
const sources = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    maxBuffer: 32 * 1024 * 1024,
})
    .toString()
    .split('\0')
const messages = {},
    references = {},
    errors = []
let files = 0,
    occurrences = 0
for (const source of new Set(sources)) {
    const filename = path.join(root, source)
    if (!isUiSource(filename)) {
        continue
    }
    try {
        const result = transformUi(fs.readFileSync(filename, 'utf8'), filename, {}, ({ id, message, file, line }) => {
            if (messages[id] && messages[id] !== message) {
                throw new Error(`Message hash collision: ${id}`)
            }
            messages[id] = message
            ;(references[id] ??= []).push(`${file}:${line}`)
        })
        if (result.count) {
            files++
        }
        occurrences += result.count
    } catch (error) {
        errors.push({ source, error: error.message })
    }
}
if (errors.length) {
    console.error(JSON.stringify(errors, null, 2))
    process.exit(1)
}
const sorted = Object.fromEntries(Object.entries(messages).sort(([a], [b]) => a.localeCompare(b)))
fs.mkdirSync(directory, { recursive: true })
fs.writeFileSync(path.join(directory, 'en.json'), JSON.stringify(sorted, null, 2) + '\n')
fs.writeFileSync(path.join(directory, 'references.json'), JSON.stringify(references, null, 2) + '\n')
console.info(JSON.stringify({ files, occurrences, messages: Object.keys(messages).length }, null, 2))
