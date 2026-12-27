import { Link } from "@tanstack/react-router";
import { type DragEvent, type KeyboardEvent, useMemo, useState } from "react";
import {
	endStages,
	type Priority,
	priorities,
	priorityLabels,
	progressStages,
	type Stage,
	stageLabels,
	stages,
} from "#/lib/domain";
import type { ApplicationSummary } from "#/server/applications";
import { ProgressMeter, stageColor } from "./RouteLine";
import { Icon, relativeDay } from "./ui";

type Move = (id: string, status: Stage) => void;

const isEnded = (stage: Stage) => (endStages as readonly Stage[]).includes(stage);

// When the card last moved: the date it reached its current stage.
const lastMoved = (a: ApplicationSummary) => a.stageDates[a.status] ?? a.updatedAt.slice(0, 10);

const DRAG_TYPE = "application/x-jobtrail-id";

// ---------------------------------------------------------------- board

// Five columns for the route (saved → offer) and one for applications that
// left it. Cards move by dragging, by the stage menu on each card, or with
// [ and ] while a card has focus.
export function Board({ applications, onMove }: { applications: ApplicationSummary[]; onMove: Move }) {
	const [dragging, setDragging] = useState<ApplicationSummary | null>(null);
	const columns = useMemo(() => {
		const byStage = new Map<string, ApplicationSummary[]>();
		for (const a of applications) {
			const key = isEnded(a.status) ? "closed" : a.status;
			byStage.set(key, [...(byStage.get(key) ?? []), a]);
		}
		for (const list of byStage.values()) {
			list.sort(
				(a, b) =>
					Number(b.favorite) - Number(a.favorite) ||
					priorityRank(a.priority) - priorityRank(b.priority) ||
					lastMoved(b).localeCompare(lastMoved(a)),
			);
		}
		return byStage;
	}, [applications]);

	return (
		<div className="-mx-4 flex flex-1 snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
			{progressStages.map((stage, i) => (
				<Column
					key={stage}
					stage={stage}
					first={i === 0}
					items={columns.get(stage) ?? []}
					dragging={dragging}
					onDragging={setDragging}
					onMove={onMove}
				/>
			))}
			<ClosedColumn items={columns.get("closed") ?? []} dragging={dragging} onDragging={setDragging} onMove={onMove} />
		</div>
	);
}

function useDropTarget(stage: Stage, dragging: ApplicationSummary | null, onMove: Move, onDone: () => void) {
	const [over, setOver] = useState(false);
	const accepts = dragging !== null && dragging.status !== stage;
	return {
		over: over && accepts,
		handlers: {
			onDragOver: (event: DragEvent) => {
				if (!accepts) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "move";
				setOver(true);
			},
			onDragLeave: (event: DragEvent) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
			},
			onDrop: (event: DragEvent) => {
				event.preventDefault();
				setOver(false);
				const id = event.dataTransfer.getData(DRAG_TYPE);
				if (id && accepts) onMove(id, stage);
				onDone();
			},
		},
	};
}

function ColumnShell({
	stage,
	label,
	count,
	first,
	over,
	children,
	...handlers
}: {
	stage: Stage;
	label: string;
	count: number;
	first?: boolean;
	over: boolean;
	children: React.ReactNode;
} & Partial<Record<"onDragOver" | "onDragLeave" | "onDrop", (event: DragEvent) => void>>) {
	return (
		<section
			aria-label={`${label}, ${count}`}
			className={`flex w-[82vw] max-w-80 shrink-0 snap-start flex-col rounded-lg transition-colors sm:w-64 lg:w-auto lg:min-w-52 lg:flex-1 ${
				over ? "bg-hover ring-2 ring-[var(--stage)]" : ""
			}`}
			style={{ "--stage": stageColor(stage) } as React.CSSProperties}
			{...handlers}
		>
			{/* The column header is a stop on the route line. */}
			<header className="relative flex items-center gap-2 px-1 pt-1 pb-3">
				{/* One continuous line runs through every column header, like a transit map. */}
				<span
					className={`absolute top-[13px] right-[-12px] h-0.5 bg-rule ${first ? "left-3" : "left-[-12px]"}`}
					aria-hidden="true"
				/>
				<span
					className="relative size-3 rounded-full border-[2.5px] border-[var(--stage)] bg-paper"
					aria-hidden="true"
				/>
				<h2 className="relative bg-paper pr-2 text-sm font-semibold">{label}</h2>
				<span className="tabular relative ml-auto rounded-full bg-paper px-1.5 text-xs text-muted">{count}</span>
			</header>
			<div className="flex min-h-24 flex-1 flex-col gap-2">{children}</div>
		</section>
	);
}

