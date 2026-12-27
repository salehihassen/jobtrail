import {
	createContext,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";

// Small shared pieces: toasts (with undo), modal dialogs, keyboard shortcuts,
// icons and date formatting. Kept here so the app needs no UI library.

// ---------------------------------------------------------------- toasts

interface Toast {
	id: number;
	message: string;
	tone: "info" | "error";
	action?: { label: string; run: () => void };
}
type ShowToast = (message: string, options?: { tone?: Toast["tone"]; action?: Toast["action"] }) => void;

const ToastContext = createContext<ShowToast>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
	const [toasts, setToasts] = useState<Toast[]>([]);
	const next = useRef(0);
	const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
	const show = useCallback<ShowToast>(
		(message, options = {}) => {
			const id = ++next.current;
			setToasts((all) => [...all.slice(-2), { id, message, tone: options.tone ?? "info", action: options.action }]);
			// Toasts with an action stay long enough to use it.
			setTimeout(() => dismiss(id), options.action ? 7000 : 4000);
		},
		[dismiss],
	);
	return (
		<ToastContext.Provider value={show}>
			{children}
			<section
				aria-label="Notifications"
				aria-live="polite"
				className="pointer-events-none fixed inset-x-0 bottom-20 z-50 sm:bottom-4 flex flex-col items-center gap-2 px-4"
			>
				{toasts.map((toast) => (
					<div
						key={toast.id}
						role={toast.tone === "error" ? "alert" : "status"}
						className={`animate-in pointer-events-auto flex max-w-md items-center gap-4 rounded-lg px-4 py-2.5 text-sm shadow-lg ${
							toast.tone === "error" ? "bg-danger text-white" : "bg-ink text-paper"
						}`}
					>
						<span className="min-w-0 flex-1">{toast.message}</span>
						{toast.action && (
							<button
								type="button"
								className="font-semibold underline underline-offset-2"
								onClick={() => {
									toast.action?.run();
									dismiss(toast.id);
								}}
							>
								{toast.action.label}
							</button>
						)}
						<button
							type="button"
							aria-label="Dismiss"
							className="-mr-1 opacity-70 hover:opacity-100"
							onClick={() => dismiss(toast.id)}
						>
							<Icon name="x" className="size-4" />
						</button>
					</div>
				))}
			</section>
		</ToastContext.Provider>
	);
}

export function errorMessage(error: unknown): string {
	if (error instanceof Error && error.message) {
		// Zod errors arrive as JSON arrays of issues.
		try {
			const issues = JSON.parse(error.message) as { message?: string }[];
			if (Array.isArray(issues) && issues[0]?.message) return issues[0].message;
		} catch {}
		return error.message;
	}
	return "Something went wrong. Try again.";
}

// ---------------------------------------------------------------- dialogs

// A native modal <dialog>: focus trapping, Escape and the backdrop come from
// the browser. `variant="drawer"` docks it to the right edge.
export function Modal({
	open = true,
	onClose,
	label,
	variant = "dialog",
	initialFocus,
	children,
}: {
	open?: boolean;
	onClose: () => void;
	label: string;
	variant?: "dialog" | "drawer" | "palette";
	initialFocus?: RefObject<HTMLElement | null>;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
			initialFocus?.current?.focus();
		} else if (!open && dialog.open) dialog.close();
	}, [open, initialFocus]);

	const placement = {
		dialog: "mx-auto mt-[10vh] w-[calc(100%-2rem)] max-w-lg rounded-xl border animate-in",
		palette: "mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-xl rounded-xl border animate-in",
		drawer: "my-0 mr-0 ml-auto h-dvh max-h-dvh w-full max-w-2xl animate-slide sm:border-l",
	}[variant];

	return (
		<dialog
			ref={ref}
			aria-label={label}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
			// A click on the backdrop lands on the dialog element itself.
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			onKeyDown={() => {}}
			className={`border-rule bg-surface p-0 text-ink ${placement}`}
		>
			{children}
		</dialog>
	);
}

// ---------------------------------------------------------------- keyboard

