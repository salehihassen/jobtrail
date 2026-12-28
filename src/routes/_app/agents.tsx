import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { sourceName } from "#/components/ApplicationDrawer";
import { CopyButton, errorMessage, formatDay, Icon, relativeDay, relativeTime, useToast } from "#/components/ui";
import { getServerInfo } from "#/fns/session";
import { createApiKey, getActivity, getApiKeys, revokeApiKey } from "#/fns/tracker";
import { slashCommand, workflows } from "#/lib/agent-workflows";

export const Route = createFileRoute("/_app/agents")({
	loader: async () => {
		const [keys, activity, server] = await Promise.all([getApiKeys(), getActivity(), getServerInfo()]);
		return { keys, activity, server };
	},
	head: () => ({ meta: [{ title: "Agents, Jobtrail" }] }),
	component: Agents,
});

const clients = {
	claude: { label: "Claude Code", name: "Claude Code" },
	mcp: { label: "Other MCP client", name: "MCP agent" },
	script: { label: "Script or extension", name: "Script" },
} as const;
type Client = keyof typeof clients;

// Agent-first: connecting Claude Code takes one command, the workflows it
// gains are listed by name, and everything an agent changes is shown here
// and on each application.
function Agents() {
	const { keys, activity, server } = Route.useLoaderData();
	const router = useRouter();
	const toast = useToast();
	const [client, setClient] = useState<Client>("claude");
	const [name, setName] = useState("");
	const [created, setCreated] = useState<{ name: string; key: string; client: Client } | null>(null);
	const [busy, setBusy] = useState(false);
	const base = server.publicUrl.replace(/\/$/, "");

	async function create(event: FormEvent) {
		event.preventDefault();
		const keyName = name.trim() || clients[client].name;
		setBusy(true);
		try {
			const { key } = await createApiKey({ data: { name: keyName } });
			setCreated({ name: keyName, key, client });
			setName("");
			await router.invalidate();
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		} finally {
			setBusy(false);
		}
	}

	const key = created?.key ?? "<your key>";
	const setup: Record<Client, { label: string; code: string; hint: string }> = {
		claude: {
			label: "Run in a terminal where Claude Code is installed",
			code: `claude mcp add --scope user --transport http jobtrail ${base}/mcp \\\n  --header "Authorization: Bearer ${key}"`,
			hint: "--scope user makes it available in every project. Check it with /mcp inside Claude Code.",
		},
		mcp: {
			label: "Add to your client's MCP config (Streamable HTTP)",
			code: JSON.stringify(
				{ mcpServers: { jobtrail: { type: "http", url: `${base}/mcp`, headers: { Authorization: `Bearer ${key}` } } } },
				null,
				2,
			),
			hint: "The server lists its tools and workflows (MCP prompts) when the client connects.",
		},
		script: {
			label: "Track a job you applied to",
			code: `curl ${base}/api/v1/applications/capture \\\n  -H "Authorization: Bearer ${key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"company":"Acme","title":"Engineer","url":"https://jobs.example.com/123","status":"applied"}'`,
			hint: `Sending the same posting link again updates it instead of adding a duplicate. For the Jobtrail browser extension, paste ${base} and the key into its settings.`,
		},
	};
	const shown = setup[created?.client ?? client];

	return (
		<main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
			<h1 className="text-2xl font-bold tracking-tight">Agents</h1>
			<p className="mt-1 text-muted">
				Let Claude Code or another agent work your job search: triage saved postings, tailor resumes, prepare
				applications and keep your notes. It only sees your account, and every change it makes is listed here and on the
				application.
			</p>

			<section className="mt-8 rounded-lg border border-rule bg-surface p-5" aria-labelledby="connect">
				<h2 id="connect" className="font-bold">
					Connect an agent
				</h2>
				<div role="tablist" aria-label="Agent type" className="mt-3 flex flex-wrap gap-1 text-sm">
					{(Object.keys(clients) as Client[]).map((c) => (
						<button
							key={c}
							type="button"
							role="tab"
							aria-selected={(created?.client ?? client) === c}
							onClick={() => {
								setClient(c);
								if (created && created.client !== c) setCreated(null);
							}}
							className={`rounded-md px-3 py-1.5 ${(created?.client ?? client) === c ? "bg-hover font-semibold" : "text-muted hover:bg-hover/60"}`}
						>
							{clients[c].label}
						</button>
					))}
				</div>

				<ol className="mt-4 space-y-5">
					<Step n={1} done={Boolean(created)} title="Create a key for it">
						{created ? (
							<p className="text-sm text-muted">
								Created <span className="font-semibold text-ink">{created.name}</span>. It's in the command below and
								won't be shown again.{" "}
								<button type="button" className="underline underline-offset-2" onClick={() => setCreated(null)}>
									Make another
								</button>
							</p>
						) : (
							<form onSubmit={create} className="flex flex-wrap gap-2">
								<label className="min-w-0 flex-1 basis-56">
									<span className="sr-only">Key name</span>
									<input
										value={name}
										onChange={(e) => setName(e.target.value)}
										maxLength={64}
										placeholder={`${clients[client].name} on my laptop`}
										className="field"
									/>
								</label>
								<button type="submit" className="btn-primary" disabled={busy}>
									<Icon name="key" /> Create key
								</button>
							</form>
						)}
						<p className="mt-1.5 text-xs text-muted">
							One key per agent and device, so you can see who did what and revoke one without the others.
						</p>
					</Step>

					<Step n={2} done={false} title={shown.label}>
						<div className={created ? "" : "opacity-60"}>
							<div className="mb-1.5 flex justify-end">
								<CopyButton value={shown.code} label={created ? "Copy command" : "Copy"} />
							</div>
							<pre className="overflow-x-auto rounded-md border border-rule bg-paper px-3 py-2.5 font-mono text-[12.5px] leading-relaxed">
								{shown.code}
							</pre>
						</div>
						<p className="mt-1.5 text-xs text-muted">
							{created ? shown.hint : "Create the key first; it's filled in here for you."}
						</p>
					</Step>

					{(created?.client ?? client) !== "script" && (
						<Step n={3} done={false} title="Start a workflow, or just ask">
							<ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
								{Object.entries(workflows).map(([id, w]) => (
									<li key={id} className="min-w-0 rounded-lg border border-rule p-3">
										<p className="text-sm font-semibold">{w.title}</p>
										<p className="mt-0.5 text-xs text-muted">{w.description}</p>
										{(created?.client ?? client) === "claude" && (
											<div className="mt-2 flex items-center gap-1">
												<code className="min-w-0 flex-1 truncate rounded bg-paper px-1.5 py-0.5 font-mono text-[12px]">
													{slashCommand(id)}
													{w.arguments?.some((a) => a.required)
														? ` <${w.arguments.find((a) => a.required)?.name}>`
														: ""}
												</code>
												<CopyButton value={slashCommand(id)} label="Copy" />
											</div>
										)}
										<p className="mt-2 text-xs text-muted italic">"{w.example}"</p>
									</li>
								))}
							</ul>
						</Step>
					)}
				</ol>
			</section>

			<section className="mt-6 rounded-lg border border-rule bg-surface p-5" aria-labelledby="keys">
				<h2 id="keys" className="font-bold">
					Connected agents and keys
				</h2>
				<KeyList keys={keys} />
			</section>

			<section className="mt-6 rounded-lg border border-rule bg-surface p-5" aria-labelledby="activity">
				<h2 id="activity" className="font-bold">
					Recent changes by agents
				</h2>
				{activity.length ? (
					<ul className="mt-3 divide-y divide-rule">
						{activity.map((entry) => (
							<li key={entry.id} className="flex gap-3 py-2.5 text-sm">
								<Icon name="bot" className="mt-0.5 size-4 shrink-0 text-muted" />
								<div className="min-w-0 flex-1">
									<p>
										<span className="font-semibold">{entry.actor ?? sourceName[entry.source]}</span>{" "}
										<span className="text-muted">{entry.summary}</span>
									</p>
									<p className="text-xs text-muted">
										{relativeTime(entry.createdAt)}
										{entry.applicationId && entry.company && (
											<>
												{" · "}
												<Link
													to="/"
													search={{ id: entry.applicationId }}
													className="underline underline-offset-2 hover:text-ink"
												>
													Open {entry.company}
												</Link>
											</>
										)}
									</p>
								</div>
							</li>
						))}
					</ul>
				) : (
					<p className="mt-2 text-sm text-muted">
						Nothing yet. When an agent adds a job, sets a priority, writes a note or saves a resume, it shows up here.
					</p>
				)}
			</section>
		</main>
	);
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
	return (
		<li className="flex gap-3">
			<span
				aria-hidden="true"
				className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
					done ? "bg-offer text-white" : "border border-rule text-muted"
				}`}
			>
				{done ? <Icon name="check" className="size-3.5" /> : n}
			</span>
			<div className="min-w-0 flex-1">
				<h3 className="mb-2 text-sm font-semibold">{title}</h3>
				{children}
			</div>
		</li>
	);
}

type Key = Awaited<ReturnType<typeof getApiKeys>>[number];

function KeyList({ keys }: { keys: Key[] }) {
	const router = useRouter();
	const toast = useToast();
	const [revoking, setRevoking] = useState<string | null>(null);
	if (!keys.length) return <p className="mt-2 text-sm text-muted">No keys yet. Connect an agent above.</p>;
	return (
		<ul className="mt-3 divide-y divide-rule rounded-lg border border-rule">
			{keys.map((k) => (
				<li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
					<Icon name="key" className="size-4 text-muted" />
					<div className="min-w-0 flex-1">
						<p className="truncate text-sm font-semibold">{k.name ?? "Unnamed key"}</p>
						<p className="text-xs text-muted">
							<code>{k.start ?? "jt_"}…</code> · created {formatDay(k.createdAt)} ·{" "}
							{k.lastRequest ? `last used ${relativeDay(k.lastRequest.slice(0, 10))}` : "never used"}
						</p>
					</div>
					{revoking === k.id ? (
						<span className="flex items-center gap-2 text-sm">
							<button
								type="button"
								className="btn-danger !py-1"
								onClick={async () => {
									await revokeApiKey({ data: { id: k.id } });
									setRevoking(null);
									await router.invalidate();
									toast(`Revoked ${k.name ?? "the key"}`);
								}}
							>
								Revoke
							</button>
							<button type="button" className="btn-quiet !py-1" onClick={() => setRevoking(null)}>
								Cancel
							</button>
						</span>
					) : (
						<button type="button" className="btn-quiet !py-1 text-sm" onClick={() => setRevoking(k.id)}>
							Revoke
						</button>
					)}
				</li>
			))}
		</ul>
	);
}
