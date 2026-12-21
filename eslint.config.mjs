import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import tseslint from "typescript-eslint";

const TESTS = "**/*.test.{ts,tsx}";

const ROLES = [
  ...[
    "BinaryExpression[operator=/^[!=]==?$/]:matches([left.property.name='label'], [left.name='label'])[right.value=/^(QB|C)$/]",
    "BinaryExpression[operator=/^[!=]==?$/]:matches([right.property.name='label'], [right.name='label'])[left.value=/^(QB|C)$/]",
    "SwitchStatement:matches([discriminant.property.name='label'], [discriminant.name='label']) > SwitchCase[test.value=/^(QB|C)$/]",
  ].map((selector) => ({
    selector,
    message: "Tags are editable, so two players can be tagged QB, or none. Find the quarterback or centre with quarterback() or centre() from lib/play/roles.ts and compare ids, as playback does (f3e82a8).",
  })),
  {
    selector: "BinaryExpression[operator=/^[!=]==?$/]:matches([left.property.name='id'], [left.name='id'])[right.value=/^o[12]$/]",
    message: "o1 and o2 are only the default centre and quarterback slots. Call centre() or quarterback() from lib/play/roles.ts, which owns that fallback.",
  },
];

const SCREEN = {
  selector: "JSXAttribute[name.name='data-export']",
  message: "data-export has had no consumer since 239aca5; wrap screen-only UI in <ScreenOnly> so print hides it too",
};

const FIELD_FILES = ["lib/play/**/*.{ts,tsx}", "lib/render/**/*.{ts,tsx}"];
/** A retyped field bound: a sideline, the backfield, the deepest spot, the line-of-scrimmage gap, or the old -36 deep bound. */
const BOUNDS = {
  selector: "Literal[raw=/^(1\\.2|28\\.8|7\\.4|48\\.8|0\\.9)$/], UnaryExpression[operator='-'] > Literal[raw='36']",
  message: "Field bounds live in lib/play/bounds.ts (6a94d46 missed a -36 literal)",
};

/** A name cut short by hand: an ellipsis, a line clamp, or hidden overflow on text that will not wrap. */
const CLIPPED = {
  selector: [
    "Literal[value=/\\b(truncate|text-ellipsis|text-clip|line-clamp-\\d+)\\b|(?=.*\\boverflow-(x-)?hidden\\b)(?=.*\\bwhitespace-nowrap\\b)/]",
    "TemplateElement[value.raw=/\\b(truncate|text-ellipsis|text-clip|line-clamp-\\d+)\\b|(?=.*\\boverflow-(x-)?hidden\\b)(?=.*\\bwhitespace-nowrap\\b)/]",
    "Property[key.name=/^(textOverflow|WebkitLineClamp)$/]",
  ].join(", "),
  message:
    "A coach's name cut short with no way to read it whole is how two lineups both read 'Saturday vs Falcons - Rot…' (22ec4c9). " +
    "Render a name with <NameText> from components/NameText.tsx: it wraps, or with oneLine keeps the whole name in its title. " +
    "For words that are not a coach's name, disable this line and say what they are.",
};

/** Direct localStorage writes outside the allowlisted storage/prefs/sync modules can silently bypass account sync (notifyDeviceWrite). */
const DIRECT_STORAGE = {
  selector: "CallExpression[callee.object.name='localStorage'][callee.property.name=/^(setItem|removeItem)$/]",
  message:
    "Direct localStorage writes outside the designated storage/prefs/sync modules can bypass account sync (lib/device-writes.ts). " +
    "Route persisted state through a dedicated lib/ module that calls notifyDeviceWrite() and add it to STORAGE_OWNERS in eslint.config.mjs.",
};

const STORAGE_OWNERS = [
  "lib/play/storage.ts",
  "lib/play/current-book.ts",
  "lib/play/reader.ts",
  "lib/sharing/shares.ts",
  "lib/deepfield.ts",
  "lib/endzone.ts",
  "lib/los.ts",
  "lib/theme.ts",
  "lib/account/prefs.ts",
  "lib/account/state.ts",
  "lib/org/sync.ts",
  "lib/diagnostics.ts",
];

/** Server credentials must never be exposed via NEXT_PUBLIC_ environment variables. */
const PUBLIC_SECRETS = {
  selector: [
    "MemberExpression[property.name=/^NEXT_PUBLIC_(UPSTASH_|KV_|DATABASE_URL|CLERK_SECRET_)/]",
    "Literal[value=/NEXT_PUBLIC_(UPSTASH_|KV_|DATABASE_URL|CLERK_SECRET_)/]",
  ].join(", "),
  message: "Redis, Postgres, and Clerk secrets are server-only and must never use NEXT_PUBLIC_.",
};

