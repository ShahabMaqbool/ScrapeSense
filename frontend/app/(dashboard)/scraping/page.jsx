'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { scrapingAPI, subscriptionAPI } from '@/lib/api';
import { joinJobRoom } from '@/lib/socket';
import toast from 'react-hot-toast';
import { Loader2, RefreshCw } from 'lucide-react';

// ─── Status badge ─────────────────────────────────────────
const STATUS = {
  pending:   { color: 'bg-amber-400/15 text-amber-300', label: 'Queued' },
  running:   { color: 'bg-sky-400/15 text-sky-300', label: 'Running' },
  completed: { color: 'bg-emerald-400/15 text-emerald-300', label: 'Completed' },
  failed:    { color: 'bg-rose-400/15 text-rose-300', label: 'Failed' },
  cancelled: { color: 'bg-white/10 text-white/60', label: 'Cancelled' },
};

function StatusBadge({ status }) {
  const cfg = STATUS[status] || STATUS.pending;
  return (
    <span className={`${cfg.color} inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-semibold`}>
      {cfg.label}
    </span>
  );
}

function EmptyScrapingOrbit() {
  return (
    <svg aria-hidden="true" viewBox="0 0 144 128" className="h-[122px] w-[138px]">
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

// ─── New Job Form ─────────────────────────────────────────
function NewJobForm({ onJobCreated, hasRunningJob }) {
  const [keyword,  setKeyword]  = useState('');
  const [location, setLocation] = useState('');
  const [loading,  setLoading]  = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!keyword.trim() || !location.trim()) {
      toast.error('Enter both a keyword and location.');
      return;
    }
    setLoading(true);
    try {
      const res = await scrapingAPI.createJob({ keyword, location });
      toast.success('Scraping job started!');
      onJobCreated(res.data.data);
      setKeyword('');
      setLocation('');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to start job.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5">
      <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
        <div>
          <label className="mb-1.5 block text-[12px] font-medium text-[#d9d5ea]">Keyword / Industry</label>
          <input
            type="text"
            value={keyword}
            onChange={e => setKeyword(e.target.value)}
            placeholder="e.g. Dental clinics"
            className="h-[40px] w-full rounded-[10px] border border-[#3b345d] bg-[#191532] px-3 text-[12px] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec] focus:ring-2 focus:ring-[#7661ec]/20"
            maxLength={100}
            required
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[12px] font-medium text-[#d9d5ea]">Location</label>
          <input
            type="text"
            value={location}
            onChange={e => setLocation(e.target.value)}
            placeholder="e.g. Islamabad, Pakistan"
            className="h-[40px] w-full rounded-[10px] border border-[#3b345d] bg-[#191532] px-3 text-[12px] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec] focus:ring-2 focus:ring-[#7661ec]/20"
            maxLength={100}
            required
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 md:pb-0">
          <button
            type="submit"
            disabled={loading || hasRunningJob}
            className="inline-flex h-[40px] w-full items-center justify-center gap-1.5 rounded-[10px] bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-5 text-[12px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 md:w-auto"
          >
            {loading
              ? <><Loader2 className="h-4 w-4 animate-spin" /> Starting...</>
              : 'Start Scraping'
            }
          </button>
          {hasRunningJob && (
            <span className="text-[10px] text-amber-300" title="Wait for the current job to finish">
              Job running
            </span>
          )}
        </div>
      </form>
    </div>
  );
}

// ─── Live job events ──────────────────────────────────────
function JobProgressPanel({ job, onDone, onProgress, onLeadPreview, onStatus }) {
  const jobId = job.job_id || job.id;
  const jobRef = useRef(job);
  jobRef.current = job;

  useEffect(() => {
    if (!jobId) return undefined;

    return joinJobRoom(jobId, {
      'job:started': () => onStatus('running', jobId),
      'job:status': payload => onStatus(payload?.status, jobId),
      'job:progress': ({ percent }) => {
        onStatus('running', jobId);
        onProgress(percent);
      },
      'job:lead_preview': onLeadPreview,
      'job:complete': ({ leadsExtracted }) => {
        onProgress(100);
        onStatus('completed', jobId);
        toast.success(`Job complete — ${leadsExtracted} leads found!`);
        onDone('completed', jobRef.current);
      },
      'job:failed': ({ error }) => {
        onStatus('failed', jobId);
        toast.error(`Scraping job failed: ${error}`);
        onDone('failed', jobRef.current);
      },
      'job:cancelled': () => {
        onStatus('cancelled', jobId);
        toast('Scraping job cancelled.');
        onDone('cancelled', jobRef.current);
      },
    });
  }, [jobId, onDone, onProgress, onLeadPreview, onStatus]);

  return null;
}

// ─── Main Page ────────────────────────────────────────────
export default function ScrapingPage() {
  const [jobs,           setJobs]          = useState([]);
  const [activeJob,      setActiveJob]     = useState(null);
  const [selectedJob,    setSelectedJob]   = useState(null);
  const [results,        setResults]       = useState([]);
  const [stats,          setStats]         = useState(null);
  const [subscription,   setSubscription]  = useState(null);
  const [loadingJobs,    setLoadingJobs]   = useState(true);
  const [loadingResults, setLoadingResults] = useState(false);
  const [resultPage,     setResultPage]    = useState(1);
  const [totalResults,   setTotalResults]  = useState(0);
  const [liveProgress,   setLiveProgress]  = useState(0);
  const [livePreviews,   setLivePreviews]  = useState([]);

  const hasRunningJob = Boolean(activeJob) || jobs.some(j => ['pending', 'running'].includes(j.status));

  const refresh = useCallback(async ({ background = false, includeStats = !background } = {}) => {
    if (!background) setLoadingJobs(true);
    try {
      const [jobsRes, statsRes] = await Promise.all([
        scrapingAPI.listJobs({ limit: 20 }),
        includeStats ? scrapingAPI.getStats() : Promise.resolve(null),
      ]);
      const refreshedJobs = jobsRes.data.data.jobs || [];
      setJobs(refreshedJobs);
      if (statsRes) setStats(statsRes.data.data);
      setActiveJob(current => {
        if (current) {
          const currentId = current.job_id || current.id;
          return refreshedJobs.find(job => String(job.id) === String(currentId)) || current;
        }
        return refreshedJobs.find(job => ['pending', 'running'].includes(job.status)) || null;
      });
    } catch {
      if (!background) toast.error('Failed to load scraping history.');
    } finally {
      if (!background) setLoadingJobs(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!hasRunningJob) return undefined;
    const intervalId = setInterval(() => refresh({ background: true }), 3000);
    return () => clearInterval(intervalId);
  }, [hasRunningJob, refresh]);

  useEffect(() => {
    subscriptionAPI.getStatus()
      .then(res => setSubscription(res.data.subscription))
      .catch(() => toast.error('Failed to load scraping quota.'));
  }, []);

  const loadResults = useCallback(async (job, page = 1) => {
    setLoadingResults(true);
    try {
      const res = await scrapingAPI.getJobResults(job.job_id || job.id, { page, limit: 20 });
      setResults(res.data.data.leads);
      setTotalResults(res.data.data.pagination.total);
      setResultPage(page);
    } catch {
      toast.error('Failed to load results.');
    } finally {
      setLoadingResults(false);
    }
  }, []);

  useEffect(() => {
    if (!activeJob || ['pending', 'running'].includes(activeJob.status)) return;
    if (activeJob.status === 'completed') {
      setLiveProgress(100);
      setSelectedJob(activeJob);
      loadResults(activeJob);
    } else {
      setSelectedJob(null);
      setResults([]);
    }
    setActiveJob(null);
  }, [activeJob, loadResults]);

  useEffect(() => {
    if (loadingJobs || selectedJob) return;
    const latestCompletedJob = jobs.find(job => job.status === 'completed');
    if (latestCompletedJob) {
      setSelectedJob(latestCompletedJob);
      loadResults(latestCompletedJob);
    }
  }, [jobs, loadingJobs, selectedJob, loadResults]);

  const handleJobCreated = (newJob) => {
    setActiveJob(newJob);
    setLiveProgress(0);
    setLivePreviews([]);
    refresh({ background: true });
  };

  const handleJobDone = useCallback((status, finishedJob) => {
    setActiveJob(null);
    if (status === 'completed' && finishedJob) {
      const completedJob = { ...finishedJob, status: 'completed' };
      setSelectedJob(completedJob);
      loadResults(completedJob);
    } else {
      setSelectedJob(null);
      setResults([]);
    }
    refresh({ background: true, includeStats: true });
  }, [loadResults, refresh]);

  const handleSelectJob = (job) => {
    if (job.status === 'completed') {
      setSelectedJob(job);
      loadResults(job);
    }
  };

  const updateLiveProgress = useCallback(percent => {
    const value = Number(percent);
    if (Number.isFinite(value)) {
      setLiveProgress(Math.max(0, Math.min(value, 100)));
    }
  }, []);

  const updateLiveStatus = useCallback((status, jobId) => {
    if (!status) return;
    setActiveJob(current => {
      if (!current || String(current.job_id || current.id) !== String(jobId)) return current;
      return { ...current, status };
    });
    setJobs(current => current.map(job => (
      String(job.id) === String(jobId) ? { ...job, status } : job
    )));
  }, []);

  const addLivePreview = useCallback(lead => {
    setLivePreviews(prev => [lead, ...prev].slice(0, 5));
  }, []);

  const quota = Number(subscription?.scraping_quota) || 0;
  const used = Number(subscription?.scraping_used) || 0;
  const remaining = Math.max(quota - used, 0);
  const plan = subscription?.subscription_tier
    ? `${subscription.subscription_tier[0].toUpperCase()}${subscription.subscription_tier.slice(1)}`
    : 'Free';
  const visibleLeads = activeJob ? livePreviews : results;

  const getJobProgress = job => {
    const activeJobId = activeJob && (activeJob.job_id || activeJob.id);
    const isActiveJob = activeJob && String(activeJobId) === String(job.id);
    if (isActiveJob) return liveProgress;
    if (job.status === 'completed') return 100;
    const total = Number(job.total_found) || 0;
    const crawled = Number(job.total_crawled) || 0;
    return total > 0 ? Math.min(Math.round((crawled / total) * 100), 100) : 0;
  };

  const handleMonitorKeyDown = (event, job) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleSelectJob(job);
    }
  };

  return (
    <div className="min-h-[calc(100vh-62px)] bg-[#0d0a1f] text-[#f3f1ff]">
      <div className="mx-auto max-w-[1600px] space-y-4 px-4 pb-8 pt-6 sm:px-6 sm:pt-7">
        <div className="flex min-h-[28px] flex-wrap items-center justify-between gap-3">
          <h1 className="text-[25px] font-bold leading-tight tracking-[-0.35px] text-[#f2f0ff] sm:text-[27px]">AI Lead Scraping</h1>
          <span className="rounded-full border border-[#7664d2]/50 bg-[#392d73]/60 px-3.5 py-1.5 text-[11px] font-semibold text-[#d2ccff]">
            {subscription ? `${plan} Plan · ${remaining.toLocaleString()} scrapes left` : 'Loading plan…'}
          </span>
        </div>

        <NewJobForm onJobCreated={handleJobCreated} hasRunningJob={hasRunningJob} />

        {activeJob && (
          <JobProgressPanel
            job={activeJob}
            onDone={handleJobDone}
            onProgress={updateLiveProgress}
            onLeadPreview={addLivePreview}
            onStatus={updateLiveStatus}
          />
        )}

        <section className="flex min-h-[305px] flex-col overflow-hidden rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
          <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-4 sm:px-5">
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
              Job monitor (live)
            </h2>
            <button
              type="button"
              onClick={refresh}
              aria-label="Refresh scraping jobs"
              className="inline-flex h-[40px] shrink-0 items-center gap-1.5 rounded-[9px] border border-[#5d528b] bg-[#26213f] px-3 text-[11px] font-medium text-[#d3cfff] transition hover:bg-[#312958] hover:text-white disabled:opacity-60"
              disabled={loadingJobs}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingJobs ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          <div className="px-4 sm:px-5">
            <div className="max-h-[230px] overflow-auto">
              <table className="w-full min-w-[650px] border-collapse text-left">
                <thead className="sticky top-0 bg-[#1a172c]">
                  <tr className="border-b border-white/[0.08] text-[10px] font-semibold text-[#aaa4c7]">
                    <th className="py-1.5 pr-2">Job</th>
                    <th className="w-[150px] py-1.5 pr-2">Progress</th>
                    <th className="py-1.5 pr-2">Businesses</th>
                    <th className="py-1.5 pr-2">Roles classified</th>
                    <th className="py-1.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingJobs ? (
                    <tr>
                      <td colSpan="5" className="py-5 text-center text-[11px] text-[#aaa4c7]">
                        Loading jobs…
                      </td>
                    </tr>
                  ) : jobs.map(job => {
                    const progress = getJobProgress(job);
                    return (
                      <tr
                        key={job.id}
                        role="button"
                        tabIndex={job.status === 'completed' ? 0 : -1}
                        aria-label={`${job.keyword} in ${job.location}, ${STATUS[job.status]?.label || 'Pending'}`}
                        onClick={() => handleSelectJob(job)}
                        onKeyDown={event => handleMonitorKeyDown(event, job)}
                        className={`border-b border-white/[0.06] text-[11px] text-[#e2dff4] ${
                          job.status === 'completed' ? 'cursor-pointer hover:bg-white/[0.04]' : ''
                        } ${selectedJob?.id === job.id ? 'bg-[#35295d]/50' : ''}`}
                      >
                        <td className="max-w-[190px] truncate py-3 pr-3 font-medium">
                          {job.keyword} · {job.location}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2">
                            <div className="h-[6px] flex-1 overflow-hidden rounded-full bg-white/10">
                              <div
                                className="h-full rounded-full bg-[#7655ff] transition-[width]"
                                style={{ width: `${progress}%` }}
                              />
                            </div>
                            <span className="w-8 text-right text-[9px] text-[#aaa4c7]">{progress}%</span>
                          </div>
                        </td>
                        <td className="whitespace-nowrap py-3 pr-3 text-[#d0cbe1]">
                          {Number(job.total_crawled) || 0} / {Number(job.total_found) || 0}
                        </td>
                        <td className="py-3 pr-3">{Number(job.leads_extracted) || 0}</td>
                        <td className="py-3"><StatusBadge status={job.status} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {!loadingJobs && jobs.length === 0 && (
            <div className="flex flex-1 flex-col items-center justify-center pb-4 pt-3 text-center">
              <EmptyScrapingOrbit />
              <p className="mt-1 text-[13px] text-[#aaa4c7]">No scraping jobs yet. Start one above.</p>
            </div>
          )}
        </section>

        <section className="min-h-[128px] overflow-hidden rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
          <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-4 sm:px-5">
            <div>
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
                Latest extracted leads
              </h2>
              {activeJob && (
                <p className="mt-1 text-[9px] text-[#aaa4c7]">
                  Live results · {activeJob.keyword} · {activeJob.location}
                </p>
              )}
            </div>
            {selectedJob && !activeJob && (
              <span className="max-w-[45%] truncate text-[9px] text-[#aaa4c7]">
                {selectedJob.keyword} · {selectedJob.location}
              </span>
            )}
          </div>

          <div className="max-h-[190px] overflow-auto px-4 sm:px-5">
            <table className="w-full min-w-[650px] border-collapse text-left">
              <thead className="sticky top-0 bg-[#1a172c]">
                <tr className="border-b border-white/[0.08] text-[10px] font-semibold text-[#aaa4c7]">
                  <th className="py-1.5 pr-2">Business</th>
                  <th className="py-1.5 pr-2">Contact</th>
                  <th className="py-1.5 pr-2">Predicted role</th>
                  <th className="py-1.5 pr-2">Confidence</th>
                  <th className="py-1.5">AI summary</th>
                </tr>
              </thead>
              <tbody>
                {loadingResults ? (
                  <tr>
                    <td colSpan="5" className="py-5 text-center text-[11px] text-[#aaa4c7]">
                      Loading extracted leads…
                    </td>
                  </tr>
                ) : visibleLeads.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="py-5 text-center text-[11px] text-[#aaa4c7]">
                      {activeJob ? 'Leads will appear here as they are extracted.' : 'No extracted leads yet.'}
                    </td>
                  </tr>
                ) : visibleLeads.map((lead, index) => {
                  const role = lead.role_classification
                    || (lead.owner_email || lead.owner_phone ? 'Owner'
                      : lead.hr_email || lead.hr_phone ? 'HR' : 'Other');
                  const confidenceValue =
                    lead.owner_email_score ??
                    lead.hr_email_score ??
                    lead.owner_phone_score ??
                    lead.hr_phone_score;
                  const confidence = confidenceValue == null
                    ? '—'
                    : `${Math.round(Number(confidenceValue) * 100)}%`;
                  const contactEmail = lead.owner_email || lead.hr_email;
                  const contactPhone = lead.owner_phone || lead.hr_phone || lead.google_phone;
                  const summary = lead.service_summary || lead.business_summary || '—';

                  return (
                    <tr key={lead.id || `${lead.business_name}-${index}`} className="border-b border-white/[0.06] text-[11px] text-[#e2dff4]">
                      <td className="max-w-[180px] truncate py-3 pr-3 font-medium">{lead.business_name || '—'}</td>
                      <td className="max-w-[190px] py-3 pr-3">
                        {contactEmail && <div className="truncate">{contactEmail}</div>}
                        {contactPhone && <div className="truncate text-[#aaa4c7]">{contactPhone}</div>}
                        {!contactEmail && !contactPhone && '—'}
                      </td>
                      <td className="py-3 pr-3">
                        <span className={`inline-flex rounded-full px-1.5 py-0.5 text-[8px] font-semibold ${
                          role.toLowerCase() === 'owner' ? 'bg-emerald-400/15 text-emerald-300'
                            : role.toLowerCase() === 'hr' ? 'bg-sky-400/15 text-sky-300'
                              : 'bg-amber-400/15 text-amber-300'
                        }`}>
                          {role}
                        </span>
                      </td>
                      <td className="whitespace-nowrap py-3 pr-3">{confidence}</td>
                      <td className="max-w-[260px] truncate py-3" title={summary}>{summary}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {selectedJob && !activeJob && totalResults > 20 && (
            <div className="flex items-center justify-end gap-2 px-4 py-3 sm:px-5">
              <button
                type="button"
                onClick={() => loadResults(selectedJob, resultPage - 1)}
                disabled={resultPage === 1}
                className="rounded-md border border-[#514776] px-2.5 py-1.5 text-[10px] font-medium text-[#d3cfff] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-[10px] text-[#aaa4c7]">
                Page {resultPage} of {Math.ceil(totalResults / 20)}
              </span>
              <button
                type="button"
                onClick={() => loadResults(selectedJob, resultPage + 1)}
                disabled={resultPage * 20 >= totalResults}
                className="rounded-md border border-[#514776] px-2.5 py-1.5 text-[10px] font-medium text-[#d3cfff] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}