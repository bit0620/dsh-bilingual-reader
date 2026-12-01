import { createElement as h } from 'react'

export const name = 'dsh-bilingual-reader-client'
export const inject = ['slots']

const ID = 'dsh-bilingual-reader'
const LABEL = '双语阅读'

function TranslateIcon(owner = {}) {
  const size = owner.size ?? 16
  return h('svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  },
  h('path', { d: 'M4 5h8M8 3v2c0 4-1.5 7-4 9' }),
  h('path', { d: 'M5 11c2 2.5 4.5 4 7 5' }),
  h('path', { d: 'M14 20l4-10 4 10' }),
  h('path', { d: 'M15.5 16h5' }))
}

/**
 * The sidebar row and the main panel. The panel is an iframe to the plugin's
 * own same-origin route so the reader UI can live as plain HTML/CSS/JS without
 * coupling to the host's React internals.
 */
export function apply(ctx) {
  const slots = ctx.slots

  slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist',
    id: ID,
    order: 3,
    label: () => LABEL,
  }, TranslateIcon))

  slots.inject('main', () => slots.register({
    name: 'main',
    id: ID,
    key: ID,
    order: 3,
  }, () => h('iframe', {
    src: '/dsh-bilingual-reader/',
    title: LABEL,
    style: {
      display: 'block',
      width: '100%',
      height: '100%',
      border: '0',
      background: 'transparent',
    },
  })))
}
