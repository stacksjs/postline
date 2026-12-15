import type { PickierOptions } from 'pickier'

const config: PickierOptions = {
  format: {
    extensions: ['ts', 'js', 'stx', 'json', 'yaml', 'md'],
    indent: 2,
    quotes: 'single',
    semi: false,
    maxAttributesPerLine: 3,
  },

  rules: {
    // TypeScript rules
    noDebugger: 'off',
    noConsole: 'off',
  },

  pluginRules: {
    // Disable regexp rules that cause false positives on route definitions
    'regexp/no-unused-capturing-group': 'off',
    'regexp/no-super-linear-backtracking': 'off',
    'regexp/optimal-quantifier-concatenation': 'off',
    // Disable style rules that conflict with common patterns or generated code
    'style/brace-style': 'off',
    'style/max-statements-per-line': 'off',
    'style/quotes': 'off',
    'indent': 'off',
    'quotes': 'off',
    // TypeScript rules
    'ts/no-top-level-await': 'off',
    // Console is intentional in this codebase
    'no-console': 'off',
    // Markdown rules — docs are authored prose, not code
    'markdown/heading-increment': 'off',
    'markdown/no-empty-links': 'off',
    'markdown/link-image-style': 'off',
    'markdown/single-title': 'off',
    'markdown/no-multiple-blanks': 'off',
    'markdown/no-reversed-links': 'off',
    'markdown/no-emphasis-as-heading': 'off',
    'markdown/fenced-code-language': 'off',
    'markdown/descriptive-link-text': 'off',
    'markdown/table-column-count': 'off',
    'markdown/no-duplicate-heading': 'off',
    'markdown/heading-style': 'off',
    'markdown/blanks-around-headings': 'off',
    'markdown/no-bare-urls': 'off',
    'markdown/reference-links-images': 'off',
    'markdown/link-image-reference-definitions': 'off',
    'markdown/code-fence-style': 'off',
    'markdown/blanks-around-fences': 'off',
    'markdown/blanks-around-lists': 'off',
    'markdown/blanks-around-tables': 'off',
    'markdown/ul-style': 'off',
    'markdown/ul-indent': 'off',
    'markdown/ol-prefix': 'off',
    'markdown/list-indent': 'off',
    // publint rules — workspace packages build dist/ on demand, so these
    // checks generate noise on a fresh checkout. Re-enable when shipping.
    'publint/file-does-not-exist': 'off',
    'publint/exports-types-should-be-first': 'off',
    'publint/use-type': 'off',
    'publint/has-module-but-no-exports': 'off',
    'publint/exports-missing-root-entrypoint': 'off',
    'publint/file-invalid-format': 'off',
    'publint/bin-file-not-executable': 'off',
    'publint/module-should-be-esm': 'off',
    // We use string concat readably in some places — preserve dev intent.
    'general/prefer-template': 'off',
    'pickier/prefer-template': 'off',
    // The buddy plugin shell deliberately uses `eval "$cmd"` to pass arbitrary
    // user-typed sub-commands through to bun. Block it project-wide rather
    // than scattering per-file disables.
    'shell/no-eval': 'off',
    // @stacksjs/components links <SettingsSidebarItem id="x" /> to <SettingsPane id="x">
    // via matching `id` component props (emitting data-settings-item / data-settings-pane,
    // not duplicate DOM ids); keep at warn until pickier skips PascalCase component props.
    'stx/no-duplicate-id': 'warn',
    // STX reactivity & component attribute wrapping (aligned across all STX apps)
    'stx/max-attributes-per-line': 'warn',
    'stx/no-inline-dom-access': ['warn', { browserGlobs: ['resources/functions/**/*.ts'] }],
  },

  ignores: [
    '**/fixtures/**',
    '**/coverage/**',
    '**/temp/**',
    // Build caches and vendored deps — never user-editable source
    '**/cache/**',
    '**/storage/framework/cache/**',
    '**/storage/framework/auto-imports/**',
    // Vendored framework defaults: `buddy upgrade` replaces this tree wholesale
    // from @stacksjs/defaults, so a finding here is upstream's to fix and a
    // local edit would be overwritten. 0.75.87 shipped four unused-parameter
    // errors in it, which failed CI's lint job on an otherwise clean app.
    '**/storage/framework/defaults/**',
    '**/storage/framework/frontend-dist/**',
    // Framework-owned for the same reason: the server entry is replaced by
    // `buddy upgrade`, and `types/` is rewritten by `buddy generate:types`.
    // 0.75.599 ships unused imports in both, which failed `buddy lint` here.
    // The desktop build's output: generated entries and built views.
    '**/storage/framework/desktop/**',
    '**/storage/framework/desktop-dmg/**',
    '**/storage/framework/desktop-windows/**',
    '**/storage/framework/desktop-linux/**',
    '**/storage/framework/server/**',
    '**/storage/framework/types/**',
    '**/.bunpress/**',
    '**/docs/deps/**',
    // Generated scaffolds copied into pantry — out of project control
    '**/pantry/**',
  ],
}

export default config
