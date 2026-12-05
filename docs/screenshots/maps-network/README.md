# Maps and network visual verification

Captured with the repository Playwright tests at 375 and 1440 CSS pixels, in light and dark mode.
The local database is disposable. The Drancy tender metadata is copied from the pinned BOAMP 26-64087 notice; its TEST reference is local only.
The route is explicitly labelled TEST ONLY and ESTIMATE. Its amount and days are test inputs, not a carrier quotation; its coordinates come from the official UN/LOCODE extract.
Development-only browser chrome is excluded. The tests assert that the page does not overflow horizontally.

| View | 375 light | 375 dark | 1440 light | 1440 dark |
| --- | --- | --- | --- | --- |
| countries | [Preview](countries-375-light.png) | [Preview](countries-375-dark.png) | [Preview](countries-1440-light.png) | [Preview](countries-1440-dark.png) |
| routes | [Preview](routes-375-light.png) | [Preview](routes-375-dark.png) | [Preview](routes-1440-light.png) | [Preview](routes-1440-dark.png) |
| network | [Preview](network-375-light.png) | [Preview](network-375-dark.png) | [Preview](network-1440-light.png) | [Preview](network-1440-dark.png) |

Run `npx playwright test --config playwright.maps.config.ts` from `tests`, with the normal local test-stack variables. This capture test rejects a non-local base URL.
