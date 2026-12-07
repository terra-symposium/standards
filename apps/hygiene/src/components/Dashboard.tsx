/**
 * apps/hygiene/src/components/Dashboard.tsx
 * Renders repository hygiene scores and history for the Hygiene dashboard.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { useEffect, useState } from 'react';

// COMPONENTS
import React from 'react';
import { Button, Input, MappedFormFields } from '@terra-symposium/styling/ui';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Repository identity and visibility fields shown in the dashboard.
 */
type Repo = { id: number; owner: string; name: string; private: boolean };

/**
 * Commit measurements and timestamp used by history charts and tables.
 */
type Commit = {
	position: number;
	sha: string;
	committed_at: string;
	additions: number;
	deletions: number;
	source_lines: number;
};

/**
 * Repository detail response returned by the dashboard API.
 */
type Detail = {
	repository: Repo;
	branches: {
		name: string;
		enabled: boolean;
		history_head: string | null;
		history_count: number;
		history_status: string;
		history_updated_at: string | null;
	}[];
	branch: string;
	runs: {
		run_id: number;
		head_sha: string;
		completed_at: string;
		conclusion: string;
		source: 'github-actions' | 'local';
		hygiene_policy_branch: string | null;
		metrics: {
			tests: {
				passed: number;
				failed: number;
				skipped: number;
			} | null;
			hygiene: {
				total: number;
				enabled: number;
				clean: number;
				findings: number;
			} | null;
			testRate: number | null;
			hygieneRate: number | null;
			score: number | null;
		};
	}[];
	commits: Commit[];
	commitPage: number;
	commitPageSize: number;
	commitTotal: number;
	lineHistory: Pick<Commit, 'position' | 'committed_at' | 'source_lines'>[];
	latestCommit: Commit | null;
};

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Formats a rate as a whole percentage for the KPI cards.
 *
 * @param val Fractional rate between zero and one, or `null` when unavailable.
 *
 * @returns The rounded percentage string, or an em dash when no rate is available.
 */
export function percent(val: number | null): string {
	return val === null ? '—' : `${Math.round(val * 100)}%`;
}

/**
 * Formats an ISO timestamp using the user's locale and a short month name.
 *
 * @param val Timestamp to display.
 *
 * @returns A localized calendar date.
 */
function date(val: string): string {
	return new Date(val).toLocaleDateString(undefined, {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
	});
}

/**
 * Extracts the UTC calendar year from a timestamp for year-based grouping.
 *
 * @param val Timestamp whose UTC year should be displayed.
 *
 * @returns The four-digit year as a string.
 */
export function year(val: string): string {
	return new Date(val).getUTCFullYear().toString();
}

/*//////////////////////////////////////////////////
COMPONENTS
//////////////////////////////////////////////////*/

/**
 * Renders a line chart scaled to the range of the supplied values.
 *
 * @param vals Values plotted in order on the chart.
 * @param color Stroke color used for the line.
 * @param label Accessible label describing the chart.
 *
 * @returns An empty-state message when there is no data, otherwise an SVG line chart.
 */
export function LineChart({ values: vals, color, label }: { values: number[]; color: string; label: string }) {
	if (!vals.length) return <div className='empty'>No data yet</div>;
	const width = 700;
	const height = 180;
	const max = Math.max(...vals);
	const min = Math.min(...vals);
	return (
		<svg viewBox={`0 0 ${width} ${height}`} role='img' aria-label={label} preserveAspectRatio='none'>
			<line x1='0' y1='168' x2='700' y2='168' stroke='#27423c' />
			<polyline
				points={vals.map((v, i) => `${(i / Math.max(1, vals.length - 1)) * width},${height - ((v - min) / Math.max(1, max - min)) * (height - 24) - 12}`).join(' ')}
				fill='none'
				stroke={color}
				strokeWidth='3'
				vectorEffect='non-scaling-stroke'
				strokeLinejoin='round'
				strokeLinecap='round'
			/>
		</svg>
	);
}

/**
 * Renders the repository overview, metrics, branch controls, and commit history.
 *
 * @returns The dashboard interface populated from the repository API.
 */