const typing = (target: EventTarget | null) =>
	target instanceof HTMLElement &&
	(target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

// A single-key shortcut ("n", "/") that stays out of the way while typing,
// or a modifier combo ("mod+k") that works everywhere.
export function useHotkey(combo: string, handler: (event: KeyboardEvent) => void, enabled = true) {
	const saved = useRef(handler);
	saved.current = handler;
	useEffect(() => {
		if (!enabled) return;
		const mod = combo.startsWith("mod+");
		const key = mod ? combo.slice(4) : combo;
		const onKey = (event: KeyboardEvent) => {
			if (event.key.toLowerCase() !== key) return;
			if (mod) {
				if (!(event.metaKey || event.ctrlKey)) return;
			} else if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
			if (!mod && document.querySelector("dialog[open]")) return;
			event.preventDefault();
			saved.current(event);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [combo, enabled]);
}

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// ---------------------------------------------------------------- dates

const day = 86_400_000;
const parseDay = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00`);

export function formatDay(date: string): string {
	const d = parseDay(date);
	const sameYear = d.getFullYear() === new Date().getFullYear();
	return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" });
}

// "today", "yesterday", "3d", "2w", "Mar 4".
export function relativeDay(date: string): string {
	const now = new Date();
	now.setHours(0, 0, 0, 0);
	const days = Math.round((now.getTime() - parseDay(date).getTime()) / day);
	if (days <= 0) return "today";
	if (days === 1) return "yesterday";
	if (days < 14) return `${days}d ago`;
	if (days < 60) return `${Math.floor(days / 7)}w ago`;
	return formatDay(date);
}

// For moments rather than days: "just now", "12 min ago", "3 h ago", then days.
export function relativeTime(iso: string): string {
	const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes} min ago`;
	if (minutes < 60 * 12) return `${Math.round(minutes / 60)} h ago`;
	const date = new Date(iso);
	const pad = (n: number) => String(n).padStart(2, "0");
	return relativeDay(`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`);
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ---------------------------------------------------------------- icons

const paths = {
	plus: "M12 5v14M5 12h14",
	x: "M6 6l12 12M18 6L6 18",
	search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
	star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z",
	link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
	external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
	file: "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7zM14 3v4h4",
	upload: "M12 16V4M7 9l5-5 5 5M5 20h14",
	download: "M12 4v12M7 11l5 5 5-5M5 20h14",
	trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
	archive: "M4 5h16v4H4zM5 9v10h14V9M10 13h4",
	sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z",
	copy: "M9 9h10v10H9zM5 15V5h10",
	check: "M5 12.5l4.5 4.5L19 7",
	board: "M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z",
	list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
	sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
	moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
	monitor: "M4 5h16v11H4zM9 20h6M12 16v4",
	pen: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
	printer: "M7 9V4h10v5M7 17H5v-6h14v6h-2M8 14h8v6H8z",
	chevron: "M9 6l6 6-6 6",
	back: "M15 6l-6 6 6 6",
	key: "M14 10a4 4 0 1 0-3.4 4L9 16H7v2H5v2H3v-3l7-7",
	user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20a8 8 0 0 1 16 0",
	logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
	arrows: "M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4",
	grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
	bot: "M12 4v3M6 7h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM9 12h.01M15 12h.01M9.5 16h5",
	users:
		"M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14a6.5 6.5 0 0 1 3.5 6",
	flag: "M5 21V4M5 4h11l-2 4 2 4H5",
} as const;
export type IconName = keyof typeof paths;

export function Icon({ name, className = "size-4" }: { name: IconName; className?: string }) {
	return (
		<svg
			viewBox="0 0 24 24"
			fill={name === "star" ? "currentColor" : "none"}
			stroke="currentColor"
			strokeWidth={name === "star" ? 0 : 1.8}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={`shrink-0 ${className}`}
			aria-hidden="true"
		>
			<path d={paths[name]} />
		</svg>
	);
}

// ---------------------------------------------------------------- misc

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<button
			type="button"
			className="btn-quiet shrink-0"
			onClick={async () => {
				await navigator.clipboard.writeText(value);
				setCopied(true);
				setTimeout(() => setCopied(false), 1500);
			}}
		>
			<Icon name={copied ? "check" : "copy"} />
			{copied ? "Copied" : label}
		</button>
	);
}

// Remembers a small per-browser preference; storage can be unavailable.
export function readPref(key: string): string | null {
	try {
		return localStorage.getItem(`jobtrail:${key}`);
	} catch {
		return null;
	}
}
export function writePref(key: string, value: string | null) {
	try {
		if (value === null) localStorage.removeItem(`jobtrail:${key}`);
		else localStorage.setItem(`jobtrail:${key}`, value);
	} catch {}
}
