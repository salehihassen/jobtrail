import { createFileRoute, Link, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { CommandPalette } from "#/components/CommandPalette";
import { RouteLine } from "#/components/RouteLine";
import { Icon, type IconName, isMac, readPref, ToastProvider, useHotkey, writePref } from "#/components/ui";
import { authClient } from "#/lib/auth-client";

export const Route = createFileRoute("/_app")({
	beforeLoad: ({ context }) => {
		if (!context.viewer) throw redirect({ to: "/login" });
		return { viewer: context.viewer };
	},
	component: AppLayout,
});

const nav = [
	{ to: "/", label: "Applications", short: "Applications", icon: "board" },
	{ to: "/resumes", label: "Resumes", short: "Resumes", icon: "file" },
	{ to: "/profile", label: "Profile", short: "Profile", icon: "user" },
	{ to: "/agents", label: "Agents", short: "Agents", icon: "bot" },
	{ to: "/settings", label: "Settings", short: "Settings", icon: "key" },
] as const satisfies readonly { to: string; label: string; short: string; icon: IconName }[];

function AppLayout() {
	const router = useRouter();
	const { viewer } = Route.useRouteContext();
	const [palette, setPalette] = useState(false);
	const [mac, setMac] = useState(true);
	useEffect(() => setMac(isMac()), []);
	useHotkey("mod+k", () => setPalette((open) => !open));

	return (
		<ToastProvider>
			<div className="flex min-h-dvh flex-col">
				<a
					href="#main"
					className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 btn-primary"
				>
					Skip to content
				</a>
				<header className="sticky top-0 z-20 border-b border-rule bg-surface/95 backdrop-blur">
					<div className="mx-auto flex max-w-[1600px] items-center gap-3 px-4 sm:gap-6 sm:px-6">
						<Link
							to="/"
							className="flex items-center gap-2 py-3 font-bold tracking-tight"
							aria-label="Jobtrail, applications"
						>
							<RouteLine className="w-14" />
							<span>Jobtrail</span>
						</Link>
						<nav className="-mb-px hidden min-w-0 flex-1 gap-1 sm:flex" aria-label="Main">
							{nav.map((item) => (
								<Link
									key={item.to}
									to={item.to}
									activeOptions={{ exact: item.to === "/", includeSearch: false }}
									className="whitespace-nowrap border-b-2 border-transparent px-2 py-3.5 text-sm text-muted hover:text-ink"
									activeProps={{ className: "!border-ink !text-ink font-semibold", "aria-current": "page" }}
								>
									{item.label}
								</Link>
							))}
						</nav>
						<button
							type="button"
							onClick={() => setPalette(true)}
							className="hidden items-center gap-2 rounded-md border border-rule px-2.5 py-1.5 text-sm text-muted hover:bg-hover hover:text-ink md:flex"
						>
							<Icon name="search" className="size-3.5" />
							Search
							<kbd className="kbd">{mac ? "⌘" : "Ctrl"} K</kbd>
						</button>
						<span className="flex-1 sm:hidden" />
						<button
							type="button"
							onClick={() => setPalette(true)}
							className="rounded p-2 text-muted hover:bg-hover md:hidden"
							aria-label="Search"
						>
							<Icon name="search" />
						</button>
						<AccountMenu
							name={viewer.name || viewer.email}
							email={viewer.email}
							onSignOut={async () => {
								await authClient.signOut();
								await router.invalidate();
							}}
						/>
					</div>
				</header>
				<div id="main" className="flex flex-1 flex-col pb-16 sm:pb-0">
					<Outlet />
				</div>
				{/* On phones the pages move to a tab bar within thumb reach. */}
				<nav
					aria-label="Main"
					className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-rule bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
				>
					{nav.map((item) => (
						<Link
							key={item.to}
							to={item.to}
							activeOptions={{ exact: item.to === "/", includeSearch: false }}
							className="flex flex-col items-center gap-0.5 py-2 text-[11px] text-muted"
							activeProps={{ className: "!text-ink font-semibold", "aria-current": "page" }}
						>
							<Icon name={item.icon} className="size-5" />
							{item.short}
						</Link>
					))}
				</nav>
			</div>
			{palette && <CommandPalette onClose={() => setPalette(false)} />}
		</ToastProvider>
	);
}

type Theme = "system" | "light" | "dark";
const themes: { value: Theme; label: string; icon: IconName }[] = [
	{ value: "system", label: "System", icon: "monitor" },
	{ value: "light", label: "Light", icon: "sun" },
	{ value: "dark", label: "Dark", icon: "moon" },
];

function applyTheme(theme: Theme) {
	if (theme === "system") delete document.documentElement.dataset.theme;
	else document.documentElement.dataset.theme = theme;
	writePref("theme", theme === "system" ? null : theme);
}

function AccountMenu({ name, email, onSignOut }: { name: string; email: string; onSignOut: () => void }) {
	const [theme, setTheme] = useState<Theme>("system");
	useEffect(() => setTheme((readPref("theme") as Theme | null) ?? "system"), []);
	const initial = name.trim().charAt(0).toUpperCase() || "?";
	const ref = useRef<HTMLDetailsElement>(null);
	// Close on a click elsewhere or Escape, like any menu.
	useEffect(() => {
		const close = (event: Event) => {
			const menu = ref.current;
			if (!menu?.open) return;
			if (event instanceof KeyboardEvent ? event.key === "Escape" : !menu.contains(event.target as Node)) {
				menu.open = false;
			}
		};
		document.addEventListener("pointerdown", close);
		document.addEventListener("keydown", close);
		return () => {
			document.removeEventListener("pointerdown", close);
			document.removeEventListener("keydown", close);
		};
	}, []);

	return (
		<details ref={ref} className="group relative">
			<summary
				className="flex size-8 cursor-pointer list-none items-center justify-center rounded-full bg-ink text-sm font-bold text-paper [&::-webkit-details-marker]:hidden"
				aria-label="Account and theme"
			>
				{initial}
			</summary>
			<div className="animate-in absolute top-full right-0 z-30 mt-2 w-64 rounded-lg border border-rule bg-surface p-2 shadow-lg">
				<div className="px-2 py-1.5">
					<p className="truncate text-sm font-semibold">{name}</p>
					{name !== email && <p className="truncate text-xs text-muted">{email}</p>}
				</div>
				<fieldset className="mt-1 border-t border-rule px-2 pt-2.5 pb-1">
					<legend className="sr-only">Theme</legend>
					<div className="flex rounded-md border border-rule p-0.5">
						{themes.map((t) => (
							<label
								key={t.value}
								className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded px-2 py-1 text-xs has-focus-visible:outline-2 has-focus-visible:outline-applied ${
									theme === t.value ? "bg-hover font-semibold" : "text-muted"
								}`}
							>
								<input
									type="radio"
									name="theme"
									className="sr-only"
									checked={theme === t.value}
									onChange={() => {
										setTheme(t.value);
										applyTheme(t.value);
									}}
								/>
								<Icon name={t.icon} className="size-3.5" />
								{t.label}
							</label>
						))}
					</div>
				</fieldset>
				<button
					type="button"
					onClick={onSignOut}
					className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-hover"
				>
					<Icon name="logout" /> Sign out
				</button>
			</div>
		</details>
	);
}