function Column({
	stage,
	first,
	items,
	dragging,
	onDragging,
	onMove,
}: {
	stage: Stage;
	first: boolean;
	items: ApplicationSummary[];
	dragging: ApplicationSummary | null;
	onDragging: (a: ApplicationSummary | null) => void;
	onMove: Move;
}) {
	const drop = useDropTarget(stage, dragging, onMove, () => onDragging(null));
	return (
		<ColumnShell
			stage={stage}
			label={stageLabels[stage]}
			count={items.length}
			first={first}
			over={drop.over}
			{...drop.handlers}
		>
			{items.map((a) => (
				<Card key={a.id} application={a} onMove={onMove} onDragging={onDragging} />
			))}
			{items.length === 0 && (
				<p className="rounded-lg border border-dashed border-rule px-3 py-6 text-center text-xs text-muted">
					{dragging ? `Drop here to move to ${stageLabels[stage]}` : emptyHint[stage]}
				</p>
			)}
		</ColumnShell>
	);
}

const emptyHint: Partial<Record<Stage, string>> = {
	saved: "Jobs you want to apply to",
	applied: "Drag a card here once you've applied",
	screen: "Recruiter calls and phone screens",
	interviewing: "Interview loops in progress",
	offer: "Here's hoping",
};

// Withdrawn, ghosted and rejected share one column. While a card is being
// dragged it splits into a drop zone for each.
function ClosedColumn({
	items,
	dragging,
	onDragging,
	onMove,
}: {
	items: ApplicationSummary[];
	dragging: ApplicationSummary | null;
	onDragging: (a: ApplicationSummary | null) => void;
	onMove: Move;
}) {
	return (
		<ColumnShell stage="rejected" label="Closed" count={items.length} over={false}>
			{dragging && (
				<div className="grid gap-2">
					{endStages.map((stage) => (
						<EndDropZone key={stage} stage={stage} dragging={dragging} onDragging={onDragging} onMove={onMove} />
					))}
				</div>
			)}
			{items.map((a) => (
				<Card key={a.id} application={a} onMove={onMove} onDragging={onDragging} />
			))}
			{items.length === 0 && !dragging && (
				<p className="rounded-lg border border-dashed border-rule px-3 py-6 text-center text-xs text-muted">
					Rejected, ghosted and withdrawn applications
				</p>
			)}
		</ColumnShell>
	);
}

function EndDropZone({
	stage,
	dragging,
	onDragging,
	onMove,
}: {
	stage: Stage;
	dragging: ApplicationSummary;
	onDragging: (a: ApplicationSummary | null) => void;
	onMove: Move;
}) {
	const drop = useDropTarget(stage, dragging, onMove, () => onDragging(null));
	return (
		<div
			{...drop.handlers}
			className={`rounded-lg border-2 border-dashed px-3 py-3 text-center text-sm font-semibold transition-colors ${
				drop.over ? "bg-hover" : ""
			}`}
			style={{ borderColor: stageColor(stage), color: stageColor(stage) }}
		>
			{stageLabels[stage]}
		</div>
	);
}

