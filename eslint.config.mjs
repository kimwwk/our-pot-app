import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  // These sheets reset their form state in an effect when they open.
  // Restructuring that would change when the form resets, so the rule is
  // off for these files only until they are reworked.
  {
    files: [
      "components/sheets/AddExpenseSheet.tsx",
      "components/sheets/CategorySheet.tsx",
      "components/sheets/MemberSheet.tsx",
      "components/sheets/PotSheet.tsx",
    ],
    rules: { "react-hooks/set-state-in-effect": "off" },
  },
  // A plain Node (CommonJS) script run with `npm run sync-migrations`;
  // switching it to ES imports would stop it from running.
  {
    files: ["lib/data/migrations/sync-sql.js"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
]);

export default eslintConfig;
