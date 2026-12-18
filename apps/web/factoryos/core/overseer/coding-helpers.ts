export const TERMINAL_MATTE_FALLBACK_URL =
  "https://shortforge.gokul.software/terminal-matte.svg";

export type CodingLanguage =
  | "PYTHON"
  | "JAVASCRIPT"
  | "TYPESCRIPT"
  | "SQL"
  | "BASH"
  | "GO"
  | "JAVA"
  | "RUST"
  | "CPP";

export type CodingHighlightKind = "info" | "bug" | "fix";

export interface CodingBeat {
  stateType: "BUG" | "OUTPUT" | "FIX" | "PRO_TIP";
  label: string;
  headline: string;
  explanation: string;
  codeSnippet: string;
  highlightLines: number[];
  highlightKind: CodingHighlightKind;
  terminalOutput?: string;
  narration: string;
}

export interface CodingScript {
  topic: string;
  language: CodingLanguage;
  fileName: string;
  introTitle: string;
  introSubtitle: string;
  beats: CodingBeat[];
  outroTitle: string;
  outroSubtitle: string;
  cta: string;
}

const SUPPORTED_LANGUAGES: Record<string, CodingLanguage> = {
  py: "PYTHON",
  python: "PYTHON",
  js: "JAVASCRIPT",
  javascript: "JAVASCRIPT",
  ts: "TYPESCRIPT",
  typescript: "TYPESCRIPT",
  sql: "SQL",
  sh: "BASH",
  bash: "BASH",
  go: "GO",
  golang: "GO",
  java: "JAVA",
  rs: "RUST",
  rust: "RUST",
  cpp: "CPP",
  "c++": "CPP",
};

export function normalizeLanguage(lang: string): CodingLanguage {
  const key = String(lang || "python").trim().toLowerCase();
  return SUPPORTED_LANGUAGES[key] || "PYTHON";
}

export function normalizeCodeSnippet(raw: string, maxLines = 10, maxCharsPerLine = 42): string {
  const stripped = String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/^```[a-zA-Z0-9_+-]*\n?/gm, "")
    .replace(/```$/gm, "")
    .trim();

  const outLines: string[] = [];
  for (const line of stripped.split("\n")) {
    if (outLines.length >= maxLines) break;
    if (line.length <= maxCharsPerLine) {
      outLines.push(line);
    } else {
      outLines.push(line.slice(0, maxCharsPerLine - 1) + "…");
    }
  }
  return outLines.join("\n");
}

