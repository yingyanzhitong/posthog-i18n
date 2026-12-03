import type { ReactNode } from 'react'

// Preset keys are also used for filtering and telemetry; only their rendered labels change.
const dateLabels = [
    { value: 'Custom', label: 'Custom' },
    { value: 'Today', label: 'Today' },
    { value: 'Yesterday', label: 'Yesterday' },
    { value: 'Last hour', label: 'Last hour' },
    { value: 'Last 24 hours', label: 'Last 24 hours' },
    { value: 'Last 48 hours', label: 'Last 48 hours' },
    { value: 'Last 7 days', label: 'Last 7 days' },
    { value: 'Last 14 days', label: 'Last 14 days' },
    { value: 'Last 30 days', label: 'Last 30 days' },
    { value: 'Last 90 days', label: 'Last 90 days' },
    { value: 'Last 180 days', label: 'Last 180 days' },
    { value: 'Last week', label: 'Last week' },
    { value: 'Last month', label: 'Last month' },
    { value: 'This week', label: 'This week' },
    { value: 'This month', label: 'This month' },
    { value: 'This year', label: 'This year' },
    { value: 'All time', label: 'All time' },
]

export function localizeDateLabel(value: ReactNode): ReactNode {
    return typeof value === 'string' ? (dateLabels.find((option) => option.value === value)?.label ?? value) : value
}
