/**
 * apps/hygiene/src/components/Dashboard.tsx
 * Renders repository quality scores and history for the Hygiene dashboard.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { useEffect, useState } from 'react';

// COMPONENTS
import { Button, Input, MappedFormFields } from '@terra-symposium/styling/ui';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

/**
 * Repository identity and visibility fields shown in the dashboard.
 */
type Repo = { id: number; owner: string; name: string; private: boolean };

/**
 * Commit measurements and timestamp used by history charts and tables.
 */
type Commit = { position: number; sha: string; committed_at: string; additions: number; deletions: number; source_lines: number };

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
		quality_policy_branch: string | null;
		metrics: {
			tests: {
				passed: number;
				failed: number;
				skipped: number;
			} | null;
			quality: {
				total: number;
				enabled: number;
				clean: number;
				findings: number;
			} | null;
			testRate: number | null;
			qualityRate: number | null;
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
function percent(val: number | null): string {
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
	return new Date(val).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Extracts the UTC calendar year from a timestamp for year-based grouping.
 *
 * @param val Timestamp whose UTC year should be displayed.
 *
 * @returns The four-digit year as a string.
 */
function year(val: string): string {
	return new Date(val).getUTCFullYear().toString();
}

/**
 * Renders a line chart scaled to the range of the supplied values.
 *
 * @param vals Values plotted in order on the chart.
 * @param color Stroke color used for the line.
 * @param label Accessible label describing the chart.
 *
 * @returns An empty-state message when there is no data, otherwise an SVG line chart.
 */
function LineChart({ values: vals, color, label }: { values: number[]; color: string; label: string }) {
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

/*//////////////////////////////////////////////////
COMPONENTS
//////////////////////////////////////////////////*/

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
	const [historyMsg, setHistoryMsg] = useState('');
	const [setupOpen, setSetupOpen] = useState(false);
	const [err, setErr] = useState('');
	useEffect(() => {
		void fetch('/api/repos')
			.then(async response => {
				if (response.status === 401) {
					setLoading(false);
					return;
				}
				if (!response.ok) throw new Error('Could not load repositories');
				const data = (await response.json()) as { user: string; repositories: Repo[] };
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
			const response = await fetch(`/api/repo?id=${selected}&branch=${encodeURIComponent(branch)}&commitPage=${commitPage}`, { signal: controller.signal });
			if (!response.ok) throw new Error('Could not load repository metrics');
			const data = (await response.json()) as Detail;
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
			className: 'kpi feature',
			label: (
				<>
					HYGIENE SCORE <span>ⓘ</span>
				</>
			),
			value: (
				<>
					{latest?.metrics.score ?? '—'}
					<small>{latest?.metrics.score === null || !latest ? '' : '/ 100'}</small>
				</>
			),
			detail:
				latest?.metrics.score === null || !latest
					? 'Awaiting both test and quality reports'
					: `${latest.source === 'local' ? `Local analysis${latest.quality_policy_branch ? ` · ${latest.quality_policy_branch} quality policy` : ''}` : 'GitHub Actions'} · equal blend of test and quality pass rates`,
		},
		{
			key: 'test-rate',
			className: 'kpi',
			label: 'TEST PASS RATE',
			value: percent(latest?.metrics.testRate ?? null),
			detail: latest?.metrics.tests ? `${latest.metrics.tests.passed} passed · ${latest.metrics.tests.failed} failed · ${latest.metrics.tests.skipped} skipped` : 'JUnit report missing',
		},
		{
			key: 'quality-rate',
			className: 'kpi',
			label: 'QUALITY CHECK RATE',
			value: percent(latest?.metrics.qualityRate ?? null),
			detail: latest?.metrics.quality
				? `${latest.metrics.quality.clean} / ${latest.metrics.quality.enabled} checks clean · ${latest.metrics.quality.findings} findings · ${latest.metrics.quality.enabled}/${latest.metrics.quality.total} coverage`
				: 'Terra Hygiene report missing',
		},
		{
			key: 'source-lines',
			className: 'kpi',
			label: 'SOURCE LINES',
			value: latestCommit?.source_lines.toLocaleString() ?? '—',
			detail: latestCommit ? `As of ${date(latestCommit.committed_at)}` : 'Waiting for a full history report',
		},
	];
	return (
		<div className='app-shell'>
			<aside className='sidebar'>
				<div className='brand'>
					<span className='brand-mark'>T</span>
					<span>
						TERRA <small>SHARED</small>
					</span>
				</div>
				<div className='side-label'>WORKSPACE</div>
				<div className='side-item active'>
					◉ <span>Overview</span>
				</div>
				<div className='side-label repos-label'>CONNECTED REPOSITORIES</div>
				{repos.map(r => (
					<Button
						className={`repo-button ${selected === r.id ? 'selected' : ''}`}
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
						<span className='repo-dot' />
						{r.name}
					</Button>
				))}
				<div className='side-bottom'>
					<span className='status-dot' /> Read-only GitHub App
				</div>
			</aside>
			<main>
				<header className='topbar'>
					<span>
						Engineering intelligence <span className='slash'>/</span> Overview
					</span>
					<div>
						{user ? (
							<>
								<span className='avatar'>{user[0]?.toUpperCase()}</span>
								<span>{user}</span>
								<Button
									className='subtle'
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
				<div className='content'>
					{loading ? (
						<div className='empty-state'>Loading repository hygiene…</div>
					) : !user ? (
						<div className='intro'>
							<div className='eyebrow'>REPOSITORY HYGIENE</div>
							<h1>Understand the health of every connected repository.</h1>
							<p>Track test outcomes, quality findings, and source history across your branches. Access follows GitHub repository admin permissions.</p>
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
							<div className='heading'>
								<div>
									<div className='eyebrow'>
										REPOSITORY HEALTH <span className='eyebrow-sep'>/</span> LIVE OVERVIEW
									</div>
									<h1>{detail ? detail.repository.name : 'Repository overview'}</h1>
									<p>{detail ? `${detail.repository.owner}/${detail.repository.name}` : 'Loading metrics…'}</p>
								</div>
								<div className='heading-actions'>
									<span className='privacy'>● {detail?.repository.private ? 'Private' : 'Public'} repository</span>
									<Button className='github-link refresh-button' variant='plain' size='sm' onClick={() => setRefreshKey(val => val + 1)}>
										Refresh data
									</Button>
									<Button className='github-link refresh-button' variant='plain' size='sm' onClick={() => setSetupOpen(open => !open)}>
										Local report setup
									</Button>
									<a className='github-link add-repository' href='https://github.com/apps/hygiene/installations/new' target='_blank' rel='noreferrer'>
										Add repositories ↗
									</a>
									<a className='github-link' href={detail ? `https://github.com/${detail.repository.owner}/${detail.repository.name}` : '#'} target='_blank' rel='noreferrer'>
										View on GitHub ↗
									</a>
								</div>
							</div>
							{setupOpen && (
								<section className='panel collector-setup'>
									<div className='panel-head'>
										<div>
											<div className='eyebrow'>LOCAL REPORTS</div>
											<h2>Collect reports from a local checkout</h2>
										</div>
									</div>
									<p>
										For <code>Terra-Symposium/terra-symposium-website</code>, this command runs its JUnit suite and Terra Hygiene report from a clean snapshot of the selected branch, then saves only
										normalized counts in Neon. It does not deploy or use GitHub Actions.
									</p>
									<pre>
										<code>{`pnpm --dir apps/hygiene run reports:import -- --repository ${detail ? `${detail.repository.owner}/${detail.repository.name}` : 'OWNER/REPOSITORY'} --checkout /path/to/checkout --branch ${branch}`}</code>
									</pre>
									<p className='history-note'>
										The current local importer is configured for the Terra Symposium website test suite. Reports are labeled Local analysis in the dashboard. Other repositories need their JUnit test
										command added to the importer before importing their test metrics.
									</p>
								</section>
							)}
							<div className='branches'>
								<span>BRANCH</span>
								{detail?.branches
									.filter(i => i.enabled)
									.map(i => (
										<Button
											key={i.name}
											className={branch === i.name ? 'active' : ''}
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
									onSubmit={event => {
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
														body: JSON.stringify({ branch: name, enabled: true }),
													})
												).ok
											) {
												setErr('Could not add branch');
												return;
											}
											setHistoryMsg(`Branch ${name} added. Run a local report import to populate its history and metrics.`);
											setBranch(name);
											setCommitPage(1);
											input.value = '';
										})(event);
									}}
								>
									<MappedFormFields
										fields={[
											{
												name: 'branch',
												id: 'branch-input',
												label: 'Additional branch',
												labelClassName: 'sr-only',
												control: <Input id='branch-input' name='branch' aria-label='Additional branch' placeholder='Add branch' pattern='[A-Za-z0-9._/-]+' />,
											},
										]}
										layout='inline'
									/>
									<Button title='Track branch' variant='outline' size='sm'>
										+
									</Button>
								</form>
							</div>
							{err && <div className='error'>{err}</div>}
							<section className='kpis'>
								{kpis.map(({ key: k, className: c, label: l, value: v, detail: d }) => (
									<div className={c} key={k}>
										<div className='kpi-label'>{l}</div>
										<div className='kpi-value'>{v}</div>
										<p>{d}</p>
									</div>
								))}
							</section>
							<div className='grid'>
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
											{latest ? ` · ${latest.source === 'local' ? `Local analysis${latest.quality_policy_branch ? ` · ${latest.quality_policy_branch} policy` : ''}` : 'GitHub Actions'}` : ''}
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
							<section className='panel history'>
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
										{historyMsg}
									</p>
								)}
								<div className='table-wrap'>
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
													<td className='added'>+{c.additions}</td>
													<td className='removed'>−{c.deletions}</td>
													<td>{c.source_lines.toLocaleString()}</td>
												</tr>
											))}
										</tbody>
									</table>
									{detail && !detail.commitTotal && currBranch?.history_status === 'complete' && <div className='empty'>This branch has no reachable commits.</div>}
								</div>
								<div className='pagination'>
									<span>
										Showing {(detail?.commitTotal ? (commitPage - 1) * (detail.commitPageSize ?? 25) + 1 : 0).toLocaleString()}–
										{Math.min(commitPage * (detail?.commitPageSize ?? 25), detail?.commitTotal ?? 0).toLocaleString()} of {(detail?.commitTotal ?? 0).toLocaleString()} indexed commits
									</span>
									<div>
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