const CURATED_CODING_TOPICS: Array<{ match: RegExp; script: CodingScript }> = [
  {
    match: /mutable\s+default/i,
    script: {
      topic: "Python Mutable Default Argument Trap",
      language: "PYTHON",
      fileName: "mutable_default.py",
      introTitle: "PYTHON MUTABLE DEFAULT TRAP",
      introSubtitle: "Why this Python function breaks on the second call",
      outroTitle: "CLEAN CODE. ZERO SURPRISES.",
      outroSubtitle: "Never use a mutable list or dict as a Python default argument.",
      cta: "Save & Subscribe for daily dev tips!",
      beats: [
        {
          stateType: "BUG",
          label: "HOOK / PROBLEM",
          headline: "Why does bucket keep growing?",
          explanation: "Calling add_item('b') unexpectedly returns two items instead of one.",
          codeSnippet: normalizeCodeSnippet(
            "def add_item(item, bucket=[]):\n    bucket.append(item)\n    return bucket\n\nprint(add_item('a'))\nprint(add_item('b'))",
          ),
          highlightLines: [1, 2],
          highlightKind: "bug",
          narration:
            "Why does this Python function break on the second call? Notice bucket equals an empty list in the function signature.",
        },
        {
          stateType: "OUTPUT",
          label: "UNDER THE HOOD",
          headline: "Evaluated once at def time",
          explanation: "Python creates the default list once when defining the function, not on each call.",
          codeSnippet: normalizeCodeSnippet(
            "def add_item(item, bucket=[]):\n    bucket.append(item)\n    return bucket\n\nprint(add_item('a'))\nprint(add_item('b'))",
          ),
          highlightLines: [1, 5, 6],
          highlightKind: "info",
          terminalOutput: "['a']\n['a', 'b']  # shared list!",
          narration:
            "Python evaluates default arguments once when the function is defined, so every call mutates the exact same list in memory.",
        },
        {
          stateType: "FIX",
          label: "THE FIX",
          headline: "Use None as the sentinel",
          explanation: "Create a fresh list inside the function body whenever bucket is None.",
          codeSnippet: normalizeCodeSnippet(
            "def add_item(item, bucket=None):\n    if bucket is None:\n        bucket = []\n    bucket.append(item)\n    return bucket",
          ),
          highlightLines: [1, 2, 3],
          highlightKind: "fix",
          terminalOutput: "['a']\n['b']  # clean isolation",
          narration:
            "Set the default to None, then initialize a fresh list inside the body so each call stays isolated.",
        },
        {
          stateType: "PRO_TIP",
          label: "PRO TIP",
          headline: "Lint for B006 automatically",
          explanation: "Enable Ruff rule B006 in CI to catch mutable default arguments before they hit production.",
          codeSnippet: normalizeCodeSnippet(
            "# ruff.toml\n[lint]\nselect = [\"B006\"]\n# Flags def fn(x=[]): ...",
          ),
          highlightLines: [3],
          highlightKind: "info",
          narration:
            "Pro tip: enable Ruff rule B006 in your linter so mutable defaults are caught automatically in CI.",
        },
      ],
    },
  },
  {
    match: /event\s+loop|microtask/i,
    script: {
      topic: "JavaScript Event Loop & Microtasks",
      language: "JAVASCRIPT",
      fileName: "event_loop.js",
      introTitle: "JS EVENT LOOP & MICROTASKS",
      introSubtitle: "Why Promise.then always beats setTimeout(0)",
      outroTitle: "MASTER ASYNC ORDERING.",
      outroSubtitle: "Microtasks drain completely before the next macrotask runs.",
      cta: "Save & Subscribe for daily dev tips!",
      beats: [
        {
          stateType: "BUG",
          label: "HOOK / PROBLEM",
          headline: "Which line logs first?",
          explanation: "Both callbacks have zero delay, yet one consistently jumps ahead.",
          codeSnippet: normalizeCodeSnippet(
            "console.log('1: sync');\nsetTimeout(() => console.log('2: timer'), 0);\nPromise.resolve().then(() => {\n  console.log('3: promise');\n});\nconsole.log('4: sync end');",
          ),
          highlightLines: [2, 3],
          highlightKind: "bug",
          narration:
            "In JavaScript, if setTimeout zero and Promise.then both run immediately, which one logs first?",
        },
        {
          stateType: "OUTPUT",
          label: "UNDER THE HOOD",
          headline: "Microtask queue wins",
          explanation: "The runtime drains the entire Promise microtask queue before checking timers.",
          codeSnippet: normalizeCodeSnippet(
            "console.log('1: sync');\nsetTimeout(() => console.log('2: timer'), 0);\nPromise.resolve().then(() => {\n  console.log('3: promise');\n});\nconsole.log('4: sync end');",
          ),
          highlightLines: [1, 3, 6],
          highlightKind: "info",
          terminalOutput: "1: sync\n4: sync end\n3: promise\n2: timer",
          narration:
            "Sync code runs first, then the Promise microtask queue drains completely before setTimeout ever executes.",
        },
        {
          stateType: "FIX",
          label: "THE FIX",
          headline: "Use async/await for clarity",
          explanation: "Explicit await boundaries make execution order obvious to every reader.",
          codeSnippet: normalizeCodeSnippet(
            "async function runTasks() {\n  console.log('1: start');\n  await Promise.resolve();\n  console.log('2: microtask');\n}",
          ),
          highlightLines: [3, 4],
          highlightKind: "fix",
          narration:
            "Prefer clean async and await boundaries when order matters so teammates do not have to guess queue priority.",
        },
        {
          stateType: "PRO_TIP",
          label: "PRO TIP",
          headline: "Avoid microtask starvation",
          explanation: "Recursive Promise chains block rendering frames; yield with setTimeout when batching heavy work.",
          codeSnippet: normalizeCodeSnippet(
            "// Yield to browser paint\nawait new Promise(r => setTimeout(r, 0));",
          ),
          highlightLines: [2],
          highlightKind: "info",
          narration:
            "Pro tip: never spin recursive microtasks in the browser, or you will starve UI rendering frames.",
        },
      ],
    },
  },
];

