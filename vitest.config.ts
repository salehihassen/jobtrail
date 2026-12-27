import { defineConfig } from "vitest/config";

// Tests run the server modules directly, without the Start/Nitro plugins.
export default defineConfig({
	resolve: { tsconfigPaths: true },
	test: { include: ["tests/**/*.test.ts"], environment: "node", testTimeout: 20_000 },
});
