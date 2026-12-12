'use client';
import { useEffect, useMemo, useState } from 'react';
import { scrapingAPI, subscriptionAPI } from '../../../lib/api';

const stages = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'interested', label: 'Interested' },
  { key: 'converted', label: 'Converted' },
];

const sampleFunnel = { new: 1284, contacted: 620, interested: 210, converted: 64 };
const emailBars = [62, 92, 72, 124, 101, 146, 111];
const callBars = [28, 44, 39, 61, 55, 74, 49];

function getLeadStage(lead) {
  const stage = String(lead.pipeline_status || 'new').toLowerCase();
  return stages.some(item => item.key === stage) ? stage : null;
}

function getApiLatency() {
  const startedAt = Date.now();
  return scrapingAPI.getStats().then(response => ({
    stats: response.data.data,
    latency: Date.now() - startedAt,
  }));
}

function projectHeatPoint(u, v) {
  const topLeft = { x: 70, y: 92 };
  const topRight = { x: 490, y: 42 };
  const bottomLeft = { x: 105, y: 205 };
  const bottomRight = { x: 535, y: 150 };
  const top = {
    x: topLeft.x + (topRight.x - topLeft.x) * u,
    y: topLeft.y + (topRight.y - topLeft.y) * u,
  };
  const bottom = {
    x: bottomLeft.x + (bottomRight.x - bottomLeft.x) * u,
    y: bottomLeft.y + (bottomRight.y - bottomLeft.y) * u,
  };
  return {
    x: top.x + (bottom.x - top.x) * v,
    y: top.y + (bottom.y - top.y) * v,
  };
}

function Heatmap({ rotation }) {
  const horizontalLines = Array.from({ length: 11 }, (_, index) => {
    const v = index / 10;
    const start = projectHeatPoint(0, v);
    const end = projectHeatPoint(1, v);
    return `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
  });
  const verticalLines = Array.from({ length: 21 }, (_, index) => {
    const u = index / 20;
    const start = projectHeatPoint(u, 0);
    const end = projectHeatPoint(u, 1);
    return `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
  });
  const hotspots = [
    { u: 0.28, v: 0.35, rx: 39, ry: 25, gradient: 'heat-pink' },
    { u: 0.34, v: 0.47, rx: 32, ry: 20, gradient: 'heat-yellow' },
    { u: 0.64, v: 0.05, rx: 29, ry: 17, gradient: 'heat-orange' },
    { u: 0.82, v: 0.12, rx: 24, ry: 15, gradient: 'heat-yellow' },
    { u: 0.72, v: 0.49, rx: 43, ry: 27, gradient: 'heat-pink' },
    { u: 0.18, v: 0.78, rx: 27, ry: 18, gradient: 'heat-yellow' },
    { u: 0.5, v: 0.71, rx: 30, ry: 20, gradient: 'heat-yellow' },
  ];

  return (
    <svg
      viewBox="0 0 600 245"
      role="img"
      aria-label="Illustrative tilted lead heatmap with colored density hotspots"
      className="mx-auto h-[205px] w-full max-w-[680px] overflow-visible"
      style={{
        transform: `perspective(900px) rotateZ(${(rotation - 50) * 0.08}deg) rotateY(${(rotation - 50) * 0.12}deg)`,
        transition: 'transform 180ms ease-out',
      }}
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <linearGradient id="heat-plane" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#302572" />
          <stop offset="1" stopColor="#34277f" />
        </linearGradient>
        <radialGradient id="heat-pink">
          <stop offset="0" stopColor="#ffdc54" stopOpacity=".98" />
          <stop offset=".23" stopColor="#ff9d35" stopOpacity=".9" />
          <stop offset=".5" stopColor="#ff5588" stopOpacity=".72" />
          <stop offset="1" stopColor="#e84fbb" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="heat-yellow">
          <stop offset="0" stopColor="#ffe84a" stopOpacity="1" />
          <stop offset=".38" stopColor="#ffb02e" stopOpacity=".83" />
          <stop offset="1" stopColor="#f07e59" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="heat-orange">
          <stop offset="0" stopColor="#ff9a30" stopOpacity=".98" />
          <stop offset=".42" stopColor="#ffb447" stopOpacity=".78" />
          <stop offset="1" stopColor="#f3528c" stopOpacity="0" />
        </radialGradient>
        <clipPath id="heat-plane-clip">
          <polygon points="70,92 490,42 535,150 105,205" />
        </clipPath>
      </defs>

      <polygon
        points="70,92 490,42 535,150 105,205"
        fill="url(#heat-plane)"
        stroke="#5144a4"
        strokeWidth="1.5"
      />
      <g clipPath="url(#heat-plane-clip)">
        {hotspots.map((spot, index) => {
          const point = projectHeatPoint(spot.u, spot.v);
          return (
            <ellipse
              key={`heat-${index}`}
              cx={point.x}
              cy={point.y}
              rx={spot.rx}
              ry={spot.ry}
              fill={`url(#${spot.gradient})`}
            />
          );
        })}
        <g fill="none" stroke="#8c83e7" strokeOpacity=".33" strokeWidth=".8">
          {horizontalLines.map((path, index) => <path key={`h-${index}`} d={path} />)}
          {verticalLines.map((path, index) => <path key={`v-${index}`} d={path} />)}
        </g>
      </g>
      <polygon
        points="70,92 490,42 535,150 105,205"
        fill="none"
        stroke="#7467d5"
        strokeOpacity=".65"
        strokeWidth="1"
      />
    </svg>
  );
}