export function buildCodingScript(topic: string): CodingScript {
  const cleanTopic = String(topic || "Python Mutable Default Argument Trap").trim();
  for (const entry of CURATED_CODING_TOPICS) {
    if (entry.match.test(cleanTopic)) {
      return entry.script;
    }
  }

  return {
    topic: cleanTopic,
    language: "TYPESCRIPT",
    fileName: "clean_code.ts",
    introTitle: cleanTopic.toUpperCase().slice(0, 36),
    introSubtitle: "Spot the subtle bug, trace the output, and ship the clean fix",
    outroTitle: "CLEAN CODE. ZERO SURPRISES.",
    outroSubtitle: "Small safeguards prevent silent production bugs.",
    cta: "Save & Subscribe for daily dev tips!",
    beats: [
      {
        stateType: "BUG",
        label: "HOOK / PROBLEM",
        headline: "Spot the hidden edge case",
        explanation: `Understanding ${cleanTopic} starts with seeing how naive code fails under edge inputs.`,
        codeSnippet: normalizeCodeSnippet(
          "function parseTotal(raw: string) {\n  return Number(raw) || 0;\n}\nconsole.log(parseTotal('0'));",
        ),
        highlightLines: [2],
        highlightKind: "bug",
        narration: `Let's look at ${cleanTopic} and see why a seemingly simple line can hide an edge-case bug.`,
      },
      {
        stateType: "OUTPUT",
        label: "UNDER THE HOOD",
        headline: "Why the runtime behaves this way",
        explanation: "Type coercion and fallback operators can mask valid falsy values like zero.",
        codeSnippet: normalizeCodeSnippet(
          "const val = Number('0'); // 0\nconst res = val ?? 10;   // 0",
        ),
        highlightLines: [1, 2],
        highlightKind: "info",
        terminalOutput: "Input: '0' -> Safe Output: 0",
        narration: "Tracing the actual runtime values shows where implicit coercion diverges from your intent.",
      },
      {
        stateType: "FIX",
        label: "THE FIX",
        headline: "Guard explicitly on nullish values",
        explanation: "Use Number.isFinite and nullish coalescing so valid zeros are preserved.",
        codeSnippet: normalizeCodeSnippet(
          "function parseTotal(raw: string) {\n  const n = Number(raw);\n  return Number.isFinite(n) ? n : 0;\n}",
        ),
        highlightLines: [2, 3],
        highlightKind: "fix",
        narration: "Replacing loose truthy checks with explicit finite guards keeps edge cases rock solid.",
      },
      {
        stateType: "PRO_TIP",
        label: "PRO TIP",
        headline: "Write a 3-line regression test",
        explanation: "Pin boundary values like 0, empty string, and NaN in Vitest before merging.",
        codeSnippet: normalizeCodeSnippet(
          "expect(parseTotal('0')).toBe(0);\nexpect(parseTotal('bad')).toBe(0);",
        ),
        highlightLines: [1, 2],
        highlightKind: "info",
        narration: "Pro tip: always pin boundary inputs in a fast unit test before shipping.",
      },
    ],
  };
}
