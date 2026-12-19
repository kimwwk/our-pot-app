# Fonts

Bundled so the app looks the same offline and a build downloads nothing.
`app/layout.tsx` loads them with `next/font/local`.

| File | Source | Licence |
| --- | --- | --- |
| `PlusJakartaSans.woff2` | [google/fonts](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/plusjakartasans) at `ba5b6e5`, version 2.071 | SIL Open Font License 1.1 |
| `GeistMono.woff2` | [google/fonts](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/geistmono) at `ba5b6e5`, version 1.701 | SIL Open Font License 1.1 |
| `MaterialSymbolsOutlined.woff2` | The file Google Fonts serves for `Material+Symbols+Outlined:wght,FILL@100..700,0..1` (v391), every icon | Apache License 2.0 |

The two text fonts are the variable `.ttf` files saved as `.woff2` with fontTools, with every
character. Only the `prep` table (hinting) is removed, as in the files Google serves to phones:
with it, some browsers space the letters differently.

**`unicode-range` in `layout.tsx`:** Google serves these fonts without some of
their characters, such as → and ≈, and the phone's own font draws those. The
range lists what Google serves, so every character looks as it did before.

**Icons:** the whole icon font is here, not only the icons in use, because an
icon missing from the font shows as its name in letters.