function WeeklyOutreachChart() {
  return (
    <svg
      viewBox="0 0 560 190"
      role="img"
      aria-label="Sample grouped bar chart for emails and calls during the week"
      className="h-[166px] w-full"
      preserveAspectRatio="none"
    >
      <line x1="12" y1="164" x2="548" y2="164" stroke="#51496b" strokeWidth="1" />
      {emailBars.map((emailHeight, index) => {
        const x = 25 + index * 75;
        const emailY = 164 - emailHeight;
        const callHeight = callBars[index];
        const callY = 164 - callHeight;
        return (
          <g key={`week-${index}`}>
            <polygon points={`${x},${emailY} ${x + 8},${emailY - 8} ${x + 27},${emailY - 8} ${x + 19},${emailY}`} fill="#a699ff" />
            <polygon points={`${x + 19},${emailY} ${x + 27},${emailY - 8} ${x + 27},${164 - 8} ${x + 19},${164}`} fill="#4a36bd" />
            <rect x={x} y={emailY} width="19" height={emailHeight} fill="#7051f4" />
            <polygon points={`${x + 28},${callY} ${x + 36},${callY - 7} ${x + 54},${callY - 7} ${x + 46},${callY}`} fill="#70e6b8" />
            <polygon points={`${x + 46},${callY} ${x + 54},${callY - 7} ${x + 54},${164 - 7} ${x + 46},${164}`} fill="#0d895f" />
            <rect x={x + 28} y={callY} width="18" height={callHeight} fill="#19b681" />
          </g>
        );
      })}
    </svg>
  );
}

