import { describe, expect, it } from "vitest";
import { parseConfig } from "#/server/config";

describe("config", () => {
	it("reads comma-separated proxy settings", () => {
		const config = parseConfig({ CLIENT_IP_HEADERS: "x-real-ip", TRUSTED_PROXIES: "10.42.0.0/16, 192.0.2.10, ::1" });
		expect(config.CLIENT_IP_HEADERS).toEqual(["x-real-ip"]);
		expect(config.TRUSTED_PROXIES).toEqual(["10.42.0.0/16", "192.0.2.10", "::1"]);
	});

	it("refuses a proxy address that isn't an IP or CIDR range, instead of ignoring it", () => {
		expect(() => parseConfig({ TRUSTED_PROXIES: "10.42.0.0/33" })).toThrow();
		expect(() => parseConfig({ TRUSTED_PROXIES: "traefik" })).toThrow();
	});
});
