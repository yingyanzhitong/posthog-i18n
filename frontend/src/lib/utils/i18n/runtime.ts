import { cloneElement, isValidElement, type ReactNode } from 'react'

export type UiLocale = 'en' | 'zh-CN'
export type UiLanguagePreference = UiLocale | 'system'
const preferenceKey = 'posthog.ui.language'

export function resolveUiLocale(language: string | undefined): UiLocale {
    return /^zh(?:[-_]|$)/i.test(language || '') ? 'zh-CN' : 'en'
}

export function getLanguagePreference(): UiLanguagePreference {
    try {
        const stored = localStorage.getItem(preferenceKey)
        return stored === 'en' || stored === 'zh-CN' ? stored : 'system'
    } catch {
        return 'system'
    }
}

export function getUiLocale(): UiLocale {
    const preference = getLanguagePreference()
    return preference !== 'system'
        ? preference
        : resolveUiLocale(typeof navigator === 'undefined' ? undefined : navigator.languages?.[0] || navigator.language)
}

export function setLanguagePreference(preference: UiLanguagePreference): void {
    localStorage.setItem(preferenceKey, preference)
    // A reload also updates labels evaluated when a scene module first loads.
    window.location.reload()
}

const initialLocale = getUiLocale()

function messageForLocale(english: string, chinese: string): string {
    if (initialLocale !== 'zh-CN' || !chinese.trim()) {
        return english
    }
    const tokens = (value: string): string => (value.match(/\{\{[^{}]+\}\}/g) || []).sort().join(',')
    return tokens(english) === tokens(chinese) ? chinese : english
}

export function localize(english: string, chinese: string, values: unknown[] = []): string {
    return messageForLocale(english, chinese).replace(/\{\{(\d+)\}\}/g, (token, index) =>
        Number(index) < values.length ? String(values[Number(index)] ?? '') : token
    )
}

export function localizeNodes(english: string, chinese: string, values: ReactNode[] = []): ReactNode[] {
    return messageForLocale(english, chinese)
        .split(/(\{\{\d+\}\})/g)
        .map((part) => {
            const match = /^\{\{(\d+)\}\}$/.exec(part)
            if (!match) {
                return part
            }
            const value = values[Number(match[1])]
            return isValidElement(value) && value.key === null
                ? cloneElement(value, { key: `i18n-${match[1]}` })
                : value
        })
}
