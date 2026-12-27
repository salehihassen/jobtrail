import { useLayoutEffect, useRef, useState } from "react";

// The resume as it will print: real page sizes and margins, split into pages
// the way the browser splits them, so people can see whether it fits on one
// page without exporting a PDF.

export const paperSizes = {
	letter: { label: "Letter", css: "letter", width: 816, height: 1056 },
	a4: { label: "A4", css: "A4", width: 794, height: 1123 },
} as const;
export type Paper = keyof typeof paperSizes;

// 0.6in at 96 CSS pixels per inch. Print CSS uses the same margin.
export const pageMargin = 57.6;

type Piece = { html: string; list?: { tag: string; attrs: string }; top: number; bottom: number; heading: boolean };

// Lists can break between items, so each item is its own piece; every other
// top-level block stays whole, as print CSS asks.
function measure(root: HTMLElement): Piece[] {
	const origin = root.getBoundingClientRect().top;
	const pieces: Piece[] = [];
	for (const el of Array.from(root.children)) {
		if (el.tagName === "UL" || el.tagName === "OL") {
			const list = {
				tag: el.tagName.toLowerCase(),
				attrs: Array.from(el.attributes)
					.filter((a) => a.name !== "start")
					.map((a) => ` ${a.name}="${a.value.replace(/"/g, "&quot;")}"`)
					.join(""),
			};
			for (const li of Array.from(el.children)) {
				const box = li.getBoundingClientRect();
				pieces.push({
					html: li.outerHTML,
					list,
					top: box.top - origin,
					bottom: box.bottom - origin,
					heading: false,
				});
			}
			continue;
		}
		const box = el.getBoundingClientRect();
		pieces.push({
			html: el.outerHTML,
			top: box.top - origin,
			bottom: box.bottom - origin,
			heading: /^H[1-6]$/.test(el.tagName),
		});
	}
	return pieces;
}

function paginate(pieces: Piece[], height: number): Piece[][] {
	const pages: Piece[][] = [[]];
	let start = pieces[0]?.top ?? 0;
	for (const piece of pieces) {
		const page = pages[pages.length - 1] as Piece[];
		if (page.length && piece.bottom - start > height) {
			// A heading never ends a page; it moves down with what it introduces.
			const carried: Piece[] = [];
			while (page.length > 1 && page[page.length - 1]?.heading) carried.unshift(page.pop() as Piece);
			pages.push([...carried, piece]);
			start = (carried[0] ?? piece).top;
		} else page.push(piece);
	}
	return pages;
}

// Rebuilds a page's HTML, reopening any list that continues from the last page.
function pageHtml(pieces: Piece[], numbers: Map<Piece, number>) {
	let html = "";
	let open: Piece["list"];
	for (const piece of pieces) {
		if (piece.list !== open) {
			if (open) html += `</${open.tag}>`;
			if (piece.list) {
				const start = piece.list.tag === "ol" ? ` start="${numbers.get(piece) ?? 1}"` : "";
				html += `<${piece.list.tag}${piece.list.attrs}${start}>`;
			}
			open = piece.list;
		}
		html += piece.html;
	}
	if (open) html += `</${open.tag}>`;
	return html;
}