function Card({
	application: a,
	onMove,
	onDragging,
}: {
	application: ApplicationSummary;
	onMove: Move;
	onDragging: (a: ApplicationSummary | null) => void;
}) {
	const [lifted, setLifted] = useState(false);

	function onKeyDown(event: KeyboardEvent) {
		if (event.target !== event.currentTarget) return;
		const route = progressStages as readonly Stage[];
		const index = route.indexOf(a.status);
		if (event.key === "]" && index >= 0 && index < route.length - 1) onMove(a.id, route[index + 1] as Stage);
		if (event.key === "[" && index > 0) onMove(a.id, route[index - 1] as Stage);
	}

	return (
		<article
			draggable
			onDragStart={(event) => {
				event.dataTransfer.setData(DRAG_TYPE, a.id);
				event.dataTransfer.effectAllowed = "move";
				setLifted(true);
				onDragging(a);
			}}
			onDragEnd={() => {
				setLifted(false);
				onDragging(null);
			}}
			className={`group relative rounded-lg border border-rule bg-surface transition hover:border-muted/60 ${
				lifted ? "opacity-40" : ""
			}`}
			style={{ "--stage": stageColor(a.status) } as React.CSSProperties}
		>
			<span className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-[var(--stage)]" aria-hidden="true" />
			<Link
				to="/"
				search={(s) => ({ ...s, id: a.id })}
				onKeyDown={onKeyDown}
				aria-keyshortcuts="[ ]"
				className="block rounded-lg px-3.5 pt-2.5 pb-1 outline-offset-0"
			>
				<div className="flex items-start gap-2">
					<p className="min-w-0 flex-1 truncate text-sm font-semibold">{a.company}</p>
					{a.priority && <PriorityBadge priority={a.priority} />}
					{a.favorite && <Icon name="star" className="mt-0.5 size-3.5 text-ghosted" />}
				</div>
				<p className="line-clamp-2 text-sm leading-snug">{a.title}</p>
				{(a.location || a.salary) && (
					<p className="mt-0.5 truncate text-xs text-muted">{[a.location, a.salary].filter(Boolean).join(" · ")}</p>
				)}
			</Link>
			<div className="flex items-center gap-2 px-3.5 pb-2.5 text-xs text-muted">
				<ProgressMeter status={a.status} stageDates={a.stageDates} />
				<span className="tabular">{relativeDay(lastMoved(a))}</span>
				<StageSelect value={a.status} onChange={(stage) => onMove(a.id, stage)} compact />
			</div>
		</article>
	);
}

// The keyboard and touch way to move a card: a real <select>.
export function StageSelect({
	value,
	onChange,
	compact,
	id,
}: {
	value: Stage;
	onChange: (stage: Stage) => void;
	compact?: boolean;
	id?: string;
}) {
	return (
		<label className={`relative inline-flex items-center ${compact ? "ml-auto" : ""}`}>
			<span className="sr-only">Stage</span>
			<span
				className="pointer-events-none absolute left-2 size-2 rounded-full"
				style={{ background: stageColor(value) }}
				aria-hidden="true"
			/>
			<select
				id={id}
				value={value}
				onChange={(e) => onChange(e.target.value as Stage)}
				onClick={(e) => e.stopPropagation()}
				className={`cursor-pointer appearance-none rounded-md border border-transparent bg-transparent pr-2 pl-5 font-medium text-ink hover:border-rule hover:bg-paper ${
					compact ? "py-0.5 text-xs" : "field !pl-6 text-sm"
				}`}
			>
				<optgroup label="On the route">
					{progressStages.map((s) => (
						<option key={s} value={s}>
							{stageLabels[s]}
						</option>
					))}
				</optgroup>
				<optgroup label="Closed">
					{endStages.map((s) => (
						<option key={s} value={s}>
							{stageLabels[s]}
						</option>
					))}
				</optgroup>
			</select>
		</label>
	);
}

// ---------------------------------------------------------------- list

// Starred first, then by priority, then most recently moved.
const priorityRank = (priority: Priority | null) => (priority ? priorities.indexOf(priority) : priorities.length);

const priorityStyle = {
	high: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
	medium: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
	low: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
} satisfies Record<Priority, string>;

export function PriorityBadge({ priority }: { priority: Priority }) {
	return (
		<span
			className={`shrink-0 rounded px-1.5 py-px text-[11px] leading-4 font-semibold ${priorityStyle[priority]}`}
			title={`${priorityLabels[priority]} priority`}
		>
			{priorityLabels[priority]}
		</span>
	);
}

type SortKey = "company" | "title" | "status" | "priority" | "moved";

