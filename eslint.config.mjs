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
  {
    rules: {
      /* `useActionState`'s signature is `(previousState, formData)`, and this
         codebase already names an unused first argument `_prev` throughout
         (teacher-actions.ts, user-actions.ts) as documentation that it is
         required by the hook's contract, not forgotten. The default rule has
         no ignore pattern, so it only happened not to fire before because
         every one of those actions still reads its `form` argument; S7 added
         `createWeeklyBatchAction`, a form-triggered action with no fields at
         all (a plain "Build this week's batch" button), where BOTH arguments
         are legitimately unused. This formalises the convention already in
         use rather than inventing a new one. */
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
]);

export default eslintConfig;