export function ResumePages({ html, paper, onPaper }: { html: string; paper: Paper; onPaper: (paper: Paper) => void }) {
	const size = paperSizes[paper];
	const inner = { width: size.width - pageMargin * 2, height: size.height - pageMargin * 2 };
	const measurer = useRef<HTMLDivElement>(null);
	const frame = useRef<HTMLDivElement>(null);
	const [pages, setPages] = useState<{ html: string; fill: number }[]>([]);
	const [scale, setScale] = useState(1);

	// biome-ignore lint/correctness/useExhaustiveDependencies: html is rendered into the measurer, so it must re-run on change
	useLayoutEffect(() => {
		const root = measurer.current;
		if (!root) return;
		let cancelled = false;
		const run = () => {
			if (cancelled) return;
			const pieces = measure(root);
			// Remember each ordered-list item's number so a split list keeps counting.
			const numbers = new Map<Piece, number>();
			let count = 0;
			let last: Piece["list"];
			for (const piece of pieces) {
				count = piece.list && piece.list === last ? count + 1 : 1;
				last = piece.list;
				numbers.set(piece, count);
			}
			const split = paginate(pieces, inner.height);
			setPages(
				split.map((page) => {
					const first = page[0];
					const end = page[page.length - 1];
					return {
						html: pageHtml(page, numbers),
						fill: first && end ? Math.min(1, (end.bottom - first.top) / inner.height) : 0,
					};
				}),
			);
		};
		run();
		// Measure again once web fonts finish loading; they change line wrapping.
		document.fonts?.ready.then(run);
		return () => {
			cancelled = true;
		};
	}, [html, inner.height]);

	useLayoutEffect(() => {
		const el = frame.current;
		if (!el) return;
		const resize = () => setScale(Math.min(1, el.clientWidth / size.width));
		resize();
		const observer = new ResizeObserver(resize);
		observer.observe(el);
		return () => observer.disconnect();
	}, [size.width]);

	const extra = pages.length - 1;
	const lastFill = Math.round((pages[pages.length - 1]?.fill ?? 0) * 100);

	return (
		<div ref={frame} className="no-print min-w-0">
			<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
				<p
					role="status"
					className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
						extra
							? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
							: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
					}`}
				>
					<span aria-hidden className={`size-1.5 rounded-full ${extra ? "bg-amber-500" : "bg-emerald-500"}`} />
					{extra
						? `${pages.length} pages · the last one is ${lastFill}% full`
						: `Fits on one page · ${Math.round((pages[0]?.fill ?? 0) * 100)}% full`}
				</p>
				<fieldset className="flex rounded-md border border-rule bg-surface p-0.5 text-xs">
					<legend className="sr-only">Paper size</legend>
					{(Object.keys(paperSizes) as Paper[]).map((key) => (
						<label
							key={key}
							className={`cursor-pointer rounded px-2 py-1 has-focus-visible:outline-2 ${paper === key ? "bg-hover font-semibold" : "text-muted"}`}
						>
							<input
								type="radio"
								name="paper"
								className="sr-only"
								checked={paper === key}
								onChange={() => onPaper(key)}
							/>
							{paperSizes[key].label}
						</label>
					))}
				</fieldset>
			</div>
			<div className="flex flex-col items-center gap-4">
				{pages.map((page, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a page is its position
					<figure key={`${paper}-${i}`} className="m-0">
						<div
							className="sheet overflow-hidden rounded-sm bg-white text-[#17212b] shadow-[0_1px_3px_rgb(0_0_0/0.12),0_8px_24px_-12px_rgb(0_0_0/0.25)] ring-1 ring-black/5"
							style={{ width: size.width, height: size.height, padding: pageMargin, zoom: scale }}
						>
							<div
								className="prose-resume"
								// biome-ignore lint/security/noDangerouslySetInnerHtml: built from renderMarkdown output, which escapes HTML
								dangerouslySetInnerHTML={{ __html: page.html }}
							/>
						</div>
						<figcaption className="mt-1.5 text-center text-xs text-muted">
							Page {i + 1} of {pages.length}
						</figcaption>
					</figure>
				))}
			</div>
			{/* The whole resume at the printed width, measured to find the page breaks. */}
			{/* A zero-size window, so it never adds scrolling to the page. */}
			<div aria-hidden className="pointer-events-none invisible fixed top-0 left-0 size-0 overflow-hidden">
				<div
					ref={measurer}
					className="sheet prose-resume"
					style={{ width: inner.width }}
					// biome-ignore lint/security/noDangerouslySetInnerHtml: renderMarkdown escapes HTML and filters links
					dangerouslySetInnerHTML={{ __html: html }}
				/>
			</div>
		</div>
	);
}
