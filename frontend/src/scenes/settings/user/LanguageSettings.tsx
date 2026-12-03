import { LemonSelect } from '@posthog/lemon-ui'

import { getLanguagePreference, setLanguagePreference } from 'lib/utils/i18n/runtime'

export function LanguageSettings(): JSX.Element {
    return (
        <LemonSelect
            data-attr="ui-language-setting"
            value={getLanguagePreference()}
            onChange={setLanguagePreference}
            options={[
                { value: 'system', label: 'System language' },
                { value: 'zh-CN', label: '简体中文' },
                { value: 'en', label: 'English' },
            ]}
        />
    )
}
