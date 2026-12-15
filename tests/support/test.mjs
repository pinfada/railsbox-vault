import { expect, test as base } from "@playwright/test";

import { instrumenterNavigationFirefox } from "./navigation-firefox.mjs";
import { instrumenterNavigationWebkit } from "./navigation-webkit.mjs";

/**
 * Fixture automatique commune aux suites du gate. Elle branche les récupérations mesurées
 * (Firefox #178, WebKit #217) avant la page standard et sur toute page créée avec `context.newPage()`.
 */
export const test = base.extend({
  _navigationFirefox: [
    async ({ context, browserName }, use, testInfo) => {
      const brancher = (page) => {
        const reglages = {
          browserName,
          baseURL: testInfo.project.use.baseURL,
          annoter: (annotation) => testInfo.annotations.push(annotation),
        };
        instrumenterNavigationFirefox(page, reglages);
        instrumenterNavigationWebkit(page, reglages);
      };

      context.on("page", brancher);
      for (const page of context.pages()) brancher(page);
      await use();
      context.off("page", brancher);
    },
    { auto: true },
  ],
});

export { expect };
