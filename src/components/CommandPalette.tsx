import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { getBoard } from "#/fns/tracker";
import { stageLabels } from "#/lib/domain";
import type { ApplicationSummary } from "#/server/applications";
import { stageColor } from "./RouteLine";
import { Icon, type IconName, Modal } from "./ui";

interface Command {
	id: string;
	label: string;
	hint?: string;
	icon?: IconName;
	color?: string;
	run: () => void;
}

// Cmd/Ctrl-K: jump to any application or page, or add one.
export function CommandPalette({ onClose }: { onClose: () => void }) {
	const navigate = useNavigate();
	const inputRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState("");
	const [results, setResults] = useState<ApplicationSummary[]>([]);
	const [active, setActive] = useState(0);

	useEffect(() => {
		let cancelled = false;
		const timer = setTimeout(async () => {
			const [live, archived] = await Promise.all([
				getBoard({ data: { q: query || undefined } }),
				query ? getBoard({ data: { q: query, archived: true } }) : null,
			]).catch(() => [null, null] as const);
			if (!cancelled && live) setResults([...live.applications, ...(archived?.applications ?? [])].slice(0, 8));
		}, 120);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [query]);

	const commands = useMemo<Command[]>(() => {
		const go = (fn: () => void) => () => {
			onClose();
			fn();
		};
		const pages: Command[] = [
			{
				id: "add",
				label: "Add an application",
				hint: "N",
				icon: "plus",
				run: go(() => navigate({ to: "/", search: { add: true } })),
			},
			{ id: "board", label: "Go to applications", icon: "board", run: go(() => navigate({ to: "/" })) },
			{ id: "resumes", label: "Go to resumes", icon: "file", run: go(() => navigate({ to: "/resumes" })) },
			{ id: "profile", label: "Go to profile", icon: "user", run: go(() => navigate({ to: "/profile" })) },
			{
				id: "settings",
				label: "Go to settings and API keys",
				icon: "key",
				run: go(() => navigate({ to: "/settings" })),
			},
			{
				id: "archived",
				label: "Show archived applications",
				icon: "archive",
				run: go(() => navigate({ to: "/", search: { archived: true } })),
			},
		];
		const q = query.trim().toLowerCase();
		const apps: Command[] = results.map((a) => ({
			id: a.id,
			label: `${a.company} · ${a.title}`,
			hint: a.archived ? "Archived" : stageLabels[a.status],
			color: stageColor(a.status),
			run: go(() => navigate({ to: "/", search: { id: a.id, archived: a.archived || undefined } })),
		}));
		return [...apps, ...pages.filter((p) => !q || p.label.toLowerCase().includes(q))];
	}, [results, query, navigate, onClose]);

	// Start at the top whenever the results change.
	const [seen, setSeen] = useState(commands);
	if (seen !== commands) {
		setSeen(commands);
		setActive(0);
	}
	useEffect(() => {
		listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
	}, [active]);

	return (
		<Modal label="Search and commands" variant="palette" onClose={onClose} initialFocus={inputRef}>
			<div className="flex items-center gap-3 border-b border-rule px-4">
				<Icon name="search" className="size-4 text-muted" />
				<input
					ref={inputRef}
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "ArrowDown") {
							e.preventDefault();
							setActive((i) => Math.min(i + 1, commands.length - 1));
						} else if (e.key === "ArrowUp") {
							e.preventDefault();
							setActive((i) => Math.max(i - 1, 0));
						} else if (e.key === "Enter") {
							e.preventDefault();
							commands[active]?.run();
						}
					}}
					role="combobox"
					aria-expanded="true"
					aria-controls="palette-list"
					aria-activedescendant={commands[active] ? `palette-${commands[active].id}` : undefined}
					placeholder="Search applications or jump to a page"
					className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted"
				/>
				<kbd className="kbd">Esc</kbd>
			</div>
			<div
				ref={listRef}
				id="palette-list"
				role="listbox"
				aria-label="Results"
				className="max-h-[50vh] overflow-y-auto p-2"
			>
				{commands.map((c, i) => (
					<div
						key={c.id}
						id={`palette-${c.id}`}
						data-index={i}
						role="option"
						tabIndex={-1}
						aria-selected={i === active}
						onMouseMove={() => setActive(i)}
						onClick={c.run}
						onKeyDown={() => {}}
						className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm ${i === active ? "bg-hover" : ""}`}
					>
						{c.color ? (
							<span
								className="ml-1 size-2.5 shrink-0 rounded-full"
								style={{ background: c.color }}
								aria-hidden="true"
							/>
						) : (
							<Icon name={c.icon ?? "chevron"} className="size-4 text-muted" />
						)}
						<span className="min-w-0 flex-1 truncate">{c.label}</span>
						{c.hint && <span className="text-xs text-muted">{c.hint}</span>}
					</div>
				))}
				{commands.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted">No matches</p>}
			</div>
		</Modal>
	);
}
