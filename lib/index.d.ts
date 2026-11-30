export interface MatchEntry {
  find: string;
  replace: string;
  type?: "class" | "id";
}

export class ClassNameHasher {
  constructor(options?: Record<string, unknown>);
  hashName(name: string, sourceFilePath?: string, seqIndex?: number): string;
}

export class ReplaceCssNames {
  synthesizedBundles: Map<string, string>;
  constructor(options?: Record<string, unknown>);
  replace(): Promise<string>;
  transformClassListString(classListStr: string, attrType?: string): string;
  generateSynthesizedBundleCss(): string;
}

export default ReplaceCssNames;
