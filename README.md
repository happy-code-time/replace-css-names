# 🔄 `@hctlabs/replace-css-names` (v2.0.0)

[![License: MIT](https://img.shields.io/badge/License-MIT-00f5d4.svg)](https://opensource.org/licenses/MIT)
[![Author: hctlabs](https://img.shields.io/badge/Author-hctlabs-38bdf8.svg)](https://github.com/happy-code-time)

High-performance `O(N)` CSS, SCSS, Twig, HTML, and React (`TSX`/`JSX`/`JS`) class and ID obfuscator supporting **Atomic (`1:1`)**, **Bundle (`.x12X { ... }`)**, and **Hybrid** modes with full parity with `hctlabs/css-class-shield`.

---

## 🚀 Usage

```js
import { ReplaceCssNames } from "@hctlabs/replace-css-names";

const transformedTwig = await new ReplaceCssNames({
  type: "twig",
  mode: "atomic",
  path: "templates/home/index.html.twig",
  data: rawTwigString,
  matches: extracted.js,
});
```
