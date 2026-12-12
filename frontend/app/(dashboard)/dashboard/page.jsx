'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { authAPI, scrapingAPI, subscriptionAPI } from '../../../lib/api';
import { Check, Plus, X } from 'lucide-react';

const JOB_STATUS = {
  pending: { label: 'Queued', className: 'bg-amber-400/15 text-amber-300' },
  running: { label: 'Running', className: 'bg-sky-400/15 text-sky-300' },
  completed: { label: 'Completed', className: 'bg-emerald-400/15 text-emerald-300' },
  failed: { label: 'Failed', className: 'bg-rose-400/15 text-rose-300' },
  cancelled: { label: 'Cancelled', className: 'bg-white/10 text-white/60' },
};

const formatNumber = value => Number(value || 0).toLocaleString();

function EmptyJobsIllustration() {
  return (
    <svg aria-hidden="true" viewBox="0 0 144 128" className="h-[118px] w-[132px]">
      <g className="dashboard-orbit dashboard-orbit-slow" fill="none" stroke="#8170d7" strokeOpacity=".7" strokeWidth="1.2">
        <ellipse cx="72" cy="64" rx="60" ry="25" />
      </g>
      <g className="dashboard-orbit dashboard-orbit-reverse" fill="none" stroke="#8170d7" strokeOpacity=".7" strokeWidth="1.2">
        <ellipse cx="72" cy="64" rx="25" ry="60" />
      </g>
      <g className="dashboard-orbit dashboard-orbit-fast" fill="none" stroke="#8170d7" strokeOpacity=".7" strokeWidth="1.2">
        <ellipse cx="72" cy="64" rx="43" ry="60" transform="rotate(35 72 64)" />
      </g>
      <g className="dashboard-orbit dashboard-orbit-reverse dashboard-orbit-slow" fill="none" stroke="#8170d7" strokeOpacity=".7" strokeWidth="1.2">
        <ellipse cx="72" cy="64" rx="43" ry="60" transform="rotate(-35 72 64)" />
      </g>
      <g className="dashboard-orbit dashboard-orbit-fast" fill="none" stroke="#48d6d2" strokeOpacity=".6" strokeWidth="1">
        <ellipse cx="72" cy="64" rx="60" ry="25" />
      </g>
    </svg>
  );
}

