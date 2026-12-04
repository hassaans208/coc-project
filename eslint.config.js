import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "backups/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["apps/client/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      // Just the two long-established rules (hooks called unconditionally,
      // effect deps are complete) — eslint-plugin-react-hooks v7's
      // "recommended" bundles in the newer React-Compiler-readiness rules
      // (no setState in an effect, no mutating a ref during render, etc.),
      // which flag plenty of this codebase's existing, working, pre-React-19
      // patterns as errors. Not worth a client-wide refactor to satisfy
      // rules this project was never written against.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "react-refresh/only-export-components": "warn",
    },
  },
  {
    rules: {
      // Kept deliberately minimal — first lint config this project has
      // ever had, not an opportunity to impose a strict style on code
      // that was never written against one.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  }
);
