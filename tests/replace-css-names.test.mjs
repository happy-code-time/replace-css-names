import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ExtractCssNames } from "../../extract-css-names/lib/index.mjs";
import { ReplaceCssNames } from "../lib/index.mjs";

test("ReplaceCssNames v2 (Mode 2 Atomic): replaces classes in CSS, Twig, and React JS/TSX accurately", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "replace-css-test-"));
    const sampleCss = `.bg-red{background-color:#ef4444}.text-100{color:#f3f4f6}.font-bold{font-weight:700}`;

    const extracted = await new ExtractCssNames({
        data: sampleCss,
        outputCss: path.join(tmpDir, "css.json"),
        outputJs: path.join(tmpDir, "js.json"),
    });

    // 1. Replace in CSS
    const replacedCss = await new ReplaceCssNames({
        type: "css",
        mode: "atomic",
        data: sampleCss,
        matches: extracted.css,
        output: path.join(tmpDir, "replaced.css"),
    });

    assert.equal(replacedCss, `.a1{background-color:#ef4444}.a2{color:#f3f4f6}.a3{font-weight:700}`);

    // 2. Replace in Twig template
    const sampleTwig = `<div class="bg-red text-100 font-bold js-hook"><span class="text-100">Symfony</span></div>`;
    const replacedTwig = await new ReplaceCssNames({
        type: "twig",
        mode: "atomic",
        data: sampleTwig,
        matches: extracted.js,
        ignore: ["js-*"],
    });

    assert.equal(replacedTwig, `<div class="a1 a2 a3 js-hook"><span class="a2">Symfony</span></div>`);

    // 3. Replace in React / JSX / bundled JS
    const sampleReact = `createElement("div",{className:"bg-red font-bold",defaultClass:"text-100"})`;
    const replacedReact = await new ReplaceCssNames({
        type: "react",
        mode: "atomic",
        data: sampleReact,
        matches: extracted.js,
        attributes: ["defaultClass"],
    });

    assert.equal(replacedReact, `createElement("div",{className:"a1 a3",defaultClass:"a2"})`);

    fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("ReplaceCssNames v2 (Mode 1 Bundle): collapses class chains into a single path-prefixed hash and synthesizes CSS", async () => {
    const sampleCss = `
        .bg-red { background-color: #ef4444; }
        .text-100 { color: #f3f4f6; }
        .font-bold { font-weight: 700; }
    `;

    const extracted = await new ExtractCssNames({
        data: sampleCss,
        outputCss: "",
        outputJs: "",
    });

    const sampleTwig = `<div class="bg-red text-100 font-bold">Hello Bundle Mode</div>`;
    const replacer = new ReplaceCssNames({
        autoRun: false,
        type: "twig",
        mode: "bundle",
        path: "templates/admin/dashboard.html.twig",
        data: sampleTwig,
        declarations: extracted.declarations,
        algorithm: "fnv1a_base62",
        globalPrefix: "x",
        pathPrefix: { enabled: true, scope: "file", length: 2, separator: "" },
        hashLength: 3,
        salt: "dietspremium-prod-v1",
    });

    const replacedTwig = await replacer.replace();
    const synthesizedCss = replacer.generateSynthesizedBundleCss();

    assert.equal(replacedTwig, `<div class="xgG6og">Hello Bundle Mode</div>`);
    assert.equal(synthesizedCss, `.xgG6og { background-color: #ef4444; color: #f3f4f6; font-weight: 700; }`);
});