export default function DashboardPage() {
  const [user, setUser] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [stats, setStats] = useState(null);
  const [recentJobs, setRecentJobs] = useState([]);
  const [loadingJobs, setLoadingJobs] = useState(true);

  useEffect(() => {
    let active = true;

    Promise.allSettled([
      authAPI.getMe(),
      subscriptionAPI.getStatus(),
      scrapingAPI.getStats(),
      scrapingAPI.listJobs({ limit: 4 }),
    ]).then(([userResult, subscriptionResult, statsResult, jobsResult]) => {
      if (!active) return;

      const failures = [];
      if (userResult.status === 'fulfilled') {
        setUser(userResult.value.data.user);
      } else {
        failures.push(userResult.reason);
      }
      if (subscriptionResult.status === 'fulfilled') {
        setSubscription(subscriptionResult.value.data.subscription);
      } else {
        failures.push(subscriptionResult.reason);
      }
      if (statsResult.status === 'fulfilled') {
        setStats(statsResult.value.data.data);
      } else {
        failures.push(statsResult.reason);
      }
      if (jobsResult.status === 'fulfilled') {
        setRecentJobs(jobsResult.value.data.data.jobs);
      } else {
        failures.push(jobsResult.reason);
      }

      setLoadingJobs(false);
      if (failures.length) {
        toast.error('Some dashboard information could not be loaded. Please try again.');
      }
    });

    return () => { active = false; };
  }, []);

  const quota = Number(subscription?.scraping_quota) || 0;
  const used = Number(subscription?.scraping_used) || 0;
  const remaining = Math.max(quota - used, 0);
  const usagePercent = quota > 0 ? Math.min((used / quota) * 100, 100) : 0;
  const planName = subscription?.subscription_tier
    ? `${subscription.subscription_tier[0].toUpperCase()}${subscription.subscription_tier.slice(1)}`
    : 'Free';
  const decisionMakers = stats
    ? Number(stats.with_owner_email || 0) + Number(stats.with_hr_email || 0)
    : null;

  const metrics = [
    { label: 'Total leads', value: stats ? formatNumber(stats.total_leads) : '—' },
    { label: 'Decision-makers found', value: decisionMakers === null ? '—' : formatNumber(decisionMakers) },
    { label: 'Emails sent', value: '—', note: 'Email activity is not tracked yet' },
    { label: 'Calls made', value: '—', note: 'Call activity is not tracked yet' },
  ];

  return (
    <div className="min-h-[calc(100vh-62px)] bg-[#0d0a1f] text-[#f3f1ff]">
      <main className="mx-auto max-w-[1600px] px-4 pb-8 pt-6 sm:px-6 sm:pt-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[25px] font-bold leading-tight tracking-[-0.35px] text-[#f2f0ff] sm:text-[27px]">
            Dashboard
          </h1>
          <span className="rounded-full border border-[#7664d2]/50 bg-[#392d73]/60 px-3.5 py-1.5 text-[11px] font-semibold text-[#d2ccff]">
            {subscription ? `${planName} Plan · ${formatNumber(remaining)} scrapes left` : 'Loading plan…'}
          </span>
        </div>

        <section aria-label="Account metrics" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {metrics.map(metric => (
            <article
              key={metric.label}
              title={metric.note}
              className="min-h-[100px] rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5"
            >
              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
                {metric.label}
              </p>
              <p className="mt-4 text-[31px] font-bold leading-none tracking-tight text-[#f0efff]">
                {metric.value}
              </p>
            </article>
          ))}
        </section>

        <section className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-[1.85fr_1fr]">
          <article className="flex min-h-[400px] flex-col rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5">
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
              Recent scraping jobs
            </h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[470px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[10px] font-semibold text-[#aaa4c7]">
                    <th className="pb-2.5 pr-3">Keyword</th>
                    <th className="pb-2.5 pr-3">Location</th>
                    <th className="pb-2.5 pr-3">Leads</th>
                    <th className="pb-2.5">Status</th>
                  </tr>
                </thead>
                {recentJobs.length > 0 && (
                  <tbody>
                    {recentJobs.map(job => {
                      const status = JOB_STATUS[job.status] || JOB_STATUS.pending;
                      return (
                        <tr key={job.id} className="border-b border-white/[0.06] text-[11px] text-[#e2dff4]">
                          <td className="max-w-[180px] truncate py-3 pr-3 font-medium">{job.keyword}</td>
                          <td className="max-w-[160px] truncate py-3 pr-3">{job.location}</td>
                          <td className="py-3 pr-3 tabular-nums">{job.leads_extracted ?? '—'}</td>
                          <td className="py-3">
                            <span className={`inline-flex rounded-full px-2 py-1 text-[9px] font-semibold ${status.className}`}>
                              {status.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                )}
              </table>
            </div>

            {loadingJobs ? (
              <div className="flex flex-1 items-center justify-center py-12 text-[12px] text-[#aaa4c7]">
                Loading recent jobs…
              </div>
            ) : recentJobs.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center pb-5 pt-4 text-center">
                <EmptyJobsIllustration />
                <p className="mt-3 text-[13px] text-[#aaa4c7]">No scraping jobs yet.</p>
                <Link
                  href="/scraping"
                  className="mt-3 inline-flex h-[41px] items-center justify-center gap-1.5 rounded-[10px] bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-5 text-[12px] font-semibold text-white shadow-[0_6px_18px_rgba(111,73,255,0.26)] transition hover:brightness-110"
                >
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  New Scraping Job
                </Link>
              </div>
            ) : (
              <div className="mt-auto pt-4">
                <Link
                  href="/scraping"
                  className="inline-flex h-[38px] items-center gap-1.5 rounded-[9px] bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-4 text-[11px] font-semibold text-white transition hover:brightness-110"
                >
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  New Scraping Job
                </Link>
              </div>
            )}
          </article>

          <article className="rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5">
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
              Scraping quota
            </h2>

            <div className="flex flex-col items-center py-3">
              <div className="relative flex h-[150px] w-[150px] items-center justify-center">
                <svg aria-hidden="true" viewBox="0 0 150 150" className="absolute inset-0 h-full w-full -rotate-90">
                  <circle cx="75" cy="75" r="65" fill="none" stroke="#4d3b9f" strokeWidth="8" />
                  <circle
                    cx="75"
                    cy="75"
                    r="65"
                    fill="none"
                    stroke="#48d8d0"
                    strokeWidth="3"
                    strokeDasharray="2 13"
                    strokeLinecap="round"
                  />
                  <circle
                    cx="75"
                    cy="75"
                    r="55"
                    fill="none"
                    stroke="#33285f"
                    strokeWidth="7"
                  />
                  <circle
                    cx="75"
                    cy="75"
                    r="55"
                    fill="none"
                    stroke="#7655ff"
                    strokeWidth="7"
                    strokeLinecap="round"
                    strokeDasharray={`${(usagePercent / 100) * 345.6} 345.6`}
                  />
                </svg>
                <span className="text-[27px] font-bold tracking-tight text-white">
                  {formatNumber(used)} / {formatNumber(quota)}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-[#aaa4c7]">{planName} plan · resets monthly</p>
            </div>

            <h3 className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
              Connected accounts
            </h3>
            <div className="space-y-2.5 text-[12px] text-[#e2dff4]">
              <div className="flex min-h-[45px] items-center gap-2 rounded-[12px] border border-[#51417e]/50 bg-[#251e4b] px-3">
                {user?.gmail_bound_email
                  ? <Check aria-hidden="true" className="h-4 w-4 text-emerald-300" />
                  : <X aria-hidden="true" className="h-4 w-4 text-[#c5bfdc]" />}
                <span>{user?.gmail_bound_email ? 'Gmail connected' : 'Gmail not connected'}</span>
              </div>
              <div className="flex min-h-[45px] items-center gap-2 rounded-[12px] border border-[#51417e]/50 bg-[#251e4b] px-3">
                <X aria-hidden="true" className="h-4 w-4 text-[#c5bfdc]" />
                <span>Twilio not connected</span>
              </div>
            </div>
          </article>
        </section>
      </main>
    </div>
  );
}