/** Design contract: use sticker PNGs or minimal UI symbols (▶ ✕ ★ ⇄), never Unicode emoji in UI copy. */
const NO_EMOJI = {
  selector: [
    "Literal[value=/[\\uD83C-\\uD83E][\\uDC00-\\uDFFF]/]",
    "TemplateElement[value.raw=/[\\uD83C-\\uD83E][\\uDC00-\\uDFFF]/]",
    "JSXText[value=/[\\uD83C-\\uD83E][\\uDC00-\\uDFFF]/]",
  ].join(", "),
  message: "Do not use emoji in UI copy; use sticker PNG icons via <Sticker> or plain words.",
};

/** Test fixtures must not silence strict type checks with `as never`. */
const NO_NEVER_CAST = {
  selector: "TSAsExpression[typeAnnotation.type='TSNeverKeyword']",
  message: "Do not bypass strict types with `as never` in tests; construct typed fixtures instead.",
};

const BASE_RESTRICTED = [...ROLES, SCREEN, CLIPPED, PUBLIC_SECRETS, DIRECT_STORAGE];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": ["error", { "ts-ignore": true, "ts-expect-error": true }],
      "@typescript-eslint/no-unnecessary-condition": "off",
    },
  },
  {
    files: ["lib/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "app/**/*.{ts,tsx}"],
    ignores: ["lib/play/roles.ts", TESTS],
    rules: { "no-restricted-syntax": ["error", ...BASE_RESTRICTED] },
  },
  {
    files: ["components/**/*.{ts,tsx}", "app/**/*.{ts,tsx}"],
    ignores: [TESTS],
    rules: { "no-restricted-syntax": ["error", ...BASE_RESTRICTED, NO_EMOJI] },
  },
  // allowlisted storage/prefs/sync modules that own localStorage keys and call notifyDeviceWrite
  {
    files: STORAGE_OWNERS,
    rules: { "no-restricted-syntax": ["error", ...ROLES, SCREEN, CLIPPED, PUBLIC_SECRETS] },
  },
  // the one component that decides how a name shrinks
  { files: ["components/NameText.tsx"], rules: { "no-restricted-syntax": ["error", ...ROLES, SCREEN, PUBLIC_SECRETS, DIRECT_STORAGE, NO_EMOJI] } },
  // a later block's options replace an earlier one's, so field blocks repeat the full applicable list
  {
    files: FIELD_FILES,
    ignores: ["lib/play/bounds.ts", "lib/play/roles.ts", ...STORAGE_OWNERS, TESTS],
    rules: { "no-restricted-syntax": ["error", ...BASE_RESTRICTED, BOUNDS] },
  },
  {
    files: ["lib/play/storage.ts", "lib/play/current-book.ts", "lib/play/reader.ts"],
    rules: { "no-restricted-syntax": ["error", ...ROLES, SCREEN, CLIPPED, PUBLIC_SECRETS, BOUNDS] },
  },
  { files: ["lib/play/roles.ts"], rules: { "no-restricted-syntax": ["error", BOUNDS, CLIPPED, PUBLIC_SECRETS, DIRECT_STORAGE] } },
  // Child-name privacy boundary: roster/lineup data must never enter play SVGs, share links, or non-roster play exports
  {
    files: [
      "lib/render/**/*.{ts,tsx}",
      "lib/sharing/**/*.{ts,tsx}",
      "lib/play/share.ts",
      "lib/export/binder.ts",
      "lib/export/card.ts",
      "lib/export/flyer.ts",
      "lib/export/playbook-file.ts",
      "lib/export/postcard.ts",
      "lib/export/pptx.ts",
      "lib/export/slides.ts",
      "lib/export/transfer.ts",
      "lib/export/wristband.ts",
    ],
    ignores: [TESTS],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/roster", "**/roster.*", "**/lineup", "**/lineup.*"],
              message: "Player names from the roster must never leak into play SVGs, share links, or non-roster exports.",
            },
          ],
        },
      ],
    },
  },
  // Server-only store boundary: client components never import Redis, Postgres, or server stores directly
  {
    files: ["components/**/*.{ts,tsx}"],
    ignores: [TESTS],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/lib/redis/*",
                "@/lib/db/*",
                "@/lib/sharing/store",
                "@/lib/account/store",
                "@/lib/account/session",
                "@/lib/org/store",
                "@/lib/org/teams",
                "@/lib/org/access",
                "@/lib/org/presence",
              ],
              message: "Server stores, database connections, and session helpers must stay on the server.",
            },
          ],
        },
      ],
    },
  },
  { files: [TESTS], rules: { "no-restricted-syntax": ["error", NO_NEVER_CAST] } },
  { files: ["**/*.mjs", "**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
  globalIgnores(["playwright-report/**", "test-results/**", "blob-report/**", ".next/**", "out/**", "build/**", "next-env.d.ts", "design/**", "node_modules/**",
    // A copy of the arc-formal-verification skill's tool, kept unedited so it can be replaced with a newer one.
    ".claude/skills/formal-arc-play-flag/scripts/formal.mjs"]),
]);

export default eslintConfig;
