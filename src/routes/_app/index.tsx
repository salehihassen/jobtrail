import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { AddApplication } from "#/components/AddApplication";
import { ApplicationDrawer } from "#/components/ApplicationDrawer";
import { Board, ListView } from "#/components/Board";
import { RouteLine } from "#/components/RouteLine";
import { errorMessage, Icon, useHotkey, useToast } from "#/components/ui";
import { editApplication, getApplicationDetail, getBoard, setStageDate } from "#/fns/tracker";
import { type Stage, stageLabels, today } from "#/lib/domain";

const search = z.object({
	view: z.enum(["board", "list"]).optional().catch(undefined),
	archived: z.boolean().optional().catch(undefined),
	q: z.string().optional().catch(undefined),
	id: z.string().optional().catch(undefined),
	add: z.boolean().optional().catch(undefined),
});

export const Route = createFileRoute("/_app/")({
	validateSearch: search,
	loaderDeps: ({ search: { archived, q, id } }) => ({ archived, q, id }),
	loader: async ({ deps }) => {
		const [board, detail] = await Promise.all([
			getBoard({ data: { archived: deps.archived ?? false, q: deps.q } }),
			deps.id ? getApplicationDetail({ data: { id: deps.id } }).catch(() => null) : null,
		]);
		return { ...board, detail };
	},
	head: () => ({ meta: [{ title: "Applications, Jobtrail" }] }),
	component: Applications,
});

function Applications() {
	const { applications, counts, detail } = Route.useLoaderData();
	const { view = "board", archived, q, id, add } = Route.useSearch();
	const { viewer } = Route.useRouteContext();
	const navigate = useNavigate({ from: Route.fullPath });
	const router = useRouter();
	const toast = useToast();
	const searchRef = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState(q ?? "");
	// Moves show at once; the server's answer replaces them.
	const [moves, setMoves] = useState<Record<string, Stage>>({});

	useEffect(() => {
		const timer = setTimeout(() => {
			if ((q ?? "") !== query) navigate({ search: (s) => ({ ...s, q: query || undefined }), replace: true });
		}, 250);
		return () => clearTimeout(timer);
	}, [query, q, navigate]);

	const shown = applications.map((a) => (moves[a.id] ? { ...a, status: moves[a.id] ?? a.status } : a));

	async function move(applicationId: string, status: Stage) {
		const before = applications.find((a) => a.id === applicationId);
		if (!before || before.status === status) return;
		const hadDate = Boolean(before.stageDates[status]);
		setMoves((m) => ({ ...m, [applicationId]: status }));
		try {
			await editApplication({ data: { id: applicationId, patch: { status }, date: today() } });
			await router.invalidate();
			toast(`${before.company} moved to ${stageLabels[status]}`, {
				action: {
					label: "Undo",
					run: async () => {
						await editApplication({ data: { id: applicationId, patch: { status: before.status } } });
						if (!hadDate) await setStageDate({ data: { id: applicationId, stage: status, date: null } });
						await router.invalidate();
					},
				},
			});
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		} finally {
			setMoves(({ [applicationId]: _, ...rest }) => rest);
		}
	}

	useHotkey("n", () => navigate({ search: (s) => ({ ...s, add: true }) }));
	useHotkey("/", () => searchRef.current?.focus());

	return (
		<main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-4 pb-6 sm:px-6">
			<div className="grid grid-cols-[1fr_auto] items-center gap-3 py-4 sm:flex">
				<div className="order-3 flex justify-self-start rounded-md border border-rule bg-surface p-0.5 text-sm sm:order-none">
					<Link
						to="."
						search={(s) => ({ ...s, archived: undefined, id: undefined })}
						className={`rounded px-3 py-1.5 ${archived ? "text-muted" : "bg-hover font-semibold"}`}
					>
						Active <span className="tabular text-muted">{counts.active}</span>
					</Link>
					<Link
						to="."
						search={(s) => ({ ...s, archived: true, id: undefined })}
						className={`rounded px-3 py-1.5 ${archived ? "bg-hover font-semibold" : "text-muted"}`}
					>
						Archived <span className="tabular text-muted">{counts.archived}</span>
					</Link>
				</div>
				<label className="relative order-1 min-w-0 flex-1 sm:order-none">
					<span className="sr-only">Search company or role</span>
					<Icon
						name="search"
						className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
					/>
					<input
						ref={searchRef}
						type="search"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Escape") {
								setQuery("");
								e.currentTarget.blur();
							}
						}}
						placeholder="Search company or role"
						className="field !pl-9 !pr-9"
					/>
					<kbd className="kbd pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 sm:inline-flex">
						/
					</kbd>
				</label>
				<div className="order-4 flex rounded-md border border-rule bg-surface p-0.5 text-sm sm:order-none">
					{(["board", "list"] as const).map((v) => (
						<Link
							key={v}
							to="."
							search={(s) => ({ ...s, view: v === "board" ? undefined : v })}
							aria-current={view === v ? "page" : undefined}
							className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 capitalize ${view === v ? "bg-hover font-semibold" : "text-muted"}`}
						>
							<Icon name={v} className="size-3.5" />
							{v}
						</Link>
					))}
				</div>
				<Link
					to="."
					search={(s) => ({ ...s, add: true })}
					className="btn-primary order-2 sm:order-none"
					aria-keyshortcuts="n"
				>
					<Icon name="plus" />
					Add
					<kbd className="kbd hidden !border-paper/30 !bg-transparent !text-paper/70 sm:inline-flex">N</kbd>
				</Link>
			</div>

			{applications.length === 0 && !q ? (
				<EmptyState archived={Boolean(archived)} />
			) : applications.length === 0 ? (
				<div className="py-20 text-center">
					<p className="font-semibold">Nothing matches "{q}"</p>
					<button
						type="button"
						className="mt-3 text-sm text-muted underline underline-offset-2"
						onClick={() => setQuery("")}
					>
						Clear the search
					</button>
				</div>
			) : view === "list" ? (
				<ListView applications={shown} onMove={move} />
			) : (
				<Board applications={shown} onMove={move} />
			)}

			{add && <AddApplication onClose={() => navigate({ search: (s) => ({ ...s, add: undefined }) })} />}
			{id && (
				<ApplicationDrawer
					key={id}
					detail={detail}
					aiEnabled={viewer.aiEnabled}
					onClose={() => navigate({ search: (s) => ({ ...s, id: undefined }) })}
				/>
			)}
		</main>
	);
}

function EmptyState({ archived }: { archived: boolean }) {
	if (archived) {
		return <p className="py-24 text-center text-muted">Applications you archive appear here.</p>;
	}
	return (
		<div className="mx-auto max-w-lg py-20 text-center">
			<RouteLine className="mx-auto w-48" />
			<h2 className="mt-8 text-xl font-bold">Track your first application</h2>
			<p className="mt-2 text-muted">
				Add a job you're interested in or have applied to. Each one moves along its route, from saved to offer.
			</p>
			<Link to="." search={(s) => ({ ...s, add: true })} className="btn-primary mt-6">
				<Icon name="plus" /> Add an application
			</Link>
			<p className="mt-8 text-sm text-muted">
				Use Claude Code or another agent?{" "}
				<Link to="/agents" className="font-medium text-ink underline underline-offset-2">
					Connect it
				</Link>{" "}
				and it can track jobs, triage postings and tailor resumes for you.
			</p>
		</div>
	);
}
