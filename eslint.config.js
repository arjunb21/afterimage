import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: ["**/node_modules/**", "**/node_modules.nosync/**", "coverage/**", "data/**", "**/*.d.ts", "eval/out/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  ...tseslint.configs.stylistic,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      // Everything user-facing goes through the logger, which redacts secrets.
      "no-console": "error",
      eqeqeq: ["error", "always"],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      // With noUncheckedIndexedAccess every regex group is `string | undefined`; where the pattern
      // guarantees the group, `m[1]!` says so honestly. Reviewed case by case.
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  {
    files: ["src/dashboard/public/**/*.js", "demo/sites/**/*.js"],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ["test/**", "eval/**"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
  {
    // The CLI, measurement and demo scripts talk to a human on the terminal.
    files: ["src/cli.ts", "eval/**", "scripts/**", "bin/**", "demo/**"],
    rules: { "no-console": "off" },
  },
);
