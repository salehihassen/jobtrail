import { endStages, progressStages, type Stage } from "#/lib/domain";

export const stageColor = (stage: Stage) => `var(--color-${stage})`;

// The app's mark: the five forward stages as stops on one line.
export function RouteLine({ className = "" }: { className?: string }) {
	return (
		<svg viewBox="0 0 100 12" className={className} aria-hidden="true">
			{progressStages.slice(0, -1).map((stage, i) => (
				<line
					key={stage}
					x1={6 + i * 22}
					x2={28 + i * 22}
					y1="6"
					y2="6"
					stroke={stageColor(progressStages[i + 1] ?? stage)}
					strokeWidth="2.5"
				/>
			))}
			{progressStages.map((stage, i) => (
				<circle
					key={stage}
					cx={6 + i * 22}
					cy="6"
					r="4"
					fill="var(--color-paper)"
					stroke={stageColor(stage)}
					strokeWidth="2.5"
				/>
			))}
		</svg>
	);
}

// Where one application is on the route: filled stops up to its stage; an
// application that ended off the route shows its end stage's color at the
// last stop it reached.
export function ProgressMeter({ status, stageDates }: { status: Stage; stageDates?: Partial<Record<Stage, string>> }) {
	const ended = (endStages as readonly Stage[]).includes(status);
	const reachedIndex = ended
		? Math.max(0, ...progressStages.map((s, i) => (stageDates?.[s] ? i : 0)))
		: (progressStages as readonly Stage[]).indexOf(status);
	return (
		<span className="inline-flex items-center gap-0.5" role="img" aria-label={`Stage: ${status}`}>
			{progressStages.map((stage, i) => (
				<span
					key={stage}
					className="size-1.5 rounded-full"
					style={{
						background:
							i <= reachedIndex ? stageColor(ended && i === reachedIndex ? status : stage) : "var(--color-rule)",
					}}
				/>
			))}
		</span>
	);
}
