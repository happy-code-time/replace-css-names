import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const BASE52_LEAD = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const BASE62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

export class ClassNameHasher {
    constructor(options = {}) {
        this.algorithm = options.algorithm ?? "short_seq";
        this.globalPrefix = options.globalPrefix ?? options.prefix ?? "";
        this.pathPrefix = {
            enabled: options.pathPrefix?.enabled ?? false,
            scope: options.pathPrefix?.scope ?? "file",
            length: Math.max(1, Number(options.pathPrefix?.length ?? 2)),
            separator: options.pathPrefix?.separator ?? "",
        };
        this.hashLength = Math.max(1, Number(options.hashLength ?? 3));
        this.salt = options.salt ?? "css-class-shield";

        this.assignedTokenToHash = new Map();
        this.assignedHashToToken = new Map();
        this.sequenceCounter = 0;
    }

    normalizePathScope(filePath = "") {
        if (!this.pathPrefix.enabled || !filePath || this.pathPrefix.scope === "bundle") {
            return "";
        }
        const normalized = String(filePath).replace(/\\/g, "/").trim().replace(/^\.\//, "");
        if (this.pathPrefix.scope === "directory") {
            return path.posix.dirname(normalized);
        }
        return normalized;
    }

    computePathPrefix(filePath = "") {
        const scope = this.normalizePathScope(filePath);
        if (!scope) return "";
        return this.encodeDigest(`path:${scope}`, this.pathPrefix.length, this.globalPrefix === "");
    }

    generate(token, type = "class", filePath = "") {
        const cleanToken = token.replace(/^[.#]/, "");
        const scope = this.normalizePathScope(filePath);
        const cacheKey = `${scope}::${type}::${cleanToken}`;

        if (this.assignedTokenToHash.has(cacheKey)) {
            return this.assignedTokenToHash.get(cacheKey);
        }

        const pPrefix = this.computePathPrefix(filePath);
        const fullPrefix = `${this.globalPrefix}${pPrefix}${pPrefix ? this.pathPrefix.separator : ""}`;
        const mustStartWithLetter = fullPrefix === "";

        let candidate = "";
        if (this.algorithm === "short_seq") {
            do {
                const seq = this.generateSequentialId(this.sequenceCounter++);
                candidate = `${fullPrefix}${seq}`;
            } while (this.assignedHashToToken.has(candidate));
        } else {
            let attempt = 0;
            do {
                const payload = attempt === 0 ? `${scope}::${cleanToken}` : `${scope}::${cleanToken}#${attempt}`;
                const core = this.encodeDigest(payload, this.hashLength, mustStartWithLetter);
                candidate = `${fullPrefix}${core}`;
                attempt++;
            } while (
                this.assignedHashToToken.has(candidate) &&
                this.assignedHashToToken.get(candidate) !== cacheKey
            );
        }

        this.assignedTokenToHash.set(cacheKey, candidate);
        this.assignedHashToToken.set(candidate, cacheKey);
        return candidate;
    }

    generateSequentialId(index) {
        const leadLen = BASE52_LEAD.length;
        const letterIndex = Math.floor(index / 9) % leadLen;
        const digit = (index % 9) + 1;
        const epoch = Math.floor(index / (9 * leadLen));
        const leadChar = BASE52_LEAD[letterIndex];
        return epoch === 0 ? `${leadChar}${digit}` : `${leadChar}${digit}${BASE52_LEAD[epoch % leadLen]}`;
    }

    fnv1a32(str) {
        let hash = 0x811c9dc5;
        const buf = Buffer.from(str, "utf8");
        for (let i = 0; i < buf.length; i++) {
            hash ^= buf[i];
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        return hash >>> 0;
    }

    encodeDigest(input, length, mustStartWithLetter) {
        const salted = `${this.salt}|${input}`;
        let bytes;

        if (this.algorithm === "sha256_base62" || this.algorithm === "xxh3_base62") {
            bytes = crypto.createHmac("sha256", this.salt).update(input).digest();
        } else {
            const h1 = this.fnv1a32(`${salted}:0`);
            const h2 = this.fnv1a32(`${salted}:1`);
            bytes = Buffer.alloc(8);
            bytes.writeUInt32BE(h1, 0);
            bytes.writeUInt32BE(h2, 4);
        }

        let out = "";
        for (let i = 0; i < length; i++) {
            const b = bytes[i % bytes.length] ^ (i * 31);
            if (i === 0 && mustStartWithLetter) {
                out += BASE52_LEAD[b % BASE52_LEAD.length];
            } else {
                out += BASE62[b % BASE62.length];
            }
        }
        return out;
    }
}

/**
 * Modernized ReplaceCssNames v2.0.0
 * - Supports types: "css" | "scss" | "react" | "tsx" | "jsx" | "twig" | "html"
 * - Supports mode:
 *   * "atomic" (Option 2: bg-red -> a1, text-100 -> a2, font-bold -> a3)
 *   * "bundle" (Option 1: "bg-red text-100 font-bold" -> "x12X" + synthesizes `.x12X { ... }`)
 *   * "hybrid" (bundles multi-class static chains, atomically replaces single/dynamic classes)
 * - Uses O(1) Map lookup instead of legacy O(N*M) Array.filter + recursive Promise chains
 */
export class ReplaceCssNames {
    constructor(configuration = {}) {
        this.config = configuration && typeof configuration === "object" ? configuration : {};
        this.type = String(this.config.type ?? "css").toLowerCase();
        this.mode = String(this.config.mode ?? "atomic").toLowerCase(); // "atomic" | "bundle" | "hybrid"
        this.path = typeof this.config.path === "string" ? this.config.path : "";
        this.output = typeof this.config.output === "string" ? this.config.output : undefined;
        this.appendOutput = Boolean(this.config.appendOutput ?? false);
        this.data = typeof this.config.data === "string" ? this.config.data : undefined;
        this.matches = Array.isArray(this.config.matches) ? this.config.matches : [];
        this.declarations = this.config.declarations && typeof this.config.declarations === "object" ? this.config.declarations : {};
        this.ignore = Array.isArray(this.config.ignore) ? this.config.ignore : [];
        this.attributes = Array.isArray(this.config.attributes)
            ? Array.from(new Set(["class", "className", "id", ...this.config.attributes]))
            : ["class", "className", "id"];
        this.helperFunctions = Array.isArray(this.config.helperFunctions)
            ? this.config.helperFunctions
            : ["clsx", "cn", "classnames", "classNames", "twMerge"];
        this.forceReplace = Array.isArray(this.config.forceReplace) ? this.config.forceReplace : [];
        this.encoding = typeof this.config.encoding === "string" ? this.config.encoding : "UTF-8";

        this.hasher = this.config.hasher ?? new ClassNameHasher({
            algorithm: this.config.algorithm ?? "fnv1a_base62",
            globalPrefix: this.config.globalPrefix ?? this.config.prefix ?? "x",
            pathPrefix: this.config.pathPrefix ?? { enabled: true, scope: "file", length: 2, separator: "" },
            hashLength: this.config.hashLength ?? 3,
            salt: this.config.salt ?? "css-class-shield",
        });

        // Build O(1) lookup maps for class and ID replacements
        this.classMap = new Map();
        this.idMap = new Map();
        this.cssSelectorMap = new Map();

        for (const m of this.matches) {
            if (!m || !m.find || !m.replace) continue;
            const cleanFind = m.find.replace(/^[.#]/, "");
            const unescapedFind = cleanFind.replace(/\\(.)/g, "$1");
            const cleanReplace = m.replace.replace(/^[.#]/, "");
            if (m.type === "id" || m.find.startsWith("#")) {
                this.idMap.set(cleanFind, cleanReplace);
                this.idMap.set(unescapedFind, cleanReplace);
                this.cssSelectorMap.set(`#${cleanFind}`, `#${cleanReplace}`);
                this.cssSelectorMap.set(`#${unescapedFind}`, `#${cleanReplace}`);
            } else {
                this.classMap.set(cleanFind, cleanReplace);
                this.classMap.set(unescapedFind, cleanReplace);
                this.cssSelectorMap.set(`.${cleanFind}`, `.${cleanReplace}`);
                this.cssSelectorMap.set(`.${unescapedFind}`, `.${cleanReplace}`);
            }
        }

        this.synthesizedBundles = new Map(); // bundleHash -> string[] (source classes)
        this.matchResult = [];

        if (this.config.autoRun !== false) {
            return this.replace();
        }
    }

    inIgnoreList(word, type = "class") {
        const clean = word.replace(/^[.#]/, "");
        for (const item of this.ignore) {
            if (item === word || item === clean) return true;
            if (item.startsWith(".") && type === "class" && item.slice(1) === clean) return true;
            if (item.startsWith("#") && type === "id" && item.slice(1) === clean) return true;
            if (item.endsWith("*") && clean.startsWith(item.slice(0, -1).replace(/^[.#]/, ""))) return true;
        }
        return false;
    }

    loadInputData() {
        if (typeof this.data !== "string") {
            throw new Error(`Expected type string for data, got: ${typeof this.data}.`);
        }
        if (!this.data.includes("{") && !this.data.includes("<") && fs.existsSync(this.data)) {
            this.path = this.path || this.data;
            this.data = fs.readFileSync(this.data, this.encoding);
        }
    }

    /**
     * Mode 1 (Bundle) + Mode 2 (Atomic) class list transformer
     */
    transformClassListString(rawValue, attrType = "class") {
        const trimmed = rawValue.trim();
        if (!trimmed) return rawValue;

        const tokens = trimmed.split(/\s+/).filter(Boolean);
        if (attrType === "id") {
            return tokens
                .map((t) => (this.inIgnoreList(t, "id") ? t : this.idMap.get(t) ?? t))
                .join(" ");
        }

        const keptIgnored = [];
        const obfuscable = [];

        for (const token of tokens) {
            if (this.inIgnoreList(token, "class")) {
                keptIgnored.push(token);
            } else {
                obfuscable.push(token);
            }
        }

        if (obfuscable.length === 0) {
            return keptIgnored.join(" ");
        }

        // Option 1: Bundle Mode ("bg-red text-100 font-bold" -> "x12X")
        if (this.mode === "bundle" || (this.mode === "hybrid" && obfuscable.length > 1)) {
            const bundleKey = obfuscable.join(" ");
            const bundleHash = this.hasher.generate(bundleKey, "class", this.path);
            this.synthesizedBundles.set(bundleHash, obfuscable);
            this.matchResult.push({ find: bundleKey, replace: bundleHash, type: "bundle" });
            return [bundleHash, ...keptIgnored].join(" ");
        }

        // Option 2: Atomic Mode ("bg-red" -> "a1", "text-100" -> "a2", "font-bold" -> "a3")
        const replaced = obfuscable.map((token) => {
            if (this.classMap.has(token)) {
                const rep = this.classMap.get(token);
                this.matchResult.push({ find: token, replace: rep, type: "class" });
                return rep;
            }
            return token;
        });

        return [...replaced, ...keptIgnored].join(" ");
    }

    /**
     * Fast single-pass CSS selector replacer (replaces `.class` and `#id` including escaped Tailwind selectors
     * like `.hover\:bg-\[\#1AD5B0\]\/40` only outside `{ ... }` declaration bodies and comments)
     */
    replaceCssContent(cssSource) {
        if (this.mode === "bundle" && this.synthesizedBundles.size > 0) {
            return this.generateSynthesizedBundleCss();
        }

        // Replace selectors outside of declaration bodies `{ ... }` and comments
        return cssSource.replace(
            /(\/\*[\s\S]*?\*\/)|(\{[^{}]*\})|([.#](?:[a-zA-Z_-]|\\.)(?:[a-zA-Z0-9_-]|\\.)*)/g,
            (fullMatch, comment, declarationBlock, selectorToken) => {
                if (comment || declarationBlock) {
                    return fullMatch;
                }
                const type = selectorToken.startsWith("#") ? "id" : "class";
                if (this.inIgnoreList(selectorToken, type)) {
                    return selectorToken;
                }
                if (this.cssSelectorMap.has(selectorToken)) {
                    return this.cssSelectorMap.get(selectorToken);
                }
                const unescaped = selectorToken[0] + selectorToken.slice(1).replace(/\\(.)/g, "$1");
                return this.cssSelectorMap.get(unescaped) ?? selectorToken;
            }
        );
    }

    /**
     * Synthesizes dedicated `.x12X { ... }` CSS rules from extracted framework declarations (Tailwind / Bootstrap / custom CSS)
     */
    generateSynthesizedBundleCss() {
        const rules = [];
        for (const [bundleHash, sourceClasses] of this.synthesizedBundles.entries()) {
            const mergedDecls = [];
            for (const cls of sourceClasses) {
                if (this.declarations[cls]) {
                    mergedDecls.push(this.declarations[cls].replace(/;$/, "").trim());
                }
            }
            if (mergedDecls.length > 0) {
                rules.push(`.${bundleHash} { ${mergedDecls.join("; ")}; }`);
            }
        }
        return rules.join("\n");
    }

    /**
     * Transforms a Twig/JSX attribute value that may contain dynamic `{{ ... }}`, `{% ... %}`, or `${ ... }` blocks.
     * - Static segments outside `{{ ... }}` / `{% ... %}` / `${ ... }` are transformed directly.
     * - String literals (`'...'` or `"..."`) inside `{{ ... }}` or `${ ... }` (e.g. ternary branches) have their class lists transformed!
     */
    transformDynamicAttributeValue(attrVal, attrType = "class") {
        if (!attrVal.includes("{{") && !attrVal.includes("{%") && !attrVal.includes("${")) {
            return this.transformClassListString(attrVal, attrType);
        }

        const exprRegex = /(\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\$\{[\s\S]*?\})/g;
        let result = "";
        let lastIndex = 0;
        let match;

        while ((match = exprRegex.exec(attrVal)) !== null) {
            const staticPart = attrVal.slice(lastIndex, match.index);
            if (staticPart.trim()) {
                const leadSpace = /^\s+/.exec(staticPart)?.[0] ?? "";
                const trailSpace = /\s+$/.exec(staticPart)?.[0] ?? "";
                result += `${leadSpace}${this.transformClassListString(staticPart, attrType)}${trailSpace}`;
            } else {
                result += staticPart;
            }

            const exprBlock = match[0];
            if (exprBlock.startsWith("{{") || exprBlock.startsWith("${")) {
                // Only transform quoted class literals in ternary/logical branch positions (? '...' : '...', && '...', || '...')
                // Never touch comparison operands (== 'active'), array keys (item['key']), or filter args ('...'|trans)
                result += exprBlock.replace(
                    /(\?|:|&&|\|\||\?\?)\s*(["'])([^"']+)\2(?!\s*(?:==|!=|===|!==|\||\]))/g,
                    (fullLit, operator, q, litContent) => {
                        return `${operator} ${q}${this.transformClassListString(litContent, attrType)}${q}`;
                    }
                );
            } else {
                result += exprBlock;
            }

            lastIndex = exprRegex.lastIndex;
        }

        const tailStatic = attrVal.slice(lastIndex);
        if (tailStatic.trim()) {
            const leadSpace = /^\s+/.exec(tailStatic)?.[0] ?? "";
            const trailSpace = /\s+$/.exec(tailStatic)?.[0] ?? "";
            result += `${leadSpace}${this.transformClassListString(tailStatic, attrType)}${trailSpace}`;
        } else {
            result += tailStatic;
        }

        return result;
    }

    /**
     * Replaces class/className/id attributes, dynamic Twig/JSX expressions, template literals, and helper functions
     */
    replaceTemplateOrScriptContent(source) {
        let output = source;
        const escapedAttrs = this.attributes.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");

        // 1. HTML / Twig / JSX attributes: class="...", className='...' (including dynamic {{ ... }} and {% ... %})
        const htmlAttrRegex = new RegExp(`\\b(${escapedAttrs})\\s*=\\s*(["'])([\\s\\S]*?)\\2`, "g");
        output = output.replace(htmlAttrRegex, (full, attrName, quote, attrVal) => {
            const attrType = attrName === "id" ? "id" : "class";
            const transformed = this.transformDynamicAttributeValue(attrVal, attrType);
            return `${attrName}=${quote}${transformed}${quote}`;
        });

        // 2. JSX template literal attributes: className={`... ${...}`}
        const jsxTplAttrRegex = new RegExp(`\\b(${escapedAttrs})\\s*=\\s*\\{\\s*\`([\\s\\S]*?)\`\\s*\\}`, "g");
        output = output.replace(jsxTplAttrRegex, (full, attrName, tplBody) => {
            const attrType = attrName === "id" ? "id" : "class";
            const transformed = this.transformDynamicAttributeValue(tplBody, attrType);
            return `${attrName}={\`${transformed}\`}`;
        });

        // 3. Compiled React / Webpack / Rsbuild JS object properties: className:"...", className:`...`
        const jsPropStringRegex = new RegExp(`\\b(${escapedAttrs})\\s*:\\s*(["'])([^"'\\\\]*(?:\\\\.[^"'\\\\]*)*)\\2`, "g");
        output = output.replace(jsPropStringRegex, (full, propName, quote, propVal) => {
            if (!propVal.trim()) return full;
            const attrType = propName === "id" ? "id" : "class";
            const transformed = this.transformClassListString(propVal, attrType);
            return `${propName}:${quote}${transformed}${quote}`;
        });

        const jsPropTplRegex = new RegExp(`\\b(${escapedAttrs})\\s*:\\s*\`([\\s\\S]*?)\``, "g");
        output = output.replace(jsPropTplRegex, (full, propName, tplVal) => {
            const attrType = propName === "id" ? "id" : "class";
            const transformed = this.transformDynamicAttributeValue(tplVal, attrType);
            return `${propName}:\`${transformed}\``;
        });

        // 4. Helper function calls: clsx("..."), cn("..."), classNames("..."), twMerge("...")
        if (this.helperFunctions.length > 0) {
            const escapedHelpers = this.helperFunctions.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
            const helperRegex = new RegExp(`\\b(${escapedHelpers})\\s*\\(([^()]*)\\)`, "g");
            output = output.replace(helperRegex, (full, fnName, argsBody) => {
                const replacedArgs = argsBody.replace(/(["'])([^"']+)\1/g, (m, q, val) => {
                    return `${q}${this.transformClassListString(val, "class")}${q}`;
                });
                return `${fnName}(${replacedArgs})`;
            });
        }

        // 5. Force replacements (for dynamic variables or custom strings)
        for (const item of this.forceReplace) {
            if (!item || !item.find) continue;
            const cleanFind = item.find.replace(/^[.#]/, "");
            const rep = item.type === "id" ? this.idMap.get(cleanFind) : this.classMap.get(cleanFind);
            if (!rep) continue;
            for (const delim of [" ", "'", '"']) {
                output = output.split(`${cleanFind}${delim}`).join(`${rep}${delim}`);
            }
        }

        return output;
    }

    async replace() {
        this.loadInputData();

        const supportedCssTypes = ["css", "scss"];
        const supportedTemplateTypes = ["react", "tsx", "jsx", "js", "ts", "twig", "html"];

        if (!supportedCssTypes.includes(this.type) && !supportedTemplateTypes.includes(this.type)) {
            throw new Error(`Unsupported type: ${this.type}.`);
        }

        if (this.mode === "atomic" && this.matches.length === 0) {
            throw new Error("Matches are empty");
        }

        let transformed = "";
        if (supportedCssTypes.includes(this.type)) {
            transformed = this.replaceCssContent(this.data);
        } else {
            transformed = this.replaceTemplateOrScriptContent(this.data);
        }

        if (this.output) {
            fs.mkdirSync(path.dirname(this.output), { recursive: true });
            if (this.appendOutput && fs.existsSync(this.output)) {
                const prev = fs.readFileSync(this.output, this.encoding);
                fs.writeFileSync(this.output, prev ? `${prev}\n${transformed}` : transformed, this.encoding);
            } else {
                fs.writeFileSync(this.output, transformed, this.encoding);
            }
        }

        return transformed;
    }
}

export default ReplaceCssNames;