export function ListView({ applications, onMove }: { applications: ApplicationSummary[]; onMove: Move }) {
	const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "moved", desc: true });
	const [only, setOnly] = useState<Stage | null>(null);

	const counts = useMemo(() => {
		const c = new Map<Stage, number>();
		for (const a of applications) c.set(a.status, (c.get(a.status) ?? 0) + 1);
		return c;
	}, [applications]);

	const rows = useMemo(() => {
		const value = (a: ApplicationSummary) =>
			sort.key === "moved"
				? lastMoved(a)
				: sort.key === "status"
					? String(stages.indexOf(a.status)).padStart(2, "0")
					: sort.key === "priority"
						? String(priorities.length - priorityRank(a.priority))
						: a[sort.key].toLowerCase();
		const list = only ? applications.filter((a) => a.status === only) : [...applications];
		list.sort((a, b) => value(a).localeCompare(value(b)) * (sort.desc ? -1 : 1));
		return list;
	}, [applications, sort, only]);

	const header = (key: SortKey, label: string, className = "") => (
		<th
			scope="col"
			className={`px-3 py-2 font-medium ${className}`}
			aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"}
		>
			<button
				type="button"
				className="inline-flex items-center gap-1 hover:text-ink"
				onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key === "moved" }))}
			>
				{label}
				<span className={sort.key === key ? "text-ink" : "opacity-0"} aria-hidden="true">
					{sort.desc ? "↓" : "↑"}
				</span>
			</button>
		</th>
	);

	return (
		<div className="flex flex-col gap-3">
			<fieldset className="flex flex-wrap gap-1.5">
				<legend className="sr-only">Filter by stage</legend>
				<FilterChip active={only === null} onClick={() => setOnly(null)} label="All" count={applications.length} />
				{stages
					.filter((s) => counts.get(s))
					.map((s) => (
						<FilterChip
							key={s}
							active={only === s}
							onClick={() => setOnly(only === s ? null : s)}
							label={stageLabels[s]}
							count={counts.get(s) ?? 0}
							color={stageColor(s)}
						/>
					))}
			</fieldset>
			<div className="overflow-hidden rounded-lg border border-rule bg-surface">
				<table className="w-full text-left text-sm">
					<thead className="border-b border-rule text-xs text-muted">
						<tr>
							{header("company", "Company")}
							{header("title", "Role", "hidden sm:table-cell")}
							<th scope="col" className="hidden px-3 py-2 font-medium lg:table-cell">
								Location
							</th>
							{header("priority", "Priority", "hidden md:table-cell")}
							{header("status", "Stage")}
							{header("moved", "Last moved", "hidden text-right sm:table-cell")}
						</tr>
					</thead>
					<tbody>
						{rows.map((a) => (
							<tr key={a.id} className="border-b border-rule last:border-0 hover:bg-hover/60">
								<td className="max-w-0 px-3 py-2 sm:w-1/4">
									<Link
										to="/"
										search={(s) => ({ ...s, id: a.id })}
										className="block truncate font-semibold hover:underline"
									>
										{a.favorite && <Icon name="star" className="mr-1 -mt-0.5 inline size-3.5 text-ghosted" />}
										{a.company}
									</Link>
									<span className="block truncate text-xs text-muted sm:hidden">{a.title}</span>
								</td>
								<td className="hidden max-w-0 truncate px-3 py-2 sm:table-cell">{a.title}</td>
								<td className="hidden max-w-0 truncate px-3 py-2 text-muted lg:table-cell">{a.location}</td>
								<td className="hidden px-3 py-2 md:table-cell">
									{a.priority ? <PriorityBadge priority={a.priority} /> : <span className="text-muted">·</span>}
								</td>
								<td className="px-2 py-1.5">
									<StageSelect value={a.status} onChange={(stage) => onMove(a.id, stage)} compact />
								</td>
								<td className="tabular hidden px-3 py-2 text-right text-muted sm:table-cell">
									{relativeDay(lastMoved(a))}
								</td>
							</tr>
						))}
					</tbody>
				</table>
				{rows.length === 0 && <p className="px-3 py-10 text-center text-sm text-muted">Nothing matches.</p>}
			</div>
		</div>
	);
}

function FilterChip({
	active,
	onClick,
	label,
	count,
	color,
}: {
	active: boolean;
	onClick: () => void;
	label: string;
	count: number;
	color?: string;
}) {
	return (
		<button
			type="button"
			aria-pressed={active}
			onClick={onClick}
			className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
				active ? "border-ink bg-ink text-paper" : "border-rule bg-surface hover:bg-hover"
			}`}
		>
			{color && <span className="size-2 rounded-full" style={{ background: color }} aria-hidden="true" />}
			{label}
			<span className={`tabular ${active ? "opacity-80" : "text-muted"}`}>{count}</span>
		</button>
	);
}