export default function AnalyticsPage() {
  const [snapshot, setSnapshot] = useState({
    subscription: null,
    stats: null,
    jobs: [],
    leads: [],
    activeJobs: null,
    latency: null,
    loading: true,
    error: '',
  });
  const [rotation, setRotation] = useState(50);

  useEffect(() => {
    let active = true;

    const loadAnalytics = async () => {
      const [subscriptionResult, statsResult, jobsResult, pendingResult, runningResult] = await Promise.allSettled([
        subscriptionAPI.getStatus(),
        getApiLatency(),
        scrapingAPI.listJobs({ limit: 100 }),
        scrapingAPI.listJobs({ status: 'pending', limit: 100 }),
        scrapingAPI.listJobs({ status: 'running', limit: 100 }),
      ]);

      if (!active) return;

      const errors = [];
      const subscription = subscriptionResult.status === 'fulfilled'
        ? subscriptionResult.value.data.subscription
        : null;
      const stats = statsResult.status === 'fulfilled' ? statsResult.value.stats : null;
      const latency = statsResult.status === 'fulfilled' ? statsResult.value.latency : null;
      const jobs = jobsResult.status === 'fulfilled' ? jobsResult.value.data.data.jobs : [];

      if (!subscription) errors.push('plan information');
      if (!stats) errors.push('scraping statistics');
      if (jobsResult.status === 'rejected') errors.push('scraping jobs');

      const pendingCount = pendingResult.status === 'fulfilled'
        ? pendingResult.value.data.data.jobs.length
        : null;
      const runningCount = runningResult.status === 'fulfilled'
        ? runningResult.value.data.data.jobs.length
        : null;
      const activeJobs = pendingCount === null || runningCount === null
        ? null
        : pendingCount + runningCount;
      if (activeJobs === null) errors.push('active job status');

      const completedJobs = jobs.filter(job => job.status === 'completed').slice(0, 5);
      const leadResults = await Promise.allSettled(
        completedJobs.map(job => scrapingAPI.getJobResults(job.id, { page: 1, limit: 100 }))
      );
      const leads = [];
      leadResults.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          result.value.data.data.leads.forEach(lead => leads.push({ ...lead, job: completedJobs[index] }));
        } else {
          errors.push('some lead details');
        }
      });

      if (!active) return;
      setSnapshot({
        subscription,
        stats,
        jobs,
        leads,
        activeJobs,
        latency,
        loading: false,
        error: errors.length ? `Could not load ${[...new Set(errors)].join(', ')}.` : '',
      });
    };

    loadAnalytics();
    return () => { active = false; };
  }, []);

  const usingSampleData = !snapshot.loading && snapshot.leads.length === 0 && !snapshot.error;
  const funnelCounts = useMemo(() => {
    if (usingSampleData) return sampleFunnel;
    const counts = Object.fromEntries(stages.map(stage => [stage.key, 0]));
    snapshot.leads.forEach(lead => {
      const stage = getLeadStage(lead);
      if (stage) counts[stage] += 1;
    });
    return counts;
  }, [snapshot.leads, usingSampleData]);
  const maxFunnelCount = Math.max(1, ...Object.values(funnelCounts));
  const confidenceScores = snapshot.leads
    .map(lead => Number(lead.owner_email_score ?? lead.hr_email_score))
    .filter(score => Number.isFinite(score) && score >= 0);
  const avgConfidence = confidenceScores.length
    ? `${Math.round(confidenceScores.reduce((total, score) => total + score, 0) / confidenceScores.length * 100)}%`
    : usingSampleData ? '88%' : '—';

  const totalJobs = Number(snapshot.stats?.total_jobs) || 0;
  const failedJobs = Number(snapshot.stats?.failed_jobs) || 0;
  const errorRate = totalJobs
    ? `${((failedJobs / totalJobs) * 100).toFixed(1)}%`
    : usingSampleData ? '0.8%' : '—';
  const quota = Number(snapshot.subscription?.scraping_quota) || 0;
  const used = Number(snapshot.subscription?.scraping_used) || 0;
  const remaining = Math.max(quota - used, 0);
  const plan = snapshot.subscription?.subscription_tier
    ? `${snapshot.subscription.subscription_tier[0].toUpperCase()}${snapshot.subscription.subscription_tier.slice(1)}`
    : 'Free';

  return (
    <div className="min-h-[calc(100vh-62px)] bg-[#0d0a1f] text-[#f3f1ff]">
      <main className="mx-auto max-w-[1600px] px-4 pb-8 pt-6 sm:px-6 sm:pt-7">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[25px] font-bold leading-tight tracking-[-0.35px] text-[#f2f0ff] sm:text-[27px]">
              Analytics &amp; Reports
            </h1>
            {usingSampleData && (
              <span className="rounded-full border border-[#7664d2]/40 bg-[#392d73]/40 px-2.5 py-1 text-[9px] font-semibold text-[#c5bcff]">
                Demo preview
              </span>
            )}
          </div>
          <span className="rounded-full border border-[#7664d2]/50 bg-[#392d73]/60 px-3.5 py-1.5 text-[10px] font-semibold text-[#d2ccff]">
            {snapshot.subscription ? `${plan} Plan · ${remaining.toLocaleString()} scrapes left` : 'Loading plan…'}
          </span>
        </header>

        {snapshot.error && (
          <p role="status" className="mb-3 rounded-md border border-amber-300/20 bg-amber-300/10 px-3 py-2 text-[10px] text-amber-200">
            {snapshot.error}
          </p>
        )}

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[0.88fr_1.04fr]">
          <section className="min-h-[228px] rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">Lead funnel</h2>
              <span className="text-[8px] text-[#aaa4c7]">
                {snapshot.loading ? 'Loading…' : usingSampleData ? 'Example counts' : `Latest ${snapshot.leads.length} leads`}
              </span>
            </div>
            <div className="mt-3 space-y-2.5">
              {stages.map(stage => {
                const count = funnelCounts[stage.key];
                return (
                  <div key={stage.key}>
                    <div className="mb-1 flex items-center justify-between text-[11px] leading-none text-[#e1deef]">
                      <span>{stage.label}</span>
                      <span className="font-semibold tabular-nums">{snapshot.loading ? '—' : count.toLocaleString()}</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`${stage.label} leads`}
                      aria-valuenow={snapshot.loading ? 0 : count}
                      aria-valuemin="0"
                      aria-valuemax={maxFunnelCount}
                      className="h-[8px] overflow-hidden rounded-full bg-white/[0.1]"
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#694af4] via-[#7160f1] to-[#4de0cf] transition-[width]"
                        style={{ width: `${snapshot.loading ? 0 : (count / maxFunnelCount) * 100}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="min-h-[228px] rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">Weekly outreach</h2>
              <span className="text-[8px] text-[#aaa4c7]">Sample visualization</span>
            </div>
            <div className="mt-2">
              <WeeklyOutreachChart />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-4 text-[10px] text-[#b8b2d1]">
              <span className="inline-flex items-center gap-1.5">
                <i className="h-2 w-2 bg-[#a699ff]" /> Emails
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i className="h-2 w-2 bg-[#42d5a5]" /> Calls
              </span>
              <span className="text-[8px] text-[#827c99]">Email and call activity isn&apos;t tracked by current APIs.</span>
            </div>
          </section>
        </div>

        <div className="mt-3 grid grid-cols-1 items-stretch gap-3 lg:grid-cols-[1.65fr_0.85fr]">
          <section className="min-h-[372px] rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
                Geographic heatmap of leads
              </h2>
              <span className="text-[8px] text-[#827c99]">Illustrative density</span>
            </div>
            <div className="mt-2 flex h-[219px] items-center justify-center overflow-hidden">
              <Heatmap rotation={rotation} />
            </div>
            <label htmlFor="heatmap-rotation" className="mt-2 block text-[11px] font-medium text-[#d5d1e5]">
              Rotate map
            </label>
            <input
              id="heatmap-rotation"
              type="range"
              min="0"
              max="100"
              value={rotation}
              onChange={event => setRotation(Number(event.target.value))}
              aria-label="Rotate heatmap"
              className="mt-2 h-2 w-full cursor-pointer accent-[#1683ff]"
            />
            <p className="mt-2 text-[8px] text-[#827c99]">
              Lead coordinates are not available in the current API; hotspots are illustrative.
            </p>
          </section>

          <section className="rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5">
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
              Classifier &amp; system health
            </h2>
            <div className="mt-3 rounded-[13px] border border-[#403767] bg-[#251e4b] p-3">
              <p className="text-[11px] text-[#e2dff4]">Avg. role confidence</p>
              <p className="mt-2 text-[28px] font-bold leading-none text-[#f0efff]">
                {snapshot.loading ? '—' : avgConfidence}
              </p>
              <div className="mt-2.5 h-[8px] overflow-hidden rounded-full bg-white/[0.1]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#694af4] to-[#4de0cf]"
                  style={{ width: `${snapshot.loading ? 0 : confidenceScores.length ? Math.min(Number(avgConfidence.replace('%', '')), 100) : usingSampleData ? 88 : 0}%` }}
                />
              </div>
            </div>

            <dl className="mt-2.5 space-y-2.5 text-[11px]">
              <div className="rounded-[13px] border border-[#403767] bg-[#251e4b] px-3 py-2.5">
                <dt className="text-[#d5d1e5]">API latency:</dt>
                <dd className="mt-1 font-semibold text-[#f0efff]">
                  {snapshot.latency === null ? '—' : `${snapshot.latency} ms`}
                </dd>
              </div>
              <div className="rounded-[13px] border border-[#403767] bg-[#251e4b] px-3 py-2.5">
                <dt className="text-[#d5d1e5]">Error rate:</dt>
                <dd className="mt-1 font-semibold text-[#f0efff]">{snapshot.stats ? errorRate : '—'}</dd>
              </div>
              <div className="rounded-[13px] border border-[#403767] bg-[#251e4b] px-3 py-2.5">
                <dt className="text-[#d5d1e5]">Active scraping jobs:</dt>
                <dd className="mt-1 font-semibold text-[#f0efff]">
                  {snapshot.activeJobs === null ? '—' : snapshot.activeJobs}
                </dd>
              </div>
            </dl>
            {usingSampleData && (
              <p className="mt-2 text-[8px] text-[#827c99]">
                Demo values are shown where no lead data is available.
              </p>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
