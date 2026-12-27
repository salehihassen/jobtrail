import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { getViewer } from "#/fns/session";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
	beforeLoad: async () => ({ viewer: await getViewer() }),
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ name: "color-scheme", content: "light dark" },
			{ title: "Jobtrail" },
		],
		links: [
			{ rel: "stylesheet", href: appCss },
			{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
		],
	}),
	shellComponent: RootDocument,
	component: Outlet,
	notFoundComponent: () => (
		<main className="mx-auto max-w-md px-4 py-24 text-center">
			<h1 className="text-xl font-bold">This page doesn't exist</h1>
			<a href="/" className="btn-primary mt-6">
				Go to your board
			</a>
		</main>
	),
});

function RootDocument({ children }: { children: ReactNode }) {
	return (
		<html lang="en" suppressHydrationWarning>
			<head>
				<HeadContent />
				{/* Applies a picked theme before first paint, so dark mode never flashes light. */}
				<script
					// biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed, inline script
					dangerouslySetInnerHTML={{
						__html: `try{var t=localStorage.getItem("jobtrail:theme");if(t)document.documentElement.dataset.theme=t}catch(e){}`,
					}}
				/>
			</head>
			<body>
				{children}
				<Scripts />
			</body>
		</html>
	);
}
