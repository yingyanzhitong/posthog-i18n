import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const upstream = process.env.POSTHOG_PREVIEW_UPSTREAM?.replace(/\/$/, '')
if (!upstream || new URL(upstream).protocol !== 'https:') {
    throw new Error('Set POSTHOG_PREVIEW_UPSTREAM to the HTTPS test backend URL')
}
const origin = 'http://localhost:8010'
const dist = fileURLToPath(new URL('../dist/', import.meta.url)).replace(/\/$/, '')
const hopHeaders = new Set([
    'host',
    'connection',
    'keep-alive',
    'transfer-encoding',
    'upgrade',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'content-length',
    'accept-encoding',
])
const mime = {
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.map': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.wasm': 'application/wasm',
}

function rewriteHtml(html) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'stable-chunks-manifest.json'), 'utf8'))
    const entry = manifest.preload.js
        .find((file) => /\/index-S/.test(file))
        ?.split('/')
        .pop()
    if (!entry) {
        throw new Error('Missing local build entry')
    }
    html = html.replace(
        /(<script[^>]+type="importmap"[^>]*>)[\s\S]*?<\/script>/,
        (_, opening) =>
            opening +
            JSON.stringify({
                imports: Object.fromEntries(Object.entries(manifest.imports).map(([key, value]) => [key, '/' + value])),
            }).replaceAll('<', '\\u003c') +
            '</script>'
    )
    html = html.replace(/<link[^>]+rel="modulepreload"[^>]*>/g, '').replace(/index-S[A-Z0-9]+\.js/g, entry)
    for (const css of manifest.eagerCss) {
        const file = css.split('/').pop()
        html = html.replace(new RegExp(file.split('-')[0] + '-[A-Z0-9]+\\.css', 'g'), file)
    }
    return html.replaceAll(upstream, origin)
}

const server = http.createServer(async (req, res) => {
    if (!['localhost:8010', '127.0.0.1:8010'].includes(req.headers.host)) {
        res.writeHead(403).end('Unsupported host')
        return
    }
    if (req.headers.origin && ![origin, 'http://127.0.0.1:8010'].includes(req.headers.origin)) {
        res.writeHead(403).end('Cross-origin requests are not supported by this local preview')
        return
    }
    try {
        const url = new URL(req.url, origin)
        if (url.pathname === '/__preview/health') {
            res.writeHead(200, { 'content-type': 'application/json' }).end(
                JSON.stringify({ frontend: 'local', backend: upstream })
            )
            return
        }
        if (url.pathname.startsWith('/static/') && ['GET', 'HEAD'].includes(req.method)) {
            const relative = decodeURIComponent(url.pathname.slice('/static/'.length)).replace(
                /^\d+\.\d+\.\d+\/(?=toolbar(?:\/|\.))/,
                ''
            )
            const file = path.resolve(dist, relative)
            if (file.startsWith(dist + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
                res.writeHead(200, {
                    'content-type': mime[path.extname(file)] || 'application/octet-stream',
                    'cache-control': 'no-cache',
                })
                if (req.method === 'HEAD') {
                    res.end()
                } else {
                    await pipeline(fs.createReadStream(file), res)
                }
                return
            }
        }
        const headers = new Headers()
        for (const [key, value] of Object.entries(req.headers)) {
            if (!hopHeaders.has(key) && value !== undefined) {
                headers.set(key, Array.isArray(value) ? value.join(', ') : value)
            }
        }
        headers.set('accept-encoding', 'identity')
        if (headers.has('origin')) {
            headers.set('origin', upstream)
        }
        if (headers.has('referer')) {
            headers.set(
                'referer',
                headers.get('referer').replace(/^http:\/\/(?:localhost|127\.0\.0\.1):8010/, upstream)
            )
        }
        const chunks = []
        if (!['GET', 'HEAD'].includes(req.method)) {
            for await (const chunk of req) {
                chunks.push(chunk)
            }
        }
        const response = await fetch(upstream + url.pathname + url.search, {
            method: req.method,
            headers,
            redirect: 'manual',
            ...(!['GET', 'HEAD'].includes(req.method) ? { body: Buffer.concat(chunks) } : {}),
            signal: AbortSignal.timeout(120000),
        })
        for (const [key, value] of response.headers) {
            if (!hopHeaders.has(key) && !['set-cookie', 'content-encoding'].includes(key)) {
                res.setHeader(key, key === 'location' ? value.replace(upstream, origin) : value)
            }
        }
        const cookies = response.headers.getSetCookie()
        if (cookies.length) {
            res.setHeader('set-cookie', cookies)
        }
        res.statusCode = response.status
        if (req.method === 'HEAD' || !response.body) {
            res.end()
        } else if (response.headers.get('content-type')?.includes('text/html')) {
            res.setHeader('cache-control', 'no-store')
            res.removeHeader('etag')
            res.end(rewriteHtml(await response.text()))
        } else {
            await pipeline(Readable.fromWeb(response.body), res)
        }
    } catch (error) {
        if (res.destroyed || req.aborted) {
            return
        }
        if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
        }
        res.end('Local preview could not reach the test backend or local build. Check the preview log.')
        console.error('Preview request failed:', error.cause?.code || error.code || error.name)
    }
})
server.listen(8010, '127.0.0.1', () => console.info('PostHog local preview: ' + origin + '/project/1/home'))