export default function Dashboard() {
	const [user, setUser] = useState<string | null>(null);
	const [repos, setRepos] = useState<Repo[]>([]);
	const [selected, setSelected] = useState<number | null>(null);
	const [branch, setBranch] = useState('main');
	const [commitPage, setCommitPage] = useState(1);
	const [refreshKey, setRefreshKey] = useState(0);
	const [detail, setDetail] = useState<Detail | null>(null);
	const [loading, setLoading] = useState(true);
	const [histMsg, setHistMsg] = useState('');
	const [setupOpen, setSetupOpen] = useState(false);
	const [err, setErr] = useState('');
	useEffect(() => {
		void fetch('/api/repos')
			.then(async res => {
				if (res.status === 401) {
					setLoading(false);
					return;
				}
				if (!res.ok) throw new Error('Could not load repositories');
				const data = (await res.json()) as {
					user: string;
					repositories: Repo[];
				};
				setUser(data.user);
				setRepos(data.repositories);
				setSelected(data.repositories[0]?.id ?? null);
				setLoading(false);
			})
			.catch((cause: unknown) => {
				setErr(String(cause));
				setLoading(false);
			});
	}, []);
	useEffect(() => {
		if (selected === null) return;
		const controller = new AbortController();
		void (async () => {
			const res = await fetch(`/api/repo?id=${selected}&branch=${encodeURIComponent(branch)}&commitPage=${commitPage}`, { signal: controller.signal });
			if (!res.ok) throw new Error('Could not load repository metrics');
			const data = (await res.json()) as Detail;
			setDetail(data);
			setCommitPage(data.commitPage);
			setErr('');
		})().catch((cause: unknown) => {
			if (!controller.signal.aborted) setErr(String(cause));
		});
		return () => controller.abort();
	}, [selected, branch, commitPage, refreshKey]);
	const latest = detail?.runs[0];
	const latestCommit = detail?.latestCommit;
	const currBranch = detail?.branches.find(i => i.name === branch);
	const pageCount = Math.max(1, Math.ceil((detail?.commitTotal ?? 0) / (detail?.commitPageSize ?? 25)));

	// hygiene-ignore single-use -- Build the complete KPI card set before rendering its mapped elements.
	const kpis = [
		{
			key: 'score',
			className: 'min-h-[158px] rounded-[10px] border border-[#487558] bg-[linear-gradient(145deg,#1b3e30,#14291f)] p-[22px]',
			label: (
				<>
					HYGIENE SCORE <span>ⓘ</span>
				</>
			),
			value: (
				<>
					{latest?.metrics.score ?? '—'}
					<small className='text-[16px] tracking-normal text-[#749781]'>{latest?.metrics.score === null || !latest ? '' : '/ 100'}</small>
				</>
			),
			detail:
				latest?.metrics.score === null || !latest
					? 'Awaiting both test and hygiene reports'
					: `${latest.source === 'local' ? `Local analysis${latest.hygiene_policy_branch ? ` · ${latest.hygiene_policy_branch} hygiene policy` : ''}` : 'GitHub Actions'} · equal blend of test and hygiene pass rates`,
		},
		{
			key: 'test-rate',
			className: 'min-h-[158px] rounded-[10px] border border-[#274036] bg-[#11231f] p-[22px]',
			label: 'TEST PASS RATE',
			value: percent(latest?.metrics.testRate ?? null),
			detail: latest?.metrics.tests ? `${latest.metrics.tests.passed} passed · ${latest.metrics.tests.failed} failed · ${latest.metrics.tests.skipped} skipped` : 'JUnit report missing',
		},
		{
			key: 'quality-rate',
			className: 'min-h-[158px] rounded-[10px] border border-[#274036] bg-[#11231f] p-[22px]',
			label: 'QUALITY CHECK RATE',
			value: percent(latest?.metrics.hygieneRate ?? null),
			detail: latest?.metrics.hygiene
				? `${latest.metrics.hygiene.clean} / ${latest.metrics.hygiene.enabled} checks clean · ${latest.metrics.hygiene.findings} findings · ${latest.metrics.hygiene.enabled}/${latest.metrics.hygiene.total} coverage`
				: 'Terra Hygiene report missing',
		},
		{
			key: 'source-lines',
			className: 'min-h-[158px] rounded-[10px] border border-[#274036] bg-[#11231f] p-[22px]',
			label: 'SOURCE LINES',
			value: latestCommit?.source_lines.toLocaleString() ?? '—',
			detail: latestCommit ? `As of ${date(latestCommit.committed_at)}` : 'Waiting for a full history report',
		},
	];
	return (
		<div className='flex min-h-screen max-[760px]:block'>
			<aside className='flex w-[246px] shrink-0 flex-col border-r border-[#244039] bg-[#0e1e1c] px-[18px] py-[30px] max-[1100px]:w-[200px] max-[760px]:block max-[760px]:w-auto max-[760px]:p-[15px]'>
				<div className="flex items-center gap-[11px] px-[10px] text-[20px] font-bold tracking-[0.08em] [font-family:'Space_Grotesk',sans-serif] max-[760px]:inline-flex">
					<span className='grid h-9 w-9 place-items-center rounded-lg bg-[#9cddae] text-2xl text-[#0d241b]'>T</span>
					<span>
						TERRA <small className='block text-[10px] leading-none tracking-[0.24em] text-[#82b19b]'>SHARED</small>
					</span>
				</div>
				<div className='side-label'>WORKSPACE</div>
				<div className='flex h-10 items-center gap-[11px] rounded-[7px] border-0 bg-[#1b332c] px-[13px] text-[13px] text-[#d7f5df] max-[760px]:hidden'>
					◉ <span>Overview</span>
				</div>
				<div className='side-label mt-[37px] max-[760px]:hidden'>CONNECTED REPOSITORIES</div>
				{repos.map(r => (
					<Button
						className={`flex h-10 w-full shrink-0 items-center gap-[11px] overflow-hidden rounded-[7px] border-0 bg-transparent px-[13px] text-left text-[13px] text-[#a6c2b4] text-ellipsis whitespace-nowrap max-[760px]:hidden ${selected === r.id ? 'bg-[#1a302a] text-[#e7f7ec]' : ''}`}
						variant='plain'
						key={r.id}
						onClick={() => {
							setDetail(null);
							setSelected(r.id);
							setBranch('main');
							setCommitPage(1);
							setSetupOpen(false);
						}}
					>
						<span className='h-[7px] w-[7px] shrink-0 rounded-full bg-[#91dcae]' />
						{r.name}
					</Button>
				))}
				<div className='mt-auto flex items-center gap-[9px] border-t border-[#244039] px-[11px] pt-4 text-[11px] text-[#89a89a] max-[760px]:hidden'>
					<span className='h-[7px] w-[7px] shrink-0 rounded-full bg-[#91dcae]' /> Read-only GitHub App
				</div>
			</aside>
			<main>
				<header className='flex h-[72px] items-center justify-between border-b border-[#244039] px-[42px] text-[12px] text-[#8fae9f] max-[1100px]:px-[25px] max-[760px]:h-[54px] max-[760px]:px-[18px]'>
					<span>
						Engineering intelligence <span className='mx-[10px] text-[#476456]'>/</span> Overview
					</span>
					<div className='flex items-center gap-3'>
						{user ? (
							<>
								<span className='grid h-[27px] w-[27px] place-items-center rounded-full bg-[#365448] font-bold text-[#d9f2df]'>{user[0]?.toUpperCase()}</span>
								<span>{user}</span>
								<Button
									className='border-0 bg-transparent py-0 pr-0 pl-[13px] text-[#9bd9b2]'
									variant='plain'
									size='sm'
									onClick={() => {
										void fetch('/api/logout', { method: 'POST' }).then(() => location.reload());
									}}
								>
									Sign out
								</Button>
							</>
						) : (
							<span>Standards</span>
						)}
					</div>
				</header>
				<div className='mx-auto max-w-[1500px] px-[42px] pt-[43px] pb-[90px] max-[1100px]:px-[25px] max-[1100px]:py-[30px] max-[760px]:px-[18px] max-[760px]:py-[28px]'>
					{loading ? (
						<div className='px-[50px] py-[50px] text-center text-[#729280]'>Loading repository hygiene…</div>
					) : !user ? (
						<div className='intro'>
							<div className='eyebrow'>REPOSITORY HYGIENE</div>
							<h1>Understand the health of every connected repository.</h1>
							<p>Track test outcomes, hygiene findings, and source history across your branches. Access follows GitHub repository admin permissions.</p>
							<a className='primary' href='/api/login'>
								Sign in with GitHub <span>↗</span>
							</a>
						</div>
					) : repos.length === 0 ? (
						<div className='intro'>
							<div className='eyebrow'>NO CONNECTED REPOSITORIES</div>
							<h1>Your dashboard is ready.</h1>
							<p>Install the Terra Hygiene GitHub App on a selected repository to start collecting trends.</p>
							<a className='primary' href='https://github.com/apps/hygiene/installations/new'>
								Install GitHub App <span>↗</span>
							</a>
						</div>
					) : (
						<>
							<div className='flex items-end justify-between gap-5 max-[760px]:block'>
								<div>
									<div className='eyebrow'>
										REPOSITORY HEALTH <span className='px-[7px] text-[#4a6c59]'>/</span> LIVE OVERVIEW
									</div>
									<h1 className="my-[10px] mb-1 text-[37px] leading-[1.2] tracking-[-0.045em] [font-family:'Space_Grotesk',sans-serif]">{detail ? detail.repository.name : 'Repository overview'}</h1>
									<p className='m-0 text-[13px] text-[#789787]'>{detail ? `${detail.repository.owner}/${detail.repository.name}` : 'Loading metrics…'}</p>
								</div>
								<div className='flex items-center gap-[13px] text-[12px] max-[760px]:mt-[19px] max-[760px]:flex-wrap'>
									<span className='text-[#9bb5a8]'>● {detail?.repository.private ? 'Private' : 'Public'} repository</span>
									<Button className='github-link refresh-button' variant='plain' size='sm' onClick={() => setRefreshKey(val => val + 1)}>
										Refresh data
									</Button>
									<Button className='github-link refresh-button' variant='plain' size='sm' onClick={() => setSetupOpen(open => !open)}>
										Local report setup
									</Button>
									<a className='github-link whitespace-nowrap' href='https://github.com/apps/hygiene/installations/new' target='_blank' rel='noreferrer'>
										Add repositories ↗
									</a>
									<a className='github-link' href={detail ? `https://github.com/${detail.repository.owner}/${detail.repository.name}` : '#'} target='_blank' rel='noreferrer'>
										View on GitHub ↗
									</a>
								</div>
							</div>
							{setupOpen && (
								<section className='panel mt-4'>
									<div className='panel-head'>
										<div>
											<div className='eyebrow'>LOCAL REPORTS</div>
											<h2 className="mb-2 mt-[7px] text-[18px] tracking-[-0.025em] [font-family:'Space_Grotesk',sans-serif]">Collect reports from a local checkout</h2>
										</div>
									</div>
									<p className='text-[12px] leading-[1.7] text-[#94b1a0]'>
										For <code>Terra-Symposium/terra-symposium-website</code>, this command runs its JUnit suite and Terra Hygiene report from a clean snapshot of the selected branch, then saves only
										normalized counts in Neon. It does not deploy or use GitHub Actions.
									</p>
									<pre className='overflow-x-auto rounded-md border border-[#36564a] bg-[#0d1b18] p-3 text-[12px] text-[#d8f0df]'>
										<code className='text-[#d8f0df]'>{`pnpm --dir apps/hygiene run reports:import -- --repository ${detail ? `${detail.repository.owner}/${detail.repository.name}` : 'OWNER/REPOSITORY'} --checkout /path/to/checkout --branch ${branch}`}</code>
									</pre>
									<p className='history-note'>
										The current local importer is configured for the Terra Symposium website test suite. Reports are labeled Local analysis in the dashboard. Other repositories need their JUnit test
										command added to the importer before importing their test metrics.
									</p>
								</section>
							)}
							<div className='my-[38px] mb-6 flex items-center gap-2 max-[760px]:flex-wrap'>
								<span className='mr-[13px] text-[10px] font-bold tracking-[0.17em] text-[#688c79]'>BRANCH</span>
								{detail?.branches
									.filter(i => i.enabled)
									.map(i => (
										<Button
											key={i.name}
											className={`rounded-md border px-[14px] py-2 text-[12px] ${branch === i.name ? 'border-[#a0dfb3] bg-[#a0dfb3] font-bold text-[#0b2619]' : 'border-[#2b473a] bg-[#172a25] text-[#a7c3b1]'}`}
											variant={branch === i.name ? 'primary' : 'outline'}
											size='sm'
											onClick={() => {
												setDetail(null);
												setBranch(i.name);
												setCommitPage(1);
											}}
										>
											{i.name}
										</Button>
									))}
								<form
									className='ml-auto flex items-center gap-[5px] max-[760px]:ml-0'
									onSubmit={e => {
										void (async function addBranch(event: React.FormEvent<HTMLFormElement>) {
											event.preventDefault();
											if (!selected) return;
											const input = event.currentTarget.elements.namedItem('branch') as HTMLInputElement;
											const name = input.value.trim();
											if (
												!(
													await fetch(`/api/repo?id=${selected}`, {
														method: 'POST',
														headers: { 'Content-Type': 'application/json' },
														body: JSON.stringify({
															branch: name,
															enabled: true,
														}),
													})
												).ok
											) {
												setErr('Could not add branch');
												return;
											}
											setHistMsg(`Branch ${name} added. Run a local report import to populate its history and metrics.`);
											setBranch(name);
											setCommitPage(1);
											input.value = '';
										})(e);
									}}
								>
									<MappedFormFields
										fields={[
											{
												name: 'branch',
												id: 'branch-input',
												label: 'Additional branch',
												labelClassName: 'sr-only',
												control: (
													<Input
														className='w-[115px] rounded-md border border-[#2b473a] bg-[#10221d] px-[9px] py-2 text-[12px] text-[#e7f4e7]'
														id='branch-input'
														name='branch'
														aria-label='Additional branch'
														placeholder='Add branch'
														pattern='[A-Za-z0-9._/-]+'
													/>
												),
											},
										]}
										layout='inline'
									/>
									<Button className='px-3 py-[7px]' title='Track branch' variant='outline' size='sm'>
										+
									</Button>
								</form>
							</div>
							{err && <div className='my-[15px] rounded-[7px] bg-[#542c2c] px-4 py-3 text-[#f7c4bc]'>{err}</div>}
							<section className='grid grid-cols-4 gap-[14px] max-[1100px]:grid-cols-2'>
								{kpis.map(({ key: k, className: c, label: l, value: v, detail: d }) => (
									<div className={c} key={k}>
										<div className='flex justify-between text-[10px] font-bold tracking-[0.16em] text-[#9cbbaa]'>{l}</div>
										<div
											className={`my-[17px] mb-[7px] text-[38px] leading-[1.15] tracking-[-0.06em] text-[#e8f4e8] [font-family:'Space_Grotesk',sans-serif] ${k === 'score' ? 'text-[#a5e7b8]' : ''}`}
										>
											{v}
										</div>
										<p className='m-0 text-[11px] leading-[1.5] text-[#85a493]'>{d}</p>
									</div>
								))}
							</section>
							<div className='my-[14px] grid grid-cols-2 gap-[14px] max-[760px]:grid-cols-1'>
								<section className='panel'>
									<div className='panel-head'>
										<div>
											<div className='eyebrow'>EVOLUTION</div>
											<h2>Source lines over time</h2>
										</div>
										<span>{currBranch?.history_status === 'complete' ? `${currBranch.history_count.toLocaleString()} commits indexed` : 'Awaiting full history report'}</span>
									</div>
									<LineChart values={detail?.lineHistory.map(i => i.source_lines) ?? []} color='#87dcac' label='Source lines per commit' />
									<div className='chart-foot'>
										<span>{detail?.lineHistory[0] ? year(detail.lineHistory[0].committed_at) : 'First commit'}</span>
										<span>{latestCommit ? year(latestCommit.committed_at) : 'Latest commit'}</span>
									</div>
								</section>
								<section className='panel'>
									<div className='panel-head'>
										<div>
											<div className='eyebrow'>REPORTS</div>
											<h2>Score trend</h2>
										</div>
										<span>
											Latest {detail?.runs.length ?? 0} reports
											{latest ? ` · ${latest.source === 'local' ? `Local analysis${latest.hygiene_policy_branch ? ` · ${latest.hygiene_policy_branch} policy` : ''}` : 'GitHub Actions'}` : ''}
										</span>
									</div>
									<LineChart
										values={
											detail?.runs
												.slice()
												.reverse()
												.map(i => i.metrics.score)
												.filter((i): i is number => i !== null) ?? []
										}
										color='#e4b773'
										label='Hygiene score by report'
									/>
									<div className='chart-foot'>
										<span>Older reports</span>
										<span>Most recent</span>
									</div>
								</section>
							</div>
							<section className='panel mt-[14px]'>
								<div className='panel-head'>
									<div>
										<div className='eyebrow'>COMMIT HISTORY</div>
										<h2>Code changes</h2>
									</div>
									<span>{currBranch?.history_status === 'complete' ? `${currBranch.history_count.toLocaleString()} commits` : 'No history report yet'}</span>
								</div>
								{currBranch && (
									<p className='history-note' role='status'>
										{currBranch.history_status === 'complete' ? (
											`${currBranch.history_count.toLocaleString()} reachable branch commits are indexed.`
										) : (
											<>
												History for {branch} has not been imported. Run <code>history:import</code> from a local checkout to import the branch history.
											</>
										)}{' '}
										{histMsg}
									</p>
								)}
								<div className='overflow-x-auto'>
									<table>
										<thead>
											<tr>
												<th>COMMIT</th>
												<th>DATE</th>
												<th>ADDED</th>
												<th>REMOVED</th>
												<th>SOURCE LINES</th>
											</tr>
										</thead>
										<tbody>
											{detail?.commits.map(c => (
												<tr key={c.sha}>
													<td>
														<a href={`https://github.com/${detail.repository.owner}/${detail.repository.name}/commit/${c.sha}`} target='_blank' rel='noreferrer'>
															{c.sha.slice(0, 9)} ↗
														</a>
													</td>
													<td>{date(c.committed_at)}</td>
													<td className='text-[#92d4a1]'>+{c.additions}</td>
													<td className='text-[#dc9e8a]'>−{c.deletions}</td>
													<td>{c.source_lines.toLocaleString()}</td>
												</tr>
											))}
										</tbody>
									</table>
									{detail && !detail.commitTotal && currBranch?.history_status === 'complete' && <div className='empty'>This branch has no reachable commits.</div>}
								</div>
								<div className='flex items-center justify-between gap-4 pt-[15px] text-[11px] text-[#7fa08c] max-[760px]:flex-col max-[760px]:items-start'>
									<span>
										Showing {(detail?.commitTotal ? (commitPage - 1) * (detail.commitPageSize ?? 25) + 1 : 0).toLocaleString()}–
										{Math.min(commitPage * (detail?.commitPageSize ?? 25), detail?.commitTotal ?? 0).toLocaleString()} of {(detail?.commitTotal ?? 0).toLocaleString()} indexed commits
									</span>
									<div className='flex items-center gap-3 max-[760px]:w-full max-[760px]:justify-between'>
										<Button variant='outline' size='sm' onClick={() => setCommitPage(page => Math.max(1, page - 1))} disabled={commitPage <= 1}>
											Previous
										</Button>
										<span>
											Page {commitPage.toLocaleString()} of {pageCount.toLocaleString()}
										</span>
										<Button variant='outline' size='sm' onClick={() => setCommitPage(page => Math.min(pageCount, page + 1))} disabled={commitPage >= pageCount}>
											Next
										</Button>
									</div>
								</div>
							</section>
						</>
					)}
				</div>
			</main>
		</div>
	);
}
