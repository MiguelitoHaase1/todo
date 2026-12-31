// Puts the fonts inside the page, because a Claude artifact can't load them from outside. Usage: node build.mjs → dist/system-map.html
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
const here = new URL('.', import.meta.url), fonts = new URL('fonts/', here)
const FACES = { newsreader: ["'Newsreader'", '400 500'], plex: ["'IBM Plex Mono'", '400'] }
const css = readdirSync(fonts).filter((f) => f.endsWith('.woff2')).map((f) => {
  const [family, weight] = FACES[f.replace('.woff2', '')]
  return `@font-face{font-family:${family};font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(new URL(f, fonts)).toString('base64')}) format('woff2')}`
}).join('\n')
mkdirSync(new URL('dist/', here), { recursive: true })
const out = readFileSync(new URL('page.html', here), 'utf8').replace('/*FONTS*/', () => css)
writeFileSync(new URL('dist/system-map.html', here), out)
console.log(`dist/system-map.html ${Math.round(out.length / 1024)} KB, ${css.split('@font-face').length - 1} fonts`)
