import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { setResponseHeaders } from "@tanstack/react-start/server";

// Server functions use the session cookie, so only this site may call them.
const csrf = createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" });

const securityHeaders = createMiddleware().server(({ next }) => {
	setResponseHeaders(
		new Headers({
			"x-frame-options": "DENY",
			"x-content-type-options": "nosniff",
			"referrer-policy": "same-origin",
		}),
	);
	return next();
});

export const startInstance = createStart(() => ({ requestMiddleware: [csrf, securityHeaders] }));
