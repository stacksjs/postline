const toolbar = 'workspace-toolbar-button'

export const workspaceButtonStyles = {
  list: 'grid gap-2 p-3 w-full text-left aria-[current=true]:bg-panel-2 data-[unread=true]:bg-info-soft hover:bg-panel-2 transition-colors',
  command: 'flex gap-2 items-center justify-between px-3 py-2 min-h-10 w-full text-left text-body text-ui aria-selected:text-ink aria-selected:bg-nav-active hover:bg-panel-2 rounded-lg',
  link: 'text-info underline focus-visible:ring-2 focus-visible:ring-info',
  channel: 'inline-flex gap-1.5 items-center px-2.5 min-h-8 font-semibold text-xs border rounded-xl transition-colors',
  toolbar: `${toolbar} hover:bg-surface-hover text-fg-strong`,
  'toolbar-primary': `${toolbar} bg-accent-solid hover:bg-accent-solid-hover text-accent-ink shadow-md hover:shadow-lg`,
  'toolbar-secondary': `${toolbar} bg-surface-sunken hover:bg-surface-sunken-hover text-fg`,
  'toolbar-outline': `${toolbar} border-2 border-accent text-accent hover:bg-accent-soft`,
  'toolbar-danger': `${toolbar} bg-danger-solid hover:bg-danger-solid-hover text-danger-ink shadow-md hover:shadow-lg`,
}
